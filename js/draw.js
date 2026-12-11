/**
 * draw.js
 * Interactive 2D Chemical Structure Sketcher (/draw) for Pentamine.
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
import { decodeBacktoParam, serializeStateToSmartSearch } from './urlState.js';
import {
    initWorkspaceController,
    isGuestMode,
    openWorkspaceModal,
    updateWorkspaceUI,
} from './workspace.js';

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

const STRAIGHT_ARROW_TOOLS = new Set([
    'arrow-right',
    'arrow-left',
    'arrow-eq',
    'arrow-res',
    'arrow-retro',
    'arrow-no',
]);

const SYMBOL_TOOLS = new Set(['sym-plus', 'sym-heat', 'sym-hv']);

const SCHEME_ONLY_TOOLS = new Set([
    ...STRAIGHT_ARROW_TOOLS,
    ...SYMBOL_TOOLS,
    'arrow-curved',
    'text',
    'bracket',
]);

const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

// DOM Elements
const canvas = document.getElementById('drawCanvas');
const ctx = canvas.getContext('2d');
const drawWorkspace = document.getElementById('drawWorkspace');
const drawBackBtn = document.querySelector('.draw-back-btn');
const brandSubtitleEl = document.querySelector('.brand-text span');
const schemeModeBtn = document.getElementById('schemeModeBtn');
const smilesQuickForm = document.getElementById('smilesQuickForm');
const drawSmilesInput = document.getElementById('drawSmilesInput');
const schemeToolsSection = document.getElementById('schemeToolsSection');
const schemeTipBar = document.getElementById('schemeTipBar');
const exportPngBtn = document.getElementById('exportPngBtn');

const schemeTextEditor = document.getElementById('schemeTextEditor');
const schemeTextInput = document.getElementById('schemeTextInput');
const schemeTextCancelBtn = document.getElementById('schemeTextCancelBtn');
const schemeTextApplyBtn = document.getElementById('schemeTextApplyBtn');
const schemeArrowEditor = document.getElementById('schemeArrowEditor');
const schemeArrowAboveInput = document.getElementById('schemeArrowAbove');
const schemeArrowBelowInput = document.getElementById('schemeArrowBelow');
const schemeArrowCancelBtn = document.getElementById('schemeArrowCancelBtn');
const schemeArrowApplyBtn = document.getElementById('schemeArrowApplyBtn');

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
const drawGuestNotice = document.getElementById('drawGuestNotice');
const drawGuestUnlockBtn = document.getElementById('drawGuestUnlockBtn');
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

// Graph & Synthetic Scheme State
let isSchemeMode = false;
let atoms = []; // [{ id, x, y, element, charge }]
let bonds = []; // [{ from, to, order }]
let nextAtomId = 1;
let schemeItems = []; // [{ id, kind, ... }]
let nextSchemeId = 1;
let undoStack = [];
let redoStack = [];

// Active Tool State
let activeTool = 'bond-1';
let activeElement = 'C';

// Pointer & Interaction State
let hoverAtom = null;
let hoverBond = null;
let hoverSchemeItem = null;
let hoverSchemeHandle = null; // { item, handle: 'start'|'end'|'tl'|'br' }
let pointerPos = { x: 0, y: 0 };
let pointerInside = false;
let dragState = null; // { mode: 'bond'|'move'|'move-component'|'move-scheme'|'resize-scheme'|'draw-arrow'|'draw-curved'|'draw-bracket'|'pan', ... }
let activeEditorContext = null; // { kind: 'text'|'bracket-label'|'arrow', item, x, y, isNew }
let lastArrowEditorField = null;
let currentSmiles = '';
let iupacManualEdited = false;
let lastResolvedIupac = '';
let iupacDebounceTimer = null;
let iupacAbortController = null;
let smilesQuickDebounceTimer = null;
let smilesSessionPushedUndo = false;
let backtoState = null;
let originalEditSmiles = '';
let originalEditName = '';

// --- Undo / Redo Snapshot Helpers ---

function snapshotGraph() {
    return {
        atoms: atoms.map((a) => ({ ...a })),
        bonds: bonds.map((b) => ({ ...b })),
        nextAtomId,
        schemeItems: schemeItems.map((s) => ({ ...s })),
        nextSchemeId,
    };
}

function pushUndo() {
    undoStack.push(snapshotGraph());
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
}

function restoreSnapshot(snap) {
    closeInlineEditors();
    atoms = snap.atoms.map((a) => ({ ...a }));
    bonds = snap.bonds.map((b) => ({ ...b }));
    nextAtomId = snap.nextAtomId;
    schemeItems = (snap.schemeItems || []).map((s) => ({ ...s }));
    nextSchemeId = snap.nextSchemeId || 1;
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

function worldToScreen(wx, wy) {
    return {
        x: wx * viewZoom + viewPanX,
        y: wy * viewZoom + viewPanY,
    };
}

function formatChemText(raw) {
    if (!raw) return '';
    return String(raw).replace(/([A-Za-z\)])(\d+)/g, (_, prefix, digits) => {
        const sub = digits.replace(/\d/g, (d) => SUBSCRIPT_DIGITS[Number(d)] || d);
        return prefix + sub;
    });
}

function getConnectedComponentAtoms(startAtomId) {
    const visited = new Set([startAtomId]);
    const queue = [startAtomId];
    while (queue.length > 0) {
        const cur = queue.shift();
        for (const b of bonds) {
            let nb = null;
            if (b.from === cur) nb = b.to;
            else if (b.to === cur) nb = b.from;
            if (nb !== null && !visited.has(nb)) {
                visited.add(nb);
                queue.push(nb);
            }
        }
    }
    return atoms.filter((a) => visited.has(a.id));
}

function getCurvedArrowControlPoint(item) {
    const mx = (item.x1 + item.x2) / 2;
    const my = (item.y1 + item.y2) / 2;
    const dx = item.x2 - item.x1;
    const dy = item.y2 - item.y1;
    const len = Math.hypot(dx, dy) || 1;
    const bend = (item.bend ?? 0.36) * len;
    return {
        cx: mx - (dy / len) * bend,
        cy: my + (dx / len) * bend,
    };
}

function getSchemeTextMetrics(item, targetCtx = ctx) {
    const lines = String(item.text || '').split('\n');
    targetCtx.save();
    targetCtx.font = '600 14.5px Inter, "IBM Plex Sans Thai", sans-serif';
    let maxW = 24;
    for (const ln of lines) {
        const w = targetCtx.measureText(formatChemText(ln)).width;
        if (w > maxW) maxW = w;
    }
    targetCtx.restore();
    const lineH = 19;
    return {
        width: maxW + 14,
        height: Math.max(24, lines.length * lineH + 8),
        lineH,
        lines,
    };
}

function findSchemeHandleNear(x, y, maxDist = 11 / viewZoom) {
    for (let i = schemeItems.length - 1; i >= 0; i--) {
        const item = schemeItems[i];
        if (STRAIGHT_ARROW_TOOLS.has(item.kind) || item.kind === 'arrow-curved') {
            if (Math.hypot(x - item.x1, y - item.y1) <= maxDist) return { item, handle: 'start' };
            if (Math.hypot(x - item.x2, y - item.y2) <= maxDist) return { item, handle: 'end' };
        } else if (item.kind === 'bracket') {
            if (Math.hypot(x - item.x1, y - item.y1) <= maxDist) return { item, handle: 'start' };
            if (Math.hypot(x - item.x2, y - item.y2) <= maxDist) return { item, handle: 'end' };
        }
    }
    return null;
}

function findSchemeItemNear(x, y, pad = 12 / viewZoom) {
    for (let i = schemeItems.length - 1; i >= 0; i--) {
        const item = schemeItems[i];
        if (SYMBOL_TOOLS.has(item.kind)) {
            if (Math.hypot(x - item.x, y - item.y) <= Math.max(16, pad)) return item;
        } else if (item.kind === 'text') {
            const m = getSchemeTextMetrics(item);
            if (
                x >= item.x - m.width / 2 - 4 &&
                x <= item.x + m.width / 2 + 4 &&
                y >= item.y - m.height / 2 - 4 &&
                y <= item.y + m.height / 2 + 4
            ) {
                return item;
            }
        } else if (STRAIGHT_ARROW_TOOLS.has(item.kind)) {
            const d = pointToSegmentDist(x, y, item.x1, item.y1, item.x2, item.y2);
            if (d <= Math.max(11, pad)) return item;
            // Also allow hitting attached above/below text region near midpoint
            if (item.above || item.below) {
                const mx = (item.x1 + item.x2) / 2;
                const my = (item.y1 + item.y2) / 2;
                if (Math.hypot(x - mx, y - my) <= 30) return item;
            }
        } else if (item.kind === 'arrow-curved') {
            const { cx, cy } = getCurvedArrowControlPoint(item);
            let minD = Infinity;
            let px = item.x1;
            let py = item.y1;
            for (let s = 1; s <= 12; s++) {
                const t = s / 12;
                const mt = 1 - t;
                const nx = mt * mt * item.x1 + 2 * mt * t * cx + t * t * item.x2;
                const ny = mt * mt * item.y1 + 2 * mt * t * cy + t * t * item.y2;
                const d = pointToSegmentDist(x, y, px, py, nx, ny);
                if (d < minD) minD = d;
                px = nx;
                py = ny;
            }
            if (minD <= Math.max(11, pad)) return item;
        } else if (item.kind === 'bracket') {
            const lx = Math.min(item.x1, item.x2);
            const rx = Math.max(item.x1, item.x2);
            const ty = Math.min(item.y1, item.y2);
            const by = Math.max(item.y1, item.y2);
            const dLeft = pointToSegmentDist(x, y, lx, ty, lx, by);
            const dRight = pointToSegmentDist(x, y, rx, ty, rx, by);
            const dTopL = pointToSegmentDist(x, y, lx, ty, lx + 14, ty);
            const dBotL = pointToSegmentDist(x, y, lx, by, lx + 14, by);
            const dTopR = pointToSegmentDist(x, y, rx - 14, ty, rx, ty);
            const dBotR = pointToSegmentDist(x, y, rx - 14, by, rx, by);
            if (Math.min(dLeft, dRight, dTopL, dBotL, dTopR, dBotR) <= Math.max(11, pad)) {
                return item;
            }
        }
    }
    return null;
}

function getAllContentBounds() {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const expand = (x, y) => {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    };
    for (const a of atoms) {
        expand(a.x - 16, a.y - 16);
        expand(a.x + 16, a.y + 16);
    }
    for (const item of schemeItems) {
        if (SYMBOL_TOOLS.has(item.kind)) {
            expand(item.x - 18, item.y - 18);
            expand(item.x + 18, item.y + 18);
        } else if (item.kind === 'text') {
            const m = getSchemeTextMetrics(item);
            expand(item.x - m.width / 2, item.y - m.height / 2);
            expand(item.x + m.width / 2, item.y + m.height / 2);
        } else if (STRAIGHT_ARROW_TOOLS.has(item.kind) || item.kind === 'arrow-curved' || item.kind === 'bracket') {
            expand(item.x1 - 12, item.y1 - 12);
            expand(item.x2 + 12, item.y2 + 12);
            if (item.kind === 'arrow-curved') {
                const { cx, cy } = getCurvedArrowControlPoint(item);
                expand(cx, cy);
            }
            if (item.above || item.below) {
                const mx = (item.x1 + item.x2) / 2;
                const my = (item.y1 + item.y2) / 2;
                expand(mx - 60, my - 34);
                expand(mx + 60, my + 34);
            }
        }
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, maxX, minY, maxY };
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
    const bounds = getAllContentBounds();
    if (!bounds) {
        viewZoom = 1.0;
        viewPanX = 0;
        viewPanY = 0;
        updateZoomLabel();
        draw();
        return;
    }
    const { minX, maxX, minY, maxY } = bounds;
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
    if (isSchemeMode) {
        draw();
        return;
    }
    currentSmiles = graphToSMILES(atoms, bonds);
    if (smilesOutput) {
        smilesOutput.textContent = currentSmiles || '—';
    }

    const hasMol = Boolean(currentSmiles);
    if (copySmilesBtn) copySmilesBtn.disabled = !hasMol;
    if (open3dBtn) open3dBtn.disabled = !hasMol;
    syncDrawWorkspaceUI();

    setSaveNotice(null);
    scheduleIupacLookup(currentSmiles);
    draw();
}

function syncDrawWorkspaceUI() {
    const guest = isGuestMode();
    if (saveLibraryBtn) {
        saveLibraryBtn.disabled = guest || !currentSmiles;
        saveLibraryBtn.title = guest ? t('drawGuestSaveDisabled') : '';
    }
    if (drawGuestNotice) {
        drawGuestNotice.style.display = guest ? 'flex' : 'none';
    }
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
    if (isGuestMode()) {
        openWorkspaceModal({ forceRequired: false });
        return;
    }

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
        saveLibraryBtn.textContent = t('drawSaveLibraryBtn');
        syncDrawWorkspaceUI();
    }
}

function isReturningToProteinDock() {
    return Boolean(backtoState && backtoState.view === 'protein' && backtoState.protein);
}

function updateOpen3dButtonLabel() {
    if (!open3dBtn) return;
    open3dBtn.textContent = isReturningToProteinDock() ? t('drawRedock3dBtn') : t('drawOpen3dBtn');
}

async function openCurrentIn3DStudio() {
    if (!currentSmiles) return;
    const customName = (iupacInput?.value || '').trim() || lastResolvedIupac;

    if (backtoState) {
        if (backtoState.view === 'protein' && backtoState.protein) {
            // Preserve existing Screening Ranking + ensure BEFORE-edit SMILES & AFTER-edit SMILES are both included
            const seen = new Set();
            const mergedScreens = [];
            const pushScreenEntry = (smi, nm) => {
                const cleanSmi = String(smi || '').trim();
                if (!cleanSmi || seen.has(cleanSmi)) return;
                seen.add(cleanSmi);
                const cleanName = String(nm || '').trim();
                mergedScreens.push({
                    smiles: cleanSmi,
                    name: cleanName && cleanName !== cleanSmi ? cleanName : cleanSmi,
                });
            };

            for (const item of backtoState.screening || []) {
                pushScreenEntry(item.smiles, item.ligandName || item.name);
            }

            // Guarantee original pre-edit ligand stays in Screening Ranking for direct ΔG comparison
            const origDock = originalEditSmiles || backtoState.dock || '';
            if (origDock) {
                pushScreenEntry(origDock, originalEditName);
            }

            // Add the newly edited SMILES into Screening Ranking & set it as active `dock` so it docks immediately!
            pushScreenEntry(currentSmiles, customName);

            const nextState = {
                ...backtoState,
                view: 'protein',
                tab: 'docking',
                dock: currentSmiles,
                pose: 1,
                screening: mergedScreens.slice(0, 20),
            };
            const search = await serializeStateToSmartSearch(nextState);
            window.location.href = `/${search}`;
            return;
        }

        // Came from standalone Molecule view: preserve display flags (mode, labels, h) & load edited SMILES
        const nextState = {
            ...backtoState,
            view: 'molecule',
            protein: null,
            smiles: currentSmiles,
            name: customName && customName !== currentSmiles ? customName : null,
        };
        const search = await serializeStateToSmartSearch(nextState);
        window.location.href = `/${search}`;
        return;
    }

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

function drawBondLine(a1, a2, order, { color = '#cbd5e1', alpha = 1, dashed = false, ringCentroid = null, targetCtx = ctx } = {}) {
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

    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.strokeStyle = color;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    if (dashed) targetCtx.setLineDash([5, 4]);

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

        targetCtx.lineWidth = 2.4;
        targetCtx.beginPath();
        targetCtx.moveTo(x1, y1);
        targetCtx.lineTo(x2, y2);
        targetCtx.stroke();

        targetCtx.lineWidth = 2.2;
        targetCtx.beginPath();
        targetCtx.moveTo(ix1, iy1);
        targetCtx.lineTo(ix2, iy2);
        targetCtx.stroke();
    } else if (order === 2) {
        targetCtx.lineWidth = 2.2;
        const off = 3.5;
        targetCtx.beginPath();
        targetCtx.moveTo(x1 + nx * off, y1 + ny * off);
        targetCtx.lineTo(x2 + nx * off, y2 + ny * off);
        targetCtx.moveTo(x1 - nx * off, y1 - ny * off);
        targetCtx.lineTo(x2 - nx * off, y2 - ny * off);
        targetCtx.stroke();
    } else if (order === 3) {
        targetCtx.lineWidth = 1.9;
        const off = 5.2;
        targetCtx.beginPath();
        targetCtx.moveTo(x1, y1);
        targetCtx.lineTo(x2, y2);
        targetCtx.moveTo(x1 + nx * off, y1 + ny * off);
        targetCtx.lineTo(x2 + nx * off, y2 + ny * off);
        targetCtx.moveTo(x1 - nx * off, y1 - ny * off);
        targetCtx.lineTo(x2 - nx * off, y2 - ny * off);
        targetCtx.stroke();
    } else {
        targetCtx.lineWidth = 2.4;
        targetCtx.beginPath();
        targetCtx.moveTo(x1, y1);
        targetCtx.lineTo(x2, y2);
        targetCtx.stroke();
    }
    targetCtx.restore();
}

function drawFilledArrowHead(targetCtx, tipX, tipY, angle, size = 10, color = '#0f172a') {
    targetCtx.save();
    targetCtx.translate(tipX, tipY);
    targetCtx.rotate(angle);
    targetCtx.fillStyle = color;
    targetCtx.beginPath();
    targetCtx.moveTo(0, 0);
    targetCtx.lineTo(-size, -size * 0.42);
    targetCtx.lineTo(-size * 0.78, 0);
    targetCtx.lineTo(-size, size * 0.42);
    targetCtx.closePath();
    targetCtx.fill();
    targetCtx.restore();
}

function drawHalfHarpoonHead(targetCtx, tipX, tipY, angle, side = -1, size = 10, color = '#0f172a') {
    targetCtx.save();
    targetCtx.translate(tipX, tipY);
    targetCtx.rotate(angle);
    targetCtx.fillStyle = color;
    targetCtx.beginPath();
    targetCtx.moveTo(1, 0);
    targetCtx.lineTo(-size, side * size * 0.48);
    targetCtx.lineTo(-size * 0.74, 0);
    targetCtx.closePath();
    targetCtx.fill();
    targetCtx.restore();
}

function drawSchemeItem(item, { color, alpha = 1, isHovered = false, showHandles = false, targetCtx = ctx, accentColor = '#0284c7' } = {}) {
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.strokeStyle = color;
    targetCtx.fillStyle = color;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';

    if (STRAIGHT_ARROW_TOOLS.has(item.kind)) {
        const dx = item.x2 - item.x1;
        const dy = item.y2 - item.y1;
        const len = Math.hypot(dx, dy);
        if (len >= 4) {
            const angle = Math.atan2(dy, dx);
            const ux = dx / len;
            const uy = dy / len;
            const nx = -uy;
            const ny = ux;

            if (item.kind === 'arrow-right' || item.kind === 'arrow-left') {
                targetCtx.lineWidth = 2.2;
                targetCtx.beginPath();
                targetCtx.moveTo(item.x1, item.y1);
                targetCtx.lineTo(item.x2 - ux * 6, item.y2 - uy * 6);
                targetCtx.stroke();
                drawFilledArrowHead(targetCtx, item.x2, item.y2, angle, 11, color);
            } else if (item.kind === 'arrow-eq') {
                // Classic acid-base / reversible equilibrium double harpoons (⇌)
                const gap = 3.2;
                targetCtx.lineWidth = 1.9;
                // Top harpoon pointing from start -> end
                targetCtx.beginPath();
                targetCtx.moveTo(item.x1 - nx * gap, item.y1 - ny * gap);
                targetCtx.lineTo(item.x2 - ux * 3 - nx * gap, item.y2 - uy * 3 - ny * gap);
                targetCtx.stroke();
                drawHalfHarpoonHead(targetCtx, item.x2 - nx * gap, item.y2 - ny * gap, angle, -1, 10.5, color);

                // Bottom harpoon pointing from end -> start
                targetCtx.beginPath();
                targetCtx.moveTo(item.x2 + nx * gap, item.y2 + ny * gap);
                targetCtx.lineTo(item.x1 + ux * 3 + nx * gap, item.y1 + uy * 3 + ny * gap);
                targetCtx.stroke();
                drawHalfHarpoonHead(targetCtx, item.x1 + nx * gap, item.y1 + ny * gap, angle + Math.PI, -1, 10.5, color);
            } else if (item.kind === 'arrow-res') {
                // Double-headed resonance arrow (↔)
                targetCtx.lineWidth = 2.2;
                targetCtx.beginPath();
                targetCtx.moveTo(item.x1 + ux * 6, item.y1 + uy * 6);
                targetCtx.lineTo(item.x2 - ux * 6, item.y2 - uy * 6);
                targetCtx.stroke();
                drawFilledArrowHead(targetCtx, item.x2, item.y2, angle, 10.5, color);
                drawFilledArrowHead(targetCtx, item.x1, item.y1, angle + Math.PI, 10.5, color);
            } else if (item.kind === 'arrow-retro') {
                // Retrosynthesis open double-shaft arrow (⇒)
                const gap = 3.4;
                targetCtx.lineWidth = 2.0;
                const shaftEndX = item.x2 - ux * 6.5;
                const shaftEndY = item.y2 - uy * 6.5;
                targetCtx.beginPath();
                targetCtx.moveTo(item.x1 + nx * gap, item.y1 + ny * gap);
                targetCtx.lineTo(shaftEndX + nx * gap, shaftEndY + ny * gap);
                targetCtx.moveTo(item.x1 - nx * gap, item.y1 - ny * gap);
                targetCtx.lineTo(shaftEndX - nx * gap, shaftEndY - ny * gap);
                targetCtx.stroke();

                // Wide open chevron arrowhead
                targetCtx.save();
                targetCtx.translate(item.x2, item.y2);
                targetCtx.rotate(angle);
                targetCtx.lineWidth = 2.1;
                targetCtx.beginPath();
                targetCtx.moveTo(-11, -8.5);
                targetCtx.lineTo(0, 0);
                targetCtx.lineTo(-11, 8.5);
                targetCtx.stroke();
                targetCtx.restore();
            } else if (item.kind === 'arrow-no') {
                // No reaction arrow (↛)
                targetCtx.lineWidth = 2.2;
                targetCtx.beginPath();
                targetCtx.moveTo(item.x1, item.y1);
                targetCtx.lineTo(item.x2 - ux * 6, item.y2 - uy * 6);
                targetCtx.stroke();
                drawFilledArrowHead(targetCtx, item.x2, item.y2, angle, 11, color);

                const mx = (item.x1 + item.x2) / 2;
                const my = (item.y1 + item.y2) / 2;
                const cSize = 7;
                targetCtx.lineWidth = 2.1;
                targetCtx.beginPath();
                targetCtx.moveTo(mx - ux * cSize - nx * cSize, my - uy * cSize - ny * cSize);
                targetCtx.lineTo(mx + ux * cSize + nx * cSize, my + uy * cSize + ny * cSize);
                targetCtx.moveTo(mx + ux * cSize - nx * cSize, my + uy * cSize - ny * cSize);
                targetCtx.lineTo(mx - ux * cSize + nx * cSize, my - uy * cSize + ny * cSize);
                targetCtx.stroke();
            }

            // Attached Above / Below reagent & condition labels (always upright)
            if (item.above || item.below) {
                const mx = (item.x1 + item.x2) / 2;
                const my = (item.y1 + item.y2) / 2;
                let textAngle = angle;
                if (textAngle > Math.PI / 2 || textAngle < -Math.PI / 2) {
                    textAngle += Math.PI;
                }
                targetCtx.save();
                targetCtx.translate(mx, my);
                targetCtx.rotate(textAngle);
                targetCtx.fillStyle = color;
                targetCtx.font = '600 13px Inter, "IBM Plex Sans Thai", sans-serif';
                targetCtx.textAlign = 'center';
                if (item.above) {
                    targetCtx.textBaseline = 'bottom';
                    targetCtx.fillText(formatChemText(item.above), 0, -10);
                }
                if (item.below) {
                    targetCtx.textBaseline = 'top';
                    targetCtx.fillText(formatChemText(item.below), 0, 10);
                }
                targetCtx.restore();
            }
        }
    } else if (item.kind === 'arrow-curved') {
        const { cx, cy } = getCurvedArrowControlPoint(item);
        targetCtx.lineWidth = 2.0;
        targetCtx.beginPath();
        targetCtx.moveTo(item.x1, item.y1);
        targetCtx.quadraticCurveTo(cx, cy, item.x2, item.y2);
        targetCtx.stroke();

        const tipAngle = Math.atan2(item.y2 - cy, item.x2 - cx);
        drawFilledArrowHead(targetCtx, item.x2, item.y2, tipAngle, 9.5, color);
    } else if (item.kind === 'sym-plus') {
        const arm = 8.5;
        targetCtx.lineWidth = 2.4;
        targetCtx.beginPath();
        targetCtx.moveTo(item.x - arm, item.y);
        targetCtx.lineTo(item.x + arm, item.y);
        targetCtx.moveTo(item.x, item.y - arm);
        targetCtx.lineTo(item.x, item.y + arm);
        targetCtx.stroke();
    } else if (item.kind === 'sym-heat') {
        // Crisp equilateral triangle (Δ) for heat / reflux
        const r = 10.5;
        targetCtx.lineWidth = 2.2;
        targetCtx.beginPath();
        targetCtx.moveTo(item.x, item.y - r);
        targetCtx.lineTo(item.x + r * 0.92, item.y + r * 0.65);
        targetCtx.lineTo(item.x - r * 0.92, item.y + r * 0.65);
        targetCtx.closePath();
        targetCtx.stroke();
    } else if (item.kind === 'sym-hv') {
        // Classic photochemistry hν
        targetCtx.font = 'italic 700 18px Georgia, "Times New Roman", serif';
        targetCtx.textAlign = 'center';
        targetCtx.textBaseline = 'middle';
        targetCtx.fillText('hν', item.x, item.y + 1);
    } else if (item.kind === 'text') {
        const m = getSchemeTextMetrics(item, targetCtx);
        if (isHovered) {
            targetCtx.save();
            targetCtx.strokeStyle = color;
            targetCtx.lineWidth = 1.2;
            targetCtx.setLineDash([4, 3]);
            targetCtx.strokeRect(item.x - m.width / 2, item.y - m.height / 2, m.width, m.height);
            targetCtx.restore();
        }
        targetCtx.font = '600 14.5px Inter, "IBM Plex Sans Thai", sans-serif';
        targetCtx.textAlign = 'center';
        targetCtx.textBaseline = 'middle';
        const startY = item.y - ((m.lines.length - 1) * m.lineH) / 2;
        m.lines.forEach((ln, idx) => {
            targetCtx.fillText(formatChemText(ln), item.x, startY + idx * m.lineH);
        });
    } else if (item.kind === 'bracket') {
        const lx = Math.min(item.x1, item.x2);
        const rx = Math.max(item.x1, item.x2);
        const ty = Math.min(item.y1, item.y2);
        const by = Math.max(item.y1, item.y2);
        const lip = Math.min(14, Math.max(7, (rx - lx) * 0.14));
        targetCtx.lineWidth = 2.2;
        targetCtx.beginPath();
        // Left bracket [
        targetCtx.moveTo(lx + lip, ty);
        targetCtx.lineTo(lx, ty);
        targetCtx.lineTo(lx, by);
        targetCtx.lineTo(lx + lip, by);
        // Right bracket ]
        targetCtx.moveTo(rx - lip, ty);
        targetCtx.lineTo(rx, ty);
        targetCtx.lineTo(rx, by);
        targetCtx.lineTo(rx - lip, by);
        targetCtx.stroke();

        if (item.label) {
            targetCtx.font = '700 15px Inter, "IBM Plex Sans Thai", sans-serif';
            targetCtx.textAlign = 'left';
            targetCtx.textBaseline = 'bottom';
            targetCtx.fillText(formatChemText(item.label), rx + 5, ty + 6);
        }
    }

    // Endpoint handles when hovered in Select mode
    if (showHandles && (STRAIGHT_ARROW_TOOLS.has(item.kind) || item.kind === 'arrow-curved' || item.kind === 'bracket')) {
        for (const pt of [{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }]) {
            targetCtx.beginPath();
            targetCtx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
            targetCtx.fillStyle = '#ffffff';
            targetCtx.fill();
            targetCtx.strokeStyle = accentColor;
            targetCtx.lineWidth = 1.8;
            targetCtx.stroke();
        }
    }

    targetCtx.restore();
}

function renderWorldContent(targetCtx, { light, includeHover = true } = {}) {
    const defaultBondColor = light ? '#0f172a' : '#cbd5e1';
    const accentColor = light ? '#0284c7' : '#38bdf8';
    const dangerColor = light ? '#dc2626' : '#f87171';
    const labelHaloColor = light ? '#ffffff' : '#0b1222';

    // 1. Existing scheme annotations (arrows, symbols, brackets, text)
    for (const item of schemeItems) {
        const isHovered = includeHover && (hoverSchemeItem === item || hoverSchemeHandle?.item === item);
        const color = isHovered
            ? (activeTool === 'erase' ? dangerColor : accentColor)
            : defaultBondColor;
        drawSchemeItem(item, {
            color,
            isHovered,
            showHandles: includeHover && activeTool === 'select' && isHovered,
            targetCtx,
            accentColor,
        });
    }

    // 2. Existing bonds
    for (const b of bonds) {
        const a1 = getAtomById(b.from);
        const a2 = getAtomById(b.to);
        if (!a1 || !a2) continue;
        const isHovered = includeHover && hoverBond === b;
        const color = isHovered
            ? (activeTool === 'erase' ? dangerColor : accentColor)
            : defaultBondColor;
        const ringCentroid = b.order === 2 ? findSmallestRingCentroid(b) : null;
        drawBondLine(a1, a2, b.order, { color, ringCentroid, targetCtx });
    }

    // 3. Existing atoms & labels
    for (const a of atoms) {
        const orderSum = getBondOrderSum(a.id);
        const valInfo = getAtomValenceInfo(a, orderSum);
        const isHovered = includeHover && hoverAtom === a;

        if (isHovered) {
            targetCtx.beginPath();
            targetCtx.arc(a.x, a.y, 12, 0, Math.PI * 2);
            targetCtx.fillStyle = activeTool === 'erase'
                ? 'rgba(239, 68, 68, 0.22)'
                : 'rgba(14, 165, 233, 0.2)';
            targetCtx.fill();
            targetCtx.strokeStyle = activeTool === 'erase' ? dangerColor : accentColor;
            targetCtx.lineWidth = 1.6;
            targetCtx.stroke();
        }

        if (includeHover && valInfo.exceeded) {
            targetCtx.beginPath();
            targetCtx.arc(a.x, a.y, 14, 0, Math.PI * 2);
            targetCtx.strokeStyle = '#ef4444';
            targetCtx.lineWidth = 2;
            targetCtx.stroke();
        }

        if (shouldDrawAtomLabel(a)) {
            let label = a.element;
            if (valInfo.implicitH === 1) label += 'H';
            else if (valInfo.implicitH > 1) label += `H${valInfo.implicitH}`;
            if (a.charge === 1) label += '+';
            else if (a.charge === -1) label += '−';
            else if (a.charge > 1) label += `+${a.charge}`;
            else if (a.charge < -1) label += `${a.charge}`;

            targetCtx.beginPath();
            targetCtx.arc(a.x, a.y, 11, 0, Math.PI * 2);
            targetCtx.fillStyle = labelHaloColor;
            targetCtx.fill();

            targetCtx.fillStyle = getElementColorCss(a.element);
            targetCtx.font = '700 13.5px "JetBrains Mono", monospace';
            targetCtx.textAlign = 'center';
            targetCtx.textBaseline = 'middle';
            targetCtx.fillText(label, a.x, a.y + 0.5);
        } else if (isHovered) {
            targetCtx.beginPath();
            targetCtx.arc(a.x, a.y, 3.5, 0, Math.PI * 2);
            targetCtx.fillStyle = accentColor;
            targetCtx.fill();
        }
    }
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
    const accentColor = light ? '#0284c7' : '#38bdf8';
    const snapColor = light ? '#059669' : '#34d399';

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
    if (atoms.length === 0 && schemeItems.length === 0 && !dragState) {
        ctx.save();
        ctx.fillStyle = light ? 'rgba(71, 85, 105, 0.6)' : 'rgba(148, 163, 184, 0.45)';
        ctx.font = '500 14px Inter, "IBM Plex Sans Thai", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t(isSchemeMode ? 'drawSchemeCanvasHint' : 'drawCanvasHint'), w / 2, h / 2);
        ctx.restore();
    }

    ctx.save();
    ctx.translate(viewPanX, viewPanY);
    ctx.scale(viewZoom, viewZoom);

    // 1. Ring Template live ghost preview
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

    // 2. Symbol live ghost preview (+, Δ, hν)
    if (pointerInside && !dragState && SYMBOL_TOOLS.has(activeTool)) {
        drawSchemeItem(
            { kind: activeTool, x: pointerPos.x, y: pointerPos.y },
            { color: accentColor, alpha: 0.55 }
        );
    }

    // 3. Committed world content (scheme annotations + bonds + atoms)
    renderWorldContent(ctx, { light, includeHover: true });

    // 4. Live bond-drag ghost preview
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

    // 5. Live Scheme arrow / curved arrow / bracket drag preview
    if (dragState && (dragState.mode === 'draw-arrow' || dragState.mode === 'draw-curved' || dragState.mode === 'draw-bracket')) {
        drawSchemeItem(dragState.preview, { color: accentColor, alpha: 0.85 });
    }

    ctx.restore();
}

function exportSchemePng() {
    const bounds = getAllContentBounds();
    if (!bounds) return;

    const pad = 48;
    const contentW = Math.max(120, bounds.maxX - bounds.minX + pad * 2);
    const contentH = Math.max(100, bounds.maxY - bounds.minY + pad * 2);
    const scale = 2;

    const out = document.createElement('canvas');
    out.width = Math.round(contentW * scale);
    out.height = Math.round(contentH * scale);
    const octx = out.getContext('2d');
    const light = isLightTheme();

    octx.fillStyle = light ? '#ffffff' : '#0b1222';
    octx.fillRect(0, 0, out.width, out.height);

    octx.save();
    octx.scale(scale, scale);
    octx.translate(-bounds.minX + pad, -bounds.minY + pad);
    renderWorldContent(octx, { light, includeHover: false });
    octx.restore();

    const link = document.createElement('a');
    link.download = isSchemeMode ? 'pentamine-scheme.png' : 'pentamine-structure.png';
    link.href = out.toDataURL('image/png');
    link.click();
}

// --- Inline Text & Arrow Conditions Editors ---

function positionEditorPopover(el, worldX, worldY) {
    if (!el) return;
    const screen = worldToScreen(worldX, worldY);
    const cw = canvas.clientWidth || 800;
    const ch = canvas.clientHeight || 600;
    const popW = 276;
    const popH = 185;
    const left = Math.max(10, Math.min(cw - popW - 10, screen.x - popW / 2));
    const top = Math.max(10, Math.min(ch - popH - 10, screen.y + 16));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
}

function closeInlineEditors() {
    activeEditorContext = null;
    if (schemeTextEditor) schemeTextEditor.style.display = 'none';
    if (schemeArrowEditor) schemeArrowEditor.style.display = 'none';
}

function openTextEditor({ item = null, kind = 'text', x = 0, y = 0 } = {}) {
    closeInlineEditors();
    if (!schemeTextEditor || !schemeTextInput) return;

    activeEditorContext = {
        kind, // 'text' | 'bracket-label'
        item,
        x,
        y,
        isNew: !item,
    };

    if (kind === 'bracket-label') {
        schemeTextInput.value = item?.label || '';
        schemeTextInput.placeholder = 'e.g. ‡, +, −, 2−';
    } else {
        schemeTextInput.value = item?.text || '';
        schemeTextInput.placeholder = t('drawTextPlaceholder');
    }

    positionEditorPopover(schemeTextEditor, x, y);
    schemeTextEditor.style.display = 'flex';
    setTimeout(() => {
        schemeTextInput.focus();
        schemeTextInput.select();
    }, 0);
}

function commitTextEditor() {
    if (!activeEditorContext || !schemeTextInput) return;
    const val = schemeTextInput.value.trim();
    const ctxInfo = activeEditorContext;
    closeInlineEditors();

    if (ctxInfo.kind === 'bracket-label' && ctxInfo.item) {
        if ((ctxInfo.item.label || '') !== val) {
            pushUndo();
            ctxInfo.item.label = val;
            onGraphChanged();
        }
        return;
    }

    if (ctxInfo.isNew) {
        if (!val) return;
        pushUndo();
        schemeItems.push({
            id: nextSchemeId++,
            kind: 'text',
            x: ctxInfo.x,
            y: ctxInfo.y,
            text: val,
        });
        onGraphChanged();
    } else if (ctxInfo.item) {
        pushUndo();
        if (!val) {
            schemeItems = schemeItems.filter((s) => s !== ctxInfo.item);
        } else {
            ctxInfo.item.text = val;
        }
        onGraphChanged();
    }
}

function openArrowEditor(arrowItem) {
    closeInlineEditors();
    if (!schemeArrowEditor || !schemeArrowAboveInput || !schemeArrowBelowInput || !arrowItem) return;

    activeEditorContext = { kind: 'arrow', item: arrowItem };
    schemeArrowAboveInput.value = arrowItem.above || '';
    schemeArrowBelowInput.value = arrowItem.below || '';
    schemeArrowAboveInput.placeholder = t('drawArrowAbovePlaceholder');
    schemeArrowBelowInput.placeholder = t('drawArrowBelowPlaceholder');
    lastArrowEditorField = schemeArrowAboveInput;

    const mx = (arrowItem.x1 + arrowItem.x2) / 2;
    const my = (arrowItem.y1 + arrowItem.y2) / 2;
    positionEditorPopover(schemeArrowEditor, mx, my);
    schemeArrowEditor.style.display = 'flex';
    setTimeout(() => {
        schemeArrowAboveInput.focus();
        schemeArrowAboveInput.select();
    }, 0);
}

function commitArrowEditor() {
    if (!activeEditorContext || activeEditorContext.kind !== 'arrow') return;
    const arrowItem = activeEditorContext.item;
    const above = (schemeArrowAboveInput?.value || '').trim();
    const below = (schemeArrowBelowInput?.value || '').trim();
    closeInlineEditors();

    if (arrowItem && ((arrowItem.above || '') !== above || (arrowItem.below || '') !== below)) {
        pushUndo();
        arrowItem.above = above;
        arrowItem.below = below;
        onGraphChanged();
    }
}

function insertTokenAtCursor(inputEl, token) {
    if (!inputEl) return;
    const start = inputEl.selectionStart ?? inputEl.value.length;
    const end = inputEl.selectionEnd ?? inputEl.value.length;
    const before = inputEl.value.slice(0, start);
    const after = inputEl.value.slice(end);
    const needsSpace = before.length > 0 && !/\s$/.test(before) && token !== '°C' && token !== '‡';
    const insertion = (needsSpace ? ' ' : '') + token;
    inputEl.value = before + insertion + after;
    const nextPos = start + insertion.length;
    inputEl.focus();
    inputEl.setSelectionRange(nextPos, nextPos);
}

function snapArrowEndpoint(x1, y1, rawX, rawY, freeAngle = false) {
    const dx = rawX - x1;
    const dy = rawY - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return { x2: rawX, y2: rawY, angle: 0 };
    if (freeAngle) return { x2: rawX, y2: rawY, angle: Math.atan2(dy, dx) };
    const step = Math.PI / 12; // 15° snap (clean 0°, 45°, 90°, 180°)
    const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step;
    return {
        x2: x1 + Math.cos(snappedAngle) * len,
        y2: y1 + Math.sin(snappedAngle) * len,
        angle: snappedAngle,
    };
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
    if (activeEditorContext) {
        if (activeEditorContext.kind === 'arrow') commitArrowEditor();
        else commitTextEditor();
    }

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
    const hitSchemeHandle = activeTool === 'select' ? findSchemeHandleNear(pos.x, pos.y) : null;
    const hitScheme = findSchemeItemNear(pos.x, pos.y);

    // 0. Synthetic Scheme Tools (Arrows, Curved Arrow, Symbols, Text, Brackets)
    if (STRAIGHT_ARROW_TOOLS.has(activeTool)) {
        dragState = {
            mode: 'draw-arrow',
            kind: activeTool,
            startX: pos.x,
            startY: pos.y,
            moved: false,
            preview: { kind: activeTool, x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y },
        };
        canvas.setPointerCapture(e.pointerId);
        return;
    }

    if (activeTool === 'arrow-curved') {
        dragState = {
            mode: 'draw-curved',
            startX: pos.x,
            startY: pos.y,
            moved: false,
            preview: { kind: 'arrow-curved', x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y, bend: 0.36 },
        };
        canvas.setPointerCapture(e.pointerId);
        return;
    }

    if (activeTool === 'bracket') {
        dragState = {
            mode: 'draw-bracket',
            startX: pos.x,
            startY: pos.y,
            moved: false,
            preview: { kind: 'bracket', x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y, label: '' },
        };
        canvas.setPointerCapture(e.pointerId);
        return;
    }

    if (SYMBOL_TOOLS.has(activeTool)) {
        pushUndo();
        schemeItems.push({
            id: nextSchemeId++,
            kind: activeTool,
            x: pos.x,
            y: pos.y,
        });
        onGraphChanged();
        return;
    }

    if (activeTool === 'text') {
        if (hitScheme && hitScheme.kind === 'text') {
            openTextEditor({ item: hitScheme, kind: 'text', x: hitScheme.x, y: hitScheme.y });
        } else if (hitScheme && STRAIGHT_ARROW_TOOLS.has(hitScheme.kind)) {
            openArrowEditor(hitScheme);
        } else if (hitScheme && hitScheme.kind === 'bracket') {
            openTextEditor({ item: hitScheme, kind: 'bracket-label', x: Math.max(hitScheme.x1, hitScheme.x2), y: Math.min(hitScheme.y1, hitScheme.y2) });
        } else {
            openTextEditor({ item: null, kind: 'text', x: pos.x, y: pos.y });
        }
        return;
    }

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
        } else if (hitScheme) {
            pushUndo();
            schemeItems = schemeItems.filter((s) => s !== hitScheme);
            hoverSchemeItem = null;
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

    // 4. Select / Move (supports moving whole molecule via bond/Shift, resizing arrows/brackets, moving symbols/text)
    if (activeTool === 'select') {
        if (hitSchemeHandle) {
            pushUndo();
            dragState = {
                mode: 'resize-scheme',
                item: hitSchemeHandle.item,
                handle: hitSchemeHandle.handle,
            };
            canvas.setPointerCapture(e.pointerId);
        } else if (hitScheme) {
            pushUndo();
            dragState = {
                mode: 'move-scheme',
                item: hitScheme,
                lastX: pos.x,
                lastY: pos.y,
            };
            canvas.setPointerCapture(e.pointerId);
        } else if (hitAtom) {
            pushUndo();
            if (e.shiftKey) {
                dragState = {
                    mode: 'move-component',
                    atoms: getConnectedComponentAtoms(hitAtom.id),
                    lastX: pos.x,
                    lastY: pos.y,
                };
            } else {
                dragState = { mode: 'move', atom: hitAtom };
            }
            canvas.setPointerCapture(e.pointerId);
        } else if (hitBond) {
            pushUndo();
            dragState = {
                mode: 'move-component',
                atoms: getConnectedComponentAtoms(hitBond.from),
                lastX: pos.x,
                lastY: pos.y,
            };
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

        if (dragState.mode === 'move-component') {
            const dx = pos.x - dragState.lastX;
            const dy = pos.y - dragState.lastY;
            dragState.lastX = pos.x;
            dragState.lastY = pos.y;
            for (const a of dragState.atoms) {
                a.x += dx;
                a.y += dy;
            }
            draw();
            return;
        }

        if (dragState.mode === 'move-scheme') {
            const dx = pos.x - dragState.lastX;
            const dy = pos.y - dragState.lastY;
            dragState.lastX = pos.x;
            dragState.lastY = pos.y;
            const it = dragState.item;
            if (it.x !== undefined) {
                it.x += dx;
                it.y += dy;
            } else {
                it.x1 += dx;
                it.y1 += dy;
                it.x2 += dx;
                it.y2 += dy;
            }
            draw();
            return;
        }

        if (dragState.mode === 'resize-scheme') {
            const it = dragState.item;
            if (STRAIGHT_ARROW_TOOLS.has(it.kind)) {
                if (dragState.handle === 'start') {
                    const snapped = snapArrowEndpoint(it.x2, it.y2, pos.x, pos.y, e.shiftKey);
                    it.x1 = snapped.x2;
                    it.y1 = snapped.y2;
                } else {
                    const snapped = snapArrowEndpoint(it.x1, it.y1, pos.x, pos.y, e.shiftKey);
                    it.x2 = snapped.x2;
                    it.y2 = snapped.y2;
                }
            } else if (dragState.handle === 'start') {
                it.x1 = pos.x;
                it.y1 = pos.y;
            } else {
                it.x2 = pos.x;
                it.y2 = pos.y;
            }
            draw();
            return;
        }

        if (dragState.mode === 'draw-arrow') {
            const dist = Math.hypot(pos.x - dragState.startX, pos.y - dragState.startY);
            if (dist >= 12) {
                dragState.moved = true;
                const snapped = snapArrowEndpoint(dragState.startX, dragState.startY, pos.x, pos.y, e.shiftKey);
                dragState.preview.x2 = snapped.x2;
                dragState.preview.y2 = snapped.y2;
                if (angleBadge) {
                    const deg = Math.round(((-snapped.angle * 180) / Math.PI + 360) % 360);
                    angleBadge.textContent = `${deg}°`;
                    angleBadge.style.display = 'inline-flex';
                }
            }
            draw();
            return;
        }

        if (dragState.mode === 'draw-curved') {
            const dist = Math.hypot(pos.x - dragState.startX, pos.y - dragState.startY);
            if (dist >= 10) {
                dragState.moved = true;
                dragState.preview.x2 = pos.x;
                dragState.preview.y2 = pos.y;
                dragState.preview.bend = e.shiftKey ? -0.36 : 0.36;
            }
            draw();
            return;
        }

        if (dragState.mode === 'draw-bracket') {
            const dist = Math.hypot(pos.x - dragState.startX, pos.y - dragState.startY);
            if (dist >= 10) {
                dragState.moved = true;
                dragState.preview.x2 = pos.x;
                dragState.preview.y2 = pos.y;
            }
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
    hoverSchemeHandle = activeTool === 'select' ? findSchemeHandleNear(pos.x, pos.y) : null;
    hoverSchemeItem = (hoverAtom || hoverBond) ? null : findSchemeItemNear(pos.x, pos.y);
    draw();
});

canvas.addEventListener('pointerup', (e) => {
    if (!dragState) return;
    const state = dragState;
    dragState = null;
    if (angleBadge) angleBadge.style.display = 'none';
    try { canvas.releasePointerCapture(e.pointerId); } catch {}

    if (state.mode === 'draw-arrow') {
        pushUndo();
        let { x1, y1, x2, y2 } = state.preview;
        if (!state.moved || Math.hypot(x2 - x1, y2 - y1) < 20) {
            // Single click places a crisp standard horizontal reaction arrow
            const half = 48;
            if (state.kind === 'arrow-left') {
                x1 = state.startX + half;
                x2 = state.startX - half;
            } else {
                x1 = state.startX - half;
                x2 = state.startX + half;
            }
            y1 = state.startY;
            y2 = state.startY;
        }
        schemeItems.push({
            id: nextSchemeId++,
            kind: state.kind,
            x1,
            y1,
            x2,
            y2,
            above: '',
            below: '',
        });
        onGraphChanged();
        return;
    }

    if (state.mode === 'draw-curved') {
        pushUndo();
        let { x1, y1, x2, y2, bend } = state.preview;
        if (!state.moved || Math.hypot(x2 - x1, y2 - y1) < 16) {
            x1 = state.startX - 36;
            y1 = state.startY + 8;
            x2 = state.startX + 36;
            y2 = state.startY + 8;
            bend = -0.45;
        }
        schemeItems.push({
            id: nextSchemeId++,
            kind: 'arrow-curved',
            x1,
            y1,
            x2,
            y2,
            bend,
        });
        onGraphChanged();
        return;
    }

    if (state.mode === 'draw-bracket') {
        pushUndo();
        let { x1, y1, x2, y2 } = state.preview;
        if (!state.moved || Math.abs(x2 - x1) < 20 || Math.abs(y2 - y1) < 20) {
            x1 = state.startX - 64;
            y1 = state.startY - 56;
            x2 = state.startX + 64;
            y2 = state.startY + 56;
        }
        schemeItems.push({
            id: nextSchemeId++,
            kind: 'bracket',
            x1,
            y1,
            x2,
            y2,
            label: '',
        });
        onGraphChanged();
        return;
    }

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
    } else if (
        state.mode === 'move' ||
        state.mode === 'move-component' ||
        state.mode === 'move-scheme' ||
        state.mode === 'resize-scheme'
    ) {
        onGraphChanged();
    }
});

canvas.addEventListener('dblclick', (e) => {
    if (activeTool === 'erase') return;
    const pos = getCanvasCoords(e);
    const hitScheme = findSchemeItemNear(pos.x, pos.y, 16 / viewZoom);
    if (!hitScheme) return;
    if (STRAIGHT_ARROW_TOOLS.has(hitScheme.kind)) {
        openArrowEditor(hitScheme);
    } else if (hitScheme.kind === 'text') {
        openTextEditor({ item: hitScheme, kind: 'text', x: hitScheme.x, y: hitScheme.y });
    } else if (hitScheme.kind === 'bracket') {
        openTextEditor({
            item: hitScheme,
            kind: 'bracket-label',
            x: Math.max(hitScheme.x1, hitScheme.x2),
            y: Math.min(hitScheme.y1, hitScheme.y2),
        });
    }
});

canvas.addEventListener('pointerleave', () => {
    pointerInside = false;
    hoverAtom = null;
    hoverBond = null;
    hoverSchemeItem = null;
    hoverSchemeHandle = null;
    draw();
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Mouse Wheel controls on the drawing canvas:
// - Wheel alone: zoom in/out around cursor
// - Ctrl + Wheel: pan image horizontally (wheel up -> left, wheel down -> right)
// - Alt + Wheel: pan image vertically (wheel up -> up, wheel down -> down)
canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unitScale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 200 : 1;
    const rawDelta = (e.deltaY !== 0 ? e.deltaY : e.deltaX) * unitScale;
    if (!rawDelta) return;

    if (e.ctrlKey || e.metaKey) {
        viewPanX += rawDelta * 0.7;
        draw();
        return;
    }
    if (e.altKey) {
        viewPanY += rawDelta * 0.7;
        draw();
        return;
    }

    const s = getScreenCoords(e);
    const factor = Math.exp(-rawDelta * 0.0022);
    zoomByFactor(factor, s.x, s.y);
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
    if (tool === 'erase') canvas.style.cursor = 'not-allowed';
    else if (tool === 'select') canvas.style.cursor = 'move';
    else if (tool === 'text') canvas.style.cursor = 'text';
    else canvas.style.cursor = 'crosshair';
    draw();
}

function selectElement(el) {
    activeElement = el;
    selectTool('element');
}

function setSchemeMode(enabled) {
    isSchemeMode = Boolean(enabled);
    closeInlineEditors();
    if (drawWorkspace) drawWorkspace.classList.toggle('scheme-mode', isSchemeMode);
    if (schemeModeBtn) {
        schemeModeBtn.classList.toggle('active', isSchemeMode);
        schemeModeBtn.setAttribute('aria-pressed', isSchemeMode ? 'true' : 'false');
    }
    if (smilesQuickForm) smilesQuickForm.style.display = isSchemeMode ? 'none' : 'flex';
    if (schemeToolsSection) schemeToolsSection.style.display = isSchemeMode ? 'flex' : 'none';
    if (schemeTipBar) schemeTipBar.style.display = isSchemeMode ? 'block' : 'none';
    if (exportPngBtn) exportPngBtn.style.display = isSchemeMode ? 'inline-flex' : 'none';
    if (brandSubtitleEl) {
        brandSubtitleEl.textContent = t(isSchemeMode ? 'drawSchemeSubtitle' : 'drawSubtitle');
    }

    if (!isSchemeMode && SCHEME_ONLY_TOOLS.has(activeTool)) {
        selectTool('bond-1');
    }

    // Re-measure expanded/shrunk canvas after grid column change
    requestAnimationFrame(() => {
        resizeCanvas();
        if (!isSchemeMode) {
            onGraphChanged();
        }
    });
}

schemeModeBtn?.addEventListener('click', () => {
    setSchemeMode(!isSchemeMode);
});

function loadSmilesIntoCanvas(rawSmiles, { showErrorOnInvalid = false, recordUndo = true } = {}) {
    const cleaned = String(rawSmiles || '').trim();
    if (!cleaned) {
        smilesQuickForm?.classList.remove('is-invalid');
        return false;
    }
    try {
        const loaded = smilesTo2DGraph(cleaned, {
            cx: (canvas.clientWidth || 800) / 2,
            cy: (canvas.clientHeight || 600) / 2,
            bondLength: BOND_LEN,
        });
        if (!loaded || loaded.atoms.length === 0) {
            throw new Error(t('drawInvalidSmiles'));
        }
        if (recordUndo && !smilesSessionPushedUndo) {
            pushUndo();
            smilesSessionPushedUndo = true;
        }
        atoms = loaded.atoms;
        bonds = loaded.bonds;
        nextAtomId = atoms.length + 1;
        iupacManualEdited = false;
        lastResolvedIupac = '';
        smilesQuickForm?.classList.remove('is-invalid');
        onGraphChanged();
        centerGraphOnCanvas();
        return true;
    } catch (err) {
        smilesQuickForm?.classList.add('is-invalid');
        if (showErrorOnInvalid) {
            setSaveNotice(err?.message || t('drawInvalidSmiles'), 'error');
        }
        return false;
    }
}

drawSmilesInput?.addEventListener('focus', () => {
    smilesSessionPushedUndo = false;
});

drawSmilesInput?.addEventListener('blur', () => {
    smilesSessionPushedUndo = false;
});

drawSmilesInput?.addEventListener('input', () => {
    if (smilesQuickDebounceTimer) {
        clearTimeout(smilesQuickDebounceTimer);
        smilesQuickDebounceTimer = null;
    }
    const val = drawSmilesInput.value.trim();
    if (!val) {
        smilesQuickForm?.classList.remove('is-invalid');
        return;
    }
    smilesQuickDebounceTimer = setTimeout(() => {
        loadSmilesIntoCanvas(val, { showErrorOnInvalid: false, recordUndo: true });
    }, 260);
});

smilesQuickForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (smilesQuickDebounceTimer) {
        clearTimeout(smilesQuickDebounceTimer);
        smilesQuickDebounceTimer = null;
    }
    smilesSessionPushedUndo = false;
    loadSmilesIntoCanvas(drawSmilesInput?.value || '', { showErrorOnInvalid: true, recordUndo: true });
});

exportPngBtn?.addEventListener('click', exportSchemePng);

// Inline Text Editor bindings
schemeTextApplyBtn?.addEventListener('click', commitTextEditor);
schemeTextCancelBtn?.addEventListener('click', closeInlineEditors);
schemeTextInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        e.preventDefault();
        closeInlineEditors();
    } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitTextEditor();
    }
});
document.querySelectorAll('[data-insert]').forEach((btn) => {
    btn.addEventListener('click', () => insertTokenAtCursor(schemeTextInput, btn.dataset.insert));
});

// Inline Arrow Conditions Editor bindings
schemeArrowApplyBtn?.addEventListener('click', commitArrowEditor);
schemeArrowCancelBtn?.addEventListener('click', closeInlineEditors);
[schemeArrowAboveInput, schemeArrowBelowInput].forEach((inp) => {
    inp?.addEventListener('focus', () => {
        lastArrowEditorField = inp;
    });
    inp?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeInlineEditors();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            commitArrowEditor();
        }
    });
});
document.querySelectorAll('[data-arrow-insert]').forEach((btn) => {
    btn.addEventListener('click', () => {
        insertTokenAtCursor(lastArrowEditorField || schemeArrowBelowInput, btn.dataset.arrowInsert);
    });
});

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
    if (atoms.length === 0 && schemeItems.length === 0) return;
    closeInlineEditors();
    pushUndo();
    atoms = [];
    bonds = [];
    schemeItems = [];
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
drawGuestUnlockBtn?.addEventListener('click', () => openWorkspaceModal({ forceRequired: false }));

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

    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
    if (e.key === 'Escape' && activeEditorContext) {
        closeInlineEditors();
        return;
    }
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
    else if (k === 't' && isSchemeMode) selectTool('text');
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
    if (brandSubtitleEl) {
        brandSubtitleEl.textContent = t(isSchemeMode ? 'drawSchemeSubtitle' : 'drawSubtitle');
    }
    if (iupacInput) iupacInput.placeholder = t('drawIupacPlaceholder');
    if (drawSmilesInput) drawSmilesInput.placeholder = t('drawSmilesInputPlaceholder');
    if (schemeTextInput) schemeTextInput.placeholder = t('drawTextPlaceholder');
    if (schemeArrowAboveInput) schemeArrowAboveInput.placeholder = t('drawArrowAbovePlaceholder');
    if (schemeArrowBelowInput) schemeArrowBelowInput.placeholder = t('drawArrowBelowPlaceholder');
    langButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.lang === getLanguage());
    });
    updateThemeToggleButton(themeToggleBtn, {
        toLightLabel: t('themeToLight'),
        toDarkLabel: t('themeToDark'),
    });
    updateWorkspaceUI();
    syncDrawWorkspaceUI();
    if (!currentSmiles && iupacStatus) {
        iupacStatus.textContent = t('drawEmptyHint');
    }
    updateOpen3dButtonLabel();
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
async function boot() {
    initTheme();
    initLanguage();
    applyTranslations();
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    await initWorkspaceController({
        t,
        onWorkspaceChange: () => {
            syncDrawWorkspaceUI();
            setSaveNotice(null);
        },
    });
    syncDrawWorkspaceUI();

    // Optional: load molecule from ?smiles=... and preserve ?backto=... history state (supports deflate-raw & plain qs)
    const params = new URLSearchParams(window.location.search);
    const initSmiles = (params.get('smiles') || '').trim();
    const initName = (params.get('name') || '').trim();
    const rawBackto = (params.get('backto') || '').trim();
    originalEditSmiles = initSmiles;
    originalEditName = initName;

    if (rawBackto) {
        backtoState = await decodeBacktoParam(rawBackto);
        if (backtoState) {
            if (drawBackBtn) {
                const backSearch = await serializeStateToSmartSearch(backtoState);
                drawBackBtn.href = `/${backSearch}`;
            }
            updateOpen3dButtonLabel();
        }
    }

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
                if (drawSmilesInput) {
                    drawSmilesInput.value = initSmiles;
                }
                if (initName && iupacInput) {
                    iupacInput.value = initName;
                    lastResolvedIupac = initName;
                }
                onGraphChanged();
                centerGraphOnCanvas();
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
