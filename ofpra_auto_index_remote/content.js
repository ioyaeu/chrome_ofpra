console.log("OFPRA Auto-Index ✨ loaded");

function getProviderConfig(providerId) {
    return OFPRA_PROVIDER_OPTIONS.getProviderConfig(providerId);
}

function normalizeProviderSettings(data) {
    return OFPRA_PROVIDER_OPTIONS.normalizeStoredSettings(data);
}

function buildProviderStoragePayload(settings) {
    return OFPRA_PROVIDER_OPTIONS.buildStoragePayload(settings);
}

// Listen for status updates from background
chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "extractionStatus") {
        console.log("🛠️ [Background Status]:", message.status);
    }
});

// Model lists fetched from the provider APIs on the options page, shared by every toolbar injection.
let toolbarModelCatalogs = {};
let refreshToolbarModelOptions = () => { };

chrome.storage.onChanged.addListener((changes, areaName) => {
    const catalogChange = areaName === 'local' ? changes[OFPRA_PROVIDER_OPTIONS.modelCatalogStorageKey] : null;
    if (!catalogChange) return;

    toolbarModelCatalogs = OFPRA_PROVIDER_OPTIONS.normalizeModelCatalogs({
        [OFPRA_PROVIDER_OPTIONS.modelCatalogStorageKey]: catalogChange.newValue
    });
    refreshToolbarModelOptions();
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

const MONOCLE_KEYBOARD_SHORTCUTS_FLAG = 'ofpraMonocleKeyboardShortcutsInstalled';
const MONOCLE_CURRENT_PANEL_INDEX_KEY = 'ofpraMonocleCurrentPanelIndex';

function isEditableTarget(target) {
    if (!(target instanceof Element)) return false;

    return Boolean(
        target.closest(
            'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"]'
        )
    );
}

function isMonocleViewerActive() {
    return Boolean(
        document.querySelector('.monocle-Toolbar, .monocle-Reader, .monocle-Gallery, input[title="Page courante"]')
    );
}

function getCurrentViewerPageNumber() {
    const pageInput = document.querySelector('input[title="Page courante"]');
    if (!pageInput) return null;

    const currentPage = parseInt(
        pageInput.getAttribute('aria-valuenow') || pageInput.value,
        10
    );

    return Number.isFinite(currentPage) ? currentPage : null;
}

function getViewerPageBounds() {
    const pageInput = document.querySelector('input[title="Page courante"]');
    if (!pageInput) return { min: 1, max: null };

    const min = parseInt(pageInput.getAttribute('aria-valuemin') || '1', 10);
    const max = parseInt(
        pageInput.getAttribute('aria-valuemax') ||
        pageInput.max ||
        pageInput.getAttribute('max') ||
        '',
        10
    );

    return {
        min: Number.isFinite(min) ? min : 1,
        max: Number.isFinite(max) ? max : null
    };
}

async function waitForViewerPageNumber(expectedPageNumber, timeoutMs = 4000) {
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
        if (getCurrentViewerPageNumber() === expectedPageNumber) {
            return true;
        }
        await new Promise(r => setTimeout(r, 100));
    }

    return false;
}

async function ensureIndexationTabOpen() {
    const indexTab = document.querySelector('li[aria-label="Indexation"], li[title="Indexation"]');
    if (!indexTab) return false;

    const isActive = indexTab.classList.contains('is-active') ||
        indexTab.getAttribute('aria-selected') === 'true';

    if (isActive) return true;

    indexTab.click();
    await new Promise(r => setTimeout(r, 500));
    return true;
}

function getIndexationAccordionPanels() {
    return Array.from(document.querySelectorAll('.monocle-AccordionPanel'))
        .filter((panel) => panel.querySelector('.monocle-AccordionPanel-tab'));
}

function getAccordionTab(panel) {
    return panel?.querySelector('.monocle-AccordionPanel-tab') || null;
}

function isAccordionPanelExpanded(panel) {
    if (!panel) return false;

    if (panel.classList.contains('is-expanded')) return true;

    const tab = getAccordionTab(panel);
    if (!tab) return false;

    return tab.getAttribute('aria-expanded') === 'true';
}

function getExpandedAccordionPanelIndex(panels) {
    return panels.findIndex((panel) => isAccordionPanelExpanded(panel));
}

function getVisibleMonocleButtonByText(label) {
    const buttons = Array.from(document.querySelectorAll('button.monocle-Button, [role="button"]'));
    const normalizedLabel = label.trim().toLowerCase();

    return buttons.find((button) => {
        const text = button.textContent?.trim().toLowerCase();
        return text?.includes(normalizedLabel) && button.offsetParent !== null && !button.disabled;
    }) || null;
}

function getVisibleIndexationActivationButton() {
    const button = document.querySelector(
        'button[title*="Indexer ce document"]:not([disabled]), button[aria-label*="Indexer ce document"]:not([disabled])'
    );

    if (button && button.offsetParent !== null) {
        return button;
    }

    const iconButton = document.querySelector('.icon-annotation_abc_add');
    if (iconButton instanceof HTMLElement && iconButton.offsetParent !== null) {
        return iconButton.closest('button, [role="button"]') || iconButton;
    }

    return null;
}

function getStoredAccordionPanelIndex() {
    const storedIndex = window[MONOCLE_CURRENT_PANEL_INDEX_KEY];
    return Number.isInteger(storedIndex) ? storedIndex : null;
}

function setStoredAccordionPanelIndex(index) {
    if (Number.isInteger(index) && index >= 0) {
        window[MONOCLE_CURRENT_PANEL_INDEX_KEY] = index;
        return;
    }

    delete window[MONOCLE_CURRENT_PANEL_INDEX_KEY];
}

async function openAccordionPanelByIndex(targetIndex) {
    await ensureIndexationTabOpen();

    const panels = getIndexationAccordionPanels();
    if (panels.length === 0) {
        console.warn('No indexed people accordion panels found.');
        return false;
    }

    const clampedIndex = Math.max(0, Math.min(targetIndex, panels.length - 1));
    const expandedIndex = getExpandedAccordionPanelIndex(panels);
    const targetPanel = panels[clampedIndex];
    if (!targetPanel) return false;

    if (clampedIndex === expandedIndex && expandedIndex !== -1) {
        setStoredAccordionPanelIndex(clampedIndex);
        return true;
    }

    const targetTab = getAccordionTab(targetPanel);
    if (!targetTab) return false;

    targetTab.click();
    await new Promise(r => setTimeout(r, 350));
    setStoredAccordionPanelIndex(clampedIndex);
    return true;
}

async function openIndexedPersonAt(offset) {
    await ensureIndexationTabOpen();

    const panels = getIndexationAccordionPanels();
    if (panels.length === 0) {
        console.warn('No indexed people accordion panels found.');
        return false;
    }

    const expandedIndex = getExpandedAccordionPanelIndex(panels);
    const storedIndex = getStoredAccordionPanelIndex();

    let baseIndex;
    if (expandedIndex !== -1) {
        baseIndex = expandedIndex;
    } else if (storedIndex !== null) {
        baseIndex = storedIndex;
    } else {
        baseIndex = offset > 0 ? -1 : panels.length;
    }

    const targetIndex = Math.max(0, Math.min(baseIndex + offset, panels.length - 1));
    return openAccordionPanelByIndex(targetIndex);
}

async function closeExpandedIndexedPerson() {
    await ensureIndexationTabOpen();

    const panels = getIndexationAccordionPanels();
    const expandedIndex = getExpandedAccordionPanelIndex(panels);
    const expandedPanel = expandedIndex === -1 ? null : panels[expandedIndex];
    if (!expandedPanel) return false;

    const expandedTab = getAccordionTab(expandedPanel);
    if (!expandedTab) return false;

    expandedTab.click();
    await new Promise(r => setTimeout(r, 250));
    setStoredAccordionPanelIndex(expandedIndex);
    return true;
}

async function triggerIndexationEditingOrSave() {
    await ensureIndexationTabOpen();

    const activationButton = getVisibleIndexationActivationButton();
    if (activationButton) {
        activationButton.click();
        await new Promise(r => setTimeout(r, 700));
    }

    const nominativeButton = getVisibleMonocleButtonByText('Indexation nominative');
    if (nominativeButton) {
        nominativeButton.click();
        await new Promise(r => setTimeout(r, 500));
        return true;
    }

    return Boolean(activationButton);
}

function getDocumentPageCount() {
    const { max } = getViewerPageBounds();
    if (Number.isFinite(max) && max > 0) {
        return max;
    }

    return document.querySelectorAll('.monocle-GalleryItem').length;
}

function buildPreviousPageContext(people) {
    if (!Array.isArray(people) || people.length === 0) {
        return [];
    }

    return people.slice(0, 5).map((person) => ({
        surname_firstname: person?.surname_firstname || null,
        maiden_name: person?.maiden_name || null,
        birth_date: person?.birth_date || null,
        birth_place: person?.birth_place || null,
        nationality: person?.nationality || null,
        gender: person?.gender || null,
        family_situation: person?.family_situation || null,
        partner_surname_firstname: person?.partner_surname_firstname || null,
        father_name: person?.father_name || null,
        mother_name: person?.mother_name || null,
        profession: person?.profession || null,
        producer: person?.producer || null,
        language: person?.language || null
    }));
}

// Inject buttons
async function injectButton() {
    const toolbar = await waitForElm('.monocle-Toolbar.monocle-Toolbar--row');
    if (document.getElementById('gemini-single-index-btn')) return;

    // 1. Provider + Model Selectors
    const providerSelect = document.createElement('select');
    providerSelect.id = 'gemini-provider-selector';
    providerSelect.className = 'gemini-model-selector';
    providerSelect.style.marginRight = '5px';

    const modelSelect = document.createElement('select');
    modelSelect.id = 'gemini-model-selector';
    modelSelect.className = 'gemini-model-selector';

    // Provider-specific quick settings (e.g. Ollama "Thinking"), same source as the options page.
    const providerOptionsContainer = document.createElement('span');
    providerOptionsContainer.id = 'gemini-provider-options';

    OFPRA_PROVIDER_OPTIONS.providerOrder.forEach((providerId) => {
        const provider = getProviderConfig(providerId);
        const opt = document.createElement('option');
        opt.value = provider.id;
        opt.textContent = provider.label;
        providerSelect.appendChild(opt);
    });

    let currentProviderSettings = normalizeProviderSettings({});

    const renderModelOptions = (providerId, selectedModel) => {
        const provider = getProviderConfig(providerId);
        const availableModels = OFPRA_PROVIDER_OPTIONS.getProviderModels(providerId, toolbarModelCatalogs);
        const knownModelIds = availableModels.map((model) => model.id);
        modelSelect.innerHTML = '';

        availableModels.forEach((model) => {
            const opt = document.createElement('option');
            opt.value = model.id;
            opt.textContent = model.label;
            modelSelect.appendChild(opt);
        });

        if (selectedModel && !knownModelIds.includes(selectedModel)) {
            const customOption = document.createElement('option');
            customOption.value = selectedModel;
            customOption.textContent = `Custom: ${selectedModel}`;
            modelSelect.appendChild(customOption);
        }

        modelSelect.value = selectedModel || provider.defaultModel;
    };

    const renderProviderOptionSelects = (providerId) => {
        const provider = getProviderConfig(providerId);
        const values = currentProviderSettings.providerOptions[providerId] || {};
        providerOptionsContainer.innerHTML = '';

        (provider.settings || []).forEach((setting) => {
            const currentValue = values[setting.key] || setting.defaultValue;
            // "model" settings (e.g. the OCR model) list what the options page discovered.
            const choices = OFPRA_PROVIDER_OPTIONS.getProviderOptionChoices(providerId, setting, toolbarModelCatalogs, currentValue);
            const select = document.createElement('select');
            select.className = 'gemini-model-selector';
            select.dataset.optionKey = setting.key;
            select.style.marginLeft = '5px';

            choices.forEach((choice) => {
                const opt = document.createElement('option');
                opt.value = choice.id;
                opt.textContent = choice.shortLabel || choice.label;
                select.appendChild(opt);
            });
            select.value = currentValue;

            const refreshTitle = () => {
                const choice = choices.find((entry) => entry.id === select.value) || choices[0];
                select.title = `${setting.label} (${provider.label}) - ${(choice && (choice.hint || choice.label)) || ''}`;
            };
            select.onchange = () => {
                currentProviderSettings.providerOptions[providerId] = currentProviderSettings.providerOptions[providerId] || {};
                currentProviderSettings.providerOptions[providerId][setting.key] = select.value;
                chrome.storage.sync.set(buildProviderStoragePayload(currentProviderSettings));
                refreshTitle();
                console.log("Provider option switched:", providerId, setting.key, select.value);
            };
            refreshTitle();
            providerOptionsContainer.appendChild(select);
        });
    };

    const renderCurrentModelOptions = () => {
        renderModelOptions(
            currentProviderSettings.selectedProvider,
            currentProviderSettings.selectedModelByProvider[currentProviderSettings.selectedProvider]
        );
        renderProviderOptionSelects(currentProviderSettings.selectedProvider);
    };

    // The latest injected toolbar owns the shared re-render hook.
    refreshToolbarModelOptions = renderCurrentModelOptions;

    chrome.storage.local.get(OFPRA_PROVIDER_OPTIONS.modelCatalogStorageKey, (localData) => {
        toolbarModelCatalogs = OFPRA_PROVIDER_OPTIONS.normalizeModelCatalogs(localData);

        chrome.storage.sync.get(['apiKey', 'selectedModel', 'selectedProvider', 'selectedModelByProvider', 'apiKeys', 'baseUrls', 'providerOptions', 'imageInputPreference'], (data) => {
            currentProviderSettings = normalizeProviderSettings(data);
            providerSelect.value = currentProviderSettings.selectedProvider;
            renderCurrentModelOptions();
        });
    });

    providerSelect.onchange = () => {
        currentProviderSettings.selectedProvider = providerSelect.value;
        renderCurrentModelOptions();
        chrome.storage.sync.set(buildProviderStoragePayload(currentProviderSettings));
    };

    modelSelect.onchange = () => {
        currentProviderSettings.selectedProvider = providerSelect.value;
        currentProviderSettings.selectedModelByProvider[providerSelect.value] = modelSelect.value;
        chrome.storage.sync.set(buildProviderStoragePayload(currentProviderSettings));
        console.log("Provider/model switched to:", providerSelect.value, modelSelect.value);
    };

    toolbar.appendChild(providerSelect);
    toolbar.appendChild(modelSelect);
    toolbar.appendChild(providerOptionsContainer);

    // 2. Button 1: Single Vision
    const btnSingle = document.createElement('button');
    btnSingle.type = 'button';
    btnSingle.id = 'gemini-single-index-btn';
    btnSingle.className = 'gemini-auto-index-btn';
    btnSingle.innerHTML = '📄 Single Vision';
    btnSingle.title = 'Index current page only';
    btnSingle.style.marginLeft = '10px';
    btnSingle.onclick = startSingleIndex;
    toolbar.appendChild(btnSingle);

    // 3. Button 2: Batch Vision
    const btnBatch = document.createElement('button');
    btnBatch.type = 'button';
    btnBatch.id = 'gemini-batch-index-btn';
    btnBatch.className = 'gemini-auto-index-btn';
    btnBatch.innerHTML = '📑 Batch Vision';
    btnBatch.title = 'Index all pages holistically';
    btnBatch.style.marginLeft = '5px';
    btnBatch.onclick = startBatchIndex;
    toolbar.appendChild(btnBatch);

    // 4. LLM Training Data Collection
    const trainingContainer = document.createElement('div');
    trainingContainer.className = 'gemini-training-actions';

    const btnSaveTraining = document.createElement('button');
    btnSaveTraining.type = 'button';
    btnSaveTraining.id = 'gemini-save-training-btn';
    btnSaveTraining.className = 'gemini-auto-index-btn training';
    btnSaveTraining.innerHTML = '🎓 Save for Training';
    btnSaveTraining.title = 'Scrape current form data and HD image URL as Ground Truth';
    btnSaveTraining.style.marginLeft = '5px';
    btnSaveTraining.onclick = saveGroundTruthForTraining;

    const btnExportTraining = document.createElement('button');
    btnExportTraining.type = 'button';
    btnExportTraining.id = 'gemini-export-training-btn';
    btnExportTraining.className = 'gemini-auto-index-btn tertiary';
    btnExportTraining.innerHTML = '📦 Export (0)';
    btnExportTraining.title = 'Download dataset as JSONL';
    btnExportTraining.style.marginLeft = '5px';
    btnExportTraining.onclick = exportTrainingDataset;

    trainingContainer.appendChild(btnSaveTraining);
    trainingContainer.appendChild(btnExportTraining);
    toolbar.appendChild(trainingContainer);

    // Initial check for existing dataset count
    updateExportBadgeCount();
}

/**
 * SEARCH RESULTS PAGE LOGIC
 */

async function injectSearchResultsBatchButton() {
    // Only run if on a search results page (simple or advanced)
    if (!location.href.includes('/resultats/') && !location.href.includes('RECH_S=')) return;
    if (document.getElementById('gemini-search-batch-btn')) return;

    console.log("Detecting search results page, injecting batch opener...");

    // Find a good anchor point. The 'barre_outils', 'lineaire' header, or general content heading
    const anchor = await waitForElm('.arc_barre_recherche, .arc_titre_liste, h1, .arc_resultats_header');
    if (!anchor) {
        console.warn("Could not find anchor for search batch button.");
        return;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'gemini-search-batch-btn';
    btn.className = 'gemini-auto-index-btn pill';
    btn.innerHTML = '⚡ Ouvrir 25 documents';
    btn.title = 'Ouvrir les 25 documents de cette page séquentiellement';

    btn.onclick = startSearchResultsBatchOpen;

    anchor.appendChild(btn);
}

async function startSearchResultsBatchOpen() {
    const btn = document.getElementById('gemini-search-batch-btn');

    // 1. Verify pagination is 25
    // Looking for a link like a#pagination_25. If it exists as a link, we ARE NOT at 25.
    // If we are at 25, the element typically becomes a span or flat text.
    const pag25Link = document.querySelector('a#pagination_25');
    if (pag25Link) {
        if (confirm("La pagination n'est pas réglée sur 25. Cliquer sur OK pour passer à 25 documents par page avant de continuer.")) {
            pag25Link.click();
            return;
        }
    }

    // 2. Find all document links and filter by unique URL to avoid double opening 
    // (e.g. if there is an icon and a text link pointing to the same document)
    const allLinks = Array.from(document.querySelectorAll('a.arc_img_visu, a.arc_img_visu_noicone, a.arc_img_visu_indexe'));
    const uniqueLinksMap = new Map();
    allLinks.forEach(link => {
        if (link.href && !uniqueLinksMap.has(link.href)) {
            uniqueLinksMap.set(link.href, link);
        }
    });
    const links = Array.from(uniqueLinksMap.values());

    if (links.length === 0) {
        alert("Aucun document trouvé sur cette page.");
        return;
    }

    console.log(`Starting to open ${links.length} documents...`);
    btn.disabled = true;
    btn.style.opacity = '0.6';

    for (let i = 0; i < links.length; i++) {
        const link = links[i];
        const progress = Math.round(((i + 1) / links.length) * 100);
        btn.innerHTML = `⏳ Ouverture ${i + 1}/${links.length} (${progress}%)`;

        // Highlight the row currently being opened
        const row = link.closest('div.arc_resultat, tr');
        if (row) row.classList.add('gemini-search-row-active');

        window.open(link.href, '_blank');

        // Wait 500ms as requested
        await new Promise(r => setTimeout(r, 500));
    }

    btn.innerHTML = '✅ Ouverture terminée';
    btn.classList.add('secondary');
    btn.classList.remove('pill');
    setTimeout(() => {
        btn.disabled = false;
        btn.style.opacity = '1';
        btn.innerHTML = '⚡ Ouvrir 25 documents';
        btn.classList.remove('secondary');
        btn.classList.add('pill');
    }, 5000);
}

// Extract the high-res image URL based on current page and gallery thumbnails
function getHighResImageUrl() {
    try {
        const pageInput = document.querySelector('input[title="Page courante"]');
        if (!pageInput) return null;
        const currentPage = pageInput.getAttribute('aria-valuenow');
        if (!currentPage) return null;

        const galleryItems = Array.from(document.querySelectorAll('.monocle-GalleryItem'));
        const targetItem = galleryItems.find(item => {
            const indexSpan = item.querySelector('.monocle-GalleryItem-index');
            return indexSpan && indexSpan.textContent.trim() === currentPage;
        });

        if (!targetItem) return null;
        const thumbImg = targetItem.querySelector('img.monocle-GalleryItem-thumbnail');
        if (!thumbImg) return null;

        let hdUrl = thumbImg.dataset.src || thumbImg.src;
        if (!hdUrl) return null;

        // Known OFPRA path mapping from IpfServer to IIIF
        const urlObj = new URL(hdUrl, window.location.origin);
        const fif = urlObj.searchParams.get('FIF');
        if (fif) {
            const iiifPath = fif
                .replace('/home/httpd/ofpra/diffusion/prod/app/webroot/data/files/ofpra.diffusion/images/', 'mnt/disk2/cache/ofpra_diffusion/')
                .replace('.jpg', '/FOND.TIF');
            return `https://archives.ofpra.gouv.fr/iiif/${iiifPath}/full/max/0/default.jpg`;
        }

        hdUrl = hdUrl.replace(/HEI=\d+/, 'HEI=1024').replace(/QLT=\d+/, 'QLT=90');
        if (!hdUrl.includes('WIDTH=')) hdUrl += '&WIDTH=1024';
        else hdUrl = hdUrl.replace(/WIDTH=\d+/, 'WIDTH=1024');
        return hdUrl;
    } catch (e) {
        console.error("Error in getHighResImageUrl:", e);
        return null;
    }
}

async function startSingleIndex() {
    console.log("Starting AI Single Vision Index...");
    const btn = document.getElementById('gemini-single-index-btn');
    const imageUrl = getHighResImageUrl();

    if (!imageUrl) {
        alert("Could not detect document image URL.");
        return;
    }

    btn.disabled = true;
    btn.innerHTML = '<div class="gemini-loading-spinner"></div> Analyzing...';

    const existingIndexations = await getExistingIndexations();

    try {
        chrome.runtime.sendMessage({
            action: "extractDataSingle",
            imageUrl: imageUrl,
            existingNames: existingIndexations
        }, async (response) => {
            if (!response) {
                alert("Error: No response from background script. Port might be closed.");
                resetButton(btn, '📄 Single Vision');
                return;
            }
            if (response.error) {
                alert("Error: " + response.error);
                resetButton(btn, '📄 Single Vision');
                return;
            }

            try {
                const people = Array.isArray(response.data) ? response.data : [response.data];
                for (let i = 0; i < people.length; i++) {
                    // For single mode, always treat as "first" for the 8s delay safety
                    await applyData(people[i], existingIndexations, true);
                    if (i < people.length - 1) await new Promise(r => setTimeout(r, 2000));
                }
                btn.innerHTML = '✅ Done!';
                setTimeout(() => resetButton(btn, '📄 Single Vision'), 3000);
            } catch (e) {
                alert("Error: " + e.message);
                resetButton(btn, '📄 Single Vision');
            }
        });
    } catch (e) {
        alert("Runtime error: " + e.message);
        resetButton(btn, '📄 Single Vision');
    }
}

async function startBatchIndex() {
    console.log("Starting AI Vision Index (Iterative Batch)...");
    const btn = document.getElementById('gemini-batch-index-btn');

    btn.disabled = true;
    btn.innerHTML = '<div class="gemini-loading-spinner"></div> Loading Pages...';

    const pageCount = getDocumentPageCount();

    if (!pageCount || pageCount <= 0) {
        alert("Could not detect document pages. Make sure the viewer is fully loaded.");
        resetButton(btn, '📑 Batch Vision');
        return;
    }

    console.log(`Found ${pageCount} pages to analyze iteratively.`);

    let previousDataContext = [];

    try {
        for (let i = 0; i < pageCount; i++) {
            const pageNumber = i + 1;
            btn.innerHTML = `<div class="gemini-loading-spinner"></div> Analyzing Page ${pageNumber}/${pageCount}...`;

            // 1. Navigate to the page
            await navigateToPage(pageNumber);
            await waitForViewerPageNumber(pageNumber);
            await new Promise(r => setTimeout(r, 1200)); // let Monocle finish swapping the active tile and UI

            const imageUrl = getHighResImageUrl();
            if (!imageUrl) {
                throw new Error(`Could not detect the current image URL for page ${pageNumber}.`);
            }

            // 2. Get existing indexations for the current page
            const existingIndexations = await getExistingIndexations();

            // 3. Request single extraction, passing previous page data for consistency
            const response = await new Promise((resolve, reject) => {
                chrome.runtime.sendMessage({
                    action: "extractDataSingle",
                    imageUrl,
                    existingNames: existingIndexations,
                    previousData: previousDataContext
                }, (res) => {
                    if (chrome.runtime.lastError) {
                        return reject(chrome.runtime.lastError);
                    }
                    if (!res) {
                        return reject(new Error("No response from background script."));
                    }
                    resolve(res);
                });
            });

            if (!response || response.error) {
                console.error(`Error on page ${i + 1}:`, response?.error || "Direct response missing");
                throw new Error(`Page ${i + 1} failed: ${response?.error || "No response"}`);
            }

            // 4. Apply data
            const people = Array.isArray(response.data) ? response.data : [response.data];
            for (let j = 0; j < people.length; j++) {
                // First IMAGE gets the 8s delay, subsequent ones get the normal delay
                const useLongDelay = (i === 0);
                await applyData(people[j], existingIndexations, useLongDelay);
                if (j < people.length - 1) await new Promise(r => setTimeout(r, 1500));
            }

            // 5. Store this page's result to help with the next page
            previousDataContext = buildPreviousPageContext(people);

            // Wait before navigating to the next page to ensure Monocle's debounced auto-draft doesn't crash on a missing DOM
            await new Promise(r => setTimeout(r, 2500));
        }

        btn.innerHTML = '✅ Done!';
        setTimeout(() => resetButton(btn, '📑 Batch Vision'), 3000);
    } catch (e) {
        alert("Runtime error: " + e.message);
        resetButton(btn, '📑 Batch Vision');
    }
}

// Helper to auto-navigate the OFPRA viewer to a specific page number
async function navigateToPage(targetPageNumber) {
    const pageInput = document.querySelector('input[title="Page courante"]');
    if (pageInput) {
        const currentPage = parseInt(pageInput.getAttribute('aria-valuenow'), 10);
        if (currentPage === targetPageNumber) {
            console.log(`Already on page ${targetPageNumber}`);
            return;
        }
    }

    console.log(`Navigating to page ${targetPageNumber}...`);
    // Find the gallery item for this page and click it
    const galleryItems = Array.from(document.querySelectorAll('.monocle-GalleryItem'));
    const targetItem = galleryItems.find(item => {
        const indexSpan = item.querySelector('.monocle-GalleryItem-index');
        return indexSpan && parseInt(indexSpan.textContent.trim(), 10) === targetPageNumber;
    });

    if (targetItem) {
        targetItem.click();
    } else {
        console.warn(`Could not find gallery item to navigate to page ${targetPageNumber}`);
    }
}

async function navigateRelativePage(delta) {
    const currentPage = getCurrentViewerPageNumber();
    if (!Number.isFinite(currentPage)) {
        console.warn('Monocle keyboard navigation unavailable: current page not found.');
        return false;
    }

    const { min, max } = getViewerPageBounds();
    const unclampedTargetPage = currentPage + delta;
    const targetPage = Math.max(
        min,
        max ? Math.min(unclampedTargetPage, max) : unclampedTargetPage
    );

    if (targetPage === currentPage) {
        return false;
    }

    await navigateToPage(targetPage);
    await waitForViewerPageNumber(targetPage);
    await ensureIndexationTabOpen();

    return true;
}

function installMonocleKeyboardShortcuts() {
    if (window[MONOCLE_KEYBOARD_SHORTCUTS_FLAG]) return;
    window[MONOCLE_KEYBOARD_SHORTCUTS_FLAG] = true;

    document.addEventListener('keydown', async (event) => {
        if (event.defaultPrevented) return;
        if (event.repeat) return;
        const isPlainNavigationShortcut = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Enter'].includes(event.key);

        if (!isPlainNavigationShortcut) return;
        if (isEditableTarget(event.target)) return;
        if (!isMonocleViewerActive()) return;

        event.preventDefault();
        event.stopPropagation();

        try {
            if (event.key === 'ArrowRight') {
                await navigateRelativePage(1);
            } else if (event.key === 'ArrowLeft') {
                await navigateRelativePage(-1);
            } else if (event.key === 'ArrowDown') {
                await openIndexedPersonAt(1);
            } else if (event.key === 'ArrowUp') {
                const closedExpanded = await closeExpandedIndexedPerson();
                if (!closedExpanded) {
                    await openIndexedPersonAt(-1);
                }
            } else if (event.key === 'Enter') {
                await triggerIndexationEditingOrSave();
            }
        } catch (error) {
            console.error('Monocle keyboard navigation failed:', error);
        }
    }, true);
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
        const clone = el.cloneNode(true);
        const spansToIgnore = clone.querySelectorAll('.monocle-AnnotationsAccordion-tabIndex');
        spansToIgnore.forEach(s => s.remove());

        let text = clone.textContent.trim();
        // Normalize names: remove extra spaces, line breaks, and convert to uppercase for robust comparison
        text = text.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ');

        if (text && text.length > 2 && text.toUpperCase() !== text && text !== "Indexation nominative") {
            if (!existingNames.includes(text)) {
                existingNames.push(text);
            }
        }
    });

    return existingNames;
}

