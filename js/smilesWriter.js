/**
 * smilesWriter.js
 * Converts a 2D molecular graph ({ atoms, bonds }) into valid SMILES
 * with full ring closures, parenthetical branches, bond orders, charges,
 * and valence-aware implicit hydrogens.
 */

import { parseSMILES } from './smilesParser.js';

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

// ============================================================================
// Native 2D Chemical Depiction / Structure Diagram Generation (smilesTo2DGraph)
// ============================================================================

/**
 * Assigns chemically valid alternating single/double (Kekule) bond orders to
 * aromatic bonds (`order === 1.5`) via exact backtracking maximum matching.
 */
function kekulizeHeavyBonds(parsed, heavyAtoms, heavyMap, heavyBonds) {
    const aroEdgeIndices = [];
    for (let i = 0; i < heavyBonds.length; i++) {
        if (heavyBonds[i].isAromaticHalf) aroEdgeIndices.push(i);
    }
    if (aroEdgeIndices.length === 0) return;

    // Count total sigma bonds (including explicit & implicit H in `parsed.bonds`) and non-aro double bonds
    const sigmaDeg = new Int32Array(heavyAtoms.length);
    const hasExoDouble = new Uint8Array(heavyAtoms.length);
    for (const b of parsed.bonds) {
        const u = heavyMap.get(b.from);
        const v = heavyMap.get(b.to);
        if (u !== undefined) {
            sigmaDeg[u] += 1;
            if (b.order >= 2) hasExoDouble[u] = 1;
        }
        if (v !== undefined) {
            sigmaDeg[v] += 1;
            if (b.order >= 2) hasExoDouble[v] = 1;
        }
    }

    // Determine which aromatic atoms can participate in an aromatic pi double bond
    const eligible = new Uint8Array(heavyAtoms.length);
    for (let i = 0; i < heavyAtoms.length; i++) {
        const a = heavyAtoms[i];
        if (!a.isAromatic || hasExoDouble[i]) continue;
        const ch = a.charge || 0;
        if (a.element === 'C') {
            if (sigmaDeg[i] <= 3) eligible[i] = 1;
        } else if (a.element === 'N' || a.element === 'P') {
            // Pyridine N (deg 2, ch 0) or pyridinium N+ (deg 3, ch +1) takes a pi bond; pyrrole [nH] (deg 3, ch 0) does not
            if (sigmaDeg[i] <= 2 || (ch > 0 && sigmaDeg[i] <= 3)) eligible[i] = 1;
        } else if (a.element === 'O' || a.element === 'S') {
            if (ch > 0 && sigmaDeg[i] <= 2) eligible[i] = 1;
        }
    }

    // Build adjacency of eligible aromatic edges
    const aroAdj = Array.from({ length: heavyAtoms.length }, () => []);
    const activeNodes = new Set();
    for (const ei of aroEdgeIndices) {
        const b = heavyBonds[ei];
        b.order = 1; // default single until matched
        if (eligible[b.u] && eligible[b.v]) {
            aroAdj[b.u].push({ to: b.v, ei });
            aroAdj[b.v].push({ to: b.u, ei });
            activeNodes.add(b.u);
            activeNodes.add(b.v);
        }
    }

    // Backtracking maximum matching per connected aromatic subgraph
    const visitedNode = new Set();
    for (const seed of activeNodes) {
        if (visitedNode.has(seed)) continue;
        const comp = [];
        const q = [seed];
        visitedNode.add(seed);
        while (q.length > 0) {
            const cur = q.shift();
            comp.push(cur);
            for (const e of aroAdj[cur]) {
                if (!visitedNode.has(e.to)) {
                    visitedNode.add(e.to);
                    q.push(e.to);
                }
            }
        }
        // Order by lowest degree first to prune fast
        comp.sort((a, b) => aroAdj[a].length - aroAdj[b].length);
        const targetPairs = Math.floor(comp.length / 2);
        const used = new Set();
        let bestMatches = [];
        let steps = 0;

        const search = (idx, current) => {
            if (current.length > bestMatches.length) {
                bestMatches = current.slice();
            }
            if (bestMatches.length === targetPairs || steps > 2000) return;
            steps++;

            while (idx < comp.length && used.has(comp[idx])) idx++;
            if (idx >= comp.length) return;

            const u = comp[idx];
            // Remaining unmatched count upper bound
            let rem = 0;
            for (let k = idx; k < comp.length; k++) if (!used.has(comp[k])) rem++;
            if (current.length + Math.floor(rem / 2) <= bestMatches.length) return;

            for (const e of aroAdj[u]) {
                if (used.has(e.to)) continue;
                used.add(u);
                used.add(e.to);
                current.push(e.ei);
                search(idx + 1, current);
                current.pop();
                used.delete(u);
                used.delete(e.to);
                if (bestMatches.length === targetPairs) return;
            }
            // Option to leave u unmatched if odd component
            used.add(u);
            search(idx + 1, current);
            used.delete(u);
        };

        search(0, []);
        for (const ei of bestMatches) {
            heavyBonds[ei].order = 2;
        }
    }
}

/**
 * Places `k` intermediate vertices along a circular arc from `pStart` to `pEnd`
 * on the side of `normal` such that all `k + 1` segments have exact length ~1.0.
 */
