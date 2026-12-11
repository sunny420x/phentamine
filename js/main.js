/**
 * main.js
 * IUPAC -> SMILES search workflow connected to Express (/api/resolve & /api/history),
 * 3D conformer generator, and Three.js renderer.
 */

import {
    SAMPLE_MOLECULES,
    computeMoleculeInfo,
    getElementData,
    formatCharge,
    hexToCss,
} from './chemistry.js';
import { parseSMILES } from './smilesParser.js';
import { generate3DCoordinates } from './layout3d.js';
import { MoleculeRenderer3D } from './renderer3d.js';
import { initLanguage, getLanguage, setLanguage, t, translatePotencyTier } from './i18n.js';
import {
    DEFAULT_STUDIO_TITLE,
    formatStudioPageTitle,
    compressStateToToken,
    serializeStateToSmartSearch,
    resolveAppStateFromSearch,
} from './urlState.js';
import { initTheme, toggleTheme, updateThemeToggleButton, watchSystemTheme } from './theme.js';
import {
    initWorkspaceController,
    isGuestMode,
    openWorkspaceModal,
    updateWorkspaceUI,
} from './workspace.js';

// DOM Elements
const canvas = document.getElementById('mainCanvas');
const labelsOverlay = document.getElementById('labelsOverlay');
const searchForm = document.getElementById('searchForm');
const iupacInput = document.getElementById('iupacInput');
const searchSubmitBtn = document.getElementById('searchSubmitBtn');
const errorBanner = document.getElementById('errorBanner');
const errorText = document.getElementById('errorText');
const closeErrorBannerBtn = document.getElementById('closeErrorBannerBtn');
const topBarEl = document.querySelector('.top-bar');
const historyStrip = document.getElementById('historyStrip');
const historyContainer = document.getElementById('historyContainer');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const historyScrollGroup = document.getElementById('historyScrollGroup');
const historyScrollLeftBtn = document.getElementById('historyScrollLeftBtn');
const historyScrollRightBtn = document.getElementById('historyScrollRightBtn');

const molTitle = document.getElementById('molTitle');
const molCategory = document.getElementById('molCategory');
const molFormula = document.getElementById('molFormula');
const molSmilesDisplay = document.getElementById('molSmilesDisplay');
const statLabel1 = document.getElementById('statLabel1');
const statUnit1 = document.getElementById('statUnit1');
const statLabel2 = document.getElementById('statLabel2');
const statLabel3 = document.getElementById('statLabel3');
const statLabel4 = document.getElementById('statLabel4');
const statWeight = document.getElementById('statWeight');
const statAtoms = document.getElementById('statAtoms');
const statBonds = document.getElementById('statBonds');
const statRings = document.getElementById('statRings');
const legendTitle = document.getElementById('legendTitle');
const legendList = document.getElementById('legendList');
const admetSection = document.getElementById('admetSection');
const admetBbbBadge = document.getElementById('admetBbbBadge');
const admetLogP = document.getElementById('admetLogP');
const admetTpsa = document.getElementById('admetTpsa');
const admetHb = document.getElementById('admetHb');
const admetRot = document.getElementById('admetRot');
const admetRo5Badge = document.getElementById('admetRo5Badge');
const admetMpoBadge = document.getElementById('admetMpoBadge');
const admetBbbNote = document.getElementById('admetBbbNote');
const smilesCard = document.getElementById('smilesCard');
const smilesCardLabel = document.getElementById('smilesCardLabel');
const smilesCardValue = document.getElementById('smilesCardValue');
const saveActiveMolBtn = document.getElementById('saveActiveMolBtn');
const copyActiveSmilesBtn = document.getElementById('copyActiveSmilesBtn');
const editActiveSmilesBtn = document.getElementById('editActiveSmilesBtn');

const toggleHydrogenBtn = document.getElementById('toggleHydrogenBtn');
const proteinColorGroup = document.getElementById('proteinColorGroup');
const colorButtons = document.querySelectorAll('.color-btn');
const toggleLabelsBtn = document.getElementById('toggleLabelsBtn');
const toggleRotateBtn = document.getElementById('toggleRotateBtn');
const resetCameraBtn = document.getElementById('resetCameraBtn');
const focusLigandBtn = document.getElementById('focusLigandBtn');
const modeButtons = document.querySelectorAll('.mode-btn');
const ligandModeDivider = document.getElementById('ligandModeDivider');
const ligandModeGroup = document.getElementById('ligandModeGroup');
const ligandModeButtons = document.querySelectorAll('.ligand-mode-btn');

const atomTooltip = document.getElementById('atomTooltip');
const tooltipSymbol = document.getElementById('tooltipSymbol');
const tooltipName = document.getElementById('tooltipName');
const tooltipSub = document.getElementById('tooltipSub');
const tooltipMeta = document.getElementById('tooltipMeta');

// Right-Corner Docking / Vina Progress Toast elements
const dockToast = document.getElementById('dockToast');
const dockToastDot = document.getElementById('dockToastDot');
const dockToastTitle = document.getElementById('dockToastTitle');
const dockToastPercent = document.getElementById('dockToastPercent');
const dockToastFill = document.getElementById('dockToastFill');
const dockToastStage = document.getElementById('dockToastStage');
const dockToastMeta = document.getElementById('dockToastMeta');
const dockToastCloseBtn = document.getElementById('dockToastCloseBtn');

// Receptor Affinity / Protein Sequence Panel elements
const receptorPanel = document.getElementById('receptorPanel');
const receptorHeader = document.getElementById('receptorHeader');
const rightPanelTitle = document.getElementById('rightPanelTitle');
const rightPanelFooter = document.getElementById('rightPanelFooter');
const receptorMatchBadge = document.getElementById('receptorMatchBadge');
const refreshReceptorsBtn = document.getElementById('refreshReceptorsBtn');
const toggleReceptorPanelBtn = document.getElementById('toggleReceptorPanelBtn');
const receptorSourceText = document.getElementById('receptorSourceText');
const receptorChemblLink = document.getElementById('receptorChemblLink');
const proteinTabBar = document.getElementById('proteinTabBar');
const proteinTabButtons = document.querySelectorAll('.protein-tab-btn');
const proteinRecordBar = document.getElementById('proteinRecordBar');
const proteinRecordSelect = document.getElementById('proteinRecordSelect');
const receptorStatus = document.getElementById('receptorStatus');
const receptorList = document.getElementById('receptorList');

// Import, Library & Export UI elements
const openLibraryBtn = document.getElementById('openLibraryBtn');
const openFastaBtn = document.getElementById('openFastaBtn');
const exportMenuBtn = document.getElementById('exportMenuBtn');
const exportMenu = document.getElementById('exportMenu');
const shareLinkBtn = document.getElementById('shareLinkBtn');
const shareLinkLabel = document.getElementById('shareLinkLabel');
const langButtons = document.querySelectorAll('.lang-btn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const fastaModalBackdrop = document.getElementById('fastaModalBackdrop');
const libraryModalBackdrop = document.getElementById('libraryModalBackdrop');
const closeLibraryModalBtn = document.getElementById('closeLibraryModalBtn');
const refreshLibraryBtn = document.getElementById('refreshLibraryBtn');
const libraryFolderButtons = document.querySelectorAll('.library-folder-btn');
const libraryMolCount = document.getElementById('libraryMolCount');
const libraryProtCount = document.getElementById('libraryProtCount');
const libraryProfileCount = document.getElementById('libraryProfileCount');
const libraryLocalSearchWrap = document.getElementById('libraryLocalSearchWrap');
const librarySearchInput = document.getElementById('librarySearchInput');
const libraryOnlineBar = document.getElementById('libraryOnlineBar');
const libraryOnlineForm = document.getElementById('libraryOnlineForm');
const libraryProviderSelect = document.getElementById('libraryProviderSelect');
const libraryOnlineInput = document.getElementById('libraryOnlineInput');
const libraryOnlineSearchBtn = document.getElementById('libraryOnlineSearchBtn');
const libraryQuickChips = document.querySelectorAll('.library-quick-chip');
const libraryStatus = document.getElementById('libraryStatus');
const libraryItemsGrid = document.getElementById('libraryItemsGrid');

// Virtual Screening Ranking Panel elements
const screeningPanel = document.getElementById('screeningPanel');
const screeningCountBadge = document.getElementById('screeningCountBadge');
const screeningList = document.getElementById('screeningList');
const saveDockProfileBtn = document.getElementById('saveDockProfileBtn');
const exportScreeningCsvBtn = document.getElementById('exportScreeningCsvBtn');
const toggleScreeningPanelBtn = document.getElementById('toggleScreeningPanelBtn');
const clearScreeningBtn = document.getElementById('clearScreeningBtn');

// Save Docking Profile Modal elements
const saveProfileModalBackdrop = document.getElementById('saveProfileModalBackdrop');
const closeSaveProfileModalBtn = document.getElementById('closeSaveProfileModalBtn');
const cancelSaveProfileBtn = document.getElementById('cancelSaveProfileBtn');
const saveProfileForm = document.getElementById('saveProfileForm');
const saveProfileNameInput = document.getElementById('saveProfileNameInput');
const saveProfilePreview = document.getElementById('saveProfilePreview');
const saveProfileError = document.getElementById('saveProfileError');
const confirmSaveProfileBtn = document.getElementById('confirmSaveProfileBtn');
const closeFastaModalBtn = document.getElementById('closeFastaModalBtn');
const cancelFastaBtn = document.getElementById('cancelFastaBtn');
const submitFastaBtn = document.getElementById('submitFastaBtn');
const fastaDropzone = document.getElementById('fastaDropzone');
const fastaFileInput = document.getElementById('fastaFileInput');
const fastaFileName = document.getElementById('fastaFileName');
const fastaTextarea = document.getElementById('fastaTextarea');
const fastaSamplesList = document.getElementById('fastaSamplesList');
const fastaModalError = document.getElementById('fastaModalError');
const fastaModalErrorText = document.getElementById('fastaModalErrorText');

// Default showcase molecule when history is empty
const DEFAULT_STARTER = {
    smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C',
    iupacName: '1,3,7-trimethylpurine-2,6-dione',
    name: 'Caffeine',
    source: 'Starter Sample',
};

// State
let currentViewKind = 'molecule'; // 'molecule' | 'protein'
let showHydrogens = true;
let showLabels = false;
let autoRotate = false;
let currentDisplayMode = 'ball-and-stick';
let currentLigandMode = 'ball-and-stick';
let currentProteinColor = 'spectrum';
let isRestoringFromUrl = false;
let urlSyncSeq = 0;
let shareFeedbackTimer = null;
let activeSmiles = null;
let activeMolecule3D = null;
let activeMoleculeMeta = null;
let activeFastaText = null;
let activeFastaIndex = 0;
let activeProteinData = null;
let selectedImportFilename = '';
let activeProteinTab = 'docking'; // 'docking' | 'summary' | 'sequence'
let activeDockResult = null;
let activeDockPoseIdx = 0;
let isDocking = false;
let pendingDockTitleLabel = null;
let isShowingDefaultLanding = false;
let activeDockNotice = null; // { text, isError }
let dockToastHideTimer = null;
let batchInputExpanded = false;
let batchInputDraft = '';
let gridBoxExpanded = false;
let gridBoxVisible3D = false;
let customGridBox = null; // { center: { x, y, z }, size, residues, source }
let gridBoxResiduesDraft = '';
let gridBoxStatus = null; // { text, type: 'ok'|'warn'|'error' }
let gridBoxMatchedResidues = [];
let screeningResults = []; // Ranked array of dock results compared on current protein
let geminiModels = [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
];
let selectedGeminiModel = 'gemini-3.5-flash-lite';
let geminiKeyConfigured = false;
let geminiKeySource = 'none'; // 'user' | 'server' | 'none'
let geminiWhitelisted = false;
let geminiCanUseServerKey = false;
const GEMINI_USER_KEY_STORAGE = 'pentamine_gemini_api_key';
let isSummarizingAI = false;
let activeAiError = null;
let aiPromptPreviewVisible = false;
let aiPromptPreviewText = '';
const aiSummaryCache = new Map();
let lastReceptorPayload = null;
let receptorLoadedSmiles = null;
let historyItems = [];
let historyApiAvailable = true;
let isResolving = false;
let receptorAbortController = null;
let libraryActiveFolder = 'molecules'; // 'molecules' | 'proteins' | 'online' | 'profiles'
let libraryMolecules = [];
let libraryProteins = [];
let libraryProfiles = [];
let activeLoadedProfileId = null;
let isSavingProfile = false;
let activeDockSelect2Closer = null;
let libraryLoading = false;
let librarySearchQuery = '';
let libraryOnlineProvider = 'uniprot'; // 'uniprot' | 'rcsb'
let libraryOnlineQuery = '';
let libraryOnlineResults = [];
let libraryOnlineSearching = false;
let libraryOnlineHasSearched = false;
const libraryImportingKeys = new Set();

function syncFocusLigandButton(centered) {
    if (!focusLigandBtn) return;
    focusLigandBtn.classList.toggle('active', Boolean(centered));
    focusLigandBtn.setAttribute('aria-pressed', centered ? 'true' : 'false');
}

// Initialize 3D Renderer (supports both small molecules & proteins)
const renderer = new MoleculeRenderer3D(
    canvas,
    labelsOverlay,
    handleAtomHover,
    handleResidueHover,
    syncFocusLigandButton
);

function syncSidePanelsTopOffset() {
    if (!topBarEl) return;
    requestAnimationFrame(() => {
        const rect = topBarEl.getBoundingClientRect();
        const gap = 10; // Uniform 10px gap below .top-bar / .history-strip
        if (rect.bottom > 0) {
            document.documentElement.style.setProperty('--panels-top', `${Math.ceil(rect.bottom) + gap}px`);
        }
    });
}

if (topBarEl && typeof ResizeObserver === 'function') {
    const topBarObserver = new ResizeObserver(() => syncSidePanelsTopOffset());
    topBarObserver.observe(topBarEl);
}

function showError(message) {
    errorText.textContent = message;
    errorBanner.classList.add('visible');
    syncSidePanelsTopOffset();
}

function clearError() {
    errorBanner.classList.remove('visible');
    errorText.textContent = '';
    syncSidePanelsTopOffset();
}

function setLoadingState(loading) {
    isResolving = loading;
    searchSubmitBtn.disabled = loading;
    searchSubmitBtn.innerHTML = loading ? `<span>${t('resolvingBtn')}</span>` : `<span>${t('generateBtn')}</span>`;
}

function applyStaticTranslations() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (key) el.textContent = t(key);
    });
    const importTagEl = openFastaBtn?.querySelector('.fasta-tag');
    if (importTagEl) importTagEl.textContent = t('importTag');
    iupacInput.placeholder = t('searchPlaceholder');
    fastaTextarea.placeholder = t('importTextareaPlaceholder');
    if (librarySearchInput) librarySearchInput.placeholder = t('librarySearchPlaceholder');
    if (libraryOnlineInput) libraryOnlineInput.placeholder = t('libraryOnlinePlaceholder');
    if (saveProfileNameInput) saveProfileNameInput.placeholder = t('saveProfileNamePlaceholder');
    if (saveDockProfileBtn) {
        saveDockProfileBtn.disabled = isGuestMode();
        saveDockProfileBtn.title = isGuestMode() ? t('saveProfileGuestDisabled') : t('saveProfileTitle');
    }
    if (refreshLibraryBtn) refreshLibraryBtn.title = t('libraryRefreshTitle');
    if (focusLigandBtn) focusLigandBtn.title = t('centerLigandTitle');
    if (editActiveSmilesBtn) editActiveSmilesBtn.title = t('editSmilesTitle');
    if (shareLinkBtn) shareLinkBtn.title = t('shareTitle');
    updateSmilesCard();
    if (!isResolving) {
        searchSubmitBtn.innerHTML = `<span>${t('generateBtn')}</span>`;
    }
    langButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.lang === getLanguage());
    });
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    updateWorkspaceUI();
}

function refreshAllVisibleTranslations() {
    applyStaticTranslations();
    renderHistoryPills();
    renderScreeningLeaderboard();
    if (libraryModalBackdrop?.classList.contains('open')) {
        renderLibraryModal();
    }

    if (currentViewKind === 'protein' && activeProteinData) {
        updateProteinInfoPanel(activeProteinData);
        aiPromptPreviewText = '';
        renderProteinRightPanel(activeProteinData);
    } else if (activeMolecule3D && activeMoleculeMeta) {
        const info = computeMoleculeInfo(activeMolecule3D);
        updateInfoPanel(activeMolecule3D, info, {
            iupacName: activeMoleculeMeta.iupacName,
            name: activeMoleculeMeta.name,
            source: activeMoleculeMeta.source || null,
        });
        if (lastReceptorPayload) {
            renderReceptorRows(lastReceptorPayload.receptors || []);
        }
    }
}

function handleAtomHover(atom, clientX, clientY) {
    if (!atom) {
        atomTooltip.classList.remove('visible');
        return;
    }

    const el = getElementData(atom.element);
    const chargeStr = formatCharge(atom.charge);
    tooltipSymbol.textContent = `${atom.element}${chargeStr}`;
    tooltipSymbol.style.backgroundColor = hexToCss(el.color);
    tooltipSymbol.style.color = atom.element === 'H' ? '#0f172a' : '#ffffff';

    tooltipName.textContent = getLanguage() === 'th' && el.nameTh ? `${el.name} · ${el.nameTh}` : `${el.name} (${el.symbol})`;
    tooltipSub.textContent = t('atomSub', { num: el.number, idx: atom.id + 1 });

    const hybMap = { sp: t('hybSp'), sp2: t('hybSp2'), sp3: t('hybSp3'), s: t('hybS') };
    const hybLabel = hybMap[atom.hybridization] || atom.hybridization;
    const p = atom.position;

    tooltipMeta.innerHTML = `
        <div>${t('hybridization')}: ${hybLabel}</div>
        <div>${t('atomicMass')}: ${el.mass.toFixed(3)} u${atom.charge ? ` · ${t('charge')}: ${atom.charge > 0 ? '+' : ''}${atom.charge}` : ''}</div>
        <div>${t('coords')}: (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) Å</div>
    `;

    const offset = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = clientX + offset;
    let top = clientY + offset;
    if (left + 210 > vw) left = clientX - 210;
    if (top + 115 > vh) top = clientY - 115;

    atomTooltip.style.left = `${left}px`;
    atomTooltip.style.top = `${top}px`;
    atomTooltip.classList.add('visible');
}

const AA_GROUP_INFO = {
    A: 'hydrophobic', I: 'hydrophobic', L: 'hydrophobic', M: 'hydrophobic', F: 'hydrophobic', W: 'hydrophobic', V: 'hydrophobic',
    N: 'polar', C: 'polar', Q: 'polar', S: 'polar', T: 'polar', Y: 'polar',
    R: 'positive', H: 'positive', K: 'positive',
    D: 'negative', E: 'negative',
    G: 'special', P: 'special',
};

const AA_GROUP_COLOR = {
    hydrophobic: '#3b82f6',
    polar: '#10b981',
    positive: '#ec4899',
    negative: '#f97316',
    special: '#eab308',
};

function handleResidueHover(res, clientX, clientY) {
    if (!res) {
        atomTooltip.classList.remove('visible');
        return;
    }

    const group = AA_GROUP_INFO[res.aa] || 'special';
    const ssMap = { H: 'α-Helix', E: 'β-Sheet', C: 'Coil / Loop' };

    tooltipSymbol.textContent = res.aa;
    tooltipSymbol.style.backgroundColor = AA_GROUP_COLOR[group] || '#64748b';
    tooltipSymbol.style.color = '#ffffff';

    tooltipName.textContent = `${res.resName} ${res.resSeq}`;
    tooltipSub.textContent = `Chain ${res.chainId} · ${ssMap[res.ss] || 'Coil'}`;

    const plddtLine = res.plddt !== null && res.plddt !== undefined
        ? `<div>pLDDT Confidence: ${res.plddt.toFixed(1)} / 100</div>`
        : '';

    tooltipMeta.innerHTML = `
        ${plddtLine}
        <div>${t('residueGroup')}: ${group}</div>
        <div>${t('caCoords')}: (${res.x.toFixed(1)}, ${res.y.toFixed(1)}, ${res.z.toFixed(1)}) Å</div>
    `;

    const offset = 16;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = clientX + offset;
    let top = clientY + offset;
    if (left + 220 > vw) left = clientX - 220;
    if (top + 115 > vh) top = clientY - 115;

    atomTooltip.style.left = `${left}px`;
    atomTooltip.style.top = `${top}px`;
    atomTooltip.classList.add('visible');
}

function getActiveEditableSmilesContext() {
    if (currentViewKind === 'protein') {
        const ligSmiles = (activeDockResult?.ligandSmiles || '').trim();
        if (!ligSmiles) return null;
        return {
            kind: 'ligand',
            smiles: ligSmiles,
            name: (activeDockResult?.ligandName || '').trim() || ligSmiles,
        };
    }
    const molSmiles = (activeSmiles || '').trim();
    if (!molSmiles) return null;
    return {
        kind: 'molecule',
        smiles: molSmiles,
        name: (activeMoleculeMeta?.iupacName || activeMoleculeMeta?.name || '').trim() || molSmiles,
    };
}

function isSmilesSavedInLibrary(smiles) {
    if (!smiles || isGuestMode()) return false;
    return historyItems.some((it) => it.smiles === smiles);
}

function updateSmilesCard() {
    if (!smilesCard) return;
    const ctx = getActiveEditableSmilesContext();
    if (!ctx) {
        smilesCard.style.display = 'none';
        return;
    }
    smilesCard.style.display = 'flex';
    if (smilesCardLabel) {
        smilesCardLabel.textContent = ctx.kind === 'ligand' ? t('smilesCardLigand') : t('smilesCardMol');
    }
    if (smilesCardValue) {
        smilesCardValue.textContent = ctx.smiles;
        smilesCardValue.title = ctx.smiles;
    }
    if (saveActiveMolBtn) {
        const guest = isGuestMode();
        const saved = !guest && isSmilesSavedInLibrary(ctx.smiles);
        saveActiveMolBtn.disabled = guest;
        saveActiveMolBtn.classList.toggle('is-saved', saved);
        saveActiveMolBtn.title = guest
            ? t('saveToLibGuestDisabled')
            : (saved ? t('savedInLibraryTitle') : t('saveToLibraryTitle'));
    }
}

async function saveMoleculeContextToLibrary({ smiles, iupacName = null, name = null } = {}) {
    if (!smiles || isGuestMode()) return false;
    let info = { formulaPretty: null, molecularWeight: 0 };
    try {
        const parsed = parseSMILES(smiles);
        info = computeMoleculeInfo(parsed);
    } catch {
        // Non-fatal fallback
    }
    const saved = await saveSearchToHistory({
        smiles,
        iupacName: iupacName || name || smiles,
        name: name || iupacName || smiles,
        info,
    });
    if (saved) {
        libraryMolecules = [...historyItems];
        updateSmilesCard();
        if (currentViewKind === 'protein' && activeProteinData && activeProteinTab === 'docking') {
            renderProteinDockingTab(activeProteinData);
        }
        return true;
    }
    return false;
}

