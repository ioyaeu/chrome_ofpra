console.log("OFPRA Auto-Index ✨ loaded");

// Listen for status updates from background
chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "extractionStatus") {
        console.log("🛠️ [Background Status]:", message.status);
    }
});

// Helper to wait for elements
function waitForElm(selector) {
    return new Promise(resolve => {
        if (document.querySelector(selector)) {
            return resolve(document.querySelector(selector));
        }
        const observer = new MutationObserver(mutations => {
            if (document.querySelector(selector)) {
                resolve(document.querySelector(selector));
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    });
}

// Extract the high-res image URL based on current page and gallery thumbnails
function getHighResImageUrl() {
    try {
        // 1. Get current page number
        const pageInput = document.querySelector('input[title="Page courante"]');
        if (!pageInput) return null;
        const currentPage = pageInput.getAttribute('aria-valuenow');
        if (!currentPage) return null;

        // 2. Find the thumbnail in the gallery that matches this page
        const galleryItems = Array.from(document.querySelectorAll('.monocle-GalleryItem'));
        const targetItem = galleryItems.find(item => {
            const indexSpan = item.querySelector('.monocle-GalleryItem-index');
            return indexSpan && indexSpan.textContent.trim() === currentPage;
        });

        if (!targetItem) {
            console.warn("Could not find gallery item for page " + currentPage);
            return null;
        }

        const thumbImg = targetItem.querySelector('img.monocle-GalleryItem-thumbnail');
        if (!thumbImg) return null;

        // 3. Get URL from src or data-src (lazy-loaded)
        let hdUrl = thumbImg.dataset.src || thumbImg.src;
        if (!hdUrl) return null;

        // 4. Modify parameters for High-Res (HEI=1024, QLT=90)
        hdUrl = hdUrl.replace(/HEI=\d+/, 'HEI=1024');
        hdUrl = hdUrl.replace(/QLT=\d+/, 'QLT=90');
        if (!hdUrl.includes('WIDTH=')) {
            hdUrl += '&WIDTH=1024';
        } else {
            hdUrl = hdUrl.replace(/WIDTH=\d+/, 'WIDTH=1024');
        }

        return hdUrl;
    } catch (e) {
        console.error("Error in getHighResImageUrl:", e);
        return null;
    }
}

// Inject buttons
async function injectButton() {
    const toolbar = await waitForElm('.monocle-Toolbar.monocle-Toolbar--row');
    if (document.getElementById('gemini-auto-index-btn')) return;

    // 1. Model Selector Dropdown
    const modelSelect = document.createElement('select');
    modelSelect.id = 'gemini-model-selector';
    modelSelect.className = 'gemini-model-selector';

    const models = [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
        { id: 'gemini-2.5-flash-lite', name: 'Gemini 2.5 Flash Lite' },
        { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash Preview' },
        { id: 'gemini-3.1-flash-lite-preview', name: 'Gemini 3.1 Flash Lite Preview' }
    ];

    models.forEach(m => {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.name;
        modelSelect.appendChild(opt);
    });

    // Load initial model from storage
    chrome.storage.sync.get('selectedModel', (data) => {
        if (data.selectedModel) modelSelect.value = data.selectedModel;
        else modelSelect.value = 'gemini-3.1-flash-lite-preview';
    });

    // Update storage on change
    modelSelect.onchange = (e) => {
        chrome.storage.sync.set({ selectedModel: e.target.value });
        console.log("Model switched to:", e.target.value);
    };

    toolbar.appendChild(modelSelect);

    // 2. Button 1: Vision
    const btnVision = document.createElement('button');
    btnVision.id = 'gemini-auto-index-btn';
    btnVision.className = 'gemini-auto-index-btn';
    btnVision.innerHTML = '✨ AI Vision';
    btnVision.style.marginLeft = '10px';
    btnVision.onclick = startAutoIndex;
    toolbar.appendChild(btnVision);

    // 3. Button 2: Local OCR
    const btnLocal = document.createElement('button');
    btnLocal.id = 'local-ocr-index-btn';
    btnLocal.className = 'gemini-auto-index-btn secondary';
    btnLocal.innerHTML = '📄 Local OCR';
    btnLocal.style.marginLeft = '10px';
    btnLocal.onclick = startLocalAutoIndex;
    toolbar.appendChild(btnLocal);
}

async function startAutoIndex() {
    console.log("Starting AI Vision Index...");
    const btn = document.getElementById('gemini-auto-index-btn');
    const imageUrl = getHighResImageUrl();

    if (!imageUrl) {
        alert("Could not detect document image URL.");
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<div class="gemini-loading-spinner"></div> Analyzing...';

    try {
        chrome.runtime.sendMessage({ action: "extractData", imageUrl: imageUrl }, async (response) => {
            if (response.error) {
                alert("Error: " + response.error);
                resetButton(btn, '✨ AI Vision');
                return;
            }

            try {
                const people = Array.isArray(response.data) ? response.data : [response.data];
                for (let i = 0; i < people.length; i++) {
                    await applyData(people[i]);
                    if (i < people.length - 1) await new Promise(r => setTimeout(r, 2000));
                }
                btn.innerHTML = '✅ Done!';
                setTimeout(() => resetButton(btn, '✨ AI Vision'), 3000);
            } catch (e) {
                alert("Error: " + e.message);
                resetButton(btn, '✨ AI Vision');
            }
        });
    } catch (e) {
        alert("Runtime error: " + e.message);
        resetButton(btn, '✨ AI Vision');
    }
}

async function startLocalAutoIndex() {
    console.log("Starting Local OCR Index...");
    const btn = document.getElementById('local-ocr-index-btn');
    const imageUrl = getHighResImageUrl();

    if (!imageUrl) {
        alert("Could not detect document image URL.");
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<div class="gemini-loading-spinner"></div> OCR...';

    try {
        chrome.runtime.sendMessage({ action: "extractDataLocal", imageUrl: imageUrl }, async (response) => {
            if (response.error) {
                alert("Error: " + response.error);
                resetButton(btn, '📄 Local OCR');
                return;
            }

            try {
                const people = Array.isArray(response.data) ? response.data : [response.data];
                for (let i = 0; i < people.length; i++) {
                    await applyData(people[i]);
                    if (i < people.length - 1) await new Promise(r => setTimeout(r, 2000));
                }
                btn.innerHTML = '✅ Done!';
                setTimeout(() => resetButton(btn, '📄 Local OCR'), 3000);
            } catch (e) {
                alert("Error: " + e.message);
                resetButton(btn, '📄 Local OCR');
            }
        });
    } catch (e) {
        alert("Runtime error: " + e.message);
        resetButton(btn, '📄 Local OCR');
    }
}

function resetButton(btn, originalText = '✨ AI Vision') {
    btn.disabled = false;
    btn.innerHTML = originalText;
}

async function applyData(data) {
    console.log("Applying data for:", data.surname_firstname);

    // 1. Open Indexation Tab ONLY if not already active
    const indexTab = document.querySelector('li[aria-label="Indexation"], li[title="Indexation"]');
    if (indexTab) {
        // Check if it's already active by looking for a specific class (often 'is-active' or similar)
        // Adjusting based on standard OFPRA viewer patterns
        const isActive = indexTab.classList.contains('is-active') ||
            indexTab.getAttribute('aria-selected') === 'true';

        if (!isActive) {
            console.log("Opening Indexation tab");
            indexTab.click();
            await new Promise(r => setTimeout(r, 500));
        } else {
            console.log("Indexation tab already open");
        }
    }

    // 2. Check for "Indexer ce document" button (initial activation of session)
    const activateBtn = document.querySelector('button[title="Indexer ce document"]');
    if (activateBtn) {
        console.log("Activating indexation session");
        activateBtn.click();
        await new Promise(r => setTimeout(r, 800));
    }

    // 3. Click "Ajouter" button
    console.log("Clicking 'Ajouter' button");
    const addBtn = await waitForElm('button[title="Ajouter"]');
    if (addBtn) addBtn.click();

    // 4. Wait for and click "Indexation nominative" in the submenu
    console.log("Waiting for 'Indexation nominative' submenu item...");
    await new Promise(r => setTimeout(r, 800)); // Wait for menu to appear

    const submenuButtons = Array.from(document.querySelectorAll('button.monocle-Button'));
    const nominativeBtn = submenuButtons.find(b => b.textContent.trim().includes('Indexation nominative'));

    if (nominativeBtn) {
        console.log("Clicking 'Indexation nominative'");
        nominativeBtn.click();
    } else {
        console.warn("Submenu item 'Indexation nominative' not found.");
    }

    // 5. Wait for form and fill
    const fill = (suffix, value) => {
        if (!value) return;
        const inputs = Array.from(document.querySelectorAll(`input[id$="${suffix}"]`));
        const input = inputs[inputs.length - 1];
        if (input) {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }
    };

    // Wait for the form to render
    console.log("Waiting for form layout...");
    await new Promise(r => setTimeout(r, 1000));

    fill("-nomprenom", data.surname_firstname);
    fill("-nomjeunefille", data.maiden_name);
    fill("-datenaissance", data.birth_date);
    fill("-lieunaissance", data.birth_place);
    fill("-nationalite", data.nationality);
    fill("-datedocument", data.document_date);
    fill("-perenomprenom", data.father_name);
    fill("-merenomprenom", data.mother_name);
    fill("-adresse", data.address);
    fill("-profession", data.profession);
    fill("-producteurdocument", data.producer);
    fill("-languedocument", data.language);
    fill("-commentaires", data.comments);
    if (data.gender) fill("-sexe", data.gender);

    // 6. Click "Enregistrer" (Save) button to commit the entry as a draft
    // The button likely has title="Enregistrer" or similar
    console.log("Saving entry...");
    const saveBtn = document.querySelector('button[title="Enregistrer"], button[aria-label="Enregistrer"]');
    if (saveBtn) {
        setTimeout(() => {
            saveBtn.click();
            console.log("Save clicked.");
        }, 8000);
    } else {
        console.warn("Save button ('Enregistrer') not found. Entry stays in edit mode.");
    }

    console.log("Processing finished for:", data.surname_firstname);
}

// Initial injection
injectButton();

// Re-inject on navigation (since it's a SPA)
let lastUrl = location.href;
new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
        lastUrl = url;
        injectButton();
    }
}).observe(document, { subtree: true, childList: true });
