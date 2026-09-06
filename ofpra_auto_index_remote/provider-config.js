(function (global) {
    const deprecatedModelAliases = {
        gemini: {
            "gemini-2.5-flash-lite-preview-09-2025": "gemini-2.5-flash-lite"
        }
    };

    // Shared by both local providers; declared once so options page and toolbar stay identical.
    const ollamaThinkingSetting = {
        key: "thinking",
        label: "Thinking",
        defaultValue: "off",
        choices: [
            {
                id: "off",
                label: "Off (fast)",
                shortLabel: "Thinking: off",
                hint: "The model answers directly. Recommended: the JSON shape is fixed, and some models never finish thinking on this task (gemma4:12b measured at 25k tokens without an answer). A few models ignore Off (qwen3-vl in Ollama 0.33) and need On."
            },
            {
                id: "on",
                label: "On (8k token budget)",
                shortLabel: "Thinking: on (8k)",
                hint: "Thinking-capable models reason before answering; output budget 8192 tokens. Measured 2026-09-05: gemma4:e4b ~20 s and qwen3.8:27b ~2 min, both with all fields right; gemma4:12b needs more and reads badly anyway."
            },
            {
                id: "on-large",
                label: "On, large budget (16k tokens)",
                shortLabel: "Thinking: on (16k)",
                hint: "Same, with a 16384-token budget. gemma4:12b then finishes in ~3 min on an M5 Pro without reading the page any better; slower machines or dense pages hit Chrome's hard 5-minute limit."
            }
        ]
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
        },
        ollama: {
            id: "ollama",
            label: "Ollama (local)",
            apiKeyLabel: "API Key (optional)",
            apiKeyPlaceholder: "Only needed behind an authenticating proxy",
            requiresApiKey: false,
            baseUrlLabel: "Ollama Server URL",
            defaultBaseUrl: "http://localhost:11434",
            // Use the Instruct variants: the bare "qwen3-vl" tags are the Thinking variants, which ignore
            // think:false in Ollama 0.33 and never answer within budget.
            defaultModel: "qwen3-vl:8b-instruct",
            implemented: true,
            // Provider-specific settings rendered by the options page and the toolbar, stored under providerOptions.ollama.
            settings: [ollamaThinkingSetting],
            // Placeholder list of common vision tags; Refresh replaces it with what is actually pulled.
            models: [
                { id: "qwen3-vl:8b-instruct", label: "Qwen3-VL 8B Instruct" },
                { id: "qwen3-vl:32b-instruct", label: "Qwen3-VL 32B Instruct (best single-shot, ~29 GB)" },
                { id: "qwen3-vl:4b-instruct", label: "Qwen3-VL 4B Instruct" },
                { id: "gemma4:e4b", label: "Gemma 4 E4B" },
                { id: "qwen2.5vl", label: "Qwen2.5-VL" },
                { id: "gemma3", label: "Gemma 3" },
                { id: "llama3.2-vision", label: "Llama 3.2 Vision" },
                { id: "minicpm-v", label: "MiniCPM-V" }
            ]
        },
        "ollama-ocr": {
            id: "ollama-ocr",
            label: "Ollama OCR + LLM (local)",
            apiKeyLabel: "API Key (optional)",
            apiKeyPlaceholder: "Only needed behind an authenticating proxy",
            requiresApiKey: false,
            baseUrlLabel: "Ollama Server URL",
            defaultBaseUrl: "http://localhost:11434",
            // The provider's "model" is the interpreter: it maps the OCR transcription onto the schema.
            modelLabel: "Interpreter model (structuring)",
            defaultModel: "gemma4:e4b",
            implemented: true,
            settings: [
                {
                    key: "ocrModel",
                    type: "model",
                    catalogKey: "ocrModels",
                    label: "OCR model (transcription)",
                    shortPrefix: "OCR: ",
                    defaultValue: "qwen3-vl:8b-instruct",
                    hint: "Transcribes the page first. Measured 2026-09-06 on a real OFPRA page (typed form + handwriting): qwen3-vl:8b-instruct read 10/14 handwritten key strings in 28 s (~8 GB resident); glm-ocr:bf16 (2 GB) 8/14 in 12 s with the typed text almost verbatim; deepseek-ocr looped. Refresh lists the OCR and vision models installed on the server.",
                    // Static fallback until Refresh has run.
                    choices: [
                        { id: "qwen3-vl:8b-instruct", label: "qwen3-vl:8b-instruct (best on handwriting)" },
                        { id: "glm-ocr:bf16", label: "glm-ocr:bf16 (fast, typed text)" },
                        { id: "deepseek-ocr:3b", label: "deepseek-ocr:3b" }
                    ]
                },
                {
                    key: "structuringInput",
                    label: "Interpreter input",
                    defaultValue: "text",
                    choices: [
                        {
                            id: "text",
                            label: "Transcription only (fast, any text model)",
                            shortLabel: "Input: text",
                            hint: "The interpreter only reads the OCR transcription; it does not need vision, so small text models qualify. Handwritten additions the OCR missed are lost."
                        },
                        {
                            id: "text+image",
                            label: "Transcription + image (vision model required)",
                            shortLabel: "Input: text+image",
                            hint: "The interpreter also sees the page, for layout, stamps and handwriting; it is told to trust the transcription for typed text. Costs ~1000-1500 extra tokens per page."
                        }
                    ]
                },
                ollamaThinkingSetting
            ],
            // Placeholder list; Refresh replaces it with the chat models installed on the server.
            models: [
                { id: "gemma4:e4b", label: "Gemma 4 E4B" },
                { id: "ministral-3:14b", label: "Ministral 3 14B" },
                { id: "gemma4:12b", label: "Gemma 4 12B" },
                { id: "qwen3-vl", label: "Qwen3-VL" }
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

    const providerOrder = ["gemini", "openai", "mistral", "ollama", "ollama-ocr"];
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

    function normalizeBaseUrl(value, fallback) {
        const trimmed = String(value || "").trim().replace(/\/+$/, "");
        return trimmed || fallback || "";
    }

    function cloneDefaultBaseUrlMap() {
        const baseUrls = {};
        providerOrder.forEach((providerId) => {
            if (providers[providerId].defaultBaseUrl) {
                baseUrls[providerId] = providers[providerId].defaultBaseUrl;
            }
        });
        return baseUrls;
    }

    function cloneDefaultProviderOptionMap() {
        const providerOptions = {};
        providerOrder.forEach((providerId) => {
            const settingsList = providers[providerId].settings || [];
            if (!settingsList.length) return;

            providerOptions[providerId] = {};
            settingsList.forEach((setting) => {
                providerOptions[providerId][setting.key] = setting.defaultValue;
            });
        });
        return providerOptions;
    }

    function normalizeModelSelection(providerId, modelId) {
        if (!modelId) return modelId;

        const aliasMap = deprecatedModelAliases[providerId];
        return aliasMap && aliasMap[modelId] ? aliasMap[modelId] : modelId;
    }

    function normalizeStoredSettings(data) {
        const selectedModelByProvider = cloneDefaultModelMap();
        const apiKeys = cloneEmptyApiKeyMap();
        const baseUrls = cloneDefaultBaseUrlMap();
        const providerOptions = cloneDefaultProviderOptionMap();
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
        if (data && data.baseUrls) {
            Object.keys(baseUrls).forEach((providerId) => {
                baseUrls[providerId] = normalizeBaseUrl(data.baseUrls[providerId], baseUrls[providerId]);
            });
        }
        if (data && data.providerOptions) {
            Object.keys(providerOptions).forEach((providerId) => {
                const stored = data.providerOptions[providerId] || {};
                (providers[providerId].settings || []).forEach((setting) => {
                    const value = stored[setting.key];
                    if (setting.type === "model") {
                        // Any installed tag is valid; the list only comes from discovery.
                        if (typeof value === "string" && value.trim()) {
                            providerOptions[providerId][setting.key] = value.trim();
                        }
                    } else if (setting.choices.some((choice) => choice.id === value)) {
                        providerOptions[providerId][setting.key] = value;
                    }
                });
            });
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
            baseUrls,
            providerOptions,
            imageInputPreference: data && data.imageInputPreference ? data.imageInputPreference : defaultImageInputPreference
        };
    }

    function buildStoragePayload(settings) {
        const normalized = normalizeStoredSettings(settings);

        return {
            selectedProvider: normalized.selectedProvider,
            selectedModelByProvider: normalized.selectedModelByProvider,
            apiKeys: normalized.apiKeys,
            baseUrls: normalized.baseUrls,
            providerOptions: normalized.providerOptions,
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

    // Ollama does not flag every image model: deepseek-ocr reports capabilities ["completion"]
    // although it only works on images. OCR models are vision models by definition.
    function isOllamaVisionModel(name, capabilities, family) {
        if (Array.isArray(capabilities) && capabilities.includes("vision")) return true;
        if (Array.isArray(capabilities) && !capabilities.includes("completion")) return false;
        return /ocr/i.test(String(name || "")) || /ocr/i.test(String(family || ""));
    }

    function buildOllamaHeaders(apiKey) {
        const headers = { "Content-Type": "application/json" };
        if (apiKey) {
            headers.Authorization = `Bearer ${apiKey}`;
        }
        return headers;
    }

    // Ollama answers 403 with an empty body when the request Origin is not in OLLAMA_ORIGINS,
    // which is always the case for a Chrome extension until the user allows it explicitly.
    function buildOllamaOriginHint() {
        const extensionId = global.chrome?.runtime?.id;
        const extensionOrigin = extensionId ? `chrome-extension://${extensionId}` : "chrome-extension://*";
        return `Ollama rejected this extension's origin (HTTP 403). Allow it in OLLAMA_ORIGINS, e.g. on macOS: launchctl setenv OLLAMA_ORIGINS "${extensionOrigin}" then quit and reopen Ollama; or start it with OLLAMA_ORIGINS="${extensionOrigin}" ollama serve.`;
    }

    async function fetchOllamaJson(url, init, serverUrl) {
        let response;
        try {
            response = await fetch(url, init);
        } catch (error) {
            throw new Error(`Cannot reach Ollama at ${serverUrl} (${error.message}). Make sure Ollama is running and the server URL is correct.`);
        }
        if (response.status === 403) {
            throw new Error(buildOllamaOriginHint());
        }
        return readJsonResponse(response);
    }

    function isOllamaOcrModel(name, family) {
        return /ocr/i.test(String(name || "")) || /ocr/i.test(String(family || ""));
    }

    // Every installed tag with its capabilities. Recent Ollama builds list capabilities directly in
    // /api/tags; otherwise ask /api/show. Builds that expose neither leave capabilities null.
    async function fetchOllamaInstalledModels(apiKey, baseUrl) {
        const serverUrl = normalizeBaseUrl(baseUrl, providers.ollama.defaultBaseUrl);
        const headers = buildOllamaHeaders(apiKey);
        const tags = await fetchOllamaJson(`${serverUrl}/api/tags`, { headers }, serverUrl);
        const installed = (tags.models || [])
            .map((model) => ({
                name: String(model?.name || model?.model || ""),
                family: model?.details?.family || "",
                capabilities: Array.isArray(model?.capabilities) ? model.capabilities : null
            }))
            .filter((model) => model.name);

        const missingCapabilities = installed.filter((model) => !model.capabilities);
        for (let index = 0; index < missingCapabilities.length; index += 4) {
            const chunk = missingCapabilities.slice(index, index + 4);
            const details = await Promise.all(chunk.map((model) => fetchOllamaJson(`${serverUrl}/api/show`, {
                method: "POST",
                headers,
                body: JSON.stringify({ model: model.name })
            }, serverUrl).catch(() => null)));

            chunk.forEach((model, position) => {
                model.capabilities = Array.isArray(details[position]?.capabilities) ? details[position].capabilities : null;
                model.family = model.family || details[position]?.details?.family || "";
            });
        }

        return installed;
    }

    // "ollama": models that can read the page themselves.
    async function fetchOllamaModels(apiKey, baseUrl) {
        const installed = await fetchOllamaInstalledModels(apiKey, baseUrl);
        return installed
            .filter((model) => !model.capabilities || isOllamaVisionModel(model.name, model.capabilities, model.family))
            .map((model) => toModelEntry(model.name));
    }

    // "ollama-ocr": interpreters are chat models (vision or not, OCR models excluded); OCR candidates
    // are OCR-family models first, then any other vision model.
    async function fetchOllamaOcrPipelineModels(apiKey, baseUrl) {
        const installed = await fetchOllamaInstalledModels(apiKey, baseUrl);
        const isChatModel = (model) => !model.capabilities || model.capabilities.includes("completion");
        const interpreters = installed
            .filter((model) => isChatModel(model) && !isOllamaOcrModel(model.name, model.family))
            .map((model) => toModelEntry(model.name));
        const ocrFamily = installed.filter((model) => isOllamaOcrModel(model.name, model.family) && isChatModel(model));
        const otherVision = installed.filter((model) => !isOllamaOcrModel(model.name, model.family)
            && model.capabilities && model.capabilities.includes("vision"));
        const ocrModels = sortModelEntries(ocrFamily.map((model) => toModelEntry(model.name)))
            .concat(sortModelEntries(otherVision.map((model) => toModelEntry(model.name))));

        return { models: interpreters, ocrModels };
    }

    const modelFetchers = {
        gemini: fetchGeminiModels,
        openai: fetchOpenAiModels,
        mistral: fetchMistralModels,
        ollama: fetchOllamaModels,
        "ollama-ocr": fetchOllamaOcrPipelineModels
    };

    // Runs from the options page only: content scripts must not call provider APIs directly.
    async function fetchProviderModels(providerId, apiKey, baseUrl) {
        const provider = getProviderConfig(providerId);
        const fetchModels = modelFetchers[provider.id];

        if (!fetchModels) {
            throw new Error(`Model discovery is not available for ${provider.label}.`);
        }
        if (!apiKey && provider.requiresApiKey !== false) {
            throw new Error(`Missing ${provider.label} API key.`);
        }

        const fetched = await fetchModels(apiKey, baseUrl);
        const rawModels = Array.isArray(fetched) ? fetched : fetched.models;
        const models = sortModelEntries(dedupeModelEntries(rawModels || []));

        if (!models.length) {
            throw new Error(provider.requiresApiKey === false
                ? `${provider.label} returned no usable model. Pull one first, e.g. ollama pull ${provider.defaultModel}.`
                : `${provider.label} returned no usable model for this key.`);
        }

        const catalog = { models, fetchedAt: Date.now() };
        // Extra lists feed "model" settings (e.g. the OCR model of the ollama-ocr provider).
        (provider.settings || []).forEach((setting) => {
            if (setting.type === "model" && setting.catalogKey && !Array.isArray(fetched) && Array.isArray(fetched[setting.catalogKey])) {
                catalog[setting.catalogKey] = dedupeModelEntries(fetched[setting.catalogKey]);
            }
        });
        return catalog;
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

            const catalog = { models, fetchedAt: Number(entry.fetchedAt) || 0 };
            (providers[providerId].settings || []).forEach((setting) => {
                if (setting.type === "model" && setting.catalogKey && Array.isArray(entry[setting.catalogKey])) {
                    catalog[setting.catalogKey] = dedupeModelEntries(entry[setting.catalogKey].map((model) => toModelEntry(model?.id, model?.label)));
                }
            });
            catalogs[providerId] = catalog;
        });

        return catalogs;
    }

    // Choices of a provider setting: fixed list, or for "model" settings the discovered list
    // (static fallback until Refresh has run). The current value is always present.
    function getProviderOptionChoices(providerId, setting, catalogs, currentValue) {
        const catalog = getModelCatalog(providerId, catalogs);
        const discovered = setting.type === "model" && catalog && Array.isArray(catalog[setting.catalogKey]) && catalog[setting.catalogKey].length
            ? catalog[setting.catalogKey]
            : null;
        const choices = (discovered || setting.choices || []).map((choice) => ({
            id: choice.id,
            label: choice.label || choice.id,
            shortLabel: choice.shortLabel || (setting.shortPrefix ? `${setting.shortPrefix}${choice.label || choice.id}` : null),
            hint: choice.hint || setting.hint || ""
        }));

        if (currentValue && !choices.some((choice) => choice.id === currentValue)) {
            choices.push({
                id: currentValue,
                label: `Custom: ${currentValue}`,
                shortLabel: setting.shortPrefix ? `${setting.shortPrefix}${currentValue}` : null,
                hint: setting.hint || ""
            });
        }
        return choices;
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
        normalizeBaseUrl,
        buildOllamaOriginHint,
        isOllamaVisionModel,
        modelCatalogStorageKey,
        modelCatalogMaxAgeMs,
        fetchProviderModels,
        normalizeModelCatalogs,
        getModelCatalog,
        getProviderModels,
        getProviderOptionChoices,
        isModelCatalogStale
    };
})(globalThis);
