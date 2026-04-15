import { INDEXING_FIELDS } from "../indexing-schema.js";

export const OPENAI_PROVIDER_ID = "openai";
export const OPENAI_DEFAULT_MODEL = "gpt-5.4";
const RESIZED_IMAGE_MAX_DIM = 1500;

function buildNullableStringSchema(description) {
    return {
        type: ["string", "null"],
        description
    };
}

function buildNullableEnumSchema(values, description) {
    return {
        type: ["string", "null"],
        enum: [...values, null],
        description
    };
}

function buildPersonSchema() {
    return {
        type: "object",
        additionalProperties: false,
        required: INDEXING_FIELDS,
        properties: {
            surname_firstname: buildNullableStringSchema("Main subject or related person, formatted as SURNAME Firstname."),
            maiden_name: buildNullableStringSchema("For married women, extract the maiden name (nom de jeune fille) separately. SURNAME only, in ALL CAPS. Do not fill if name and maiden name are identical. Do not fill with her mother's maiden name."),
            birth_date: buildNullableStringSchema("Birth date. Use DD/MM/YYYY, or 'en YYYY' if only the year is visible."),
            birth_place: buildNullableStringSchema("Birth place as written, usually City (Country). Keep historical spelling."),
            nationality: buildNullableStringSchema("Origin nationality is priority. Translate to French when needed. In the case of a naturalized citizen, indicated as such on the document, the original nationality should be listed first, with the change of nationality indicated in parentheses. Example: 'Russe (naturalisée française)'. 'Réfugié russe' must be considered as a nationality for indexing purposes and different from 'Russe'."),
            gender: buildNullableEnumSchema(["H", "F"], "Use H for Man (homme) and F for Woman (femme)."),
            family_situation: buildNullableEnumSchema(["veuve", "veuf", "mariée", "marié", "célibataire", "divorcée", "divorcé"], "Normalized family status when clearly supported by the document."),
            partner_surname_firstname: buildNullableStringSchema("Use the field 'partner_surname_firstname' only for the spouse/partner linked to the MAIN SUBJECT. Format it as 'SURNAME Firstname'. Do NOT confuse the spouse with parents, children, siblings, witnesses, or any other relatives."),
            document_date: buildNullableStringSchema("Document date, usually at the top right. Format as DD/MM/YYYY."),
            father_name: buildNullableStringSchema("Father name formatted as SURNAME Firstname."),
            mother_name: buildNullableStringSchema("Mother name formatted as Mother's MAIDEN_NAME Firstname when possible and SURNAME Firstname as a Fallback."),
            address: buildNullableStringSchema("Address in France normalized to French order and style."),
            profession: buildNullableStringSchema("Profession translated to French."),
            producer: buildNullableStringSchema("Issuer or signing entity explicitly typed or printed on the document. Exclude handwritten issuer"),
            language: buildNullableStringSchema("Source language of the document, written in French."),
            comments: buildNullableStringSchema("Short French summary using only visible details that are not already stored in another field.  Avoid repeating information already captured in other fields.")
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
    getImageMaxDim(_model, imageInputPreference = "resized") {
        return imageInputPreference === "resized" ? RESIZED_IMAGE_MAX_DIM : null;
    },
    async extract(params) {
        return extractWithOpenAI(params);
    }
};