function normalizeName(name) {
    if (!name) return "";
    let normalized = name.trim().replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ');
    // Strip leading index if present (e.g. "1  " or "2 ")
    normalized = normalized.replace(/^\d+\s+/, '').trim();
    return normalized.toLowerCase();
}

async function applyData(data, existingNames = [], useLongDelay = false) {
    console.log(`Applying data for: ${data.surname_firstname} (Long Delay: ${useLongDelay})`);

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
    // We look for title or aria-label containing "Indexer ce document" or the ABC+ icon
    const activateBtn = document.querySelector('button[title*="Indexer ce document"], button[aria-label*="Indexer ce document"], .icon-annotation_abc_add');
    if (activateBtn) {
        console.log("Activating indexation session (Global Toggle)");
        activateBtn.click();
        await new Promise(r => setTimeout(r, 1200)); // slightly longer wait for transition
    }

    // 3. Determine if we are Editing or Adding
    let isEditing = false;
    let targetContainer = document; // Default to document for scope
    const normalizedTargetName = normalizeName(data.surname_firstname);

    // Close all open expanded accordions first to avoid confusion/leaks
    const openTabs = document.querySelectorAll('.monocle-AccordionPanel.is-expanded .monocle-AccordionPanel-tab');
    for (const tab of openTabs) {
        tab.click();
        await new Promise(r => setTimeout(r, 300));
    }

    // Check if the person exists in the list
    const allElements = [...document.querySelectorAll('.monocle-TreeNode-label, .monocle-AccordionPanel-tab, .monocle-IndexationList-item-title')];
    const nameElement = allElements.find(el => {
        const clone = el.cloneNode(true);
        const spansToIgnore = clone.querySelectorAll('.monocle-AnnotationsAccordion-tabIndex');
        spansToIgnore.forEach(s => s.remove());
        return normalizeName(clone.textContent) === normalizedTargetName;
    });

    if (nameElement) {
        console.log(`Person "${data.surname_firstname}" found. Opening its form.`);
        nameElement.click();
        isEditing = true;
        console.log("Accordion expanded for existing person.");
        await new Promise(r => setTimeout(r, 800)); // wait for form to be visible/editable

        // Find the specific container for this person's form to avoid leaks
        targetContainer = nameElement.closest('.monocle-AccordionPanel, .monocle-TreeNode, .monocle-IndexationListItem') || document;
    }

    if (!isEditing) {
        // Fallback to strict "Add" logic if they don't exist or we couldn't click edit
        console.log("Clicking 'Ajouter' button");
        let addBtn = document.querySelector('button[title*="Ajouter"], button[aria-label*="Ajouter"], .icon-add_circle_outline');
        if (!addBtn) {
            // Very broad fallback if icons are used without clear attributes
            const allBtns = [...document.querySelectorAll('button.monocle-Button')];
            addBtn = allBtns.find(b => b.textContent.trim().toLowerCase() === 'ajouter');
        }

        if (addBtn) {
            addBtn.click();
        } else {
            console.error("Could not find 'Ajouter' button.");
        }

        // 4. Wait for and click "Indexation nominative" in the submenu
        console.log("Waiting for 'Indexation nominative' submenu item...");
        await new Promise(r => setTimeout(r, 800)); // Wait for menu to appear

        const submenuButtons = Array.from(document.querySelectorAll('button.monocle-Button'));
        const nominativeBtn = submenuButtons.find(b => b.textContent.trim().includes('Indexation nominative'));

        if (nominativeBtn) {
            console.log("Clicking 'Indexation nominative'");
            nominativeBtn.click();
            await new Promise(r => setTimeout(r, 1000));

            // After adding, find the newly created (and expanded) container
            const expandedPanels = [...document.querySelectorAll('.monocle-AccordionPanel.is-expanded')];
            targetContainer = expandedPanels[expandedPanels.length - 1] || document;
        } else {
            console.warn("Submenu item 'Indexation nominative' not found.");
        }
    }

    // 5. Wait for form and fill
    const fill = (suffix, value) => {
        if (!value) return;
        // CRITICAL: Scope the search to the targetContainer to avoid filling the wrong form!
        const inputs = Array.from(targetContainer.querySelectorAll(`input[id$="${suffix}"]`));

        // Prioritize visible inputs to avoid data leakage to hidden fields
        let input = inputs.find(inp => inp.offsetParent !== null);

        if (!input && inputs.length > 0) {
            input = inputs[inputs.length - 1]; // Fallback if visibility check is tricky
        }

        if (!input) {
            // Fallback for fields that might be slightly outside the usual container
            const globalInputs = Array.from(document.querySelectorAll(`input[id$="${suffix}"]`));
            input = globalInputs.find(inp => inp.offsetParent !== null) || globalInputs[globalInputs.length - 1];
        }

        if (input) {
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
    fill("-situationfamiliale", data.family_situation);
    fill("-conjointnomprenom", data.partner_surname_firstname);
    //fill("-datedocument", data.document_date);
    fill("-perenomprenom", data.father_name);
    fill("-merenomprenom", data.mother_name);
    fill("-adresse", data.address);
    fill("-profession", data.profession);
    fill("-producteurdocument", data.producer);
    fill("-languedocument", data.language);
    fill("-commentaires", data.comments);
    if (data.gender) fill("-sexe", data.gender);

    // 6. Restore manual "Enregistrer" (Save) button click
    // First image of a batch (or single mode) waits 8s as requested.
    const saveDelay = useLongDelay ? 8000 : 2500;
    console.log(`Waiting ${saveDelay}ms for stability/auto-draft before clicking Save...`);
    await new Promise(r => setTimeout(r, saveDelay));

    const saveBtn = document.querySelector('button[title="Enregistrer"], button[aria-label="Enregistrer"], button.monocle-Button--primary');
    if (saveBtn) {
        saveBtn.click();
        console.log("Manual 'Enregistrer' clicked.");
        // Buffer to allow the request to finish before moving on
        await new Promise(r => setTimeout(r, 2000));
    } else {
        console.warn("Save button ('Enregistrer') not found. Relying on auto-draft.");
        await new Promise(r => setTimeout(r, 1000));
    }

    console.log("Processing finished for:", data.surname_firstname);
}

// Initial injection
injectButton();
injectSearchResultsBatchButton();
installMonocleKeyboardShortcuts();

// Re-inject on navigation (since it's a SPA or has AJAX updates)
let lastUrl = location.href;
new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
        lastUrl = url;
        injectButton();
        injectSearchResultsBatchButton();
    }
    // Also check periodically for button presence if the DOM was swapped without URL change
    if (location.href.includes('/ark:/') && !document.getElementById('gemini-single-index-btn')) {
        injectButton();
    }
    if (location.href.includes('/archive/resultats/') || location.href.includes('RECH_S=')) {
        if (!document.getElementById('gemini-search-batch-btn')) {
            injectSearchResultsBatchButton();
        }
    }
}).observe(document, { subtree: true, childList: true });

