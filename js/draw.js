/**
 * draw.js
 * Interactive 2D Chemical Structure Sketcher (/draw) for Phetamine.
 *
 * Features:
 * - 30° angle-snapping bond drawing (gives exact 120° zig-zag & ring angles)
 * - Fixed standard bond length (56px) + 18px snap-to-vertex ring closure
 * - Drag from ANY ring vertex or atom corner to sprout alkyl chains or heteroatoms
 * - Single-click any atom/corner with Bond tool to auto-sprout along the smartest outward bisector
 * - Single-click any atom with Element tool to change its element; drag to sprout that element
 * - Ring templates (Benzene, Cyclohexane, Cyclopentane, Cyclobutane, Cyclopropane):
 *   hover edge = fuse ring along bond, hover atom = attach outward from vertex, empty = place ring
 * - Undo / Redo, Eraser, Charge +/-, Select & Move, Pan, Center
 * - Live SMILES + live IUPAC reverse lookup + Save directly to Library (MariaDB) + Open in 3D Studio
 */

import { getElementData, hexToCss, computeMoleculeInfo } from './chemistry.js';
import { parseSMILES } from './smilesParser.js';
import { graphToSMILES, getAtomValenceInfo, smilesTo2DGraph } from './smilesWriter.js';
import { initLanguage, getLanguage, setLanguage, t } from './i18n.js';
import { initTheme, isLightTheme, toggleTheme, updateThemeToggleButton, watchSystemTheme } from './theme.js';

const BOND_LEN = 56;
const SNAP_RADIUS = 18;
const ATOM_HIT_RADIUS = 16;
const BOND_HIT_DIST = 10;
const ANGLE_STEP = Math.PI / 6; // 30 degrees (exact 60°, 90°, 120°, 150°, 180°)

const RING_SPECS = {
    benzene: { sides: 6, aromatic: true },
    cyclohexane: { sides: 6, aromatic: false },
    cyclopentane: { sides: 5, aromatic: false },
    cyclobutane: { sides: 4, aromatic: false },
    cyclopropane: { sides: 3, aromatic: false },
};

// DOM Elements
const canvas = document.getElementById('drawCanvas');
const ctx = canvas.getContext('2d');
const toolButtons = document.querySelectorAll('[data-tool]');
const elementButtons = document.querySelectorAll('[data-element]');
const langButtons = document.querySelectorAll('.lang-btn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const centerBtn = document.getElementById('centerBtn');
const clearBtn = document.getElementById('clearBtn');

const iupacInput = document.getElementById('drawIupacInput');
const iupacStatus = document.getElementById('drawIupacStatus');
const smilesOutput = document.getElementById('drawSmilesOutput');
const copySmilesBtn = document.getElementById('copySmilesBtn');
const saveLibraryBtn = document.getElementById('saveLibraryBtn');
const open3dBtn = document.getElementById('open3dBtn');
const saveNotice = document.getElementById('drawSaveNotice');
const angleBadge = document.getElementById('drawAngleBadge');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const zoomResetBtn = document.getElementById('zoomResetBtn');
const zoomInBtn = document.getElementById('zoomInBtn');

// Canvas Camera (Zoom & Pan isolated to #drawCanvas only)
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3.5;
let viewZoom = 1.0;
let viewPanX = 0;
let viewPanY = 0;

// Graph State
let atoms = []; // [{ id, x, y, element, charge }]
let bonds = []; // [{ from, to, order }]
let nextAtomId = 1;
let undoStack = [];
let redoStack = [];

// Active Tool State
let activeTool = 'bond-1'; // 'bond-1' | 'bond-2' | 'bond-3' | 'benzene' | 'cyclohexane' | 'cyclopentane' | 'cyclobutane' | 'cyclopropane' | 'element' | 'charge-plus' | 'charge-minus' | 'select' | 'erase'
let activeElement = 'C';

// Pointer & Interaction State
let hoverAtom = null;
let hoverBond = null;
let pointerPos = { x: 0, y: 0 };
let pointerInside = false;
let dragState = null; // { mode: 'bond'|'move'|'pan', ... }
let currentSmiles = '';
let iupacManualEdited = false;
let lastResolvedIupac = '';
let iupacDebounceTimer = null;
let iupacAbortController = null;

// --- Undo / Redo Snapshot Helpers ---

function snapshotGraph() {
    return {
        atoms: atoms.map((a) => ({ ...a })),
        bonds: bonds.map((b) => ({ ...b })),
        nextAtomId,
    };
}

function pushUndo() {
    undoStack.push(snapshotGraph());
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
}

function restoreSnapshot(snap) {
    atoms = snap.atoms.map((a) => ({ ...a }));
    bonds = snap.bonds.map((b) => ({ ...b }));
    nextAtomId = snap.nextAtomId;
    onGraphChanged();
}

function doUndo() {
    if (undoStack.length === 0) return;
    redoStack.push(snapshotGraph());
    restoreSnapshot(undoStack.pop());
    updateHistoryButtons();
}

function doRedo() {
    if (redoStack.length === 0) return;
    undoStack.push(snapshotGraph());
    restoreSnapshot(redoStack.pop());
    updateHistoryButtons();
}

function updateHistoryButtons() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
}

// --- Geometry & Chemical Snapping Helpers ---

function getAtomById(id) {
    return atoms.find((a) => a.id === id) || null;
}

function getIncidentBonds(atomId) {
    return bonds.filter((b) => b.from === atomId || b.to === atomId);
}

function getBondOrderSum(atomId) {
    let sum = 0;
    for (const b of bonds) {
        if (b.from === atomId || b.to === atomId) sum += b.order || 1;
    }
    return sum;
}

function findBondBetween(idA, idB) {
    return bonds.find(
        (b) => (b.from === idA && b.to === idB) || (b.from === idB && b.to === idA)
    ) || null;
}

function findAtomNear(x, y, radius = ATOM_HIT_RADIUS / viewZoom, excludeId = null) {
    let best = null;
    let bestD = radius;
    for (const a of atoms) {
        if (a.id === excludeId) continue;
        const d = Math.hypot(a.x - x, a.y - y);
        if (d < bestD) {
            bestD = d;
            best = a;
        }
    }
    return best;
}

