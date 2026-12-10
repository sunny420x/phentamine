/**
 * layout3d.js
 * Pure JavaScript 3D conformer generator & UFF-inspired molecular mechanics optimizer.
 * Pipeline:
 * 1. Ring-aware & VSEPR-guided 3D initial placement (fused rings, chair cyclohexane, staggered chains)
 * 2. Deterministic VSEPR hydrogen placement
 * 3. FIRE (Fast Inertial Relaxation Engine) force-field optimization:
 *    - Bond stretching
 *    - Angle bending
 *    - Out-of-plane planarity for sp2 centers
 *    - Aromatic & double-bond planarity torsions
 *    - Gentle sp3-sp3 staggered torsions
 *    - Non-bonded Van der Waals steric repulsion
 * 4. Multi-fragment packing & proper-rotation PCA alignment
 */

import { getElementData, getIdealBondLength } from './chemistry.js';

// --- Fast 3D Vector Utilities ---

function vAdd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vScale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vCross(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}
function vLenSq(a) { return a[0] * a[0] + a[1] * a[1] + a[2] * a[2]; }
function vLen(a) { return Math.sqrt(vLenSq(a)); }
function vNorm(a) {
    const l = vLen(a);
    return l > 1e-10 ? [a[0] / l, a[1] / l, a[2] / l] : [1, 0, 0];
}
function vDistSq(a, b) {
    const dx = a[0] - b[0];
    const dy = a[1] - b[1];
    const dz = a[2] - b[2];
    return dx * dx + dy * dy + dz * dz;
}

/**
 * Returns a unit vector perpendicular to v.
 */
function anyPerpendicular(v) {
    const n = vNorm(v);
    const ref = Math.abs(n[0]) < 0.85 ? [1, 0, 0] : [0, 1, 0];
    return vNorm(vCross(n, ref));
}

/**
 * Generates candidate unit bond directions for `needed` unplaced neighbors around an atom
 * with given hybridization and already-placed unit bond vectors `existingDirs`.
 */
