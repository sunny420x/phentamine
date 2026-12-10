/**
 * smilesParser.js
 * Standards-compliant OpenSMILES parser with:
 * - Organic subset & aromatic lowercase atoms
 * - Bracket atoms (isotopes, chirality, explicit H count, formal charge, atom class)
 * - Single, double, triple, quadruple, aromatic, and cis/trans (/ \) bonds
 * - Arbitrary nested branches, ring closures (1-9, %10-%99), and disconnected fragments (.)
 * - Ring detection (SSSR-like small ring basis) & aromatic inter-ring bond disambiguation
 * - Implicit hydrogen generation & hybridization assignment
 */

import { ELEMENTS, getElementData } from './chemistry.js';

const ORGANIC_TWO_LETTER = new Set(['Cl', 'Br']);
const ORGANIC_ONE_LETTER = new Set(['B', 'C', 'N', 'O', 'P', 'S', 'F', 'I']);
const AROMATIC_ORGANIC = new Set(['b', 'c', 'n', 'o', 'p', 's']);

const BOND_SYMBOL_TO_ORDER = {
    '-': 1,
    '=': 2,
    '#': 3,
    '$': 4,
    ':': 1.5,
    '/': 1,
    '\\': 1,
};

/**
 * Parses a bracket atom like [NH4+], [O-], [C@@H], [13CH3], [Fe+2], [nH], [S@]
 */
function parseBracketAtom(str, startIdx) {
    let i = startIdx + 1; // skip '['
    const len = str.length;

    // 1. Optional isotope
    let isotopeStr = '';
    while (i < len && str[i] >= '0' && str[i] <= '9') {
        isotopeStr += str[i++];
    }
    const isotope = isotopeStr ? parseInt(isotopeStr, 10) : null;

    // 2. Element symbol (aromatic lowercase or standard 1-2 letter)
    if (i >= len) throw new Error('Incomplete bracket atom [ ]');
    let symbol = '';
    let isAromatic = false;

    if (str[i] === '*') {
        symbol = '*';
        i++;
    } else if (str[i] >= 'a' && str[i] <= 'z') {
        isAromatic = true;
        // Check 2-letter aromatic like 'se', 'as', 'te'
        const two = str.slice(i, i + 2);
        if (two === 'se' || two === 'as' || two === 'te') {
            symbol = two[0].toUpperCase() + two[1];
            i += 2;
        } else {
            symbol = str[i].toUpperCase();
            i++;
        }
    } else if (str[i] >= 'A' && str[i] <= 'Z') {
        const two = str.slice(i, i + 2);
        if (i + 1 < len && str[i + 1] >= 'a' && str[i + 1] <= 'z' && ELEMENTS[two]) {
            symbol = two;
            i += 2;
        } else {
            symbol = str[i];
            i++;
        }
    } else {
        throw new Error(`Invalid element symbol in bracket at position ${i + 1}: "${str[i]}"`);
    }

    // 3. Optional chirality (@ or @@ or @TH1 etc.)
    let chirality = null;
    if (i < len && str[i] === '@') {
        chirality = '@';
        i++;
        if (i < len && str[i] === '@') {
            chirality = '@@';
            i++;
        } else if (i < len && (str[i] === 'T' || str[i] === 'A' || str[i] === 'S' || str[i] === 'O')) {
            // Extended chirality notation like @TH1, @AL1, @SP1, @TB1, @OH1
            while (i < len && /[A-Z0-9]/.test(str[i])) {
                chirality += str[i++];
            }
        }
    }

    // 4. Optional explicit H count (H or H2, H3...)
    let explicitH = 0;
    if (i < len && str[i] === 'H') {
        i++;
        let hDigits = '';
        while (i < len && str[i] >= '0' && str[i] <= '9') {
            hDigits += str[i++];
        }
        explicitH = hDigits ? parseInt(hDigits, 10) : 1;
    }

    // 5. Optional formal charge (+, -, +2, -2, ++, --)
    let charge = 0;
    if (i < len && (str[i] === '+' || str[i] === '-')) {
        const sign = str[i] === '+' ? 1 : -1;
        const ch = str[i];
        i++;
        if (i < len && str[i] >= '0' && str[i] <= '9') {
            let cDigits = '';
            while (i < len && str[i] >= '0' && str[i] <= '9') {
                cDigits += str[i++];
            }
            charge = sign * parseInt(cDigits, 10);
        } else {
            let count = 1;
            while (i < len && str[i] === ch) {
                count++;
                i++;
            }
            charge = sign * count;
        }
    }

    // 6. Optional atom class (:123)
    let atomClass = null;
    if (i < len && str[i] === ':') {
        i++;
        let clsDigits = '';
        while (i < len && str[i] >= '0' && str[i] <= '9') {
            clsDigits += str[i++];
        }
        atomClass = clsDigits ? parseInt(clsDigits, 10) : 0;
    }

    if (i >= len || str[i] !== ']') {
        throw new Error(`Missing closing bracket "]" for atom starting at position ${startIdx + 1}`);
    }

    return {
        atom: {
            element: symbol,
            isAromatic,
            isBracket: true,
            isotope,
            chirality,
            explicitH,
            charge,
            atomClass,
        },
        nextIndex: i + 1,
    };
}