function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function findBondNear(x, y, maxDist = BOND_HIT_DIST / viewZoom) {
    let best = null;
    let bestD = maxDist;
    const endClearance = 12 / viewZoom;
    for (const b of bonds) {
        const a1 = getAtomById(b.from);
        const a2 = getAtomById(b.to);
        if (!a1 || !a2) continue;
        // Ignore the very ends near atoms so atom clicks always win
        if (Math.hypot(x - a1.x, y - a1.y) < endClearance || Math.hypot(x - a2.x, y - a2.y) < endClearance) continue;
        const d = pointToSegmentDist(x, y, a1.x, a1.y, a2.x, a2.y);
        if (d < bestD) {
            bestD = d;
            best = b;
        }
    }
    return best;
}

/**
 * Snaps an arbitrary drag direction to 30° increments (or to a nearby existing atom for ring closure).
 */
function computeSnappedEndpoint(startAtom, rawX, rawY) {
    // 1. Snap directly onto an existing atom if pointer is close (easy ring closure!)
    const snapTarget = findAtomNear(rawX, rawY, SNAP_RADIUS, startAtom.id);
    if (snapTarget) {
        const angle = Math.atan2(snapTarget.y - startAtom.y, snapTarget.x - startAtom.x);
        return { x: snapTarget.x, y: snapTarget.y, targetAtom: snapTarget, angle };
    }

    // 2. Otherwise snap angle to nearest 30° increment (or outward bisector if within 12° of bisector)
    const rawAngle = Math.atan2(rawY - startAtom.y, rawX - startAtom.x);
    let snappedAngle = Math.round(rawAngle / ANGLE_STEP) * ANGLE_STEP;

    // Check if atom has 2 existing bonds (e.g. cyclopentane/hexagon vertex) -> also allow exact outward bisector snap!
    const inc = getIncidentBonds(startAtom.id);
    if (inc.length === 2) {
        const bisector = computeSmartSproutAngle(startAtom);
        const diff = Math.abs(Math.atan2(Math.sin(rawAngle - bisector), Math.cos(rawAngle - bisector)));
        if (diff < (12 * Math.PI) / 180) {
            snappedAngle = bisector;
        }
    }

    const ex = startAtom.x + Math.cos(snappedAngle) * BOND_LEN;
    const ey = startAtom.y + Math.sin(snappedAngle) * BOND_LEN;

    // Also check if snapped endpoint lands right on top of an existing atom!
    const endpointAtom = findAtomNear(ex, ey, SNAP_RADIUS, startAtom.id);
    if (endpointAtom) {
        return { x: endpointAtom.x, y: endpointAtom.y, targetAtom: endpointAtom, angle: snappedAngle };
    }

    return { x: ex, y: ey, targetAtom: null, angle: snappedAngle };
}

/**
 * Computes the ideal chemical sprout angle when single-clicking an existing atom:
 * - 0 bonds: -30° (classic upward-right zig-zag start)
 * - 1 bond: +120° or -120° zig-zag (choosing side further from neighbors / upward-right preference)
 * - >=2 bonds (e.g. ANY corner of a 3/4/5/6-membered ring!): exact bisector of the largest angular gap!
 */
function computeSmartSproutAngle(atom) {
    const inc = getIncidentBonds(atom.id);
    if (inc.length === 0) return -Math.PI / 6; // -30°

    const angles = inc.map((b) => {
        const other = getAtomById(b.from === atom.id ? b.to : b.from);
        return Math.atan2(other.y - atom.y, other.x - atom.x);
    });

    if (angles.length === 1) {
        const back = angles[0];
        const candA = back + (2 * Math.PI) / 3; // +120°
        const candB = back - (2 * Math.PI) / 3; // -120°
        // Prefer the candidate that stays more horizontal / zig-zag and avoids crowding existing atoms
        const scoreCand = (ang) => {
            const px = atom.x + Math.cos(ang) * BOND_LEN;
            const py = atom.y + Math.sin(ang) * BOND_LEN;
            let minD = 999;
            for (const other of atoms) {
                if (other.id === atom.id) continue;
                minD = Math.min(minD, Math.hypot(other.x - px, other.y - py));
            }
            // Slight preference for alternating up/down horizontal zig-zag
            return minD + Math.abs(Math.cos(ang)) * 4;
        };
        return scoreCand(candA) >= scoreCand(candB) ? candA : candB;
    }

    // >= 2 bonds: find the largest angular gap and bisect it (exact outward bisector on every ring corner!)
    const sorted = [...angles].sort((a, b) => a - b);
    let bestGap = -1;
    let bestBisector = 0;
    for (let i = 0; i < sorted.length; i++) {
        const a1 = sorted[i];
        const a2 = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 2 * Math.PI;
        const gap = a2 - a1;
        if (gap > bestGap) {
            bestGap = gap;
            bestBisector = a1 + gap / 2;
        }
    }
    return bestBisector;
}

/**
 * Computes preview vertices and bond orders for placing/fusing/attaching a ring template.
 */
