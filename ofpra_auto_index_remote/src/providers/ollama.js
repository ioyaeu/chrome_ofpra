import {
    OLLAMA_DEFAULT_BASE_URL,
    OLLAMA_NUM_CTX,
    OLLAMA_REQUEST_TIMEOUT_MS,
    buildOllamaHeaders,
    buildOllamaPrompt,
    buildPeopleSchema,
    getOllamaImageMaxDim,
    isOllamaOcrModel,
    isOllamaVisionModel,
    normalizeOllamaBaseUrl,
    parseOllamaResponse,
    postOllamaChat,
    resolveOllamaThinking,
    showOllamaModel
} from "./ollama-shared.js";

export { OLLAMA_DEFAULT_BASE_URL, normalizeOllamaBaseUrl };

export const OLLAMA_PROVIDER_ID = "ollama";
// The bare "qwen3-vl" tag resolves to the Thinking variant, which ignores think:false in Ollama 0.33
// and never answers within budget; the Instruct variant answers directly (6.5 s on a real page).
export const OLLAMA_DEFAULT_MODEL = "qwen3-vl:8b-instruct";

// Single call: the vision model reads the page and fills the schema itself.
export async function extractWithOllama({ apiKey, model, base64Data, prompt, signal, baseUrl, providerOptions = {} }) {
    const modelToUse = model || OLLAMA_DEFAULT_MODEL;
    const serverUrl = normalizeOllamaBaseUrl(baseUrl);
    const headers = buildOllamaHeaders(apiKey);

    const { capabilities, family } = await showOllamaModel({ serverUrl, model: modelToUse, headers, signal });
    if (!isOllamaVisionModel(modelToUse, capabilities, family)) {
        throw new Error(`Model "${modelToUse}" has no vision capability on ${serverUrl}; pick a vision model.`);
    }

    const { supportsThinking, thinkingEnabled, maxTokens } = resolveOllamaThinking(capabilities, providerOptions);
    const payload = {
        model: modelToUse,
        messages: [
            {
                role: "user",
                content: buildOllamaPrompt(prompt),
                images: [base64Data]
            }
        ],
        format: buildPeopleSchema(),
        options: { num_predict: maxTokens, num_ctx: OLLAMA_NUM_CTX }
    };
    if (supportsThinking) {
        payload.think = thinkingEnabled;
    }

    const result = await postOllamaChat({ serverUrl, headers, payload, signal });

    try {
        return parseOllamaResponse(result, { thinkingEnabled, maxTokens, model: modelToUse });
    } catch (error) {
        // Measured 2026-09-05: deepseek-ocr transcribes a page perfectly with its own "Free OCR."
        // prompt but loops on the indexing prompt; glm-ocr echoes the JSON template back.
        if (isOllamaOcrModel(modelToUse, family)) {
            throw new Error(`${error.message} Note: OCR models like ${modelToUse} transcribe text but do not follow the indexing instructions; use the "Ollama OCR + LLM" provider, or pick a chat vision model (e.g. gemma4:e4b, qwen3-vl).`);
        }
        throw error;
    }
}

export const ollamaProvider = {
    id: OLLAMA_PROVIDER_ID,
    label: "Ollama",
    defaultModel: OLLAMA_DEFAULT_MODEL,
    defaultBaseUrl: OLLAMA_DEFAULT_BASE_URL,
    requiresApiKey: false,
    requestTimeoutMs: OLLAMA_REQUEST_TIMEOUT_MS,
    getImageMaxDim: getOllamaImageMaxDim,
    async extract(params) {
        return extractWithOllama(params);
    }
};
