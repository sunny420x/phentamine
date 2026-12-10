/**
 * smilesWriter.js
 * Converts a 2D molecular graph ({ atoms, bonds }) into valid SMILES
 * with full ring closures, parenthetical branches, bond orders, charges,
 * and valence-aware implicit hydrogens.
 */

import { parseSMILES } from './smilesParser.js';
import { generate3DCoordinates } from './layout3d.js';

const ORGANIC_SUBSET = new Set(['B', 'C', 'N', 'O', 'P', 'S', 'F', 'Cl', 'Br', 'I']);

export const STANDARD_VALENCES = {
    B: [3],
    C: [4],
    N: [3, 5],
    O: [2],
    F: [1],
    Si: [4],
    P: [3, 5],
    S: [2, 4, 6],
    Cl: [1],
    Br: [1],
    I: [1],
    H: [1],
};

/**
 * Computes implicit hydrogen count and valence overflow warning for an atom.
 */
export function getAtomValenceInfo(atom, bondOrderSum) {
    const el = atom.element || 'C';
    const charge = atom.charge || 0;
    const valences = STANDARD_VALENCES[el] || [4];

    // Adjust target valence for common formal charges (e.g. N+ -> 4, O- -> 1, O+ -> 3, C-/C+ -> 3)
    let adjusted;
    if (el === 'C') {
        adjusted = [Math.max(0, 4 - Math.abs(charge))];
    } else if (el === 'N' || el === 'P') {
        adjusted = charge > 0 ? [4] : charge < 0 ? [2] : valences;
    } else if (el === 'O' || el === 'S') {
        adjusted = charge > 0 ? [3] : charge < 0 ? [1] : valences;
    } else if (el === 'B') {
        adjusted = charge < 0 ? [4] : [3];
    } else {
        adjusted = valences;
    }

    const maxVal = adjusted[adjusted.length - 1];
    if (bondOrderSum > maxVal) {
        return { implicitH: 0, exceeded: true, maxValence: maxVal };
    }

    for (const v of adjusted) {
        if (bondOrderSum <= v) {
            return { implicitH: Math.max(0, Math.round(v - bondOrderSum)), exceeded: false, maxValence: maxVal };
        }
    }
    return { implicitH: 0, exceeded: false, maxValence: maxVal };
}

function bondSymbol(order) {
    if (order === 2) return '=';
    if (order === 3) return '#';
    return '';
}

function formatRingLabel(num) {
    return num >= 10 ? `%${num}` : String(num);
}

function formatAtomToken(atom, bondOrderSum) {
    const el = atom.element || 'C';
    const charge = atom.charge || 0;

    if (charge === 0 && ORGANIC_SUBSET.has(el)) {
        return el;
    }

    const { implicitH } = getAtomValenceInfo(atom, bondOrderSum);
    let hPart = '';
    if (implicitH === 1) hPart = 'H';
    else if (implicitH > 1) hPart = `H${implicitH}`;

    let qPart = '';
    if (charge === 1) qPart = '+';
    else if (charge === -1) qPart = '-';
    else if (charge > 1) qPart = `+${charge}`;
    else if (charge < -1) qPart = `${charge}`;

    return `[${el}${hPart}${qPart}]`;
}

/**
 * Serializes a 2D graph ({ atoms: [{id, element, charge}], bonds: [{from, to, order}] })
 * into a clean valid SMILES string.
 */
export function graphToSMILES(atoms = [], bonds = []) {
    if (!Array.isArray(atoms) || atoms.length === 0) return '';

    const idToIdx = new Map();
    atoms.forEach((a, idx) => idToIdx.set(a.id, idx));

    const n = atoms.length;
    const adj = Array.from({ length: n }, () => []);
    const bondOrderSum = new Float64Array(n);

    for (const b of bonds) {
        const u = idToIdx.get(b.from);
        const v = idToIdx.get(b.to);
        if (u === undefined || v === undefined || u === v) continue;
        const order = Math.max(1, Math.min(3, Math.round(b.order || 1)));
        adj[u].push({ to: v, order });
        adj[v].push({ to: u, order });
        bondOrderSum[u] += order;
        bondOrderSum[v] += order;
    }

    // Order connected components deterministically (prefer terminal/low-degree heteroatom or carbon start)
    const visited = new Uint8Array(n);
    const parent = new Int32Array(n).fill(-1);
    const parentBondOrder = new Int32Array(n).fill(1);
    const children = Array.from({ length: n }, () => []);
    const ringOpenings = Array.from({ length: n }, () => []); // { num, order }
    const ringClosings = Array.from({ length: n }, () => []); // { num, order }
    const seenEdge = new Set();
    let nextRingNum = 1;

    const edgeKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

    const components = [];
    for (let i = 0; i < n; i++) {
        if (visited[i]) continue;

        // Collect all nodes in this connected component to choose a nice starting root
        const compNodes = [];
        const q = [i];
        const compSeen = new Set([i]);
        while (q.length > 0) {
            const cur = q.shift();
            compNodes.push(cur);
            for (const e of adj[cur]) {
                if (!compSeen.has(e.to)) {
                    compSeen.add(e.to);
                    q.push(e.to);
                }
            }
        }

        // Prefer a terminal atom (degree 1) as root so chains start cleanly without awkward leading branches
        compNodes.sort((a, b) => adj[a].length - adj[b].length || a - b);
        const root = compNodes[0];

        // Build DFS spanning tree & record back-edges as ring closures
        const dfs = (u) => {
            visited[u] = 1;
            for (const e of adj[u]) {
                const v = e.to;
                const ek = edgeKey(u, v);
                if (seenEdge.has(ek)) continue;
                seenEdge.add(ek);

                if (!visited[v]) {
                    parent[v] = u;
                    parentBondOrder[v] = e.order;
                    children[u].push({ to: v, order: e.order });
                    dfs(v);
                } else {
                    const ringNum = nextRingNum++;
                    ringOpenings[v].push({ num: ringNum, order: e.order });
                    ringClosings[u].push({ num: ringNum, order: 1 });
                }
            }
        };

        dfs(root);

        const emit = (u) => {
            let out = formatAtomToken(atoms[u], bondOrderSum[u]);

            // Emit ring openings attached to this atom (carry bond order symbol if double/triple)
            for (const r of ringOpenings[u]) {
                out += `${bondSymbol(r.order)}${formatRingLabel(r.num)}`;
            }
            for (const r of ringClosings[u]) {
                out += formatRingLabel(r.num);
            }

            const kids = children[u];
            if (kids.length === 0) return out;

            // Emit smaller branches inside (...) and longest/last continuation without parens
            for (let k = 0; k < kids.length; k++) {
                const kid = kids[k];
                const sub = `${bondSymbol(kid.order)}${emit(kid.to)}`;
                if (k < kids.length - 1) {
                    out += `(${sub})`;
                } else {
                    out += sub;
                }
            }
            return out;
        };

        components.push(emit(root));
    }

    return components.join('.');
}