function solveUnitArcChain(pStart, pEnd, k, normal) {
    const dx = pEnd.x - pStart.x;
    const dy = pEnd.y - pStart.y;
    const d = Math.hypot(dx, dy);
    const m = k + 1; // number of unit-length edges
    const pts = [];

    if (d < 1e-4) {
        for (let j = 1; j <= k; j++) {
            const ang = (2 * Math.PI * j) / m;
            pts.push({ x: pStart.x + Math.cos(ang), y: pStart.y + Math.sin(ang) });
        }
        return pts;
    }

    const ux = dx / d;
    const uy = dy / d;

    if (d >= m - 1e-4) {
        // Chord is longer than m unit bonds -> gentle outward bow
        const bow = Math.min(0.45, d * 0.15);
        for (let j = 1; j <= k; j++) {
            const t = j / m;
            const h = Math.sin(Math.PI * t) * bow;
            pts.push({
                x: pStart.x + dx * t + normal.x * h,
                y: pStart.y + dy * t + normal.y * h,
            });
        }
        return pts;
    }

    // Solve sin(m * a) / sin(a) = d for half-step angle `a` in (0, pi / m)
    // Monotonically decreasing from `m` (at a -> 0) to `0` (at a = pi / m)
    let lo = 1e-5;
    let hi = Math.PI / m - 1e-5;
    for (let iter = 0; iter < 28; iter++) {
        const mid = (lo + hi) * 0.5;
        const val = Math.sin(m * mid) / Math.sin(mid);
        if (val > d) lo = mid;
        else hi = mid;
    }
    const alpha = (lo + hi) * 0.5;
    const radius = 0.5 / Math.sin(alpha);
    const totalAngle = 2 * m * alpha;
    // Distance from chord midpoint to circle center (negative along normal if arc < 180°, positive if > 180°)
    const apothem = radius * Math.cos(m * alpha);
    const midX = (pStart.x + pEnd.x) * 0.5;
    const midY = (pStart.y + pEnd.y) * 0.5;
    const cx = midX - normal.x * apothem;
    const cy = midY - normal.y * apothem;

    const startAng = Math.atan2(pStart.y - cy, pStart.x - cx);
    // Exact sweep direction (+1 CCW, -1 CW) so the arc travels pStart -> pEnd on the `+normal` side.
    // Works for BOTH minor arcs (totalAngle < pi) and major arcs (totalAngle >= pi).
    const cross = ux * normal.y - uy * normal.x;
    const dir = cross >= 0 ? -1 : 1;

    for (let j = 1; j <= k; j++) {
        const ang = startAng + dir * (2 * j * alpha);
        pts.push({
            x: cx + Math.cos(ang) * radius,
            y: cy + Math.sin(ang) * radius,
        });
    }
    return pts;
}

/**
 * Returns true if open segments (a,b) and (c,d) properly cross each other.
 */
function segmentsIntersect2D(a, b, c, d) {
    const eps = 1e-6;
    const orient = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    return (
        ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
        ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
    );
}

/**
 * Counts how many candidate edges cross already-placed bonds in `placedMap`.
 * Each item in `candEdges` is `{ aId, bId, pa, pb }`.
 */
function countCandidateCrossings(candEdges, placedMap, heavyAdj) {
    let crossings = 0;
    for (const [u, pu] of placedMap.entries()) {
        for (const nb of heavyAdj[u]) {
            const v = nb.to;
            if (u >= v) continue;
            const pv = placedMap.get(v);
            if (!pv) continue;
            for (const ce of candEdges) {
                if (ce.aId === u || ce.aId === v || ce.bId === u || ce.bId === v) continue;
                if (segmentsIntersect2D(ce.pa, ce.pb, pu, pv)) {
                    crossings++;
                }
            }
        }
    }
    return crossings;
}

/**
 * Evaluates minimum distance from candidate points to a map of existing 2D points.
 */
function minDistToPlaced(candidates, placedMap, ignoreSet = null) {
    let best = Infinity;
    for (const c of candidates) {
        for (const [id, p] of placedMap.entries()) {
            if (ignoreSet && ignoreSet.has(id)) continue;
            const d = Math.hypot(c.x - p.x, c.y - p.y);
            if (d < best) best = d;
        }
    }
    return best;
}

/**
 * Generates clean 2D coordinates for a connected ring system (handles fused,
 * peri-fused tricyclic/tetracyclic like ergoline/pyrene, spiro, and bridged rings).
 */
