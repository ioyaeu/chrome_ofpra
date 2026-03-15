/**
 * OFPRA Auto-Index: Offscreen OCR Engine
 * Implements Multi-Strategy Auto-Selection for optimal results.
 */

const COMMON_WORDS_FR = [
    "le", "la", "de", "du", "et", "en", "est", "un", "une", "pour", "dans", "par", "qui", "avec", "sur",
    "office", "central", "russe", "certifie", "present", "ne", "pas", "né", "née", "nom", "prenom",
    "naissance", "réfugié", "réfugiée", "certificat", "identité", "protection", "ofpra", "donné",
    "mariage", "décès", "fils", "fille", "père", "mère", "époux", "épouse"
];

const COMMON_WORDS_DE = [
    "der", "die", "das", "und", "in", "zu", "den", "von", "mit", "ist", "auf", "für", "nicht", "ein", "eine",
    "name", "vorname", "nachname", "geburtsname", "geburtsdatum", "geburtsort", "staatsangehörigkeit",
    "beruf", "adresse", "wohnort", "flüchtling", "asyl", "bescheid", "entscheidung", "datum", "unterschrift",
    "urkunde", "pass", "ausweis", "geburtsurkunde", "heiratsurkunde"
];

const COMMON_WORDS_RU = [
    "имя", "фамилия", "отчество", "рождения", "дата", "место", "гражданство", "национальность",
    "профессия", "занятие", "адрес", "жительства", "беженец", "статус", "убежище", "удостоверение",
    "свидетельство", "паспорт", "подпись", "документ", "справка", "анкета", "заявление", "офпра"
];

const ALL_COMMON_WORDS = [...COMMON_WORDS_FR, ...COMMON_WORDS_DE, ...COMMON_WORDS_RU];

// Listen for messages from the service worker
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === "performOCR") {
        runOCR(message).then(sendResponse);
        return true;
    }
});

window.onerror = (msg) => chrome.runtime.sendMessage({ action: "ocrStatus", status: "Window Error: " + msg, tabId: 0 });

async function runOCR(message) {
    const { tabId, imageUrl, languages } = message;
    const sendStatus = (status) => chrome.runtime.sendMessage({ action: "ocrStatus", status, tabId });

    try {
        if (typeof Tesseract === 'undefined') throw new Error("Tesseract not loaded");

        sendStatus("Offscreen: Fetching image...");
        const response = await fetch(imageUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const originalBlob = await response.blob();

        // Anti-bot check
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('text/html') || originalBlob.size < 10000) {
            const text = await originalBlob.text();
            if (text.toLowerCase().includes('anubis')) throw new Error("Blocked by Anubis");
        }

        const img = await loadImage(originalBlob);
        const strategies = ['adaptive', 'neutral']; // Only keeping the best performers
        const results = [];

        sendStatus("OCR: Adaptive Strategy activated...");

        const worker = await Tesseract.createWorker(languages, 1, {
            workerPath: chrome.runtime.getURL('lib/worker.min.js'),
            langPath: chrome.runtime.getURL('lib/'),
            corePath: chrome.runtime.getURL('lib/tesseract-core.wasm.js'),
            workerBlobURL: false,
            gzip: false,
            logger: m => {
                if (m.status === 'recognizing text') {
                    // We don't send progress for multi-pass to avoid UI flicker, 
                    // or we send a compound progress
                }
            }
        });

        for (const strategy of strategies) {
            sendStatus(`OCR: Testing strategy ${strategy.toUpperCase()}...`);
            const { blob } = await preprocessImage(img, strategy);

            const { data: { text, confidence } } = await worker.recognize(blob);
            const score = calculateScore(text);
            results.push({ strategy, text, score, confidence });
            console.log(`Strategy ${strategy}: ${score} pts (conf: ${confidence}%)`);
        }

        await worker.terminate();

        // 2. Select Winner
        const winner = results.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (b.confidence !== a.confidence) return b.confidence - a.confidence;
            return b.text.length - a.text.length;
        })[0];

        console.table(results);
        sendStatus(`✅ Winner: ${winner.strategy.toUpperCase()} (${winner.score} pts)`);

        return {
            text: winner.text,
            strategy: winner.strategy,
            scores: results.map(r => `${r.strategy}:${r.score}`).join(', ')
        };

    } catch (error) {
        console.error("OCR Error:", error);
        sendStatus("Error: " + error.message);
        return { error: error.message };
    }
}

/**
 * Image processing helpers
 */