// --- LLM TRAINING DATASET GENERATION ---

// Update the badge count on the export button
function updateExportBadgeCount() {
    const btn = document.getElementById('gemini-export-training-btn');
    if (!btn) return;

    chrome.storage.local.get({ llmTrainingData: [] }, (result) => {
        const count = result.llmTrainingData.length;
        btn.innerHTML = `📦 Export (${count})`;
    });
}

// Scrape the currently visible forms and save as ground truth
async function saveGroundTruthForTraining() {
    const btn = document.getElementById('gemini-save-training-btn');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '⏳ Saving...';

    try {
        // 1. Get the High-Res Image URL for the current page
        const currentImageUrl = getHighResImageUrl();
        if (!currentImageUrl) {
            throw new Error("Could not detect the HD Image URL for this page.");
        }

        // 2. Open Indexation Tab if not active
        const indexTab = document.querySelector('li[aria-label="Indexation"], li[title="Indexation"]');
        if (indexTab) {
            const isActive = indexTab.classList.contains('is-active') || indexTab.getAttribute('aria-selected') === 'true';
            if (!isActive) {
                indexTab.click();
                await new Promise(r => setTimeout(r, 700)); // wait for tab to render
            }
        }

        // 2.5 Force Edit Mode (Indexer ce document) if inputs aren't present
        let testInputs = document.querySelectorAll('input[id$="-nomprenom"]');
        if (testInputs.length === 0) {
            const activateBtn = document.querySelector('button[title*="Indexer ce document"], button[aria-label*="Indexer ce document"], .icon-annotation_abc_add');
            if (activateBtn) {
                console.log("Activating Edit Mode for scraping...");
                activateBtn.click();
                await new Promise(r => setTimeout(r, 1500)); // wait for forms to inject into DOM
            }
        }

        // 3. Find and scrape all personal records
        const groundTruthData = [];
        const scrapeContainer = (container) => {
            const getValue = (suffix) => {
                // Focus on ANY input, even hidden ones (collapsed accordions)
                const inputs = Array.from(container.querySelectorAll(`input[id$="${suffix}"]`));
                // We don't check offsetParent anymore because collapsed fields are display:none but hold valid data!
                return inputs.length > 0 ? inputs[0].value.trim() : "";
            };

            const personData = {
                surname_firstname: getValue("-nomprenom"),
                maiden_name: getValue("-nomjeunefille"),
                birth_place: getValue("-lieunaissance"),
                birth_date: getValue("-datenaissance"),
                nationality: getValue("-nationalite"),
                document_number: getValue("-numerodocument"),
                document_date: getValue("-datedocument"),
                gender: getValue("-sexe"),
                family_situation: getValue("-situationfamiliale"),
                partner_surname_firstname: getValue("-conjointnomprenom"),
                father_name: getValue("-perenomprenom"),
                mother_name: getValue("-merenomprenom"),
                address: getValue("-adresse"),
                profession: getValue("-profession"),
                producer: getValue("-producteur") || getValue("-producteurdocument"),
                language: getValue("-langue") || getValue("-languedocument"),
                comments: getValue("-commentaires")
            };

            if (personData.surname_firstname) {
                groundTruthData.push(personData);
            }
        };

        // Try Accordion Panels first (Edit Mode)
        const accordionPanels = Array.from(document.querySelectorAll('.monocle-AccordionPanel'));
        if (accordionPanels.length > 0) {
            // We no longer need to physically click/expand them if we don't check visibility!
            for (const panel of accordionPanels) {
                scrapeContainer(panel);
            }
        } else {
            // Fallback for Read Only lists or flat structures
            const listItems = document.querySelectorAll('.monocle-IndexationList-item');
            if (listItems.length > 0) {
                listItems.forEach(item => scrapeContainer(item));
            } else {
                scrapeContainer(document);
            }
        }

        if (groundTruthData.length === 0) {
            alert("Aucune donnée d'indexation trouvée. Assurez-vous d'avoir rempli au moins le Nom/Prénom.");
            btn.innerHTML = '❌ Aucun formulaire';
            setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 3000);
            return;
        }

        // --- NEW: Fetch and encode image to Base64 ---
        console.log("Fetching image for Ground Truth encoding...");
        const imgBlob = await fetch(currentImageUrl).then(r => r.blob());
        const imgObj = await createImageBitmap(imgBlob);

        // Compress via Canvas to avoid blowing up chrome.storage limits
        const canvas = document.createElement('canvas');
        const MAX_DIM = 1500; // Good enough for OCR fine-tuning
        let width = imgObj.width;
        let height = imgObj.height;

        if (width > height) {
            if (width > MAX_DIM) {
                height *= MAX_DIM / width;
                width = MAX_DIM;
            }
        } else {
            if (height > MAX_DIM) {
                width *= MAX_DIM / height;
                height = MAX_DIM;
            }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(imgObj, 0, 0, width, height);

        // Quality 0.8 is a good balance for text legibility vs size
        const base64DataUrl = canvas.toDataURL('image/jpeg', 0.8);
        console.log(`Image encoded. Length: ${Math.round(base64DataUrl.length / 1024)} KB`);
        // ---------------------------------------------

        // 3. Format as MLX/Qwen/LLaVA JSONL Conversation
        // Many frameworks expect base64 directly or a Data URI
        const promptInstruction = "Extrait les informations d'indexation de ce document sous format JSON pertinent.";
        const mlxInference = {
            messages: [
                {
                    role: "user",
                    content: [
                        { type: "text", text: promptInstruction },
                        { type: "image_url", image_url: { url: base64DataUrl } }
                    ]
                },
                {
                    role: "assistant",
                    content: JSON.stringify(groundTruthData)
                }
            ]
        };

        // 4. Save to chrome.storage.local
        chrome.storage.local.get({ llmTrainingData: [] }, (result) => {
            const data = result.llmTrainingData;
            data.push(mlxInference);

            chrome.storage.local.set({ llmTrainingData: data }, () => {
                if (chrome.runtime.lastError) {
                    console.error("Storage limit exceeded!", chrome.runtime.lastError);
                    alert("Storage Limit Reached! Please Export your current dataset to clear space before saving more.");
                    btn.innerHTML = '❌ Storage Full';
                    setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 3000);
                    return;
                }

                console.log("Ground truth saved for training! Total items:", data.length);
                updateExportBadgeCount();
                btn.innerHTML = '✅ Saved';
                setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 3000);
            });
        });

    } catch (e) {
        console.error("Failed to save training data:", e);
        alert("Error saving training data: " + e.message);
        btn.innerHTML = '❌ Error';
        setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 3000);
    }
}