function layoutRingSystem2D(systemRingIndices, heavyRings, heavyAdj) {
    const pos = new Map(); // atomIdx -> { x, y }
    const ringCenters = [];
    const placedRings = new Set();

    // Count how many other rings in this system share an atom with each ring
    const ringNeighborCount = new Map();
    for (const ri of systemRingIndices) {
        const setA = new Set(heavyRings[ri]);
        let cnt = 0;
        for (const rj of systemRingIndices) {
            if (ri === rj) continue;
            if (heavyRings[rj].some((v) => setA.has(v))) cnt++;
        }
        ringNeighborCount.set(ri, cnt);
    }

    // Pick seed ring: most ring neighbors, then size 6, then larger
    const seedRi = [...systemRingIndices].sort((a, b) => {
        const dN = ringNeighborCount.get(b) - ringNeighborCount.get(a);
        if (dN !== 0) return dN;
        const a6 = heavyRings[a].length === 6 ? 1 : 0;
        const b6 = heavyRings[b].length === 6 ? 1 : 0;
        if (a6 !== b6) return b6 - a6;
        return heavyRings[b].length - heavyRings[a].length;
    })[0];

    // Place seed ring as regular polygon of edge length 1.0
    const seedVerts = heavyRings[seedRi];
    const seedN = seedVerts.length;
    const seedR = 0.5 / Math.sin(Math.PI / seedN);
    const seedStart = -Math.PI / 2 - Math.PI / seedN;
    for (let i = 0; i < seedN; i++) {
        const ang = seedStart + (2 * Math.PI * i) / seedN;
        pos.set(seedVerts[i], {
            x: Math.cos(ang) * seedR,
            y: Math.sin(ang) * seedR,
        });
    }
    placedRings.add(seedRi);
    ringCenters.push({ x: 0, y: 0 });

    // Iteratively attach remaining rings in the ring system
    while (placedRings.size < systemRingIndices.length) {
        // Choose unplaced ring with the most already-placed vertices
        let bestRi = -1;
        let bestPlacedCount = -1;
        for (const ri of systemRingIndices) {
            if (placedRings.has(ri)) continue;
            const cnt = heavyRings[ri].reduce((acc, v) => acc + (pos.has(v) ? 1 : 0), 0);
            if (cnt > bestPlacedCount || (cnt === bestPlacedCount && heavyRings[ri].length === 6)) {
                bestPlacedCount = cnt;
                bestRi = ri;
            }
        }
        if (bestRi === -1 || bestPlacedCount <= 0) break;

        const verts = heavyRings[bestRi];
        const n = verts.length;
        const placedIdx = [];
        for (let i = 0; i < n; i++) {
            if (pos.has(verts[i])) placedIdx.push(i);
        }

        if (placedIdx.length === 2 && ((placedIdx[1] - placedIdx[0] === 1) || (placedIdx[0] === 0 && placedIdx[1] === n - 1))) {
            // Case A: Standard fused edge (2 consecutive shared atoms)
            let i0 = placedIdx[0];
            let i1 = placedIdx[1];
            if (i0 === 0 && i1 === n - 1) {
                i0 = n - 1;
                i1 = 0;
            }
            const u = verts[i0];
            const v = verts[i1];
            const pu = pos.get(u);
            const pv = pos.get(v);
            const dx = pv.x - pu.x;
            const dy = pv.y - pu.y;
            const edgeLen = Math.hypot(dx, dy) || 1.0;
            const mx = (pu.x + pv.x) * 0.5;
            const my = (pu.y + pv.y) * 0.5;
            const nx = -dy / edgeLen;
            const ny = dx / edgeLen;
            const apothem = (edgeLen * 0.5) / Math.tan(Math.PI / n);
            const radius = (edgeLen * 0.5) / Math.sin(Math.PI / n);

            let bestScore = -Infinity;
            let bestAssign = null;
            let bestCenter = null;

            for (const side of [1, -1]) {
                const cx = mx + nx * apothem * side;
                const cy = my + ny * apothem * side;
                const angU = Math.atan2(pu.y - cy, pu.x - cx);
                const angV = Math.atan2(pv.y - cy, pv.x - cx);
                let step = angV - angU;
                while (step > Math.PI) step -= 2 * Math.PI;
                while (step < -Math.PI) step += 2 * Math.PI;
                const sign = step >= 0 ? 1 : -1;
                const delta = sign * ((2 * Math.PI) / n);

                const candMap = [];
                const candPts = [];
                const candLookup = new Map([[u, pu], [v, pv]]);
                for (let k = 0; k < n; k++) {
                    const idx = (i0 + k) % n;
                    const vid = verts[idx];
                    if (pos.has(vid)) continue;
                    const ang = angU + delta * k;
                    const pt = { x: cx + Math.cos(ang) * radius, y: cy + Math.sin(ang) * radius };
                    candMap.push([vid, pt]);
                    candPts.push(pt);
                    candLookup.set(vid, pt);
                }

                const candEdges = [];
                for (let k = 0; k < n; k++) {
                    const aId = verts[(i0 + k) % n];
                    const bId = verts[(i0 + k + 1) % n];
                    if (pos.has(aId) && pos.has(bId)) continue;
                    const pa = candLookup.get(aId) || pos.get(aId);
                    const pb = candLookup.get(bId) || pos.get(bId);
                    if (pa && pb) candEdges.push({ aId, bId, pa, pb });
                }

                const crossings = countCandidateCrossings(candEdges, pos, heavyAdj);
                const minAtomDist = minDistToPlaced(candPts, pos, new Set([u, v]));
                let minCenterDist = Infinity;
                for (const rc of ringCenters) {
                    const dc = Math.hypot(cx - rc.x, cy - rc.y);
                    if (dc < minCenterDist) minCenterDist = dc;
                }
                const score = -crossings * 50.0 + Math.min(minAtomDist, 2.5) * 3.0 + minCenterDist;
                if (score > bestScore) {
                    bestScore = score;
                    bestAssign = candMap;
                    bestCenter = { x: cx, y: cy };
                }
            }

            for (const [vid, pt] of bestAssign) pos.set(vid, pt);
            ringCenters.push(bestCenter);
        } else if (placedIdx.length === 1) {
            // Case B: Spiro junction (1 shared atom)
            const i0 = placedIdx[0];
            const u = verts[i0];
            const pu = pos.get(u);
            const R = 0.5 / Math.sin(Math.PI / n);

            // Compute outward bisector of u's already-placed neighbors
            const nbAngles = [];
            for (const nb of heavyAdj[u]) {
                const pn = pos.get(nb.to);
                if (pn) nbAngles.push(Math.atan2(pn.y - pu.y, pn.x - pu.x));
            }
            let outAng = 0;
            if (nbAngles.length > 0) {
                nbAngles.sort((a, b) => a - b);
                let bestGap = -1;
                for (let k = 0; k < nbAngles.length; k++) {
                    const a1 = nbAngles[k];
                    const a2 = k + 1 < nbAngles.length ? nbAngles[k + 1] : nbAngles[0] + 2 * Math.PI;
                    const gap = a2 - a1;
                    if (gap > bestGap) {
                        bestGap = gap;
                        outAng = a1 + gap * 0.5;
                    }
                }
            }

            const cx = pu.x + Math.cos(outAng) * R;
            const cy = pu.y + Math.sin(outAng) * R;
            const startAng = Math.atan2(pu.y - cy, pu.x - cx);
            for (let k = 1; k < n; k++) {
                const idx = (i0 + k) % n;
                const ang = startAng + (2 * Math.PI * k) / n;
                pos.set(verts[idx], {
                    x: cx + Math.cos(ang) * R,
                    y: cy + Math.sin(ang) * R,
                });
            }
            ringCenters.push({ x: cx, y: cy });
        } else {
            // Case C: Peri-fused or Bridged ring (>= 3 placed atoms, e.g. ergoline 5-ring pyrrole sharing 3 atoms!)
            // Walk around the ring and solve each unplaced gap between two placed boundary vertices
            let firstPlaced = placedIdx[0];
            let cursor = 0;
            while (cursor < n) {
                const idx = (firstPlaced + cursor) % n;
                if (pos.has(verts[idx])) {
                    cursor++;
                    continue;
                }
                const startPlacedIdx = (firstPlaced + cursor - 1 + n) % n;
                const chain = [];
                while (cursor < n && !pos.has(verts[(firstPlaced + cursor) % n])) {
                    chain.push(verts[(firstPlaced + cursor) % n]);
                    cursor++;
                }
                const endPlacedIdx = (firstPlaced + cursor) % n;
                const pStart = pos.get(verts[startPlacedIdx]);
                const pEnd = pos.get(verts[endPlacedIdx]);

                // Centroid of already-placed vertices in this ring (we want the new chain OUTSIDE it)
                let inX = 0, inY = 0;
                for (const pi of placedIdx) {
                    const pp = pos.get(verts[pi]);
                    inX += pp.x;
                    inY += pp.y;
                }
                inX /= placedIdx.length;
                inY /= placedIdx.length;

                const cdx = pEnd.x - pStart.x;
                const cdy = pEnd.y - pStart.y;
                const clen = Math.hypot(cdx, cdy) || 1.0;
                const nx = -cdy / clen;
                const ny = cdx / clen;

                const startAtom = verts[startPlacedIdx];
                const endAtom = verts[endPlacedIdx];
                const ignoreEndpoints = new Set([startAtom, endAtom]);

                let bestPts = null;
                let bestScore = -Infinity;
                for (const side of [1, -1]) {
                    const normal = { x: nx * side, y: ny * side };
                    const candPts = solveUnitArcChain(pStart, pEnd, chain.length, normal);
                    const candEdges = [];
                    let prevId = startAtom;
                    let prevPt = pStart;
                    for (let j = 0; j < chain.length; j++) {
                        candEdges.push({ aId: prevId, bId: chain[j], pa: prevPt, pb: candPts[j] });
                        prevId = chain[j];
                        prevPt = candPts[j];
                    }
                    candEdges.push({ aId: prevId, bId: endAtom, pa: prevPt, pb: pEnd });

                    const crossings = countCandidateCrossings(candEdges, pos, heavyAdj);
                    const minClear = minDistToPlaced(candPts, pos, ignoreEndpoints);
                    // Prefer expanding AWAY from already-placed interior atoms of this ring
                    let avgOutDist = 0;
                    for (const pt of candPts) avgOutDist += Math.hypot(pt.x - inX, pt.y - inY);
                    avgOutDist /= candPts.length;
                    const score = -crossings * 50.0 + Math.min(minClear, 2.5) * 3.5 + avgOutDist * 1.2;
                    if (score > bestScore) {
                        bestScore = score;
                        bestPts = candPts;
                    }
                }
                for (let j = 0; j < chain.length; j++) {
                    pos.set(chain[j], bestPts[j]);
                }
            }

            let rcx = 0, rcy = 0;
            for (const v of verts) {
                const pp = pos.get(v);
                if (pp) { rcx += pp.x; rcy += pp.y; }
            }
            ringCenters.push({ x: rcx / n, y: rcy / n });
        }

        placedRings.add(bestRi);
    }

    // Gentle 2D polish ONLY if any bond is strained or any non-bonded atoms overlap in this ring system
    const sysAtoms = [...pos.keys()];
    const sysSet = new Set(sysAtoms);
    const sysEdges = [];
    const bondedPairs = new Set();
    for (const u of sysAtoms) {
        for (const nb of heavyAdj[u]) {
            if (sysSet.has(nb.to) && u < nb.to) {
                sysEdges.push([u, nb.to]);
                bondedPairs.add(`${u}:${nb.to}`);
            }
        }
    }

    let needsPolish = false;
    for (const [u, v] of sysEdges) {
        const d = Math.hypot(pos.get(u).x - pos.get(v).x, pos.get(u).y - pos.get(v).y);
        if (Math.abs(d - 1.0) > 0.14) { needsPolish = true; break; }
    }
    if (!needsPolish) {
        for (let i = 0; i < sysAtoms.length && !needsPolish; i++) {
            for (let j = i + 1; j < sysAtoms.length; j++) {
                const u = sysAtoms[i], v = sysAtoms[j];
                const key = u < v ? `${u}:${v}` : `${v}:${u}`;
                if (bondedPairs.has(key)) continue;
                const d = Math.hypot(pos.get(u).x - pos.get(v).x, pos.get(u).y - pos.get(v).y);
                if (d < 0.72) { needsPolish = true; break; }
            }
        }
    }

    if (needsPolish) {
        for (let iter = 0; iter < 70; iter++) {
            const fx = new Map(sysAtoms.map((id) => [id, 0]));
            const fy = new Map(sysAtoms.map((id) => [id, 0]));

            // Unit bond-length springs
            for (const [u, v] of sysEdges) {
                const pu = pos.get(u), pv = pos.get(v);
                const dx = pv.x - pu.x, dy = pv.y - pu.y;
                const d = Math.hypot(dx, dy) || 1e-4;
                const f = (d - 1.0) * 0.28;
                const ux = dx / d, uy = dy / d;
                fx.set(u, fx.get(u) + ux * f);
                fy.set(u, fy.get(u) + uy * f);
                fx.set(v, fx.get(v) - ux * f);
                fy.set(v, fy.get(v) - uy * f);
            }

            // Non-bonded steric repulsion
            for (let i = 0; i < sysAtoms.length; i++) {
                for (let j = i + 1; j < sysAtoms.length; j++) {
                    const u = sysAtoms[i], v = sysAtoms[j];
                    const key = u < v ? `${u}:${v}` : `${v}:${u}`;
                    if (bondedPairs.has(key)) continue;
                    const pu = pos.get(u), pv = pos.get(v);
                    const dx = pv.x - pu.x, dy = pv.y - pu.y;
                    const d = Math.hypot(dx, dy) || 1e-4;
                    if (d < 0.95) {
                        const push = (0.95 - d) * 0.22;
                        const ux = dx / d, uy = dy / d;
                        fx.set(u, fx.get(u) - ux * push);
                        fy.set(u, fy.get(u) - uy * push);
                        fx.set(v, fx.get(v) + ux * push);
                        fy.set(v, fy.get(v) + uy * push);
                    }
                }
            }

            for (const id of sysAtoms) {
                const p = pos.get(id);
                const dx = Math.max(-0.18, Math.min(0.18, fx.get(id)));
                const dy = Math.max(-0.18, Math.min(0.18, fy.get(id)));
                p.x += dx;
                p.y += dy;
            }
        }
    }

    return pos;
}

