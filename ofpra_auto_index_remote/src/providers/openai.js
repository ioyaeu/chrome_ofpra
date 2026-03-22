export const OPENAI_PROVIDER_ID = "openai";
export const OPENAI_DEFAULT_MODEL = "gpt-4o";

export const openaiProvider = {
    id: OPENAI_PROVIDER_ID,
    label: "OpenAI",
    defaultModel: OPENAI_DEFAULT_MODEL,
    async extract() {
        throw new Error("OpenAI provider is not implemented yet.");
    }
};