/**
 * Finds smallest rings (SSSR-like ring basis up to size 12) for the heavy-atom graph.
 */
function detectRings(atomCount, bonds) {
    const adj = Array.from({ length: atomCount }, () => []);
    for (let bi = 0; bi < bonds.length; bi++) {
        const b = bonds[bi];
        adj[b.from].push({ to: b.to, bondIndex: bi });
        adj[b.to].push({ to: b.from, bondIndex: bi });
    }

    const ringMap = new Map();

    // For each bond, find shortest path between its endpoints without using that bond
    for (let bi = 0; bi < bonds.length; bi++) {
        const start = bonds[bi].from;
        const target = bonds[bi].to;

        const prev = new Int32Array(atomCount).fill(-1);
        const dist = new Int32Array(atomCount).fill(-1);
        const queue = [start];
        dist[start] = 0;

        let found = false;
        let head = 0;
        while (head < queue.length) {
            const u = queue[head++];
            if (dist[u] >= 11) continue; // cap ring size at 12
            for (const edge of adj[u]) {
                if (edge.bondIndex === bi) continue;
                const v = edge.to;
                if (dist[v] === -1) {
                    dist[v] = dist[u] + 1;
                    prev[v] = u;
                    if (v === target) {
                        found = true;
                        break;
                    }
                    queue.push(v);
                }
            }
            if (found) break;
        }

        if (found) {
            // Reconstruct cycle
            const cycle = [];
            let cur = target;
            while (cur !== -1) {
                cycle.push(cur);
                cur = prev[cur];
            }
            // Canonicalize cycle key (smallest sorted set of vertices)
            const sortedKey = [...cycle].sort((a, b) => a - b).join(',');
            if (!ringMap.has(sortedKey)) {
                ringMap.set(sortedKey, cycle);
            }
        }
    }

    // Filter out composite rings that are symmetric differences of smaller rings (keep SSSR)
    const candidates = Array.from(ringMap.values()).sort((a, b) => a.length - b.length);
    const bondKey = (u, v) => (u < v ? `${u}-${v}` : `${v}-${u}`);
    const edgeSetOf = (cycle) => {
        const s = new Set();
        for (let i = 0; i < cycle.length; i++) {
            s.add(bondKey(cycle[i], cycle[(i + 1) % cycle.length]));
        }
        return s;
    };

    // Determine expected number of independent rings (Euler's formula: E - V + C)
    const visited = new Uint8Array(atomCount);
    let components = 0;
    for (let i = 0; i < atomCount; i++) {
        if (!visited[i]) {
            components++;
            const stack = [i];
            visited[i] = 1;
            while (stack.length) {
                const u = stack.pop();
                for (const e of adj[u]) {
                    if (!visited[e.to]) {
                        visited[e.to] = 1;
                        stack.push(e.to);
                    }
                }
            }
        }
    }
    const circuitRank = Math.max(0, bonds.length - atomCount + components);
    if (circuitRank === 0) return [];

    // Gaussian elimination over GF(2) on bond-incidence vectors to keep linearly independent SSSR
    const bondIndexMap = new Map();
    bonds.forEach((b, idx) => bondIndexMap.set(bondKey(b.from, b.to), idx));

    const basis = []; // array of { pivot, bits: BigInt }
    const sssr = [];

    for (const cycle of candidates) {
        let bits = 0n;
        for (const ek of edgeSetOf(cycle)) {
            const idx = bondIndexMap.get(ek);
            if (idx !== undefined) bits |= (1n << BigInt(idx));
        }

        let reduced = bits;
        for (const row of basis) {
            if ((reduced >> BigInt(row.pivot)) & 1n) {
                reduced ^= row.bits;
            }
        }

        if (reduced !== 0n) {
            // Find lowest set bit as pivot
            let pivot = 0;
            let tmp = reduced;
            while ((tmp & 1n) === 0n) {
                tmp >>= 1n;
                pivot++;
            }
            basis.push({ pivot, bits: reduced });
            sssr.push(cycle);
            if (sssr.length >= circuitRank) break;
        }
    }

    return sssr;
}

