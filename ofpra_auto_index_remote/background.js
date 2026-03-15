// Background script for OFPRA Auto-Index

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "extractDataSingle") {
        handleExtractionSingle(request, sender.tab.id, sendResponse);
        return true;
    }
    if (request.action === "extractDataBatch") {
        handleExtractionBatch(request, sender.tab.id, sendResponse);
        return true;
    }
});

function sendStatus(tabId, status) {
    if (tabId) {
        chrome.tabs.sendMessage(tabId, { action: "extractionStatus", status: status });
    }
    console.log("Status:", status);
}

// -----------------------------------------------------
// SINGLE VISION Logic
// -----------------------------------------------------
async function handleExtractionSingle(request, tabId, sendResponse) {
    const imageUrl = request.imageUrl;
    sendStatus(tabId, "Starting single extraction for: " + imageUrl);

    try {
        const { apiKey, selectedModel } = await chrome.storage.sync.get(['apiKey', 'selectedModel']);
        const modelToUse = selectedModel || 'gemini-2.5-flash';

        if (!apiKey) {
            sendStatus(tabId, "Error: Missing API Key");
            sendResponse({ error: "Missing Gemini API Key. Please configure it in extension options." });
            return;
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout

        const imageResponse = await fetch(imageUrl, { signal: controller.signal });
        if (!imageResponse.ok) throw new Error(`Failed to fetch image: ${imageResponse.statusText}`);

        const imageBlob = await imageResponse.blob();
        const contentType = imageResponse.headers.get('content-type') || '';

        // Anti-bot (Anubis) Detection
        if (contentType.includes('text/html') || imageBlob.size < 10000) {
            const textContent = await imageBlob.text();
            if (textContent.toLowerCase().includes('anubis') ||
                textContent.toLowerCase().includes('challenge') ||
                textContent.toLowerCase().includes('within.website')) {
                sendStatus(tabId, "⚠️ Blocked by anti-bot protection (Anubis). Please reload the page or interact with the viewer to prove you are human.");
                throw new Error("Access blocked by anti-bot protection. Please solve the challenge in the browser.");
            }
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

        // Call Gemini Vision
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;

        let duplicatesContext = "";
        if (request.existingNames && request.existingNames.length > 0) {
            duplicatesContext = `
            CRITICAL - DUPLICATE PREVENTION:
            The following people are ALREADY indexed on this page: ${JSON.stringify(request.existingNames)}.
            If you extract information for these exact people, you MUST return their 'surname_firstname' EXACTLY as it is written in that list so the system can merge the data instead of duplicating them. Do NOT create slight variations of these names.
            Extract the rest of their data normally to fill in any missing fields.
            `;
        }

        const prompt = `You are an expert archivist. Analyze this historical document from the OFPRA archives.
        Identify ALL people that require indexing based on the document (e.g., the main subject, their spouse if mentioned with enough details, etc.).
        ${duplicatesContext}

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
        const aiTimeoutId = setTimeout(() => controller.abort(), 120000);
        const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        clearTimeout(aiTimeoutId);

        const result = await response.json();
        if (result.error) throw new Error(result.error.message);
        if (!result.candidates) throw new Error("No candidates returned from Gemini");

        const textResponse = result.candidates[0].content.parts[0].text;

        const jsonMatch = textResponse.match(/\[[\s\S]*\]/);
        let data = [];
        if (jsonMatch) {
            data = JSON.parse(jsonMatch[0]);
        } else {
            data = JSON.parse(textResponse);
        }

        sendStatus(tabId, `Extraction complete. Found ${Array.isArray(data) ? data.length : 1} person(s).`);

        sendResponse({ data: data });
    } catch (error) {
        console.error("Extraction error:", error);
        sendResponse({ error: error.name === 'AbortError' ? "Request timed out" : error.message });
    }
}

// -----------------------------------------------------
// BATCH VISION Logic
// -----------------------------------------------------
async function handleExtractionBatch(request, tabId, sendResponse) {
    const imageUrls = request.imageUrls || [];
    sendStatus(tabId, `Starting BATCH extraction for ${imageUrls.length} image(s)...`);
    try {
        const { apiKey, selectedModel } = await chrome.storage.sync.get(['apiKey', 'selectedModel']);
        const modelToUse = selectedModel || 'gemini-2.5-flash';

        if (!apiKey) {
            sendStatus(tabId, "Error: Missing API Key");
            sendResponse({ error: "Missing Gemini API Key. Please configure it in extension options." });
            return;
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000); // 60s timeout for fetching all

        const base64Images = [];
        for (let i = 0; i < imageUrls.length; i++) {
            const url = imageUrls[i];
            sendStatus(tabId, `Fetching high-res image ${i + 1}/${imageUrls.length}...`);

            const imageResponse = await fetch(url, { signal: controller.signal });
            if (!imageResponse.ok) throw new Error(`Failed to fetch image ${i + 1}: ${imageResponse.statusText}`);

            const imageBlob = await imageResponse.blob();
            const contentType = imageResponse.headers.get('content-type') || '';

            // Anti-bot (Anubis) Detection
            if (imageBlob.size < 10000 || contentType.includes('text/html')) {
                const textContent = await imageBlob.text();
                if (textContent.toLowerCase().includes('anubis') || textContent.toLowerCase().includes('challenge')) {
                    throw new Error("Access blocked by anti-bot protection.");
                }
            }

            sendStatus(tabId, `Converting image ${i + 1} to Base64...`);
            const reader = new FileReader();
            const base64Data = await new Promise((resolve, reject) => {
                reader.onloadend = () => resolve(reader.result.split(',')[1]);
                reader.onerror = reject;
                reader.readAsDataURL(imageBlob);
            });
            base64Images.push(base64Data);
        }
        clearTimeout(timeoutId);
        sendStatus(tabId, "All images fetched and converted.");

        // Call Gemini Vision
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${apiKey}`;

        const prompt = `You are an expert archivist. Analyze this MULTI-PAGE historical document from the OFPRA archives.
        You have been provided with ${base64Images.length} images representing pages 1 to ${base64Images.length} of the document in order.
        
        Identify ALL people that require indexing based on the entire document.
        
        Follow these OFFICIAL INDEXING GUIDELINES strictly:
        - LANGUAGE DETECTION: Identify the source language of the document.
        - TRANSLATION: If the document is NOT in French, TRANSLATE all extracted data (Places, Nationalities, Professions, etc.) into FRENCH.
        - NAME FORMATTING: Format as "SURNAME Firstname". SURNAME must be in ALL CAPS. Keep original spelling for names but use Latin characters.
        - DATE OF BIRTH: Format strictly as DD/MM/YYYY.
        - PLACE OF BIRTH: Format as "City (Country)". Translate the country to French.
        - GENDER: Use "H" for Man or "F" for Woman.
        - DOCUMENT DATE: Format as DD/MM/YYYY.
        
        CRITICAL MULTI-PAGE REQUIREMENT:
        Since indexations must be mapped to their specific page, for each person, you MUST identify the 'page_number' (from 1 to ${base64Images.length}) where their core information is principally found. If a person's info spans multiple pages, link them to the first page they appear on.

        Return a JSON ARRAY of objects. Each object represents one person to index.
        Format: 
        [
          {"page_number": 1, "surname_firstname": "SURNAME Firstname", "maiden_name": "...", "birth_date": "...", "birth_place": "...", "nationality": "...", "gender": "...", "document_date": "...", "father_name": "...", "mother_name": "...", "address": "...", "profession": "...", "producer": "...", "language": "...", "comments": "..."}
        ]
        
        If a field is not found, use null.`;

        const parts = [{ text: prompt }];
        base64Images.forEach(base64 => {
            parts.push({ inline_data: { mime_type: "image/jpeg", data: base64 } });
        });

        const payload = {
            contents: [{ parts: parts }],
            generationConfig: {
                responseMimeType: "application/json"
            }
        };

        sendStatus(tabId, `Sending batch request to Gemini Vision (${modelToUse})...`);
        const aiTimeoutId = setTimeout(() => controller.abort(), 120000);
        const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        clearTimeout(aiTimeoutId);

        const result = await response.json();
        if (result.error) throw new Error(result.error.message);
        if (!result.candidates) throw new Error("No candidates returned from Gemini");

        const textResponse = result.candidates[0].content.parts[0].text;

        const jsonMatch = textResponse.match(/\[[\s\S]*\]/);
        let data = [];
        if (jsonMatch) {
            data = JSON.parse(jsonMatch[0]);
        } else {
            data = JSON.parse(textResponse);
        }

        sendStatus(tabId, `Batch extraction complete. Found ${Array.isArray(data) ? data.length : 1} person(s).`);

        sendResponse({ data: data });
    } catch (error) {
        console.error("Batch Extraction error:", error);
        sendResponse({ error: error.name === 'AbortError' ? "Request timed out" : error.message });
    }
}
