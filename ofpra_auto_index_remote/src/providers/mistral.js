import { INDEXING_FIELDS } from "../indexing-schema.js";

export const MISTRAL_PROVIDER_ID = "mistral";
export const MISTRAL_DEFAULT_MODEL = "mistral-ocr-latest";
const RESIZED_IMAGE_MAX_DIM = 1500;

function buildNullableStringSchema(description) {
    return {
        type: ["string", "null"],
        description
    };
}

function buildPeopleSchema() {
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

function buildMistralDocumentAnnotationPrompt(basePrompt) {
    const fieldsList = INDEXING_FIELDS.map((field) => `"${field}"`).join(", ");

    return `${basePrompt}

MISTRAL DOCUMENT ANNOTATION OUTPUT REQUIREMENTS:
- Return a single JSON object with the exact top-level shape: {"people": [...]}
- The "people" property must always be present, even if empty.
- Each object in "people" must use only these fields: ${fieldsList}
- Use null for missing fields.
        - Do not wrap the JSON in markdown fences.
        - If no person requires indexing, return {"people":[]}.`;
}

function buildMistralMultimodalPrompt(basePrompt) {
    const fieldsList = INDEXING_FIELDS.map((field) => `"${field}"`).join(", ");

    return `${basePrompt}

MISTRAL MULTIMODAL OUTPUT REQUIREMENTS:
- Return a single JSON object with the exact top-level shape: {"people": [...]}
- The "people" property must always be present, even if empty.
- Each object in "people" must use only these fields: ${fieldsList}
- Use null for missing fields.
- Only include people who truly require indexing from the visible document.
- Do not wrap the JSON in markdown fences.`;
}

function buildMistralDocumentAnnotationFormat() {
    return {
        type: "json_schema",
        json_schema: {
            name: "ofpra_document_annotation",
            schema: buildPeopleSchema()
        }
    };
}

function buildMistralChatResponseFormat() {
    return {
        type: "json_schema",
        json_schema: {
            name: "ofpra_multimodal_people",
            schema: buildPeopleSchema()
        }
    };
}

function parseMistralDocumentAnnotation(documentAnnotation) {
    const parsedAnnotation = typeof documentAnnotation === "string"
        ? JSON.parse(documentAnnotation)
        : documentAnnotation;

    if (!parsedAnnotation || typeof parsedAnnotation !== "object") {
        throw new Error("Invalid document annotation returned by Mistral OCR.");
    }

    if (!Array.isArray(parsedAnnotation.people)) {
        throw new Error("Mistral OCR did not return a valid people array.");
    }

    return parsedAnnotation.people;
}

function parseMistralChatResponse(result) {
    const rawContent = result?.choices?.[0]?.message?.content;
    if (!rawContent) {
        throw new Error("No chat content returned from Mistral multimodal model.");
    }

    const parsedContent = typeof rawContent === "string" ? JSON.parse(rawContent) : rawContent;
    if (!parsedContent || !Array.isArray(parsedContent.people)) {
        throw new Error("Mistral multimodal response did not return a valid people array.");
    }

    return parsedContent.people;
}

async function readMistralResponse(response) {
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

function buildMistralError(prefix, status, parsedBody, rawBody) {
    const parsedMessage = parsedBody?.message || parsedBody?.error?.message || parsedBody?.detail;
    const bodyMessage = parsedMessage || rawBody || "Unknown Mistral error";
    return new Error(`${prefix} (HTTP ${status}): ${bodyMessage}`);
}

export async function extractWithMistral({ apiKey, model, base64Data, prompt, signal }) {
    const modelToUse = model || MISTRAL_DEFAULT_MODEL;

    if (modelToUse !== MISTRAL_DEFAULT_MODEL) {
        const response = await fetch("https://api.mistral.ai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: modelToUse,
                response_format: buildMistralChatResponseFormat(),
                messages: [
                    {
                        role: "user",
                        content: [
                            {
                                type: "text",
                                text: buildMistralMultimodalPrompt(prompt)
                            },
                            {
                                type: "image_url",
                                image_url: `data:image/jpeg;base64,${base64Data}`
                            }
                        ]
                    }
                ]
            }),
            signal
        });
        const { parsed, rawText } = await readMistralResponse(response);

        if (!response.ok) {
            throw buildMistralError("Mistral multimodal request failed", response.status, parsed, rawText);
        }

        return parseMistralChatResponse(parsed);
    }

    const response = await fetch("https://api.mistral.ai/v1/ocr", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: modelToUse,
            document: {
                type: "image_url",
                image_url: `data:image/jpeg;base64,${base64Data}`
            },
            include_image_base64: false,
            document_annotation_format: buildMistralDocumentAnnotationFormat(),
            document_annotation_prompt: buildMistralDocumentAnnotationPrompt(prompt)
        }),
        signal
    });
    const { parsed, rawText } = await readMistralResponse(response);

    if (!response.ok) {
        throw buildMistralError("Mistral OCR request failed", response.status, parsed, rawText);
    }

    if (!parsed?.document_annotation) {
        throw new Error("No document annotation returned by Mistral OCR.");
    }

    return parseMistralDocumentAnnotation(parsed.document_annotation);
}

export const mistralProvider = {
    id: MISTRAL_PROVIDER_ID,
    label: "Mistral",
    defaultModel: MISTRAL_DEFAULT_MODEL,
    getImageMaxDim(_model, imageInputPreference = "resized") {
        return imageInputPreference === "resized" ? RESIZED_IMAGE_MAX_DIM : null;
    },
    async extract(params) {
        return extractWithMistral(params);
    }
};