/**
 * Computes implicit hydrogen count for an organic-subset atom (non-bracket).
 */
function computeImplicitH(atom, atomBonds) {
    if (atom.isBracket) {
        return atom.explicitH || 0;
    }

    if (atom.isAromatic) {
        const aromaticBonds = atomBonds.filter((b) => b.order === 1.5).length;
        const explicitNonAromOrder = atomBonds
            .filter((b) => b.order !== 1.5)
            .reduce((sum, b) => sum + b.order, 0);
        const hasExocyclicDouble = atomBonds.some((b) => b.order >= 2);

        switch (atom.element) {
            case 'C': {
                // Aromatic C with 2 aromatic bonds and no exocyclic double bond has 1 implicit H
                // e.g. benzene c (2 arom) -> 1 H; fused c (3 arom) -> 0 H; c(=O) -> 0 H
                if (hasExocyclicDouble) {
                    const used = aromaticBonds + explicitNonAromOrder;
                    return Math.max(0, 4 - used);
                }
                const used = aromaticBonds + explicitNonAromOrder + (aromaticBonds >= 2 ? 1 : 0);
                return Math.max(0, 4 - used);
            }
            case 'B': {
                const used = aromaticBonds + explicitNonAromOrder;
                return Math.max(0, 3 - used);
            }
            case 'N':
            case 'P':
            case 'O':
            case 'S':
                // In OpenSMILES, lowercase n/o/s/p outside brackets carry 0 implicit H
                // (pyrrole NH must be written [nH]).
                return 0;
            default:
                return 0;
        }
    }

    // Standard organic subset atom
    const el = getElementData(atom.element);
    const valences = el.valences || [0];
    let bondOrderSum = 0;
    for (const b of atomBonds) {
        bondOrderSum += Math.round(b.order);
    }

    for (const v of valences) {
        if (v >= bondOrderSum) {
            return v - bondOrderSum;
        }
    }
    return 0;
}

/**
 * Determines VSEPR hybridization ('sp', 'sp2', 'sp3', 'sp3d', 'sp3d2') for each atom.
 */
