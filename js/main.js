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

// DOM Elements
const canvas = document.getElementById('mainCanvas');
const labelsOverlay = document.getElementById('labelsOverlay');
const searchForm = document.getElementById('searchForm');
const iupacInput = document.getElementById('iupacInput');
const searchSubmitBtn = document.getElementById('searchSubmitBtn');
const errorBanner = document.getElementById('errorBanner');
const errorText = document.getElementById('errorText');
const historyContainer = document.getElementById('historyContainer');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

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

const toggleHydrogenBtn = document.getElementById('toggleHydrogenBtn');
const proteinColorGroup = document.getElementById('proteinColorGroup');
const colorButtons = document.querySelectorAll('.color-btn');
const toggleLabelsBtn = document.getElementById('toggleLabelsBtn');
const toggleRotateBtn = document.getElementById('toggleRotateBtn');
const resetCameraBtn = document.getElementById('resetCameraBtn');
const modeButtons = document.querySelectorAll('.mode-btn');

const atomTooltip = document.getElementById('atomTooltip');
const tooltipSymbol = document.getElementById('tooltipSymbol');
const tooltipName = document.getElementById('tooltipName');
const tooltipSub = document.getElementById('tooltipSub');
const tooltipMeta = document.getElementById('tooltipMeta');

// Receptor Affinity / Protein Sequence Panel elements
const receptorPanel = document.getElementById('receptorPanel');
const rightPanelTitle = document.getElementById('rightPanelTitle');
const rightPanelFooter = document.getElementById('rightPanelFooter');
const receptorMatchBadge = document.getElementById('receptorMatchBadge');
const refreshReceptorsBtn = document.getElementById('refreshReceptorsBtn');
const toggleReceptorPanelBtn = document.getElementById('toggleReceptorPanelBtn');
const receptorSourceText = document.getElementById('receptorSourceText');
const receptorChemblLink = document.getElementById('receptorChemblLink');
const proteinRecordBar = document.getElementById('proteinRecordBar');
const proteinRecordSelect = document.getElementById('proteinRecordSelect');
const receptorStatus = document.getElementById('receptorStatus');
const receptorList = document.getElementById('receptorList');

// FASTA Modal elements
const openFastaBtn = document.getElementById('openFastaBtn');
const fastaModalBackdrop = document.getElementById('fastaModalBackdrop');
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
    source: 'ตัวอย่างเริ่มต้น',
};

// State
let currentViewKind = 'molecule'; // 'molecule' | 'protein'
let showHydrogens = true;
let showLabels = false;
let autoRotate = false;
let activeSmiles = null;
let activeFastaText = null;
let activeFastaIndex = 0;
let historyItems = [];
let historyApiAvailable = true;
let isResolving = false;
let receptorAbortController = null;

// Initialize 3D Renderer (supports both small molecules & proteins)
const renderer = new MoleculeRenderer3D(canvas, labelsOverlay, handleAtomHover, handleResidueHover);

function showError(message) {
    errorText.textContent = message;
    errorBanner.classList.add('visible');
}

function clearError() {
    errorBanner.classList.remove('visible');
    errorText.textContent = '';
}

