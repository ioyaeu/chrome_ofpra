export const GEMINI_PROVIDER_ID = "gemini";
export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";
const RESIZED_IMAGE_MAX_DIM = 1500;

/**
 * Standard schema for OFPRA indexing data to ensure Gemini returns structured JSON.
 */
const OFPRA_INDEXING_SCHEMA = {
    type: "array",
    items: {
        type: "object",
        properties: {
            surname_firstname: { type: "string" },
            maiden_name: { type: "string" },
            birth_date: { type: "string" },
            birth_place: { type: "string" },
            nationality: { type: "string" },
            gender: { type: "string" },
            document_date: { type: "string" },
            father_name: { type: "string" },
            mother_name: { type: "string" },
            address: { type: "string" },
            profession: { type: "string" },
            producer: { type: "string" },
            language: { type: "string" },
            comments: { type: "string" }
        },
        required: ["surname_firstname"]
    }
};

function parseGeminiJsonResponse(textResponse) {
    if (!textResponse) return [];
    
    // Clean up potential markdown code blocks
    const cleaned = textResponse.replace(/^```json\s*/, "").replace(/```\s*$/, "").trim();
    
    try {
        const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
            return JSON.parse(jsonMatch[0]);
        }
        return JSON.parse(cleaned);
    } catch (e) {
        console.error("Failed to parse Gemini JSON response:", e, textResponse);
        throw new Error("Invalid structured data received from Gemini.");
    }
}

export async function extractWithGemini({ apiKey, model, base64Data, prompt, signal, sendStatus }) {
    const modelToUse = model || GEMINI_DEFAULT_MODEL;
    // Note: response_schema is supported in v1beta
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;
    
    const payload = {
        contents: [{
            parts: [
                { text: prompt },
                { inline_data: { mime_type: "image/jpeg", data: base64Data } }
            ]
        }],
        generationConfig: {
            responseMimeType: "application/json",
            responseSchema: OFPRA_INDEXING_SCHEMA
        }
    };

    let response;
    let retries = 0;
    const maxRetries = 3;
    let useSchema = true;

    while (true) {
        try {
            response = await fetch(geminiUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal
            });
            
            if (!response.ok) {
                if ((response.status === 503 || response.status === 429) && retries < maxRetries) {
                    retries++;
                    // Exponential backoff: 2s, 4s, 8s + jitter
                    const delay = (Math.pow(2, retries) * 1000) + (Math.random() * 500);
                    const msg = `[Gemini] ${response.status} Error (High Demand/Rate Limit). Retrying in ${delay.toFixed(0)}ms... (${retries}/${maxRetries})`;
                    console.warn(msg);
                    if (sendStatus) sendStatus(msg);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }

                // Fallback: If 400 Bad Request, the model might not support responseSchema
                if (response.status === 400 && useSchema && retries < maxRetries) {
                    const msg = `[Gemini] Model might not support responseSchema. Retrying without it...`;
                    console.warn(msg);
                    if (sendStatus) sendStatus(msg);
                    useSchema = false;
                    delete payload.generationConfig.responseSchema;
                    retries++;
                    continue;
                }
                
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.error?.message || `Gemini API error (Status ${response.status})`);
            }
            
            break; // Success! Break out of the loop
        } catch (error) {
            if (error.name === 'AbortError' || retries >= maxRetries || !error.message.includes('fetch')) {
                throw error;
            }
            // Also retry on network failure
            retries++;
            const delay = (Math.pow(2, retries) * 1000);
            const msg = `[Gemini] Network error. Retrying in ${delay}ms... (${retries}/${maxRetries})`;
            console.warn(msg);
            if (sendStatus) sendStatus(msg);
            await new Promise(r => setTimeout(r, delay));
        }
    }

    const result = await response.json();

    if (result.error) {
        throw new Error(result.error.message);
    }
    if (!result.candidates || !result.candidates[0]?.content?.parts?.[0]?.text) {
        throw new Error("No candidates returned from Gemini. The prompt might have been blocked or the image was unreadable.");
    }

    return parseGeminiJsonResponse(result.candidates[0].content.parts[0].text);
}

export const geminiProvider = {
    id: GEMINI_PROVIDER_ID,
    label: "Gemini",
    defaultModel: GEMINI_DEFAULT_MODEL,
    getImageMaxDim(_model, imageInputPreference = "resized") {
        return imageInputPreference === "resized" ? RESIZED_IMAGE_MAX_DIM : null;
    },
    async extract(params) {
        return extractWithGemini(params);
    }
};
