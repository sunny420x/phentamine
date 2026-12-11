/**
 * workspace.js
 * Shared Passphrase / Guest Workspace controller used by both 3D Studio (/) and 2D Sketcher (/draw).
 *
 * - Passphrase is sent over POST /api/workspace/select, hashed server-side with SHA-256,
 *   and stored as an HttpOnly SameSite=Lax cookie (`pentamine_ws`). Raw passphrases are NEVER stored.
 * - Proteins are shared globally across all users & Guest mode.
 * - Molecule History & Molecule Library are strictly isolated per passphrase hash and disabled in Guest mode.
 */

let workspaceState = {
    selected: false,
    isGuest: true,
    tag: null,
};

let controllerOpts = {
    t: (k) => k,
    onWorkspaceChange: null,
};

let dom = {};
let initialized = false;
let isSubmitting = false;

export function getWorkspaceState() {
    return { ...workspaceState };
}

export function isGuestMode() {
    return Boolean(workspaceState.isGuest);
}

function hydrateInitialWorkspaceState() {
    const el = document.getElementById('initialWorkspaceData');
    if (!el) return false;
    try {
        const parsed = JSON.parse(el.textContent || '{}');
        if (parsed && typeof parsed === 'object') {
            workspaceState = {
                selected: Boolean(parsed.selected),
                isGuest: parsed.isGuest !== false,
                tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : null,
            };
            return true;
        }
    } catch {
        // Ignore parse failure and fall back to /api/workspace
    }
    return false;
}

function setModalError(msg) {
    if (!dom.errorEl) return;
    if (!msg) {
        dom.errorEl.textContent = '';
        dom.errorEl.style.display = 'none';
        return;
    }
    dom.errorEl.textContent = msg;
    dom.errorEl.style.display = 'block';
}

export function updateWorkspaceUI() {
    const t = controllerOpts.t;
    const { selected, isGuest, tag } = workspaceState;

    if (dom.topBtn) {
        dom.topBtn.classList.toggle('is-private', !isGuest);
        dom.topBtn.classList.toggle('is-guest', isGuest);
        dom.topBtn.title = isGuest
            ? t('workspaceBtnTitleGuest')
            : t('workspaceBtnTitlePrivate', { tag: tag || 'VAULT' });
    }
    if (dom.topBtnLabel) {
        dom.topBtnLabel.textContent = isGuest
            ? t('workspaceGuestShort')
            : (tag ? `${t('workspacePrivateShort')} #${tag}` : t('workspacePrivateShort'));
    }
    if (dom.topIconLock) dom.topIconLock.style.display = isGuest ? 'none' : '';
    if (dom.topIconGuest) dom.topIconGuest.style.display = isGuest ? '' : 'none';

    if (dom.currentBadge) {
        if (!selected) {
            dom.currentBadge.style.display = 'none';
        } else {
            dom.currentBadge.style.display = 'inline-flex';
            dom.currentBadge.classList.toggle('is-private', !isGuest);
            dom.currentBadge.classList.toggle('is-guest', isGuest);
            dom.currentBadge.textContent = isGuest
                ? t('workspaceCurrentGuest')
                : t('workspaceCurrentPrivate', { tag: tag || 'VAULT' });
        }
    }

    if (dom.closeBtn) {
        dom.closeBtn.style.display = selected ? '' : 'none';
    }

    if (dom.passInput) {
        dom.passInput.placeholder = t('workspacePassPlaceholder');
    }
}

export function openWorkspaceModal({ forceRequired = false } = {}) {
    if (!dom.backdrop) return;
    setModalError(null);
    updateWorkspaceUI();

    const canClose = !forceRequired && workspaceState.selected;
    if (dom.closeBtn) {
        dom.closeBtn.style.display = canClose ? '' : 'none';
    }
    dom.backdrop.dataset.required = canClose ? '0' : '1';
    dom.backdrop.classList.add('open');
    dom.backdrop.setAttribute('aria-hidden', 'false');

    if (dom.passInput) {
        dom.passInput.value = '';
        dom.passInput.type = 'password';
        if (dom.passToggleBtn) {
            dom.passToggleBtn.setAttribute('aria-pressed', 'false');
        }
        setTimeout(() => dom.passInput?.focus(), 40);
    }
}

export function closeWorkspaceModal({ force = false } = {}) {
    if (!dom.backdrop) return;
    if (!force && dom.backdrop.dataset.required === '1' && !workspaceState.selected) {
        return;
    }
    dom.backdrop.classList.remove('open');
    dom.backdrop.setAttribute('aria-hidden', 'true');
    setModalError(null);
}

