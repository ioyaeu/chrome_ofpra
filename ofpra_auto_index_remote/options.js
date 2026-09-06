const providerSelect = document.getElementById("provider");
const apiKeyInput = document.getElementById("apiKey");
const apiKeyLabel = document.getElementById("apiKeyLabel");
const baseUrlField = document.getElementById("baseUrlField");
const baseUrlInput = document.getElementById("baseUrl");
const baseUrlLabel = document.getElementById("baseUrlLabel");
const baseUrlHint = document.getElementById("baseUrlHint");
const modelSelect = document.getElementById("model");
const modelFieldLabel = document.querySelector('label[for="model"]');
const customModelField = document.getElementById("customModelField");
const customModelInput = document.getElementById("customModel");
const providerOptionsFields = document.getElementById("providerOptionsFields");
const imageInputPreferenceSelect = document.getElementById("imageInputPreference");
const imageInputPreferenceHint = document.getElementById("imageInputPreferenceHint");
const providerHint = document.getElementById("providerHint");
const refreshModelsButton = document.getElementById("refreshModels");
const modelCatalogHint = document.getElementById("modelCatalogHint");
const status = document.getElementById("status");

let currentSettings = OFPRA_PROVIDER_OPTIONS.normalizeStoredSettings({});
let lastRenderedProviderId = currentSettings.selectedProvider;
let modelCatalogs = {};

function persistCurrentSettings() {
    syncCurrentProviderInputsIntoState();

    return new Promise((resolve, reject) => {
        chrome.storage.sync.set(OFPRA_PROVIDER_OPTIONS.buildStoragePayload(currentSettings), () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve();
        });
    });
}

function getCurrentProviderId() {
    return providerSelect.value || OFPRA_PROVIDER_OPTIONS.defaultProviderId;
}

function getCurrentProvider() {
    return OFPRA_PROVIDER_OPTIONS.getProviderConfig(getCurrentProviderId());
}

function getCurrentImageInputPreference() {
    return imageInputPreferenceSelect.value || OFPRA_PROVIDER_OPTIONS.defaultImageInputPreference;
}

function getCurrentBaseUrl() {
    const provider = getCurrentProvider();
    return provider.defaultBaseUrl
        ? OFPRA_PROVIDER_OPTIONS.normalizeBaseUrl(baseUrlInput.value, provider.defaultBaseUrl)
        : null;
}

// Self-hosted endpoints outside the manifest's localhost grants need a runtime host permission.
// Must be called synchronously from a click handler so Chrome still sees the user gesture.
async function ensureBaseUrlPermission(baseUrl) {
    if (!baseUrl || !chrome.permissions) return true;

    let origin;
    try {
        origin = `${new URL(baseUrl).origin}/*`;
    } catch {
        throw new Error(`Invalid server URL: ${baseUrl}`);
    }

    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
        throw new Error(`Access to ${origin} was not granted; the extension cannot reach this server.`);
    }
    return true;
}

function getCurrentModelValue() {
    if (modelSelect.value === "__custom__") {
        return customModelInput.value.trim();
    }
    return modelSelect.value;
}

function renderProviderOptions() {
    providerSelect.innerHTML = "";
    OFPRA_PROVIDER_OPTIONS.providerOrder.forEach((providerId) => {
        const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
        const option = document.createElement("option");
        option.value = provider.id;
        option.textContent = provider.label;
        providerSelect.appendChild(option);
    });
}