function setLoadingState(loading) {
    isResolving = loading;
    searchSubmitBtn.disabled = loading;
    searchSubmitBtn.innerHTML = loading ? '<span>กำลังแปลง...</span>' : '<span>สร้างโมเลกุล</span>';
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

    tooltipName.textContent = `${el.name} (${el.symbol})`;
    tooltipSub.textContent = `${el.nameTh} · อะตอม #${atom.id + 1}`;

    const hybMap = { sp: 'sp (เส้นตรง)', sp2: 'sp² (แบนราบ)', sp3: 'sp³ (ทรงสี่หน้า)', s: '1s (ไฮโดรเจน)' };
    const hybLabel = hybMap[atom.hybridization] || atom.hybridization;
    const p = atom.position;

    tooltipMeta.innerHTML = `
        <div>ไฮบริไดเซชัน: ${hybLabel}</div>
        <div>มวลอะตอม: ${el.mass.toFixed(3)} u${atom.charge ? ` · ประจุ: ${atom.charge > 0 ? '+' : ''}${atom.charge}` : ''}</div>
        <div>พิกัด: (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) Å</div>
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
        <div>กลุ่มกรดอะมิโน: ${group}</div>
        <div>พิกัด Cα: (${res.x.toFixed(1)}, ${res.y.toFixed(1)}, ${res.z.toFixed(1)}) Å</div>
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

function setDockModeUI(kind) {
    currentViewKind = kind;
    const isProtein = kind === 'protein';
    toggleHydrogenBtn.style.display = isProtein ? 'none' : 'inline-flex';
    proteinColorGroup.style.display = isProtein ? 'inline-flex' : 'none';
    proteinRecordBar.style.display = 'none';

    const modeLabels = isProtein
        ? { 'ball-and-stick': 'Ribbon', 'space-filling': 'Surface', stick: 'Cα Trace' }
        : { 'ball-and-stick': 'Ball & Stick', 'space-filling': 'Space-Fill', stick: 'Stick' };

    modeButtons.forEach((btn) => {
        const key = btn.dataset.mode;
        if (modeLabels[key]) btn.textContent = modeLabels[key];
    });
}

function updateInfoPanel(molecule, info, { iupacName = null, name = null, source = null } = {}) {
    setDockModeUI('molecule');
    statLabel1.textContent = 'มวลโมเลกุล';
    statUnit1.textContent = 'g/mol';
    statLabel2.textContent = 'จำนวนอะตอม';
    statLabel3.textContent = 'พันธะเคมี';
    statLabel4.textContent = 'วงแหวน / ประจุ';
    legendTitle.textContent = 'องค์ประกอบธาตุ (CPK)';

    rightPanelTitle.textContent = 'Receptor Affinity';
    rightPanelFooter.innerHTML = '<span>Ki / IC50 ต่ำ = จับแรง</span><span>pChEMBL สูง = จับแรง</span>';
    const knownMeta = SAMPLE_MOLECULES.find((s) => s.smiles === molecule.smiles) || null;
    const displayTitle = iupacName || name || (knownMeta ? `${knownMeta.name} (${knownMeta.nameTh})` : 'โมเลกุล 3 มิติ');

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
        chip.title = `${item.name} (${item.nameTh})`;
        chip.innerHTML = `
            <span class="legend-dot" style="background:${item.color}"></span>
            <span class="legend-symbol">${item.symbol}</span>
            <span class="legend-count">×${item.count}</span>
        `;
        legendList.appendChild(chip);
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
        throw new Error(data.error || `ไม่สามารถแปลงชื่อ IUPAC "${query}" ได้`);
    }
    return data; // { query, iupacName, smiles, source }
}

async function fetchHistory() {
    try {
        const res = await fetch('/api/history?limit=40', { cache: 'no-store' });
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
}

async function saveSearchToHistory({ smiles, iupacName, name, info }) {
    try {
        const payload = {
            smiles,
            iupacName: iupacName || null,
            name: name || null,
            formula: info.formulaPretty,
            molecularWeight: Number(info.molecularWeight.toFixed(2)),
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
        }
    } catch (err) {
        historyApiAvailable = false;
        console.warn('Failed to save history to SQLite:', err);
        renderHistoryPills();
    }
}

async function deleteHistoryById(id) {
    try {
        const res = await fetch(`/api/history/${encodeURIComponent(id)}`, {
            method: 'DELETE',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        historyItems = historyItems.filter((it) => it.id !== id);
        renderHistoryPills();
    } catch {
        showError('ไม่สามารถลบรายการประวัติได้');
    }
}

async function clearAllHistory() {
    try {
        const res = await fetch('/api/history', { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        historyItems = [];
        renderHistoryPills();
    } catch {
        showError('ไม่สามารถล้างประวัติการค้นหาได้');
    }
}

// --- Receptor Affinity Panel Helpers ---

function formatAffinityValue(nm, relation = '=', type = 'Ki') {
    if (nm === null || nm === undefined || !Number.isFinite(nm)) return 'ไม่มีข้อมูล';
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
        retryBtn.textContent = 'ลองใหม่';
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
            : 'ไม่มีข้อมูล';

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
            leftMeta.textContent = r.pChEMBL != null
                ? `pChEMBL ${r.pChEMBL.toFixed(2)} · ${r.potency.labelTh}`
                : r.potency.labelTh;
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

    refreshReceptorsBtn.disabled = true;
    receptorMatchBadge.textContent = '...';
    receptorChemblLink.style.display = 'none';
    receptorSourceText.textContent = 'กำลังค้นหา PubChem / ChEMBL...';
    setReceptorStatus('กำลังดึงข้อมูล Receptor Affinity จาก ChEMBL (Homo sapiens)...');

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
            ? 'ChEMBL · SQLite Cache'
            : (data.source || 'ChEMBL · Human');

        renderReceptorRows(data.receptors || []);

        if (data.status === 'offline') {
            setReceptorStatus(data.error || 'ไม่สามารถเชื่อมต่อ ChEMBL ได้', { isError: true, showRetry: true });
        } else if (data.status === 'not_found') {
            setReceptorStatus('ไม่พบโมเลกุลนี้ในฐานข้อมูล ChEMBL (อาจเป็นสารใหม่หรือยังไม่มีข้อมูลเชิงทดลอง)');
        } else if (data.status === 'no_receptor_data') {
            setReceptorStatus('พบโมเลกุลใน ChEMBL แต่ยังไม่มีรายงานค่า Affinity บนทั้ง 10 กลุ่ม Receptor นี้');
        } else {
            setReceptorStatus(null);
        }
    } catch (err) {
        if (err.name === 'AbortError') return;
        receptorMatchBadge.textContent = '0/10';
        receptorSourceText.textContent = 'เชื่อมต่อไม่สำเร็จ';
        setReceptorStatus('ไม่สามารถโหลดข้อมูล Receptor Affinity ได้', { isError: true, showRetry: true });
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
                fastaFileName.textContent = `เลือกตัวอย่าง: ${s.label}`;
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

    statLabel1.textContent = 'มวลโมเลกุล';
    statWeight.textContent = st.molecularWeightKDa.toFixed(2);
    statUnit1.textContent = 'kDa';

    statLabel2.textContent = 'จุดไอโซอิเล็กทริก (pI)';
    statAtoms.textContent = `${st.isoelectricPoint.toFixed(2)}`;

    statLabel3.textContent = 'GRAVY Hydropathy';
    statBonds.textContent = `${st.gravy >= 0 ? '+' : ''}${st.gravy.toFixed(2)}`;

    statLabel4.textContent = 'ประจุ (pH 7.4)';
    statRings.textContent = `${st.chargeAt74 >= 0 ? '+' : ''}${st.chargeAt74.toFixed(1)}`;

    legendTitle.textContent = 'กลุ่มกรดอะมิโน';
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
    rightPanelTitle.textContent = 'Protein Sequence';
    const chainsCount = protein.structure?.chains?.length || 1;
    receptorMatchBadge.textContent = `${protein.structure?.totalResiduesRendered || protein.stats.length} aa`;

    receptorSourceText.textContent = protein.cached
        ? `${protein.source} · Cache`
        : protein.source;

    if (protein.externalUrl) {
        receptorChemblLink.textContent = protein.pdbId || protein.uniprotId || 'เปิดฐานข้อมูล';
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
        ? '<span>น้ำเงิน: pLDDT >90</span><span>ส้ม: <50</span>'
        : '<span>N-term (น้ำเงิน) → C-term (แดง)</span>';
}

async function loadProteinFASTA(fastaText, { recordIndex = 0, forceRefresh = false } = {}) {
    fastaModalError.classList.remove('visible');
    submitFastaBtn.disabled = true;
    submitFastaBtn.innerHTML = '<span>กำลังดึงโครงสร้าง 3 มิติ...</span>';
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

        if (receptorAbortController) {
            receptorAbortController.abort();
        }

        activeFastaText = fastaText;
        activeFastaIndex = data.selectedIndex || 0;
        activeSmiles = null;
        renderHistoryPills();

        const chosenScheme = renderer.setProtein(data, true);
        colorButtons.forEach((b) => b.classList.toggle('active', b.dataset.color === chosenScheme));
        updateProteinInfoPanel(data);
        renderProteinRightPanel(data);
        closeFastaModal();
    } catch (err) {
        if (fastaModalBackdrop.classList.contains('open')) {
            showFastaModalError(err.message || 'ไม่สามารถนำเข้า FASTA ได้');
        } else {
            showError(err.message || 'ไม่สามารถโหลดโครงสร้างโปรตีนได้');
        }
    } finally {
        submitFastaBtn.disabled = false;
        submitFastaBtn.innerHTML = '<span>สร้างโครงสร้าง 3 มิติ</span>';
        refreshReceptorsBtn.disabled = false;
    }
}

function renderHistoryPills() {
    historyContainer.innerHTML = '';

    if (!historyApiAvailable) {
        clearHistoryBtn.style.display = 'none';
        const hint = document.createElement('span');
        hint.className = 'history-empty';
        hint.textContent = 'ไม่พบเซิร์ฟเวอร์ Express/SQLite (รัน npm start เพื่อเปิดใช้งานประวัติ)';
        historyContainer.appendChild(hint);
        return;
    }

    if (historyItems.length === 0) {
        clearHistoryBtn.style.display = 'none';
        const empty = document.createElement('span');
        empty.className = 'history-empty';
        empty.textContent = 'ยังไม่มีประวัติการค้นหา — ลองกรอกชื่อ IUPAC ด้านบนแล้วกดสร้างโมเลกุล';
        historyContainer.appendChild(empty);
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
        pill.title = `${displayTitle} · SMILES: ${item.smiles}${item.searchCount > 1 ? ` (ค้นหา ${item.searchCount} ครั้ง)` : ''}`;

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
                source: 'SQLite History',
                recordHistory: false,
            });
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'history-pill-del';
        delBtn.title = 'ลบออกจากประวัติ';
        delBtn.setAttribute('aria-label', `ลบ ${displayTitle} ออกจากประวัติ`);
        delBtn.textContent = '×';
        delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteHistoryById(item.id);
        });

        pill.appendChild(mainBtn);
        pill.appendChild(delBtn);
        historyContainer.appendChild(pill);
    }
}

async function renderFromSmiles(smilesStr, { iupacName = null, name = null, source = null, recordHistory = false } = {}) {
    const parsed = parseSMILES(smilesStr);
    const molecule3D = generate3DCoordinates(parsed);
    const info = computeMoleculeInfo(molecule3D);

    const knownMeta = SAMPLE_MOLECULES.find((s) => s.smiles === parsed.smiles) || null;
    const finalName = name || (knownMeta ? knownMeta.name : null);
    const finalIupac = iupacName || finalName || parsed.smiles;

    activeSmiles = parsed.smiles;
    iupacInput.value = finalIupac;

    renderer.setMolecule(molecule3D, true);
    updateInfoPanel(molecule3D, info, {
        iupacName: finalIupac,
        name: finalName,
        source,
    });

    // Fetch human receptor affinity profile asynchronously (PubChem -> ChEMBL + SQLite cache)
    loadReceptorAffinity(parsed.smiles, { forceRefresh: false });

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

async function searchByIUPAC(rawQuery) {
    const query = (rawQuery || '').trim();
    if (!query) {
        showError('กรุณากรอกชื่อ IUPAC เช่น 2-acetoxybenzoic acid หรือ propan-2-ol');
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
            recordHistory: true,
        });
    } catch (err) {
        showError(err.message || 'ไม่สามารถแปลงชื่อ IUPAC เป็นโครงสร้าง 3 มิติได้');
    } finally {
        setLoadingState(false);
    }
}

// Event Listeners
searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    searchByIUPAC(iupacInput.value);
});

clearHistoryBtn.addEventListener('click', () => {
    clearAllHistory();
});

refreshReceptorsBtn.addEventListener('click', () => {
    if (currentViewKind === 'protein' && activeFastaText) {
        loadProteinFASTA(activeFastaText, { recordIndex: activeFastaIndex, forceRefresh: true });
    } else if (activeSmiles) {
        loadReceptorAffinity(activeSmiles, { forceRefresh: true });
    }
});

toggleReceptorPanelBtn.addEventListener('click', () => {
    const collapsed = receptorPanel.classList.toggle('collapsed');
    toggleReceptorPanelBtn.textContent = collapsed ? '+' : '−';
});

proteinRecordSelect.addEventListener('change', () => {
    if (activeFastaText) {
        loadProteinFASTA(activeFastaText, { recordIndex: Number(proteinRecordSelect.value) || 0 });
    }
});

colorButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const scheme = btn.dataset.color;
        colorButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderer.setProteinColorScheme(scheme);
    });
});

// FASTA Modal interactions
openFastaBtn.addEventListener('click', openFastaModal);
closeFastaModalBtn.addEventListener('click', closeFastaModal);
cancelFastaBtn.addEventListener('click', closeFastaModal);
fastaModalBackdrop.addEventListener('click', (e) => {
    if (e.target === fastaModalBackdrop) closeFastaModal();
});
window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fastaModalBackdrop.classList.contains('open')) {
        closeFastaModal();
    }
});

const readFastaFile = (file) => {
    if (!file) return;
    fastaFileName.textContent = `ไฟล์ที่เลือก: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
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
    loadProteinFASTA(fastaTextarea.value, { recordIndex: 0, forceRefresh: false });
});

