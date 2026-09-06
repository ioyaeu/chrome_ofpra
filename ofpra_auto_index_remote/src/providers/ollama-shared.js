import { INDEXING_FIELDS } from "../indexing-schema.js";

// Helpers shared by the two local providers: "ollama" (one vision call) and "ollama-ocr"
// (OCR transcription first, then structuring by a small instruction-following model).

export const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434";
// Handwriting needs pixels: on a real OFPRA page qwen3-vl:8b-instruct read "3, Cité Falguière, 15e"
// at 2200 px and "Talguyère, 11e" at 1500 px. Hosted providers keep their own 1500 px default.
export const OLLAMA_RESIZED_IMAGE_MAX_DIM = 2200;
// Local inference (often CPU-bound) needs more headroom than the hosted providers. Do not go
// above 5 minutes: Chrome kills an MV3 service worker request that runs longer than that anyway.
export const OLLAMA_REQUEST_TIMEOUT_MS = 300000;
// A full 5-person answer is ~1500 tokens. Without a cap, a looping local model runs until the
// timeout (observed: 25k tokens in 5 minutes on gemma4:12b).
export const OLLAMA_MAX_OUTPUT_TOKENS = 3072;
// With thinking enabled the reasoning shares the budget with the answer. Measured 2026-09-05 on an
// M5 Pro (~85 tok/s): qwen3.8:27b finishes within 8k, gemma4:12b needs 8.3k-10.3k tokens (~3 min)
// and reads the page no better for it. Anything past ~20k tokens hits Chrome's 5-minute limit.
export const OLLAMA_THINKING_BUDGETS = {
    on: 8192,
    "on-large": 16384
};
// Always pin the context window. Ollama otherwise picks it from the available VRAM (262144 on a
// 52 GB Mac), and the KV cache of an 8B model at 262k tokens is ~45 GB: qwen3-vl:8b-instruct alone
// then starves the next model (Metal "Insufficient Memory" on gemma4:e4b). 32k covers the indexing
// prompt (~2k), a 2200 px image (up to ~4k), an OCR transcription and the 16k thinking budget.
export const OLLAMA_NUM_CTX = 32768;
// OCR calls carry one image and a one-line prompt; 16k also stays within deepseek-ocr's 8k-trained
// window once Ollama clamps it.
export const OLLAMA_OCR_NUM_CTX = 16384;

function buildNullableStringSchema(description) {
    return {
        type: ["string", "null"],
        description
    };
}

export function buildPeopleSchema() {
    return {
        type: "object",
        additionalProperties: false,
        required: ["people"],
        properties: {
            people: {
                type: "array",
                items: {
                    type: "object",
                    additionalProperties: false,
                    required: INDEXING_FIELDS,
                    properties: {
                        surname_firstname: buildNullableStringSchema("Formatted as SURNAME Firstname."),
                        maiden_name: buildNullableStringSchema("Surname only, in uppercase when available."),
                        birth_date: buildNullableStringSchema("Birth date formatted as DD/MM/YYYY or 'en YYYY'."),
                        birth_place: buildNullableStringSchema("Birth place formatted as City (Country)."),
                        nationality: buildNullableStringSchema("Nationality in French."),
                        gender: buildNullableStringSchema("H or F."),
                        family_situation: buildNullableStringSchema("One of: veuve, veuf, mariée, marié, célibataire, divorcée, divorcé."),
                        partner_surname_firstname: buildNullableStringSchema("Spouse name only, formatted as SURNAME Firstname."),
                        document_date: buildNullableStringSchema("Document date formatted as DD/MM/YYYY."),
                        father_name: buildNullableStringSchema("Father name formatted as SURNAME Firstname."),
                        mother_name: buildNullableStringSchema("Mother name formatted as SURNAME Firstname."),
                        address: buildNullableStringSchema("Normalized French address."),
                        profession: buildNullableStringSchema("Profession in French."),
                        producer: buildNullableStringSchema("Document producer in French."),
                        language: buildNullableStringSchema("Document language in French."),
                        comments: buildNullableStringSchema("French summary and useful indexing comments.")
                    }
                }
            }
        }
    };
}

