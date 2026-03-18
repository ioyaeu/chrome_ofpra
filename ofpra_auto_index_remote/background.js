// Background script for OFPRA Auto-Index

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "extractDataSingle") {
        handleExtractionSingle(request, sender.tab.id, sendResponse);
        return true;
    }
    if (request.action === "exportDataset") {
        handleExportDataset(sendResponse);
        return true;
    }
});

async function handleExportDataset(sendResponse) {
    try {
        const result = await chrome.storage.local.get({ llmTrainingData: [] });
        const dataset = result.llmTrainingData;

        if (dataset.length === 0) {
            sendResponse({ error: "Dataset is empty." });
            return;
        }

        let jsonlContent = "";
        dataset.forEach(item => {
            jsonlContent += JSON.stringify(item) + "\n";
        });

        const dataUrl = "data:text/plain;charset=utf-8," + encodeURIComponent(jsonlContent);
        const filename = `ofpra_training_dataset_${Date.now()}.jsonl`;

        chrome.downloads.download({
            url: dataUrl,
            filename: filename,
            saveAs: true
        }, (downloadId) => {
            if (chrome.runtime.lastError) {
                sendResponse({ error: chrome.runtime.lastError.message });
            } else {
                sendResponse({ success: true, count: dataset.length });
            }
        });
    } catch (e) {
        sendResponse({ error: e.message });
    }
}

function sendStatus(tabId, status) {
    if (tabId) {
        // Use a callback to catch lastError in case the tab was closed or port broke
        chrome.tabs.sendMessage(tabId, { action: "extractionStatus", status: status }, () => {
            if (chrome.runtime.lastError) {
                // Silently ignore: tab might be reloaded or closed
            }
        });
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

        let previousDataContextStr = "";
        if (request.previousData && request.previousData.length > 0) {
            previousDataContextStr = `
            CONTEXT FROM PREVIOUS PAGE:
            Here is the data extracted from the PREVIOUS page: ${JSON.stringify(request.previousData)}.
            Use this to maintain absolute consistency in name spellings, professions, places, and formatting across pages.
            CRITICAL: ONLY output people that are actually visible or referenced on THIS CURRENT IMAGE. Do NOT blindly copy people from the previous page unless their information explicitly continues or applies to this new page.
            `;
        }

        const prompt = `You are an expert archivist. Analyze this historical document from the OFPRA archives.
        Identify ALL people that require indexing based on the document (e.g., the main subject, their spouse if mentioned with enough details, etc.).
        ${duplicatesContext}
        ${previousDataContextStr}

        Follow these OFFICIAL INDEXING GUIDELINES strictly:
        - LANGUAGE DETECTION: Identify the source language of the document.
        - TRANSLITERATION (CRITICAL FOR CYRILLIC/RUSSIAN): Apply traditional French historical transliteration (1930s/1940s standards). Avoid modern English spelling.
            * Suffixes: '-v'/'-ov' -> '-ff'/'-off' (Smirnov -> SMIRNOFF).
            * Feminine Surnames: French administration often standardized women's surnames to the masculine root. Convert '-ova'/'-eva' to '-off'/'-eff' (Ivanova -> IVANOFF) and '-ina' to '-ine' (Karenina -> KARENINE).
            * Vowels: 'u'(у) -> 'ou', 'yu'(ю) -> 'iou', 'yo'(ё) -> 'io', 'ya'(я) -> 'ia', 'y'(ы) -> 'y', 'й' -> 'ï' or 'y'.
            * Consonants: 'zh'(ж) -> 'j', 'sh'(ш) -> 'ch', 'ch'(ч) -> 'tch', 'shch'(щ) -> 'chtch', 'kh'(х) -> 'kh', 'ts'(ц) -> 'tz' or 'ts', 'g'(г) -> 'g'/'gu' (never 'h').
            * Double Consonants: 's'(с) between two vowels MUST become 'ss' to preserve the unvoiced sound in French (Vasiliev -> VASSILIEV, Borisov -> BORISSOFF).
            * Endings: Add 'e' to consonant endings where typical in French (Gudkin -> GOUDKINE, Pushkin -> POUCHKINE).
        - TRANSLATION: If the document is NOT in French, TRANSLATE all extracted data (Places, Nationalities, Professions, etc.) into FRENCH for the indexing fields.
        - NAME FORMATTING (Applies to SUBJECT, MAIDEN NAME, FATHER, MOTHER): Format as "SURNAME Firstname". SURNAME must be in ALL CAPS. Firstname in lowercase except the first letter. Keep original spelling for names but use the French transliteration rules above for non-Latin alphabets.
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
        console.error("Full Extraction Error:", error);
        sendStatus(tabId, "Error: " + error.message);
        sendResponse({ error: error.name === 'AbortError' ? "Request timed out" : error.message || "Unknown error during extraction" });
    }
}
