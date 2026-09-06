import { GEMINI_PROVIDER_ID, geminiProvider } from "./providers/gemini.js";
import { MISTRAL_PROVIDER_ID, mistralProvider } from "./providers/mistral.js";
import { OLLAMA_OCR_PROVIDER_ID, ollamaOcrProvider } from "./providers/ollama-ocr.js";
import { OLLAMA_PROVIDER_ID, ollamaProvider } from "./providers/ollama.js";
import { OPENAI_PROVIDER_ID, openaiProvider } from "./providers/openai.js";

const GEMINI_DEPRECATED_MODEL_ALIASES = {
    "gemini-2.5-flash-lite-preview-09-2025": "gemini-2.5-flash-lite"
};

const providers = {
    [GEMINI_PROVIDER_ID]: geminiProvider,
    [OPENAI_PROVIDER_ID]: openaiProvider,
    [MISTRAL_PROVIDER_ID]: mistralProvider,
    [OLLAMA_PROVIDER_ID]: ollamaProvider,
    [OLLAMA_OCR_PROVIDER_ID]: ollamaOcrProvider
};

export function getProvider(providerId) {
    return providers[providerId] || null;
}

export function resolveProviderSettings(settings = {}) {
    const resolvedProviderId = settings.selectedProvider || GEMINI_PROVIDER_ID;
    const provider = getProvider(resolvedProviderId) || providers[GEMINI_PROVIDER_ID];

    const apiKey = settings.apiKeys?.[resolvedProviderId] || (resolvedProviderId === GEMINI_PROVIDER_ID ? settings.apiKey || "" : "");
    const rawModel = settings.selectedModelByProvider?.[resolvedProviderId]
        || (resolvedProviderId === GEMINI_PROVIDER_ID ? settings.selectedModel : "")
        || provider.defaultModel;
    const model = resolvedProviderId === GEMINI_PROVIDER_ID
        ? (GEMINI_DEPRECATED_MODEL_ALIASES[rawModel] || rawModel)
        : rawModel;
    // Only self-hosted providers expose a configurable endpoint.
    const storedBaseUrl = String(settings.baseUrls?.[resolvedProviderId] || "").trim().replace(/\/+$/, "");
    const baseUrl = provider.defaultBaseUrl ? (storedBaseUrl || provider.defaultBaseUrl) : null;

    return {
        provider,
        providerId: resolvedProviderId,
        apiKey,
        model,
        baseUrl,
        providerOptions: settings.providerOptions?.[resolvedProviderId] || {}
    };
}