async function openActiveSmilesInDraw() {
    const ctx = getActiveEditableSmilesContext();
    if (!ctx) return;

    const backState = getCurrentAppStateObject();
    // Ensure pre-edit docked ligand is preserved inside `screening` so returning keeps it in Screening Ranking
    if (ctx.kind === 'ligand') {
        const list = Array.isArray(backState.screening) ? [...backState.screening] : [];
        if (!list.some((item) => item.smiles === ctx.smiles)) {
            list.push({ smiles: ctx.smiles, name: ctx.name });
        }
        backState.screening = list;
    }

    const drawParams = new URLSearchParams();
    drawParams.set('smiles', ctx.smiles);
    if (ctx.name && ctx.name !== ctx.smiles) {
        drawParams.set('name', ctx.name);
    }
    const backtoToken = await compressStateToToken(backState);
    if (backtoToken) {
        drawParams.set('backto', backtoToken);
    }
    window.location.href = `/draw?${drawParams.toString()}`;
}

async function handleShareShortLink() {
    const state = getCurrentAppStateObject();
    const hasShareable = (state.view === 'protein' && state.protein) || Boolean(state.smiles);
    if (!hasShareable) return;

    if (shareFeedbackTimer) {
        clearTimeout(shareFeedbackTimer);
        shareFeedbackTimer = null;
    }
    if (shareLinkBtn) shareLinkBtn.disabled = true;
    if (shareLinkLabel) shareLinkLabel.textContent = t('shareCreating');

    let shareUrl = '';
    let shortTag = '';

    try {
        const res = await fetch('/api/share', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ state }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.shortId) {
            shortTag = `?s=${data.shortId}`;
            shareUrl = `${window.location.origin}/?s=${data.shortId}`;
        }
    } catch {
        // Fallback cleanly to compressed stateless URL below
    }

    if (!shareUrl) {
        const smartSearch = await serializeStateToSmartSearch(state);
        shareUrl = `${window.location.origin}/${smartSearch}`;
        shortTag = smartSearch.startsWith('?z=') ? '?z=...' : '';
    }

    try {
        await navigator.clipboard.writeText(shareUrl);
    } catch {
        // Fallback prompt if clipboard API is blocked on non-HTTPS origin
        window.prompt('Copy short share link:', shareUrl);
    }

    if (shareLinkBtn) {
        shareLinkBtn.disabled = false;
        shareLinkBtn.classList.add('copied');
        shareLinkBtn.title = shareUrl;
    }
    if (shareLinkLabel) {
        shareLinkLabel.textContent = shortTag ? `✓ ${t('shareCopied')} (${shortTag})` : `✓ ${t('shareCopied')}`;
    }

    shareFeedbackTimer = setTimeout(() => {
        if (shareLinkBtn) {
            shareLinkBtn.classList.remove('copied');
            shareLinkBtn.title = t('shareTitle');
        }
        if (shareLinkLabel) shareLinkLabel.textContent = t('shareBtn');
        shareFeedbackTimer = null;
    }, 2800);
}

function updateLigandControlVisibility() {
    const show = currentViewKind === 'protein' && Boolean(activeDockResult && activeDockResult.poses?.length > 0);
    if (ligandModeDivider) ligandModeDivider.style.display = show ? 'inline-block' : 'none';
    if (ligandModeGroup) ligandModeGroup.style.display = show ? 'inline-flex' : 'none';
    if (focusLigandBtn) {
        focusLigandBtn.style.display = show ? 'inline-flex' : 'none';
        syncFocusLigandButton(show ? renderer.isLigandCentered : false);
    }
    updateSmilesCard();
}

function setDockModeUI(kind) {
    currentViewKind = kind;
    const isProtein = kind === 'protein';
    toggleHydrogenBtn.style.display = isProtein ? 'none' : 'inline-flex';
    proteinColorGroup.style.display = isProtein ? 'inline-flex' : 'none';
    proteinTabBar.style.display = isProtein ? 'grid' : 'none';
    proteinRecordBar.style.display = 'none';
    if (admetSection) admetSection.style.display = isProtein ? 'none' : 'flex';
    updateLigandControlVisibility();

    const modeLabels = isProtein
        ? { 'ball-and-stick': t('modeRibbon'), 'space-filling': t('modeSurface'), stick: t('modeCaTrace') }
        : { 'ball-and-stick': t('modeBallStick'), 'space-filling': t('modeSpaceFill'), stick: t('modeStick') };

    modeButtons.forEach((btn) => {
        const key = btn.dataset.mode;
        if (modeLabels[key]) btn.textContent = modeLabels[key];
    });
}

function updateInfoPanel(molecule, info, { iupacName = null, name = null, source = null } = {}) {
    setDockModeUI('molecule');
    statLabel1.textContent = t('molecularWeight');
    statUnit1.textContent = 'g/mol';
    statLabel2.textContent = t('atoms');
    statLabel3.textContent = t('bonds');
    statLabel4.textContent = t('ringsCharge');
    legendTitle.textContent = t('elementsCpk');

    rightPanelTitle.textContent = t('receptorAffinity');
    rightPanelFooter.innerHTML = `<span>${t('receptorFooterLeft')}</span><span>${t('receptorFooterRight')}</span>`;
    const knownMeta = SAMPLE_MOLECULES.find((s) => s.smiles === molecule.smiles) || null;
    const displayTitle = iupacName || name || (knownMeta ? knownMeta.name : t('molecule3D'));

    molTitle.textContent = displayTitle;
    const badgeText = source || (knownMeta ? knownMeta.category : null);
    if (badgeText) {
        molCategory.textContent = badgeText;
        molCategory.style.display = 'inline-block';
    } else {
        molCategory.style.display = 'none';
    }

    molFormula.textContent = info.formulaPretty;
    molSmilesDisplay.textContent = `SMILES: ${molecule.smiles}`;

    statWeight.textContent = info.molecularWeight.toFixed(2);
    statAtoms.textContent = `${info.totalAtoms} (${info.heavyAtomCount}+${info.hydrogenCount}H)`;
    statBonds.textContent = `${info.totalBonds}`;
    const chargeText = info.netCharge === 0 ? '0' : `${info.netCharge > 0 ? '+' : ''}${info.netCharge}`;
    statRings.textContent = `${info.ringCount} / ${chargeText}`;

    legendList.innerHTML = '';
    for (const item of info.elementsLegend) {
        const chip = document.createElement('div');
        chip.className = 'legend-chip';
        chip.title = `${item.name} (${item.symbol})`;
        chip.innerHTML = `
            <span class="legend-dot" style="background:${item.color}"></span>
            <span class="legend-symbol">${item.symbol}</span>
            <span class="legend-count">×${item.count}</span>
        `;
        legendList.appendChild(chip);
    }

    renderAdmetSection(info.admet);
    updateSmilesCard();
}

function renderAdmetSection(admet) {
    if (!admetSection || !admet) return;
    admetSection.style.display = 'flex';

    const bbbTextMap = {
        high: t('admetBbbHigh'),
        moderate: t('admetBbbModerate'),
        low: t('admetBbbLow'),
    };
    if (admetBbbBadge) {
        admetBbbBadge.textContent = bbbTextMap[admet.bbbTier] || t('admetBbbModerate');
        admetBbbBadge.className = `admet-bbb-badge bbb-${admet.bbbTier || 'moderate'}`;
    }

    if (admetLogP) {
        admetLogP.textContent = admet.clogp.toFixed(2);
        admetLogP.className = `admet-val${admet.clogp > 5 ? ' fail' : (admet.clogp < 0 ? ' warn' : '')}`;
    }
    if (admetTpsa) {
        admetTpsa.textContent = `${admet.tpsa.toFixed(1)} Å²`;
        admetTpsa.className = `admet-val${admet.tpsa > 90 ? ' fail' : (admet.tpsa > 65 ? ' warn' : '')}`;
    }
    if (admetHb) {
        admetHb.textContent = `${admet.hbd} / ${admet.hba}`;
        admetHb.className = `admet-val${(admet.hbd > 5 || admet.hba > 10) ? ' fail' : (admet.hbd >= 3 ? ' warn' : '')}`;
    }
    if (admetRot) {
        admetRot.textContent = String(admet.rotatableBonds);
        admetRot.className = `admet-val${admet.rotatableBonds > 10 ? ' fail' : (admet.rotatableBonds > 7 ? ' warn' : '')}`;
    }

    if (admetRo5Badge) {
        admetRo5Badge.textContent = admet.lipinskiPass
            ? t('admetRo5Pass', { v: admet.lipinskiViolations })
            : t('admetRo5Fail', { v: admet.lipinskiViolations });
        admetRo5Badge.className = `admet-pill ${admet.lipinskiViolations === 0 ? 'pass' : (admet.lipinskiViolations === 1 ? 'warn' : 'fail')}`;
    }

    if (admetMpoBadge) {
        admetMpoBadge.textContent = t('admetMpoLabel', { score: admet.cnsMpo.toFixed(1) });
        admetMpoBadge.className = `admet-pill ${admet.cnsMpo >= 4.0 ? 'pass' : (admet.cnsMpo >= 3.0 ? 'warn' : 'fail')}`;
    }

    if (admetBbbNote) {
        if (admet.bbbTier === 'high') {
            admetBbbNote.textContent = t('admetNoteHigh');
        } else {
            const reasonKeyMap = {
                tpsaHigh: 'admetReasonTpsaHigh',
                tpsaMid: 'admetReasonTpsaMid',
                hbdHigh: 'admetReasonHbdHigh',
                hbdMid: 'admetReasonHbdMid',
                mwHigh: 'admetReasonMwHigh',
                mwMid: 'admetReasonMwMid',
                logpLow: 'admetReasonLogpLow',
                logpHigh: 'admetReasonLogpHigh',
                acidic: 'admetReasonAcidic',
                charged: 'admetReasonCharged',
            };
            const reasonsStr = (admet.bbbReasons || [])
                .map((r) => (reasonKeyMap[r] ? t(reasonKeyMap[r]) : r))
                .slice(0, 3)
                .join(', ');
            admetBbbNote.textContent = admet.bbbTier === 'low'
                ? t('admetNoteLow', { reasons: reasonsStr || 'polar' })
                : t('admetNoteModerate', { reasons: reasonsStr || 'borderline' });
        }
    }
}

// --- Express / SQLite API Helpers ---

async function resolveIUPAC(query) {
    const res = await fetch('/api/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || `Unable to resolve IUPAC name "${query}"`);
    }
    return data; // { query, iupacName, smiles, source }
}