function generateVSEPRDirections(hybridization, existingDirs, needed, refVec = null) {
    if (needed <= 0) return [];
    const k = existingDirs.length;
    const TET_ANGLE = 109.4712206 * (Math.PI / 180);
    const SIN_TET = Math.sin(TET_ANGLE); // ~0.9428
    const COS_TET = Math.cos(TET_ANGLE); // -1/3

    // Case 0: no existing neighbors
    if (k === 0) {
        if (hybridization === 'sp') {
            return [[1, 0, 0], [-1, 0, 0]].slice(0, needed);
        }
        if (hybridization === 'sp2') {
            return [
                [1, 0, 0],
                [-0.5, Math.sqrt(3) / 2, 0],
                [-0.5, -Math.sqrt(3) / 2, 0],
            ].slice(0, needed);
        }
        if (hybridization === 'sp3d') {
            return [
                [0, 0, 1], [0, 0, -1],
                [1, 0, 0], [-0.5, Math.sqrt(3) / 2, 0], [-0.5, -Math.sqrt(3) / 2, 0],
            ].slice(0, needed);
        }
        if (hybridization === 'sp3d2') {
            return [
                [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
            ].slice(0, needed);
        }
        // Tetrahedral
        const s = 1 / Math.sqrt(3);
        return [
            [s, s, s],
            [s, -s, -s],
            [-s, s, -s],
            [-s, -s, s],
        ].slice(0, needed);
    }

    // Case 1: 1 existing neighbor direction d0
    if (k === 1) {
        const d0 = vNorm(existingDirs[0]);
        // Build orthonormal basis (u, v, d0) where u lies along projection of refVec perpendicular to d0
        let u;
        if (refVec) {
            const proj = vSub(refVec, vScale(d0, vDot(refVec, d0)));
            u = vLen(proj) > 1e-4 ? vNorm(proj) : anyPerpendicular(d0);
        } else {
            u = anyPerpendicular(d0);
        }
        const v = vNorm(vCross(d0, u));

        if (hybridization === 'sp') {
            return [vScale(d0, -1)];
        }
        if (hybridization === 'sp2') {
            // 120 degrees from d0 in the (d0, u) plane, starting trans (-u) to refVec
            const c = -0.5;
            const s = Math.sqrt(3) / 2;
            const dir1 = vAdd(vScale(d0, c), vScale(u, -s));
            const dir2 = vAdd(vScale(d0, c), vScale(u, s));
            return [vNorm(dir1), vNorm(dir2)].slice(0, needed);
        }
        // sp3 (or higher fallback): cone at 109.47° from d0, trans (-u) first, then ±120°
        const dirs = [];
        const baseAzimuth = Math.PI; // trans to u (refVec)
        const count = Math.max(needed, 3);
        for (let m = 0; m < needed; m++) {
            const az = baseAzimuth + (m * 2 * Math.PI) / count;
            const radial = vAdd(vScale(u, Math.cos(az)), vScale(v, Math.sin(az)));
            const dir = vAdd(vScale(d0, COS_TET), vScale(radial, SIN_TET));
            dirs.push(vNorm(dir));
        }
        return dirs;
    }

    // Case 2: 2 existing neighbor directions d0, d1
    if (k === 2) {
        const d0 = vNorm(existingDirs[0]);
        const d1 = vNorm(existingDirs[1]);
        let bisector = vAdd(d0, d1);
        let out;
        if (vLen(bisector) > 1e-4) {
            out = vNorm(vScale(bisector, -1));
        } else {
            out = anyPerpendicular(d0);
        }
        let normal = vCross(d0, d1);
        normal = vLen(normal) > 1e-4 ? vNorm(normal) : anyPerpendicular(out);

        if (hybridization === 'sp2' || needed === 1 && hybridization === 'sp2') {
            return [out];
        }
        // sp3: two remaining tetrahedral directions in (out, normal) plane at ±54.735°
        const halfTet = 54.7356103 * (Math.PI / 180);
        const c = Math.cos(halfTet);
        const s = Math.sin(halfTet);
        const dir1 = vNorm(vAdd(vScale(out, c), vScale(normal, s)));
        const dir2 = vNorm(vAdd(vScale(out, c), vScale(normal, -s)));
        return [dir1, dir2].slice(0, needed);
    }

    // Case 3: 3 existing neighbor directions
    if (k === 3) {
        const sum = vAdd(vAdd(vNorm(existingDirs[0]), vNorm(existingDirs[1])), vNorm(existingDirs[2]));
        let dir;
        if (vLen(sum) > 1e-4) {
            dir = vNorm(vScale(sum, -1));
        } else {
            // Nearly planar existing 3 bonds -> go perpendicular
            const n = vCross(vSub(existingDirs[1], existingDirs[0]), vSub(existingDirs[2], existingDirs[0]));
            dir = vLen(n) > 1e-4 ? vNorm(n) : [0, 0, 1];
        }
        if (needed === 1) return [dir];
        return [dir, vScale(dir, -1)].slice(0, needed);
    }

    // Case 4+: distribute away from average of existing directions
    const results = [];
    const current = [...existingDirs];
    for (let m = 0; m < needed; m++) {
        // Pick point on Fibonacci sphere farthest from current directions
        let bestDir = [0, 0, 1];
        let bestMinDot = Infinity;
        const samples = 48;
        const golden = Math.PI * (3 - Math.sqrt(5));
        for (let s = 0; s < samples; s++) {
            const y = 1 - (s / (samples - 1)) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = golden * s;
            const cand = [Math.cos(theta) * r, y, Math.sin(theta) * r];
            let maxDot = -Infinity;
            for (const ex of current) {
                const d = vDot(cand, ex);
                if (d > maxDot) maxDot = d;
            }
            if (maxDot < bestMinDot) {
                bestMinDot = maxDot;
                bestDir = cand;
            }
        }
        results.push(bestDir);
        current.push(bestDir);
    }
    return results;
}

/**
 * Evaluates a candidate placement position for steric clearance against all already placed atoms.
 */
function minClearanceSq(candPos, placedIndices, pos, ignoreIdx) {
    let minD2 = Infinity;
    for (const idx of placedIndices) {
        if (idx === ignoreIdx) continue;
        const d2 = vDistSq(candPos, pos[idx]);
        if (d2 < minD2) minD2 = d2;
    }
    return minD2;
}

/**
 * Computes initial 3D coordinates for a single connected component of heavy atoms + H.
 */
function buildComponentInitial3D(molecule, compHeavyAtoms, pos, placed) {
    const { atoms, adj, rings } = molecule;
    const compSet = new Set(compHeavyAtoms);
    const placedList = [];

    const markPlaced = (idx, p) => {
        pos[idx] = [p[0], p[1], p[2]];
        if (!placed[idx]) {
            placed[idx] = 1;
            placedList.push(idx);
        }
    };

    // Component rings
    const compRings = rings.filter((r) => r.atoms.every((ai) => compSet.has(ai)));
    const ringPlaced = new Set();

    // Helper: place an initial standalone ring in XY plane (with chair/envelope pucker if saturated)
    const placeStandaloneRing = (ring) => {
        const n = ring.size;
        let avgLen = 0;
        for (let k = 0; k < n; k++) {
            const u = ring.atoms[k];
            const v = ring.atoms[(k + 1) % n];
            const nb = adj[u].find((e) => e.to === v);
            avgLen += getIdealBondLength(atoms[u].element, atoms[v].element, nb ? nb.bond.order : 1);
        }
        avgLen /= n;
        const radius = avgLen / (2 * Math.sin(Math.PI / n));

        const allSp3 = !ring.isAromatic && ring.atoms.every((ai) => atoms[ai].hybridization === 'sp3');
        for (let k = 0; k < n; k++) {
            const angle = (2 * Math.PI * k) / n;
            let z = 0;
            if (allSp3 && n === 6) {
                z = k % 2 === 0 ? 0.26 : -0.26; // Classic chair conformation
            } else if (allSp3 && n === 5) {
                z = k === 0 ? 0.28 : -0.07; // Envelope conformation
            } else if (!ring.isAromatic && n >= 7) {
                z = (k % 2 === 0 ? 0.25 : -0.25);
            }
            markPlaced(ring.atoms[k], [radius * Math.cos(angle), radius * Math.sin(angle), z]);
        }
        ringPlaced.add(ring.id);
    };

    // Helper: try placing a ring that shares >= 1 atom with already placed atoms
    const tryPlaceAttachedRing = (ring) => {
        const n = ring.size;
        const placedInRing = [];
        for (let k = 0; k < n; k++) {
            if (placed[ring.atoms[k]]) placedInRing.push(k);
        }
        if (placedInRing.length === 0) return false;
        if (placedInRing.length === n) {
            ringPlaced.add(ring.id);
            return true;
        }

        // Case A: fused ring sharing an edge (two consecutive vertices aIdx -> bIdx in ring)
        let edgeStart = -1;
        for (let k = 0; k < n; k++) {
            if (placed[ring.atoms[k]] && placed[ring.atoms[(k + 1) % n]]) {
                edgeStart = k;
                break;
            }
        }

        if (edgeStart !== -1) {
            const a = ring.atoms[edgeStart];
            const b = ring.atoms[(edgeStart + 1) % n];
            const pA = pos[a];
            const pB = pos[b];
            const edgeVec = vSub(pB, pA);
            const edgeLen = Math.max(1.1, vLen(edgeVec));
            const edgeDir = vNorm(edgeVec);
            const mid = vScale(vAdd(pA, pB), 0.5);

            // Find centroid of already-placed neighbors of a and b (excluding each other)
            let neighborSum = [0, 0, 0];
            let neighborCount = 0;
            const planePts = [];
            for (const endIdx of [a, b]) {
                for (const nb of adj[endIdx]) {
                    if (nb.to !== a && nb.to !== b && placed[nb.to] && atoms[nb.to].element !== 'H') {
                        neighborSum = vAdd(neighborSum, pos[nb.to]);
                        neighborCount++;
                        planePts.push(pos[nb.to]);
                    }
                }
            }

            // Compute ring plane normal & outward perpendicular vector
            let outDir;
            if (neighborCount > 0) {
                const nbCentroid = vScale(neighborSum, 1 / neighborCount);
                const toCentroid = vSub(nbCentroid, mid);
                // Project out component along edgeDir, then negate to point OUTWARD
                const perp = vSub(toCentroid, vScale(edgeDir, vDot(toCentroid, edgeDir)));
                outDir = vLen(perp) > 1e-4 ? vNorm(vScale(perp, -1)) : anyPerpendicular(edgeDir);
            } else {
                outDir = anyPerpendicular(edgeDir);
            }

            const normal = vNorm(vCross(edgeDir, outDir));
            const apothem = edgeLen / (2 * Math.tan(Math.PI / n));
            const radius = edgeLen / (2 * Math.sin(Math.PI / n));
            const center = vAdd(mid, vScale(outDir, apothem));

            // Determine angular orientation from center -> pA and center -> pB
            const rA = vNorm(vSub(pA, center));
            const rB = vNorm(vSub(pB, center));
            // Orthonormal basis in ring plane: e1 = rA, e2 perpendicular toward rB
            const e1 = rA;
            const projB = vSub(rB, vScale(e1, vDot(rB, e1)));
            const e2 = vLen(projB) > 1e-4 ? vNorm(projB) : vNorm(vCross(normal, e1));
            const stepAngle = (2 * Math.PI) / n;
            const allSp3 = !ring.isAromatic && ring.atoms.every((ai) => atoms[ai].hybridization === 'sp3');

            for (let offset = 2; offset < n; offset++) {
                const k = (edgeStart + offset) % n;
                const atomIdx = ring.atoms[k];
                if (placed[atomIdx]) continue;
                const angle = offset * stepAngle;
                let p = vAdd(center, vAdd(vScale(e1, radius * Math.cos(angle)), vScale(e2, radius * Math.sin(angle))));
                if (allSp3 && n === 6) {
                    const pucker = offset % 2 === 0 ? 0.25 : -0.25;
                    p = vAdd(p, vScale(normal, pucker));
                }
                markPlaced(atomIdx, p);
            }
            ringPlaced.add(ring.id);
            return true;
        }

        // Case B: spiro ring sharing 1 vertex
        const anchorK = placedInRing[0];
        const anchor = ring.atoms[anchorK];
        const existingDirs = adj[anchor]
            .filter((e) => placed[e.to] && atoms[e.to].element !== 'H')
            .map((e) => vNorm(vSub(pos[e.to], pos[anchor])));

        let outDir;
        let ringNormal;
        if (existingDirs.length >= 2) {
            const sum = existingDirs.reduce((acc, d) => vAdd(acc, d), [0, 0, 0]);
            outDir = vLen(sum) > 1e-4 ? vNorm(vScale(sum, -1)) : anyPerpendicular(existingDirs[0]);
            // Spiro ring plane is perpendicular to the existing ring's plane!
            const exNorm = vCross(existingDirs[0], existingDirs[1]);
            ringNormal = vLen(exNorm) > 1e-4 ? vNorm(vCross(outDir, vNorm(exNorm))) : anyPerpendicular(outDir);
        } else if (existingDirs.length === 1) {
            outDir = vScale(existingDirs[0], -1);
            ringNormal = anyPerpendicular(outDir);
        } else {
            outDir = [1, 0, 0];
            ringNormal = [0, 0, 1];
        }

        let avgLen = 1.48;
        const radius = avgLen / (2 * Math.sin(Math.PI / n));
        const center = vAdd(pos[anchor], vScale(outDir, radius));
        const e1 = vScale(outDir, -1); // center -> anchor
        const e2 = vNorm(vCross(ringNormal, e1));
        const stepAngle = (2 * Math.PI) / n;
        const allSp3 = !ring.isAromatic && ring.atoms.every((ai) => atoms[ai].hybridization === 'sp3');

        for (let offset = 1; offset < n; offset++) {
            const k = (anchorK + offset) % n;
            const atomIdx = ring.atoms[k];
            if (placed[atomIdx]) continue;
            const angle = offset * stepAngle;
            let p = vAdd(center, vAdd(vScale(e1, radius * Math.cos(angle)), vScale(e2, radius * Math.sin(angle))));
            if (allSp3 && n === 6) {
                p = vAdd(p, vScale(ringNormal, offset % 2 === 0 ? 0.25 : -0.25));
            }
            markPlaced(atomIdx, p);
        }
        ringPlaced.add(ring.id);
        return true;
    };

    // Step 1: Seed placement — prefer largest aromatic ring, then largest ring, else highest-degree heavy atom
    if (compRings.length > 0) {
        const sortedRings = [...compRings].sort((a, b) => {
            if (a.isAromatic !== b.isAromatic) return a.isAromatic ? -1 : 1;
            return b.size - a.size;
        });
        placeStandaloneRing(sortedRings[0]);
    } else {
        let seed = compHeavyAtoms[0];
        let bestDeg = -1;
        for (const ai of compHeavyAtoms) {
            const deg = adj[ai].filter((e) => atoms[e.to].element !== 'H').length;
            if (deg > bestDeg) {
                bestDeg = deg;
                seed = ai;
            }
        }
        markPlaced(seed, [0, 0, 0]);
    }

    // Step 2: Expand outward via rings first, then acyclic BFS
    let progress = true;
    while (progress) {
        progress = false;

        // First place any fused/spiro rings touching already-placed atoms
        let ringChanged = true;
        while (ringChanged) {
            ringChanged = false;
            for (const ring of compRings) {
                if (ringPlaced.has(ring.id)) continue;
                if (tryPlaceAttachedRing(ring)) {
                    ringChanged = true;
                    progress = true;
                }
            }
        }

        // Next expand one frontier layer of unplaced heavy atoms
        const frontier = [];
        for (const pIdx of placedList) {
            const unplacedNeighbors = adj[pIdx].filter(
                (e) => !placed[e.to] && compSet.has(e.to)
            );
            if (unplacedNeighbors.length > 0) {
                frontier.push({ pIdx, unplacedNeighbors });
            }
        }

        if (frontier.length === 0) break;

        // Prefer expanding from atoms with highest connectivity or aromaticity first
        const { pIdx, unplacedNeighbors } = frontier[0];
        const pAtom = atoms[pIdx];
        const existingHeavy = adj[pIdx].filter((e) => placed[e.to] && atoms[e.to].element !== 'H');
        const existingDirs = existingHeavy.map((e) => vNorm(vSub(pos[e.to], pos[pIdx])));

        // Compute dihedral reference vector from parent's neighbors (for staggered trans chains!)
        let refVec = null;
        if (existingHeavy.length === 1) {
            const gpIdx = existingHeavy[0].to;
            for (const gpNb of adj[gpIdx]) {
                if (gpNb.to !== pIdx && placed[gpNb.to] && atoms[gpNb.to].element !== 'H') {
                    refVec = vSub(pos[gpNb.to], pos[gpIdx]);
                    break;
                }
            }
        }

        const dirs = generateVSEPRDirections(
            pAtom.hybridization,
            existingDirs,
            unplacedNeighbors.length,
            refVec
        );

        // If 1 unplaced child on a single bond (sp3/sp2), check rotated candidates to avoid steric clashes
        if (unplacedNeighbors.length === 1 && existingHeavy.length === 1 && dirs.length > 0) {
            const childEdge = unplacedNeighbors[0];
            const bondLen = getIdealBondLength(pAtom.element, atoms[childEdge.to].element, childEdge.bond.order);
            const d0 = existingDirs[0];
            let bestPos = vAdd(pos[pIdx], vScale(dirs[0], bondLen));
            let bestClear = minClearanceSq(bestPos, placedList, pos, pIdx);

            // Try 3 staggered rotations (0°, 120°, 240°) around d0 if there's any clash
            if (bestClear < 4.0 && childEdge.bond.order === 1) {
                const baseDir = dirs[0];
                const perp1 = vNorm(vSub(baseDir, vScale(d0, vDot(baseDir, d0))));
                const perp2 = vNorm(vCross(d0, perp1));
                const axial = vDot(baseDir, d0);
                const radial = Math.sqrt(Math.max(0, 1 - axial * axial));

                for (const rotDeg of [120, 240, 60, 180, 300]) {
                    const rad = (rotDeg * Math.PI) / 180;
                    const candDir = vAdd(
                        vScale(d0, axial),
                        vScale(vAdd(vScale(perp1, Math.cos(rad)), vScale(perp2, Math.sin(rad))), radial)
                    );
                    const candPos = vAdd(pos[pIdx], vScale(vNorm(candDir), bondLen));
                    const cl = minClearanceSq(candPos, placedList, pos, pIdx);
                    if (cl > bestClear) {
                        bestClear = cl;
                        bestPos = candPos;
                    }
                }
            }
            markPlaced(childEdge.to, bestPos);
            progress = true;
        } else {
            unplacedNeighbors.forEach((childEdge, idx) => {
                const dir = dirs[idx] || [1, 0, 0];
                const bondLen = getIdealBondLength(pAtom.element, atoms[childEdge.to].element, childEdge.bond.order);
                markPlaced(childEdge.to, vAdd(pos[pIdx], vScale(dir, bondLen)));
            });
            progress = true;
        }
    }

    // Step 3: Place all hydrogens attached to heavy atoms in this component
    for (const pIdx of compHeavyAtoms) {
        const hNeighbors = adj[pIdx].filter((e) => !placed[e.to] && atoms[e.to].element === 'H');
        if (hNeighbors.length === 0) continue;

        const pAtom = atoms[pIdx];
        const existingDirs = adj[pIdx]
            .filter((e) => placed[e.to])
            .map((e) => vNorm(vSub(pos[e.to], pos[pIdx])));

        // Dihedral reference for staggered CH3 / NH2 / OH
        let refVec = null;
        if (existingDirs.length === 1) {
            const gpEdge = adj[pIdx].find((e) => placed[e.to]);
            if (gpEdge) {
                for (const gpNb of adj[gpEdge.to]) {
                    if (gpNb.to !== pIdx && placed[gpNb.to]) {
                        refVec = vSub(pos[gpNb.to], pos[gpEdge.to]);
                        break;
                    }
                }
            }
        }

        const dirs = generateVSEPRDirections(pAtom.hybridization, existingDirs, hNeighbors.length, refVec);
        hNeighbors.forEach((hEdge, idx) => {
            const dir = dirs[idx] || [0, 0, 1];
            const bondLen = getIdealBondLength(pAtom.element, 'H', 1);
            markPlaced(hEdge.to, vAdd(pos[pIdx], vScale(dir, bondLen)));
        });
    }

    // Step 4: Tiny deterministic 3D symmetry breaking for sp3 atoms if molecule is accidentally completely flat in Z
    const hasSp3 = compHeavyAtoms.some((ai) => atoms[ai].hybridization === 'sp3');
    if (hasSp3) {
        let maxZ = 0;
        for (const ai of placedList) {
            maxZ = Math.max(maxZ, Math.abs(pos[ai][2]));
        }
        if (maxZ < 0.05) {
            for (const ai of placedList) {
                if (atoms[ai].hybridization === 'sp3' || atoms[ai].element === 'H') {
                    // Deterministic pseudo-random z-nudge
                    const nudge = Math.sin(ai * 12.9898 + 1.23) * 0.15;
                    pos[ai][2] += nudge;
                }
            }
        }
    }
}

/**
 * Computes all-pairs shortest topological graph distance (capped at 4) for non-bonded exclusions.
 */
function computeGraphDistances(n, adj) {
    const dist = new Uint8Array(n * n).fill(4);
    const queue = new Int32Array(n);

    for (let src = 0; src < n; src++) {
        dist[src * n + src] = 0;
        let head = 0;
        let tail = 0;
        queue[tail++] = src;
        while (head < tail) {
            const u = queue[head++];
            const du = dist[src * n + u];
            if (du >= 3) continue;
            for (const e of adj[u]) {
                const v = e.to;
                if (dist[src * n + v] > du + 1) {
                    dist[src * n + v] = du + 1;
                    queue[tail++] = v;
                }
            }
        }
    }
    return dist;
}

/**
 * Ideal bond angle (radians) for triplet i - j - k.
 */
function getIdealAngleRad(molecule, i, j, k) {
    const atomJ = molecule.atoms[j];

    // Check if i, j, k all belong to the same small ring
    if (atomJ.ringIds.length > 0 && molecule.atoms[i].ringIds.length > 0 && molecule.atoms[k].ringIds.length > 0) {
        let smallestShared = Infinity;
        for (const rId of atomJ.ringIds) {
            const r = molecule.rings[rId];
            if (r.atoms.includes(i) && r.atoms.includes(k)) {
                if (r.size < smallestShared) smallestShared = r.size;
            }
        }
        if (smallestShared === 3) return (60 * Math.PI) / 180;
        if (smallestShared === 4) return (90 * Math.PI) / 180;
        if (smallestShared === 5) return (108 * Math.PI) / 180;
        if (smallestShared === 6 && molecule.rings.some((r) => r.isAromatic && r.atoms.includes(i) && r.atoms.includes(j) && r.atoms.includes(k))) {
            return (120 * Math.PI) / 180;
        }
    }

    if (atomJ.hybridization === 'sp') return Math.PI;
    if (atomJ.hybridization === 'sp2') return (120 * Math.PI) / 180;
    if (atomJ.hybridization === 'sp3d' || atomJ.hybridization === 'sp3d2') return (90 * Math.PI) / 180;

    // sp3 lone-pair adjustments
    if (atomJ.element === 'O' && molecule.adj[j].length === 2) return (104.5 * Math.PI) / 180;
    if (atomJ.element === 'S' && molecule.adj[j].length === 2) return (98.0 * Math.PI) / 180;
    if (atomJ.element === 'N' && molecule.adj[j].length === 3 && atomJ.charge === 0) return (107.0 * Math.PI) / 180;
    return (109.4712 * Math.PI) / 180;
}

/**
 * Optimizes 3D coordinates using FIRE (Fast Inertial Relaxation Engine) with UFF-like force field.
 */
function optimizeForceField(molecule, pos, componentAtoms) {
    const n = molecule.atoms.length;
    if (componentAtoms.length <= 1) return;

    const compSet = new Set(componentAtoms);
    const { atoms, bonds, adj, rings } = molecule;

    // 1. Bond stretching terms
    const bondTerms = [];
    for (const b of bonds) {
        if (!compSet.has(b.from) || !compSet.has(b.to)) continue;
        const r0 = getIdealBondLength(atoms[b.from].element, atoms[b.to].element, b.order);
        const kb = b.order >= 2 ? 520 : (b.order === 1.5 ? 460 : 380);
        bondTerms.push({ i: b.from, j: b.to, r0, k: kb });
    }

    // 2. Angle bending terms
    const angleTerms = [];
    for (const j of componentAtoms) {
        const nbs = adj[j];
        for (let a = 0; a < nbs.length; a++) {
            for (let b = a + 1; b < nbs.length; b++) {
                const i = nbs[a].to;
                const k = nbs[b].to;
                const theta0 = getIdealAngleRad(molecule, i, j, k);
                const isLinear = Math.abs(theta0 - Math.PI) < 1e-3;
                const ka = (atoms[i].element === 'H' || atoms[k].element === 'H') ? 75 : 130;
                angleTerms.push({
                    i,
                    j,
                    k,
                    cos0: Math.cos(theta0),
                    isLinear,
                    ka,
                });
            }
        }
    }

    // 3. Out-of-plane planarity terms for 3-coordinate sp2 centers
    const oopTerms = [];
    for (const c of componentAtoms) {
        if (atoms[c].hybridization === 'sp2' && adj[c].length === 3) {
            oopTerms.push({
                c,
                a: adj[c][0].to,
                b: adj[c][1].to,
                d: adj[c][2].to,
                k: 180,
            });
        }
    }

    // 4. Planar torsion terms (aromatic ring edges + double bonds)
    const torsionTerms = [];
    const seenTorsion = new Set();
    const addTorsion = (i, j, k, l, period, barrier, sign) => {
        const key = `${Math.min(i, l)}-${Math.min(j, k)}-${Math.max(j, k)}-${Math.max(i, l)}`;
        if (seenTorsion.has(key)) return;
        seenTorsion.add(key);
        torsionTerms.push({ i, j, k, l, period, barrier, sign });
    };

    for (const b of bonds) {
        if (!compSet.has(b.from) || !compSet.has(b.to)) continue;
        const j = b.from;
        const k = b.to;
        const nbsJ = adj[j].filter((e) => e.to !== k);
        const nbsK = adj[k].filter((e) => e.to !== j);
        if (nbsJ.length === 0 || nbsK.length === 0) continue;

        if (b.order === 2 || b.order === 1.5) {
            // Keep double & aromatic bonds planar: E = barrier * (1 - cos(2*phi)) -> minima at 0 and pi
            const barrier = b.order === 2 ? 32 : 28;
            for (const eJ of nbsJ) {
                for (const eK of nbsK) {
                    if (eJ.to === eK.to) continue;
                    // For heavy atoms prioritize higher barrier
                    const isH = atoms[eJ.to].element === 'H' || atoms[eK.to].element === 'H';
                    addTorsion(eJ.to, j, k, eK.to, 2, isH ? barrier * 0.45 : barrier, -1);
                }
            }
        } else if (b.order === 1 && atoms[j].hybridization === 'sp3' && atoms[k].hybridization === 'sp3') {
            // Gentle staggered torsion: E = barrier * (1 + cos(3*phi)) -> minima at ±60°, 180°
            const eJ = nbsJ.find((e) => atoms[e.to].element !== 'H') || nbsJ[0];
            const eK = nbsK.find((e) => atoms[e.to].element !== 'H') || nbsK[0];
            if (eJ.to !== eK.to) {
                addTorsion(eJ.to, j, k, eK.to, 3, 2.8, +1);
            }
        }
    }

    // Also add explicit ring planarity dihedrals for aromatic rings
    for (const ring of rings) {
        if (!ring.isAromatic) continue;
        if (!compSet.has(ring.atoms[0])) continue;
        const m = ring.size;
        for (let idx = 0; idx < m; idx++) {
            const i = ring.atoms[idx];
            const j = ring.atoms[(idx + 1) % m];
            const k = ring.atoms[(idx + 2) % m];
            const l = ring.atoms[(idx + 3) % m];
            addTorsion(i, j, k, l, 2, 45, -1);
        }
    }

    // 5. Non-bonded steric repulsion pairs (graph dist >= 3)
    const graphDist = computeGraphDistances(n, adj);
    const nonBonded = [];
    for (let a = 0; a < componentAtoms.length; a++) {
        const i = componentAtoms[a];
        const vdwI = getElementData(atoms[i].element).vdwRadius;
        for (let b = a + 1; b < componentAtoms.length; b++) {
            const j = componentAtoms[b];
            const gd = graphDist[i * n + j];
            if (gd < 3) continue;
            const vdwJ = getElementData(atoms[j].element).vdwRadius;
            // Scale 1-4 cutoff slightly so staggered conformations aren't over-pushed
            const scale = gd === 3 ? 0.62 : 0.78;
            const rMin = (vdwI + vdwJ) * scale;
            const kVdw = gd === 3 ? 18 : 42;
            nonBonded.push({ i, j, rMin, rMinSq: rMin * rMin, k: kVdw });
        }
    }

    // Flat typed arrays for blazing-fast FIRE relaxation
    const x = new Float64Array(n * 3);
    const v = new Float64Array(n * 3);
    const f = new Float64Array(n * 3);

    for (const idx of componentAtoms) {
        x[idx * 3] = pos[idx][0];
        x[idx * 3 + 1] = pos[idx][1];
        x[idx * 3 + 2] = pos[idx][2];
    }

    const computeForces = () => {
        for (const idx of componentAtoms) {
            f[idx * 3] = 0;
            f[idx * 3 + 1] = 0;
            f[idx * 3 + 2] = 0;
        }

        // --- Bond forces ---
        for (let t = 0; t < bondTerms.length; t++) {
            const { i, j, r0, k } = bondTerms[t];
            const i3 = i * 3, j3 = j * 3;
            const dx = x[j3] - x[i3];
            const dy = x[j3 + 1] - x[i3 + 1];
            const dz = x[j3 + 2] - x[i3 + 2];
            const r = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-10;
            const mag = (k * (r - r0)) / r;
            const fx = mag * dx;
            const fy = mag * dy;
            const fz = mag * dz;
            f[i3] += fx; f[i3 + 1] += fy; f[i3 + 2] += fz;
            f[j3] -= fx; f[j3 + 1] -= fy; f[j3 + 2] -= fz;
        }

        // --- Angle forces ---
        for (let t = 0; t < angleTerms.length; t++) {
            const { i, j, k, cos0, isLinear, ka } = angleTerms[t];
            const i3 = i * 3, j3 = j * 3, k3 = k * 3;
            const ux = x[i3] - x[j3], uy = x[i3 + 1] - x[j3 + 1], uz = x[i3 + 2] - x[j3 + 2];
            const vx = x[k3] - x[j3], vy = x[k3 + 1] - x[j3 + 1], vz = x[k3 + 2] - x[j3 + 2];
            const lu = Math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-10;
            const lv = Math.sqrt(vx * vx + vy * vy + vz * vz) + 1e-10;
            const invLu = 1 / lu, invLv = 1 / lv;
            const nux = ux * invLu, nuy = uy * invLu, nuz = uz * invLu;
            const nvx = vx * invLv, nvy = vy * invLv, nvz = vz * invLv;
            const cosT = Math.max(-1, Math.min(1, nux * nvx + nuy * nvy + nuz * nvz));

            // dE/d(cosT)
            const dEdCos = isLinear ? ka : ka * (cosT - cos0);
            // Force = -dE/dx
            const coeff = -dEdCos;
            const fiX = coeff * (nvx - cosT * nux) * invLu;
            const fiY = coeff * (nvy - cosT * nuy) * invLu;
            const fiZ = coeff * (nvz - cosT * nuz) * invLu;

            const fkX = coeff * (nux - cosT * nvx) * invLv;
            const fkY = coeff * (nuy - cosT * nvy) * invLv;
            const fkZ = coeff * (nuz - cosT * nvz) * invLv;

            f[i3] += fiX; f[i3 + 1] += fiY; f[i3 + 2] += fiZ;
            f[k3] += fkX; f[k3 + 1] += fkY; f[k3 + 2] += fkZ;
            f[j3] -= (fiX + fkX); f[j3 + 1] -= (fiY + fkY); f[j3 + 2] -= (fiZ + fkZ);
        }

        // --- Out-of-plane planarity forces (sp2) ---
        for (let t = 0; t < oopTerms.length; t++) {
            const { c, a, b, d, k } = oopTerms[t];
            const c3 = c * 3, a3 = a * 3, b3 = b * 3, d3 = d * 3;
            // Plane formed by a, b, d: normal = (b - a) x (d - a)
            const abx = x[b3] - x[a3], aby = x[b3 + 1] - x[a3 + 1], abz = x[b3 + 2] - x[a3 + 2];
            const adx = x[d3] - x[a3], ady = x[d3 + 1] - x[a3 + 1], adz = x[d3 + 2] - x[a3 + 2];
            const nx = aby * adz - abz * ady;
            const ny = abz * adx - abx * adz;
            const nz = abx * ady - aby * adx;
            const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (nLen < 1e-6) continue;
            const invN = 1 / nLen;
            const ux = nx * invN, uy = ny * invN, uz = nz * invN;

            // Signed height of c above plane (a,b,d)
            const acx = x[c3] - x[a3], acy = x[c3 + 1] - x[a3 + 1], acz = x[c3 + 2] - x[a3 + 2];
            const h = acx * ux + acy * uy + acz * uz;

            // Push c back into plane and apply opposite balanced reaction on a, b, d
            const mag = -k * h;
            const fcX = mag * ux, fcY = mag * uy, fcZ = mag * uz;
            f[c3] += fcX; f[c3 + 1] += fcY; f[c3 + 2] += fcZ;
            const react = -1 / 3;
            f[a3] += fcX * react; f[a3 + 1] += fcY * react; f[a3 + 2] += fcZ * react;
            f[b3] += fcX * react; f[b3 + 1] += fcY * react; f[b3 + 2] += fcZ * react;
            f[d3] += fcX * react; f[d3 + 1] += fcY * react; f[d3 + 2] += fcZ * react;
        }

        // --- Torsion forces ---
        for (let t = 0; t < torsionTerms.length; t++) {
            const { i, j, k, l, period, barrier, sign } = torsionTerms[t];
            const i3 = i * 3, j3 = j * 3, k3 = k * 3, l3 = l * 3;
            const b1x = x[j3] - x[i3], b1y = x[j3 + 1] - x[i3 + 1], b1z = x[j3 + 2] - x[i3 + 2];
            const b2x = x[k3] - x[j3], b2y = x[k3 + 1] - x[j3 + 1], b2z = x[k3 + 2] - x[j3 + 2];
            const b3x = x[l3] - x[k3], b3y = x[l3 + 1] - x[k3 + 1], b3z = x[l3 + 2] - x[k3 + 2];

            const mX = b1y * b2z - b1z * b2y;
            const mY = b1z * b2x - b1x * b2z;
            const mZ = b1x * b2y - b1y * b2x;

            const nX = b2y * b3z - b2z * b3y;
            const nY = b2z * b3x - b2x * b3z;
            const nZ = b2x * b3y - b2y * b3x;

            const m2 = mX * mX + mY * mY + mZ * mZ;
            const n2 = nX * nX + nY * nY + nZ * nZ;
            const b2Len = Math.sqrt(b2x * b2x + b2y * b2y + b2z * b2z);
            if (m2 < 1e-8 || n2 < 1e-8 || b2Len < 1e-6) continue;

            const mLen = Math.sqrt(m2);
            const nLen = Math.sqrt(n2);
            const cosPhi = Math.max(-1, Math.min(1, (mX * nX + mY * nY + mZ * nZ) / (mLen * nLen)));
            const sinPhi = ((b2x * (mY * nZ - mZ * nY) + b2y * (mZ * nX - mX * nZ) + b2z * (mX * nY - mY * nX)) / (b2Len * mLen * nLen));
            const phi = Math.atan2(sinPhi, cosPhi);

            // E = barrier * (1 + sign * cos(period * phi))
            // dE/dphi = -barrier * sign * period * sin(period * phi)
            const dEdPhi = -barrier * sign * period * Math.sin(period * phi);
            if (Math.abs(dEdPhi) < 1e-8) continue;

            const cI = (-dEdPhi * b2Len) / m2;
            const cL = (dEdPhi * b2Len) / n2;

            const fiX = cI * mX, fiY = cI * mY, fiZ = cI * mZ;
            const flX = cL * nX, flY = cL * nY, flZ = cL * nZ;

            const b1DotB2 = (b1x * b2x + b1y * b2y + b1z * b2z) / (b2Len * b2Len);
            const b3DotB2 = (b3x * b2x + b3y * b2y + b3z * b2z) / (b2Len * b2Len);

            const fjX = -fiX + b1DotB2 * fiX - b3DotB2 * flX;
            const fjY = -fiY + b1DotB2 * fiY - b3DotB2 * flY;
            const fjZ = -fiZ + b1DotB2 * fiZ - b3DotB2 * flZ;

            const fkX = -flX - b1DotB2 * fiX + b3DotB2 * flX;
            const fkY = -flY - b1DotB2 * fiY + b3DotB2 * flY;
            const fkZ = -flZ - b1DotB2 * fiZ + b3DotB2 * flZ;

            f[i3] += fiX; f[i3 + 1] += fiY; f[i3 + 2] += fiZ;
            f[j3] += fjX; f[j3 + 1] += fjY; f[j3 + 2] += fjZ;
            f[k3] += fkX; f[k3 + 1] += fkY; f[k3 + 2] += fkZ;
            f[l3] += flX; f[l3 + 1] += flY; f[l3 + 2] += flZ;
        }

        // --- Non-bonded steric repulsion ---
        for (let t = 0; t < nonBonded.length; t++) {
            const { i, j, rMin, rMinSq, k } = nonBonded[t];
            const i3 = i * 3, j3 = j * 3;
            const dx = x[j3] - x[i3];
            const dy = x[j3 + 1] - x[i3 + 1];
            const dz = x[j3 + 2] - x[i3 + 2];
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 >= rMinSq) continue;
            const r = Math.sqrt(r2) + 1e-6;
            // Repulsive push apart: E = 0.5 * k * (rMin - r)^2
            const mag = (k * (rMin - r)) / r;
            const fx = mag * dx, fy = mag * dy, fz = mag * dz;
            f[i3] -= fx; f[i3 + 1] -= fy; f[i3 + 2] -= fz;
            f[j3] += fx; f[j3 + 1] += fy; f[j3 + 2] += fz;
        }
    };

    // FIRE parameters
    let dt = 0.012;
    const dtMax = 0.045;
    let alpha = 0.12;
    let nPos = 0;
    const maxSteps = componentAtoms.length > 80 ? 320 : 480;

    computeForces();

    for (let step = 0; step < maxSteps; step++) {
        // Clamp extreme forces for numerical stability
        let maxF = 0;
        for (const idx of componentAtoms) {
            const i3 = idx * 3;
            const fm = Math.sqrt(f[i3] * f[i3] + f[i3 + 1] * f[i3 + 1] + f[i3 + 2] * f[i3 + 2]);
            if (fm > 180) {
                const s = 180 / fm;
                f[i3] *= s; f[i3 + 1] *= s; f[i3 + 2] *= s;
            }
            if (fm > maxF) maxF = fm;
        }
        if (maxF < 0.035 && step > 40) break;

        // Velocity Verlet position + half-velocity update
        for (const idx of componentAtoms) {
            const i3 = idx * 3;
            v[i3] += 0.5 * dt * f[i3];
            v[i3 + 1] += 0.5 * dt * f[i3 + 1];
            v[i3 + 2] += 0.5 * dt * f[i3 + 2];

            x[i3] += dt * v[i3];
            x[i3 + 1] += dt * v[i3 + 1];
            x[i3 + 2] += dt * v[i3 + 2];
        }

        computeForces();

        // Clamp forces again before second half-kick
        for (const idx of componentAtoms) {
            const i3 = idx * 3;
            const fm = Math.sqrt(f[i3] * f[i3] + f[i3 + 1] * f[i3 + 1] + f[i3 + 2] * f[i3 + 2]);
            if (fm > 180) {
                const s = 180 / fm;
                f[i3] *= s; f[i3 + 1] *= s; f[i3 + 2] *= s;
            }
            v[i3] += 0.5 * dt * f[i3];
            v[i3 + 1] += 0.5 * dt * f[i3 + 1];
            v[i3 + 2] += 0.5 * dt * f[i3 + 2];
        }

        // FIRE power check P = F · V
        let P = 0, vNormSq = 0, fNormSq = 0;
        for (const idx of componentAtoms) {
            const i3 = idx * 3;
            P += f[i3] * v[i3] + f[i3 + 1] * v[i3 + 1] + f[i3 + 2] * v[i3 + 2];
            vNormSq += v[i3] * v[i3] + v[i3 + 1] * v[i3 + 1] + v[i3 + 2] * v[i3 + 2];
            fNormSq += f[i3] * f[i3] + f[i3 + 1] * f[i3 + 1] + f[i3 + 2] * f[i3 + 2];
        }

        if (P > 0) {
            const vfRatio = Math.sqrt(vNormSq / (fNormSq + 1e-12));
            const a1 = 1 - alpha;
            const a2 = alpha * vfRatio;
            for (const idx of componentAtoms) {
                const i3 = idx * 3;
                v[i3] = a1 * v[i3] + a2 * f[i3];
                v[i3 + 1] = a1 * v[i3 + 1] + a2 * f[i3 + 1];
                v[i3 + 2] = a1 * v[i3 + 2] + a2 * f[i3 + 2];
            }
            nPos++;
            if (nPos > 5) {
                dt = Math.min(dt * 1.08, dtMax);
                alpha *= 0.99;
            }
        } else {
            for (const idx of componentAtoms) {
                const i3 = idx * 3;
                v[i3] = 0; v[i3 + 1] = 0; v[i3 + 2] = 0;
            }
            dt *= 0.5;
            alpha = 0.12;
            nPos = 0;
        }
    }

    for (const idx of componentAtoms) {
        pos[idx] = [x[idx * 3], x[idx * 3 + 1], x[idx * 3 + 2]];
    }
}

