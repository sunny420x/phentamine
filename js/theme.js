/**
 * theme.js
 * Shared Dark / Light theme manager persisted in localStorage across / and /draw.
 * Defaults to following the device OS preference (prefers-color-scheme), falling back to Light.
 * Once the user manually toggles, their explicit choice is saved and overrides the device setting.
 */

const THEME_STORAGE_KEY = 'phetamine_theme';

let currentTheme = 'light';

function readSavedTheme() {
    try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === 'light' || saved === 'dark') return saved;
    } catch {
        // Ignore storage errors in private browsing
    }
    return null;
}

export function getSystemTheme() {
    try {
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
    } catch {
        // Fallback to light
    }
    return 'light';
}

function applyThemeToDom(theme) {
    if (typeof document !== 'undefined') {
        document.documentElement.dataset.theme = theme;
    }
}

export function initTheme() {
    const saved = readSavedTheme();
    currentTheme = saved || getSystemTheme();
    applyThemeToDom(currentTheme);
    return currentTheme;
}

export function getTheme() {
    return currentTheme;
}

export function isLightTheme() {
    return currentTheme === 'light';
}

export function setTheme(nextTheme) {
    currentTheme = nextTheme === 'dark' ? 'dark' : 'light';
    try {
        localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
    } catch {
        // Ignore storage errors in private browsing
    }
    applyThemeToDom(currentTheme);
    return currentTheme;
}

export function toggleTheme() {
    return setTheme(currentTheme === 'light' ? 'dark' : 'light');
}

/**
 * Listens for live OS / device theme changes and updates the page automatically
 * as long as the user has not saved a manual override in localStorage.
 */
export function watchSystemTheme(onChange) {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e) => {
        if (readSavedTheme()) return; // Respect manual user override
        currentTheme = e.matches ? 'dark' : 'light';
        applyThemeToDom(currentTheme);
        if (typeof onChange === 'function') onChange(currentTheme);
    };
    if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', handler);
        return () => mq.removeEventListener('change', handler);
    }
    if (typeof mq.addListener === 'function') {
        mq.addListener(handler);
        return () => mq.removeListener(handler);
    }
    return () => {};
}

/**
 * Updates the Sun/Moon toggle button icons & accessible tooltip.
 * Shows Sun icon while in dark mode (click for light) and Moon icon while in light mode (click for dark).
 */
export function updateThemeToggleButton(btn, { toLightLabel = 'Switch to Light Theme', toDarkLabel = 'Switch to Dark Theme' } = {}) {
    if (!btn) return;
    const isLight = currentTheme === 'light';
    const sunIcon = btn.querySelector('.theme-icon-sun');
    const moonIcon = btn.querySelector('.theme-icon-moon');
    if (sunIcon) sunIcon.style.display = isLight ? 'none' : 'block';
    if (moonIcon) moonIcon.style.display = isLight ? 'block' : 'none';
    const label = isLight ? toDarkLabel : toLightLabel;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
}