function computeRingPreview(ringType, cursorX, cursorY) {
    const spec = RING_SPECS[ringType];
    if (!spec) return null;
    const { sides, aromatic } = spec;
    const radius = BOND_LEN / (2 * Math.sin(Math.PI / sides));
    const apothem = BOND_LEN / (2 * Math.tan(Math.PI / sides));

    // Case 1: Hovering over an existing BOND -> fuse ring along this edge toward cursor side!
    const nearBond = findBondNear(cursorX, cursorY, 14);
    if (nearBond) {
        const a1 = getAtomById(nearBond.from);
        const a2 = getAtomById(nearBond.to);
        if (a1 && a2) {
            const mx = (a1.x + a2.x) / 2;
            const my = (a1.y + a2.y) / 2;
            const dx = a2.x - a1.x;
            const dy = a2.y - a1.y;
            const edgeLen = Math.hypot(dx, dy) || BOND_LEN;
            // Unit normal perpendicular to edge
            let nx = -dy / edgeLen;
            let ny = dx / edgeLen;
            // Point normal toward cursor (or away from existing ring center if cursor is right on the line)
            const dot = (cursorX - mx) * nx + (cursorY - my) * ny;
            if (dot < 0) {
                nx = -nx;
                ny = -ny;
            }

            const cx = mx + nx * apothem;
            const cy = my + ny * apothem;

            // Start from a1 and step around polygon in direction of a2 -> rest of vertices
            const ang1 = Math.atan2(a1.y - cy, a1.x - cx);
            const ang2 = Math.atan2(a2.y - cy, a2.x - cx);
            const stepSign = Math.sin(ang2 - ang1) >= 0 ? 1 : -1;
            const step = (stepSign * 2 * Math.PI) / sides;

            const pts = [];
            for (let k = 0; k < sides; k++) {
                if (k === 0) pts.push({ x: a1.x, y: a1.y, existingAtom: a1 });
                else if (k === 1) pts.push({ x: a2.x, y: a2.y, existingAtom: a2 });
                else {
                    const ang = ang1 + step * k;
                    const px = cx + Math.cos(ang) * radius;
                    const py = cy + Math.sin(ang) * radius;
                    pts.push({ x: px, y: py, existingAtom: findAtomNear(px, py, SNAP_RADIUS) });
                }
            }

            const edges = [];
            // For fused benzene, start double bonds cleanly avoiding over-valencing the shared bond
            const sharedIsDouble = nearBond.order === 2;
            for (let k = 0; k < sides; k++) {
                let order = 1;
                if (aromatic) {
                    order = sharedIsDouble ? (k % 2 === 0 ? 2 : 1) : (k % 2 === 1 ? 2 : 1);
                }
                edges.push({ fromIdx: k, toIdx: (k + 1) % sides, order, skipShared: k === 0 });
            }
            return { pts, edges, mode: 'fuse' };
        }
    }

    // Case 2: Hovering over an existing ATOM -> attach ring outward from that vertex!
    const nearAtom = findAtomNear(cursorX, cursorY, ATOM_HIT_RADIUS + 4);
    if (nearAtom) {
        const dir = computeSmartSproutAngle(nearAtom);
        const cx = nearAtom.x + Math.cos(dir) * radius;
        const cy = nearAtom.y + Math.sin(dir) * radius;
        const startAng = dir + Math.PI; // points back to nearAtom
        const step = (2 * Math.PI) / sides;

        const pts = [];
        for (let k = 0; k < sides; k++) {
            if (k === 0) {
                pts.push({ x: nearAtom.x, y: nearAtom.y, existingAtom: nearAtom });
            } else {
                const ang = startAng + step * k;
                const px = cx + Math.cos(ang) * radius;
                const py = cy + Math.sin(ang) * radius;
                pts.push({ x: px, y: py, existingAtom: findAtomNear(px, py, SNAP_RADIUS) });
            }
        }
        const edges = [];
        for (let k = 0; k < sides; k++) {
            const order = aromatic && k % 2 === 0 ? 2 : 1;
            edges.push({ fromIdx: k, toIdx: (k + 1) % sides, order, skipShared: false });
        }
        return { pts, edges, mode: 'attach' };
    }

    // Case 3: Empty canvas -> pointy-top regular polygon centered at cursor
    const startAng = -Math.PI / 2;
    const step = (2 * Math.PI) / sides;
    const pts = [];
    for (let k = 0; k < sides; k++) {
        const ang = startAng + step * k;
        const px = cursorX + Math.cos(ang) * radius;
        const py = cursorY + Math.sin(ang) * radius;
        pts.push({ x: px, y: py, existingAtom: findAtomNear(px, py, SNAP_RADIUS) });
    }
    const edges = [];
    for (let k = 0; k < sides; k++) {
        const order = aromatic && k % 2 === 0 ? 2 : 1;
        edges.push({ fromIdx: k, toIdx: (k + 1) % sides, order, skipShared: false });
    }
    return { pts, edges, mode: 'place' };
}

function commitRingPreview(preview) {
    if (!preview) return;
    pushUndo();
    const placedIds = preview.pts.map((pt) => {
        if (pt.existingAtom) return pt.existingAtom.id;
        const atom = {
            id: nextAtomId++,
            x: pt.x,
            y: pt.y,
            element: 'C',
            charge: 0,
        };
        atoms.push(atom);
        return atom.id;
    });

    for (const edge of preview.edges) {
        if (edge.skipShared) continue;
        const idA = placedIds[edge.fromIdx];
        const idB = placedIds[edge.toIdx];
        if (idA === idB) continue;
        const existing = findBondBetween(idA, idB);
        if (!existing) {
            bonds.push({ from: idA, to: idB, order: edge.order });
        }
    }
    onGraphChanged();
}

// --- Graph Mutations ---

function addAtom(x, y, element = 'C') {
    const atom = { id: nextAtomId++, x, y, element, charge: 0 };
    atoms.push(atom);
    return atom;
}

function addOrUpdateBond(idA, idB, order = 1) {
    if (idA === idB) return;
    const existing = findBondBetween(idA, idB);
    if (existing) {
        existing.order = order;
    } else {
        bonds.push({ from: idA, to: idB, order });
    }
}

function deleteAtom(atomId) {
    atoms = atoms.filter((a) => a.id !== atomId);
    bonds = bonds.filter((b) => b.from !== atomId && b.to !== atomId);
}

function deleteBond(bond) {
    bonds = bonds.filter((b) => b !== bond);
    // Clean up completely orphaned carbon atoms? Keep standalone heteroatoms, clean only isolated vertices if desired — actually keeping clicked atoms avoids surprise deletion.
}

function updateZoomLabel() {
    if (zoomResetBtn) {
        zoomResetBtn.textContent = `${Math.round(viewZoom * 100)}%`;
    }
}

function screenToWorld(sx, sy) {
    return {
        x: (sx - viewPanX) / viewZoom,
        y: (sy - viewPanY) / viewZoom,
    };
}

function zoomAtScreenPoint(nextZoom, anchorX, anchorY) {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
    if (Math.abs(clamped - viewZoom) < 0.001) return;
    const worldX = (anchorX - viewPanX) / viewZoom;
    const worldY = (anchorY - viewPanY) / viewZoom;
    viewZoom = clamped;
    viewPanX = anchorX - worldX * viewZoom;
    viewPanY = anchorY - worldY * viewZoom;
    updateZoomLabel();
    draw();
}

