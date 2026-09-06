import {
    OLLAMA_DEFAULT_BASE_URL,
    OLLAMA_NUM_CTX,
    OLLAMA_OCR_NUM_CTX,
    OLLAMA_REQUEST_TIMEOUT_MS,
    buildOllamaHeaders,
    buildOllamaPrompt,
    buildPeopleSchema,
    isOllamaVisionModel,
    normalizeOllamaBaseUrl,
    parseOllamaResponse,
    postOllamaChat,
    resolveOllamaThinking,
    showOllamaModel
} from "./ollama-shared.js";

export const OLLAMA_OCR_PROVIDER_ID = "ollama-ocr";
// The selected "model" of this provider is the structuring model; the OCR model is a setting.
export const OLLAMA_OCR_DEFAULT_MODEL = "gemma4:e4b";
// Measured 2026-09-06 on a real OFPRA page (typed form + handwritten notes): qwen3-vl:8b-instruct
// read 10/14 handwritten key strings (28 s, ~8 GB resident), glm-ocr 8/14 (12 s, 2 GB, typed text
// almost verbatim), deepseek-ocr degenerated into loops at every resolution and prompt.
export const OLLAMA_OCR_DEFAULT_OCR_MODEL = "qwen3-vl:8b-instruct";
// Handwriting needs pixels: on a real OFPRA page glm-ocr found 8/14 key strings at 2200 px vs 7/14 at
// 1500 px (+5 s), qwen3-vl:8b-instruct 10/14 vs 9/14, and the full 2818 px scan added nothing.
const OCR_RESIZED_IMAGE_MAX_DIM = 2200;
// A real page is ~300-1500 tokens of text; this cap is a loop guard, not a size limit. Raising it
// does not yield more text: a looping OCR model just produces garbage until its context is full.
const OCR_MAX_OUTPUT_TOKENS = 4096;

// OCR models only follow their training prompts. Measured 2026-09-06: deepseek-ocr returned a typed
// test page verbatim in 3 s with "Free OCR." and invented a story with a free-form instruction.
function buildOcrPrompt(ocrModel, family) {
    // Match on the family too: repackaged deepseek-ocr models (e.g. HSR-DeepThink/strike-ocr,
    // parent_model deepseek-ocr) keep the same weights and prompt conventions under another name.
    if (/deepseek-ocr/i.test(ocrModel) || /deepseekocr/i.test(String(family || ""))) {
        return "Free OCR.";
    }
    return "Transcribe all the text in this document exactly as written, preserving the line breaks. Output the text only.";
}

// Degenerate OCR output seen on real scans: "1. 1. 1. 1. ..." on one line, "##### 1-1933." repeated
// hundreds of times, or a counter ("### 1.443.1948", "### 1.444.1948", ...). Detected either by
// token diversity or by line-shape diversity once digits are normalised.
// A model that transcribes correctly and then gets stuck ("... Acte de de de de de ...", seen on
// gemma4:26b) keeps its good part: the repeated tail is cut off and reported.
export function trimRepeatedTail(text) {
    const tokens = String(text).split(/(\s+)/);
    const words = tokens.filter((token, index) => index % 2 === 0 && token);
    if (words.length < 40) return { text: String(text), trimmedTokens: 0 };

    let runLength = 1;
    for (let index = words.length - 1; index > 0 && words[index - 1].toLowerCase() === words[words.length - 1].toLowerCase(); index -= 1) {
        runLength += 1;
    }
    if (runLength < 20) return { text: String(text), trimmedTokens: 0 };

    const kept = words.slice(0, words.length - runLength);
    return { text: kept.join(" ").trim(), trimmedTokens: runLength };
}

// Words carrying letters once markup is stripped: "<table><td colspan=\"2\">" has none.
export function countReadableWords(text) {
    return String(text).replace(/<[^>]*>/g, " ").split(/\s+/).filter((token) => /\p{L}{2,}/u.test(token)).length;
}

// A trimmed transcription is only trustworthy if a real body of text precedes the loop; three
// header lines followed by 1300 x "1." (deepseek-ocr on a real scan) is a failed OCR, not a page.
const MIN_READABLE_WORDS_BEFORE_LOOP = 40;

export function describeDegenerateOcr(text) {
    const tokens = String(text).split(/\s+/).filter(Boolean);
    if (tokens.length >= 50) {
        const uniqueTokens = new Set(tokens).size;
        if (uniqueTokens / tokens.length < 0.15) {
            return `${tokens.length} words but only ${uniqueTokens} distinct`;
        }
    }

    const lines = String(text).split(/\n+/).map((line) => line.trim()).filter(Boolean);
    if (lines.length >= 15) {
        const shapes = new Set(lines.map((line) => line.replace(/\d+/g, "0")));
        if (shapes.size / lines.length < 0.2) {
            return `${lines.length} lines of which ${shapes.size} distinct once digits are ignored`;
        }
    }
    return null;
}

function buildStructuringPrompt(basePrompt, ocrText, withImage) {
    // Measured on a real OFPRA page: OCR models read the typed form almost verbatim but garble the
    // handwritten fields (names, dates, addresses). In image mode the interpreter must re-read those.
    const imageNote = withImage
        ? "The document image is attached as well. The transcription is reliable for TYPED and PRINTED text: trust it there. It is UNRELIABLE for HANDWRITING (names, dates, places, addresses, card numbers written by hand often come out garbled): for every handwritten field, read the image yourself, letter by letter, and prefer your own reading over the transcription. Also use the image for layout, stamps and signatures."
        : "No image is attached: work exclusively from the transcription above.";

    return buildOllamaPrompt(`${basePrompt}

OCR TRANSCRIPTION OF THE DOCUMENT (produced by a dedicated OCR model from the page image; authoritative for typed and printed text):
"""
${ocrText}
"""
${imageNote}`);
}

