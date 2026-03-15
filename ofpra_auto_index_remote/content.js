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

// Extract ALL high-res image URLs from the gallery
async function getHighResImageUrls() {
    try {
        // 1. Ensure the Gallery tab is open so all thumbnails are in the DOM
        const galleryTab = document.querySelector('li[aria-label="Galerie et recherche"], li[title="Galerie et recherche"]');
        if (galleryTab) {
            const isActive = galleryTab.classList.contains('is-active') || galleryTab.getAttribute('aria-selected') === 'true';
            if (!isActive) {
                galleryTab.click();
                await new Promise(r => setTimeout(r, 1000)); // wait for thumbnails to load
            }
        }

        // 2. Find all thumbnails
        const thumbImgs = Array.from(document.querySelectorAll('img.monocle-GalleryItem-thumbnail'));
        if (thumbImgs.length === 0) {
            console.warn("Could not find any gallery thumbnails.");
            return [];
        }

        const urls = [];
        for (const img of thumbImgs) {
            const src = img.dataset.src || img.src;
            if (!src) continue;

            const urlObj = new URL(src, window.location.origin);
            const fif = urlObj.searchParams.get('FIF');

            if (fif) {
                // Known OFPRA path mapping from IpfServer to IIIF
                const iiifPath = fif
                    .replace('/home/httpd/ofpra/diffusion/prod/app/webroot/data/files/ofpra.diffusion/images/', 'mnt/disk2/cache/ofpra_diffusion/')
                    .replace('.jpg', '/FOND.TIF');
                urls.push(`https://archives.ofpra.gouv.fr/iiif/${iiifPath}/full/max/0/default.jpg`);
            } else {
                // Fallback to the old method if the IIIF structure isn't perfectly matched
                let hdUrl = src.replace(/HEI=\d+/, 'HEI=1024').replace(/QLT=\d+/, 'QLT=90');
                if (!hdUrl.includes('WIDTH=')) hdUrl += '&WIDTH=1024';
                else hdUrl = hdUrl.replace(/WIDTH=\d+/, 'WIDTH=1024');
                urls.push(hdUrl);
            }
        }

        return urls;
    } catch (e) {
        console.error("Error in getHighResImageUrls:", e);
        return [];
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
}

async function startAutoIndex() {
    console.log("Starting AI Vision Index (Multi-page)...");
    const btn = document.getElementById('gemini-auto-index-btn');

    btn.disabled = true;
    btn.innerHTML = '<div class="gemini-loading-spinner"></div> Loading Pages...';

    // 0. Extract ALL High Res Image URLs from the document
    const imageUrls = await getHighResImageUrls();

    if (!imageUrls || imageUrls.length === 0) {
        alert("Could not detect document images. Make sure the gallery is accessible.");
        resetButton(btn, '✨ AI Vision');
        return;
    }

    console.log(`Found ${imageUrls.length} pages to analyze.`);
    btn.innerHTML = `<div class="gemini-loading-spinner"></div> Analyzing ${imageUrls.length} pages...`;

    // 1. Gather existing indexations to send to Gemini to prevent duplicates
    const existingIndexations = await getExistingIndexations();
    console.log("Found existing indexations to preserve:", existingIndexations);

    try {
        chrome.runtime.sendMessage({
            action: "extractData",
            imageUrls: imageUrls, // Array of URLs
            existingNames: existingIndexations // Send to background script
        }, async (response) => {
            if (response.error) {
                alert("Error: " + response.error);
                resetButton(btn, '✨ AI Vision');
                return;
            }

            try {
                const people = Array.isArray(response.data) ? response.data : [response.data];
                for (let i = 0; i < people.length; i++) {
                    await applyData(people[i], existingIndexations);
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

function resetButton(btn, originalText = '✨ AI Vision') {
    btn.disabled = false;
    btn.innerHTML = originalText;
}

// Scans the active "Indexation" tab for already indexed names
async function getExistingIndexations() {
    const existingNames = [];

    // 1. Open Indexation Tab ONLY if not already active to read its contents
    const indexTab = document.querySelector('li[aria-label="Indexation"], li[title="Indexation"]');
    if (indexTab) {
        const isActive = indexTab.classList.contains('is-active') ||
            indexTab.getAttribute('aria-selected') === 'true';

        if (!isActive) {
            indexTab.click();
            await new Promise(r => setTimeout(r, 500));
        }
    }

    // 2. Look for the list of indexed items.
    // In Arkéo, this is typically a table or a list of elements containing the names
    // We look for elements that might represent a row or a generic text node
    const nameElements = document.querySelectorAll('.monocle-IndexationList-item-title, .monocle-IndexationListItem-title, [data-field-name="nomprenom"], td:nth-child(1), .monocle-AccordionPanel-tab');

    // If we have a specific table, let's grab text from the first column or matching elements
    const lists = Array.from(document.querySelectorAll('.monocle-TreeNode-label')); // Often tree nodes hold indexed names in arkéo

    // Add all potential texts found via generalized selectors
    const nodesToCheck = [...nameElements, ...lists];

    nodesToCheck.forEach(el => {
        // Clone element to carefully extract text without index spans
        const clone = el.cloneNode(true);
        const spansToIgnore = clone.querySelectorAll('.monocle-AnnotationsAccordion-tabIndex');
        spansToIgnore.forEach(s => s.remove());

        let text = clone.textContent.trim();

        // Sometimes the text has extra line breaks, normalize it
        text = text.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ');

        // Heuristic: If it looks like a SURNAME Firstname and is not a UI label
        if (text && text.length > 2 && text.toUpperCase() !== text && text !== "Indexation nominative") {
            // Keep unique
            if (!existingNames.includes(text)) {
                existingNames.push(text);
            }
        }
    });

    return existingNames;
}

async function applyData(data, existingNames = []) {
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

    // 3. Determine if we are Editing or Adding
    let isEditing = false;

    if (existingNames.includes(data.surname_firstname)) {
        console.log(`Person "${data.surname_firstname}" already exists. Entering EDIT mode.`);

        // Find the edit button for this specific person
        // Search the DOM for the text, then find the closest edit button (often a pencil icon)
        const allElements = [...document.querySelectorAll('.monocle-TreeNode-label, .monocle-AccordionPanel-tab, .monocle-IndexationList-item-title')];
        const nameElement = allElements.find(el => {
            const clone = el.cloneNode(true);
            const spansToIgnore = clone.querySelectorAll('.monocle-AnnotationsAccordion-tabIndex');
            spansToIgnore.forEach(s => s.remove());
            const textContent = clone.textContent.trim().replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ');
            return textContent === data.surname_firstname;
        });

        if (nameElement) {
            // Si c'est un accordion tab, on clique d'abord dessus pour l'ouvrir
            if (nameElement.classList.contains('monocle-AccordionPanel-tab')) {
                nameElement.click();
                await new Promise(r => setTimeout(r, 500)); // wait for accordion to expand
            }

            // Find the closest row/container and then the edit button
            const container = nameElement.closest('.monocle-TreeNode, tr, li, .monocle-IndexationListItem, .monocle-AccordionPanel');
            if (container) {
                // In some UIs clicking the accordion tab IS the edit trigger. We check for a specific edit button just in case.
                const editBtn = container.querySelector('button[title*="Modifier"], button[aria-label*="Modifier"], .icon-pencil');
                if (editBtn) {
                    editBtn.click();
                    isEditing = true;
                    console.log("Clicked Edit button for existing person.");
                    await new Promise(r => setTimeout(r, 800)); // wait for form
                } else if (nameElement.classList.contains('monocle-AccordionPanel-tab')) {
                    console.log("Opened Accordion Panel for existing person, assuming edit form is now visible.");
                    isEditing = true;
                    await new Promise(r => setTimeout(r, 800)); // wait for form to show inside accordion
                }
            }
        }

        if (!isEditing) {
            console.warn(`Could not find Edit button for "${data.surname_firstname}". Fallback to Add new.`);
        }
    }

    if (!isEditing) {
        // Fallback to strict "Add" logic if they don't exist or we couldn't click edit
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
    }

    // 5. Wait for form and fill
    const fill = (suffix, value) => {
        if (!value) return;
        const inputs = Array.from(document.querySelectorAll(`input[id$="${suffix}"]`));
        const input = inputs[inputs.length - 1];
        if (input) {
            // Only overwrite if the field is currently empty
            if (!input.value || input.value.trim() === '') {
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
            } else {
                console.log(`Field ending in ${suffix} already contains data. Preserving existing value.`);
            }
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