function zoomByFactor(factor, anchorX = null, anchorY = null) {
    const ax = anchorX ?? (canvas.clientWidth || 800) / 2;
    const ay = anchorY ?? (canvas.clientHeight || 600) / 2;
    zoomAtScreenPoint(viewZoom * factor, ax, ay);
}

function resetCanvasZoom() {
    const ax = (canvas.clientWidth || 800) / 2;
    const ay = (canvas.clientHeight || 600) / 2;
    zoomAtScreenPoint(1.0, ax, ay);
}

function centerGraphOnCanvas() {
    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    if (atoms.length === 0) {
        viewZoom = 1.0;
        viewPanX = 0;
        viewPanY = 0;
        updateZoomLabel();
        draw();
        return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const a of atoms) {
        if (a.x < minX) minX = a.x;
        if (a.x > maxX) maxX = a.x;
        if (a.y < minY) minY = a.y;
        if (a.y > maxY) maxY = a.y;
    }
    const graphW = Math.max(80, maxX - minX + 120);
    const graphH = Math.max(80, maxY - minY + 120);
    const fitZoom = Math.min(1.0, (w - 40) / graphW, (h - 40) / graphH);
    viewZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, fitZoom));
    viewPanX = w / 2 - ((minX + maxX) / 2) * viewZoom;
    viewPanY = h / 2 - ((minY + maxY) / 2) * viewZoom;
    updateZoomLabel();
    draw();
}

// --- Live SMILES & IUPAC Preview ---

function setSaveNotice(msg, type = 'info') {
    if (!saveNotice) return;
    if (!msg) {
        saveNotice.style.display = 'none';
        saveNotice.textContent = '';
        saveNotice.className = 'draw-save-notice';
        return;
    }
    saveNotice.style.display = 'block';
    saveNotice.textContent = msg;
    saveNotice.className = `draw-save-notice ${type}`;
}

function onGraphChanged() {
    currentSmiles = graphToSMILES(atoms, bonds);
    if (smilesOutput) {
        smilesOutput.textContent = currentSmiles || '—';
    }

    const hasMol = Boolean(currentSmiles);
    if (copySmilesBtn) copySmilesBtn.disabled = !hasMol;
    if (saveLibraryBtn) saveLibraryBtn.disabled = !hasMol;
    if (open3dBtn) open3dBtn.disabled = !hasMol;

    setSaveNotice(null);
    scheduleIupacLookup(currentSmiles);
    draw();
}

function scheduleIupacLookup(smiles) {
    if (iupacDebounceTimer) {
        clearTimeout(iupacDebounceTimer);
        iupacDebounceTimer = null;
    }
    if (iupacAbortController) {
        iupacAbortController.abort();
        iupacAbortController = null;
    }

    if (!smiles) {
        iupacManualEdited = false;
        lastResolvedIupac = '';
        if (iupacInput) iupacInput.value = '';
        if (iupacStatus) iupacStatus.textContent = t('drawEmptyHint');
        return;
    }

    if (iupacStatus) iupacStatus.textContent = t('drawResolvingIupac');

    iupacDebounceTimer = setTimeout(async () => {
        const controller = new AbortController();
        iupacAbortController = controller;
        try {
            const res = await fetch(`/api/smiles-to-iupac?smiles=${encodeURIComponent(smiles)}`, {
                cache: 'no-store',
                signal: controller.signal,
            });
            const data = await res.json().catch(() => ({}));
            if (controller.signal.aborted) return;

            if (res.ok && data.iupacName) {
                lastResolvedIupac = data.iupacName;
                if (!iupacManualEdited && iupacInput) {
                    iupacInput.value = data.iupacName;
                }
                if (iupacStatus) {
                    iupacStatus.textContent = data.commonName && data.commonName.toLowerCase() !== data.iupacName.toLowerCase()
                        ? `${data.commonName} · ${data.source || 'PubChem'}`
                        : (data.source || 'PubChem');
                }
            } else {
                lastResolvedIupac = '';
                if (!iupacManualEdited && iupacInput) {
                    iupacInput.value = '';
                }
                if (iupacStatus) iupacStatus.textContent = t('drawNovelMolecule');
            }
        } catch (err) {
            if (err?.name === 'AbortError') return;
            if (iupacStatus) iupacStatus.textContent = t('drawNovelMolecule');
        }
    }, 420);
}

async function saveCurrentMoleculeToLibrary() {
    if (!currentSmiles) return;

    const customName = (iupacInput?.value || '').trim();
    const finalIupac = customName || lastResolvedIupac || currentSmiles;

    let formula = null;
    let molecularWeight = null;
    try {
        const parsed = parseSMILES(currentSmiles);
        const info = computeMoleculeInfo(parsed);
        formula = info.formulaPretty;
        molecularWeight = Number(info.molecularWeight.toFixed(2));
    } catch {
        // Non-fatal if SMILES has unusual valence
    }

    saveLibraryBtn.disabled = true;
    saveLibraryBtn.textContent = t('librarySavingBtn');

    try {
        const res = await fetch('/api/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                smiles: currentSmiles,
                iupacName: finalIupac,
                name: customName || lastResolvedIupac || 'Drawn Molecule',
                formula,
                molecularWeight,
            }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
        }
        setSaveNotice(t('drawSavedSuccess', { name: finalIupac }), 'success');
    } catch (err) {
        setSaveNotice(err.message || t('drawSaveError'), 'error');
    } finally {
        saveLibraryBtn.disabled = !currentSmiles;
        saveLibraryBtn.textContent = t('drawSaveLibraryBtn');
    }
}

function openCurrentIn3DStudio() {
    if (!currentSmiles) return;
    const customName = (iupacInput?.value || '').trim() || lastResolvedIupac;
    const params = new URLSearchParams();
    params.set('smiles', currentSmiles);
    if (customName && customName !== currentSmiles) {
        params.set('name', customName);
    }
    window.location.href = `/?${params.toString()}`;
}

// --- Canvas Rendering ---

function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
}

