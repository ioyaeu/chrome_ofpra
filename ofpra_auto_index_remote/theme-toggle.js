const themeToggle = document.getElementById("themeToggle");

if (themeToggle && typeof themeManager !== "undefined") {
    themeToggle.addEventListener("change", () => {
        themeManager.toggle();
        themeToggle.checked = themeManager.isDarkMode();
    });

    themeManager.initPromise.finally(() => {
        themeToggle.checked = themeManager.isDarkMode();
    });
}