async function fetchHistory() {
    if (isGuestMode()) {
        historyApiAvailable = true;
        historyItems = [];
        renderHistoryPills();
        updateSmilesCard();
        return;
    }
    try {
        const res = await fetch('/api/history?limit=200', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        historyApiAvailable = true;
        historyItems = Array.isArray(data.items) ? data.items : [];
    } catch (err) {
        historyApiAvailable = false;
        historyItems = [];
        console.warn('History API unavailable:', err);
    }
    renderHistoryPills();
    updateSmilesCard();
}

async function saveSearchToHistory({ smiles, iupacName, name, info }) {
    if (isGuestMode()) return null;
    try {
        const payload = {
            smiles,
            iupacName: iupacName || null,
            name: name || null,
            formula: info?.formulaPretty || null,
            molecularWeight: Number.isFinite(Number(info?.molecularWeight))
                ? Number(Number(info.molecularWeight).toFixed(2))
                : null,
        };
        const res = await fetch('/api/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        historyApiAvailable = true;
        if (data.item) {
            historyItems = [
                data.item,
                ...historyItems.filter((it) => it.id !== data.item.id && it.smiles !== data.item.smiles),
            ];
            renderHistoryPills();
            updateSmilesCard();
            return data.item;
        }
        return null;
    } catch (err) {
        historyApiAvailable = false;
        console.warn('Failed to save molecule to Library:', err);
        renderHistoryPills();
        return null;
    }
}

async function deleteHistoryById(id) {
    if (isGuestMode()) return;
    try {
        const res = await fetch(`/api/history/${encodeURIComponent(id)}`, {
            method: 'DELETE',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        historyItems = historyItems.filter((it) => it.id !== id);
        renderHistoryPills();
    } catch {
        showError('Unable to delete history entry');
    }
}

async function clearAllHistory() {
    if (isGuestMode()) return;
    try {
        const res = await fetch('/api/history', { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        historyItems = [];
        renderHistoryPills();
    } catch {
        showError('Unable to clear search history');
    }
}

// --- Receptor Affinity Panel Helpers ---

function formatAffinityValue(nm, relation = '=', type = 'Ki') {
    if (nm === null || nm === undefined || !Number.isFinite(nm)) return t('noData');
    const relPrefix = relation === '>' || relation === '>=' ? '> ' : '';
    if (nm >= 1000) {
        const uM = nm / 1000;
        return `${type} ${relPrefix}${uM >= 100 ? Math.round(uM) : uM.toFixed(1)} µM`;
    }
    return `${type} ${relPrefix}${nm < 10 ? nm.toFixed(2) : nm.toFixed(1)} nM`;
}

function formatSubtypeValue(st) {
    const rel = st.relation === '>' ? '>' : '';
    if (st.medianNm >= 1000) {
        const uM = st.medianNm / 1000;
        return `${st.name}: ${rel}${uM >= 100 ? Math.round(uM) : uM.toFixed(1)}µM`;
    }
    return `${st.name}: ${rel}${st.medianNm < 10 ? st.medianNm.toFixed(1) : Math.round(st.medianNm)}nM`;
}

function setReceptorStatus(message, { isError = false, showRetry = false } = {}) {
    if (!message) {
        receptorStatus.style.display = 'none';
        receptorStatus.innerHTML = '';
        receptorStatus.classList.remove('error');
        return;
    }
    receptorStatus.style.display = 'block';
    receptorStatus.classList.toggle('error', isError);
    receptorStatus.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'receptor-status-row';
    const text = document.createElement('span');
    text.textContent = message;
    wrap.appendChild(text);

    if (showRetry) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'receptor-retry-btn';
        retryBtn.textContent = t('retry');
        retryBtn.addEventListener('click', () => {
            if (activeSmiles) loadReceptorAffinity(activeSmiles, { forceRefresh: true });
        });
        wrap.appendChild(retryBtn);
    }

    receptorStatus.appendChild(wrap);
}

function renderReceptorRows(receptors = []) {
    receptorList.innerHTML = '';

    for (const r of receptors) {
        const row = document.createElement('div');
        row.className = `receptor-row${r.hasData ? '' : ' no-data'}`;

        const top = document.createElement('div');
        top.className = 'receptor-row-top';

        const nameWrap = document.createElement('div');
        nameWrap.className = 'receptor-name-wrap';
        const nameEl = document.createElement('span');
        nameEl.className = 'receptor-name';
        nameEl.textContent = r.label;
        const famEl = document.createElement('span');
        famEl.className = 'receptor-family';
        famEl.textContent = r.family;
        nameWrap.appendChild(nameEl);
        nameWrap.appendChild(famEl);

        const badge = document.createElement('span');
        badge.className = `receptor-value-badge tier-${r.potency?.tier || 'none'}`;
        badge.textContent = r.hasData
            ? formatAffinityValue(r.medianNm, r.relation, r.primaryType)
            : t('noData');

        top.appendChild(nameWrap);
        top.appendChild(badge);
        row.appendChild(top);

        // Progress bar
        const track = document.createElement('div');
        track.className = 'receptor-bar-track';
        const fill = document.createElement('div');
        fill.className = `receptor-bar-fill tier-${r.potency?.tier || 'none'}`;
        fill.style.width = `${r.potency?.barPercent || 0}%`;
        track.appendChild(fill);
        row.appendChild(track);

        if (r.hasData) {
            const meta = document.createElement('div');
            meta.className = 'receptor-row-meta';
            const leftMeta = document.createElement('span');
            const potencyTxt = translatePotencyTier(r.potency);
            leftMeta.textContent = r.pChEMBL != null
                ? `pChEMBL ${r.pChEMBL.toFixed(2)} · ${potencyTxt}`
                : potencyTxt;
            const rightMeta = document.createElement('span');
            rightMeta.textContent = `n=${r.measurementCount}`;
            meta.appendChild(leftMeta);
            meta.appendChild(rightMeta);
            row.appendChild(meta);

            // Show subtype breakdown when multiple subtypes exist or subtype label adds detail
            const showSubtypes = r.subtypes && (
                r.subtypes.length > 1 ||
                (r.subtypes.length === 1 && r.subtypes[0].name !== r.shortLabel)
            );
            if (showSubtypes) {
                const subWrap = document.createElement('div');
                subWrap.className = 'receptor-subtypes';
                for (const st of r.subtypes) {
                    const chip = document.createElement('span');
                    chip.className = 'subtype-chip';
                    chip.title = `${st.name} (${st.type}, n=${st.count})`;
                    chip.textContent = formatSubtypeValue(st);
                    subWrap.appendChild(chip);
                }
                row.appendChild(subWrap);
            }
        }

        receptorList.appendChild(row);
    }
}

async function loadReceptorAffinity(smiles, { forceRefresh = false } = {}) {
    if (!smiles) return;

    if (receptorAbortController) {
        receptorAbortController.abort();
    }
    receptorAbortController = new AbortController();
    const { signal } = receptorAbortController;
    receptorLoadedSmiles = smiles;

    refreshReceptorsBtn.disabled = true;
    receptorMatchBadge.textContent = '...';
    receptorChemblLink.style.display = 'none';
    receptorSourceText.textContent = t('queryingChEMBL');
    setReceptorStatus(t('fetchingChEMBL'));

    try {
        const qs = new URLSearchParams({ smiles });
        if (forceRefresh) qs.set('refresh', '1');

        const res = await fetch(`/api/receptors?${qs.toString()}`, {
            cache: 'no-store',
            signal,
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        const totalPanels = (data.receptors || []).length || 10;
        const matched = data.matchedCount || 0;
        receptorMatchBadge.textContent = `${matched}/${totalPanels}`;

        if (data.chemblId && data.chemblUrl) {
            receptorChemblLink.textContent = data.chemblId;
            receptorChemblLink.href = data.chemblUrl;
            receptorChemblLink.style.display = 'inline';
        } else {
            receptorChemblLink.style.display = 'none';
        }

        receptorSourceText.textContent = data.cached
            ? 'ChEMBL · DB Cache'
            : (data.source || 'ChEMBL · Human');

        lastReceptorPayload = data;
        renderReceptorRows(data.receptors || []);

        if (data.status === 'offline') {
            setReceptorStatus(data.error || t('chemblOffline'), { isError: true, showRetry: true });
        } else if (data.status === 'not_found') {
            setReceptorStatus(t('chemblNotFound'));
        } else if (data.status === 'no_receptor_data') {
            setReceptorStatus(t('chemblNoReceptorData'));
        } else {
            setReceptorStatus(null);
        }
    } catch (err) {
        if (err.name === 'AbortError') return;
        receptorLoadedSmiles = null;
        receptorMatchBadge.textContent = '0/10';
        receptorSourceText.textContent = t('connectionFailed');
        setReceptorStatus(t('failedReceptorLoad'), { isError: true, showRetry: true });
    } finally {
        refreshReceptorsBtn.disabled = false;
    }
}

// --- FASTA Protein Import & Display ---

function openFastaModal() {
    fastaModalError.classList.remove('visible');
    fastaModalBackdrop.classList.add('open');
    fastaModalBackdrop.setAttribute('aria-hidden', 'false');
}

function closeFastaModal() {
    fastaModalBackdrop.classList.remove('open');
    fastaModalBackdrop.setAttribute('aria-hidden', 'true');
}

function showFastaModalError(msg) {
    fastaModalErrorText.textContent = msg;
    fastaModalError.classList.add('visible');
}

async function initFastaSamples() {
    try {
        const res = await fetch('/api/fasta/samples');
        if (!res.ok) return;
        const data = await res.json();
        fastaSamplesList.innerHTML = '';
        for (const s of data.samples || []) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'fasta-sample-chip';
            btn.textContent = `${s.label} (${s.length} aa)`;
            btn.addEventListener('click', () => {
                fastaTextarea.value = s.fasta;
                selectedImportFilename = `${s.id}.fasta`;
                fastaFileName.textContent = `Selected sample: ${s.label}`;
                fastaModalError.classList.remove('visible');
            });
            fastaSamplesList.appendChild(btn);
        }
    } catch {
        // Ignore sample load error
    }
}

function updateProteinInfoPanel(protein) {
    setDockModeUI('protein');
    const st = protein.stats;

    molTitle.textContent = protein.name || 'Protein Structure';
    molCategory.textContent = protein.source || 'FASTA';
    molCategory.style.display = 'inline-block';

    molFormula.textContent = `${st.length} aa`;
    const metaParts = [];
    if (protein.uniprotId) metaParts.push(`UniProt: ${protein.uniprotId}`);
    if (protein.pdbId) metaParts.push(`PDB: ${protein.pdbId}`);
    if (protein.gene) metaParts.push(`Gene: ${protein.gene}`);
    if (protein.organism) metaParts.push(protein.organism);
    molSmilesDisplay.textContent = metaParts.length > 0 ? metaParts.join(' · ') : protein.header;

    statLabel1.textContent = t('molecularWeight');
    statWeight.textContent = st.molecularWeightKDa.toFixed(2);
    statUnit1.textContent = 'kDa';

    statLabel2.textContent = t('isoelectricPoint');
    statAtoms.textContent = `${st.isoelectricPoint.toFixed(2)}`;

    statLabel3.textContent = t('gravyHydropathy');
    statBonds.textContent = `${st.gravy >= 0 ? '+' : ''}${st.gravy.toFixed(2)}`;

    statLabel4.textContent = t('netChargePh74');
    statRings.textContent = `${st.chargeAt74 >= 0 ? '+' : ''}${st.chargeAt74.toFixed(1)}`;

    legendTitle.textContent = t('aminoAcidGroups');
    legendList.innerHTML = '';
    const groups = [
        { key: 'hydrophobic', label: 'Hydrophobic', color: '#3b82f6' },
        { key: 'polar', label: 'Polar', color: '#10b981' },
        { key: 'positive', label: 'Basic (+)', color: '#ec4899' },
        { key: 'negative', label: 'Acidic (−)', color: '#f97316' },
        { key: 'special', label: 'Gly/Pro', color: '#eab308' },
    ];
    for (const g of groups) {
        const count = st.groupCounts[g.key] || 0;
        const chip = document.createElement('div');
        chip.className = 'legend-chip';
        chip.innerHTML = `
            <span class="legend-dot" style="background:${g.color}"></span>
            <span class="legend-symbol">${g.label}</span>
            <span class="legend-count">×${count}</span>
        `;
        legendList.appendChild(chip);
    }
}

function renderProteinRightPanel(protein) {
    activeProteinData = protein;
    proteinTabButtons.forEach((b) => b.classList.toggle('active', b.dataset.tab === activeProteinTab));

    receptorMatchBadge.textContent = `${protein.structure?.totalResiduesRendered || protein.stats.length} aa`;
    receptorSourceText.textContent = protein.cached
        ? `${protein.source} · Cache`
        : protein.source;

    if (protein.externalUrl) {
        receptorChemblLink.textContent = protein.pdbId || protein.uniprotId || t('openSource');
        receptorChemblLink.href = protein.externalUrl;
        receptorChemblLink.style.display = 'inline';
    } else {
        receptorChemblLink.style.display = 'none';
    }

    // Multi-FASTA selector
    if (protein.records && protein.records.length > 1) {
        proteinRecordBar.style.display = 'flex';
        proteinRecordSelect.innerHTML = '';
        for (const rec of protein.records) {
            const opt = document.createElement('option');
            opt.value = String(rec.index);
            opt.textContent = `${rec.index + 1}. ${rec.name} (${rec.length} aa)`;
            if (rec.index === protein.selectedIndex) opt.selected = true;
            proteinRecordSelect.appendChild(opt);
        }
    } else {
        proteinRecordBar.style.display = 'none';
    }

    if (activeProteinTab === 'docking') {
        renderProteinDockingTab(protein);
    } else if (activeProteinTab === 'summary') {
        renderProteinSummaryTab(protein);
    } else {
        renderProteinSequenceTab(protein);
    }
}

function renderProteinSequenceTab(protein) {
    rightPanelTitle.textContent = t('proteinSequence');
    const chainsCount = protein.structure?.chains?.length || 1;

    if (protein.isSchematicFallback && protein.notice) {
        setReceptorStatus(protein.notice);
    } else {
        setReceptorStatus(null);
    }

    receptorList.innerHTML = '';

    // Summary pills
    const summaryWrap = document.createElement('div');
    summaryWrap.className = 'protein-seq-summary';
    const pills = [
        `Chains: ${chainsCount}`,
        `Aromatic: ${protein.stats.aromaticityPercent}%`,
    ];
    if (protein.structure?.meanPlddt != null) {
        pills.unshift(`Mean pLDDT: ${protein.structure.meanPlddt}`);
    }
    for (const txt of pills) {
        const pill = document.createElement('span');
        pill.className = 'protein-meta-pill';
        pill.textContent = txt;
        summaryWrap.appendChild(pill);
    }
    receptorList.appendChild(summaryWrap);

    // Color-coded FASTA sequence viewer
    const seqBox = document.createElement('div');
    seqBox.className = 'protein-seq-box';
    const frag = document.createDocumentFragment();
    const seq = protein.sequence || '';
    for (let i = 0; i < seq.length; i++) {
        const aa = seq[i];
        const span = document.createElement('span');
        span.className = `aa-${AA_GROUP_INFO[aa] || 'special'}`;
        span.textContent = aa;
        span.title = `${aa}${i + 1}`;
        frag.appendChild(span);
        if ((i + 1) % 10 === 0 && i + 1 < seq.length) {
            frag.appendChild(document.createTextNode(' '));
        }
    }
    seqBox.appendChild(frag);
    receptorList.appendChild(seqBox);

    rightPanelFooter.innerHTML = protein.structure?.hasPlddt
        ? `<span>${t('seqFooterPlddtLeft')}</span><span>${t('seqFooterPlddtRight')}</span>`
        : `<span>${t('seqFooterSpectrum')}</span>`;
}

function renderProteinDockingTab(protein) {
    rightPanelTitle.textContent = t('molecularDocking');
    if (!isDocking) {
        if (activeDockNotice) {
            setReceptorStatus(activeDockNotice.text, { isError: activeDockNotice.isError });
        } else if (protein.isSchematicFallback && protein.notice) {
            setReceptorStatus(protein.notice);
        } else {
            setReceptorStatus(null);
        }
    }

    receptorList.innerHTML = '';
    const section = document.createElement('div');
    section.className = 'dock-section';

    // 1. New IUPAC Ligand Search Form for Docking
    const form = document.createElement('form');
    form.className = 'dock-form';
    form.autocomplete = 'off';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'dock-input';
    input.placeholder = t('dockPlaceholder');
    input.disabled = isDocking;

    const runBtn = document.createElement('button');
    runBtn.type = 'submit';
    runBtn.className = 'dock-run-btn';
    runBtn.disabled = isDocking;
    runBtn.textContent = isDocking ? t('dockingBtn') : t('dockBtn');

    form.appendChild(input);
    form.appendChild(runBtn);
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        runDockingRequest({ iupacQuery: q });
    });
    section.appendChild(form);

    // 2. Searchable Select2-style Ligand Picker from Library (or starter suggestions if Guest / empty)
    if (activeDockSelect2Closer) {
        activeDockSelect2Closer();
        activeDockSelect2Closer = null;
    }

    const histTitle = document.createElement('div');
    histTitle.className = 'dock-sub-title';
    histTitle.textContent = isGuestMode()
        ? t('dockPickerGuestHint')
        : (historyItems.length > 0 ? t('selectFromHistory') : t('noHistoryTryStarter'));
    section.appendChild(histTitle);

    const quickList = (!isGuestMode() && historyItems.length > 0)
        ? historyItems.map((it) => ({
            label: it.iupacName || it.name || it.smiles,
            altName: it.name && it.name !== it.iupacName ? it.name : '',
            smiles: it.smiles,
            formula: it.formula || '',
        }))
        : [
            { label: 'Dopamine', altName: '', smiles: 'NCCc1ccc(O)c(O)c1', formula: 'C₈H₁₁NO₂' },
            { label: 'Amphetamine', altName: '', smiles: 'CC(N)Cc1ccccc1', formula: 'C₉H₁₃N' },
            { label: 'Caffeine', altName: '', smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', formula: 'C₈H₁₀N₄O₂' },
            { label: 'Aspirin', altName: '', smiles: 'CC(=O)Oc1ccccc1C(=O)O', formula: 'C₉H₈O₄' },
        ];

    const s2Wrap = document.createElement('div');
    s2Wrap.className = 'dock-select2';

    const activeInList = activeDockResult
        ? quickList.find((it) => it.smiles === activeDockResult.ligandSmiles)
        : null;

    const s2Trigger = document.createElement('button');
    s2Trigger.type = 'button';
    s2Trigger.className = `dock-select2-trigger${activeInList ? ' has-value' : ''}`;
    s2Trigger.disabled = isDocking;
    s2Trigger.setAttribute('aria-haspopup', 'listbox');
    s2Trigger.setAttribute('aria-expanded', 'false');
    s2Trigger.innerHTML = `
        <span class="dock-select2-value">${escapeHtml(activeInList ? (activeInList.formula ? `${activeInList.label} · ${activeInList.formula}` : activeInList.label) : t('dockSelectPlaceholder'))}</span>
        <svg class="dock-select2-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
    `;

    const s2Dropdown = document.createElement('div');
    s2Dropdown.className = 'dock-select2-dropdown';
    s2Dropdown.setAttribute('role', 'listbox');

    const s2SearchWrap = document.createElement('div');
    s2SearchWrap.className = 'dock-select2-search-wrap';

    const s2Search = document.createElement('input');
    s2Search.type = 'search';
    s2Search.className = 'dock-select2-search';
    s2Search.spellcheck = false;
    s2Search.autocomplete = 'off';
    s2Search.placeholder = t('dockSelectSearchPlaceholder');
    s2SearchWrap.appendChild(s2Search);

    const s2List = document.createElement('div');
    s2List.className = 'dock-select2-list';

    let s2Open = false;
    let currentFiltered = quickList;

    const closeS2 = () => {
        if (!s2Open) return;
        s2Open = false;
        s2Wrap.classList.remove('open');
        s2Trigger.setAttribute('aria-expanded', 'false');
        if (activeDockSelect2Closer === closeS2) activeDockSelect2Closer = null;
    };

    const renderS2Options = (rawQuery = '') => {
        const q = String(rawQuery || '').trim().toLowerCase();
        currentFiltered = q
            ? quickList.filter((it) =>
                [it.label, it.altName, it.formula, it.smiles]
                    .filter(Boolean)
                    .some((v) => String(v).toLowerCase().includes(q))
            )
            : quickList;

        s2List.innerHTML = '';
        if (currentFiltered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'dock-select2-empty';
            empty.textContent = t('dockSelectNoMatch');
            s2List.appendChild(empty);
            return;
        }

        for (const item of currentFiltered) {
            const opt = document.createElement('button');
            opt.type = 'button';
            opt.className = 'dock-select2-option';
            opt.setAttribute('role', 'option');
            const isSel = activeDockResult && activeDockResult.ligandSmiles === item.smiles;
            if (isSel) opt.classList.add('active');
            opt.setAttribute('aria-selected', isSel ? 'true' : 'false');
            opt.title = `${item.label} (${item.smiles})`;
            opt.innerHTML = `
                <div class="dock-select2-opt-head">
                    <span class="dock-select2-opt-name">${escapeHtml(item.label)}</span>
                    ${item.formula ? `<span class="dock-select2-opt-formula">${escapeHtml(item.formula)}</span>` : ''}
                </div>
                <div class="dock-select2-opt-smiles">${escapeHtml(item.smiles)}</div>
            `;
            opt.addEventListener('click', () => {
                closeS2();
                runDockingRequest({ smiles: item.smiles, ligandName: item.label });
            });
            s2List.appendChild(opt);
        }
    };

    s2Trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        if (s2Open) {
            closeS2();
        } else {
            s2Open = true;
            s2Wrap.classList.add('open');
            s2Trigger.setAttribute('aria-expanded', 'true');
            activeDockSelect2Closer = closeS2;
            s2Search.value = '';
            renderS2Options('');
            setTimeout(() => s2Search.focus(), 10);
        }
    });

    s2Dropdown.addEventListener('click', (e) => e.stopPropagation());
    s2Search.addEventListener('input', () => renderS2Options(s2Search.value));
    s2Search.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeS2();
            s2Trigger.focus();
        } else if (e.key === 'Enter' && currentFiltered.length > 0) {
            e.preventDefault();
            const first = currentFiltered[0];
            closeS2();
            runDockingRequest({ smiles: first.smiles, ligandName: first.label });
        }
    });

    s2Dropdown.appendChild(s2SearchWrap);
    s2Dropdown.appendChild(s2List);
    s2Wrap.appendChild(s2Trigger);
    s2Wrap.appendChild(s2Dropdown);
    section.appendChild(s2Wrap);

    // 2a. Interactive Binding Site / Grid Box Selector (Target Residues + X/Y/Z + Box Size)
    const gbCard = document.createElement('div');
    gbCard.className = `gridbox-card${customGridBox ? ' is-custom' : ''}`;

    const gbHead = document.createElement('div');
    gbHead.className = 'gridbox-head';

    const gbHeadLeft = document.createElement('div');
    gbHeadLeft.className = 'gridbox-head-left';

    const gbTitle = document.createElement('span');
    gbTitle.className = 'gridbox-title';
    gbTitle.textContent = t('gridBoxTitle');

    const gbBadge = document.createElement('span');
    gbBadge.className = `gridbox-badge${customGridBox ? ' custom' : ''}`;
    gbBadge.textContent = customGridBox
        ? `${t('gridBoxCustom')} · ${customGridBox.size}Å`
        : t('gridBoxAuto');

    gbHeadLeft.appendChild(gbTitle);
    gbHeadLeft.appendChild(gbBadge);

    const gbToggle = document.createElement('button');
    gbToggle.type = 'button';
    gbToggle.className = 'batch-toggle-btn';
    gbToggle.textContent = gridBoxExpanded ? t('gridBoxHide') : t('gridBoxCustomize');
    gbToggle.addEventListener('click', () => {
        gridBoxExpanded = !gridBoxExpanded;
        if (gridBoxExpanded && !gridBoxVisible3D) {
            gridBoxVisible3D = true;
            syncGridBox3DOverlay();
        }
        renderProteinDockingTab(protein);
    });

    gbHead.appendChild(gbHeadLeft);
    gbHead.appendChild(gbToggle);
    gbCard.appendChild(gbHead);

    if (gridBoxExpanded) {
        const resLabel = document.createElement('div');
        resLabel.className = 'dock-sub-title';
        resLabel.textContent = t('gridBoxResiduesLabel');
        gbCard.appendChild(resLabel);

        const resForm = document.createElement('form');
        resForm.className = 'gridbox-res-form';
        const resInput = document.createElement('input');
        resInput.type = 'text';
        resInput.className = 'gridbox-res-input';
        resInput.placeholder = t('gridBoxResiduesPlaceholder');
        resInput.value = gridBoxResiduesDraft;
        resInput.addEventListener('input', () => {
            gridBoxResiduesDraft = resInput.value;
        });

        const resCenterBtn = document.createElement('button');
        resCenterBtn.type = 'submit';
        resCenterBtn.className = 'dock-action-btn';
        resCenterBtn.textContent = t('gridBoxCenterBtn');

        resForm.appendChild(resInput);
        resForm.appendChild(resCenterBtn);
        resForm.addEventListener('submit', (e) => {
            e.preventDefault();
            applyTargetResiduesToGridBox(protein, resInput.value);
        });
        gbCard.appendChild(resForm);

        if (gridBoxStatus?.text) {
            const stEl = document.createElement('div');
            stEl.className = `gridbox-status${gridBoxStatus.type === 'warn' ? ' warn' : (gridBoxStatus.type === 'error' ? ' error' : '')}`;
            stEl.textContent = gridBoxStatus.text;
            gbCard.appendChild(stEl);
        }

        const curBox = getEffectiveGridBoxPreview();
        const bounds = getProteinCoordinateBounds(protein);
        const slidersWrap = document.createElement('div');
        slidersWrap.className = 'gridbox-sliders';

        const makeSliderRow = (labelText, value, min, max, step, unit, onInput) => {
            const row = document.createElement('div');
            row.className = 'gridbox-slider-row';
            const lbl = document.createElement('span');
            lbl.textContent = labelText;
            const rng = document.createElement('input');
            rng.type = 'range';
            rng.min = String(min);
            rng.max = String(max);
            rng.step = String(step);
            rng.value = String(value);
            const valEl = document.createElement('span');
            valEl.className = 'gridbox-slider-val';
            valEl.textContent = `${Number(value).toFixed(step < 1 ? 1 : 0)}${unit}`;

            rng.addEventListener('input', () => {
                const v = Number(rng.value);
                valEl.textContent = `${v.toFixed(step < 1 ? 1 : 0)}${unit}`;
                onInput(v);
            });
            rng.addEventListener('change', () => {
                renderProteinDockingTab(protein);
            });
            row.appendChild(lbl);
            row.appendChild(rng);
            row.appendChild(valEl);
            return row;
        };

        const ensureEditableBox = () => {
            if (!customGridBox) {
                const base = getEffectiveGridBoxPreview();
                customGridBox = {
                    center: { ...base.center },
                    size: base.size,
                    residues: '',
                    source: `Custom Grid Box (${base.size} Å)`,
                };
            }
            gridBoxVisible3D = true;
        };

        slidersWrap.appendChild(
            makeSliderRow('Center X', curBox.center.x, bounds.minX, bounds.maxX, 0.5, 'Å', (v) => {
                ensureEditableBox();
                customGridBox.center.x = Number(v.toFixed(2));
                customGridBox.source = customGridBox.residues
                    ? `Custom (${customGridBox.residues})`
                    : `Custom (${customGridBox.center.x}, ${customGridBox.center.y}, ${customGridBox.center.z})`;
                syncGridBox3DOverlay();
            })
        );
        slidersWrap.appendChild(
            makeSliderRow('Center Y', curBox.center.y, bounds.minY, bounds.maxY, 0.5, 'Å', (v) => {
                ensureEditableBox();
                customGridBox.center.y = Number(v.toFixed(2));
                customGridBox.source = customGridBox.residues
                    ? `Custom (${customGridBox.residues})`
                    : `Custom (${customGridBox.center.x}, ${customGridBox.center.y}, ${customGridBox.center.z})`;
                syncGridBox3DOverlay();
            })
        );
        slidersWrap.appendChild(
            makeSliderRow('Center Z', curBox.center.z, bounds.minZ, bounds.maxZ, 0.5, 'Å', (v) => {
                ensureEditableBox();
                customGridBox.center.z = Number(v.toFixed(2));
                customGridBox.source = customGridBox.residues
                    ? `Custom (${customGridBox.residues})`
                    : `Custom (${customGridBox.center.x}, ${customGridBox.center.y}, ${customGridBox.center.z})`;
                syncGridBox3DOverlay();
            })
        );
        slidersWrap.appendChild(
            makeSliderRow(t('gridBoxSizeLabel'), curBox.size, 14, 32, 1, 'Å', (v) => {
                ensureEditableBox();
                customGridBox.size = Math.round(v);
                syncGridBox3DOverlay();
            })
        );
        gbCard.appendChild(slidersWrap);

        const gbActions = document.createElement('div');
        gbActions.className = 'gridbox-actions';

        const toggle3dBtn = document.createElement('button');
        toggle3dBtn.type = 'button';
        toggle3dBtn.className = `dock-action-btn${gridBoxVisible3D ? ' active' : ''}`;
        toggle3dBtn.textContent = gridBoxVisible3D ? t('gridBoxHide3d') : t('gridBoxShow3d');
        toggle3dBtn.addEventListener('click', () => {
            gridBoxVisible3D = !gridBoxVisible3D;
            syncGridBox3DOverlay();
            renderProteinDockingTab(protein);
        });

        const focusBoxBtn = document.createElement('button');
        focusBoxBtn.type = 'button';
        focusBoxBtn.className = 'dock-action-btn';
        focusBoxBtn.textContent = t('gridBoxFocus');
        focusBoxBtn.addEventListener('click', () => {
            gridBoxVisible3D = true;
            const box = getEffectiveGridBoxPreview();
            syncGridBox3DOverlay();
            renderer.focusGridBox(box.center, box.size, true);
            renderProteinDockingTab(protein);
        });

        gbActions.appendChild(toggle3dBtn);
        gbActions.appendChild(focusBoxBtn);

        if (customGridBox) {
            const resetAutoBtn = document.createElement('button');
            resetAutoBtn.type = 'button';
            resetAutoBtn.className = 'dock-action-btn danger';
            resetAutoBtn.textContent = t('gridBoxResetAuto');
            resetAutoBtn.addEventListener('click', () => {
                resetCustomGridBoxState();
                renderProteinDockingTab(protein);
            });
            gbActions.appendChild(resetAutoBtn);
        }

        gbCard.appendChild(gbActions);
    }
    section.appendChild(gbCard);

    // 2b. Batch Virtual Screening Multi-Ligand Box
    const batchCard = document.createElement('div');
    batchCard.className = 'batch-card';

    const batchHead = document.createElement('div');
    batchHead.className = 'batch-head';
    const batchTitle = document.createElement('span');
    batchTitle.className = 'dock-sub-title';
    batchTitle.textContent = t('batchTitle');

    const batchToggle = document.createElement('button');
    batchToggle.type = 'button';
    batchToggle.className = 'batch-toggle-btn';
    batchToggle.textContent = batchInputExpanded ? t('hideBatch') : t('compareMultiple');
    batchToggle.addEventListener('click', () => {
        batchInputExpanded = !batchInputExpanded;
        renderProteinDockingTab(protein);
    });
    batchHead.appendChild(batchTitle);
    batchHead.appendChild(batchToggle);
    batchCard.appendChild(batchHead);

    if (batchInputExpanded) {
        const ta = document.createElement('textarea');
        ta.className = 'batch-textarea';
        ta.placeholder = t('batchPlaceholder');
        ta.value = batchInputDraft;
        ta.disabled = isDocking;
        ta.addEventListener('input', () => { batchInputDraft = ta.value; });
        batchCard.appendChild(ta);

        const qRow = document.createElement('div');
        qRow.className = 'batch-quick-row';

        const fromHistBtn = document.createElement('button');
        fromHistBtn.type = 'button';
        fromHistBtn.className = 'batch-fill-btn';
        fromHistBtn.textContent = t('fromHistoryBtn');
        fromHistBtn.disabled = isDocking || isGuestMode() || historyItems.length === 0;
        fromHistBtn.addEventListener('click', () => {
            batchInputDraft = historyItems.slice(0, 12).map((it) => it.iupacName || it.name || it.smiles).join('\n');
            ta.value = batchInputDraft;
        });

        const cnsBtn = document.createElement('button');
        cnsBtn.type = 'button';
        cnsBtn.className = 'batch-fill-btn';
        cnsBtn.textContent = t('cnsPanelBtn');
        cnsBtn.disabled = isDocking;
        cnsBtn.addEventListener('click', () => {
            batchInputDraft = ['dopamine', 'clozapine', 'amphetamine', 'serotonin', 'caffeine'].join('\n');
            ta.value = batchInputDraft;
        });

        const runBatchBtn = document.createElement('button');
        runBatchBtn.type = 'button';
        runBatchBtn.className = 'batch-run-btn';
        runBatchBtn.disabled = isDocking;
        runBatchBtn.textContent = isDocking ? t('screeningBtn') : t('runBatchBtn');
        runBatchBtn.addEventListener('click', () => runBatchScreeningRequest(ta.value));

        qRow.appendChild(fromHistBtn);
        qRow.appendChild(cnsBtn);
        qRow.appendChild(runBatchBtn);
        batchCard.appendChild(qRow);
    }
    section.appendChild(batchCard);

    // 3. Docking Results Card (if a docking run completed)
    if (activeDockResult && activeDockResult.poses?.length > 0) {
        const res = activeDockResult;
        const activePose = res.poses[activeDockPoseIdx] || res.poses[0];

        const card = document.createElement('div');
        card.className = 'dock-result-card';

        const head = document.createElement('div');
        head.className = 'dock-result-head';
        const ligTitle = document.createElement('span');
        ligTitle.className = 'dock-ligand-title';
        ligTitle.textContent = res.ligandName;
        ligTitle.title = `${res.ligandName} (${res.ligandSmiles})`;

        const engTag = document.createElement('span');
        engTag.className = `dock-engine-tag${res.isRealVina ? ' vina' : ''}`;
        engTag.textContent = res.isRealVina ? 'AutoDock Vina' : t('preliminaryTag');
        head.appendChild(ligTitle);
        head.appendChild(engTag);
        card.appendChild(head);

        // Pocket info pill row
        const pocketMeta = document.createElement('div');
        pocketMeta.className = 'protein-seq-summary';
        pocketMeta.innerHTML = `
            <span class="protein-meta-pill">Pocket: ${escapeHtml(res.pocket?.source || 'Auto')}</span>
            <span class="protein-meta-pill">${res.elapsedMs} ms</span>
            ${res.cached ? `<span class="protein-meta-pill">${escapeHtml(t('dockCachedBadge'))}</span>` : ''}
        `;
        card.appendChild(pocketMeta);

        // Camera & clear buttons
        const actRow = document.createElement('div');
        actRow.className = 'dock-actions-row';

        const focusBtn = document.createElement('button');
        focusBtn.type = 'button';
        focusBtn.className = 'dock-action-btn';
        focusBtn.textContent = t('focusPocket');
        focusBtn.addEventListener('click', () => renderer.focusDockedPocket(true));

        const fullBtn = document.createElement('button');
        fullBtn.type = 'button';
        fullBtn.className = 'dock-action-btn';
        fullBtn.textContent = t('fullProtein');
        fullBtn.addEventListener('click', () => renderer.frameProtein(true));

        const aiBtn = document.createElement('button');
        aiBtn.type = 'button';
        aiBtn.className = 'dock-action-btn';
        aiBtn.textContent = t('aiSummaryShortcut');
        aiBtn.addEventListener('click', () => {
            activeProteinTab = 'summary';
            renderProteinRightPanel(protein);
            syncUrlState({ replace: false });
        });

        const reDockBtn = document.createElement('button');
        reDockBtn.type = 'button';
        reDockBtn.className = 'dock-action-btn';
        reDockBtn.textContent = t('reDockBtn');
        reDockBtn.disabled = isDocking;
        reDockBtn.addEventListener('click', () => {
            runDockingRequest({
                smiles: res.ligandSmiles,
                ligandName: res.ligandName,
                forceRefresh: true,
            });
        });

        const saveLigBtn = document.createElement('button');
        saveLigBtn.type = 'button';
        const ligAlreadySaved = isSmilesSavedInLibrary(res.ligandSmiles);
        saveLigBtn.className = `dock-action-btn dock-save-lib-btn${ligAlreadySaved ? ' is-saved' : ''}`;
        saveLigBtn.disabled = isDocking || isGuestMode();
        saveLigBtn.title = isGuestMode()
            ? t('saveToLibGuestDisabled')
            : (ligAlreadySaved ? t('savedInLibraryTitle') : t('saveToLibraryTitle'));
        saveLigBtn.setAttribute('aria-label', saveLigBtn.title);
        saveLigBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                <polyline points="17 21 17 13 7 13 7 21"></polyline>
                <polyline points="7 3 7 8 15 8"></polyline>
            </svg>
        `;
        saveLigBtn.addEventListener('click', async () => {
            if (!res.ligandSmiles || isGuestMode()) return;
            saveLigBtn.disabled = true;
            const ok = await saveMoleculeContextToLibrary({
                smiles: res.ligandSmiles,
                iupacName: res.ligandName || res.ligandSmiles,
                name: res.ligandName || res.ligandSmiles,
            });
            saveLigBtn.disabled = isDocking || isGuestMode();
            if (ok) {
                activeDockNotice = { text: t('savedLigandToLibNotice', { name: res.ligandName || res.ligandSmiles }), isError: false };
                if (activeProteinData && currentViewKind === 'protein') {
                    renderProteinDockingTab(activeProteinData);
                }
            }
        });

        const saveProfBtn = document.createElement('button');
        saveProfBtn.type = 'button';
        saveProfBtn.className = 'dock-action-btn';
        saveProfBtn.textContent = t('saveProfileBtn');
        saveProfBtn.disabled = isDocking || isGuestMode();
        saveProfBtn.title = isGuestMode() ? t('saveProfileGuestDisabled') : t('saveProfileTitle');
        saveProfBtn.addEventListener('click', () => openSaveProfileModal());

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'dock-action-btn danger';
        clearBtn.textContent = t('clearBtn');
        clearBtn.addEventListener('click', () => {
            activeDockResult = null;
            activeDockPoseIdx = 0;
            aiPromptPreviewText = '';
            aiPromptPreviewVisible = false;
            renderer.clearDockedPose();
            renderer.frameProtein(true);
            updateLigandControlVisibility();
            updateDocumentTitle();
            renderProteinDockingTab(protein);
            syncUrlState({ replace: true });
        });

        actRow.appendChild(focusBtn);
        actRow.appendChild(fullBtn);
        actRow.appendChild(aiBtn);
        actRow.appendChild(reDockBtn);
        actRow.appendChild(saveLigBtn);
        actRow.appendChild(saveProfBtn);
        actRow.appendChild(clearBtn);
        card.appendChild(actRow);

        // Top Poses selector
        const posesTitle = document.createElement('div');
        posesTitle.className = 'dock-sub-title';
        posesTitle.textContent = t('topPosesTitle', { count: res.poses.length, unit: activePose.unit });
        card.appendChild(posesTitle);

        const posesList = document.createElement('div');
        posesList.className = 'dock-poses-list';
        res.poses.forEach((pose, idx) => {
            const pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = `dock-pose-btn${idx === activeDockPoseIdx ? ' active' : ''}`;
            const c = pose.counts || { hbond: 0, saltBridge: 0, piStacking: 0, hydrophobic: 0 };
            pBtn.innerHTML = `
                <span>Pose #${pose.rank} · H:${c.hbond} S:${c.saltBridge} π:${c.piStacking || 0} Φ:${c.hydrophobic}</span>
                <span class="dock-pose-score">${pose.score.toFixed(2)}</span>
            `;
            pBtn.addEventListener('click', () => {
                activeDockPoseIdx = idx;
                renderer.setDockedPose(pose, { focusPocket: false });
                renderProteinDockingTab(protein);
                syncUrlState({ replace: true });
            });
            posesList.appendChild(pBtn);
        });
        card.appendChild(posesList);

        // Contacting pocket residues list
        if (activePose.interactions?.length > 0) {
            const contTitle = document.createElement('div');
            contTitle.className = 'dock-sub-title';
            contTitle.textContent = t('pocketInteractions');
            card.appendChild(contTitle);

            const contactsList = document.createElement('div');
            contactsList.className = 'dock-contacts-list';
            const typeMap = {
                hbond: { label: 'H-Bond', cls: 'dock-tag-hbond' },
                'salt-bridge': { label: 'Salt Bridge', cls: 'dock-tag-salt' },
                'pi-stacking': { label: 'π-Stacking', cls: 'dock-tag-pistack' },
                hydrophobic: { label: 'Hydrophobic', cls: 'dock-tag-hydro' },
            };
            for (const inter of activePose.interactions.slice(0, 10)) {
                const tm = typeMap[inter.type] || { label: inter.type, cls: '' };
                const row = document.createElement('div');
                row.className = 'dock-contact-row';
                row.innerHTML = `
                    <span>${inter.residueLabel} (${inter.atomName})</span>
                    <span class="${tm.cls}">${tm.label} · ${inter.distance}Å</span>
                `;
                contactsList.appendChild(row);
            }
            card.appendChild(contactsList);
        }

        // Scientific disclaimer
        const disc = document.createElement('div');
        disc.className = 'dock-disclaimer';
        disc.textContent = res.disclaimer;
        card.appendChild(disc);

        section.appendChild(card);
    }

    receptorList.appendChild(section);
    rightPanelFooter.innerHTML = `<span class="dock-tag-hbond">${t('dockFooterHbond')}</span><span class="dock-tag-salt">${t('dockFooterSalt')}</span><span class="dock-tag-pistack">${t('dockFooterPiStack')}</span><span class="dock-tag-hydro">${t('dockFooterHydro')}</span>`;
}

function syncReceptorPanelToastClearance() {
    if (!receptorPanel) return;
    if (!dockToast || !dockToast.classList.contains('visible')) {
        receptorPanel.style.removeProperty('--receptor-bottom');
        return;
    }
    requestAnimationFrame(() => {
        if (!dockToast.classList.contains('visible')) {
            receptorPanel.style.removeProperty('--receptor-bottom');
            return;
        }
        const toastBottom = parseFloat(window.getComputedStyle(dockToast).bottom) || 20;
        const toastHeight = Math.ceil(dockToast.getBoundingClientRect().height || dockToast.offsetHeight || 0);
        const gap = 10; // Matches .left-column gap between .info-card and .smiles-card
        if (toastHeight > 0) {
            receptorPanel.style.setProperty('--receptor-bottom', `${toastBottom + toastHeight + gap}px`);
        }
    });
}

function hideDockToast() {
    if (dockToastHideTimer) {
        clearTimeout(dockToastHideTimer);
        dockToastHideTimer = null;
    }
    if (!dockToast) return;
    dockToast.classList.remove('visible');
    dockToast.setAttribute('aria-hidden', 'true');
    syncReceptorPanelToastClearance();
}

function showDockToast({ state = 'running', title = 'AutoDock Vina', progress = 0, stageText = '', metaText = '', autoHideMs = 0 }) {
    if (!dockToast) return;
    if (dockToastHideTimer) {
        clearTimeout(dockToastHideTimer);
        dockToastHideTimer = null;
    }
    const clampedPct = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
    dockToast.classList.remove('state-queued', 'state-running', 'state-completed', 'state-failed');
    dockToast.classList.add(`state-${state}`, 'visible');
    dockToast.setAttribute('aria-hidden', 'false');

    if (dockToastDot) dockToastDot.className = `dock-toast-dot ${state}`;
    if (dockToastTitle) dockToastTitle.textContent = title;
    if (dockToastPercent) dockToastPercent.textContent = state === 'failed' ? '!' : `${clampedPct}%`;
    if (dockToastFill) dockToastFill.style.width = `${state === 'failed' ? 100 : clampedPct}%`;
    if (dockToastStage) dockToastStage.textContent = stageText;
    if (dockToastMeta) dockToastMeta.textContent = metaText;

    syncReceptorPanelToastClearance();

    if (autoHideMs > 0) {
        dockToastHideTimer = setTimeout(() => {
            hideDockToast();
        }, autoHideMs);
    }
}

function formatDockStageText(job) {
    if (job.status === 'queued') {
        return t('dockToastQueued', {
            pos: job.queuePosition || 1,
            active: job.activeCount ?? 0,
            max: job.maxConcurrent ?? 3,
        });
    }
    if (job.status === 'completed') {
        if (job.stage === 'cached' || job.result?.cached) {
            return t('dockToastCached');
        }
        const sec = ((job.elapsedMs || 0) / 1000).toFixed(1);
        return t('dockToastDone', { sec });
    }
    if (job.status === 'failed') {
        return job.error || t('dockFailed');
    }

    if (job.kind === 'batch' && job.totalCount > 1 && job.currentLigand) {
        return t('dockToastBatchItem', {
            idx: job.currentIndex || 1,
            total: job.totalCount,
            name: job.currentLigand,
        });
    }

    switch (job.stage) {
        case 'preparing_receptor': return t('dockToastPreparingReceptor');
        case 'preparing_ligand': return t('dockToastPreparingLigand');
        case 'running_vina': return t('dockToastRunningVina');
        case 'running_preliminary': return t('dockToastRunningPrelim');
        case 'analyzing_interactions': return t('dockToastAnalyzing');
        default: return t('dockToastPreparing');
    }
}

function updateDockToastFromJob(job) {
    const engineLabel = job.engine === 'AutoDock Vina' ? 'AutoDock Vina' : 'Docking';
    const title = job.kind === 'batch'
        ? `${engineLabel} · ${job.currentIndex || 1}/${job.totalCount || 1}`
        : `${engineLabel}${job.ligandName ? ` · ${job.ligandName}` : ''}`;
    const metaText = job.maxConcurrent
        ? t('dockToastMeta', {
            active: job.activeCount ?? 1,
            max: job.maxConcurrent,
            pct: job.vinaCpuPercent ?? 50,
        })
        : '';

    const autoHideMs = job.status === 'completed' ? 4500 : (job.status === 'failed' ? 6500 : 0);
    showDockToast({
        state: job.status || 'running',
        title,
        progress: job.progress ?? 0,
        stageText: formatDockStageText(job),
        metaText,
        autoHideMs,
    });
}

async function submitAndPollDockJob(payload, fallbackTitle) {
    showDockToast({
        state: 'running',
        title: fallbackTitle || 'AutoDock Vina',
        progress: 2,
        stageText: t('dockToastPreparing'),
        metaText: '',
    });

    const startRes = await fetch('/api/dock/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const startJob = await startRes.json().catch(() => ({}));
    if (!startRes.ok) {
        const errMsg = startJob.error || `HTTP ${startRes.status}`;
        showDockToast({
            state: 'failed',
            title: fallbackTitle || 'Docking',
            progress: 100,
            stageText: errMsg,
            metaText: startRes.status === 429 ? '429' : '',
            autoHideMs: 6500,
        });
        throw new Error(errMsg);
    }

    updateDockToastFromJob(startJob);
    if (startJob.status === 'completed') return startJob.result;
    if (startJob.status === 'failed') throw new Error(startJob.error || t('dockFailed'));

    const jobId = startJob.jobId;
    while (true) {
        await new Promise((r) => setTimeout(r, 350));
        const pollRes = await fetch(`/api/dock/jobs/${encodeURIComponent(jobId)}`, { cache: 'no-store' });
        const job = await pollRes.json().catch(() => ({}));
        if (!pollRes.ok) {
            const errMsg = job.error || `HTTP ${pollRes.status}`;
            showDockToast({
                state: 'failed',
                title: fallbackTitle || 'Docking',
                progress: 100,
                stageText: errMsg,
                autoHideMs: 6500,
            });
            throw new Error(errMsg);
        }

        updateDockToastFromJob(job);

        if (job.status === 'completed') {
            return job.result;
        }
        if (job.status === 'failed') {
            throw new Error(job.error || t('dockFailed'));
        }
    }
}

// --- Interactive Binding Site / Grid Box Helpers ---

const AA_THREE_TO_ONE = {
    ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C',
    GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I',
    LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P',
    SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V',
};

function getProteinCoordinateBounds(protein) {
    let minX = -35, maxX = 35, minY = -35, maxY = 35, minZ = -35, maxZ = 35;
    const chains = protein?.structure?.chains || [];
    let found = false;
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
    for (const ch of chains) {
        for (const r of ch.residues || []) {
            if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) continue;
            found = true;
            if (r.x < bx0) bx0 = r.x; if (r.x > bx1) bx1 = r.x;
            if (r.y < by0) by0 = r.y; if (r.y > by1) by1 = r.y;
            if (r.z < bz0) bz0 = r.z; if (r.z > bz1) bz1 = r.z;
        }
    }
    if (found) {
        minX = Math.floor(bx0 - 4); maxX = Math.ceil(bx1 + 4);
        minY = Math.floor(by0 - 4); maxY = Math.ceil(by1 + 4);
        minZ = Math.floor(bz0 - 4); maxZ = Math.ceil(bz1 + 4);
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
}

function getEffectiveGridBoxPreview() {
    if (customGridBox) {
        return {
            center: { ...customGridBox.center },
            size: customGridBox.size || 22,
        };
    }
    if (activeDockResult?.pocket?.center) {
        return {
            center: {
                x: Number(activeDockResult.pocket.center.x || 0),
                y: Number(activeDockResult.pocket.center.y || 0),
                z: Number(activeDockResult.pocket.center.z || 0),
            },
            size: Number(activeDockResult.pocket.size || 22),
        };
    }
    return { center: { x: 0, y: 0, z: 0 }, size: 22 };
}

function syncGridBox3DOverlay() {
    if (currentViewKind !== 'protein' || !gridBoxVisible3D) {
        renderer.clearGridBoxOverlay();
        return;
    }
    const box = getEffectiveGridBoxPreview();
    renderer.setGridBoxOverlay({
        visible: true,
        center: box.center,
        size: box.size,
        highlightResidues: gridBoxMatchedResidues,
    });
}

function resetCustomGridBoxState() {
    customGridBox = null;
    gridBoxVisible3D = false;
    gridBoxResiduesDraft = '';
    gridBoxStatus = null;
    gridBoxMatchedResidues = [];
    renderer.clearGridBoxOverlay();
}

function resolveTargetResiduesOnProtein(protein, rawText) {
    const chains = protein?.structure?.chains || [];
    const allRes = [];
    for (const ch of chains) {
        for (const r of ch.residues || []) {
            allRes.push({
                ...r,
                chainId: String(ch.id || 'A').toUpperCase(),
                resNameUp: String(r.resName || '').toUpperCase(),
                aaUp: String(r.aa || '').toUpperCase(),
            });
        }
    }

    const tokens = String(rawText || '')
        .replace(/\band\b/gi, ',')
        .split(/[\s,;/]+/)
        .map((s) => s.trim())
        .filter(Boolean);

    const matched = [];
    const unmatched = [];
    const seenKey = new Set();

    for (const tok of tokens) {
        // Supports: "Asn254", "ASN254", "N254", "A:Asn254", "A:254", "254"
        const m = tok.match(/^(?:([A-Za-z0-9]):)?([A-Za-z]{1,3})?(\d+)$/);
        if (!m) {
            unmatched.push(tok);
            continue;
        }
        const wantChain = m[1] ? m[1].toUpperCase() : null;
        const wantAaRaw = m[2] ? m[2].toUpperCase() : null;
        const wantSeq = Number.parseInt(m[3], 10);
        const wantOne = wantAaRaw
            ? (wantAaRaw.length === 3 ? (AA_THREE_TO_ONE[wantAaRaw] || null) : (wantAaRaw.length === 1 ? wantAaRaw : null))
            : null;

        let candidates = allRes.filter((r) => Number(r.resSeq) === wantSeq);
        if (wantChain) {
            candidates = candidates.filter((r) => r.chainId === wantChain);
        }
        let hit = null;
        if (wantAaRaw) {
            hit = candidates.find(
                (r) => r.resNameUp === wantAaRaw || (wantOne && r.aaUp === wantOne)
            ) || null;
        } else if (candidates.length > 0) {
            hit = candidates[0];
        }

        if (!hit) {
            unmatched.push(tok);
            continue;
        }
        const k = `${hit.chainId}:${hit.resSeq}`;
        if (seenKey.has(k)) continue;
        seenKey.add(k);
        matched.push({
            x: hit.x,
            y: hit.y,
            z: hit.z,
            resName: hit.resNameUp || hit.aaUp,
            resSeq: hit.resSeq,
            chainId: hit.chainId,
            label: `${hit.resNameUp || hit.aaUp}${hit.resSeq}`,
        });
    }

    if (matched.length === 0) {
        return { matched: [], unmatched, center: null, suggestedSize: 22 };
    }

    let sx = 0, sy = 0, sz = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const r of matched) {
        sx += r.x; sy += r.y; sz += r.z;
        if (r.x < minX) minX = r.x; if (r.x > maxX) maxX = r.x;
        if (r.y < minY) minY = r.y; if (r.y > maxY) maxY = r.y;
        if (r.z < minZ) minZ = r.z; if (r.z > maxZ) maxZ = r.z;
    }
    const maxSpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
    const suggestedSize = Math.max(20, Math.min(30, Math.ceil(maxSpan + 10)));

    return {
        matched,
        unmatched,
        center: {
            x: Number((sx / matched.length).toFixed(2)),
            y: Number((sy / matched.length).toFixed(2)),
            z: Number((sz / matched.length).toFixed(2)),
        },
        suggestedSize,
    };
}

function applyTargetResiduesToGridBox(protein, rawText) {
    gridBoxResiduesDraft = String(rawText || '').trim();
    const res = resolveTargetResiduesOnProtein(protein, gridBoxResiduesDraft);
    if (res.matched.length === 0) {
        gridBoxMatchedResidues = [];
        gridBoxStatus = { text: t('gridBoxNoneFound'), type: 'error' };
        renderProteinDockingTab(protein);
        return;
    }

    const labelList = res.matched.map((r) => r.label).join(', ');
    gridBoxMatchedResidues = res.matched;
    customGridBox = {
        center: res.center,
        size: res.suggestedSize,
        residues: labelList,
        source: `Custom (${labelList})`,
    };
    gridBoxVisible3D = true;

    if (res.unmatched.length > 0) {
        gridBoxStatus = {
            text: t('gridBoxPartialWarn', { list: labelList, missing: res.unmatched.join(', ') }),
            type: 'warn',
        };
    } else {
        gridBoxStatus = {
            text: t('gridBoxMatched', { count: res.matched.length, list: labelList }),
            type: 'ok',
        };
    }

    syncGridBox3DOverlay();
    renderer.focusGridBox(customGridBox.center, customGridBox.size, true);
    renderProteinDockingTab(protein);
}

async function runDockingRequest({ smiles = null, iupacQuery = null, ligandName = null, forceRefresh = false }) {
    if (!activeProteinData || isDocking) return;

    isDocking = true;
    activeDockNotice = null;
    const displayLabel = ligandName || iupacQuery || smiles;
    pendingDockTitleLabel = displayLabel || null;
    isShowingDefaultLanding = false;
    updateDocumentTitle();
    setReceptorStatus(t('runningDocking', { name: displayLabel }));
    renderProteinDockingTab(activeProteinData);

    try {
        const body = {
            kind: 'single',
            smiles,
            iupacQuery,
            ligandName,
            seqHash: activeProteinData.seqHash,
            centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
            isAlphaFold: Boolean(activeProteinData.structure?.hasPlddt),
            fallbackStructure: activeProteinData.structure || null,
            gridBox: customGridBox ? { ...customGridBox } : null,
            refresh: Boolean(forceRefresh),
        };

        const data = await submitAndPollDockJob(body, `Docking · ${displayLabel}`);

        const hadPreviousDock = Boolean(activeDockResult);
        activeDockResult = data;
        activeDockPoseIdx = 0;
        aiPromptPreviewText = '';
        aiPromptPreviewVisible = false;
        upsertScreeningResult(data);
        if (data.poses?.length > 0) {
            renderer.setDockedPose(data.poses[0], { focusPocket: !hadPreviousDock || Boolean(customGridBox) });
        }
        updateLigandControlVisibility();
        setReceptorStatus(null);
        syncUrlState({ replace: false });
    } catch (err) {
        activeDockNotice = { text: err.message || t('dockFailed'), isError: true };
        setReceptorStatus(activeDockNotice.text, { isError: true });
    } finally {
        isDocking = false;
        pendingDockTitleLabel = null;
        updateDocumentTitle();
        if (activeProteinData && currentViewKind === 'protein') {
            renderProteinRightPanel(activeProteinData);
        }
    }
}

// --- Batch Virtual Screening & Ranked Comparison Leaderboard ---

function upsertScreeningResult(dockData) {
    if (!dockData || !dockData.poses?.length) return;
    const bestScore = dockData.poses[0].score;
    const entry = {
        ...dockData,
        bestScore,
    };
    const filtered = screeningResults.filter((r) => r.ligandSmiles !== entry.ligandSmiles);
    screeningResults = [...filtered, entry].sort((a, b) => a.bestScore - b.bestScore);
    screeningResults.forEach((r, idx) => { r.screenRank = idx + 1; });
    renderScreeningLeaderboard();
}

function selectScreenedLigand(entry) {
    if (!entry || !entry.poses?.length || !activeProteinData) return;
    activeDockResult = entry;
    activeDockPoseIdx = 0;
    activeAiError = null;
    aiPromptPreviewText = '';
    aiPromptPreviewVisible = false;
    renderer.setDockedPose(entry.poses[0], { focusPocket: false });
    updateLigandControlVisibility();
    renderScreeningLeaderboard();
    renderProteinRightPanel(activeProteinData);
    syncUrlState({ replace: false });
}

function renderScreeningLeaderboard() {
    if (currentViewKind !== 'protein' || screeningResults.length === 0) {
        screeningPanel.style.display = 'none';
        return;
    }

    screeningPanel.style.display = 'flex';
    if (saveDockProfileBtn) {
        saveDockProfileBtn.disabled = isGuestMode();
        saveDockProfileBtn.title = isGuestMode() ? t('saveProfileGuestDisabled') : t('saveProfileTitle');
    }
    screeningCountBadge.textContent = screeningResults.length === 1
        ? t('hitsSingular', { count: 1 })
        : t('hitsPlural', { count: screeningResults.length });
    screeningList.innerHTML = '';

    // Scale relative bar lengths against best (most negative) score
    const scores = screeningResults.map((r) => r.bestScore);
    const best = Math.min(...scores);
    const worst = Math.max(...scores);

    for (const item of screeningResults) {
        const pose0 = item.poses?.[0];
        const counts = pose0?.counts || { hbond: 0, saltBridge: 0, hydrophobic: 0 };
        const isActive = activeDockResult && activeDockResult.ligandSmiles === item.ligandSmiles;

        let barPct = 85;
        if (best < 0) {
            if (Math.abs(worst - best) < 0.01) {
                barPct = 100;
            } else {
                // Most negative score -> 100%, weaker -> proportional down to 18%
                barPct = Math.max(18, Math.min(100, Math.round((item.bestScore / best) * 100)));
            }
        }

        const row = document.createElement('button');
        row.type = 'button';
        row.className = `screening-row${isActive ? ' active' : ''}`;
        row.title = `#${item.screenRank} ${item.ligandName} (${item.bestScore.toFixed(2)} ${pose0?.unit || 'kcal/mol'})`;

        const rankCls = item.screenRank <= 3 ? ` rank-${item.screenRank}` : '';
        const topRes = (pose0?.contactResidues || []).slice(0, 2).map((r) => r.residueLabel).join(', ');

        row.innerHTML = `
            <div class="screening-row-top">
                <div class="screening-name-wrap">
                    <span class="screening-rank${rankCls}">#${item.screenRank}</span>
                    <span class="screening-ligand-name">${escapeHtml(item.ligandName)}</span>
                </div>
                <span class="screening-score">${item.bestScore.toFixed(2)}</span>
            </div>
            <div class="screening-bar-track">
                <div class="screening-bar-fill${rankCls}" style="width:${barPct}%"></div>
            </div>
            <div class="screening-row-sub">
                <span>H:${counts.hbond} S:${counts.saltBridge} π:${counts.piStacking || 0} Φ:${counts.hydrophobic}</span>
                <span>${escapeHtml(topRes || 'pocket')}</span>
            </div>
        `;

        row.addEventListener('click', () => selectScreenedLigand(item));
        screeningList.appendChild(row);
    }
}