/**
 * 3x3 symmetric Jacobi eigendecomposition to align molecule along principal axes (longest -> X, second -> Y).
 * Guarantees a proper rotation (det = +1) so chirality is never inverted.
 */
function alignToPrincipalAxes(molecule, pos) {
    const n = molecule.atoms.length;
    if (n <= 1) {
        if (n === 1) pos[0] = [0, 0, 0];
        return;
    }

    // Center at geometric centroid of heavy atoms (or all atoms if no heavy atoms)
    const refIndices = [];
    for (let i = 0; i < n; i++) {
        if (molecule.atoms[i].element !== 'H') refIndices.push(i);
    }
    const useIndices = refIndices.length >= 2 ? refIndices : Array.from({ length: n }, (_, i) => i);

    let cx = 0, cy = 0, cz = 0;
    for (const i of useIndices) {
        cx += pos[i][0]; cy += pos[i][1]; cz += pos[i][2];
    }
    cx /= useIndices.length; cy /= useIndices.length; cz /= useIndices.length;

    for (let i = 0; i < n; i++) {
        pos[i][0] -= cx;
        pos[i][1] -= cy;
        pos[i][2] -= cz;
    }

    // Build 3x3 covariance matrix
    const A = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
    ];
    for (const i of useIndices) {
        const p = pos[i];
        A[0][0] += p[0] * p[0]; A[0][1] += p[0] * p[1]; A[0][2] += p[0] * p[2];
        A[1][1] += p[1] * p[1]; A[1][2] += p[1] * p[2];
        A[2][2] += p[2] * p[2];
    }
    A[1][0] = A[0][1]; A[2][0] = A[0][2]; A[2][1] = A[1][2];

    // Jacobi iterations
    const V = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
    ];
    for (let iter = 0; iter < 30; iter++) {
        // Find largest off-diagonal element
        let p = 0, q = 1;
        let maxVal = Math.abs(A[0][1]);
        if (Math.abs(A[0][2]) > maxVal) { p = 0; q = 2; maxVal = Math.abs(A[0][2]); }
        if (Math.abs(A[1][2]) > maxVal) { p = 1; q = 2; maxVal = Math.abs(A[1][2]); }
        if (maxVal < 1e-10) break;

        const theta = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);

        const app = A[p][p], aqq = A[q][q], apq = A[p][q];
        A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
        A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
        A[p][q] = 0; A[q][p] = 0;

        for (let r = 0; r < 3; r++) {
            if (r !== p && r !== q) {
                const arp = A[r][p], arq = A[r][q];
                A[r][p] = c * arp - s * arq; A[p][r] = A[r][p];
                A[r][q] = s * arp + c * arq; A[q][r] = A[r][q];
            }
            const vrp = V[r][p], vrq = V[r][q];
            V[r][p] = c * vrp - s * vrq;
            V[r][q] = s * vrp + c * vrq;
        }
    }

    // Sort eigenvectors descending by eigenvalue
    const cols = [0, 1, 2].map((col) => ({
        val: A[col][col],
        vec: [V[0][col], V[1][col], V[2][col]],
    })).sort((a, b) => b.val - a.val);

    let e1 = vNorm(cols[0].vec);
    let e2 = vNorm(cols[1].vec);
    // Ensure strict right-handed orthonormal frame (det = +1)
    let e3 = vNorm(vCross(e1, e2));
    e2 = vNorm(vCross(e3, e1));

    for (let i = 0; i < n; i++) {
        const p = pos[i];
        pos[i] = [vDot(p, e1), vDot(p, e2), vDot(p, e3)];
    }
}