function renderModelOptions(providerId, selectedModel) {
    const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
    const availableModels = OFPRA_PROVIDER_OPTIONS.getProviderModels(providerId, modelCatalogs);
    const knownModelIds = availableModels.map((model) => model.id);

    modelSelect.innerHTML = "";
    availableModels.forEach((model) => {
        const option = document.createElement("option");
        option.value = model.id;
        option.textContent = model.label;
        modelSelect.appendChild(option);
    });

    const useCustomModel = selectedModel && !knownModelIds.includes(selectedModel);
    const customOption = document.createElement("option");
    customOption.value = "__custom__";
    customOption.textContent = "Custom model ID";
    modelSelect.appendChild(customOption);

    if (useCustomModel) {
        modelSelect.value = "__custom__";
        customModelField.style.display = "block";
        customModelInput.value = selectedModel;
    } else {
        modelSelect.value = selectedModel || provider.defaultModel;
        customModelField.style.display = "none";
        customModelInput.value = "";
    }
}

// Provider-specific selects (e.g. Ollama "Thinking"), declared in provider.settings.
function renderProviderOptionFields(providerId) {
    const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
    const values = currentSettings.providerOptions[providerId] || {};

    providerOptionsFields.innerHTML = "";
    (provider.settings || []).forEach((setting) => {
        const currentValue = values[setting.key] || setting.defaultValue;
        // "model" settings list what Refresh discovered (static fallback before that).
        const choices = OFPRA_PROVIDER_OPTIONS.getProviderOptionChoices(providerId, setting, modelCatalogs, currentValue);
        const field = document.createElement("div");
        field.className = "field";

        const label = document.createElement("label");
        label.htmlFor = `providerOption-${setting.key}`;
        label.textContent = `${setting.label} (${provider.label}):`;

        const select = document.createElement("select");
        select.id = `providerOption-${setting.key}`;
        select.dataset.optionKey = setting.key;
        choices.forEach((choice) => {
            const option = document.createElement("option");
            option.value = choice.id;
            option.textContent = choice.label;
            select.appendChild(option);
        });
        select.value = currentValue;

        const hint = document.createElement("div");
        hint.className = "hint";
        const refreshHint = () => {
            const choice = choices.find((entry) => entry.id === select.value) || choices[0];
            hint.textContent = (choice && choice.hint) || setting.hint || "";
        };
        select.addEventListener("change", () => {
            syncCurrentProviderInputsIntoState();
            refreshHint();
        });
        refreshHint();

        field.appendChild(label);
        field.appendChild(select);
        field.appendChild(hint);
        providerOptionsFields.appendChild(field);
    });
}

function persistModelCatalogs() {
    return new Promise((resolve, reject) => {
        chrome.storage.local.set({ [OFPRA_PROVIDER_OPTIONS.modelCatalogStorageKey]: modelCatalogs }, () => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve();
        });
    });
}

function refreshModelCatalogHint(providerId) {
    const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
    const catalog = OFPRA_PROVIDER_OPTIONS.getModelCatalog(providerId, modelCatalogs);

    if (!catalog) {
        modelCatalogHint.textContent = `Built-in list for ${provider.label} (${provider.models.length} models). Refresh to load the live list from the API.`;
        return;
    }

    const fetchedAt = new Date(catalog.fetchedAt).toLocaleString();
    const staleSuffix = OFPRA_PROVIDER_OPTIONS.isModelCatalogStale(catalog) ? " - refresh recommended" : "";
    modelCatalogHint.textContent = `${catalog.models.length} models fetched from ${provider.label} on ${fetchedAt}${staleSuffix}.`;
}

function renderImageInputPreferenceOptions() {
    imageInputPreferenceSelect.innerHTML = "";

    Object.values(OFPRA_PROVIDER_OPTIONS.imageInputPreferences).forEach((preference) => {
        const option = document.createElement("option");
        option.value = preference.id;
        option.textContent = preference.label;
        imageInputPreferenceSelect.appendChild(option);
    });
}

function refreshImageInputPreferenceField() {
    const preferenceId = currentSettings.imageInputPreference || OFPRA_PROVIDER_OPTIONS.defaultImageInputPreference;
    const preference = OFPRA_PROVIDER_OPTIONS.imageInputPreferences[preferenceId]
        || OFPRA_PROVIDER_OPTIONS.imageInputPreferences[OFPRA_PROVIDER_OPTIONS.defaultImageInputPreference];

    imageInputPreferenceSelect.value = preference.id;
    imageInputPreferenceHint.textContent = preference.hint;
}