async function runBatchScreeningRequest(rawText) {
    if (!activeProteinData || isDocking) return;

    const entries = String(rawText || '')
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

    if (entries.length === 0) {
        setReceptorStatus(t('batchEmptyErr'), { isError: true });
        return;
    }

    // Match against SQLite history first so known entries skip network resolution
    const items = entries.slice(0, 20).map((q) => {
        const hit = historyItems.find(
            (h) => (h.iupacName && h.iupacName.toLowerCase() === q.toLowerCase()) ||
                   (h.name && h.name.toLowerCase() === q.toLowerCase()) ||
                   h.smiles === q
        );
        if (hit) {
            return { smiles: hit.smiles, ligandName: hit.iupacName || hit.name || hit.smiles };
        }
        return { query: q };
    });

    isDocking = true;
    activeDockNotice = null;
    setReceptorStatus(t('runningBatch', { count: items.length }));
    renderProteinDockingTab(activeProteinData);

    try {
        const data = await submitAndPollDockJob(
            {
                kind: 'batch',
                items,
                seqHash: activeProteinData.seqHash,
                centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
                isAlphaFold: Boolean(activeProteinData.structure?.hasPlddt),
                fallbackStructure: activeProteinData.structure || null,
                gridBox: customGridBox ? { ...customGridBox } : null,
            },
            `${t('batchTitle')} (${items.length})`
        );

        if (!data?.results || data.results.length === 0) {
            throw new Error(t('batchNoneErr'));
        }

        // Merge all batch results into the ranked comparison leaderboard
        for (const r of data.results) {
            upsertScreeningResult(r);
        }

        // Display the #1 top-ranked hit immediately in 3D
        const topHit = screeningResults[0];
        activeDockResult = topHit;
        activeDockPoseIdx = 0;
        aiPromptPreviewText = '';
        aiPromptPreviewVisible = false;
        if (topHit?.poses?.length > 0) {
            renderer.setDockedPose(topHit.poses[0], { focusPocket: true });
        }
        updateLigandControlVisibility();
        updateDocumentTitle();
        syncUrlState({ replace: false });

        if (data.errors && data.errors.length > 0) {
            const failedList = data.errors.map((e) => e.query).join(', ');
            activeDockNotice = { text: t('batchPartial', { ok: data.succeeded, total: data.totalRequested, ms: data.elapsedMs, failed: failedList }), isError: false };
        } else {
            activeDockNotice = { text: t('batchComplete', { count: data.succeeded, ms: data.elapsedMs }), isError: false };
        }
    } catch (err) {
        activeDockNotice = { text: err.message || t('batchFailed'), isError: true };
    } finally {
        isDocking = false;
        if (activeProteinData && currentViewKind === 'protein') {
            renderScreeningLeaderboard();
            renderProteinRightPanel(activeProteinData);
        }
    }
}

