import { GEMINI_PROVIDER_ID, geminiProvider } from "./providers/gemini.js";
import { MISTRAL_PROVIDER_ID, mistralProvider } from "./providers/mistral.js";
import { OPENAI_PROVIDER_ID, openaiProvider } from "./providers/openai.js";

const providers = {
    [GEMINI_PROVIDER_ID]: geminiProvider,
    [OPENAI_PROVIDER_ID]: openaiProvider,
    [MISTRAL_PROVIDER_ID]: mistralProvider
};

export function getProvider(providerId) {
    return providers[providerId] || null;
}

export function resolveProviderSettings(settings = {}) {
    const resolvedProviderId = settings.selectedProvider || GEMINI_PROVIDER_ID;
    const provider = getProvider(resolvedProviderId) || providers[GEMINI_PROVIDER_ID];

    const apiKey = settings.apiKeys?.[resolvedProviderId] || (resolvedProviderId === GEMINI_PROVIDER_ID ? settings.apiKey || "" : "");
    const model = settings.selectedModelByProvider?.[resolvedProviderId] || (resolvedProviderId === GEMINI_PROVIDER_ID ? settings.selectedModel : "") || provider.defaultModel;

    return {
        provider,
        providerId: resolvedProviderId,
        apiKey,
        model
    };
}
