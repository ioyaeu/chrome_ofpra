document.getElementById('save').addEventListener('click', () => {
    const apiKey = document.getElementById('apiKey').value;
    const model = document.getElementById('model').value;
    chrome.storage.sync.set({ apiKey: apiKey, selectedModel: model }, () => {
        const status = document.getElementById('status');
        status.textContent = 'Settings saved!';
        setTimeout(() => { status.textContent = ''; }, 2000);
    });
});

chrome.storage.sync.get(['apiKey', 'selectedModel'], (data) => {
    if (data.apiKey) {
        document.getElementById('apiKey').value = data.apiKey;
    }
    if (data.selectedModel) {
        document.getElementById('model').value = data.selectedModel;
    } else {
        // Default to gemini-2.5-flash if not set
        document.getElementById('model').value = 'gemini-2.5-flash';
    }
});

document.getElementById('test').addEventListener('click', async () => {
    const apiKey = document.getElementById('apiKey').value;
    const model = document.getElementById('model').value;
    const status = document.getElementById('status');
    status.textContent = `Testing ${model}...`;
    status.style.color = 'blue';

    try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}?key=${apiKey}`);
        const result = await response.json();
        if (result.name) {
            status.textContent = `Connection Successful! Model ${model} is available.`;
            status.style.color = 'green';
        } else {
            throw new Error(result.error?.message || 'Unknown error');
        }
    } catch (e) {
        status.textContent = 'Test Failed: ' + e.message;
        status.style.color = 'red';
    }
});