/**
 * Generates optimized 3D coordinates (in Angstroms) for all atoms in a parsed molecule.
 * Attaches `atom.position = { x, y, z }` to every atom and returns the molecule.
 */
export function generate3DCoordinates(molecule) {
    const n = molecule.atoms.length;
    const pos = Array.from({ length: n }, () => [0, 0, 0]);
    const placed = new Uint8Array(n);

    // Find connected components over the full graph
    const visited = new Uint8Array(n);
    const components = [];
    for (let i = 0; i < n; i++) {
        if (visited[i]) continue;
        const compAll = [];
        const compHeavy = [];
        const stack = [i];
        visited[i] = 1;
        while (stack.length > 0) {
            const u = stack.pop();
            compAll.push(u);
            if (molecule.atoms[u].element !== 'H' || molecule.adj[u].every((e) => molecule.atoms[e.to].element === 'H')) {
                compHeavy.push(u);
            }
            for (const e of molecule.adj[u]) {
                if (!visited[e.to]) {
                    visited[e.to] = 1;
                    stack.push(e.to);
                }
            }
        }
        components.push({ all: compAll, heavy: compHeavy });
    }

    // Build and optimize each connected component independently
    let xOffset = 0;
    for (let ci = 0; ci < components.length; ci++) {
        const { all, heavy } = components[ci];
        buildComponentInitial3D(molecule, heavy, pos, placed);
        optimizeForceField(molecule, pos, all);

        // Compute bounding box of component to pack disconnected fragments cleanly
        let minX = Infinity, maxX = -Infinity;
        let cy = 0, cz = 0;
        for (const idx of all) {
            minX = Math.min(minX, pos[idx][0]);
            maxX = Math.max(maxX, pos[idx][0]);
            cy += pos[idx][1];
            cz += pos[idx][2];
        }
        cy /= all.length;
        cz /= all.length;

        if (components.length > 1) {
            const shiftX = ci === 0 ? -minX : xOffset - minX + 2.8;
            for (const idx of all) {
                pos[idx][0] += shiftX;
                pos[idx][1] -= cy;
                pos[idx][2] -= cz;
            }
            xOffset = (ci === 0 ? 0 : xOffset + 2.8) + (maxX - minX);
        }
    }

    // Align entire system cleanly to principal axes
    alignToPrincipalAxes(molecule, pos);

    // Store coordinates on molecule atoms
    for (let i = 0; i < n; i++) {
        molecule.atoms[i].position = {
            x: pos[i][0],
            y: pos[i][1],
            z: pos[i][2],
        };
    }

    return molecule;
}