function getElementColorCss(el) {
    if (isLightTheme()) {
        if (el === 'C') return '#0f172a';
        if (el === 'N') return '#2563eb';
        if (el === 'O') return '#dc2626';
        if (el === 'S') return '#a16207';
        if (el === 'P') return '#ea580c';
        if (el === 'F' || el === 'Cl') return '#16a34a';
        if (el === 'Br') return '#a21caf';
        if (el === 'I') return '#7e22ce';
        return '#0f172a';
    }
    if (el === 'C') return '#e2e8f0';
    if (el === 'N') return '#60a5fa';
    if (el === 'O') return '#f87171';
    if (el === 'S') return '#facc15';
    if (el === 'P') return '#fb923c';
    if (el === 'F' || el === 'Cl') return '#4ade80';
    if (el === 'Br') return '#e879f9';
    if (el === 'I') return '#c084fc';
    return hexToCss(getElementData(el).color);
}

/**
 * Finds the centroid { x, y } of the smallest ring (3..8 atoms) containing `bond`,
 * so ring double bonds are rendered in classic ACS / ChemDraw style:
 * full outer edge + inward-offset inset inner double line.
 */
function findSmallestRingCentroid(bond) {
    const start = bond.from;
    const target = bond.to;
    const prev = new Map([[start, null]]);
    const depth = new Map([[start, 0]]);
    const queue = [start];

    while (queue.length > 0) {
        const cur = queue.shift();
        const d = depth.get(cur);
        if (d >= 7) continue;

        for (const b of bonds) {
            if (b === bond) continue;
            let next = null;
            if (b.from === cur) next = b.to;
            else if (b.to === cur) next = b.from;
            else continue;

            if (next === target && d >= 1) {
                // Reconstruct ring vertex coordinates
                const ringIds = [target, cur];
                let p = prev.get(cur);
                while (p !== null && p !== undefined) {
                    ringIds.push(p);
                    p = prev.get(p);
                }
                let sx = 0, sy = 0, cnt = 0;
                for (const id of ringIds) {
                    const a = getAtomById(id);
                    if (a) { sx += a.x; sy += a.y; cnt++; }
                }
                return cnt >= 3 ? { x: sx / cnt, y: sy / cnt } : null;
            }

            if (!prev.has(next)) {
                prev.set(next, cur);
                depth.set(next, d + 1);
                queue.push(next);
            }
        }
    }
    return null;
}

function drawBondLine(a1, a2, order, { color = '#cbd5e1', alpha = 1, dashed = false, ringCentroid = null } = {}) {
    const dx = a2.x - a1.x;
    const dy = a2.y - a1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const ux = dx / len;
    const uy = dy / len;
    let nx = -uy;
    let ny = ux;

    // Shorten endpoints slightly if atom has a visible text label
    const trim1 = shouldDrawAtomLabel(a1) ? 12 : 0;
    const trim2 = shouldDrawAtomLabel(a2) ? 12 : 0;
    const x1 = a1.x + ux * trim1;
    const y1 = a1.y + uy * trim1;
    const x2 = a2.x - ux * trim2;
    const y2 = a2.y - uy * trim2;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dashed) ctx.setLineDash([5, 4]);

    if (order === 2 && ringCentroid) {
        // Classic ACS / ChemDraw ring double bond: full outer bond + inset inner parallel bond toward ring center
        const midX = (a1.x + a2.x) / 2;
        const midY = (a1.y + a2.y) / 2;
        if ((ringCentroid.x - midX) * nx + (ringCentroid.y - midY) * ny < 0) {
            nx = -nx;
            ny = -ny;
        }
        const inwardOff = 6.4;
        const inset1 = trim1 > 0 ? trim1 + 2.5 : Math.min(len * 0.2, 9.5);
        const inset2 = trim2 > 0 ? trim2 + 2.5 : Math.min(len * 0.2, 9.5);
        const ix1 = a1.x + ux * inset1 + nx * inwardOff;
        const iy1 = a1.y + uy * inset1 + ny * inwardOff;
        const ix2 = a2.x - ux * inset2 + nx * inwardOff;
        const iy2 = a2.y - uy * inset2 + ny * inwardOff;

        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(ix1, iy1);
        ctx.lineTo(ix2, iy2);
        ctx.stroke();
    } else if (order === 2) {
        ctx.lineWidth = 2.2;
        const off = 3.5;
        ctx.beginPath();
        ctx.moveTo(x1 + nx * off, y1 + ny * off);
        ctx.lineTo(x2 + nx * off, y2 + ny * off);
        ctx.moveTo(x1 - nx * off, y1 - ny * off);
        ctx.lineTo(x2 - nx * off, y2 - ny * off);
        ctx.stroke();
    } else if (order === 3) {
        ctx.lineWidth = 1.9;
        const off = 5.2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.moveTo(x1 + nx * off, y1 + ny * off);
        ctx.lineTo(x2 + nx * off, y2 + ny * off);
        ctx.moveTo(x1 - nx * off, y1 - ny * off);
        ctx.lineTo(x2 - nx * off, y2 - ny * off);
        ctx.stroke();
    } else {
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
    }
    ctx.restore();
}

function shouldDrawAtomLabel(atom) {
    if (!atom || atom.id === undefined) return false;
    if (atom.element !== 'C') return true;
    if ((atom.charge || 0) !== 0) return true;
    // Show isolated C as CH4 so it's visible
    return getIncidentBonds(atom.id).length === 0;
}

