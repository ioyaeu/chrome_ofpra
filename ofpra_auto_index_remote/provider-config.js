(function (global) {
    const deprecatedModelAliases = {
        gemini: {
            "gemini-2.5-flash-lite-preview-09-2025": "gemini-2.5-flash-lite"
        }
    };

    const providers = {
        gemini: {
            id: "gemini",
            label: "Gemini",
            apiKeyLabel: "Gemini API Key",
            apiKeyPlaceholder: "Enter your Google AI API Key",
            defaultModel: "gemini-2.5-flash",
            implemented: true,
            models: [
                { id: "gemini-2.5-flash", label: "2.5 Flash" },
                { id: "gemini-3-flash-preview", label: "3 Flash Preview" },
                { id: "gemini-2.5-flash-lite", label: "2.5 Flash Lite" },
                { id: "gemini-3.1-flash-lite-preview", label: " 3.1 Flash Lite Preview" },
                { id: "gemini-3.1-flash-lite-preview-03-2026", label: " 3.1 Flash Lite Preview (03-2026)" },
                { id: "gemini-flash-lite-latest", label: "Flash Lite Latest" }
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
                { id: "gpt-5-mini", label: "GPT-5 mini" },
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

    function normalizeModelSelection(providerId, modelId) {
        if (!modelId) return modelId;

        const aliasMap = deprecatedModelAliases[providerId];
        return aliasMap && aliasMap[modelId] ? aliasMap[modelId] : modelId;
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
            selectedModelByProvider[providerId] = normalizeModelSelection(
                providerId,
                selectedModelByProvider[providerId]
            );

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

    const modelCatalogStorageKey = "providerModelCatalogs";
    const modelCatalogMaxAgeMs = 24 * 60 * 60 * 1000;

    const supportedOpenAiModelPattern = /^(gpt-|o1|o3|o4|chatgpt-)/i;
    const excludedOpenAiModelPattern = /embedding|moderation|tts|whisper|audio|realtime|transcribe|image|dall-e|sora|search|davinci|babbage|instruct/i;
    const excludedGeminiModelPattern = /embedding|aqa|imagen|veo|tts|learnlm|gemma/i;

    function toModelEntry(id, label) {
        return { id, label: label || id };
    }

    function dedupeModelEntries(models) {
        const seen = new Set();
        return models.filter((model) => {
            if (!model || !model.id || seen.has(model.id)) return false;
            seen.add(model.id);
            return true;
        });
    }

    function sortModelEntries(models) {
        return models.slice().sort((a, b) => a.id.localeCompare(b.id));
    }

    async function readJsonResponse(response) {
        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
            throw new Error(payload?.error?.message || payload?.message || `HTTP ${response.status}`);
        }
        return payload;
    }

    async function fetchGeminiModels(apiKey) {
        const collected = [];
        let pageToken = "";

        for (let page = 0; page < 5; page += 1) {
            const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
            url.searchParams.set("key", apiKey);
            url.searchParams.set("pageSize", "200");
            if (pageToken) url.searchParams.set("pageToken", pageToken);

            const payload = await readJsonResponse(await fetch(url.toString()));

            (payload.models || []).forEach((model) => {
                const id = String(model.name || "").replace(/^models\//, "");
                const generationMethods = model.supportedGenerationMethods || [];

                if (!id || !generationMethods.includes("generateContent")) return;
                if (excludedGeminiModelPattern.test(id)) return;

                collected.push(toModelEntry(id, model.displayName));
            });

            pageToken = payload.nextPageToken || "";
            if (!pageToken) break;
        }

        return collected;
    }

    async function fetchOpenAiModels(apiKey) {
        const payload = await readJsonResponse(await fetch("https://api.openai.com/v1/models", {
            headers: { Authorization: `Bearer ${apiKey}` }
        }));

        return (payload.data || [])
            .map((model) => String(model?.id || ""))
            .filter((id) => id && supportedOpenAiModelPattern.test(id) && !excludedOpenAiModelPattern.test(id))
            .map((id) => toModelEntry(id));
    }

    async function fetchMistralModels(apiKey) {
        const payload = await readJsonResponse(await fetch("https://api.mistral.ai/v1/models", {
            headers: { Authorization: `Bearer ${apiKey}` }
        }));

        return (payload.data || [])
            .filter((model) => model?.capabilities?.vision === true || /ocr/i.test(String(model?.id || "")))
            .map((model) => toModelEntry(String(model.id), model.name));
    }

    const modelFetchers = {
        gemini: fetchGeminiModels,
        openai: fetchOpenAiModels,
        mistral: fetchMistralModels
    };

    // Runs from the options page only: content scripts must not call provider APIs directly.
    async function fetchProviderModels(providerId, apiKey) {
        const provider = getProviderConfig(providerId);
        const fetchModels = modelFetchers[provider.id];

        if (!fetchModels) {
            throw new Error(`Model discovery is not available for ${provider.label}.`);
        }
        if (!apiKey) {
            throw new Error(`Missing ${provider.label} API key.`);
        }

        const models = sortModelEntries(dedupeModelEntries(await fetchModels(apiKey)));

        if (!models.length) {
            throw new Error(`${provider.label} returned no usable model for this key.`);
        }

        return { models, fetchedAt: Date.now() };
    }

    function normalizeModelCatalogs(data) {
        const stored = (data && data[modelCatalogStorageKey]) || data || {};
        const catalogs = {};

        providerOrder.forEach((providerId) => {
            const entry = stored[providerId];
            const models = Array.isArray(entry && entry.models)
                ? dedupeModelEntries(entry.models.map((model) => toModelEntry(model?.id, model?.label)))
                : [];

            if (!models.length) return;

            catalogs[providerId] = { models, fetchedAt: Number(entry.fetchedAt) || 0 };
        });

        return catalogs;
    }

    function getModelCatalog(providerId, catalogs) {
        const provider = getProviderConfig(providerId);
        return (catalogs && catalogs[provider.id]) || null;
    }

    function getProviderModels(providerId, catalogs) {
        const provider = getProviderConfig(providerId);
        const catalog = getModelCatalog(provider.id, catalogs);
        return catalog ? catalog.models : provider.models;
    }

    function isModelCatalogStale(catalog) {
        return !catalog || !catalog.fetchedAt || (Date.now() - catalog.fetchedAt) > modelCatalogMaxAgeMs;
    }

    global.OFPRA_PROVIDER_OPTIONS = {
        providers,
        imageInputPreferences,
        providerOrder,
        defaultProviderId,
        defaultImageInputPreference,
        getProviderConfig,
        normalizeStoredSettings,
        buildStoragePayload,
        modelCatalogStorageKey,
        modelCatalogMaxAgeMs,
        fetchProviderModels,
        normalizeModelCatalogs,
        getModelCatalog,
        getProviderModels,
        isModelCatalogStale
    };
})(globalThis);
