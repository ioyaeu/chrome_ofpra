export const GEMINI_PROVIDER_ID = "gemini";
export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";
const RESIZED_IMAGE_MAX_DIM = 1500;
const GEMINI_MAX_RETRIES = 4;
const GEMINI_INITIAL_RETRY_DELAY_MS = 4000;

function getGeminiRetryDelayMs(retryAttempt) {
    return GEMINI_INITIAL_RETRY_DELAY_MS * Math.pow(2, retryAttempt - 1);
}

function buildGeminiRetryExhaustedError(message, details = {}) {
    const error = new Error(message);
    error.geminiRetriesExhausted = true;
    Object.assign(error, details);
    return error;
}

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
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;
    
    const payload = {
        contents: [{
            parts: [
                { text: prompt },
                { inline_data: { mime_type: "image/jpeg", data: base64Data } }
            ]
        }],
        generationConfig: {
            responseMimeType: "application/json"
        }
    };

    let response;
    let retries = 0;

    while (true) {
        try {
            response = await fetch(geminiUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                signal
            });
            
            if (!response.ok) {
                if ((response.status === 503 || response.status === 429) && retries < GEMINI_MAX_RETRIES) {
                    retries++;
                    const delay = getGeminiRetryDelayMs(retries);
                    const msg = `[Gemini] ${response.status} Error (High Demand/Rate Limit). Retrying in ${delay}ms... (${retries}/${GEMINI_MAX_RETRIES})`;
                    console.warn(msg);
                    if (sendStatus) sendStatus(msg);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }
                
                const errorData = await response.json().catch(() => ({}));
                const errorMessage = errorData.error?.message || `Gemini API error (Status ${response.status})`;

                if (response.status === 503 || response.status === 429) {
                    throw buildGeminiRetryExhaustedError(errorMessage, {
                        statusCode: response.status,
                        model: modelToUse
                    });
                }

                throw new Error(errorMessage);
            }
            
            break; // Success! Break out of the loop
        } catch (error) {
            const isNetworkError = error instanceof TypeError || /fetch/i.test(error.message || "");

            if (error.name === 'AbortError' || !isNetworkError) {
                throw error;
            }

            if (retries >= GEMINI_MAX_RETRIES) {
                throw buildGeminiRetryExhaustedError(error.message || "Gemini network error after retries.", {
                    model: modelToUse
                });
            }

            retries++;
            const delay = getGeminiRetryDelayMs(retries);
            const msg = `[Gemini] Network error. Retrying in ${delay}ms... (${retries}/${GEMINI_MAX_RETRIES})`;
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