function draw() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const light = isLightTheme();
    const defaultBondColor = light ? '#0f172a' : '#cbd5e1';
    const accentColor = light ? '#0284c7' : '#38bdf8';
    const snapColor = light ? '#059669' : '#34d399';
    const dangerColor = light ? '#dc2626' : '#f87171';
    const labelHaloColor = light ? '#ffffff' : '#0b1222';

    ctx.clearRect(0, 0, w, h);

    // Subtle dot grid synced to canvas zoom & pan
    const gridStep = 28 * viewZoom;
    if (gridStep >= 10) {
        ctx.fillStyle = light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.14)';
        const offX = ((viewPanX % gridStep) + gridStep) % gridStep;
        const offY = ((viewPanY % gridStep) + gridStep) % gridStep;
        for (let gx = offX; gx < w; gx += gridStep) {
            for (let gy = offY; gy < h; gy += gridStep) {
                ctx.fillRect(gx, gy, 1.3, 1.3);
            }
        }
    }

    // Empty-canvas helper watermark (always screen-centered)
    if (atoms.length === 0 && !dragState) {
        ctx.save();
        ctx.fillStyle = light ? 'rgba(71, 85, 105, 0.6)' : 'rgba(148, 163, 184, 0.45)';
        ctx.font = '500 14px Inter, "IBM Plex Sans Thai", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('drawCanvasHint'), w / 2, h / 2);
        ctx.restore();
    }

    ctx.save();
    ctx.translate(viewPanX, viewPanY);
    ctx.scale(viewZoom, viewZoom);

    // 1. Draw Ring Template live ghost preview
    if (pointerInside && !dragState && RING_SPECS[activeTool]) {
        const preview = computeRingPreview(activeTool, pointerPos.x, pointerPos.y);
        if (preview) {
            const pCentroid = preview.pts.reduce(
                (acc, p) => ({ x: acc.x + p.x / preview.pts.length, y: acc.y + p.y / preview.pts.length }),
                { x: 0, y: 0 }
            );
            for (const e of preview.edges) {
                const p1 = preview.pts[e.fromIdx];
                const p2 = preview.pts[e.toIdx];
                drawBondLine(p1, p2, e.order, {
                    color: accentColor,
                    alpha: 0.72,
                    dashed: true,
                    ringCentroid: e.order === 2 ? pCentroid : null,
                });
            }
            for (const p of preview.pts) {
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.existingAtom ? 7 : 3.5, 0, Math.PI * 2);
                ctx.fillStyle = p.existingAtom ? 'rgba(16, 185, 129, 0.45)' : 'rgba(2, 132, 199, 0.5)';
                ctx.fill();
            }
        }
    }

    // 2. Draw existing bonds
    for (const b of bonds) {
        const a1 = getAtomById(b.from);
        const a2 = getAtomById(b.to);
        if (!a1 || !a2) continue;
        const isHovered = hoverBond === b;
        const color = isHovered
            ? (activeTool === 'erase' ? dangerColor : accentColor)
            : defaultBondColor;
        const ringCentroid = b.order === 2 ? findSmallestRingCentroid(b) : null;
        drawBondLine(a1, a2, b.order, { color, ringCentroid });
    }

    // 3. Draw live bond-drag ghost preview
    if (dragState && dragState.mode === 'bond' && dragState.snapped) {
        const { startAtom, snapped, bondOrder, targetElement } = dragState;
        drawBondLine(
            startAtom,
            { x: snapped.x, y: snapped.y, element: targetElement, charge: 0 },
            bondOrder,
            { color: snapped.targetAtom ? snapColor : accentColor, alpha: 0.9, dashed: !snapped.targetAtom }
        );
        ctx.beginPath();
        ctx.arc(snapped.x, snapped.y, snapped.targetAtom ? 11 : 5, 0, Math.PI * 2);
        ctx.strokeStyle = snapped.targetAtom ? snapColor : accentColor;
        ctx.lineWidth = 2;
        ctx.stroke();

        if (!snapped.targetAtom && targetElement !== 'C') {
            ctx.fillStyle = getElementColorCss(targetElement);
            ctx.font = '700 13px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(targetElement, snapped.x, snapped.y - 14);
        }
    }

    // 4. Draw atoms, vertex hover handles, implicit H labels, charges & valence warnings
    for (const a of atoms) {
        const orderSum = getBondOrderSum(a.id);
        const valInfo = getAtomValenceInfo(a, orderSum);
        const isHovered = hoverAtom === a;

        // Subtle vertex highlight ring on hover so every ring corner is obviously draggable!
        if (isHovered) {
            ctx.beginPath();
            ctx.arc(a.x, a.y, 12, 0, Math.PI * 2);
            ctx.fillStyle = activeTool === 'erase'
                ? 'rgba(239, 68, 68, 0.22)'
                : 'rgba(14, 165, 233, 0.2)';
            ctx.fill();
            ctx.strokeStyle = activeTool === 'erase' ? dangerColor : accentColor;
            ctx.lineWidth = 1.6;
            ctx.stroke();
        }

        // Valence overflow warning ring
        if (valInfo.exceeded) {
            ctx.beginPath();
            ctx.arc(a.x, a.y, 14, 0, Math.PI * 2);
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2;
            ctx.stroke();
        }

        if (shouldDrawAtomLabel(a)) {
            let label = a.element;
            if (valInfo.implicitH === 1) label += 'H';
            else if (valInfo.implicitH > 1) label += `H${valInfo.implicitH}`;
            if (a.charge === 1) label += '+';
            else if (a.charge === -1) label += '−';
            else if (a.charge > 1) label += `+${a.charge}`;
            else if (a.charge < -1) label += `${a.charge}`;

            // Halo behind label so bond lines don't clutter text
            ctx.beginPath();
            ctx.arc(a.x, a.y, 11, 0, Math.PI * 2);
            ctx.fillStyle = labelHaloColor;
            ctx.fill();

            ctx.fillStyle = getElementColorCss(a.element);
            ctx.font = '700 13.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, a.x, a.y + 0.5);
        } else if (isHovered) {
            // Crisp hover indicator on carbon corners (keep corners clean when idle!)
            ctx.beginPath();
            ctx.arc(a.x, a.y, 3.5, 0, Math.PI * 2);
            ctx.fillStyle = accentColor;
            ctx.fill();
        }
    }
    ctx.restore();
}

// --- Pointer Event Handling ---

function getScreenCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function getCanvasCoords(e) {
    const s = getScreenCoords(e);
    return screenToWorld(s.x, s.y);
}

function getActiveBondOrder() {
    if (activeTool === 'bond-2') return 2;
    if (activeTool === 'bond-3') return 3;
    return 1;
}

function getTargetElementForBond() {
    return activeTool === 'element' ? activeElement : 'C';
}