function assignHybridization(atoms, bonds, adj) {
    // First pass: identify clear sp, sp2, sp3
    for (let i = 0; i < atoms.length; i++) {
        const atom = atoms[i];
        const neighborBonds = adj[i];
        const degree = neighborBonds.length;
        const maxOrder = neighborBonds.reduce((m, nb) => Math.max(m, nb.bond.order), 0);
        const doubleCount = neighborBonds.filter((nb) => nb.bond.order === 2).length;

        if (atom.element === 'H') {
            atom.hybridization = 's';
        } else if (maxOrder >= 3 || doubleCount >= 2) {
            atom.hybridization = 'sp';
        } else if (atom.isAromatic || maxOrder === 1.5 || maxOrder === 2) {
            atom.hybridization = 'sp2';
        } else if (atom.element === 'B' && degree === 3) {
            atom.hybridization = 'sp2';
        } else if (degree === 5) {
            atom.hybridization = 'sp3d';
        } else if (degree >= 6) {
            atom.hybridization = 'sp3d2';
        } else {
            atom.hybridization = 'sp3';
        }
    }

    // Second pass: amide / ester / aniline conjugation (N or O adjacent to sp2 C=O or aromatic ring)
    for (let i = 0; i < atoms.length; i++) {
        const atom = atoms[i];
        if (atom.element === 'N' && atom.hybridization === 'sp3' && atom.charge === 0) {
            const hasCarbonylOrAromNeighbor = adj[i].some((nb) => {
                const other = atoms[nb.to];
                return other.hybridization === 'sp2' && (other.element === 'C' || other.isAromatic);
            });
            if (hasCarbonylOrAromNeighbor) {
                // Amide / aniline N is nearly planar sp2
                atom.hybridization = 'sp2';
            }
        }
    }
}

/**
 * Main SMILES parser.
 * Returns { smiles, atoms, bonds, heavyAtomCount, rings, ringAtomSets }
 */