export function buildOllamaPrompt(basePrompt) {
    const fieldsList = INDEXING_FIELDS.map((field) => `"${field}"`).join(", ");

    return `${basePrompt}

OLLAMA OUTPUT REQUIREMENTS:
- Return a single JSON object with the exact top-level shape: {"people": [...]}
- The "people" property must always be present, even if empty.
- Each object in "people" must use only these fields: ${fieldsList}
- Use null for missing fields.
- Do not wrap the JSON in markdown fences.
- If no person requires indexing, return {"people": []}.`;
}

export function normalizeOllamaBaseUrl(baseUrl) {
    const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
    return trimmed || OLLAMA_DEFAULT_BASE_URL;
}

export function buildOllamaHeaders(apiKey) {
    const headers = { "Content-Type": "application/json" };
    // Ollama itself has no auth; the key only matters behind an authenticating proxy.
    if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
    }
    return headers;
}

async function readOllamaResponse(response) {
    const rawText = await response.text();

    try {
        return {
            rawText,
            parsed: JSON.parse(rawText)
        };
    } catch {
        return {
            rawText,
            parsed: null
        };
    }
}

// Ollama answers 403 with an empty body when the request Origin is not in OLLAMA_ORIGINS,
// which is always the case for a Chrome extension until the user allows it explicitly.
function buildOllamaOriginHint() {
    const extensionId = globalThis.chrome?.runtime?.id;
    const extensionOrigin = extensionId ? `chrome-extension://${extensionId}` : "chrome-extension://*";
    return `Ollama rejected this extension's origin (HTTP 403). Allow it in OLLAMA_ORIGINS, e.g. on macOS: launchctl setenv OLLAMA_ORIGINS "${extensionOrigin}" then quit and reopen Ollama; or start it with OLLAMA_ORIGINS="${extensionOrigin}" ollama serve.`;
}

function buildOllamaError(prefix, status, parsedBody, rawBody, { model, baseUrl }) {
    const bodyMessage = parsedBody?.error || rawBody || "Unknown Ollama error";

    if (status === 403) {
        return new Error(`${prefix}: ${buildOllamaOriginHint()}`);
    }
    if (status === 404 && /not found/i.test(bodyMessage)) {
        return new Error(`${prefix} (HTTP 404): model "${model}" is not installed on ${baseUrl}. Run: ollama pull ${model}`);
    }
    return new Error(`${prefix} (HTTP ${status}): ${bodyMessage}`);
}

function buildUnreachableError(serverUrl, error) {
    return new Error(`Cannot reach Ollama at ${serverUrl} (${error.message}). Make sure Ollama is running and the server URL is correct.`);
}

export function parseOllamaResponse(result, { thinkingEnabled, maxTokens, model = "the model" }) {
    const rawContent = result?.message?.content;
    const thinkingChars = String(result?.message?.thinking || "").length;

    // Some models reason no matter what (qwen3-vl in Ollama 0.33 ignores think:false): everything
    // lands in message.thinking and content stays empty until the budget is gone.
    if (!rawContent && thinkingChars) {
        throw new Error(thinkingEnabled
            ? `${model} spent its whole ${maxTokens}-token budget thinking (${thinkingChars} characters of reasoning, no answer). Switch Thinking to the large budget, or pick another model.`
            : `${model} kept thinking despite Thinking being Off (${thinkingChars} characters of reasoning, no answer within ${maxTokens} tokens): this model ignores think:false. Set Thinking to On or the large budget for it, or pick another model.`);
    }
    if (result?.done_reason === "length") {
        throw new Error(thinkingEnabled
            ? `Ollama used its whole ${maxTokens}-token budget thinking without finishing the JSON. In the options, set the Ollama "Thinking" setting to Off or to the large budget, or pick another model.`
            : `Ollama stopped after ${maxTokens} output tokens without finishing the JSON; the model is probably looping. Try another model or a smaller image.`);
    }

    if (!rawContent) {
        throw new Error("No content returned from Ollama.");
    }

    const cleaned = String(rawContent).replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    let parsedContent;
    try {
        parsedContent = JSON.parse(cleaned);
    } catch {
        throw new Error("Ollama returned invalid JSON.");
    }

    // Small local models sometimes return the bare array despite the schema.
    if (Array.isArray(parsedContent)) {
        return parsedContent;
    }
    if (!parsedContent || !Array.isArray(parsedContent.people)) {
        throw new Error("Ollama response did not return a valid people array.");
    }

    return parsedContent.people;
}

