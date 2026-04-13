/**
 * Theme Manager - Handles dark mode switching and persistence
 */

class ThemeManager {
    constructor() {
        this.THEME_KEY = "ofpra-theme-preference";
        this.DARK_THEME = 'dark';
        this.LIGHT_THEME = 'light';
        this.PREPAINT_STYLE_ID = "ofpra-dark-prepaint-style";
        this.PREPAINT_OVERLAY_ID = "ofpra-dark-prepaint-overlay";
        this.bootstrapTheme();
        this.initPromise = this.init();
    }

    async init() {
        const localTheme = this.getLocalThemeSync();
        const savedTheme = await this.getSavedTheme();
        const prefersDark = this.prefersColorSchemeDark();
        const themeToUse = savedTheme || localTheme || (prefersDark ? this.DARK_THEME : this.LIGHT_THEME);

        this.setTheme(themeToUse);
        this.schedulePrepaintRemoval();

        if (window.matchMedia) {
            const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
            const handleChange = async (e) => {
                const persistedTheme = await this.getSavedTheme();
                if (!persistedTheme) {
                    this.setTheme(e.matches ? this.DARK_THEME : this.LIGHT_THEME);
                }
            };

            if (typeof mediaQuery.addEventListener === "function") {
                mediaQuery.addEventListener("change", handleChange);
            } else if (typeof mediaQuery.addListener === "function") {
                mediaQuery.addListener(handleChange);
            }
        }
    }

    getStorageArea() {
        if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
            return chrome.storage.local;
        }
        return null;
    }

    getLocalThemeSync() {
        try {
            return localStorage.getItem(this.THEME_KEY);
        } catch (e) {
            return null;
        }
    }

    async getSavedTheme() {
        const storageArea = this.getStorageArea();

        if (storageArea) {
            try {
                const result = await storageArea.get(this.THEME_KEY);
                return result?.[this.THEME_KEY] || null;
            } catch (e) {
                // Fall back to localStorage below.
            }
        }

        try {
            return localStorage.getItem(this.THEME_KEY);
        } catch (e) {
            return null;
        }
    }

    prefersColorSchemeDark() {
        if (!window.matchMedia) return false;
        return window.matchMedia("(prefers-color-scheme: dark)").matches;
    }

    bootstrapTheme() {
        const localTheme = this.getLocalThemeSync();
        const themeToUse = localTheme || (this.prefersColorSchemeDark() ? this.DARK_THEME : this.LIGHT_THEME);
        this.applyTheme(themeToUse);

        if (themeToUse === this.DARK_THEME) {
            this.installPrepaintGuard();
        }
    }

    shouldUsePrepaintGuard() {
        return window.location.protocol === "https:";
    }

    installPrepaintGuard() {
        if (!this.shouldUsePrepaintGuard()) return;

        if (!document.getElementById(this.PREPAINT_STYLE_ID)) {
            const style = document.createElement("style");
            style.id = this.PREPAINT_STYLE_ID;
            style.textContent = `
                html, body {
                    background: #0f141c !important;
                }
            `;
            document.documentElement.appendChild(style);
        }

        if (!document.getElementById(this.PREPAINT_OVERLAY_ID)) {
            const overlay = document.createElement("div");
            overlay.id = this.PREPAINT_OVERLAY_ID;
            overlay.setAttribute("aria-hidden", "true");
            overlay.style.position = "fixed";
            overlay.style.inset = "0";
            overlay.style.background = "#0f141c";
            overlay.style.pointerEvents = "none";
            overlay.style.zIndex = "2147483647";
            document.documentElement.appendChild(overlay);
        }
    }

    removePrepaintGuard() {
        const style = document.getElementById(this.PREPAINT_STYLE_ID);
        if (style) {
            style.remove();
        }

        const overlay = document.getElementById(this.PREPAINT_OVERLAY_ID);
        if (overlay) {
            overlay.remove();
        }
    }

    schedulePrepaintRemoval() {
        const overlay = document.getElementById(this.PREPAINT_OVERLAY_ID);
        if (!overlay) return;

        const remove = () => {
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    this.removePrepaintGuard();
                });
            });
        };

        if (document.readyState === "complete" || document.readyState === "interactive") {
            remove();
            return;
        }

        window.addEventListener("DOMContentLoaded", remove, { once: true });
    }

    applyTheme(theme) {
        const root = document.documentElement;
        const body = document.body;

        if (theme === this.DARK_THEME) {
            root.setAttribute("data-theme", this.DARK_THEME);
            root.style.colorScheme = "dark";
            if (body) body.classList.add("dark-mode");
            this.installPrepaintGuard();
        } else {
            root.removeAttribute("data-theme");
            root.style.colorScheme = "";
            if (body) body.classList.remove("dark-mode");
            this.removePrepaintGuard();
        }
    }

    async persistTheme(theme) {
        try {
            localStorage.setItem(this.THEME_KEY, theme);
        } catch (e) {
            // Best-effort persistence only.
        }

        const storageArea = this.getStorageArea();

        if (storageArea) {
            try {
                await storageArea.set({ [this.THEME_KEY]: theme });
                return;
            } catch (e) {
                // localStorage already updated above.
            }
        }
    }

    setTheme(theme) {
        this.applyTheme(theme);
        this.persistTheme(theme);
        window.dispatchEvent(new CustomEvent("themechange", { detail: { theme } }));
    }

    toggle() {
        const currentTheme = document.documentElement.getAttribute("data-theme");
        const newTheme = currentTheme === this.DARK_THEME ? this.LIGHT_THEME : this.DARK_THEME;
        this.setTheme(newTheme);
        return newTheme;
    }

    getCurrentTheme() {
        return document.documentElement.getAttribute("data-theme") || this.LIGHT_THEME;
    }

    isDarkMode() {
        return this.getCurrentTheme() === this.DARK_THEME;
    }
}

const themeManager = new ThemeManager();
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ThemeManager;
}
