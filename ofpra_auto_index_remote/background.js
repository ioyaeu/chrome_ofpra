import { buildIndexingPrompt } from "./src/indexing-prompt.js";
import { normalizeIndexingResponse } from "./src/indexing-schema.js";
import { resolveProviderSettings } from "./src/provider-registry.js";
import { GEMINI_PROVIDER_ID } from "./src/providers/gemini.js";
import { OPENAI_DEFAULT_MODEL, openaiProvider } from "./src/providers/openai.js";

// Background script for OFPRA Auto-Index

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "extractDataSingle") {
        handleExtractionSingle(request, sender.tab.id, sendResponse);
        return true;
    }
});

async function resizeImageBlobIfNeeded(imageBlob, maxDim) {
    if (!maxDim || typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
        return imageBlob;
    }

    const imageBitmap = await createImageBitmap(imageBlob);
    const originalWidth = imageBitmap.width;
    const originalHeight = imageBitmap.height;
    let targetWidth = originalWidth;
    let targetHeight = originalHeight;

    if (originalWidth <= maxDim && originalHeight <= maxDim) {
        imageBitmap.close();
        return imageBlob;
    }

    if (originalWidth >= originalHeight) {
        targetWidth = maxDim;
        targetHeight = Math.round((originalHeight * maxDim) / originalWidth);
    } else {
        targetHeight = maxDim;
        targetWidth = Math.round((originalWidth * maxDim) / originalHeight);
    }

    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const context = canvas.getContext("2d");
    if (!context) {
        imageBitmap.close();
        return imageBlob;
    }

    context.drawImage(imageBitmap, 0, 0, targetWidth, targetHeight);
    imageBitmap.close();

    return canvas.convertToBlob({
        type: imageBlob.type || "image/jpeg",
        quality: 0.9
    });
}

function sendStatus(tabId, status) {
    if (tabId) {
        // Use a callback to catch lastError in case the tab was closed or port broke
        chrome.tabs.sendMessage(tabId, { action: "extractionStatus", status: status }, () => {
            if (chrome.runtime.lastError) {
                // Silently ignore: tab might be reloaded or closed
            }
        });
    }
    console.log("Status:", status);
}

async function extractWithProviderTimeout(provider, params, timeoutMs = provider.requestTimeoutMs || 120000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await provider.extract({
            ...params,
            signal: controller.signal
        });
    } finally {
        clearTimeout(timeoutId);
    }
}

// -----------------------------------------------------
// SINGLE VISION Logic
// -----------------------------------------------------
async function handleExtractionSingle(request, tabId, sendResponse) {
    const imageUrl = request.imageUrl;
    sendStatus(tabId, "Starting single extraction for: " + imageUrl);

    try {
        const settings = await chrome.storage.sync.get([
            "apiKey",
            "selectedModel",
            "selectedProvider",
            "selectedModelByProvider",
            "apiKeys",
            "baseUrls",
            "providerOptions",
            "imageInputPreference"
        ]);
        const { provider, providerId, apiKey, model, baseUrl, providerOptions } = resolveProviderSettings(settings);
        const imageInputPreference = settings.imageInputPreference === "full" ? "full" : "resized";

        if (provider.id !== providerId) {
            sendResponse({ error: `Provider ${providerId} is not available in this build.` });
            return;
        }

        if (!apiKey && provider.requiresApiKey !== false) {
            sendStatus(tabId, "Error: Missing API Key");
            sendResponse({ error: `Missing ${provider.label} API Key. Please configure it in extension options.` });
            return;
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout

        const imageResponse = await fetch(imageUrl, { signal: controller.signal });
        if (!imageResponse.ok) throw new Error(`Failed to fetch image: ${imageResponse.statusText}`);

        const originalImageBlob = await imageResponse.blob();
        const contentType = imageResponse.headers.get('content-type') || '';

        // Anti-bot (Anubis) Detection
        if (contentType.includes('text/html') || originalImageBlob.size < 10000) {
            const textContent = await originalImageBlob.text();
            if (textContent.toLowerCase().includes('anubis') ||
                textContent.toLowerCase().includes('challenge') ||
                textContent.toLowerCase().includes('within.website')) {
                sendStatus(tabId, "⚠️ Blocked by anti-bot protection (Anubis). Please reload the page or interact with the viewer to prove you are human.");
                throw new Error("Access blocked by anti-bot protection. Please solve the challenge in the browser.");
            }
        }

        const imageMaxDim = typeof provider.getImageMaxDim === "function"
            ? provider.getImageMaxDim(model, imageInputPreference)
            : provider.imageMaxDim;

        let imageBlob = originalImageBlob;
        if (imageMaxDim) {
            sendStatus(tabId, `Resizing image for ${provider.label} (${imageMaxDim}px max)...`);
            imageBlob = await resizeImageBlobIfNeeded(originalImageBlob, imageMaxDim);
        } else {
            sendStatus(tabId, `Using full-size image for ${provider.label}.`);
        }

        sendStatus(tabId, `Converting image to Base64...`);
        const reader = new FileReader();
        const base64Data = await new Promise((resolve, reject) => {
            reader.onloadend = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(imageBlob);
        });
        clearTimeout(timeoutId);
        sendStatus(tabId, "Image fetched and converted.");

        const prompt = buildIndexingPrompt({
            existingNames: request.existingNames || [],
            previousData: request.previousData || []
        });

        let activeProvider = provider;
        let activeModel = model;
        let providerResponse;

        try {
            sendStatus(tabId, `Sending request to ${activeProvider.label} Vision (${activeModel})...`);
            providerResponse = await extractWithProviderTimeout(activeProvider, {
                apiKey,
                model,
                baseUrl,
                providerOptions,
                base64Data,
                prompt,
                sendStatus: (status) => sendStatus(tabId, status),
                imageUrl,
                providerId
            });
        } catch (error) {
            const shouldFallbackToOpenAI = providerId === GEMINI_PROVIDER_ID && error?.geminiRetriesExhausted === true;

            if (!shouldFallbackToOpenAI) {
                throw error;
            }

            const openAIApiKey = settings.apiKeys?.openai || "";
            if (!openAIApiKey) {
                throw new Error(`${error.message} OpenAI fallback unavailable: missing OpenAI API Key.`);
            }

            activeProvider = openaiProvider;
            activeModel = OPENAI_DEFAULT_MODEL;

            sendStatus(
                tabId,
                `Gemini exhausted its retries. Falling back to ${activeProvider.label} (${activeModel}) for this page only...`
            );

            try {
                providerResponse = await extractWithProviderTimeout(activeProvider, {
                    apiKey: openAIApiKey,
                    model: activeModel,
                    base64Data,
                    prompt,
                    sendStatus: (status) => sendStatus(tabId, status),
                    imageUrl,
                    providerId: activeProvider.id
                });
            } catch (fallbackError) {
                throw new Error(`${error.message} OpenAI fallback failed: ${fallbackError.message}`);
            }
        }

        const data = normalizeIndexingResponse(providerResponse);

        sendStatus(
            tabId,
            `Extraction complete via ${activeProvider.label} (${activeModel}). Found ${Array.isArray(data) ? data.length : 1} person(s).`
        );

        sendResponse({ data: data });
    } catch (error) {
        console.error("Full Extraction Error:", error);
        sendStatus(tabId, "Error: " + error.message);
        sendResponse({ error: error.name === 'AbortError' ? "Request timed out" : error.message || "Unknown error during extraction" });
    }
}