function toGrayscale(data) {
    const gray = new Float32Array(data.length / 4);
    for (let i = 0; i < data.length; i += 4) {
        gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return gray;
}

function getIntegralImages(gray, w, h) {
    const integral = new Float64Array(w * h);
    const integralSq = new Float64Array(w * h);
    for (let y = 0; y < h; y++) {
        let s = 0, ss = 0;
        for (let x = 0; x < w; x++) {
            const g = gray[y * w + x];
            s += g; ss += g * g;
            integral[y * w + x] = (y === 0) ? s : integral[(y - 1) * w + x] + s;
            integralSq[y * w + x] = (y === 0) ? ss : integralSq[(y - 1) * w + x] + ss;
        }
    }
    return { integral, integralSq };
}

function applySauvola(data, gray, w, h, integral, integralSq, k, R, win) {
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const x1 = Math.max(0, x - win), x2 = Math.min(w - 1, x + win);
            const y1 = Math.max(0, y - win), y2 = Math.min(h - 1, y + win);
            const area = (x2 - x1 + 1) * (y2 - y1 + 1);
            const sum = integral[y2 * w + x2] - (y1 > 0 ? integral[(y1 - 1) * w + x2] : 0) - (x1 > 0 ? integral[y2 * w + (x1 - 1)] : 0) + (x1 > 0 && y1 > 0 ? integral[(y1 - 1) * w + (x1 - 1)] : 0);
            const sumSq = integralSq[y2 * w + x2] - (y1 > 0 ? integralSq[(y1 - 1) * w + x2] : 0) - (x1 > 0 ? integralSq[y2 * w + (x1 - 1)] : 0) + (x1 > 0 && y1 > 0 ? integralSq[(y1 - 1) * w + (x1 - 1)] : 0);
            const mean = sum / area, std = Math.sqrt(Math.max(0, (sumSq / area) - (mean * mean)));
            const thresh = mean * (1 + k * ((std / R) - 1));
            const v = gray[y * w + x] > thresh ? 255 : 0;
            const idx = (y * w + x) * 4;
            data[idx] = data[idx + 1] = data[idx + 2] = v;
            data[idx + 3] = 255;
        }
    }
}


async function loadImage(blob) {
    return new Promise(r => {
        const img = new Image();
        const url = URL.createObjectURL(blob);
        img.onload = () => { URL.revokeObjectURL(url); r(img); };
        img.src = url;
    });
}

async function preprocessImage(img, strategy, maxHeight = 1600) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let w = img.width, h = img.height;
    if (h > maxHeight) { w = (w * maxHeight) / h; h = maxHeight; }
    canvas.width = w; canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    if (strategy === 'neutral') {
        const stepX = Math.floor(w / 21), stepY = Math.floor(h / 21);
        const bins = [];
        for (let i = 0; i < 32; i++) bins.push({ count: 0, r: 0, g: 0, b: 0 });

        for (let ny = 1; ny <= 20; ny++) {
            for (let nx = 1; nx <= 20; nx++) {
                const py = ny * stepY, px = nx * stepX;
                const idx = (py * w + px) * 4;
                if (idx < 0 || idx >= data.length - 3) continue;

                const r = data[idx], g = data[idx + 1], b = data[idx + 2];
                const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                if (isNaN(lum)) continue;

                const binIdx = Math.max(0, Math.min(31, Math.floor(lum / 8)));
                if (bins[binIdx]) {
                    bins[binIdx].count++;
                    bins[binIdx].r += r;
                    bins[binIdx].g += g;
                    bins[binIdx].b += b;
                }
            }
        }

        let peakIdx = -1, maxCount = 0;
        for (let i = 12; i <= 30; i++) {
            if (bins[i].count > maxCount) {
                maxCount = bins[i].count;
                peakIdx = i;
            }
        }

        let bgR = 245, bgG = 245, bgB = 230;
        if (peakIdx !== -1 && bins[peakIdx].count > 0) {
            bgR = bins[peakIdx].r / bins[peakIdx].count;
            bgG = bins[peakIdx].g / bins[peakIdx].count;
            bgB = bins[peakIdx].b / bins[peakIdx].count;
        }
        if (bgR < 10) bgR = 255; if (bgG < 10) bgG = 255; if (bgB < 10) bgB = 255;

        // 2. Neutralize background
        for (let i = 0; i < data.length; i += 4) {
            data[i] = Math.min(255, (data[i] / bgR) * 255);
            data[i + 1] = Math.min(255, (data[i + 1] / bgG) * 255);
            data[i + 2] = Math.min(255, (data[i + 2] / bgB) * 255);
        }

        // 3. Final Pass: Plan V4 - Hybrid Sauvola on Neutralized Image
        const neutralizedGray = toGrayscale(data);
        const { integral, integralSq } = getIntegralImages(neutralizedGray, w, h);
        // Sauvola on "flattened" background: k=0.10 (less aggressive), win=40 (large)
        applySauvola(data, neutralizedGray, w, h, integral, integralSq, 0.10, 128, 40);
    }
    else if (strategy === 'adaptive') {
        const gray = toGrayscale(data);
        const { integral } = getIntegralImages(gray, w, h);
        const S = Math.floor(w / 8), T = 15, s2 = Math.floor(S / 2);
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const x1 = Math.max(0, x - s2), x2 = Math.min(w - 1, x + s2);
                const y1 = Math.max(0, y - s2), y2 = Math.min(h - 1, y + s2);
                const count = (x2 - x1) * (y2 - y1);
                const sum = integral[y2 * w + x2] - (y1 > 0 ? integral[(y1 - 1) * w + x2] : 0) - (x1 > 0 ? integral[y2 * w + (x1 - 1)] : 0) + (x1 > 0 && y1 > 0 ? integral[(y1 - 1) * w + (x1 - 1)] : 0);
                const v = (gray[y * w + x] * count) < (sum * (100 - T) / 100) ? 0 : 255;
                const idx = (y * w + x) * 4;
                data[idx] = data[idx + 1] = data[idx + 2] = v;
                data[idx + 3] = 255;
            }
        }
    }
    ctx.putImageData(imageData, 0, 0);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    return { blob };
}

function calculateScore(text) {
    if (!text) return 0;
    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
    if (tokens.length === 0) return 0;
    let matches = 0;
    tokens.forEach(t => { if (ALL_COMMON_WORDS.includes(t)) matches++; });
    return (matches * 10) + tokens.length;
}