canvas.addEventListener('pointerdown', (e) => {
    const screenPos = getScreenCoords(e);
    const pos = screenToWorld(screenPos.x, screenPos.y);
    pointerPos = pos;

    // Middle-click or Right-click -> Pan entire canvas
    if (e.button === 1 || e.button === 2) {
        dragState = { mode: 'pan', lastX: screenPos.x, lastY: screenPos.y };
        canvas.setPointerCapture(e.pointerId);
        return;
    }

    const hitAtom = findAtomNear(pos.x, pos.y);
    const hitBond = hitAtom ? null : findBondNear(pos.x, pos.y);

    // 1. Ring Templates
    if (RING_SPECS[activeTool]) {
        const preview = computeRingPreview(activeTool, pos.x, pos.y);
        commitRingPreview(preview);
        return;
    }

    // 2. Eraser
    if (activeTool === 'erase') {
        if (hitAtom) {
            pushUndo();
            deleteAtom(hitAtom.id);
            onGraphChanged();
        } else if (hitBond) {
            pushUndo();
            deleteBond(hitBond);
            onGraphChanged();
        }
        return;
    }

    // 3. Formal Charge +/-
    if (activeTool === 'charge-plus' || activeTool === 'charge-minus') {
        if (hitAtom) {
            pushUndo();
            const delta = activeTool === 'charge-plus' ? 1 : -1;
            hitAtom.charge = Math.max(-3, Math.min(3, (hitAtom.charge || 0) + delta));
            onGraphChanged();
        }
        return;
    }

    // 4. Select / Move
    if (activeTool === 'select') {
        if (hitAtom) {
            pushUndo();
            dragState = { mode: 'move', atom: hitAtom };
            canvas.setPointerCapture(e.pointerId);
        } else {
            dragState = { mode: 'pan', lastX: screenPos.x, lastY: screenPos.y };
            canvas.setPointerCapture(e.pointerId);
        }
        return;
    }

    // 5. Bond Tools (`bond-1`, `bond-2`, `bond-3`) OR Element Tool (`element`)
    if (activeTool.startsWith('bond-') || activeTool === 'element') {
        if (hitAtom) {
            // Prepare for either click-to-sprout/change-element OR drag-to-sprout at any 30° angle!
            dragState = {
                mode: 'bond',
                startAtom: hitAtom,
                createdStartAtom: false,
                startX: pos.x,
                startY: pos.y,
                moved: false,
                bondOrder: getActiveBondOrder(),
                targetElement: getTargetElementForBond(),
                snapped: null,
            };
            canvas.setPointerCapture(e.pointerId);
            return;
        }

        if (hitBond && activeTool.startsWith('bond-')) {
            pushUndo();
            const desired = getActiveBondOrder();
            if (activeTool === 'bond-1') {
                // Single-bond tool cycles 1 -> 2 -> 3 -> 1 on existing bond
                hitBond.order = (hitBond.order % 3) + 1;
            } else {
                hitBond.order = hitBond.order === desired ? 1 : desired;
            }
            onGraphChanged();
            return;
        }

        // Empty space click/drag -> create a starting atom (or sprout bond on drag)
        pushUndo();
        const startEl = activeTool === 'element' ? activeElement : 'C';
        const newAtom = addAtom(pos.x, pos.y, startEl);
        dragState = {
            mode: 'bond',
            startAtom: newAtom,
            createdStartAtom: true,
            startX: pos.x,
            startY: pos.y,
            moved: false,
            bondOrder: getActiveBondOrder(),
            targetElement: getTargetElementForBond(),
            snapped: null,
        };
        canvas.setPointerCapture(e.pointerId);
        onGraphChanged();
    }
});

canvas.addEventListener('pointermove', (e) => {
    const screenPos = getScreenCoords(e);
    const pos = screenToWorld(screenPos.x, screenPos.y);
    pointerPos = pos;
    pointerInside = true;

    if (dragState) {
        if (dragState.mode === 'pan') {
            const dx = screenPos.x - dragState.lastX;
            const dy = screenPos.y - dragState.lastY;
            dragState.lastX = screenPos.x;
            dragState.lastY = screenPos.y;
            viewPanX += dx;
            viewPanY += dy;
            draw();
            return;
        }

        if (dragState.mode === 'move') {
            dragState.atom.x = pos.x;
            dragState.atom.y = pos.y;
            draw();
            return;
        }

        if (dragState.mode === 'bond') {
            const dist = Math.hypot(pos.x - dragState.startX, pos.y - dragState.startY);
            if (dist >= 10) {
                dragState.moved = true;
                dragState.snapped = computeSnappedEndpoint(dragState.startAtom, pos.x, pos.y);
                if (angleBadge) {
                    const deg = Math.round(((-dragState.snapped.angle * 180) / Math.PI + 360) % 360);
                    angleBadge.textContent = dragState.snapped.targetAtom
                        ? `SNAP (${deg}°)`
                        : `${deg}°`;
                    angleBadge.style.display = 'inline-flex';
                }
            } else {
                dragState.snapped = null;
                if (angleBadge) angleBadge.style.display = 'none';
            }
            draw();
            return;
        }
    }

    hoverAtom = findAtomNear(pos.x, pos.y);
    hoverBond = hoverAtom ? null : findBondNear(pos.x, pos.y);
    draw();
});

canvas.addEventListener('pointerup', (e) => {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    if (angleBadge) angleBadge.style.display = 'none';
    try { canvas.releasePointerCapture(e.pointerId); } catch {}

    if (state.mode === 'bond') {
        if (state.moved && state.snapped) {
            if (!state.createdStartAtom) pushUndo();
            const target = state.snapped.targetAtom || addAtom(state.snapped.x, state.snapped.y, state.targetElement);
            addOrUpdateBond(state.startAtom.id, target.id, state.bondOrder);
            onGraphChanged();
        } else if (!state.createdStartAtom) {
            // Single click on an existing atom/vertex without dragging!
            if (activeTool === 'element') {
                // Change element on the clicked vertex (e.g. C -> N turns Benzene into Pyridine)
                if (state.startAtom.element !== activeElement) {
                    pushUndo();
                    state.startAtom.element = activeElement;
                    onGraphChanged();
                }
            } else if (activeTool.startsWith('bond-')) {
                // Auto-sprout an alkyl group (C) outward at the smartest chemical angle!
                pushUndo();
                const angle = computeSmartSproutAngle(state.startAtom);
                const ex = state.startAtom.x + Math.cos(angle) * BOND_LEN;
                const ey = state.startAtom.y + Math.sin(angle) * BOND_LEN;
                const snapTarget = findAtomNear(ex, ey, SNAP_RADIUS, state.startAtom.id);
                const target = snapTarget || addAtom(ex, ey, 'C');
                addOrUpdateBond(state.startAtom.id, target.id, state.bondOrder);
                onGraphChanged();
            }
        }
    } else if (state.mode === 'move') {
        onGraphChanged();
    }
});

