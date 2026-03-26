export const INDEXING_FIELDS = [
    "surname_firstname",
    "maiden_name",
    "birth_date",
    "birth_place",
    "nationality",
    "gender",
    "family_situation",
    "partner_surname_firstname",
    "document_date",
    "father_name",
    "mother_name",
    "address",
    "profession",
    "producer",
    "language",
    "comments"
];

function normalizeFieldValue(value) {
    if (value === undefined || value === null) {
        return null;
    }

    if (typeof value !== "string") {
        return value;
    }

    const trimmedValue = value.trim();
    return trimmedValue === "" ? null : trimmedValue;
}

export function normalizeIndexingRecord(record) {
    const source = record && typeof record === "object" ? record : {};
    const normalized = {};

    INDEXING_FIELDS.forEach((field) => {
        normalized[field] = normalizeFieldValue(source[field]);
    });

    return normalized;
}

export function normalizeIndexingResponse(data) {
    const records = Array.isArray(data) ? data : [data];
    return records.map(normalizeIndexingRecord);
}