async function submitWorkspaceChoice({ mode, passphrase = '' }) {
    if (isSubmitting) return;
    const t = controllerOpts.t;

    if (mode === 'passphrase' && !passphrase.trim()) {
        setModalError(t('workspacePassRequired'));
        dom.passInput?.focus();
        return;
    }

    isSubmitting = true;
    setModalError(null);
    if (dom.submitBtn) dom.submitBtn.disabled = true;
    if (dom.guestBtn) dom.guestBtn.disabled = true;

    const remember = dom.rememberInput ? Boolean(dom.rememberInput.checked) : true;

    try {
        const res = await fetch('/api/workspace/select', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                mode,
                passphrase: mode === 'passphrase' ? passphrase.trim() : '',
                remember,
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || t('workspaceSelectFailed'));
        }

        const wasInitial = !workspaceState.selected;
        workspaceState = {
            selected: true,
            isGuest: Boolean(data.isGuest),
            tag: data.tag || null,
        };

        updateWorkspaceUI();
        closeWorkspaceModal({ force: true });

        if (typeof controllerOpts.onWorkspaceChange === 'function') {
            await controllerOpts.onWorkspaceChange(getWorkspaceState(), {
                history: Array.isArray(data.history) ? data.history : [],
                isInitial: wasInitial,
            });
        }
    } catch (err) {
        setModalError(err?.message || t('workspaceSelectFailed'));
    } finally {
        isSubmitting = false;
        if (dom.submitBtn) dom.submitBtn.disabled = false;
        if (dom.guestBtn) dom.guestBtn.disabled = false;
    }
}

/**
 * Initializes the shared workspace modal & header badge.
 * Automatically opens the Passphrase / Guest modal on first visit when no workspace cookie is set yet.
 */
export async function initWorkspaceController({ t, onWorkspaceChange } = {}) {
    if (typeof t === 'function') controllerOpts.t = t;
    if (typeof onWorkspaceChange === 'function') controllerOpts.onWorkspaceChange = onWorkspaceChange;

    dom = {
        topBtn: document.getElementById('workspaceBtn'),
        topBtnLabel: document.getElementById('workspaceBtnLabel'),
        topIconLock: document.getElementById('workspaceIconLock'),
        topIconGuest: document.getElementById('workspaceIconGuest'),
        backdrop: document.getElementById('workspaceModalBackdrop'),
        closeBtn: document.getElementById('closeWorkspaceModalBtn'),
        currentBadge: document.getElementById('workspaceCurrentBadge'),
        form: document.getElementById('workspaceForm'),
        passInput: document.getElementById('workspacePassphraseInput'),
        passToggleBtn: document.getElementById('workspacePassToggle'),
        rememberInput: document.getElementById('workspaceRememberInput'),
        submitBtn: document.getElementById('workspaceSubmitBtn'),
        guestBtn: document.getElementById('workspaceGuestBtn'),
        errorEl: document.getElementById('workspaceError'),
    };

    const hydrated = hydrateInitialWorkspaceState();
    if (!hydrated) {
        try {
            const res = await fetch('/api/workspace', { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                workspaceState = {
                    selected: Boolean(data.selected),
                    isGuest: data.isGuest !== false,
                    tag: data.tag || null,
                };
            }
        } catch {
            // Keep default unselected guest state
        }
    }

    if (!initialized) {
        initialized = true;

        dom.topBtn?.addEventListener('click', () => {
            openWorkspaceModal({ forceRequired: false });
        });

        dom.closeBtn?.addEventListener('click', () => {
            closeWorkspaceModal();
        });

        dom.backdrop?.addEventListener('click', (e) => {
            if (e.target === dom.backdrop) {
                closeWorkspaceModal();
            }
        });

        dom.passToggleBtn?.addEventListener('click', () => {
            if (!dom.passInput) return;
            const showing = dom.passInput.type === 'text';
            dom.passInput.type = showing ? 'password' : 'text';
            dom.passToggleBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
            dom.passInput.focus();
        });

        dom.form?.addEventListener('submit', (e) => {
            e.preventDefault();
            submitWorkspaceChoice({
                mode: 'passphrase',
                passphrase: dom.passInput?.value || '',
            });
        });

        dom.guestBtn?.addEventListener('click', () => {
            submitWorkspaceChoice({ mode: 'guest' });
        });

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && dom.backdrop?.classList.contains('open')) {
                closeWorkspaceModal();
            }
        });
    }

    updateWorkspaceUI();

    if (!workspaceState.selected) {
        openWorkspaceModal({ forceRequired: true });
    }

    return getWorkspaceState();
}