export function parseSMILES(rawSmiles) {
    const smiles = (rawSmiles || '').trim();
    if (!smiles) {
        throw new Error('Please enter a SMILES string');
    }

    const atoms = [];
    const bonds = [];
    const stack = [];
    const ringOpenings = new Map(); // ringNum -> { atomIndex, bondSymbol }

    let prevAtomIndex = null;
    let pendingBond = null;
    let i = 0;
    const len = smiles.length;

    const addBond = (aIdx, bIdx, bondSym) => {
        if (aIdx === bIdx) {
            throw new Error('Cannot bond an atom to itself');
        }
        // Prevent duplicate bonds between same pair
        const existing = bonds.find(
            (b) => (b.from === aIdx && b.to === bIdx) || (b.from === bIdx && b.to === aIdx)
        );
        if (existing) {
            throw new Error(`Duplicate bond between atom #${aIdx + 1} and atom #${bIdx + 1}`);
        }

        let order;
        let stereo = null;
        let explicit = false;

        if (bondSym) {
            explicit = true;
            order = BOND_SYMBOL_TO_ORDER[bondSym];
            if (bondSym === '/' || bondSym === '\\') {
                stereo = bondSym;
            }
        } else {
            // Implicit bond: aromatic if both atoms are aromatic (later refined if inter-ring)
            order = (atoms[aIdx].isAromatic && atoms[bIdx].isAromatic) ? 1.5 : 1;
        }

        bonds.push({
            from: aIdx,
            to: bIdx,
            order,
            stereo,
            explicit,
            isAromatic: order === 1.5,
            isInRing: false,
        });
    };

    while (i < len) {
        const ch = smiles[i];

        // Whitespace terminates SMILES (sometimes followed by molecule name)
        if (/\s/.test(ch)) {
            break;
        }

        // Branch start
        if (ch === '(') {
            if (prevAtomIndex === null) {
                throw new Error(`Unexpected "(" with no preceding atom at position ${i + 1}`);
            }
            stack.push(prevAtomIndex);
            i++;
            continue;
        }

        // Branch end
        if (ch === ')') {
            if (stack.length === 0) {
                throw new Error(`Unmatched closing parenthesis ")" at position ${i + 1}`);
            }
            prevAtomIndex = stack.pop();
            pendingBond = null;
            i++;
            continue;
        }

        // Disconnected fragment
        if (ch === '.') {
            prevAtomIndex = null;
            pendingBond = null;
            i++;
            continue;
        }

        // Explicit bond symbols
        if (BOND_SYMBOL_TO_ORDER[ch] !== undefined) {
            if (pendingBond !== null) {
                throw new Error(`Adjacent bond symbols "${pendingBond}${ch}" at position ${i + 1}`);
            }
            pendingBond = ch;
            i++;
            continue;
        }

        // Ring closure: single digit 0-9 or %dd
        if ((ch >= '0' && ch <= '9') || ch === '%') {
            if (prevAtomIndex === null) {
                throw new Error(`Unexpected ring closure "${ch}" with no preceding atom at position ${i + 1}`);
            }
            let ringNum;
            if (ch === '%') {
                const digits = smiles.slice(i + 1, i + 3);
                if (!/^\d{2}$/.test(digits)) {
                    throw new Error(`Invalid two-digit ring number after "%" at position ${i + 1}`);
                }
                ringNum = parseInt(digits, 10);
                i += 3;
            } else {
                ringNum = parseInt(ch, 10);
                i++;
            }

            if (ringOpenings.has(ringNum)) {
                const opening = ringOpenings.get(ringNum);
                ringOpenings.delete(ringNum);

                let bondSym = pendingBond || opening.bondSymbol;
                if (pendingBond && opening.bondSymbol && pendingBond !== opening.bondSymbol) {
                    // Allow opposite stereo slashes on ring closure, reject mismatched orders
                    if (BOND_SYMBOL_TO_ORDER[pendingBond] !== BOND_SYMBOL_TO_ORDER[opening.bondSymbol]) {
                        throw new Error(`Conflicting bond types for ring closure ${ringNum}`);
                    }
                }
                addBond(opening.atomIndex, prevAtomIndex, bondSym);
            } else {
                ringOpenings.set(ringNum, {
                    atomIndex: prevAtomIndex,
                    bondSymbol: pendingBond,
                });
            }
            pendingBond = null;
            continue;
        }

        // Bracket atom [...]
        if (ch === '[') {
            const { atom, nextIndex } = parseBracketAtom(smiles, i);
            const atomIdx = atoms.length;
            atoms.push({
                id: atomIdx,
                ...atom,
                isImplicitH: false,
                hybridization: 'sp3',
                ringIds: [],
            });
            if (prevAtomIndex !== null) {
                addBond(prevAtomIndex, atomIdx, pendingBond);
            }
            prevAtomIndex = atomIdx;
            pendingBond = null;
            i = nextIndex;
            continue;
        }

        // Organic subset 2-letter (Cl, Br)
        const two = smiles.slice(i, i + 2);
        if (ORGANIC_TWO_LETTER.has(two)) {
            const atomIdx = atoms.length;
            atoms.push({
                id: atomIdx,
                element: two,
                isAromatic: false,
                isBracket: false,
                isotope: null,
                chirality: null,
                explicitH: 0,
                charge: 0,
                atomClass: null,
                isImplicitH: false,
                hybridization: 'sp3',
                ringIds: [],
            });
            if (prevAtomIndex !== null) {
                addBond(prevAtomIndex, atomIdx, pendingBond);
            }
            prevAtomIndex = atomIdx;
            pendingBond = null;
            i += 2;
            continue;
        }

        // Organic subset 1-letter
        if (ORGANIC_ONE_LETTER.has(ch) || AROMATIC_ORGANIC.has(ch) || ch === '*') {
            const isAromatic = AROMATIC_ORGANIC.has(ch);
            const element = isAromatic ? ch.toUpperCase() : ch;
            const atomIdx = atoms.length;
            atoms.push({
                id: atomIdx,
                element,
                isAromatic,
                isBracket: false,
                isotope: null,
                chirality: null,
                explicitH: 0,
                charge: 0,
                atomClass: null,
                isImplicitH: false,
                hybridization: 'sp3',
                ringIds: [],
            });
            if (prevAtomIndex !== null) {
                addBond(prevAtomIndex, atomIdx, pendingBond);
            }
            prevAtomIndex = atomIdx;
            pendingBond = null;
            i++;
            continue;
        }

        throw new Error(`Unrecognized SMILES character "${ch}" at position ${i + 1}`);
    }

    if (stack.length > 0) {
        throw new Error('Unclosed branch parenthesis "("');
    }

    if (ringOpenings.size > 0) {
        const unclosed = Array.from(ringOpenings.keys()).join(', ');
        throw new Error(`Unclosed ring closure(s): ${unclosed}`);
    }

    if (atoms.length === 0) {
        throw new Error('No atoms found in SMILES string');
    }

    // Detect rings on heavy atom graph
    const heavyAtomCount = atoms.length;
    const rings = detectRings(heavyAtomCount, bonds);

    // Mark atoms and bonds belonging to rings
    const ringEdgeSet = new Set();
    rings.forEach((ring, rIdx) => {
        for (let k = 0; k < ring.length; k++) {
            const u = ring[k];
            const v = ring[(k + 1) % ring.length];
            atoms[u].ringIds.push(rIdx);
            ringEdgeSet.add(u < v ? `${u}-${v}` : `${v}-${u}`);
        }
    });

    // Refine bonds: an implicit bond between two aromatic atoms NOT in the same ring (e.g. biphenyl) is single!
    for (const bond of bonds) {
        const key = bond.from < bond.to ? `${bond.from}-${bond.to}` : `${bond.to}-${bond.from}`;
        bond.isInRing = ringEdgeSet.has(key);

        if (!bond.explicit && bond.order === 1.5 && !bond.isInRing) {
            bond.order = 1;
            bond.isAromatic = false;
        }
    }

    // Check which rings are aromatic (all atoms aromatic)
    const ringInfo = rings.map((atomIndices, idx) => ({
        id: idx,
        atoms: atomIndices,
        size: atomIndices.length,
        isAromatic: atomIndices.every((ai) => atoms[ai].isAromatic),
    }));

    // Build heavy-atom bond lists for implicit H calculation
    const heavyBondsByAtom = Array.from({ length: heavyAtomCount }, () => []);
    for (const b of bonds) {
        heavyBondsByAtom[b.from].push(b);
        heavyBondsByAtom[b.to].push(b);
    }

    // Add implicit hydrogens
    for (let ai = 0; ai < heavyAtomCount; ai++) {
        const atom = atoms[ai];
        const hCount = computeImplicitH(atom, heavyBondsByAtom[ai]);
        for (let h = 0; h < hCount; h++) {
            const hIdx = atoms.length;
            atoms.push({
                id: hIdx,
                element: 'H',
                isAromatic: false,
                isBracket: false,
                isotope: null,
                chirality: null,
                explicitH: 0,
                charge: 0,
                atomClass: null,
                isImplicitH: true,
                parentAtomId: ai,
                hybridization: 's',
                ringIds: [],
            });
            bonds.push({
                from: ai,
                to: hIdx,
                order: 1,
                stereo: null,
                explicit: false,
                isAromatic: false,
                isInRing: false,
                isHydrogenBond: true,
            });
        }
    }

    // Build full adjacency list
    const adj = Array.from({ length: atoms.length }, () => []);
    for (let bi = 0; bi < bonds.length; bi++) {
        const b = bonds[bi];
        adj[b.from].push({ to: b.to, bond: b, bondIndex: bi });
        adj[b.to].push({ to: b.from, bond: b, bondIndex: bi });
    }

    assignHybridization(atoms, bonds, adj);

    return {
        smiles,
        atoms,
        bonds,
        adj,
        heavyAtomCount,
        rings: ringInfo,
    };
}