function downloadTrainingDatasetJsonl(jsonlContent, filename) {
    const blob = new Blob([jsonlContent], { type: 'application/x-ndjson;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = objectUrl;
    link.download = filename;
    link.style.display = 'none';

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

// Generate JSONL and trigger download directly from the content script.
function exportTrainingDataset(event) {
    if (event) event.preventDefault();
    
    const btn = document.getElementById('gemini-export-training-btn');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '⏳ Exporting...';

    chrome.storage.local.get({ llmTrainingData: [] }, (result) => {
        if (chrome.runtime.lastError) {
            btn.disabled = false;
            btn.innerHTML = originalText;
            alert("Export failed: " + chrome.runtime.lastError.message);
            return;
        }

        const dataset = result.llmTrainingData;
        btn.disabled = false;
        btn.innerHTML = originalText;

        if (!dataset || dataset.length === 0) {
            alert("Export failed: Dataset is empty.");
            return;
        }

        try {
            const jsonlContent = dataset.map(item => JSON.stringify(item)).join("\n") + "\n";
            const filename = `ofpra_training_dataset_${Date.now()}.jsonl`;
            downloadTrainingDatasetJsonl(jsonlContent, filename);
        } catch (e) {
            alert("Export failed: " + e.message);
            return;
        }

        // Offer to clear
        if (confirm(`Exported ${dataset.length} items.\n\nDo you want to clear the storage now?`)) {
            chrome.storage.local.set({ llmTrainingData: [] }, () => {
                if (chrome.runtime.lastError) {
                    alert("Dataset exported, but clearing storage failed: " + chrome.runtime.lastError.message);
                    return;
                }
                updateExportBadgeCount();
            });
        }
    });
}