function exportScreeningCSV() {
    if (screeningResults.length === 0) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
        ['Rank', 'Ligand', 'SMILES', 'BestScore', 'Unit', 'HBonds', 'SaltBridges', 'Hydrophobic', 'TopResidues', 'Engine', 'Pocket'].join(','),
    ];
    for (const r of screeningResults) {
        const p0 = r.poses?.[0];
        const c = p0?.counts || { hbond: 0, saltBridge: 0, hydrophobic: 0 };
        const topRes = (p0?.contactResidues || []).slice(0, 5).map((x) => x.residueLabel).join('; ');
        rows.push([
            r.screenRank,
            esc(r.ligandName),
            esc(r.ligandSmiles),
            r.bestScore.toFixed(2),
            esc(p0?.unit || 'kcal/mol'),
            c.hbond,
            c.saltBridge,
            c.hydrophobic,
            esc(topRes),
            esc(r.engine),
            esc(r.pocket?.source || ''),
        ].join(','));
    }
    const slug = makeSafeFileSlug(activeProteinData?.pdbId || activeProteinData?.name, 'protein');
    triggerFileDownload(rows.join('\n') + '\n', `${slug}-virtual-screening.csv`, 'text/csv;charset=utf-8');
}

// --- Gemini AI Summary Tab ---

function getStoredUserGeminiKey() {
    try {
        return (localStorage.getItem(GEMINI_USER_KEY_STORAGE) || '').trim();
    } catch {
        return '';
    }
}

function setStoredUserGeminiKey(rawKey) {
    const clean = String(rawKey || '').trim();
    try {
        if (clean) {
            localStorage.setItem(GEMINI_USER_KEY_STORAGE, clean);
        } else {
            localStorage.removeItem(GEMINI_USER_KEY_STORAGE);
        }
    } catch {
        // Ignore storage quota / private mode error
    }
    return clean;
}

function buildGeminiAuthHeaders(extra = {}, { skipIfWhitelisted = false } = {}) {
    const headers = { ...extra };
    if (skipIfWhitelisted && geminiWhitelisted && geminiCanUseServerKey) {
        return headers;
    }
    const userKey = getStoredUserGeminiKey();
    if (userKey) {
        headers['X-Gemini-Api-Key'] = userKey;
    }
    return headers;
}

async function fetchGeminiModelsConfig() {
    try {
        const res = await fetch('/api/ai/models', {
            cache: 'no-store',
            headers: buildGeminiAuthHeaders(),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.models) && data.models.length > 0) {
            geminiModels = data.models;
        }
        geminiKeyConfigured = Boolean(data.configured);
        geminiKeySource = data.keySource || (data.configured ? 'server' : 'none');
        geminiWhitelisted = Boolean(data.whitelisted);
        geminiCanUseServerKey = Boolean(data.canUseServerKey);
        if (data.defaultModel && !geminiModels.some((m) => m.id === selectedGeminiModel)) {
            selectedGeminiModel = data.defaultModel;
        }
    } catch {
        // Ignore config check error
    }
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatInlineMarkdown(escaped) {
    return escaped
        .replace(/\$([^$\n]+?)\$/g, '$1')
        .replace(/\\(?:text|mathrm|ce)\{([^{}]*)\}/g, '$1')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function renderSafeMarkdown(mdText) {
    const lines = String(mdText || '').split(/\r?\n/);
    let html = '';
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
        if (inUl) { html += '</ul>'; inUl = false; }
        if (inOl) { html += '</ol>'; inOl = false; }
    };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            closeLists();
            continue;
        }
        const hMatch = line.match(/^#{1,4}\s+(.+)$/);
        if (hMatch) {
            closeLists();
            html += `<h4>${formatInlineMarkdown(escapeHtml(hMatch[1]))}</h4>`;
            continue;
        }
        const ulMatch = line.match(/^[-*•]\s+(.+)$/);
        if (ulMatch) {
            if (inOl) { html += '</ol>'; inOl = false; }
            if (!inUl) { html += '<ul>'; inUl = true; }
            html += `<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`;
            continue;
        }
        const olMatch = line.match(/^\d+\.\s+(.+)$/);
        if (olMatch) {
            if (inUl) { html += '</ul>'; inUl = false; }
            if (!inOl) { html += '<ol>'; inOl = true; }
            html += `<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`;
            continue;
        }
        closeLists();
        html += `<p>${formatInlineMarkdown(escapeHtml(line))}</p>`;
    }
    closeLists();
    return html;
}

function buildSummaryRequestPayload(protein, dockRes, pose) {
    let ligFormula = null;
    let ligMw = null;
    try {
        const info = computeMoleculeInfo(parseSMILES(dockRes.ligandSmiles));
        ligFormula = info.formulaPretty;
        ligMw = Number(info.molecularWeight.toFixed(2));
    } catch {
        // Optional
    }

    return {
        model: selectedGeminiModel,
        lang: getLanguage(),
        protein: {
            name: protein.name,
            uniprotId: protein.uniprotId,
            pdbId: protein.pdbId,
            gene: protein.gene,
            organism: protein.organism,
            length: protein.stats?.length,
            source: protein.source,
            meanPlddt: protein.structure?.meanPlddt ?? null,
        },
        ligand: {
            name: dockRes.ligandName,
            smiles: dockRes.ligandSmiles,
            formula: ligFormula,
            molecularWeight: ligMw,
        },
        docking: {
            engine: dockRes.engine,
            pocketSource: dockRes.pocket?.source,
        },
        pose: {
            rank: pose.rank,
            score: pose.score,
            unit: pose.unit,
            counts: pose.counts,
            interactions: pose.interactions,
            contactResidues: pose.contactResidues,
        },
    };
}

function getSummaryCacheKey(protein, dockRes, pose, model) {
    return `${protein?.seqHash || ''}:${dockRes?.ligandSmiles || ''}:pose${pose?.rank || 1}:${model}:${getLanguage()}`;
}

function renderProteinSummaryTab(protein) {
    rightPanelTitle.textContent = t('aiInteractionSummary');
    if (!isSummarizingAI) {
        if (activeAiError) {
            setReceptorStatus(activeAiError, { isError: true });
        } else {
            setReceptorStatus(null);
        }
    }

    receptorList.innerHTML = '';
    const section = document.createElement('div');
    section.className = 'ai-section';

    // 0. User Gemini API Key Card (hidden automatically when passphrase is in `whitelist`)
    if (!geminiWhitelisted) {
        const userKeyCard = document.createElement('div');
        userKeyCard.className = 'ai-config-card';

        const storedUserKey = getStoredUserGeminiKey();
        const effectiveReady = Boolean(storedUserKey);
        const badgeText = storedUserKey ? t('aiUserKeyBadgeUser') : t('aiUserKeyBadgeMissing');

        const ukHeader = document.createElement('div');
        ukHeader.className = 'ai-model-row';
        const ukLbl = document.createElement('span');
        ukLbl.className = 'dock-sub-title';
        ukLbl.textContent = t('aiUserKeyTitle');
        const ukBadge = document.createElement('span');
        ukBadge.className = 'ai-key-badge';
        ukBadge.innerHTML = `<span class="ai-key-dot${effectiveReady ? '' : ' missing'}"></span><span>${escapeHtml(badgeText)}</span>`;
        ukHeader.appendChild(ukLbl);
        ukHeader.appendChild(ukBadge);
        userKeyCard.appendChild(ukHeader);

        const ukRow = document.createElement('form');
        ukRow.className = 'ai-user-key-row';
        ukRow.autocomplete = 'off';

        const ukWrap = document.createElement('div');
        ukWrap.className = 'ai-user-key-input-wrap';

        const ukInput = document.createElement('input');
        ukInput.type = 'password';
        ukInput.className = 'ai-user-key-input';
        ukInput.spellcheck = false;
        ukInput.autocomplete = 'off';
        ukInput.placeholder = t('aiUserKeyPlaceholder');
        ukInput.value = storedUserKey;
        ukInput.disabled = isSummarizingAI;

        const ukToggle = document.createElement('button');
        ukToggle.type = 'button';
        ukToggle.className = 'ai-user-key-toggle';
        ukToggle.setAttribute('aria-label', 'Show or hide API key');
        ukToggle.setAttribute('aria-pressed', 'false');
        ukToggle.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>
        `;
        ukToggle.addEventListener('click', () => {
            const show = ukInput.type === 'password';
            ukInput.type = show ? 'text' : 'password';
            ukToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
        });

        ukWrap.appendChild(ukInput);
        ukWrap.appendChild(ukToggle);
        ukRow.appendChild(ukWrap);

        const ukSaveBtn = document.createElement('button');
        ukSaveBtn.type = 'submit';
        ukSaveBtn.className = 'ai-user-key-btn';
        ukSaveBtn.textContent = t('aiUserKeySave');
        ukSaveBtn.disabled = isSummarizingAI;
        ukRow.appendChild(ukSaveBtn);

        if (storedUserKey) {
            const ukClearBtn = document.createElement('button');
            ukClearBtn.type = 'button';
            ukClearBtn.className = 'ai-user-key-btn clear';
            ukClearBtn.textContent = t('aiUserKeyClear');
            ukClearBtn.disabled = isSummarizingAI;
            ukClearBtn.addEventListener('click', async () => {
                setStoredUserGeminiKey('');
                activeAiError = null;
                await fetchGeminiModelsConfig();
                if (activeProteinData && currentViewKind === 'protein') {
                    renderProteinSummaryTab(activeProteinData);
                }
            });
            ukRow.appendChild(ukClearBtn);
        }

        ukRow.addEventListener('submit', async (e) => {
            e.preventDefault();
            const saved = setStoredUserGeminiKey(ukInput.value);
            activeAiError = null;
            await fetchGeminiModelsConfig();
            if (saved) {
                setReceptorStatus(t('aiUserKeySavedNotice'));
            }
            if (activeProteinData && currentViewKind === 'protein') {
                renderProteinSummaryTab(activeProteinData);
            }
        });

        userKeyCard.appendChild(ukRow);

        const ukNote = document.createElement('div');
        ukNote.className = 'ai-user-key-note';
        ukNote.innerHTML = escapeHtml(t('aiUserKeyPrivacyNote')).replace(
            /&quot;pentamine_gemini_api_key&quot;/g,
            '<code>pentamine_gemini_api_key</code>'
        );
        userKeyCard.appendChild(ukNote);

        section.appendChild(userKeyCard);
    }

    // 1. Model Selector Card
    const configCard = document.createElement('div');
    configCard.className = 'ai-config-card';

    const labelRow = document.createElement('div');
    labelRow.className = 'ai-model-row';
    const lbl = document.createElement('span');
    lbl.className = 'dock-sub-title';
    lbl.textContent = t('geminiModel');
    labelRow.appendChild(lbl);
    if (geminiWhitelisted) {
        const keyBadge = document.createElement('span');
        keyBadge.className = 'ai-key-badge';
        keyBadge.innerHTML = `<span class="ai-key-dot${geminiCanUseServerKey ? '' : ' missing'}"></span><span>${escapeHtml(geminiCanUseServerKey ? t('aiUserKeyBadgeWhitelist') : t('envKeyMissing'))}</span>`;
        labelRow.appendChild(keyBadge);
    }
    configCard.appendChild(labelRow);

    const select = document.createElement('select');
    select.className = 'ai-model-select';
    select.disabled = isSummarizingAI;
    for (const m of geminiModels) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.label || m.id;
        if (m.id === selectedGeminiModel) opt.selected = true;
        select.appendChild(opt);
    }
    select.addEventListener('change', () => {
        selectedGeminiModel = select.value;
        activeAiError = null;
        renderProteinSummaryTab(protein);
    });
    configCard.appendChild(select);
    section.appendChild(configCard);

    // 2. Require an active docked pose first
    if (!activeDockResult || !activeDockResult.poses?.length) {
        const empty = document.createElement('div');
        empty.className = 'ai-empty-state';
        empty.textContent = t('aiEmptyState');
        section.appendChild(empty);

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'ai-secondary-btn';
        goBtn.textContent = t('goToDocking');
        goBtn.addEventListener('click', () => {
            activeProteinTab = 'docking';
            renderProteinRightPanel(protein);
        });
        section.appendChild(goBtn);

        receptorList.appendChild(section);
        rightPanelFooter.innerHTML = `<span>${t('aiFooterLeft')}</span><span>${t('aiFooterEnv')}</span>`;
        return;
    }

    const activePose = activeDockResult.poses[activeDockPoseIdx] || activeDockResult.poses[0];
    const counts = activePose.counts || { hbond: 0, saltBridge: 0, hydrophobic: 0 };

    // 3. Active Pose Context Pills
    const ctxPills = document.createElement('div');
    ctxPills.className = 'protein-seq-summary';
    ctxPills.innerHTML = `
        <span class="protein-meta-pill">${escapeHtml(activeDockResult.ligandName)}</span>
        <span class="protein-meta-pill">Pose #${activePose.rank} (${activePose.score.toFixed(2)})</span>
        <span class="protein-meta-pill">H:${counts.hbond} S:${counts.saltBridge} π:${counts.piStacking || 0} Φ:${counts.hydrophobic}</span>
    `;
    section.appendChild(ctxPills);

    // 4. Generate & Preview Prompt Buttons
    const cacheKey = getSummaryCacheKey(protein, activeDockResult, activePose, selectedGeminiModel);
    const cachedSummary = aiSummaryCache.get(cacheKey);

    const btnRow = document.createElement('div');
    btnRow.className = 'ai-btn-row';

    const genBtn = document.createElement('button');
    genBtn.type = 'button';
    genBtn.className = 'ai-generate-btn';
    genBtn.disabled = isSummarizingAI;
    genBtn.textContent = isSummarizingAI
        ? t('analyzingGemini')
        : (cachedSummary ? t('regenerateSummary') : t('generateAiSummary'));
    genBtn.addEventListener('click', () => runGeminiSummary(protein, activeDockResult, activePose));

    const promptBtn = document.createElement('button');
    promptBtn.type = 'button';
    promptBtn.className = 'ai-secondary-btn';
    promptBtn.textContent = aiPromptPreviewVisible ? t('hidePrompt') : t('showPrompt');
    promptBtn.title = 'Inspect the pre-built prompt sent to Gemini';
    promptBtn.addEventListener('click', () => togglePromptPreview(protein, activeDockResult, activePose));

    btnRow.appendChild(genBtn);
    btnRow.appendChild(promptBtn);
    section.appendChild(btnRow);

    // 5. Optional Prompt Preview Box
    if (aiPromptPreviewVisible && aiPromptPreviewText) {
        const promptBox = document.createElement('pre');
        promptBox.className = 'ai-prompt-box';
        promptBox.textContent = aiPromptPreviewText;
        section.appendChild(promptBox);
    }

    // 6. Rendered Gemini Summary Card
    if (cachedSummary) {
        const sumCard = document.createElement('div');
        sumCard.className = 'ai-summary-card';

        const meta = document.createElement('div');
        meta.className = 'ai-summary-meta';
        const tok = cachedSummary.usage?.totalTokenCount
            ? `${cachedSummary.usage.totalTokenCount} tokens`
            : 'Gemini API';
        meta.innerHTML = `<span>${escapeHtml(cachedSummary.model)}</span><span>${tok}</span>`;
        sumCard.appendChild(meta);

        const mdDiv = document.createElement('div');
        mdDiv.className = 'ai-markdown';
        mdDiv.innerHTML = renderSafeMarkdown(cachedSummary.summary);
        sumCard.appendChild(mdDiv);

        section.appendChild(sumCard);
    }

    receptorList.appendChild(section);
    rightPanelFooter.innerHTML = `<span>${t('aiFooterLeft')}</span><span>${t('aiFooterRight')}</span>`;
}

async function togglePromptPreview(protein, dockRes, pose) {
    if (aiPromptPreviewVisible) {
        aiPromptPreviewVisible = false;
        renderProteinSummaryTab(protein);
        return;
    }

    try {
        const payload = buildSummaryRequestPayload(protein, dockRes, pose);
        const res = await fetch('/api/dock/summary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, previewOnly: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 404 && !data.error) {
            setReceptorStatus('Route /api/dock/summary not found — please restart npm start (or use npm run dev).', { isError: true });
            return;
        }
        if (res.ok && data.prompt) {
            aiPromptPreviewText = data.prompt;
            aiPromptPreviewVisible = true;
            renderProteinSummaryTab(protein);
        } else {
            setReceptorStatus(data.error || `Unable to preview prompt (HTTP ${res.status})`, { isError: true });
        }
    } catch {
        setReceptorStatus('Unable to preview prompt', { isError: true });
    }
}

async function runGeminiSummary(protein, dockRes, pose) {
    if (isSummarizingAI) return;

    isSummarizingAI = true;
    activeAiError = null;
    setReceptorStatus(t('sendingToGemini', { model: selectedGeminiModel }));
    renderProteinSummaryTab(protein);

    try {
        const payload = buildSummaryRequestPayload(protein, dockRes, pose);
        const res = await fetch('/api/dock/summary', {
            method: 'POST',
            headers: buildGeminiAuthHeaders({ 'Content-Type': 'application/json' }, { skipIfWhitelisted: true }),
            body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 404 && !data.error) {
            throw new Error('Route /api/dock/summary not found — please restart npm start (or run npm run dev) to load the latest Express routes.');
        }
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        geminiKeyConfigured = true;
        activeAiError = null;
        const cacheKey = getSummaryCacheKey(protein, dockRes, pose, selectedGeminiModel);
        aiSummaryCache.set(cacheKey, data);
        if (data.prompt) aiPromptPreviewText = data.prompt;
        setReceptorStatus(null);
    } catch (err) {
        activeAiError = err.message || 'Failed to generate AI summary';
        setReceptorStatus(activeAiError, { isError: true });
    } finally {
        isSummarizingAI = false;
        if (activeProteinData && currentViewKind === 'protein') {
            renderProteinRightPanel(activeProteinData);
        }
    }
}

async function loadProteinFASTA(fastaText, { recordIndex = 0, forceRefresh = false } = {}) {
    fastaModalError.classList.remove('visible');
    submitFastaBtn.disabled = true;
    submitFastaBtn.innerHTML = '<span>Loading 3D Structure...</span>';
    refreshReceptorsBtn.disabled = true;

    try {
        const res = await fetch('/api/fasta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fasta: fastaText, recordIndex, refresh: forceRefresh }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        applyImportedProtein(data, fastaText);
        closeFastaModal();
    } catch (err) {
        if (fastaModalBackdrop.classList.contains('open')) {
            showFastaModalError(err.message || 'Unable to import structure');
        } else {
            showError(err.message || 'Unable to load protein structure');
        }
    } finally {
        submitFastaBtn.disabled = false;
        submitFastaBtn.innerHTML = '<span>Load 3D Structure</span>';
        refreshReceptorsBtn.disabled = false;
    }
}

function applyImportedProtein(data, rawFastaText = null, { skipUrlSync = false, replaceUrl = false } = {}) {
    if (receptorAbortController) {
        receptorAbortController.abort();
    }
    activeFastaText = rawFastaText;
    activeFastaIndex = data.selectedIndex || 0;
    activeMolecule3D = null;
    activeMoleculeMeta = null;
    activeSmiles = null;
    activeAiError = null;
    aiPromptPreviewText = '';
    aiPromptPreviewVisible = false;
    resetCustomGridBoxState();
    gridBoxExpanded = false;
    renderHistoryPills();

    const chosenScheme = renderer.setProtein(data, true);
    currentProteinColor = chosenScheme;
    colorButtons.forEach((b) => b.classList.toggle('active', b.dataset.color === chosenScheme));
    updateProteinInfoPanel(data);

    // If an imported .pdb contained a docked ligand complex, restore the full docked complex!
    screeningResults = [];
    if (data.restoredDocking && data.restoredDocking.poses?.length > 0) {
        activeDockResult = data.restoredDocking;
        activeDockPoseIdx = 0;
        activeProteinTab = 'docking';
        upsertScreeningResult(data.restoredDocking);
        renderer.setDockedPose(data.restoredDocking.poses[0], { focusPocket: true });
    } else {
        activeDockResult = null;
        activeDockPoseIdx = 0;
        activeProteinTab = 'docking';
        renderScreeningLeaderboard();
    }

    updateLigandControlVisibility();
    isShowingDefaultLanding = false;
    updateDocumentTitle();
    setReceptorPanelCollapsed(false);
    renderProteinRightPanel(data);
    if (!skipUrlSync) {
        syncUrlState({ replace: replaceUrl });
    }
}

function applyImportedMolecule(data) {
    const molecule3D = data.molecule;
    const info = computeMoleculeInfo(molecule3D);
    const displayName = data.iupacName || data.name || 'Imported Molecule';

    activeSmiles = data.smiles || null;
    activeMolecule3D = molecule3D;
    activeMoleculeMeta = {
        iupacName: displayName,
        name: data.name || displayName,
        smiles: data.smiles || '',
        formula: info.formulaPretty,
        molecularWeight: Number(info.molecularWeight.toFixed(2)),
    };
    activeProteinData = null;
    activeDockResult = null;
    isShowingDefaultLanding = false;
    updateDocumentTitle();
    screeningResults = [];
    renderScreeningLeaderboard();
    iupacInput.value = displayName;

    renderer.setMolecule(molecule3D, true);
    updateInfoPanel(molecule3D, info, {
        iupacName: displayName,
        name: data.name,
        source: 'Imported File',
    });

    if (data.smiles) {
        resetReceptorPanelForNewMolecule();
    } else {
        resetReceptorPanelForNewMolecule();
        receptorMatchBadge.textContent = '0/10';
        receptorChemblLink.style.display = 'none';
        receptorSourceText.textContent = t('importedCoords');
        receptorList.innerHTML = '';
        setReceptorStatus(t('importedNoSmiles'));
    }
    renderHistoryPills();
    syncUrlState({ replace: false });
}

async function importStructureUnified(content, filename = '') {
    fastaModalError.classList.remove('visible');
    submitFastaBtn.disabled = true;
    submitFastaBtn.innerHTML = '<span>Importing...</span>';
    refreshReceptorsBtn.disabled = true;

    try {
        const res = await fetch('/api/import/structure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content, filename }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        if (data.kind === 'molecule') {
            applyImportedMolecule(data);
            if (data.smiles) fetchHistory();
        } else {
            const isFasta = /\.(fasta|fa|faa|fna)$/i.test(filename) || content.trim().startsWith('>');
            applyImportedProtein(data, isFasta ? content : null);
        }
        closeFastaModal();
    } catch (err) {
        showFastaModalError(err.message || 'Unable to import structure file');
    } finally {
        submitFastaBtn.disabled = false;
        submitFastaBtn.innerHTML = '<span>Load 3D Structure</span>';
        refreshReceptorsBtn.disabled = false;
    }
}

// --- Structure Export (.sdf, .pdb, .fasta) ---

function makeSafeFileSlug(str, fallback = 'pentamine') {
    const slug = String(str || fallback)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    return slug || fallback;
}

function triggerFileDownload(content, filename, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportFromEndpoint(endpoint, body, filename, mime) {
    clearError();
    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `Export failed (HTTP ${res.status})`);
        }
        const text = await res.text();
        triggerFileDownload(text, filename, mime);
    } catch (err) {
        showError(err.message || 'Unable to export structure file');
    }
}

function closeExportMenu() {
    exportMenu.classList.remove('open');
    exportMenu.setAttribute('aria-hidden', 'true');
    exportMenuBtn.setAttribute('aria-expanded', 'false');
}

// --- Database Library Modal (Molecules & Proteins Folders) ---

function setLibraryStatus(message, { isError = false, isSuccess = false } = {}) {
    if (!libraryStatus) return;
    if (!message) {
        libraryStatus.style.display = 'none';
        libraryStatus.textContent = '';
        libraryStatus.classList.remove('error', 'success');
        return;
    }
    libraryStatus.style.display = 'block';
    libraryStatus.textContent = message;
    libraryStatus.classList.toggle('error', isError);
    libraryStatus.classList.toggle('success', isSuccess && !isError);
}

function closeLibraryModal() {
    if (!libraryModalBackdrop) return;
    libraryModalBackdrop.classList.remove('open');
    libraryModalBackdrop.setAttribute('aria-hidden', 'true');
}

async function openLibraryModal() {
    if (!libraryModalBackdrop) return;
    closeExportMenu();
    closeFastaModal();
    closeSaveProfileModal();
    if (isGuestMode() && (libraryActiveFolder === 'molecules' || libraryActiveFolder === 'profiles')) {
        libraryActiveFolder = 'proteins';
    }
    libraryModalBackdrop.classList.add('open');
    libraryModalBackdrop.setAttribute('aria-hidden', 'false');
    await fetchLibraryData();
}

async function fetchLibraryData() {
    if (!libraryItemsGrid) return;
    libraryLoading = true;
    setLibraryStatus(t('libraryLoading'));
    renderLibraryModal();

    try {
        const res = await fetch('/api/library?limit=100', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        libraryMolecules = Array.isArray(data.molecules) ? data.molecules : [];
        libraryProteins = Array.isArray(data.proteins) ? data.proteins : [];
        libraryProfiles = Array.isArray(data.profiles) ? data.profiles : [];

        // Keep top history strip synced with freshest DB molecules
        historyItems = libraryMolecules;
        historyApiAvailable = true;
        renderHistoryPills();
        setLibraryStatus(null);
    } catch (err) {
        setLibraryStatus(err.message || t('libraryLoadError'), { isError: true });
    } finally {
        libraryLoading = false;
        renderLibraryModal();
    }
}

// --- Save / Load / Rename / Delete Docking Profiles ---

function setSaveProfileError(msg) {
    if (!saveProfileError) return;
    if (!msg) {
        saveProfileError.textContent = '';
        saveProfileError.style.display = 'none';
        return;
    }
    saveProfileError.textContent = msg;
    saveProfileError.style.display = 'block';
}

function closeSaveProfileModal() {
    if (!saveProfileModalBackdrop) return;
    saveProfileModalBackdrop.classList.remove('open');
    saveProfileModalBackdrop.setAttribute('aria-hidden', 'true');
    setSaveProfileError(null);
}

function openSaveProfileModal() {
    if (isGuestMode()) {
        openWorkspaceModal({ forceRequired: false });
        return;
    }
    if (!saveProfileModalBackdrop || currentViewKind !== 'protein' || !activeProteinData || screeningResults.length === 0) {
        return;
    }
    closeExportMenu();
    closeLibraryModal();
    setSaveProfileError(null);

    const protName = activeProteinData.name || activeProteinData.pdbId || activeProteinData.uniprotId || 'Protein';
    const topHit = screeningResults[0];
    const topName = topHit?.ligandName || topHit?.ligandSmiles || 'Ligand';
    const count = screeningResults.length;
    const defaultName = count === 1
        ? `${topName} & ${protName}`
        : `${protName} (${count} ligands · #1 ${topName})`;

    if (saveProfileNameInput) {
        saveProfileNameInput.value = defaultName.slice(0, 180);
    }

    if (saveProfilePreview) {
        const bestScoreTxt = Number.isFinite(Number(topHit?.bestScore))
            ? `${Number(topHit.bestScore).toFixed(2)} ${topHit?.poses?.[0]?.unit || 'kcal/mol'}`
            : '—';
        const topList = screeningResults
            .slice(0, 5)
            .map((r, i) => `#${i + 1} ${r.ligandName || r.ligandSmiles} (${Number(r.bestScore).toFixed(2)})`)
            .join(' · ');
        const moreTxt = screeningResults.length > 5 ? ` +${screeningResults.length - 5}` : '';
        const countLabel = count === 1 ? t('profileLigandCountOne') : t('profileLigandCount', { count });
        saveProfilePreview.innerHTML = `
            <div class="save-profile-preview-title">${escapeHtml(protName)}</div>
            <div class="save-profile-preview-meta">${escapeHtml(countLabel)} · Best: ${escapeHtml(bestScoreTxt)}${topHit?.engine ? ` · ${escapeHtml(topHit.engine)}` : ''}</div>
            <div class="save-profile-preview-meta">${escapeHtml(topList + moreTxt)}</div>
        `;
    }

    saveProfileModalBackdrop.classList.add('open');
    saveProfileModalBackdrop.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
        saveProfileNameInput?.focus();
        saveProfileNameInput?.select();
    }, 30);
}