function refreshProviderFields() {
    const providerId = getCurrentProviderId();
    const provider = getCurrentProvider();
    const selectedModel = currentSettings.selectedModelByProvider[providerId] || provider.defaultModel;

    apiKeyLabel.textContent = `${provider.apiKeyLabel}:`;
    modelFieldLabel.textContent = `${provider.modelLabel || "Model"}:`;
    apiKeyInput.placeholder = provider.apiKeyPlaceholder;
    apiKeyInput.value = currentSettings.apiKeys[providerId] || "";
    if (provider.defaultBaseUrl) {
        baseUrlLabel.textContent = `${provider.baseUrlLabel || "Server URL"}:`;
        baseUrlInput.placeholder = provider.defaultBaseUrl;
        baseUrlInput.value = currentSettings.baseUrls[providerId] || provider.defaultBaseUrl;
        baseUrlHint.textContent = `Models must be pulled first (ollama pull <model>), and Ollama must allow this extension: OLLAMA_ORIGINS="chrome-extension://${chrome.runtime.id}" (Test Connection checks it). A non-localhost URL asks for extra host access when saved.`;
        baseUrlField.style.display = "block";
    } else {
        baseUrlField.style.display = "none";
    }
    providerHint.textContent = provider.implemented
        ? `Configured provider: ${provider.label}`
        : `${provider.label} is prepared in the UI but not wired into extraction yet.`;
    renderModelOptions(providerId, selectedModel);
    refreshModelCatalogHint(providerId);
    renderProviderOptionFields(providerId);
    lastRenderedProviderId = providerId;
}

function syncCurrentProviderInputsIntoState() {
    const providerId = getCurrentProviderId();
    currentSettings.selectedProvider = providerId;
    currentSettings.apiKeys[providerId] = apiKeyInput.value.trim();
    currentSettings.selectedModelByProvider[providerId] = getCurrentModelValue() || OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId).defaultModel;
    const baseUrl = getCurrentBaseUrl();
    if (baseUrl) {
        currentSettings.baseUrls[providerId] = baseUrl;
    }
    providerOptionsFields.querySelectorAll("select[data-option-key]").forEach((select) => {
        currentSettings.providerOptions[providerId] = currentSettings.providerOptions[providerId] || {};
        currentSettings.providerOptions[providerId][select.dataset.optionKey] = select.value;
    });
    currentSettings.imageInputPreference = getCurrentImageInputPreference();
}

async function testGeminiConnection(apiKey, model) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}?key=${apiKey}`);
    const result = await response.json();
    if (!result.name) {
        throw new Error(result.error?.message || "Unknown Gemini error");
    }
}

async function testOpenAIConnection(apiKey, model) {
    const response = await fetch(`https://api.openai.com/v1/models/${model}`, {
        headers: {
            Authorization: `Bearer ${apiKey}`
        }
    });
    const result = await response.json();
    if (!response.ok || !result.id) {
        throw new Error(result.error?.message || "Unknown OpenAI error");
    }
}

async function testMistralConnection(apiKey, model) {
    const response = await fetch("https://api.mistral.ai/v1/models", {
        headers: {
            Authorization: `Bearer ${apiKey}`
        }
    });
    const result = await response.json();
    const modelFound = Array.isArray(result.data) && result.data.some((entry) => entry.id === model || entry.name === model);

    if (!response.ok || !modelFound) {
        throw new Error(result.message || `Model ${model} is not available for this Mistral key.`);
    }
}

