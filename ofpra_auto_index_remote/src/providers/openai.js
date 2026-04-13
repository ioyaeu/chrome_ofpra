import { INDEXING_FIELDS } from "../indexing-schema.js";

export const OPENAI_PROVIDER_ID = "openai";
export const OPENAI_DEFAULT_MODEL = "gpt-5.4";

function buildNullableStringSchema(description) {
    return {
        type: ["string", "null"],
        description
    };
}

function buildPersonSchema() {
    return {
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
    };
}

function buildOpenAIResponseFormat() {
    return {
        type: "json_schema",
        name: "ofpra_people_indexing",
        strict: true,
        schema: {
            type: "object",
            additionalProperties: false,
            required: ["people"],
            properties: {
                people: {
                    type: "array",
                    items: buildPersonSchema()
                }
            }
        }
    };
}

function buildOpenAIPrompt(basePrompt) {
    const fieldsList = INDEXING_FIELDS.map((field) => `"${field}"`).join(", ");

    return `${basePrompt}

OPENAI OUTPUT REQUIREMENTS:
- Return a single JSON object with the exact shape: {"people": [...]}
- Each object in the people array must use only these fields: ${fieldsList}
- Use null for missing fields.
- The "comments" field must contain only information visibly present on the document and must not repeat information already stored in any other field.
- If a visible detail can be placed in a dedicated field, it must go in that field and not in "comments".
- Do not wrap the JSON in markdown fences.
- If no person requires indexing, return {"people": []}.`;
}

function buildOpenAIError(prefix, statusCode, parsedBody, rawBody) {
    const parsedMessage = parsedBody?.error?.message || parsedBody?.message;
    const bodyMessage = parsedMessage || rawBody || "Unknown OpenAI error";
    return new Error(`${prefix} (HTTP ${statusCode}): ${bodyMessage}`);
}

function parseOpenAIResponse(result) {
    if (result?.status === "incomplete") {
        const reason = result?.incomplete_details?.reason || "unknown reason";
        throw new Error(`OpenAI response incomplete: ${reason}`);
    }

    const firstContent = result?.output?.[0]?.content?.[0];
    if (firstContent?.type === "refusal") {
        throw new Error(`OpenAI refused the request: ${firstContent.refusal || "unknown refusal"}`);
    }

    const rawContent = result?.output_text || firstContent?.text || "";
    if (!rawContent) {
        throw new Error("No content returned from OpenAI.");
    }

    const parsedContent = JSON.parse(rawContent);
    if (!parsedContent || typeof parsedContent !== "object" || !Array.isArray(parsedContent.people)) {
        throw new Error("OpenAI response did not return a valid people object.");
    }

    return parsedContent.people;
}

async function readOpenAIResponse(response) {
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

export async function extractWithOpenAI({ apiKey, model, base64Data, prompt, signal }) {
    const modelToUse = model || OPENAI_DEFAULT_MODEL;
    const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: modelToUse,
            max_output_tokens: 4096,
            input: [
                {
                    role: "user",
                    content: [
                        {
                            type: "input_text",
                            text: buildOpenAIPrompt(prompt)
                        },
                        {
                            type: "input_image",
                            image_url: `data:image/jpeg;base64,${base64Data}`
                        }
                    ]
                }
            ],
            text: {
                format: buildOpenAIResponseFormat()
            }
        }),
        signal
    });

    const { parsed, rawText } = await readOpenAIResponse(response);

    if (!response.ok) {
        throw buildOpenAIError("OpenAI request failed", response.status, parsed, rawText);
    }

    return parseOpenAIResponse(parsed);
}

export const openaiProvider = {
    id: OPENAI_PROVIDER_ID,
    label: "OpenAI",
    defaultModel: OPENAI_DEFAULT_MODEL,
    async extract(params) {
        return extractWithOpenAI(params);
    }
};