// Ollama does not flag every image model: deepseek-ocr reports capabilities ["completion"]
// although it only works on images. OCR models are vision models by definition.
export function isOllamaVisionModel(model, capabilities, family) {
    if (!Array.isArray(capabilities)) return true;
    if (capabilities.includes("vision")) return true;
    if (!capabilities.includes("completion")) return false;
    return isOllamaOcrModel(model, family);
}

export function isOllamaOcrModel(model, family) {
    return /ocr/i.test(String(model || "")) || /ocr/i.test(String(family || ""));
}

// Returns the model's capabilities and family (capabilities null when the server does not
// report them). Also surfaces "not installed" and origin errors before the expensive chat call.
export async function showOllamaModel({ serverUrl, model, headers, signal }) {
    let response;
    try {
        response = await fetch(`${serverUrl}/api/show`, {
            method: "POST",
            headers,
            body: JSON.stringify({ model }),
            signal
        });
    } catch (error) {
        if (error?.name === "AbortError") {
            throw error;
        }
        throw buildUnreachableError(serverUrl, error);
    }

    const { parsed, rawText } = await readOllamaResponse(response);
    if (!response.ok) {
        throw buildOllamaError("Ollama model lookup failed", response.status, parsed, rawText, { model, baseUrl: serverUrl });
    }
    return {
        capabilities: Array.isArray(parsed?.capabilities) ? parsed.capabilities : null,
        family: parsed?.details?.family || ""
    };
}

// Thinking is opt-in (options page and toolbar). Measured 2026-09-05: qwen3.8:27b reasons and
// answers in about a minute, gemma4:12b never reaches the answer (25k tokens in 5 minutes), so the
// default stays off and the budget is the safety net.
export function resolveOllamaThinking(capabilities, providerOptions) {
    const supportsThinking = Boolean(capabilities && capabilities.includes("thinking"));
    const thinkingBudget = OLLAMA_THINKING_BUDGETS[providerOptions?.thinking] || 0;
    const thinkingEnabled = supportsThinking && thinkingBudget > 0;

    return {
        supportsThinking,
        thinkingEnabled,
        maxTokens: thinkingEnabled ? thinkingBudget : OLLAMA_MAX_OUTPUT_TOKENS
    };
}

// One /api/chat call (stream: false). Sampling is left at the model's own defaults: forcing
// temperature 0 on gemma invites repetition loops.
export async function postOllamaChat({ serverUrl, headers, payload, signal, prefix = "Ollama request failed" }) {
    let response;
    try {
        response = await fetch(`${serverUrl}/api/chat`, {
            method: "POST",
            headers,
            body: JSON.stringify({ stream: false, ...payload }),
            signal
        });
    } catch (error) {
        if (error?.name === "AbortError") {
            throw error;
        }
        throw buildUnreachableError(serverUrl, error);
    }

    const { parsed, rawText } = await readOllamaResponse(response);
    if (!response.ok) {
        throw buildOllamaError(prefix, response.status, parsed, rawText, { model: payload.model, baseUrl: serverUrl });
    }
    return parsed;
}

export function getOllamaImageMaxDim(_model, imageInputPreference = "resized") {
    return imageInputPreference === "resized" ? OLLAMA_RESIZED_IMAGE_MAX_DIM : null;
}