/**
 * Picks ideal 2D outward angles for `count` unplaced children attached to `u`.
 */
function pickChildAngles2D(u, children, posMap, heavyAdj, bondOrderMap) {
    const pu = posMap.get(u);
    const placedNbs = [];
    for (const nb of heavyAdj[u]) {
        if (posMap.has(nb.to)) placedNbs.push(nb);
    }

    const m = children.length;
    if (m === 0) return [];

    // Helper: pick direction with maximum clearance from all already-placed atoms
    const scoreAngle = (ang) => {
        const tx = pu.x + Math.cos(ang);
        const ty = pu.y + Math.sin(ang);
        let minD = Infinity;
        for (const [id, p] of posMap.entries()) {
            if (id === u) continue;
            const d = Math.hypot(tx - p.x, ty - p.y);
            if (d < minD) minD = d;
        }
        return minD;
    };

    if (placedNbs.length === 0) {
        if (m === 1) return [-Math.PI / 6];
        if (m === 2) return [-Math.PI / 6, -5 * Math.PI / 6];
        if (m === 3) return [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];
        return Array.from({ length: m }, (_, i) => -Math.PI / 2 + (2 * Math.PI * i) / m);
    }

    if (placedNbs.length === 1) {
        const pNb = placedNbs[0];
        const pp = posMap.get(pNb.to);
        const backAng = Math.atan2(pp.y - pu.y, pp.x - pu.x);
        const isLinear =
            m === 1 &&
            ((pNb.order || 1) >= 3 || (bondOrderMap.get(`${Math.min(u, children[0])}:${Math.max(u, children[0])}`) || 1) >= 3);

        if (isLinear) return [backAng + Math.PI];

        if (m === 1) {
            // Classic 120° zig-zag: alternate relative to grandparent when unobstructed
            const candA = backAng + (2 * Math.PI) / 3;
            const candB = backAng - (2 * Math.PI) / 3;
            let scoreA = scoreAngle(candA);
            let scoreB = scoreAngle(candB);

            // Slight zig-zag preference if grandparent exists and both sides are clear
            let grandP = null;
            for (const gnb of heavyAdj[pNb.to]) {
                if (gnb.to !== u && posMap.has(gnb.to)) {
                    grandP = posMap.get(gnb.to);
                    break;
                }
            }
            if (grandP && Math.abs(scoreA - scoreB) < 0.25) {
                // Cross product of (pu - pp) x (grandP - pp) tells which side grandparent is on -> turn OPPOSITE!
                const vx = pu.x - pp.x, vy = pu.y - pp.y;
                const gx = grandP.x - pp.x, gy = grandP.y - pp.y;
                const crossG = vx * gy - vy * gx;
                const cAx = Math.cos(candA), cAy = Math.sin(candA);
                const crossA = vx * cAy - vy * cAx;
                if (crossG * crossA < 0) scoreA += 0.18;
                else scoreB += 0.18;
            }
            return [scoreA >= scoreB ? candA : candB];
        }

        if (m === 2) {
            return [backAng + (2 * Math.PI) / 3, backAng - (2 * Math.PI) / 3];
        }
        if (m === 3) {
            return [backAng + Math.PI / 2, backAng + Math.PI, backAng - Math.PI / 2];
        }
        return Array.from({ length: m }, (_, i) => backAng + ((i + 1) * 2 * Math.PI) / (m + 1));
    }

    // >= 2 placed neighbors (e.g. ring corner or ring junction): place inside the largest angular gap!
    const angles = placedNbs
        .map((nb) => {
            const pp = posMap.get(nb.to);
            return Math.atan2(pp.y - pu.y, pp.x - pu.x);
        })
        .sort((a, b) => a - b);

    let bestStart = angles[0];
    let bestGap = -1;
    for (let i = 0; i < angles.length; i++) {
        const a1 = angles[i];
        const a2 = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
        const gap = a2 - a1;
        if (gap > bestGap) {
            bestGap = gap;
            bestStart = a1;
        }
    }

    const out = [];
    for (let k = 0; k < m; k++) {
        out.push(bestStart + (bestGap * (k + 1)) / (m + 1));
    }
    return out;
}

