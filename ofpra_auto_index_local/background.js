// Background script for OFPRA Auto-Index

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "extractDataLocal") {
        handleLocalOCR(request.imageUrl, sender.tab.id, sendResponse);
        return true;
    } else if (request.action === "ocrProgress") {
        // Forward progress from offscreen to content tab
        sendStatus(request.tabId, `OCR Progress: ${(request.progress * 100).toFixed(0)}%`);
    } else if (request.action === "ocrStatus") {
        // Forward status from offscreen to content tab
        sendStatus(request.tabId, request.status);
    }
});

async function createOffscreen() {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Perform OCR using Tesseract.js (requires Worker support)'
    });
}

function sendStatus(tabId, status) {
    if (tabId) {
        chrome.tabs.sendMessage(tabId, { action: "extractionStatus", status: status });
    }
    console.log("Status:", status);
}

async function handleLocalOCR(imageUrl, tabId, sendResponse) {
    sendStatus(tabId, "Starting local OCR (via Offscreen Document)...");
    try {
        const { apiKey, selectedModel } = await chrome.storage.sync.get(['apiKey', 'selectedModel']);
        const modelToUse = selectedModel || 'gemini-2.5-flash';

        if (!apiKey) {
            sendStatus(tabId, "Error: Missing API Key");
            sendResponse({ error: "Missing Gemini API Key." });
            return;
        }

        // 1. Ensure Offscreen Document is ready
        await createOffscreen();

        // 2. Request OCR from Offscreen Document
        sendStatus(tabId, "OCR Engine initializing...");
        const ocrResponse = await chrome.runtime.sendMessage({
            action: "performOCR",
            imageUrl: imageUrl,
            languages: 'fra+ukr+rus+eng+deu',
            tabId: tabId
        });

        if (!ocrResponse) {
            throw new Error("No response from OCR engine. Try refreshing the page.");
        }
        if (ocrResponse.error) throw new Error(ocrResponse.error);

        const { text, strategy, scores } = ocrResponse;
        console.log(`OCR Successful! Winner Strategy: ${strategy.toUpperCase()} (${scores})`);

        if (!text || text.trim().length < 10) {
            throw new Error("Local OCR failed to extract meaningful text.");
        }

        sendStatus(tabId, `OCR: Transcription terminée (${strategy.toUpperCase()})`);

        // 3. Structured Extraction from Text
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;

        const textPrompt = `You are an expert archivist. Analyze this raw text extracted via OCR from an OFPRA archival document.
        Extract the indexing data following the OFFICIAL GUIDELINES.
        
        OFFICIAL GUIDELINES:
        - IDENTIFY ALL PEOPLE: Main subject and spouse if details are sufficient.
        - TRANSLATION: Translate results to FRENCH.
        - NAME FORMATTING: "SURNAME Firstname" (SURNAME in ALL CAPS). Apply to Subject, Father, Mother.
        - DATE FORMAT: DD/MM/YYYY.
        
        Raw OCR Text:
        """
        ${text}
        """

        Return a JSON ARRAY of objects:
        [
          {"surname_firstname": "SURNAME Firstname", "maiden_name": "...", "birth_date": "...", "birth_place": "...", "nationality": "...", "gender": "...", "document_date": "...", "father_name": "SURNAME Firstname", "mother_name": "SURNAME Firstname", "address": "...", "profession": "...", "producer": "...", "language": "...", "comments": "Brief summary in French"}
        ]`;

        sendStatus(tabId, "Extracting structured data with Gemini...");

        const schema = {
            type: "array",
            items: {
                type: "object",
                properties: {
                    surname_firstname: { type: "string" },
                    maiden_name: { type: "string" },
                    birth_date: { type: "string" },
                    birth_place: { type: "string" },
                    nationality: { type: "string" },
                    gender: { type: "string" },
                    document_date: { type: "string" },
                    father_name: { type: "string" },
                    mother_name: { type: "string" },
                    address: { type: "string" },
                    profession: { type: "string" },
                    producer: { type: "string" },
                    language: { type: "string" },
                    comments: { type: "string" }
                },
                required: ["surname_firstname"]
            }
        };

        const payload = {
            contents: [{ parts: [{ text: textPrompt }] }],
            generationConfig: { 
                responseMimeType: "application/json",
                responseSchema: schema
            }
        };
        console.log("Gemini Text Payload:", payload);

        let response;
        let retries = 0;
        const maxRetries = 3;
        let useSchema = true;

        while (true) {
            try {
                response = await fetch(geminiUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!response.ok) {
                    if ((response.status === 503 || response.status === 429) && retries < maxRetries) {
                        retries++;
                        const delay = (Math.pow(2, retries) * 1000) + (Math.random() * 500);
                        sendStatus(tabId, `API limit/load (${response.status}). Retrying in ${delay.toFixed(0)}ms... (${retries}/${maxRetries})`);
                        console.warn(`[Gemini Local] ${response.status} Error. Retrying in ${delay.toFixed(0)}ms...`);
                        await new Promise(r => setTimeout(r, delay));
                        continue;
                    }

                    // Fallback: If 400 Bad Request, the model might not support responseSchema
                    if (response.status === 400 && useSchema && retries < maxRetries) {
                        console.warn(`[Gemini Local] Model might not support responseSchema. Retrying without it...`);
                        useSchema = false;
                        delete payload.generationConfig.responseSchema;
                        retries++;
                        continue;
                    }
                    
                    const errorData = await response.json().catch(() => ({}));
                    throw new Error(errorData.error?.message || `Gemini API error (Status ${response.status})`);
                }
                
                break; // Success
            } catch (error) {
                if (retries >= maxRetries || !error.message.includes('fetch')) {
                    throw error;
                }
                retries++;
                const delay = (Math.pow(2, retries) * 1000);
                sendStatus(tabId, `Network error. Retrying in ${delay}ms... (${retries}/${maxRetries})`);
                await new Promise(r => setTimeout(r, delay));
            }
        }

        const result = await response.json();
        console.log("Gemini Text Result:", result);

        if (result.error) throw new Error(result.error.message);
        if (!result.candidates || !result.candidates[0]?.content?.parts?.[0]?.text) {
            throw new Error("Gemini returned an empty response. Check your API key or usage limits.");
        }

        let rawText = result.candidates[0].content.parts[0].text;
        
        // Robust cleanup in case responseSchema was deactivated
        rawText = rawText.replace(/^```(json)?\s*/i, "").replace(/```\s*$/, "").trim();
        
        const data = JSON.parse(rawText);

        sendStatus(tabId, "Local OCR pipeline successful.");
        sendResponse({ data: data });

    } catch (error) {
        console.error("Local OCR error:", error);
        sendStatus(tabId, "Local OCR Error: " + error.message);
        sendResponse({ error: error.message });
    }
}
