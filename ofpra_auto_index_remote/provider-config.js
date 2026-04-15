(function (global) {
    const providers = {
        gemini: {
            id: "gemini",
            label: "Gemini",
            apiKeyLabel: "Gemini API Key",
            apiKeyPlaceholder: "Enter your Google AI API Key",
            defaultModel: "gemini-2.5-flash",
            implemented: true,
            models: [
                { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
                { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite" },
                { id: "gemini-3-flash-preview", label: "Gemini 3 Flash Preview" },
                { id: "gemini-3.1-flash-lite-preview", label: "Gemini 3.1 Flash Lite Preview" }
            ]
        },
        openai: {
            id: "openai",
            label: "OpenAI",
            apiKeyLabel: "OpenAI API Key",
            apiKeyPlaceholder: "Enter your OpenAI API Key",
            defaultModel: "gpt-5.4",
            implemented: true,
            models: [
                { id: "gpt-5.4", label: "GPT-5.4" },
                { id: "gpt-5.4-mini", label: "GPT-5.4 mini" },
                { id: "gpt-5.4-nano", label: "GPT-5.4 nano" },
                { id: "gpt-5.2", label: "GPT-5.2" },
                { id: "gpt-5.1", label: "GPT-5.1" },
                { id: "gpt-5", label: "GPT-5" },
                { id: "gpt-4.1", label: "GPT-4.1" },
                { id: "gpt-4o", label: "GPT-4o" },
                { id: "gpt-4o-mini", label: "GPT-4o mini" },
                { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
                { id: "gpt-4.1-nano", label: "GPT-4.1 nano" },
                { id: "gpt-5-mini", label: "GPT-5 mini" },
                { id: "gpt-5-nano", label: "GPT-5 nano" },
                { id: "o3", label: "o3" },
                { id: "o3-mini", label: "o3 mini" },
                { id: "o1", label: "o1" },
                { id: "o1-mini", label: "o1 mini" }
            ]
        },
        mistral: {
            id: "mistral",
            label: "Mistral",
            apiKeyLabel: "Mistral API Key",
            apiKeyPlaceholder: "Enter your Mistral API Key",
            defaultModel: "mistral-ocr-latest",
            implemented: true,
            models: [
                { id: "mistral-ocr-latest", label: "Mistral OCR Latest" },
                { id: "mistral-medium-2508", label: "Mistral Medium 3.1 Vision" },
                { id: "mistral-medium-2505", label: "Mistral Medium 2.5 Vision" }
            ]
        }
    };

    const imageInputPreferences = {
        resized: {
            id: "resized",
            label: "Prefer resized",
            hint: "Resize large images to reduce payload size before sending them to the provider."
        },
        full: {
            id: "full",
            label: "Prefer full size",
            hint: "Send the original image when possible, without resizing it first."
        }
    };

    const providerOrder = ["gemini", "openai", "mistral"];
    const defaultProviderId = "gemini";
    const defaultImageInputPreference = "resized";

    function getProviderConfig(providerId) {
        return providers[providerId] || providers[defaultProviderId];
    }

    function cloneDefaultModelMap() {
        const selectedModelByProvider = {};
        providerOrder.forEach((providerId) => {
            selectedModelByProvider[providerId] = providers[providerId].defaultModel;
        });
        return selectedModelByProvider;
    }

    function cloneEmptyApiKeyMap() {
        const apiKeys = {};
        providerOrder.forEach((providerId) => {
            apiKeys[providerId] = "";
        });
        return apiKeys;
    }

    function normalizeStoredSettings(data) {
        const selectedModelByProvider = cloneDefaultModelMap();
        const apiKeys = cloneEmptyApiKeyMap();
        const hasPerProviderModels = !!(data && data.selectedModelByProvider);
        const hasPerProviderApiKeys = !!(data && data.apiKeys);

        if (data && data.selectedModelByProvider) {
            Object.assign(selectedModelByProvider, data.selectedModelByProvider);
        }
        if (data && data.selectedModel && !hasPerProviderModels) {
            selectedModelByProvider.gemini = data.selectedModel;
        }
        if (data && data.apiKeys) {
            Object.assign(apiKeys, data.apiKeys);
        }
        if (data && data.apiKey && !hasPerProviderApiKeys) {
            apiKeys.gemini = data.apiKey;
        }

        providerOrder.forEach((providerId) => {
            if (!selectedModelByProvider[providerId]) {
                selectedModelByProvider[providerId] = providers[providerId].defaultModel;
            }
            if (!apiKeys[providerId]) {
                apiKeys[providerId] = "";
            }
        });

        return {
            selectedProvider: data && data.selectedProvider ? data.selectedProvider : defaultProviderId,
            selectedModelByProvider,
            apiKeys,
            imageInputPreference: data && data.imageInputPreference ? data.imageInputPreference : defaultImageInputPreference
        };
    }

    function buildStoragePayload(settings) {
        const normalized = normalizeStoredSettings(settings);

        return {
            selectedProvider: normalized.selectedProvider,
            selectedModelByProvider: normalized.selectedModelByProvider,
            apiKeys: normalized.apiKeys,
            imageInputPreference: normalized.imageInputPreference,
            apiKey: normalized.apiKeys.gemini,
            selectedModel: normalized.selectedModelByProvider.gemini
        };
    }

    global.OFPRA_PROVIDER_OPTIONS = {
        providers,
        imageInputPreferences,
        providerOrder,
        defaultProviderId,
        defaultImageInputPreference,
        getProviderConfig,
        normalizeStoredSettings,
        buildStoragePayload
    };
})(globalThis);