/**
 * Converts a SMILES string into a clean, publication-style 2D heavy-atom graph
 * centered at (cx, cy) scaled to `bondLength` px (native 2D SDG — no 3D projection overlap).
 */
export function smilesTo2DGraph(smilesStr, { cx = 400, cy = 300, bondLength = 56 } = {}) {
    const parsed = parseSMILES(smilesStr);

    const heavyMap = new Map();
    const heavyAtoms = [];
    for (const a of parsed.atoms) {
        if (a.element === 'H') continue;
        heavyMap.set(a.id, heavyAtoms.length);
        heavyAtoms.push(a);
    }
    const N = heavyAtoms.length;
    if (N === 0) return { atoms: [], bonds: [] };

    const heavyBonds = [];
    const heavyAdj = Array.from({ length: N }, () => []);
    const bondOrderMap = new Map();
    for (const b of parsed.bonds) {
        const u = heavyMap.get(b.from);
        const v = heavyMap.get(b.to);
        if (u === undefined || v === undefined || u === v) continue;
        const isAromaticHalf = b.order === 1.5;
        const order = isAromaticHalf ? 1 : Math.max(1, Math.min(3, Math.round(b.order || 1)));
        const rec = { u, v, order, isAromaticHalf };
        heavyBonds.push(rec);
    }

    // Properly Kekulize aromatic rings (e.g. lowercase indole / benzene / ergoline)
    kekulizeHeavyBonds(parsed, heavyAtoms, heavyMap, heavyBonds);

    for (const b of heavyBonds) {
        heavyAdj[b.u].push({ to: b.v, order: b.order });
        heavyAdj[b.v].push({ to: b.u, order: b.order });
        bondOrderMap.set(`${Math.min(b.u, b.v)}:${Math.max(b.u, b.v)}`, b.order);
    }

    // Remap SSSR rings to heavy-atom indices
    const heavyRings = [];
    for (const r of parsed.rings || []) {
        const mapped = r.atoms.map((id) => heavyMap.get(id)).filter((idx) => idx !== undefined);
        if (mapped.length >= 3) heavyRings.push(mapped);
    }

    // Group rings that share >= 1 atom into connected ring systems
    const ringSystemOfAtom = new Int32Array(N).fill(-1);
    const ringSystems = []; // array of arrays of ring indices
    const ringVisited = new Uint8Array(heavyRings.length);

    for (let ri = 0; ri < heavyRings.length; ri++) {
        if (ringVisited[ri]) continue;
        const sysRings = [];
        const q = [ri];
        ringVisited[ri] = 1;
        while (q.length > 0) {
            const cur = q.shift();
            sysRings.push(cur);
            const curSet = new Set(heavyRings[cur]);
            for (let rj = 0; rj < heavyRings.length; rj++) {
                if (ringVisited[rj]) continue;
                if (heavyRings[rj].some((v) => curSet.has(v))) {
                    ringVisited[rj] = 1;
                    q.push(rj);
                }
            }
        }
        const sysId = ringSystems.length;
        ringSystems.push(sysRings);
        for (const rIdx of sysRings) {
            for (const atomIdx of heavyRings[rIdx]) {
                ringSystemOfAtom[atomIdx] = sysId;
            }
        }
    }

    // Precompute local 2D layout for every ring system
    const ringSystemLayouts = ringSystems.map((sysRings) =>
        layoutRingSystem2D(sysRings, heavyRings, heavyAdj)
    );

    // Split heavy atoms into connected molecular components (handles salts / fragments)
    const compVisited = new Uint8Array(N);
    const components = [];
    for (let i = 0; i < N; i++) {
        if (compVisited[i]) continue;
        const comp = [];
        const q = [i];
        compVisited[i] = 1;
        while (q.length > 0) {
            const cur = q.shift();
            comp.push(cur);
            for (const nb of heavyAdj[cur]) {
                if (!compVisited[nb.to]) {
                    compVisited[nb.to] = 1;
                    q.push(nb.to);
                }
            }
        }
        components.push(comp);
    }

    // Compute subtree sizes to help order substituent placement cleanly
    const finalCoords = Array.from({ length: N }, () => ({ x: 0, y: 0 }));
    const compLayouts = [];

    for (const comp of components) {
        const compSet = new Set(comp);
        const posMap = new Map();
        const placedSys = new Set();

        // Pick root: largest ring system in this component, else highest-degree / terminal atom
        let bestSys = -1;
        let bestSysSize = 0;
        for (const u of comp) {
            const sid = ringSystemOfAtom[u];
            if (sid >= 0 && ringSystemLayouts[sid].size > bestSysSize) {
                bestSysSize = ringSystemLayouts[sid].size;
                bestSys = sid;
            }
        }

        const queue = [];
        if (bestSys >= 0) {
            const layout = ringSystemLayouts[bestSys];
            for (const [aid, pt] of layout.entries()) {
                posMap.set(aid, { x: pt.x, y: pt.y });
                queue.push(aid);
            }
            placedSys.add(bestSys);
        } else {
            // Acyclic component: start from a terminal atom of a longest path for clean horizontal zig-zag
            let root = comp[0];
            for (const u of comp) {
                if (heavyAdj[u].length === 1) { root = u; break; }
            }
            posMap.set(root, { x: 0, y: 0 });
            queue.push(root);
        }

        // BFS outward to attach all substituents and secondary ring systems
        while (queue.length > 0) {
            const u = queue.shift();
            const unplaced = heavyAdj[u]
                .map((nb) => nb.to)
                .filter((v) => compSet.has(v) && !posMap.has(v));
            if (unplaced.length === 0) continue;

            // Place heavier / ring-attached children first
            unplaced.sort((a, b) => {
                const ar = ringSystemOfAtom[a] >= 0 ? 10 : heavyAdj[a].length;
                const br = ringSystemOfAtom[b] >= 0 ? 10 : heavyAdj[b].length;
                return br - ar;
            });

            const pu = posMap.get(u);
            const angles = pickChildAngles2D(u, unplaced, posMap, heavyAdj, bondOrderMap);

            for (let k = 0; k < unplaced.length; k++) {
                const v = unplaced[k];
                if (posMap.has(v)) continue;
                const targetAng = angles[k];
                const vx = pu.x + Math.cos(targetAng);
                const vy = pu.y + Math.sin(targetAng);
                const sid = ringSystemOfAtom[v];

                if (sid >= 0 && !placedSys.has(sid)) {
                    // Attach entire secondary ring system cleanly along `targetAng`
                    const local = ringSystemLayouts[sid];
                    const pvLocal = local.get(v);

                    // Compute inward direction from v toward its ring neighbors in local coords
                    let inX = 0, inY = 0;
                    for (const nb of heavyAdj[v]) {
                        const pn = local.get(nb.to);
                        if (pn) {
                            inX += pn.x - pvLocal.x;
                            inY += pn.y - pvLocal.y;
                        }
                    }
                    const localDir = Math.hypot(inX, inY) > 1e-4 ? Math.atan2(inY, inX) : 0;

                    // Try both unflipped and mirrored across bond axis; pick maximum clearance
                    let bestMapped = null;
                    let bestScore = -Infinity;
                    for (const flip of [1, -1]) {
                        const rot = targetAng - localDir * flip;
                        const cosR = Math.cos(rot);
                        const sinR = Math.sin(rot);
                        const mapped = [];
                        const pts = [];
                        for (const [aid, pt] of local.entries()) {
                            const lx = pt.x - pvLocal.x;
                            const ly = (pt.y - pvLocal.y) * flip;
                            const wx = vx + lx * cosR - ly * sinR;
                            const wy = vy + lx * sinR + ly * cosR;
                            mapped.push([aid, { x: wx, y: wy }]);
                            pts.push({ x: wx, y: wy });
                        }
                        const score = minDistToPlaced(pts, posMap);
                        if (score > bestScore) {
                            bestScore = score;
                            bestMapped = mapped;
                        }
                    }

                    for (const [aid, pt] of bestMapped) {
                        posMap.set(aid, pt);
                        queue.push(aid);
                    }
                    placedSys.add(sid);
                } else {
                    posMap.set(v, { x: vx, y: vy });
                    queue.push(v);
                }
            }
        }

        // Targeted 2D non-bonded overlap polish (only activates if crowded branches collide)
        const compEdges = [];
        const bondedPairs = new Set();
        for (const u of comp) {
            for (const nb of heavyAdj[u]) {
                if (compSet.has(nb.to) && u < nb.to) {
                    compEdges.push([u, nb.to]);
                    bondedPairs.add(`${u}:${nb.to}`);
                }
            }
        }

        let hasOverlap = false;
        for (let i = 0; i < comp.length && !hasOverlap; i++) {
            for (let j = i + 1; j < comp.length; j++) {
                const u = comp[i], v = comp[j];
                const key = u < v ? `${u}:${v}` : `${v}:${u}`;
                if (bondedPairs.has(key)) continue;
                const d = Math.hypot(posMap.get(u).x - posMap.get(v).x, posMap.get(u).y - posMap.get(v).y);
                if (d < 0.68) { hasOverlap = true; break; }
            }
        }

        if (hasOverlap) {
            for (let iter = 0; iter < 55; iter++) {
                const fx = new Map(comp.map((id) => [id, 0]));
                const fy = new Map(comp.map((id) => [id, 0]));
                for (const [u, v] of compEdges) {
                    const pu = posMap.get(u), pv = posMap.get(v);
                    const dx = pv.x - pu.x, dy = pv.y - pu.y;
                    const d = Math.hypot(dx, dy) || 1e-4;
                    const f = (d - 1.0) * 0.25;
                    fx.set(u, fx.get(u) + (dx / d) * f);
                    fy.set(u, fy.get(u) + (dy / d) * f);
                    fx.set(v, fx.get(v) - (dx / d) * f);
                    fy.set(v, fy.get(v) - (dy / d) * f);
                }
                for (let i = 0; i < comp.length; i++) {
                    for (let j = i + 1; j < comp.length; j++) {
                        const u = comp[i], v = comp[j];
                        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
                        if (bondedPairs.has(key)) continue;
                        const pu = posMap.get(u), pv = posMap.get(v);
                        const dx = pv.x - pu.x, dy = pv.y - pu.y;
                        const d = Math.hypot(dx, dy) || 1e-4;
                        if (d < 0.88) {
                            const push = (0.88 - d) * 0.24;
                            fx.set(u, fx.get(u) - (dx / d) * push);
                            fy.set(u, fy.get(u) - (dy / d) * push);
                            fx.set(v, fx.get(v) + (dx / d) * push);
                            fy.set(v, fy.get(v) + (dy / d) * push);
                        }
                    }
                }
                for (const id of comp) {
                    const p = posMap.get(id);
                    p.x += Math.max(-0.16, Math.min(0.16, fx.get(id)));
                    p.y += Math.max(-0.16, Math.min(0.16, fy.get(id)));
                }
            }
        }

        // Align component's longest principal axis horizontally (classic textbook depiction)
        if (comp.length >= 3) {
            let mx = 0, my = 0;
            for (const id of comp) { mx += posMap.get(id).x; my += posMap.get(id).y; }
            mx /= comp.length;
            my /= comp.length;
            let sxx = 0, syy = 0, sxy = 0;
            for (const id of comp) {
                const dx = posMap.get(id).x - mx;
                const dy = posMap.get(id).y - my;
                sxx += dx * dx;
                syy += dy * dy;
                sxy += dx * dy;
            }
            const principalAng = 0.5 * Math.atan2(2 * sxy, sxx - syy);
            // Snap rotation to nearest 30° if molecule has rings so hexagons keep crisp vertical/horizontal edges
            const targetRot = bestSys >= 0
                ? Math.round(-principalAng / (Math.PI / 6)) * (Math.PI / 6)
                : -principalAng;
            const cR = Math.cos(targetRot);
            const sR = Math.sin(targetRot);
            for (const id of comp) {
                const p = posMap.get(id);
                const dx = p.x - mx;
                const dy = p.y - my;
                p.x = dx * cR - dy * sR;
                p.y = dx * sR + dy * cR;
            }
        }

        // Compute component bounding box
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const id of comp) {
            const p = posMap.get(id);
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        compLayouts.push({ comp, posMap, minX, maxX, minY, maxY });
    }

    // Pack disconnected components side-by-side (largest first) and center at (cx, cy)
    compLayouts.sort((a, b) => b.comp.length - a.comp.length);
    let cursorX = 0;
    const gap = 1.9;
    let totalMinX = Infinity, totalMaxX = -Infinity, totalMinY = Infinity, totalMaxY = -Infinity;

    for (const cl of compLayouts) {
        const shiftX = cursorX - cl.minX;
        const shiftY = -(cl.minY + cl.maxY) * 0.5;
        for (const id of cl.comp) {
            const p = cl.posMap.get(id);
            const fx = p.x + shiftX;
            const fy = p.y + shiftY;
            finalCoords[id] = { x: fx, y: fy };
            if (fx < totalMinX) totalMinX = fx;
            if (fx > totalMaxX) totalMaxX = fx;
            if (fy < totalMinY) totalMinY = fy;
            if (fy > totalMaxY) totalMaxY = fy;
        }
        cursorX += (cl.maxX - cl.minX) + gap;
    }

    const midX = (totalMinX + totalMaxX) * 0.5;
    const midY = (totalMinY + totalMaxY) * 0.5;

    const atoms = heavyAtoms.map((a, idx) => ({
        id: idx + 1,
        x: cx + (finalCoords[idx].x - midX) * bondLength,
        y: cy + (finalCoords[idx].y - midY) * bondLength,
        element: a.element,
        charge: a.charge || 0,
    }));

    const bonds = heavyBonds.map((b) => ({
        from: b.u + 1,
        to: b.v + 1,
        order: b.order,
    }));

    return { atoms, bonds };
}