async function submitSaveProfileForm(e) {
    e?.preventDefault();
    if (isSavingProfile || isGuestMode()) return;
    if (currentViewKind !== 'protein' || !activeProteinData || screeningResults.length === 0) return;

    const name = (saveProfileNameInput?.value || '').trim();
    if (!name) {
        setSaveProfileError(t('saveProfileNameRequired'));
        saveProfileNameInput?.focus();
        return;
    }

    isSavingProfile = true;
    setSaveProfileError(null);
    if (confirmSaveProfileBtn) {
        confirmSaveProfileBtn.disabled = true;
        confirmSaveProfileBtn.textContent = t('saveProfileSaving');
    }

    try {
        const payload = {
            proteinSeqHash: activeProteinData.seqHash,
            proteinName: activeProteinData.name || activeProteinData.pdbId || activeProteinData.uniprotId || 'Protein',
            activeLigandSmiles: activeDockResult?.ligandSmiles || screeningResults[0]?.ligandSmiles || null,
            activePoseIdx: activeDockPoseIdx || 0,
            proteinColor: currentProteinColor,
            mode: currentDisplayMode,
            ligandMode: currentLigandMode,
            showLabels,
            customGridBox: customGridBox ? { ...customGridBox } : null,
            screeningResults: screeningResults.slice(0, 30),
        };

        const res = await fetch('/api/library/profiles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name,
                proteinSeqHash: activeProteinData.seqHash,
                proteinName: payload.proteinName,
                proteinPdbId: activeProteinData.pdbId || null,
                proteinUniprotId: activeProteinData.uniprotId || null,
                payload,
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || t('saveProfileFailed'));
        }
        if (data.profile) {
            activeLoadedProfileId = data.profile.id;
            libraryProfiles = [data.profile, ...libraryProfiles.filter((p) => p.id !== data.profile.id)];
        }
        closeSaveProfileModal();
        activeDockNotice = { text: t('saveProfileSaved', { name }), isError: false };
        if (activeProteinData && currentViewKind === 'protein') {
            renderProteinDockingTab(activeProteinData);
        }
    } catch (err) {
        setSaveProfileError(err?.message || t('saveProfileFailed'));
    } finally {
        isSavingProfile = false;
        if (confirmSaveProfileBtn) {
            confirmSaveProfileBtn.disabled = false;
            confirmSaveProfileBtn.textContent = t('saveProfileConfirmBtn');
        }
    }
}