canvas.addEventListener('pointerleave', () => {
    pointerInside = false;
    hoverAtom = null;
    hoverBond = null;
    draw();
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Ctrl (or Cmd / trackpad pinch) + Mouse Wheel zooms ONLY the drawing canvas around cursor
canvas.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const s = getScreenCoords(e);
        const factor = Math.exp(-e.deltaY * 0.0025);
        zoomByFactor(factor, s.x, s.y);
    }
}, { passive: false });

zoomInBtn?.addEventListener('click', () => zoomByFactor(1.18));
zoomOutBtn?.addEventListener('click', () => zoomByFactor(1 / 1.18));
zoomResetBtn?.addEventListener('click', resetCanvasZoom);

// --- Toolbar & UI Wiring ---

function selectTool(tool) {
    activeTool = tool;
    toolButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    elementButtons.forEach((btn) => {
        btn.classList.toggle('active', tool === 'element' && btn.dataset.element === activeElement);
    });
    canvas.style.cursor = tool === 'erase' ? 'not-allowed' : (tool === 'select' ? 'move' : 'crosshair');
    draw();
}

function selectElement(el) {
    activeElement = el;
    selectTool('element');
}

toolButtons.forEach((btn) => {
    btn.addEventListener('click', () => selectTool(btn.dataset.tool));
});

elementButtons.forEach((btn) => {
    btn.addEventListener('click', () => selectElement(btn.dataset.element));
});

undoBtn?.addEventListener('click', doUndo);
redoBtn?.addEventListener('click', doRedo);
centerBtn?.addEventListener('click', centerGraphOnCanvas);
clearBtn?.addEventListener('click', () => {
    if (atoms.length === 0) return;
    pushUndo();
    atoms = [];
    bonds = [];
    iupacManualEdited = false;
    lastResolvedIupac = '';
    onGraphChanged();
});

iupacInput?.addEventListener('input', () => {
    iupacManualEdited = iupacInput.value.trim().length > 0;
});

copySmilesBtn?.addEventListener('click', async () => {
    if (!currentSmiles) return;
    try {
        await navigator.clipboard.writeText(currentSmiles);
        setSaveNotice(t('drawCopiedSmiles'), 'success');
    } catch {
        setSaveNotice(currentSmiles, 'info');
    }
});

saveLibraryBtn?.addEventListener('click', saveCurrentMoleculeToLibrary);
open3dBtn?.addEventListener('click', openCurrentIn3DStudio);

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    // Ctrl/Cmd + (+ / = / - / 0) zooms ONLY the drawing canvas (overrides browser page zoom)
    if (mod && (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        zoomByFactor(1.18);
        return;
    }
    if (mod && (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        zoomByFactor(1 / 1.18);
        return;
    }
    if (mod && (e.key === '0' || e.code === 'Numpad0')) {
        e.preventDefault();
        resetCanvasZoom();
        return;
    }

    if (document.activeElement === iupacInput) return;
    if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
        return;
    }
    const k = e.key.toLowerCase();
    if (k === '1') selectTool('bond-1');
    else if (k === '2') selectTool('bond-2');
    else if (k === '3') selectTool('bond-3');
    else if (k === 'b') selectTool('benzene');
    else if (k === 'v') selectTool('select');
    else if (k === 'e' || k === 'backspace' || k === 'delete') selectTool('erase');
    else if (k === 'c') selectElement('C');
    else if (k === 'n') selectElement('N');
    else if (k === 'o') selectElement('O');
    else if (k === 's') selectElement('S');
    else if (k === 'f') selectElement('F');
});

// Bilingual i18n
function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (key) el.textContent = t(key);
    });
    if (iupacInput) iupacInput.placeholder = t('drawIupacPlaceholder');
    langButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.lang === getLanguage());
    });
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    if (!currentSmiles && iupacStatus) {
        iupacStatus.textContent = t('drawEmptyHint');
    }
    draw();
}

langButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        const nextLang = btn.dataset.lang;
        if (nextLang === getLanguage()) return;
        setLanguage(nextLang);
        applyTranslations();
    });
});

themeToggleBtn?.addEventListener('click', () => {
    toggleTheme();
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    draw();
});

watchSystemTheme(() => {
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    draw();
});

// Boot
function boot() {
    initTheme();
    initLanguage();
    applyTranslations();
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // Optional: load molecule from ?smiles=... if user clicked "Draw" while viewing a molecule
    const params = new URLSearchParams(window.location.search);
    const initSmiles = (params.get('smiles') || '').trim();
    const initName = (params.get('name') || '').trim();
    if (initSmiles) {
        try {
            const loaded = smilesTo2DGraph(initSmiles, {
                cx: (canvas.clientWidth || 800) / 2,
                cy: (canvas.clientHeight || 600) / 2,
                bondLength: BOND_LEN,
            });
            if (loaded.atoms.length > 0) {
                atoms = loaded.atoms;
                bonds = loaded.bonds;
                nextAtomId = atoms.length + 1;
                if (initName && iupacInput) {
                    iupacInput.value = initName;
                    lastResolvedIupac = initName;
                }
                onGraphChanged();
                return;
            }
        } catch (err) {
            console.warn('Unable to pre-load SMILES into Draw:', err);
        }
    }

    // Start with a clean centered Benzene ring ready to drag/modify right away? Or empty canvas?
    // Starting empty with crisp hint (1 click on Benzene tool or drag anywhere to start!)
    updateHistoryButtons();
    draw();
}

boot();