toggleHydrogenBtn.addEventListener('click', () => {
    showHydrogens = !showHydrogens;
    toggleHydrogenBtn.classList.toggle('active', showHydrogens);
    renderer.setShowHydrogens(showHydrogens);
});

toggleLabelsBtn.addEventListener('click', () => {
    showLabels = !showLabels;
    toggleLabelsBtn.classList.toggle('active', showLabels);
    renderer.setShowLabels(showLabels);
});

toggleRotateBtn.addEventListener('click', () => {
    autoRotate = !autoRotate;
    toggleRotateBtn.classList.toggle('active', autoRotate);
    renderer.setAutoRotate(autoRotate);
});

resetCameraBtn.addEventListener('click', () => {
    renderer.resetCamera();
});

modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        modeButtons.forEach((b) => b.classList.toggle('active', b === btn));
        renderer.setDisplayMode(mode);
    });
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
    initFastaSamples();
    const hydrated = hydrateInitialHistory();
    if (!hydrated) {
        await fetchHistory();
    }
    if (historyItems.length > 0) {
        const latest = historyItems[0];
        renderFromSmiles(latest.smiles, {
            iupacName: latest.iupacName || latest.name || latest.smiles,
            name: latest.name,
            source: 'SQLite History',
            recordHistory: false,
        });
    } else {
        renderFromSmiles(DEFAULT_STARTER.smiles, {
            iupacName: DEFAULT_STARTER.iupacName,
            name: DEFAULT_STARTER.name,
            source: DEFAULT_STARTER.source,
            recordHistory: false,
        });
    }
}

boot();