async function loadDockingProfileFromLibrary(item) {
    if (!item?.id || isGuestMode()) return;
    setLibraryStatus(t('libraryLoadingProfile'));
    try {
        const res = await fetch(`/api/library/profiles/${item.id}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        const { profile, protein } = data;
        if (!protein) {
            throw new Error(t('libraryProfileMissingProtein'));
        }
        const saved = profile?.payload || {};
        const savedResults = Array.isArray(saved.screeningResults) ? saved.screeningResults : [];

        setLibraryStatus(null);
        closeLibraryModal();

        const rawFasta = protein.sequence
            ? `${protein.header?.startsWith('>') ? protein.header : `>${protein.header || protein.name || 'Protein'}`}\n${protein.sequence}`
            : null;
        applyImportedProtein(protein, rawFasta, { skipUrlSync: true });

        // Restore saved display preferences & custom grid box if present
        if (saved.proteinColor) {
            currentProteinColor = saved.proteinColor;
            colorButtons.forEach((b) => b.classList.toggle('active', b.dataset.color === saved.proteinColor));
            renderer.setProteinColorScheme(saved.proteinColor);
        }
        if (saved.mode) {
            currentDisplayMode = saved.mode;
            modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === saved.mode));
            renderer.setDisplayMode(saved.mode);
        }
        if (saved.ligandMode) {
            currentLigandMode = saved.ligandMode;
            ligandModeButtons.forEach((b) => b.classList.toggle('active', b.dataset.ligandMode === saved.ligandMode));
            renderer.setLigandDisplayMode(saved.ligandMode);
        }
        if (typeof saved.showLabels === 'boolean' && saved.showLabels !== showLabels) {
            showLabels = saved.showLabels;
            toggleLabelsBtn.classList.toggle('active', showLabels);
            renderer.setShowLabels(showLabels);
        }
        if (saved.customGridBox?.center) {
            customGridBox = { ...saved.customGridBox };
            gridBoxResiduesDraft = Array.isArray(saved.customGridBox.residues)
                ? saved.customGridBox.residues.join(', ')
                : '';
        }

        // Restore full Screening Ranking + active docked ligand & pose instantaneously
        screeningResults = savedResults
            .slice()
            .sort((a, b) => Number(a.bestScore) - Number(b.bestScore))
            .map((r, idx) => ({ ...r, screenRank: idx + 1 }));

        const chosen = (saved.activeLigandSmiles && screeningResults.find((r) => r.ligandSmiles === saved.activeLigandSmiles))
            || screeningResults[0]
            || null;

        if (chosen?.poses?.length > 0) {
            const safePoseIdx = Math.max(0, Math.min(chosen.poses.length - 1, Number(saved.activePoseIdx) || 0));
            activeDockResult = chosen;
            activeDockPoseIdx = safePoseIdx;
            renderer.setDockedPose(chosen.poses[safePoseIdx], { focusPocket: true });
        } else {
            activeDockResult = null;
            activeDockPoseIdx = 0;
        }

        activeLoadedProfileId = profile.id;
        activeProteinTab = 'docking';
        updateLigandControlVisibility();
        renderScreeningLeaderboard();
        renderProteinRightPanel(activeProteinData);
        updateDocumentTitle();
        syncUrlState({ replace: false });
    } catch (err) {
        setLibraryStatus(err?.message || t('libraryLoadError'), { isError: true });
    }
}

async function renameDockingProfileInLibrary(item) {
    if (!item?.id || isGuestMode()) return;
    const nextName = window.prompt(t('renameProfilePrompt'), item.name || '');
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed || trimmed === item.name) return;

    try {
        const res = await fetch(`/api/library/profiles/${item.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: trimmed }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        if (data.profile) {
            libraryProfiles = libraryProfiles.map((p) => (p.id === item.id ? data.profile : p));
            renderLibraryModal();
        }
    } catch (err) {
        setLibraryStatus(err?.message || t('libraryLoadError'), { isError: true });
    }
}

async function deleteDockingProfileFromLibrary(id) {
    if (isGuestMode()) return;
    try {
        const res = await fetch(`/api/library/profiles/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        libraryProfiles = libraryProfiles.filter((p) => p.id !== id);
        if (activeLoadedProfileId === id) activeLoadedProfileId = null;
        renderLibraryModal();
    } catch (err) {
        setLibraryStatus(err?.message || t('libraryLoadError'), { isError: true });
    }
}

async function loadProteinFromLibrary(item) {
    setLibraryStatus(t('libraryLoadingItem'));
    try {
        const res = await fetch(`/api/library/proteins/${item.id}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        setLibraryStatus(null);
        closeLibraryModal();
        const rawFasta = data.sequence
            ? `${data.header?.startsWith('>') ? data.header : `>${data.header || data.name || 'Protein'}`}\n${data.sequence}`
            : null;
        applyImportedProtein(data, rawFasta);
    } catch (err) {
        setLibraryStatus(err.message || t('libraryLoadError'), { isError: true });
    }
}

async function deleteProteinFromLibrary(id) {
    try {
        const res = await fetch(`/api/library/proteins/${id}`, { method: 'DELETE' });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        libraryProteins = libraryProteins.filter((p) => p.id !== id);
        renderLibraryModal();
    } catch (err) {
        setLibraryStatus(err.message || t('libraryLoadError'), { isError: true });
    }
}

async function deleteMoleculeFromLibrary(id) {
    await deleteHistoryById(id);
    libraryMolecules = libraryMolecules.filter((m) => m.id !== id);
    renderLibraryModal();
}

function getOnlineItemKey(item) {
    return `${item.provider}:${item.pdbId || ''}:${item.uniprotId || ''}`;
}

function isOnlineItemInLibrary(item) {
    return libraryProteins.some((p) => {
        if (item.provider === 'rcsb' && item.pdbId && p.pdbId) {
            return p.pdbId.toUpperCase() === item.pdbId.toUpperCase();
        }
        if (item.uniprotId && p.uniprotId) {
            return p.uniprotId.toUpperCase() === item.uniprotId.toUpperCase();
        }
        return false;
    });
}

async function runOnlineProteinSearch(rawQuery, providerOverride = null) {
    const q = String(rawQuery || '').trim();
    if (!q || libraryOnlineSearching) return;

    if (providerOverride) {
        libraryOnlineProvider = providerOverride === 'rcsb' ? 'rcsb' : 'uniprot';
        if (libraryProviderSelect) libraryProviderSelect.value = libraryOnlineProvider;
    } else if (libraryProviderSelect) {
        libraryOnlineProvider = libraryProviderSelect.value === 'rcsb' ? 'rcsb' : 'uniprot';
    }

    libraryOnlineQuery = q;
    if (libraryOnlineInput) libraryOnlineInput.value = q;
    libraryOnlineSearching = true;
    libraryOnlineHasSearched = true;
    if (libraryOnlineSearchBtn) libraryOnlineSearchBtn.disabled = true;

    const providerLabel = libraryOnlineProvider === 'rcsb' ? 'RCSB PDB' : 'UniProt';
    setLibraryStatus(t('libraryOnlineSearching', { provider: providerLabel }));
    renderLibraryModal();

    try {
        const params = new URLSearchParams({
            q,
            provider: libraryOnlineProvider,
            humanOnly: '1',
            limit: '15',
        });
        const res = await fetch(`/api/library/proteins/search?${params.toString()}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        libraryOnlineResults = Array.isArray(data.results) ? data.results : [];
        setLibraryStatus(null);
    } catch (err) {
        libraryOnlineResults = [];
        setLibraryStatus(err.message || t('libraryLoadError'), { isError: true });
    } finally {
        libraryOnlineSearching = false;
        if (libraryOnlineSearchBtn) libraryOnlineSearchBtn.disabled = false;
        renderLibraryModal();
    }
}

async function importOnlineProteinToLibrary(item, { openOnCanvas = false } = {}) {
    const key = getOnlineItemKey(item);
    if (libraryImportingKeys.has(key)) return;
    libraryImportingKeys.add(key);
    setLibraryStatus(t('libraryLoadingItem'));
    renderLibraryModal();

    try {
        const res = await fetch('/api/library/proteins/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                provider: item.provider,
                uniprotId: item.uniprotId || null,
                pdbId: item.provider === 'rcsb' ? item.pdbId : null,
                name: item.name || null,
                organism: item.organism || null,
                gene: item.gene || null,
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        if (data.libraryItem) {
            libraryProteins = [
                data.libraryItem,
                ...libraryProteins.filter((p) => p.id !== data.libraryItem.id && p.seqHash !== data.libraryItem.seqHash),
            ];
        } else {
            await fetchLibraryData();
        }

        if (openOnCanvas && data.protein) {
            setLibraryStatus(null);
            closeLibraryModal();
            const rawFasta = data.protein.sequence
                ? `${data.protein.header?.startsWith('>') ? data.protein.header : `>${data.protein.header || data.protein.name || 'Protein'}`}\n${data.protein.sequence}`
                : null;
            applyImportedProtein(data.protein, rawFasta);
            return;
        }

        setLibraryStatus(t('libraryImportSuccess', { name: data.protein?.name || item.name || item.pdbId || item.uniprotId }), { isSuccess: true });
    } catch (err) {
        setLibraryStatus(err.message || t('libraryLoadError'), { isError: true });
    } finally {
        libraryImportingKeys.delete(key);
        renderLibraryModal();
    }
}

function renderLibraryModal() {
    if (!libraryItemsGrid) return;

    const guest = isGuestMode();
    if (guest && (libraryActiveFolder === 'molecules' || libraryActiveFolder === 'profiles')) {
        libraryActiveFolder = 'proteins';
    }

    if (libraryMolCount) libraryMolCount.textContent = guest ? '—' : String(libraryMolecules.length);
    if (libraryProtCount) libraryProtCount.textContent = String(libraryProteins.length);
    if (libraryProfileCount) libraryProfileCount.textContent = guest ? '—' : String(libraryProfiles.length);

    const isOnline = libraryActiveFolder === 'online';
    if (libraryLocalSearchWrap) libraryLocalSearchWrap.style.display = isOnline ? 'none' : 'flex';
    if (libraryOnlineBar) libraryOnlineBar.style.display = isOnline ? 'flex' : 'none';
    libraryItemsGrid.classList.toggle('online-list', isOnline);

    libraryFolderButtons.forEach((btn) => {
        const folder = btn.dataset.folder;
        const isDisabled = guest && (folder === 'molecules' || folder === 'profiles');
        btn.disabled = isDisabled;
        btn.classList.toggle('is-disabled', isDisabled);
        btn.title = isDisabled
            ? (folder === 'profiles' ? t('libraryProfilesGuestDisabled') : t('libraryMoleculesGuestDisabled'))
            : '';
        const isActive = !isDisabled && folder === libraryActiveFolder;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    libraryItemsGrid.innerHTML = '';

    if (isOnline) {
        if (libraryOnlineResults.length === 0) {
            if (!libraryOnlineSearching) {
                const empty = document.createElement('div');
                empty.className = 'library-empty';
                const providerLabel = libraryOnlineProvider === 'rcsb' ? 'RCSB PDB' : 'UniProt';
                empty.textContent = libraryOnlineHasSearched
                    ? t('libraryOnlineNoResults', { provider: providerLabel, query: libraryOnlineQuery })
                    : t('libraryOnlineEmptyPrompt');
                libraryItemsGrid.appendChild(empty);
            }
            return;
        }

        for (const item of libraryOnlineResults) {
            const key = getOnlineItemKey(item);
            const busy = libraryImportingKeys.has(key);
            const alreadySaved = isOnlineItemInLibrary(item);

            const card = document.createElement('div');
            card.className = 'library-online-card';

            const idLabel = item.provider === 'rcsb' ? item.pdbId : item.uniprotId;
            const metaParts = [];
            if (item.organism) metaParts.push(item.organism);
            if (item.length) metaParts.push(`${item.length} aa`);
            if (item.resolution) metaParts.push(`${item.resolution} Å`);
            if (item.method) metaParts.push(item.method);
            if (item.provider === 'uniprot' && item.pdbIds?.length) {
                metaParts.push(`PDB: ${item.pdbIds.slice(0, 3).join(', ')}`);
            }

            const info = document.createElement('div');
            info.className = 'library-online-info';
            info.innerHTML = `
                <div class="library-online-head">
                    <span class="library-online-title">${escapeHtml(item.name || idLabel || 'Protein')}</span>
                    ${idLabel ? `<span class="library-card-badge protein">${escapeHtml(idLabel)}</span>` : ''}
                    ${item.gene ? `<span class="library-card-badge">${escapeHtml(item.gene)}</span>` : ''}
                    ${alreadySaved ? `<span class="library-card-badge docked">${escapeHtml(t('libraryInLibraryBadge'))}</span>` : ''}
                </div>
                <div class="library-card-meta">${escapeHtml(metaParts.join(' · ') || item.provider.toUpperCase())}</div>
            `;

            const actions = document.createElement('div');
            actions.className = 'library-online-actions';

            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'library-online-btn';
            saveBtn.disabled = busy;
            saveBtn.textContent = busy
                ? t('librarySavingBtn')
                : (alreadySaved ? `✓ ${t('librarySavedBadge')}` : t('librarySaveBtn'));
            saveBtn.addEventListener('click', () => {
                importOnlineProteinToLibrary(item, { openOnCanvas: false });
            });

            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'library-online-btn primary';
            openBtn.disabled = busy;
            openBtn.textContent = busy ? t('libraryImportingBtn') : t('libraryOpenBtn');
            openBtn.addEventListener('click', () => {
                importOnlineProteinToLibrary(item, { openOnCanvas: true });
            });

            actions.appendChild(saveBtn);
            actions.appendChild(openBtn);
            card.appendChild(info);
            card.appendChild(actions);
            libraryItemsGrid.appendChild(card);
        }
        return;
    }

    const q = librarySearchQuery.trim().toLowerCase();

    if (libraryActiveFolder === 'molecules') {
        const filtered = q
            ? libraryMolecules.filter((m) =>
                [m.iupacName, m.name, m.formula, m.smiles]
                    .filter(Boolean)
                    .some((v) => String(v).toLowerCase().includes(q))
            )
            : libraryMolecules;

        if (filtered.length === 0) {
            if (!libraryLoading) {
                const empty = document.createElement('div');
                empty.className = 'library-empty';
                empty.textContent = libraryMolecules.length === 0 ? t('libraryEmptyMolecules') : t('libraryNoMatches');
                libraryItemsGrid.appendChild(empty);
            }
            return;
        }

        for (const item of filtered) {
            const displayTitle = item.iupacName || item.name || item.smiles;
            const card = document.createElement('div');
            card.className = 'library-card';
            if (currentViewKind === 'molecule' && activeSmiles === item.smiles) {
                card.classList.add('active');
            }

            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'library-card-main';

            const metaParts = [];
            if (item.molecularWeight) metaParts.push(`${Number(item.molecularWeight).toFixed(2)} g/mol`);
            if (item.searchCount > 1) metaParts.push(t('searchedTimes', { count: item.searchCount }));

            mainBtn.innerHTML = `
                <div class="library-card-head">
                    <span class="library-card-title">${escapeHtml(displayTitle)}</span>
                    ${item.formula ? `<span class="library-card-badge">${escapeHtml(item.formula)}</span>` : ''}
                </div>
                <div class="library-card-sub">${escapeHtml(item.smiles || '')}</div>
                <div class="library-card-meta">${escapeHtml(metaParts.join(' · ') || 'SMILES')}</div>
            `;

            mainBtn.addEventListener('click', () => {
                closeLibraryModal();
                renderFromSmiles(item.smiles, {
                    iupacName: item.iupacName || item.name || item.smiles,
                    name: item.name,
                    source: t('sqliteHistory'),
                    recordHistory: false,
                });
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'library-card-del';
            delBtn.title = t('libraryDeleteMolecule');
            delBtn.setAttribute('aria-label', `${t('libraryDeleteMolecule')}: ${displayTitle}`);
            delBtn.textContent = '×';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteMoleculeFromLibrary(item.id);
            });

            card.appendChild(mainBtn);
            if (currentViewKind === 'protein' && activeProteinData) {
                const dockBtn = document.createElement('button');
                dockBtn.type = 'button';
                dockBtn.className = 'library-card-dock';
                dockBtn.title = t('libraryDockMolecule');
                dockBtn.setAttribute('aria-label', `${t('libraryDockMolecule')}: ${displayTitle}`);
                dockBtn.innerHTML = `
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M12 19V5"></path>
                        <polyline points="5 12 12 5 19 12"></polyline>
                    </svg>
                `;
                dockBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    closeLibraryModal();
                    activeProteinTab = 'docking';
                    if (receptorPanel.classList.contains('collapsed')) {
                        setReceptorPanelCollapsed(false);
                    }
                    renderProteinRightPanel(activeProteinData);
                    runDockingRequest({
                        smiles: item.smiles,
                        ligandName: displayTitle,
                    });
                });
                card.appendChild(dockBtn);
            }
            card.appendChild(delBtn);
            libraryItemsGrid.appendChild(card);
        }
    } else if (libraryActiveFolder === 'proteins') {
        const filtered = q
            ? libraryProteins.filter((p) =>
                [p.name, p.pdbId, p.uniprotId, p.source]
                    .filter(Boolean)
                    .some((v) => String(v).toLowerCase().includes(q))
            )
            : libraryProteins;

        if (filtered.length === 0) {
            if (!libraryLoading) {
                const empty = document.createElement('div');
                empty.className = 'library-empty';
                empty.textContent = libraryProteins.length === 0 ? t('libraryEmptyProteins') : t('libraryNoMatches');
                libraryItemsGrid.appendChild(empty);
            }
            return;
        }

        for (const item of filtered) {
            const card = document.createElement('div');
            card.className = 'library-card protein-card';
            if (currentViewKind === 'protein' && activeProteinData?.seqHash === item.seqHash) {
                card.classList.add('active');
            }

            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'library-card-main';

            const idBadge = item.pdbId || item.uniprotId || '';
            const metaParts = [];
            if (item.length) metaParts.push(`${item.length} aa`);
            if (item.molecularWeightKDa) metaParts.push(`${Number(item.molecularWeightKDa).toFixed(1)} kDa`);
            if (item.importCount > 1) metaParts.push(t('libraryImportedTimes', { count: item.importCount }));

            const subParts = [];
            if (item.uniprotId && item.pdbId) subParts.push(`UniProt ${item.uniprotId} · PDB ${item.pdbId}`);
            else if (item.uniprotId) subParts.push(`UniProt ${item.uniprotId}`);
            else if (item.pdbId) subParts.push(`PDB ${item.pdbId}`);
            if (item.source) subParts.push(item.source);

            mainBtn.innerHTML = `
                <div class="library-card-head">
                    <span class="library-card-title">${escapeHtml(item.name || 'Imported Protein')}</span>
                    ${item.hasDockedLigand
                        ? `<span class="library-card-badge docked">${escapeHtml(t('libraryDockedBadge'))}</span>`
                        : (idBadge ? `<span class="library-card-badge protein">${escapeHtml(idBadge)}</span>` : '')}
                </div>
                <div class="library-card-sub">${escapeHtml(subParts.join(' · ') || 'Protein 3D Structure')}</div>
                <div class="library-card-meta">${escapeHtml(metaParts.join(' · ') || '3D Structure')}</div>
            `;

            mainBtn.addEventListener('click', () => {
                loadProteinFromLibrary(item);
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'library-card-del';
            delBtn.title = t('libraryDeleteProtein');
            delBtn.setAttribute('aria-label', `${t('libraryDeleteProtein')}: ${item.name || 'Protein'}`);
            delBtn.textContent = '×';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteProteinFromLibrary(item.id);
            });

            card.appendChild(mainBtn);
            card.appendChild(delBtn);
            libraryItemsGrid.appendChild(card);
        }
    } else if (libraryActiveFolder === 'profiles') {
        const filtered = q
            ? libraryProfiles.filter((p) =>
                [
                    p.name,
                    p.proteinName,
                    p.proteinPdbId,
                    p.proteinUniprotId,
                    p.topLigandName,
                    p.engine,
                    ...(Array.isArray(p.summary) ? p.summary.map((s) => s.ligandName) : []),
                ]
                    .filter(Boolean)
                    .some((v) => String(v).toLowerCase().includes(q))
            )
            : libraryProfiles;

        if (filtered.length === 0) {
            if (!libraryLoading) {
                const empty = document.createElement('div');
                empty.className = 'library-empty';
                empty.textContent = libraryProfiles.length === 0 ? t('libraryEmptyProfiles') : t('libraryNoMatches');
                libraryItemsGrid.appendChild(empty);
            }
            return;
        }

        for (const item of filtered) {
            const card = document.createElement('div');
            card.className = 'library-card profile-card';
            if (activeLoadedProfileId === item.id) {
                card.classList.add('active');
            }

            const mainBtn = document.createElement('button');
            mainBtn.type = 'button';
            mainBtn.className = 'library-card-main';

            const countLabel = item.ligandCount === 1
                ? t('profileLigandCountOne')
                : t('profileLigandCount', { count: item.ligandCount });
            const scoreBadge = item.bestScore !== null && item.bestScore !== undefined
                ? `${Number(item.bestScore).toFixed(2)} kcal/mol`
                : '';
            const protId = item.proteinPdbId || item.proteinUniprotId || '';
            const subParts = [item.proteinName || 'Protein'];
            if (protId) subParts.push(protId);
            if (item.engine) subParts.push(item.engine);
            if (item.updatedAt) {
                try {
                    const dt = new Date(item.updatedAt);
                    if (!Number.isNaN(dt.getTime())) {
                        subParts.push(dt.toLocaleString(getLanguage() === 'th' ? 'th-TH' : 'en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                        }));
                    }
                } catch {
                    // Ignore date formatting error
                }
            }

            const hitsLine = Array.isArray(item.summary) && item.summary.length > 0
                ? item.summary
                    .slice(0, 6)
                    .map((s, idx) => `#${s.rank || idx + 1} ${s.ligandName || s.ligandSmiles}${s.bestScore !== null && s.bestScore !== undefined ? ` (${Number(s.bestScore).toFixed(2)})` : ''}`)
                    .join(' · ') + (item.summary.length > 6 ? ` · +${item.summary.length - 6}` : '')
                : (item.topLigandName || '');

            mainBtn.innerHTML = `
                <div class="library-card-head">
                    <span class="library-card-title">${escapeHtml(item.name || 'Docking Profile')}</span>
                    <div class="library-card-badges">
                        <span class="library-card-badge">${escapeHtml(countLabel)}</span>
                        ${scoreBadge ? `<span class="library-card-badge profile-score">${escapeHtml(scoreBadge)}</span>` : ''}
                    </div>
                </div>
                <div class="library-card-sub">${escapeHtml(subParts.join(' · '))}</div>
                ${hitsLine ? `<div class="profile-hits-line">${escapeHtml(hitsLine)}</div>` : ''}
            `;

            mainBtn.addEventListener('click', () => {
                loadDockingProfileFromLibrary(item);
            });

            const renameBtn = document.createElement('button');
            renameBtn.type = 'button';
            renameBtn.className = 'library-card-rename';
            renameBtn.title = t('libraryRenameProfile');
            renameBtn.setAttribute('aria-label', `${t('libraryRenameProfile')}: ${item.name || 'Profile'}`);
            renameBtn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 20h9"></path>
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
                </svg>
            `;
            renameBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                renameDockingProfileInLibrary(item);
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'library-card-del';
            delBtn.title = t('libraryDeleteProfile');
            delBtn.setAttribute('aria-label', `${t('libraryDeleteProfile')}: ${item.name || 'Profile'}`);
            delBtn.textContent = '×';
            delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteDockingProfileFromLibrary(item.id);
            });

            card.appendChild(mainBtn);
            card.appendChild(renameBtn);
            card.appendChild(delBtn);
            libraryItemsGrid.appendChild(card);
        }
    }
}

function buildExportMenuItems() {
    exportMenu.innerHTML = '';
    const items = [];

    if (currentViewKind === 'molecule' && activeMolecule3D) {
        const slug = makeSafeFileSlug(activeMoleculeMeta?.name || activeMoleculeMeta?.iupacName, 'molecule');
        items.push({
            title: t('exportMolSdfTitle'),
            sub: t('exportMolSdfSub'),
            action: () => exportFromEndpoint('/api/export/sdf', {
                filename: `${slug}.sdf`,
                records: [{
                    name: activeMoleculeMeta?.name || 'Molecule',
                    atoms: activeMolecule3D.atoms,
                    bonds: activeMolecule3D.bonds,
                    properties: {
                        NAME: activeMoleculeMeta?.name || '',
                        IUPAC_NAME: activeMoleculeMeta?.iupacName || '',
                        SMILES: activeMoleculeMeta?.smiles || '',
                        FORMULA: activeMoleculeMeta?.formula || '',
                        MOLECULAR_WEIGHT: activeMoleculeMeta?.molecularWeight || '',
                    },
                }],
            }, `${slug}.sdf`, 'chemical/x-mdl-sdfile;charset=utf-8'),
        });
        items.push({
            title: t('exportMolPdbTitle'),
            sub: t('exportMolPdbSub'),
            action: () => exportFromEndpoint('/api/export/pdb', {
                kind: 'molecule',
                filename: `${slug}.pdb`,
                name: activeMoleculeMeta?.name || 'Molecule',
                iupacName: activeMoleculeMeta?.iupacName || '',
                smiles: activeMoleculeMeta?.smiles || '',
                atoms: activeMolecule3D.atoms,
                bonds: activeMolecule3D.bonds,
            }, `${slug}.pdb`, 'chemical/x-pdb;charset=utf-8'),
        });
    } else if (currentViewKind === 'protein' && activeProteinData) {
        const pSlug = makeSafeFileSlug(activeProteinData.pdbId || activeProteinData.uniprotId || activeProteinData.name, 'protein');
        const hasDock = Boolean(activeDockResult && activeDockResult.poses?.length > 0);
        const activePose = hasDock ? (activeDockResult.poses[activeDockPoseIdx] || activeDockResult.poses[0]) : null;

        if (hasDock && activePose) {
            const lSlug = makeSafeFileSlug(activeDockResult.ligandName, 'ligand');
            items.push({
                title: t('exportComplexPdbTitle'),
                sub: t('exportComplexPdbSub', { rank: activePose.rank, score: activePose.score.toFixed(2) }),
                action: () => exportFromEndpoint('/api/export/pdb', {
                    kind: 'complex',
                    filename: `${pSlug}-${lSlug}-complex.pdb`,
                    seqHash: activeProteinData.seqHash,
                    protein: activeProteinData,
                    centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
                    dockedLigand: {
                        name: activeDockResult.ligandName,
                        smiles: activeDockResult.ligandSmiles,
                        pose: activePose,
                        engine: activeDockResult.engine,
                        pocketSource: activeDockResult.pocket?.source,
                    },
                }, `${pSlug}-${lSlug}-complex.pdb`, 'chemical/x-pdb;charset=utf-8'),
            });
            items.push({
                title: t('exportPosesSdfTitle', { count: activeDockResult.poses.length }),
                sub: t('exportPosesSdfSub'),
                action: () => exportFromEndpoint('/api/export/sdf', {
                    filename: `${pSlug}-${lSlug}-poses.sdf`,
                    records: activeDockResult.poses.map((pose) => ({
                        name: `${activeDockResult.ligandName} (Pose #${pose.rank})`,
                        atoms: pose.ligand.atoms,
                        bonds: pose.ligand.bonds,
                        properties: {
                            LIGAND_NAME: activeDockResult.ligandName,
                            SMILES: activeDockResult.ligandSmiles,
                            RECEPTOR_NAME: activeProteinData.name || '',
                            POSE_RANK: pose.rank,
                            DOCKING_SCORE: pose.score,
                            DOCKING_ENGINE: activeDockResult.engine,
                        },
                    })),
                }, `${pSlug}-${lSlug}-poses.sdf`, 'chemical/x-mdl-sdfile;charset=utf-8'),
            });
        }

        items.push({
            title: hasDock ? t('exportProteinOnlyPdb') : t('exportProteinPdb'),
            sub: t('exportProteinPdbSub'),
            action: () => exportFromEndpoint('/api/export/pdb', {
                kind: 'protein',
                filename: `${pSlug}.pdb`,
                seqHash: activeProteinData.seqHash,
                protein: activeProteinData,
                centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
            }, `${pSlug}.pdb`, 'chemical/x-pdb;charset=utf-8'),
        });

        items.push({
            title: t('exportFastaTitle'),
            sub: t('exportFastaSub', { len: activeProteinData.stats?.length || 0 }),
            action: () => {
                const header = activeProteinData.header?.startsWith('>')
                    ? activeProteinData.header
                    : `>${activeProteinData.header || activeProteinData.name || 'Protein'}`;
                const seq = activeProteinData.sequence || '';
                const wrapped = seq.match(/.{1,60}/g)?.join('\n') || seq;
                triggerFileDownload(`${header}\n${wrapped}\n`, `${pSlug}.fasta`, 'text/plain;charset=utf-8');
            },
        });
    }

    for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'export-menu-item';
        btn.setAttribute('role', 'menuitem');
        btn.innerHTML = `<span class="export-item-title">${escapeHtml(item.title)}</span><span class="export-item-sub">${escapeHtml(item.sub)}</span>`;
        btn.addEventListener('click', () => {
            closeExportMenu();
            item.action();
        });
        exportMenu.appendChild(btn);
    }
}

function updateHistoryScrollControls() {
    if (!historyContainer || !historyScrollGroup) return;
    const maxScroll = Math.max(0, historyContainer.scrollWidth - historyContainer.clientWidth);
    const hasOverflow = maxScroll > 2;
    historyScrollGroup.style.display = hasOverflow ? 'inline-flex' : 'none';
    if (!hasOverflow) return;

    if (historyScrollLeftBtn) {
        historyScrollLeftBtn.disabled = historyContainer.scrollLeft <= 1;
    }
    if (historyScrollRightBtn) {
        historyScrollRightBtn.disabled = historyContainer.scrollLeft >= maxScroll - 2;
    }
}

function scrollHistoryBy(direction) {
    if (!historyContainer) return;
    const step = Math.max(180, Math.round(historyContainer.clientWidth * 0.65));
    historyContainer.scrollBy({
        left: direction * step,
        behavior: 'smooth',
    });
}

function renderHistoryPills() {
    historyContainer.innerHTML = '';

    const guest = isGuestMode();
    historyStrip?.classList.toggle('is-guest-disabled', guest);

    if (guest) {
        clearHistoryBtn.style.display = 'none';
        const notice = document.createElement('div');
        notice.className = 'history-guest-notice';

        const text = document.createElement('span');
        text.textContent = t('historyGuestDisabled');
        notice.appendChild(text);

        const unlockBtn = document.createElement('button');
        unlockBtn.type = 'button';
        unlockBtn.className = 'history-guest-unlock-btn';
        unlockBtn.textContent = t('workspaceUnlockLink');
        unlockBtn.addEventListener('click', () => openWorkspaceModal({ forceRequired: false }));
        notice.appendChild(unlockBtn);

        historyContainer.appendChild(notice);
        updateHistoryScrollControls();
        return;
    }

    if (!historyApiAvailable) {
        clearHistoryBtn.style.display = 'none';
        const hint = document.createElement('span');
        hint.className = 'history-empty';
        hint.textContent = t('historyUnavailable');
        historyContainer.appendChild(hint);
        updateHistoryScrollControls();
        return;
    }

    if (historyItems.length === 0) {
        clearHistoryBtn.style.display = 'none';
        const empty = document.createElement('span');
        empty.className = 'history-empty';
        empty.textContent = t('historyEmpty');
        historyContainer.appendChild(empty);
        updateHistoryScrollControls();
        return;
    }

    clearHistoryBtn.style.display = 'inline-flex';

    for (const item of historyItems) {
        const displayTitle = item.iupacName || item.name || item.smiles;
        const pill = document.createElement('div');
        pill.className = 'history-pill';
        if (item.smiles === activeSmiles) {
            pill.classList.add('active');
        }
        pill.title = `${displayTitle} · SMILES: ${item.smiles}${item.searchCount > 1 ? ` (${t('searchedTimes', { count: item.searchCount })})` : ''}`;

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'history-pill-main';

        const primaryLabel = document.createElement('span');
        primaryLabel.textContent = displayTitle;
        mainBtn.appendChild(primaryLabel);

        if (item.formula) {
            const subLabel = document.createElement('span');
            subLabel.className = 'pill-sub';
            subLabel.textContent = item.formula;
            mainBtn.appendChild(subLabel);
        }

        mainBtn.addEventListener('click', () => {
            renderFromSmiles(item.smiles, {
                iupacName: item.iupacName || item.name || item.smiles,
                name: item.name,
                source: t('sqliteHistory'),
                recordHistory: false,
            });
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'history-pill-del';
        delBtn.title = t('removeFromHistory');
        delBtn.setAttribute('aria-label', `${t('removeFromHistory')}: ${displayTitle}`);
        delBtn.textContent = '×';
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteHistoryById(item.id);
        });

        pill.appendChild(mainBtn);
        pill.appendChild(delBtn);
        historyContainer.appendChild(pill);
    }

    requestAnimationFrame(updateHistoryScrollControls);
}

async function renderFromSmiles(
    smilesStr,
    { iupacName = null, name = null, source = null, recordHistory = false, skipUrlSync = false, replaceUrl = false, isDefaultLanding = false } = {}
) {
    const parsed = parseSMILES(smilesStr);
    const molecule3D = generate3DCoordinates(parsed);
    const info = computeMoleculeInfo(molecule3D);

    const knownMeta = SAMPLE_MOLECULES.find((s) => s.smiles === parsed.smiles) || null;
    const finalName = name || (knownMeta ? knownMeta.name : null);
    const finalIupac = iupacName || finalName || parsed.smiles;

    activeSmiles = parsed.smiles;
    activeMolecule3D = molecule3D;
    activeMoleculeMeta = {
        iupacName: finalIupac,
        name: finalName || finalIupac,
        smiles: parsed.smiles,
        formula: info.formulaPretty,
        molecularWeight: Number(info.molecularWeight.toFixed(2)),
    };
    activeProteinData = null;
    activeDockResult = null;
    isShowingDefaultLanding = Boolean(isDefaultLanding);
    screeningResults = [];
    renderScreeningLeaderboard();
    iupacInput.value = finalIupac;

    renderer.setMolecule(molecule3D, true);
    updateInfoPanel(molecule3D, info, {
        iupacName: finalIupac,
        name: finalName,
        source,
    });
    updateDocumentTitle();

    if (!skipUrlSync) {
        syncUrlState({ replace: replaceUrl });
    }

    // Keep Receptor Affinity folded as a dropdown and defer ChEMBL fetch until user expands it
    resetReceptorPanelForNewMolecule();

    if (recordHistory) {
        await saveSearchToHistory({
            smiles: parsed.smiles,
            iupacName: finalIupac,
            name: finalName,
            info,
        });
    } else {
        renderHistoryPills();
    }
}

async function searchByIUPAC(rawQuery, { skipUrlSync = false, replaceUrl = false } = {}) {
    const query = (rawQuery || '').trim();
    if (!query) {
        showError('Please enter an IUPAC name, e.g. 2-acetoxybenzoic acid or propan-2-ol');
        return;
    }
    if (isResolving) return;

    clearError();
    setLoadingState(true);
    try {
        const resolved = await resolveIUPAC(query);
        await renderFromSmiles(resolved.smiles, {
            iupacName: resolved.iupacName || query,
            name: query,
            source: resolved.source,
            recordHistory: false,
            skipUrlSync,
            replaceUrl,
        });
    } catch (err) {
        showError(err.message || 'Unable to convert IUPAC name to 3D structure');
    } finally {
        setLoadingState(false);
    }
}

// --- URL Query-Param History State (Shareable Links, Reload Persistence & Browser Back/Forward) ---

