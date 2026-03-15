/**
 * OCR Multi-Strategy Benchmark Suite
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


let currentBlob = null;
let currentFileName = "";

async function runBenchmark() {
    const status = document.getElementById('status');
    const fixtureSelect = document.getElementById('fixture-select');
    const localPicker = document.getElementById('local-file-picker');

    if (localPicker.files && localPicker.files[0]) {
        currentBlob = localPicker.files[0];
        currentFileName = currentBlob.name;
    } else if (fixtureSelect.value) {
        status.textContent = "Fetching fixture...";
        const response = await fetch(`fixtures/${fixtureSelect.value}`);
        currentBlob = await response.blob();
        currentFileName = fixtureSelect.value;
    }

    if (!currentBlob) {
        status.textContent = "⚠️ Veuillez sélectionner une image (fixture ou fichier local).";
        return;
    }

    const strategies = ['adaptive', 'otsu', 'sauvola', 'stretch', 'median', 'neutral'];
    const results = {};

    let worker = null;
    try {
        status.innerHTML = `<strong>Démarrage du Benchmark : ${currentFileName}</strong>`;
        const originalImg = document.getElementById('img-original');
        originalImg.src = URL.createObjectURL(currentBlob);

        strategies.forEach(s => {
            const textElem = document.getElementById(`text-${s}`);
            const scoreElem = document.getElementById(`score-${s}`);
            const cardElem = document.getElementById(`card-${s}`);
            if (textElem) textElem.textContent = "Initialisation...";
            if (scoreElem) scoreElem.textContent = "0 pts";
            if (cardElem) cardElem.classList.remove('best');
        });

        const img = await loadImage(currentBlob);

        status.textContent = "Initialisation du moteur Tesseract (unifié)...";
        worker = await Tesseract.createWorker('fra+deu+rus', 1, {
            workerPath: 'lib/worker.min.js',
            langPath: 'lib/',
            corePath: 'lib/tesseract-core.wasm.js',
            workerBlobURL: false,
            gzip: false
        });

        const strategyLabels = {
            adaptive: "C : Adaptatif", otsu: "D : Otsu", sauvola: "E : Sauvola",
            stretch: "F : Contraste", median: "G : Median", neutral: "L : Nettoyage Fond"
        };

        for (const s of strategies) {
            status.textContent = `Traitement ${strategyLabels[s]}...`;
            const { blob } = await processStrategy(img, s);
            const ocrResult = await performOCR(worker, blob, s);
            results[s] = {
                id: s,
                text: ocrResult.text,
                score: calculateScore(ocrResult.text),
                confidence: ocrResult.confidence
            };
        }

        const scores = Object.values(results);
        if (scores.length > 0) {
            const winner = scores.sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                if (b.confidence !== a.confidence) return b.confidence - a.confidence;
                return b.text.length - a.text.length;
            })[0];

            scores.forEach(s => {
                const scoreElem = document.getElementById(`score-${s.id}`);
                const cardElem = document.getElementById(`card-${s.id}`);
                if (scoreElem) {
                    const confLabel = s.confidence > 0 ? ` [${Math.round(s.confidence)}%]` : "";
                    scoreElem.textContent = `${s.score} pts${confLabel}`;
                }
                if (s.id === winner.id && s.score > 0 && cardElem) cardElem.classList.add('best');
            });
            status.innerHTML = `✅ <strong>Terminé !</strong> Gagnant : <strong>${strategyLabels[winner.id]}</strong>`;
        } else {
            status.textContent = "✅ Terminé (Aucun résultat exploitable)";
        }
    } catch (e) {
        console.error(e);
        status.textContent = `Erreur : ${e.message}`;
    } finally {
        if (worker) await worker.terminate();
    }
}

async function loadImage(blob) {
    return new Promise((resolve) => {
        const img = new Image();
        const url = URL.createObjectURL(blob);
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.src = url;
    });
}

async function performOCR(worker, blob, id) {
    const result = await worker.recognize(blob);
    const text = result.data.text || "";
    document.getElementById(`text-${id}`).textContent = text || "(Vide)";
    return {
        text: text,
        confidence: result.data.confidence || 0
    };
}

async function processStrategy(img, type) {
    const canvas = (type === 'original') ? document.createElement('canvas') : document.getElementById(`canvas-${type}`);
    const ctx = canvas.getContext('2d');
    const maxHeight = 1600;

    let w = img.width;
    let h = img.height;
    if (h > maxHeight) {
        w = (w * maxHeight) / h;
        h = maxHeight;
    }
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    if (type === 'adaptive') {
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
    } else if (type === 'otsu') {
        const gray = toGrayscale(data);
        const hist = new Uint32Array(256);
        for (let i = 0; i < gray.length; i++) hist[Math.round(gray[i])]++;
        let total = gray.length, sum = 0, sumB = 0, wB = 0, wF = 0, varMax = 0, threshold = 0;
        for (let i = 0; i < 256; i++) sum += i * hist[i];
        for (let t = 0; t < 256; t++) {
            wB += hist[t]; if (wB === 0) continue;
            wF = total - wB; if (wF === 0) break;
            sumB += t * hist[t];
            let mB = sumB / wB, mF = (sum - sumB) / wF;
            let varBetween = wB * wF * (mB - mF) * (mB - mF);
            if (varBetween > varMax) { varMax = varBetween; threshold = t; }
        }
        for (let i = 0; i < data.length; i += 4) {
            const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            const v = g > threshold ? 255 : 0;
            data[i] = data[i + 1] = data[i + 2] = v;
            data[i + 3] = 255;
        }
    } else if (type === 'sauvola') {
        const gray = toGrayscale(data);
        const { integral, integralSq } = getIntegralImages(gray, w, h);
        // Standard Sauvola
        applySauvola(data, gray, w, h, integral, integralSq, 0.2, 128, 20);
    } else if (type === 'stretch') {
        let min = 255, max = 0;
        const gray = toGrayscale(data);
        for (let v of gray) { if (v < min) min = v; if (v > max) max = v; }
        const range = max - min || 1;
        for (let i = 0; i < data.length; i += 4) {
            let v = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            v = ((v - min) / range) * 255;
            data[i] = data[i + 1] = data[i + 2] = v;
            data[i + 3] = 255;
        }
    } else if (type === 'median') {
        const temp = new Uint8ClampedArray(data);
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const vals = [];
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const idx = ((y + dy) * w + (x + dx)) * 4;
                        vals.push(0.299 * temp[idx] + 0.587 * temp[idx + 1] + 0.114 * temp[idx + 2]);
                    }
                }
                vals.sort((a, b) => a - b);
                const idx = (y * w + x) * 4;
                data[idx] = data[idx + 1] = data[idx + 2] = vals[4];
                data[idx + 3] = 255;
            }
        }
    } else if (type === 'neutral') {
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

// Initialization: Fetch fixtures and setup events
window.onload = async () => {
    const fixtureSelect = document.getElementById('fixture-select');
    const localPicker = document.getElementById('local-file-picker');

    // 1. Fetch fixture list from our Node API
    try {
        const response = await fetch('/api/fixtures');
        const files = await response.json();
        fixtureSelect.innerHTML = files.map(f => `<option value="${f}">${f}</option>`).join('');
    } catch (e) {
        fixtureSelect.innerHTML = '<option value="">Erreur chargement fixtures</option>';
    }

    // 2. Local Picker Event
    localPicker.onchange = (e) => {
        if (e.target.files && e.target.files[0]) {
            fixtureSelect.value = ""; // Deselect fixture
            document.getElementById('img-original').src = URL.createObjectURL(e.target.files[0]);
            document.getElementById('status').textContent = `Fichier local sélectionné : ${e.target.files[0].name}`;
        }
    };

    fixtureSelect.onchange = async () => {
        localPicker.value = ""; // Clear local file
        if (fixtureSelect.value) {
            document.getElementById('img-original').src = `fixtures/${fixtureSelect.value}`;
            document.getElementById('status').textContent = `Fixture sélectionnée : ${fixtureSelect.value}`;
        }
    };
};