// POST on purpose: it carries the Origin header exactly like the extraction call,
// so an OLLAMA_ORIGINS misconfiguration shows up here instead of mid-indexing.
async function probeOllamaModel(apiKey, model, baseUrl) {
    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
    }

    let response;
    try {
        response = await fetch(`${baseUrl}/api/show`, { method: "POST", headers, body: JSON.stringify({ model }) });
    } catch (error) {
        throw new Error(`Cannot reach Ollama at ${baseUrl} (${error.message}). Is it running?`);
    }

    if (response.status === 403) {
        throw new Error(OFPRA_PROVIDER_OPTIONS.buildOllamaOriginHint());
    }
    const result = await response.json().catch(() => ({}));
    if (response.status === 404) {
        throw new Error(`Model ${model} is not installed on this Ollama server. Run: ollama pull ${model}`);
    }
    if (!response.ok) {
        throw new Error(result.error || `Ollama returned HTTP ${response.status}`);
    }
    return {
        capabilities: Array.isArray(result.capabilities) ? result.capabilities : null,
        family: result.details?.family || ""
    };
}

function assertOllamaVision(model, info, role) {
    if (info.capabilities && !OFPRA_PROVIDER_OPTIONS.isOllamaVisionModel(model, info.capabilities, info.family)) {
        throw new Error(`${role} ${model} has no vision capability; pick a vision model.`);
    }
}

async function testOllamaConnection(apiKey, model, baseUrl) {
    assertOllamaVision(model, await probeOllamaModel(apiKey, model, baseUrl), "Model");
}

async function testOllamaOcrConnection(apiKey, model, baseUrl, options) {
    const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig("ollama-ocr");
    const ocrSetting = provider.settings.find((setting) => setting.key === "ocrModel");
    const ocrModel = (options.ocrModel || "").trim() || ocrSetting.defaultValue;

    assertOllamaVision(ocrModel, await probeOllamaModel(apiKey, ocrModel, baseUrl), "OCR model");
    const interpreter = await probeOllamaModel(apiKey, model, baseUrl);
    if (options.structuringInput === "text+image") {
        assertOllamaVision(model, interpreter, "Interpreter");
    }
}

providerSelect.addEventListener("change", () => {
    currentSettings.apiKeys[lastRenderedProviderId] = apiKeyInput.value.trim();
    currentSettings.selectedModelByProvider[lastRenderedProviderId] = getCurrentModelValue() || OFPRA_PROVIDER_OPTIONS.getProviderConfig(lastRenderedProviderId).defaultModel;
    currentSettings.selectedProvider = providerSelect.value;
    refreshProviderFields();
});

modelSelect.addEventListener("change", () => {
    customModelField.style.display = modelSelect.value === "__custom__" ? "block" : "none";
    if (modelSelect.value !== "__custom__") {
        syncCurrentProviderInputsIntoState();
    }
});

customModelInput.addEventListener("input", () => {
    syncCurrentProviderInputsIntoState();
});

apiKeyInput.addEventListener("input", () => {
    syncCurrentProviderInputsIntoState();
});

baseUrlInput.addEventListener("input", () => {
    syncCurrentProviderInputsIntoState();
});

imageInputPreferenceSelect.addEventListener("change", () => {
    syncCurrentProviderInputsIntoState();
    refreshImageInputPreferenceField();
});

refreshModelsButton.addEventListener("click", async () => {
    syncCurrentProviderInputsIntoState();

    const providerId = getCurrentProviderId();
    const provider = OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
    const apiKey = currentSettings.apiKeys[providerId];
    const baseUrl = currentSettings.baseUrls[providerId] || null;
    const selectedModel = currentSettings.selectedModelByProvider[providerId];
    const permissionRequest = ensureBaseUrlPermission(baseUrl);

    refreshModelsButton.disabled = true;
    status.textContent = `Fetching ${provider.label} models...`;
    status.style.color = "blue";

    try {
        await permissionRequest;
        modelCatalogs[providerId] = await OFPRA_PROVIDER_OPTIONS.fetchProviderModels(providerId, apiKey, baseUrl);
        await persistModelCatalogs();

        renderModelOptions(providerId, selectedModel);
        refreshModelCatalogHint(providerId);
        syncCurrentProviderInputsIntoState();
        renderProviderOptionFields(providerId);

        status.textContent = `${modelCatalogs[providerId].models.length} ${provider.label} models loaded.`;
        status.style.color = "green";
    } catch (error) {
        status.textContent = `Model refresh failed: ${error.message}`;
        status.style.color = "red";
    } finally {
        refreshModelsButton.disabled = false;
    }
});