/**
 * Converts a SMILES string into a clean 2D heavy-atom graph centered at (cx, cy)
 * scaled to `bondLength` px (used when opening a molecule from 3D Studio into MolDraw).
 */
export function smilesTo2DGraph(smilesStr, { cx = 400, cy = 300, bondLength = 56 } = {}) {
    const parsed = parseSMILES(smilesStr);
    const mol3d = generate3DCoordinates(parsed);

    const heavyMap = new Map();
    const heavyAtoms = [];
    for (const a of mol3d.atoms) {
        if (a.element === 'H') continue;
        heavyMap.set(a.id, heavyAtoms.length);
        heavyAtoms.push(a);
    }
    if (heavyAtoms.length === 0) return { atoms: [], bonds: [] };

    // Project 3D coordinates onto the 2 axes with maximum spread (simple covariance plane)
    let mx = 0, my = 0, mz = 0;
    for (const a of heavyAtoms) {
        mx += a.position.x;
        my += a.position.y;
        mz += a.position.z;
    }
    mx /= heavyAtoms.length;
    my /= heavyAtoms.length;
    mz /= heavyAtoms.length;

    // Pick best 2D projection axis pair (xy, xz, or yz) by variance so rings face the screen flat
    let vx = 0, vy = 0, vz = 0;
    for (const a of heavyAtoms) {
        vx += (a.position.x - mx) ** 2;
        vy += (a.position.y - my) ** 2;
        vz += (a.position.z - mz) ** 2;
    }
    const get2D = (p) => {
        if (vz <= vx && vz <= vy) return [p.x - mx, -(p.y - my)];
        if (vy <= vx && vy <= vz) return [p.x - mx, -(p.z - mz)];
        return [p.y - my, -(p.z - mz)];
    };

    const rawPts = heavyAtoms.map((a) => get2D(a.position));

    // Compute average 2D heavy-bond length to normalize cleanly to `bondLength` px
    const rawBonds = [];
    let lenSum = 0;
    let lenCount = 0;
    for (const b of mol3d.bonds) {
        if (!heavyMap.has(b.from) || !heavyMap.has(b.to)) continue;
        const fi = heavyMap.get(b.from);
        const ti = heavyMap.get(b.to);
        const d = Math.hypot(rawPts[fi][0] - rawPts[ti][0], rawPts[fi][1] - rawPts[ti][1]);
        if (d > 0.1) {
            lenSum += d;
            lenCount++;
        }
        rawBonds.push({
            from: fi + 1,
            to: ti + 1,
            order: b.isAromatic ? (b.order === 1.5 ? 2 : Math.round(b.order)) : Math.max(1, Math.min(3, Math.round(b.order || 1))),
        });
    }

    // If aromatic bonds all came back as 1.5, alternate 2/1 cleanly around aromatic rings
    const hasAromaticHalf = mol3d.bonds.some((b) => b.order === 1.5);
    if (hasAromaticHalf) {
        const atomUsedDouble = new Set();
        for (let bi = 0; bi < mol3d.bonds.length; bi++) {
            const b = mol3d.bonds[bi];
            if (!heavyMap.has(b.from) || !heavyMap.has(b.to)) continue;
            if (b.order !== 1.5) continue;
            const fi = heavyMap.get(b.from) + 1;
            const ti = heavyMap.get(b.to) + 1;
            const match = rawBonds.find((rb) => (rb.from === fi && rb.to === ti) || (rb.from === ti && rb.to === fi));
            if (!match) continue;
            if (!atomUsedDouble.has(fi) && !atomUsedDouble.has(ti)) {
                match.order = 2;
                atomUsedDouble.add(fi);
                atomUsedDouble.add(ti);
            } else {
                match.order = 1;
            }
        }
    }

    const avgLen = lenCount > 0 ? lenSum / lenCount : 1.48;
    const scale = bondLength / Math.max(0.5, avgLen);

    const atoms = heavyAtoms.map((a, idx) => ({
        id: idx + 1,
        x: cx + rawPts[idx][0] * scale,
        y: cy + rawPts[idx][1] * scale,
        element: a.element,
        charge: a.charge || 0,
    }));

    return { atoms, bonds: rawBonds };
}