// Two calls: a specialised OCR model transcribes the page, then a small instruction-following
// model maps the transcription (optionally with the image) onto the schema. Keeps the footprint
// low: the structuring model does not need vision in text-only mode.
export async function extractWithOllamaOcr({ apiKey, model, base64Data, prompt, signal, baseUrl, providerOptions = {}, sendStatus }) {
    const structuringModel = model || OLLAMA_OCR_DEFAULT_MODEL;
    const ocrModel = String(providerOptions?.ocrModel || "").trim() || OLLAMA_OCR_DEFAULT_OCR_MODEL;
    const withImage = providerOptions?.structuringInput === "text+image";
    const serverUrl = normalizeOllamaBaseUrl(baseUrl);
    const headers = buildOllamaHeaders(apiKey);
    const report = typeof sendStatus === "function" ? sendStatus : () => { };

    const ocrInfo = await showOllamaModel({ serverUrl, model: ocrModel, headers, signal });
    if (!isOllamaVisionModel(ocrModel, ocrInfo.capabilities, ocrInfo.family)) {
        throw new Error(`OCR model "${ocrModel}" cannot read images on ${serverUrl}; pick an OCR or vision model in the "OCR model" setting.`);
    }
    const llmInfo = await showOllamaModel({ serverUrl, model: structuringModel, headers, signal });
    if (withImage && !isOllamaVisionModel(structuringModel, llmInfo.capabilities, llmInfo.family)) {
        throw new Error(`Model "${structuringModel}" has no vision capability; set "Structuring input" to transcription only, or pick a vision model.`);
    }

    report(`OCR with ${ocrModel}...`);
    const ocrPayload = {
        model: ocrModel,
        messages: [
            {
                role: "user",
                content: buildOcrPrompt(ocrModel, ocrInfo.family),
                images: [base64Data]
            }
        ],
        options: { num_predict: OCR_MAX_OUTPUT_TOKENS, num_ctx: OLLAMA_OCR_NUM_CTX }
    };
    // A general vision model used as OCR must not reason first; transcription is not a thinking task.
    if (ocrInfo.capabilities && ocrInfo.capabilities.includes("thinking")) {
        ocrPayload.think = false;
    }
    const ocrResult = await postOllamaChat({ serverUrl, headers, signal, payload: ocrPayload, prefix: `OCR request to ${ocrModel} failed` });
    const rawOcrText = String(ocrResult?.message?.content || "").trim();
    const { text: ocrText, trimmedTokens } = trimRepeatedTail(rawOcrText);
    const readableWords = countReadableWords(ocrText);
    const loopHint = "Pick another OCR model in the options or the toolbar; on real OFPRA scans glm-ocr:bf16 read the typed text correctly where deepseek-ocr looped.";

    if (trimmedTokens && readableWords < MIN_READABLE_WORDS_BEFORE_LOOP) {
        throw new Error(`OCR model ${ocrModel} looped instead of transcribing the page (${trimmedTokens} repeated words after only ${readableWords} words of text). ${loopHint}`);
    }
    const degenerate = describeDegenerateOcr(ocrText);
    if (degenerate) {
        throw new Error(`OCR model ${ocrModel} looped instead of transcribing the page (${degenerate}). ${loopHint}`);
    }
    // Bare markup stubs ("<table><td ...>") count as no text: nothing an interpreter could use.
    if (!ocrText || readableWords < 3) {
        throw new Error(`OCR model ${ocrModel} returned no readable text for this page${ocrText ? ` (got: ${ocrText.slice(0, 60)})` : ""}. Try another OCR model or "Prefer full size".`);
    }
    if (trimmedTokens) {
        report(`OCR output ended in a loop (${trimmedTokens} repeated words); kept the ${readableWords}-word transcription before it.`);
    }
    if (ocrResult?.done_reason === "length") {
        report(`OCR output hit the ${OCR_MAX_OUTPUT_TOKENS}-token cap; the transcription may be truncated.`);
    }
    report(`OCR done (${ocrText.length} characters). Structuring with ${structuringModel}${withImage ? " (transcription + image)" : " (transcription only)"}...`);

    const { supportsThinking, thinkingEnabled, maxTokens } = resolveOllamaThinking(llmInfo.capabilities, providerOptions);
    const message = {
        role: "user",
        content: buildStructuringPrompt(prompt, ocrText, withImage)
    };
    if (withImage) {
        message.images = [base64Data];
    }
    const payload = {
        model: structuringModel,
        messages: [message],
        format: buildPeopleSchema(),
        options: { num_predict: maxTokens, num_ctx: OLLAMA_NUM_CTX }
    };
    if (supportsThinking) {
        payload.think = thinkingEnabled;
    }

    const result = await postOllamaChat({ serverUrl, headers, payload, signal, prefix: `Structuring request to ${structuringModel} failed` });
    return parseOllamaResponse(result, { thinkingEnabled, maxTokens, model: structuringModel });
}

export const ollamaOcrProvider = {
    id: OLLAMA_OCR_PROVIDER_ID,
    label: "Ollama OCR + LLM",
    defaultModel: OLLAMA_OCR_DEFAULT_MODEL,
    defaultBaseUrl: OLLAMA_DEFAULT_BASE_URL,
    requiresApiKey: false,
    requestTimeoutMs: OLLAMA_REQUEST_TIMEOUT_MS,
    getImageMaxDim(_model, imageInputPreference = "resized") {
        return imageInputPreference === "resized" ? OCR_RESIZED_IMAGE_MAX_DIM : null;
    },
    async extract(params) {
        return extractWithOllamaOcr(params);
    }
};