document.getElementById("save").addEventListener("click", () => {
    syncCurrentProviderInputsIntoState();
    const permissionRequest = ensureBaseUrlPermission(currentSettings.baseUrls[getCurrentProviderId()] || null);

    permissionRequest.then(() => persistCurrentSettings()).then(() => {
        status.textContent = "Settings saved!";
        status.style.color = "green";
        setTimeout(() => { status.textContent = ""; }, 2000);
    }).catch((error) => {
        status.textContent = `Save failed: ${error.message}`;
        status.style.color = "red";
    });
});

chrome.storage.local.get(OFPRA_PROVIDER_OPTIONS.modelCatalogStorageKey, (localData) => {
    modelCatalogs = OFPRA_PROVIDER_OPTIONS.normalizeModelCatalogs(localData);

    chrome.storage.sync.get(["apiKey", "selectedModel", "selectedProvider", "selectedModelByProvider", "apiKeys", "baseUrls", "providerOptions", "imageInputPreference"], (data) => {
        currentSettings = OFPRA_PROVIDER_OPTIONS.normalizeStoredSettings(data);
        renderProviderOptions();
        renderImageInputPreferenceOptions();
        providerSelect.value = currentSettings.selectedProvider;
        refreshImageInputPreferenceField();
        refreshProviderFields();
    });
});

document.getElementById("test").addEventListener("click", async () => {
    syncCurrentProviderInputsIntoState();
    const permissionRequest = ensureBaseUrlPermission(currentSettings.baseUrls[getCurrentProviderId()] || null);

    try {
        await permissionRequest;
        await persistCurrentSettings();
    } catch (error) {
        status.textContent = `Save failed before test: ${error.message}`;
        status.style.color = "red";
        return;
    }

    const providerId = getCurrentProviderId();
    const provider = getCurrentProvider();
    const apiKey = currentSettings.apiKeys[providerId];
    const baseUrl = currentSettings.baseUrls[providerId] || null;
    const model = currentSettings.selectedModelByProvider[providerId];

    status.textContent = `Testing ${provider.label} / ${model}...`;
    status.style.color = "blue";

    if (!apiKey && provider.requiresApiKey !== false) {
        status.textContent = `Missing ${provider.label} API key.`;
        status.style.color = "red";
        return;
    }

    try {
        if (providerId === "gemini") {
            await testGeminiConnection(apiKey, model);
        } else if (providerId === "openai") {
            await testOpenAIConnection(apiKey, model);
        } else if (providerId === "mistral") {
            await testMistralConnection(apiKey, model);
        } else if (providerId === "ollama") {
            await testOllamaConnection(apiKey, model, baseUrl);
        } else if (providerId === "ollama-ocr") {
            await testOllamaOcrConnection(apiKey, model, baseUrl, currentSettings.providerOptions["ollama-ocr"] || {});
        } else {
            throw new Error(`Unknown provider: ${providerId}`);
        }

        status.textContent = providerId === "ollama-ocr"
            ? `Connection Successful! OCR model ${(currentSettings.providerOptions["ollama-ocr"] || {}).ocrModel || "deepseek-ocr:3b"} and interpreter ${model} are available.`
            : `Connection Successful! Model ${model} is available for ${provider.label}.`;
        status.style.color = "green";
    } catch (e) {
        status.textContent = `Test Failed: ${e.message}`;
        status.style.color = "red";
    }
});