function updateDocumentTitle() {
    if (typeof document === 'undefined') return;
    if (currentViewKind === 'protein' && activeProteinData) {
        const proteinLabel =
            activeProteinData.name ||
            activeProteinData.pdbId ||
            activeProteinData.uniprotId ||
            activeProteinData.seqHash ||
            '';
        const ligandLabel =
            pendingDockTitleLabel ||
            activeDockResult?.ligandName ||
            activeDockResult?.ligandSmiles ||
            '';
        document.title = formatStudioPageTitle({
            view: 'protein',
            proteinLabel,
            ligandLabel,
        });
        return;
    }

    if (isShowingDefaultLanding) {
        document.title = DEFAULT_STUDIO_TITLE;
        return;
    }

    const moleculeLabel =
        activeMoleculeMeta?.iupacName ||
        activeMoleculeMeta?.name ||
        activeSmiles ||
        '';
    document.title = formatStudioPageTitle({
        view: moleculeLabel ? 'molecule' : 'default',
        moleculeLabel,
    });
}

function getCurrentAppStateObject() {
    return {
        view: currentViewKind,
        protein: activeProteinData?.seqHash || null,
        tab: activeProteinTab,
        color: currentProteinColor,
        dock: activeDockResult?.ligandSmiles || null,
        dockName: activeDockResult?.ligandName || null,
        pose: activeDockResult ? activeDockPoseIdx + 1 : 1,
        ligandMode: currentLigandMode,
        screening: screeningResults.map((r) => ({
            smiles: r.ligandSmiles,
            name: r.ligandName,
        })),
        smiles: activeSmiles,
        name: activeMoleculeMeta?.iupacName || activeMoleculeMeta?.name || null,
        mode: currentDisplayMode,
        showHydrogens,
        showLabels,
    };
}

function syncUrlState({ replace = false } = {}) {
    updateDocumentTitle();
    if (isRestoringFromUrl || typeof window === 'undefined' || !window.history) return;

    const state = getCurrentAppStateObject();
    const seq = ++urlSyncSeq;

    serializeStateToSmartSearch(state).then((targetSearch) => {
        if (seq !== urlSyncSeq || isRestoringFromUrl) return;
        if (window.location.search === targetSearch) return;

        const nextUrl = `${window.location.pathname}${targetSearch}`;
        try {
            if (replace) {
                window.history.replaceState({ qs: targetSearch }, '', nextUrl);
            } else {
                window.history.pushState({ qs: targetSearch }, '', nextUrl);
            }
        } catch {
            // Ignore history API errors in restricted contexts
        }
    }).catch(() => {});
}

function applyDisplayPreferencesFromUrl(state) {
    if (state.mode && state.mode !== currentDisplayMode) {
        currentDisplayMode = state.mode;
        modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));
        renderer.setDisplayMode(state.mode);
    }
    if (state.ligandMode && state.ligandMode !== currentLigandMode) {
        currentLigandMode = state.ligandMode;
        ligandModeButtons.forEach((b) => b.classList.toggle('active', b.dataset.ligandMode === state.ligandMode));
        renderer.setLigandDisplayMode(state.ligandMode);
    }
    if (state.showHydrogens !== showHydrogens) {
        showHydrogens = state.showHydrogens;
        toggleHydrogenBtn.classList.toggle('active', showHydrogens);
        renderer.setShowHydrogens(showHydrogens);
    }
    if (state.showLabels !== showLabels) {
        showLabels = state.showLabels;
        toggleLabelsBtn.classList.toggle('active', showLabels);
        renderer.setShowLabels(showLabels);
    }
}

async function restoreStateFromUrl({ isPopState = false } = {}) {
    const state = await resolveAppStateFromSearch(window.location.search);
    if (!state.hasState) return false;

    isRestoringFromUrl = true;
    try {
        applyDisplayPreferencesFromUrl(state);

        if (state.protein) {
            const sameProtein = currentViewKind === 'protein' && activeProteinData?.seqHash === state.protein;

            if (!sameProtein) {
                const res = await fetch(`/api/library/proteins/${encodeURIComponent(state.protein)}`, { cache: 'no-store' });
                if (!res.ok) {
                    return false;
                }
                const proteinData = await res.json();
                const rawFasta = proteinData.sequence
                    ? `${proteinData.header?.startsWith('>') ? proteinData.header : `>${proteinData.header || proteinData.name || 'Protein'}`}\n${proteinData.sequence}`
                    : null;
                applyImportedProtein(proteinData, rawFasta, { skipUrlSync: true });
            }

            if (state.color && state.color !== currentProteinColor) {
                currentProteinColor = state.color;
                colorButtons.forEach((b) => b.classList.toggle('active', b.dataset.color === state.color));
                renderer.setProteinColorScheme(state.color);
            }

            activeProteinTab = state.tab || 'docking';
            if (activeProteinTab === 'summary') {
                await fetchGeminiModelsConfig();
            }

            // Build combined screening list (all URL `screen` items + active `dock` if not already included)
            const targetLigands = [...state.screening];
            if (state.dock && !targetLigands.some((x) => x.smiles === state.dock)) {
                const histHit = historyItems.find((h) => h.smiles === state.dock);
                targetLigands.push({
                    smiles: state.dock,
                    ligandName: histHit?.iupacName || histHit?.name || state.dock,
                });
            }

            if (targetLigands.length > 0 && activeProteinData) {
                // Only fetch ligands not already loaded in current screeningResults (DB cache returns them instantaneously!)
                const existingSmiles = new Set(screeningResults.map((r) => r.ligandSmiles));
                const missing = targetLigands.filter((x) => !existingSmiles.has(x.smiles));

                if (missing.length === 1) {
                    try {
                        const singleRes = await submitAndPollDockJob(
                            {
                                kind: 'single',
                                smiles: missing[0].smiles,
                                ligandName: missing[0].ligandName,
                                seqHash: activeProteinData.seqHash,
                                centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
                                isAlphaFold: Boolean(activeProteinData.structure?.hasPlddt),
                                fallbackStructure: activeProteinData.structure || null,
                            },
                            `Docking · ${missing[0].ligandName}`
                        );
                        if (singleRes?.poses?.length > 0) {
                            upsertScreeningResult(singleRes);
                        }
                    } catch (err) {
                        console.warn('Failed to restore docked ligand from URL:', err);
                    }
                } else if (missing.length > 1) {
                    try {
                        const batchRes = await submitAndPollDockJob(
                            {
                                kind: 'batch',
                                items: missing,
                                seqHash: activeProteinData.seqHash,
                                centerOffset: activeProteinData.structure?.centerOffset || { x: 0, y: 0, z: 0 },
                                isAlphaFold: Boolean(activeProteinData.structure?.hasPlddt),
                                fallbackStructure: activeProteinData.structure || null,
                            },
                            `${t('batchTitle')} (${missing.length})`
                        );
                        for (const r of batchRes?.results || []) {
                            upsertScreeningResult(r);
                        }
                    } catch (err) {
                        console.warn('Failed to restore screening ranking from URL:', err);
                    }
                }

                // Prune any ligands not in the URL when navigating via Back/Forward on the same protein
                if (isPopState && sameProtein) {
                    const allowed = new Set(targetLigands.map((x) => x.smiles));
                    screeningResults = screeningResults
                        .filter((r) => allowed.has(r.ligandSmiles))
                        .sort((a, b) => a.bestScore - b.bestScore);
                    screeningResults.forEach((r, idx) => { r.screenRank = idx + 1; });
                }

                const chosen = (state.dock && screeningResults.find((r) => r.ligandSmiles === state.dock))
                    || screeningResults[0]
                    || null;

                if (chosen?.poses?.length > 0) {
                    const safePoseIdx = Math.max(0, Math.min(chosen.poses.length - 1, state.pose - 1));
                    activeDockResult = chosen;
                    activeDockPoseIdx = safePoseIdx;
                    renderer.setDockedPose(chosen.poses[safePoseIdx], { focusPocket: !sameProtein });
                }
            } else if (isPopState && sameProtein) {
                screeningResults = [];
                activeDockResult = null;
                activeDockPoseIdx = 0;
                renderer.clearDockedPose();
            }

            updateLigandControlVisibility();
            updateDocumentTitle();
            renderScreeningLeaderboard();
            renderProteinRightPanel(activeProteinData);
            return true;
        }

        if (state.smiles) {
            await renderFromSmiles(state.smiles, {
                iupacName: state.name || state.smiles,
                name: state.name || null,
                source: t('sqliteHistory'),
                recordHistory: false,
                skipUrlSync: true,
            });
            return true;
        }

        if (state.mol) {
            await searchByIUPAC(state.mol, { skipUrlSync: true });
            return true;
        }

        return false;
    } catch (err) {
        console.warn('Failed to restore state from URL:', err);
        return false;
    } finally {
        isRestoringFromUrl = false;
    }
}

saveActiveMolBtn?.addEventListener('click', async () => {
    const ctx = getActiveEditableSmilesContext();
    if (!ctx || isGuestMode()) return;
    saveActiveMolBtn.disabled = true;
    const ok = await saveMoleculeContextToLibrary({
        smiles: ctx.smiles,
        iupacName: ctx.name,
        name: ctx.name,
    });
    saveActiveMolBtn.disabled = isGuestMode();
    if (ok) {
        saveActiveMolBtn.classList.add('is-saved', 'just-saved');
        setTimeout(() => saveActiveMolBtn?.classList.remove('just-saved'), 1200);
    }
});

editActiveSmilesBtn?.addEventListener('click', () => {
    openActiveSmilesInDraw();
});

shareLinkBtn?.addEventListener('click', () => {
    handleShareShortLink();
});

copyActiveSmilesBtn?.addEventListener('click', async () => {
    const ctx = getActiveEditableSmilesContext();
    if (!ctx?.smiles) return;
    try {
        await navigator.clipboard.writeText(ctx.smiles);
        const origLabel = t('drawCopyBtn');
        copyActiveSmilesBtn.textContent = t('copiedSmilesShort');
        setTimeout(() => {
            if (copyActiveSmilesBtn) copyActiveSmilesBtn.textContent = origLabel;
        }, 1200);
    } catch {
        // Ignore clipboard errors in restricted contexts
    }
});

// Event Listeners
closeErrorBannerBtn?.addEventListener('click', clearError);
dockToastCloseBtn?.addEventListener('click', hideDockToast);
searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    searchByIUPAC(iupacInput.value);
});

clearHistoryBtn.addEventListener('click', () => {
    clearAllHistory();
});

historyScrollLeftBtn?.addEventListener('click', () => scrollHistoryBy(-1));
historyScrollRightBtn?.addEventListener('click', () => scrollHistoryBy(1));
historyContainer?.addEventListener('scroll', updateHistoryScrollControls, { passive: true });
historyContainer?.addEventListener('wheel', (e) => {
    if (!historyContainer || historyContainer.scrollWidth <= historyContainer.clientWidth + 2) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        historyContainer.scrollLeft += e.deltaY;
        updateHistoryScrollControls();
    }
}, { passive: false });
window.addEventListener('resize', () => {
    updateHistoryScrollControls();
    syncReceptorPanelToastClearance();
    syncSidePanelsTopOffset();
});
syncSidePanelsTopOffset();

function setReceptorPanelCollapsed(collapsed) {
    receptorPanel.classList.toggle('collapsed', collapsed);
    toggleReceptorPanelBtn.textContent = collapsed ? '▾' : '▴';
    toggleReceptorPanelBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    if (!collapsed && currentViewKind === 'molecule' && activeSmiles && receptorLoadedSmiles !== activeSmiles) {
        loadReceptorAffinity(activeSmiles, { forceRefresh: false });
    }
}

function resetReceptorPanelForNewMolecule() {
    if (receptorAbortController) {
        receptorAbortController.abort();
        receptorAbortController = null;
    }
    receptorLoadedSmiles = null;
    lastReceptorPayload = null;
    receptorMatchBadge.textContent = '—/10';
    receptorChemblLink.style.display = 'none';
    receptorSourceText.textContent = 'ChEMBL · Human';
    receptorList.innerHTML = '';
    setReceptorStatus(null);
    setReceptorPanelCollapsed(true);
}

refreshReceptorsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentViewKind === 'protein' && activeFastaText) {
        loadProteinFASTA(activeFastaText, { recordIndex: activeFastaIndex, forceRefresh: true });
    } else if (activeSmiles) {
        if (receptorPanel.classList.contains('collapsed')) {
            receptorPanel.classList.remove('collapsed');
            toggleReceptorPanelBtn.textContent = '▴';
            toggleReceptorPanelBtn.setAttribute('aria-expanded', 'true');
        }
        loadReceptorAffinity(activeSmiles, { forceRefresh: true });
    }
});

toggleReceptorPanelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setReceptorPanelCollapsed(!receptorPanel.classList.contains('collapsed'));
});

receptorHeader?.addEventListener('click', () => {
    setReceptorPanelCollapsed(!receptorPanel.classList.contains('collapsed'));
});

toggleScreeningPanelBtn.addEventListener('click', () => {
    const collapsed = screeningPanel.classList.toggle('collapsed');
    toggleScreeningPanelBtn.textContent = collapsed ? '+' : '−';
});

clearScreeningBtn.addEventListener('click', () => {
    screeningResults = [];
    activeDockResult = null;
    activeDockPoseIdx = 0;
    renderer.clearDockedPose();
    if (activeProteinData) renderer.frameProtein(true);
    updateLigandControlVisibility();
    renderScreeningLeaderboard();
    if (activeProteinData && currentViewKind === 'protein') {
        renderProteinRightPanel(activeProteinData);
    }
    syncUrlState({ replace: true });
});

exportScreeningCsvBtn.addEventListener('click', exportScreeningCSV);

proteinRecordSelect.addEventListener('change', () => {
    if (activeFastaText) {
        loadProteinFASTA(activeFastaText, { recordIndex: Number(proteinRecordSelect.value) || 0 });
    }
});

proteinTabButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
        activeProteinTab = btn.dataset.tab;
        if (activeProteinTab === 'summary') {
            await fetchGeminiModelsConfig();
        }
        if (activeProteinData && currentViewKind === 'protein') {
            renderProteinRightPanel(activeProteinData);
            syncUrlState({ replace: false });
        }
    });
});

colorButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const scheme = btn.dataset.color;
        currentProteinColor = scheme;
        colorButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderer.setProteinColorScheme(scheme);
        syncUrlState({ replace: true });
    });
});

// Export menu translations + Language switcher binding
langButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const nextLang = btn.dataset.lang;
        if (nextLang === getLanguage()) return;
        setLanguage(nextLang);
        refreshAllVisibleTranslations();
    });
});

themeToggleBtn?.addEventListener('click', () => {
    toggleTheme();
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    updateWorkspaceUI();
});

watchSystemTheme(() => {
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    updateWorkspaceUI();
});

// Export Dropdown interactions
exportMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = exportMenu.classList.contains('open');
    if (isOpen) {
        closeExportMenu();
    } else {
        buildExportMenuItems();
        exportMenu.classList.add('open');
        exportMenu.setAttribute('aria-hidden', 'false');
        exportMenuBtn.setAttribute('aria-expanded', 'true');
    }
});

document.addEventListener('click', (e) => {
    if (!exportMenu.contains(e.target) && e.target !== exportMenuBtn) {
        closeExportMenu();
    }
    if (activeDockSelect2Closer) {
        activeDockSelect2Closer();
    }
});

// Database Library Modal interactions
openLibraryBtn?.addEventListener('click', () => {
    openLibraryModal();
});
closeLibraryModalBtn?.addEventListener('click', closeLibraryModal);
refreshLibraryBtn?.addEventListener('click', () => {
    if (libraryActiveFolder === 'online' && libraryOnlineQuery) {
        runOnlineProteinSearch(libraryOnlineQuery);
    } else {
        fetchLibraryData();
    }
});
libraryModalBackdrop?.addEventListener('click', (e) => {
    if (e.target === libraryModalBackdrop) closeLibraryModal();
});
libraryFolderButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const f = btn.dataset.folder;
        if ((f === 'molecules' || f === 'profiles') && isGuestMode()) return;
        libraryActiveFolder = (f === 'proteins' || f === 'online' || f === 'profiles') ? f : 'molecules';
        setLibraryStatus(null);
        renderLibraryModal();
        if (libraryActiveFolder === 'online') {
            libraryOnlineInput?.focus();
        }
    });
});

// Save Docking Profile Modal interactions
saveDockProfileBtn?.addEventListener('click', () => openSaveProfileModal());
closeSaveProfileModalBtn?.addEventListener('click', closeSaveProfileModal);
cancelSaveProfileBtn?.addEventListener('click', closeSaveProfileModal);
saveProfileModalBackdrop?.addEventListener('click', (e) => {
    if (e.target === saveProfileModalBackdrop) closeSaveProfileModal();
});
saveProfileForm?.addEventListener('submit', submitSaveProfileForm);
librarySearchInput?.addEventListener('input', () => {
    librarySearchQuery = librarySearchInput.value || '';
    renderLibraryModal();
});
libraryOnlineForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    runOnlineProteinSearch(libraryOnlineInput?.value || '');
});
libraryProviderSelect?.addEventListener('change', () => {
    libraryOnlineProvider = libraryProviderSelect.value === 'rcsb' ? 'rcsb' : 'uniprot';
    if (libraryOnlineQuery) {
        runOnlineProteinSearch(libraryOnlineQuery);
    }
});
libraryQuickChips.forEach((chip) => {
    chip.addEventListener('click', () => {
        runOnlineProteinSearch(chip.dataset.query || '', chip.dataset.provider || 'uniprot');
    });
});

// Unified Import Modal interactions
openFastaBtn.addEventListener('click', () => {
    closeExportMenu();
    closeLibraryModal();
    openFastaModal();
});
closeFastaModalBtn.addEventListener('click', closeFastaModal);
cancelFastaBtn.addEventListener('click', closeFastaModal);
fastaModalBackdrop.addEventListener('click', (e) => {
    if (e.target === fastaModalBackdrop) closeFastaModal();
});
window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeExportMenu();
        if (fastaModalBackdrop.classList.contains('open')) {
            closeFastaModal();
        }
        if (libraryModalBackdrop?.classList.contains('open')) {
            closeLibraryModal();
        }
        if (saveProfileModalBackdrop?.classList.contains('open')) {
            closeSaveProfileModal();
        }
    }
});

const readFastaFile = (file) => {
    if (!file) return;
    selectedImportFilename = file.name;
    fastaFileName.textContent = `Selected file: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
    const reader = new FileReader();
    reader.onload = () => {
        fastaTextarea.value = String(reader.result || '');
        fastaModalError.classList.remove('visible');
    };
    reader.readAsText(file);
};

fastaDropzone.addEventListener('click', () => fastaFileInput.click());
fastaFileInput.addEventListener('change', () => readFastaFile(fastaFileInput.files?.[0]));
fastaDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    fastaDropzone.classList.add('dragover');
});
fastaDropzone.addEventListener('dragleave', () => fastaDropzone.classList.remove('dragover'));
fastaDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    fastaDropzone.classList.remove('dragover');
    readFastaFile(e.dataTransfer?.files?.[0]);
});

submitFastaBtn.addEventListener('click', () => {
    importStructureUnified(fastaTextarea.value, selectedImportFilename);
});

toggleHydrogenBtn.addEventListener('click', () => {
    showHydrogens = !showHydrogens;
    toggleHydrogenBtn.classList.toggle('active', showHydrogens);
    renderer.setShowHydrogens(showHydrogens);
    syncUrlState({ replace: true });
});

toggleLabelsBtn.addEventListener('click', () => {
    showLabels = !showLabels;
    toggleLabelsBtn.classList.toggle('active', showLabels);
    renderer.setShowLabels(showLabels);
    syncUrlState({ replace: true });
});

toggleRotateBtn.addEventListener('click', () => {
    autoRotate = !autoRotate;
    toggleRotateBtn.classList.toggle('active', autoRotate);
    renderer.setAutoRotate(autoRotate);
});

resetCameraBtn.addEventListener('click', () => {
    renderer.resetCamera();
});

focusLigandBtn?.addEventListener('click', () => {
    renderer.toggleLigandCenter(true);
});

modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        currentDisplayMode = mode;
        modeButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderer.setDisplayMode(mode);
        syncUrlState({ replace: true });
    });
});

ligandModeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const mode = btn.dataset.ligandMode;
        currentLigandMode = mode;
        ligandModeButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderer.setLigandDisplayMode(mode);
        syncUrlState({ replace: true });
    });
});

window.addEventListener('popstate', () => {
    restoreStateFromUrl({ isPopState: true });
});

// Hydrate SSR history injected by EJS
function hydrateInitialHistory() {
    const scriptEl = document.getElementById('initialHistoryData');
    if (!scriptEl) return false;
    try {
        const parsed = JSON.parse(scriptEl.textContent || '[]');
        if (Array.isArray(parsed)) {
            historyItems = parsed;
            historyApiAvailable = true;
            return true;
        }
    } catch (err) {
        console.warn('Failed to parse SSR history JSON:', err);
    }
    return false;
}

// Boot
async function boot() {
    initTheme();
    initLanguage();
    applyStaticTranslations();
    initFastaSamples();
    fetchGeminiModelsConfig();

    let urlRestoredOnBoot = false;

    await initWorkspaceController({
        t,
        onWorkspaceChange: async (nextState, { history, isInitial }) => {
            historyApiAvailable = true;
            historyItems = nextState.isGuest ? [] : (Array.isArray(history) ? history : []);
            libraryMolecules = [...historyItems];
            libraryProfiles = [];
            activeLoadedProfileId = null;
            if (nextState.isGuest && (libraryActiveFolder === 'molecules' || libraryActiveFolder === 'profiles')) {
                libraryActiveFolder = 'proteins';
            }
            if (saveDockProfileBtn) {
                saveDockProfileBtn.disabled = nextState.isGuest;
                saveDockProfileBtn.title = nextState.isGuest ? t('saveProfileGuestDisabled') : t('saveProfileTitle');
            }
            renderHistoryPills();
            await fetchGeminiModelsConfig();
            if (libraryModalBackdrop?.classList.contains('open')) {
                await fetchLibraryData();
            }
            if (currentViewKind === 'protein' && activeProteinData) {
                renderProteinRightPanel(activeProteinData);
            }
            // If the user just unlocked a passphrase with existing history and no URL state was restored, load their latest molecule
            if (!nextState.isGuest && historyItems.length > 0 && !urlRestoredOnBoot && (isInitial || activeSmiles === DEFAULT_STARTER.smiles)) {
                const latest = historyItems[0];
                renderFromSmiles(latest.smiles, {
                    iupacName: latest.iupacName || latest.name || latest.smiles,
                    name: latest.name,
                    source: t('sqliteHistory'),
                    recordHistory: false,
                    replaceUrl: true,
                });
            }
        },
    });

    const hydrated = hydrateInitialHistory();
    if (!hydrated || isGuestMode()) {
        await fetchHistory();
    } else {
        renderHistoryPills();
    }

    // Restore full state from URL query params (shared link or browser refresh)
    const restored = await restoreStateFromUrl({ isPopState: false });
    urlRestoredOnBoot = Boolean(restored);
    if (restored) {
        return;
    }

    if (!isGuestMode() && historyItems.length > 0) {
        const latest = historyItems[0];
        renderFromSmiles(latest.smiles, {
            iupacName: latest.iupacName || latest.name || latest.smiles,
            name: latest.name,
            source: t('sqliteHistory'),
            recordHistory: false,
            replaceUrl: true,
        });
    } else {
        renderFromSmiles(DEFAULT_STARTER.smiles, {
            iupacName: DEFAULT_STARTER.iupacName,
            name: DEFAULT_STARTER.name,
            source: DEFAULT_STARTER.source,
            recordHistory: false,
            skipUrlSync: true,
            isDefaultLanding: true,
        });
    }
}

boot();
