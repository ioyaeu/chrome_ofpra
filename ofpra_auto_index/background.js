// Background script for OFPRA Auto-Index

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "extractData") {
        handleExtraction(request.imageUrl, sender.tab.id, sendResponse);
        return true;
    } else if (request.action === "extractDataLocal") {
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

async function handleExtraction(imageUrl, tabId, sendResponse) {
    sendStatus(tabId, "Starting extraction for: " + imageUrl);
    try {
        const { apiKey, selectedModel } = await chrome.storage.sync.get(['apiKey', 'selectedModel']);
        const modelToUse = selectedModel || 'gemini-2.5-flash';

        if (!apiKey) {
            sendStatus(tabId, "Error: Missing API Key");
            sendResponse({ error: "Missing Gemini API Key. Please configure it in extension options." });
            return;
        }

        // 1. Fetch the image from IIIF URL with timeout
        sendStatus(tabId, "Fetching high-res image...");
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout

        const imageResponse = await fetch(imageUrl, { signal: controller.signal });
        clearTimeout(timeoutId);

        if (!imageResponse.ok) throw new Error(`Failed to fetch image: ${imageResponse.statusText}`);

        const imageBlob = await imageResponse.blob();
        const contentType = imageResponse.headers.get('content-type') || '';
        sendStatus(tabId, `Image size: ${(imageBlob.size / 1024).toFixed(1)} KB, Type: ${contentType}`);

        // 2. Anti-bot (Anubis) Detection
        if (contentType.includes('text/html') || imageBlob.size < 10000) {
            const textContent = await imageBlob.text();
            if (textContent.toLowerCase().includes('anubis') ||
                textContent.toLowerCase().includes('challenge') ||
                textContent.toLowerCase().includes('within.website')) {
                sendStatus(tabId, "⚠️ Blocked by anti-bot protection (Anubis). Please reload the page or interact with the viewer to prove you are human.");
                throw new Error("Access blocked by anti-bot protection. Please solve the challenge in the browser.");
            }
        }

        // 2. Convert to Base64
        sendStatus(tabId, "Converting image to Base64...");
        const reader = new FileReader();
        const base64Data = await new Promise((resolve, reject) => {
            reader.onloadend = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(imageBlob);
        });
        sendStatus(tabId, "Conversion complete.");

        // 3. Call Gemini Vision
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;

        const prompt = `You are an expert archivist. Analyze this historical document from the OFPRA archives.
        Identify ALL people that require indexing based on the document (e.g., the main subject, their spouse if mentioned with enough details, etc.).

        Follow these OFFICIAL INDEXING GUIDELINES strictly:
        - LANGUAGE DETECTION: Identify the source language of the document.
        - TRANSLATION: If the document is NOT in French, TRANSLATE all extracted data (Places, Nationalities, Professions, etc.) into FRENCH for the indexing fields.
        - NAME FORMATTING (Applies to SUBJECT, MAIDEN NAME, FATHER, MOTHER): Format as "SURNAME Firstname". SURNAME must be in ALL CAPS. Firstname in lowercase except the first letter. Keep original spelling for names but use Latin characters.
        - MAIDEN NAME: For married women, extract the maiden name (nom de jeune fille) separately. SURNAME only, in ALL CAPS.
        - DATE OF BIRTH: Format strictly as DD/MM/YYYY. If only year is present, use "en YYYY". If Julian calendar is present, use the SECOND date (Gregorian) and note the Julian date in comments.
        - PLACE OF BIRTH: Format as "City (Country)". Translate the country to French if the document is not in French. Use the historical spelling/names as written.
        - NATIONALITY: Origin nationality is priority. Translate to French.
        - GENDER: Use "H" for Man (Homme) or "F" for Woman (Femme).
        - DOCUMENT DATE: Format as DD/MM/YYYY. Usually found at the top right.
        - ADDRESS IN FRANCE: Normalize as: "N° de rue, appellation de la Rue, COMMUNE (département)". Translate to French format if applicable.
        - PROFESSION: Translate to French.
        - PRODUCER: Entity signing the document (e.g. "Office Central des Réfugiés Russes"). Translate to French or use official French name if known.
        - LANGUAGE FIELD: Specify the source language of the document in French (e.g., "Russe", "Allemand", "Ukrainien").
        - COMMENTS: 
            1. Summarize in french the main content of the document. Maximum length of 250 characters
            2. Include titles of nobility, Julian dates mentions, or any relevant visible info.
        
        Return a JSON ARRAY of objects. Each object represents one person to index.
        Format: 
        [
          {"surname_firstname": "SURNAME Firstname", "maiden_name": "...", "birth_date": "...", "birth_place": "...", "nationality": "...", "gender": "...", "document_date": "...", "father_name": "SURNAME Firstname", "mother_name": "SURNAME Firstname", "address": "...", "profession": "...", "producer": "...", "language": "...", "comments": "..."}
        ]
        
        If a field is not found, use null. If only one person is present, return an array with one object.`;

        const payload = {
            contents: [{
                parts: [
                    { text: prompt },
                    { inline_data: { mime_type: "image/jpeg", data: base64Data } }
                ]
            }],
            generationConfig: {
                responseMimeType: "application/json"
            }
        };

        sendStatus(tabId, `Sending request to Gemini Vision (${modelToUse})...`);
        console.log("Gemini Vision Payload:", payload);
        const aiTimeoutId = setTimeout(() => controller.abort(), 120000); // 120s timeout for AI
        const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        clearTimeout(aiTimeoutId);

        sendStatus(tabId, "Gemini response received. Status: " + response.status);
        const result = await response.json();
        console.log("Gemini Raw Result:", result);
        if (result.candidates && result.candidates[0]) {
            sendStatus(tabId, "Gemini Raw Response: " + result.candidates[0].content.parts[0].text);
        }

        if (result.error) {
            throw new Error(result.error.message);
        }

        if (!result.candidates || !result.candidates[0]) {
            throw new Error("No candidates returned from Gemini");
        }

        const textResponse = result.candidates[0].content.parts[0].text;
        const data = JSON.parse(textResponse);

        sendStatus(tabId, `Extraction complete. Found ${Array.isArray(data) ? data.length : 1} person(s).`);

        sendResponse({ data: data });
    } catch (error) {
        console.error("Extraction error:", error);
        sendResponse({ error: error.name === 'AbortError' ? "Request timed out" : error.message });
    }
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

        sendStatus(tabId, "Sending text payload to Gemini: " + text.substring(0, 500) + (text.length > 500 ? "..." : ""));

        const payload = {
            contents: [{ parts: [{ text: textPrompt }] }],
            generationConfig: { responseMimeType: "application/json" }
        };
        console.log("Gemini Text Payload:", payload);

        const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const result = await response.json();
        console.log("Gemini Text Result:", result);
        if (result.candidates && result.candidates[0]) {
            sendStatus(tabId, "Gemini Structured Response: " + result.candidates[0].content.parts[0].text);
        }
        if (result.error) throw new Error(result.error.message);

        const data = JSON.parse(result.candidates[0].content.parts[0].text);
        sendStatus(tabId, "Local OCR pipeline successful.");
        sendResponse({ data: data });

    } catch (error) {
        console.error("Local OCR error:", error);
        sendStatus(tabId, "Local OCR Error: " + error.message);
        sendResponse({ error: error.message });
    }
}
