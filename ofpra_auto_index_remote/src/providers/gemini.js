export const GEMINI_PROVIDER_ID = "gemini";
export const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";

function parseGeminiJsonResponse(textResponse) {
    const jsonMatch = textResponse.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
    }

    return JSON.parse(textResponse);
}

export async function extractWithGemini({ apiKey, model, base64Data, prompt, signal }) {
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

    const response = await fetch(geminiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal
    });
    const result = await response.json();

    if (result.error) {
        throw new Error(result.error.message);
    }
    if (!result.candidates || !result.candidates[0]?.content?.parts?.[0]?.text) {
        throw new Error("No candidates returned from Gemini");
    }

    return parseGeminiJsonResponse(result.candidates[0].content.parts[0].text);
}

export const geminiProvider = {
    id: GEMINI_PROVIDER_ID,
    label: "Gemini",
    defaultModel: GEMINI_DEFAULT_MODEL,
    async extract(params) {
        return extractWithGemini(params);
    }
};
