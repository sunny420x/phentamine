/**
 * chemistry.js
 * Periodic table data, CPK colors, covalent/vdW radii, ideal bond lengths,
 * molecular formula / weight calculation, and curated sample molecules.
 */

export const ELEMENTS = {
    H:  { number: 1,  symbol: 'H',  name: 'Hydrogen',   nameTh: 'ไฮโดรเจน',    mass: 1.008,   color: 0xf1f5f9, covRadius: 0.31, vdwRadius: 1.20, valences: [1] },
    He: { number: 2,  symbol: 'He', name: 'Helium',     nameTh: 'ฮีเลียม',     mass: 4.0026,  color: 0xd9ffff, covRadius: 0.28, vdwRadius: 1.40, valences: [0] },
    Li: { number: 3,  symbol: 'Li', name: 'Lithium',    nameTh: 'ลิเทียม',     mass: 6.94,    color: 0xcc80ff, covRadius: 1.28, vdwRadius: 1.82, valences: [1] },
    Be: { number: 4,  symbol: 'Be', name: 'Beryllium',  nameTh: 'เบริลเลียม',  mass: 9.0122,  color: 0xc2ff00, covRadius: 0.96, vdwRadius: 1.53, valences: [2] },
    B:  { number: 5,  symbol: 'B',  name: 'Boron',      nameTh: 'โบรอน',       mass: 10.81,   color: 0xffb5b5, covRadius: 0.84, vdwRadius: 1.92, valences: [3] },
    C:  { number: 6,  symbol: 'C',  name: 'Carbon',     nameTh: 'คาร์บอน',     mass: 12.011,  color: 0x4b5563, covRadius: 0.76, vdwRadius: 1.70, valences: [4] },
    N:  { number: 7,  symbol: 'N',  name: 'Nitrogen',   nameTh: 'ไนโตรเจน',    mass: 14.007,  color: 0x3b82f6, covRadius: 0.71, vdwRadius: 1.55, valences: [3, 5] },
    O:  { number: 8,  symbol: 'O',  name: 'Oxygen',     nameTh: 'ออกซิเจน',    mass: 15.999,  color: 0xef4444, covRadius: 0.66, vdwRadius: 1.52, valences: [2] },
    F:  { number: 9,  symbol: 'F',  name: 'Fluorine',   nameTh: 'ฟลูออรีน',    mass: 18.998,  color: 0x4ade80, covRadius: 0.57, vdwRadius: 1.47, valences: [1] },
    Ne: { number: 10, symbol: 'Ne', name: 'Neon',       nameTh: 'นีออน',       mass: 20.180,  color: 0xb3e3f5, covRadius: 0.58, vdwRadius: 1.54, valences: [0] },
    Na: { number: 11, symbol: 'Na', name: 'Sodium',     nameTh: 'โซเดียม',     mass: 22.990,  color: 0xab5cf2, covRadius: 1.66, vdwRadius: 2.27, valences: [1] },
    Mg: { number: 12, symbol: 'Mg', name: 'Magnesium',  nameTh: 'แมกนีเซียม',  mass: 24.305,  color: 0x8aff00, covRadius: 1.41, vdwRadius: 1.73, valences: [2] },
    Al: { number: 13, symbol: 'Al', name: 'Aluminum',   nameTh: 'อะลูมิเนียม', mass: 26.982,  color: 0xbfa6a6, covRadius: 1.21, vdwRadius: 1.84, valences: [3] },
    Si: { number: 14, symbol: 'Si', name: 'Silicon',    nameTh: 'ซิลิคอน',     mass: 28.085,  color: 0xf0c8a0, covRadius: 1.11, vdwRadius: 2.10, valences: [4] },
    P:  { number: 15, symbol: 'P',  name: 'Phosphorus', nameTh: 'ฟอสฟอรัส',    mass: 30.974,  color: 0xf97316, covRadius: 1.07, vdwRadius: 1.80, valences: [3, 5] },
    S:  { number: 16, symbol: 'S',  name: 'Sulfur',     nameTh: 'กำมะถัน',     mass: 32.06,   color: 0xfacc15, covRadius: 1.05, vdwRadius: 1.80, valences: [2, 4, 6] },
    Cl: { number: 17, symbol: 'Cl', name: 'Chlorine',   nameTh: 'คลอรีน',      mass: 35.45,   color: 0x22c55e, covRadius: 1.02, vdwRadius: 1.75, valences: [1] },
    Ar: { number: 18, symbol: 'Ar', name: 'Argon',      nameTh: 'อาร์กอน',     mass: 39.948,  color: 0x80d1e3, covRadius: 1.06, vdwRadius: 1.88, valences: [0] },
    K:  { number: 19, symbol: 'K',  name: 'Potassium',  nameTh: 'โพแทสเซียม',  mass: 39.098,  color: 0x8f40d4, covRadius: 2.03, vdwRadius: 2.75, valences: [1] },
    Ca: { number: 20, symbol: 'Ca', name: 'Calcium',    nameTh: 'แคลเซียม',    mass: 40.078,  color: 0x3dff00, covRadius: 1.76, vdwRadius: 2.31, valences: [2] },
    Ti: { number: 22, symbol: 'Ti', name: 'Titanium',   nameTh: 'ไทเทเนียม',   mass: 47.867,  color: 0xbfc2c7, covRadius: 1.60, vdwRadius: 2.00, valences: [4] },
    Cr: { number: 24, symbol: 'Cr', name: 'Chromium',   nameTh: 'โครเมียม',    mass: 51.996,  color: 0x8a99c7, covRadius: 1.39, vdwRadius: 2.00, valences: [3, 6] },
    Mn: { number: 25, symbol: 'Mn', name: 'Manganese',  nameTh: 'แมงกานีส',    mass: 54.938,  color: 0x9c7ac7, covRadius: 1.39, vdwRadius: 2.00, valences: [2, 4, 7] },
    Fe: { number: 26, symbol: 'Fe', name: 'Iron',       nameTh: 'เหล็ก',       mass: 55.845,  color: 0xe06633, covRadius: 1.32, vdwRadius: 2.00, valences: [2, 3] },
    Co: { number: 27, symbol: 'Co', name: 'Cobalt',     nameTh: 'โคบอลต์',     mass: 58.933,  color: 0xf090a0, covRadius: 1.26, vdwRadius: 2.00, valences: [2, 3] },
    Ni: { number: 28, symbol: 'Ni', name: 'Nickel',     nameTh: 'นิกเกิล',     mass: 58.693,  color: 0x50d050, covRadius: 1.24, vdwRadius: 1.63, valences: [2] },
    Cu: { number: 29, symbol: 'Cu', name: 'Copper',     nameTh: 'ทองแดง',      mass: 63.546,  color: 0xc88033, covRadius: 1.32, vdwRadius: 1.40, valences: [1, 2] },
    Zn: { number: 30, symbol: 'Zn', name: 'Zinc',       nameTh: 'สังกะสี',     mass: 65.38,   color: 0x7d80b0, covRadius: 1.22, vdwRadius: 1.39, valences: [2] },
    Ga: { number: 31, symbol: 'Ga', name: 'Gallium',    nameTh: 'แกลเลียม',    mass: 69.723,  color: 0xc28f8f, covRadius: 1.22, vdwRadius: 1.87, valences: [3] },
    Ge: { number: 32, symbol: 'Ge', name: 'Germanium',  nameTh: 'เจอร์เมเนียม', mass: 72.630, color: 0x668f8f, covRadius: 1.20, vdwRadius: 2.11, valences: [4] },
    As: { number: 33, symbol: 'As', name: 'Arsenic',    nameTh: 'สารหนู',      mass: 74.922,  color: 0xbd80e3, covRadius: 1.19, vdwRadius: 1.85, valences: [3, 5] },
    Se: { number: 34, symbol: 'Se', name: 'Selenium',   nameTh: 'ซีลีเนียม',   mass: 78.971,  color: 0xffa100, covRadius: 1.20, vdwRadius: 1.90, valences: [2, 4, 6] },
    Br: { number: 35, symbol: 'Br', name: 'Bromine',    nameTh: 'โบรมีน',      mass: 79.904,  color: 0xb91c1c, covRadius: 1.20, vdwRadius: 1.85, valences: [1] },
    Pd: { number: 46, symbol: 'Pd', name: 'Palladium',  nameTh: 'แพลเลเดียม',  mass: 106.42,  color: 0x006985, covRadius: 1.39, vdwRadius: 1.63, valences: [2, 4] },
    Ag: { number: 47, symbol: 'Ag', name: 'Silver',     nameTh: 'เงิน',        mass: 107.87,  color: 0xc0c0c0, covRadius: 1.45, vdwRadius: 1.72, valences: [1] },
    Sn: { number: 50, symbol: 'Sn', name: 'Tin',        nameTh: 'ดีบุก',       mass: 118.71,  color: 0x668080, covRadius: 1.39, vdwRadius: 2.17, valences: [2, 4] },
    Sb: { number: 51, symbol: 'Sb', name: 'Antimony',   nameTh: 'พลวง',        mass: 121.76,  color: 0x9e63b5, covRadius: 1.39, vdwRadius: 2.06, valences: [3, 5] },
    Te: { number: 52, symbol: 'Te', name: 'Tellurium',  nameTh: 'เทลลูเรียม',  mass: 127.60,  color: 0xd47a00, covRadius: 1.38, vdwRadius: 2.06, valences: [2, 4, 6] },
    I:  { number: 53, symbol: 'I',  name: 'Iodine',     nameTh: 'ไอโอดีน',     mass: 126.90,  color: 0x9333ea, covRadius: 1.39, vdwRadius: 1.98, valences: [1] },
    Pt: { number: 78, symbol: 'Pt', name: 'Platinum',   nameTh: 'แพลทินัม',    mass: 195.08,  color: 0xd0d0e0, covRadius: 1.36, vdwRadius: 1.75, valences: [2, 4] },
    Au: { number: 79, symbol: 'Au', name: 'Gold',       nameTh: 'ทองคำ',       mass: 196.97,  color: 0xffd123, covRadius: 1.36, vdwRadius: 1.66, valences: [1, 3] },
    Hg: { number: 80, symbol: 'Hg', name: 'Mercury',    nameTh: 'ปรอท',        mass: 200.59,  color: 0xb8b8d0, covRadius: 1.32, vdwRadius: 1.55, valences: [1, 2] },
    Pb: { number: 82, symbol: 'Pb', name: 'Lead',       nameTh: 'ตะกั่ว',      mass: 207.2,   color: 0x575961, covRadius: 1.46, vdwRadius: 2.02, valences: [2, 4] },
    Bi: { number: 83, symbol: 'Bi', name: 'Bismuth',    nameTh: 'บิสมัท',      mass: 208.98,  color: 0x9e4fb5, covRadius: 1.48, vdwRadius: 2.07, valences: [3, 5] },
};

const FALLBACK_ELEMENT = {
    number: 0,
    symbol: 'X',
    name: 'Unknown',
    nameTh: 'ไม่ระบุ',
    mass: 12.0,
    color: 0xec4899,
    covRadius: 0.80,
    vdwRadius: 1.70,
    valences: [4],
};

export function getElementData(symbol) {
    return ELEMENTS[symbol] || { ...FALLBACK_ELEMENT, symbol, name: symbol, nameTh: symbol };
}

// Experimental / standard bond lengths in Angstroms
const SPECIFIC_BOND_LENGTHS = {
    'C-C:1': 1.54, 'C-C:1.5': 1.40, 'C-C:2': 1.34, 'C-C:3': 1.20,
    'C-H:1': 1.09,
    'C-N:1': 1.47, 'C-N:1.5': 1.34, 'C-N:2': 1.28, 'C-N:3': 1.16,
    'C-O:1': 1.43, 'C-O:1.5': 1.36, 'C-O:2': 1.23, 'C-O:3': 1.13,
    'C-S:1': 1.82, 'C-S:1.5': 1.71, 'C-S:2': 1.61,
    'C-P:1': 1.84, 'C-P:2': 1.67,
    'C-F:1': 1.35, 'C-Cl:1': 1.77, 'C-Br:1': 1.94, 'C-I:1': 2.14,
    'N-H:1': 1.01,
    'N-N:1': 1.45, 'N-N:1.5': 1.33, 'N-N:2': 1.25, 'N-N:3': 1.10,
    'N-O:1': 1.40, 'N-O:1.5': 1.26, 'N-O:2': 1.22,
    'O-H:1': 0.96,
    'O-O:1': 1.48, 'O-O:2': 1.21,
    'S-H:1': 1.34, 'S-O:1': 1.58, 'S-O:2': 1.44, 'S-S:1': 2.05,
    'P-O:1': 1.63, 'P-O:2': 1.48, 'P-H:1': 1.42,
    'H-H:1': 0.74,
};

export function getIdealBondLength(elA, elB, order = 1) {
    const pair = elA <= elB ? `${elA}-${elB}` : `${elB}-${elA}`;
    const key = `${pair}:${order}`;
    if (SPECIFIC_BOND_LENGTHS[key]) {
        return SPECIFIC_BOND_LENGTHS[key];
    }
    const a = getElementData(elA);
    const b = getElementData(elB);
    let len = a.covRadius + b.covRadius;
    if (order === 1.5) len -= 0.13;
    else if (order === 2) len -= 0.21;
    else if (order >= 3) len -= 0.34;
    return Math.max(0.75, len);
}

const SUBSCRIPT_MAP = {
    '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
    '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
};

const SUPERSCRIPT_MAP = {
    '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
    '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
    '+': '⁺', '-': '⁻',
};

export function toSubscript(num) {
    return String(num).split('').map((c) => SUBSCRIPT_MAP[c] || c).join('');
}

export function formatCharge(charge) {
    if (!charge) return '';
    const abs = Math.abs(charge);
    const sign = charge > 0 ? '+' : '-';
    const raw = abs === 1 ? sign : `${abs}${sign}`;
    return raw.split('').map((c) => SUPERSCRIPT_MAP[c] || c).join('');
}

export function hexToCss(hex) {
    return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Computes formula (Hill system), molecular weight, element counts, and structural stats.
 */
export function computeMoleculeInfo(molecule) {
    const counts = {};
    let molecularWeight = 0;
    let heavyAtomCount = 0;
    let hydrogenCount = 0;
    let netCharge = 0;

    for (const atom of molecule.atoms) {
        const el = getElementData(atom.element);
        counts[atom.element] = (counts[atom.element] || 0) + 1;
        molecularWeight += atom.isotope ? atom.isotope : el.mass;
        netCharge += atom.charge || 0;
        if (atom.element === 'H') hydrogenCount++;
        else heavyAtomCount++;
    }

    // Hill system ordering: C first, then H, then remaining alphabetically.
    // If no C, purely alphabetical.
    const symbols = Object.keys(counts);
    let ordered;
    if (counts.C) {
        const rest = symbols.filter((s) => s !== 'C' && s !== 'H').sort();
        ordered = ['C', ...(counts.H ? ['H'] : []), ...rest];
    } else {
        ordered = symbols.sort();
    }

    const formulaPlain = ordered.map((s) => (counts[s] > 1 ? `${s}${counts[s]}` : s)).join('');
    const formulaPretty = ordered.map((s) => (counts[s] > 1 ? `${s}${toSubscript(counts[s])}` : s)).join('') + formatCharge(netCharge);

    const heavyBonds = molecule.bonds.filter((b) => {
        const a = molecule.atoms[b.from];
        const c = molecule.atoms[b.to];
        return a.element !== 'H' && c.element !== 'H';
    }).length;

    const elementsLegend = ordered.map((symbol) => {
        const data = getElementData(symbol);
        return {
            symbol,
            name: data.name,
            nameTh: data.nameTh,
            count: counts[symbol],
            color: hexToCss(data.color),
        };
    });

    const admet = computeDrugLikeness(molecule, { molecularWeight });

    return {
        formulaPlain,
        formulaPretty,
        molecularWeight,
        totalAtoms: molecule.atoms.length,
        heavyAtomCount,
        hydrogenCount,
        totalBonds: molecule.bonds.length,
        heavyBonds,
        ringCount: (molecule.rings || []).length,
        netCharge,
        elementsLegend,
        admet,
    };
}

/**
 * Computes Drug-Likeness & CNS ADMET descriptors purely client-side:
 * - Ertl Topological Polar Surface Area (TPSA, Å²)
 * - Wildman-Crippen Atomic cLogP
 * - H-Bond Donors (HBD), H-Bond Acceptors (HBA), Rotatable Bonds
 * - Lipinski's Rule of 5 (Ro5) & Veber Oral Bioavailability
 * - CNS MPO (0-6) & Passive Blood-Brain Barrier (BBB) Permeability prediction
 */
export function computeDrugLikeness(molecule, { molecularWeight = null } = {}) {
    const atoms = molecule?.atoms || [];
    const bonds = molecule?.bonds || [];
    const n = atoms.length;

    let mw = molecularWeight;
    if (mw === null || mw === undefined) {
        mw = 0;
        for (const a of atoms) {
            mw += a.isotope ? a.isotope : getElementData(a.element).mass;
        }
    }

    // Build adjacency list safely (works for both SMILES-parsed and SDF/PDB-imported molecules)
    const adj = Array.from({ length: n }, () => []);
    for (let bi = 0; bi < bonds.length; bi++) {
        const b = bonds[bi];
        if (b.from >= 0 && b.from < n && b.to >= 0 && b.to < n) {
            adj[b.from].push({ to: b.to, bond: b });
            adj[b.to].push({ to: b.from, bond: b });
        }
    }

    // Detect 3-membered rings for exact Ertl TPSA
    const inRing3 = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        if (atoms[i].element === 'H') continue;
        const nbs = adj[i].map((e) => e.to).filter((t) => atoms[t].element !== 'H');
        for (let a = 0; a < nbs.length; a++) {
            for (let b = a + 1; b < nbs.length; b++) {
                if (adj[nbs[a]].some((e) => e.to === nbs[b])) {
                    inRing3[i] = 1;
                    inRing3[nbs[a]] = 1;
                    inRing3[nbs[b]] = 1;
                }
            }
        }
    }

    // Detect general ring membership for bonds (BFS cycle check when b.isInRing is absent)
    const isBondInRing = (bond) => {
        if (typeof bond.isInRing === 'boolean') return bond.isInRing;
        if (bond.isAromatic) return true;
        const visited = new Uint8Array(n);
        const queue = [bond.from];
        visited[bond.from] = 1;
        while (queue.length > 0) {
            const cur = queue.shift();
            for (const e of adj[cur]) {
                if (e.bond === bond) continue;
                if (e.to === bond.to) return true;
                if (!visited[e.to] && atoms[e.to].element !== 'H') {
                    visited[e.to] = 1;
                    queue.push(e.to);
                }
            }
        }
        return false;
    };

    let hbd = 0;
    let hba = 0;
    let tpsa = 0;
    let clogp = 0;
    let hasCarboxylicAcid = false;
    let hasPermanentCharge = false;

    for (let i = 0; i < n; i++) {
        const atom = atoms[i];
        const el = atom.element;
        const q = atom.charge || 0;
        const edges = adj[i];

        if (el === 'H') {
            const parentEdge = edges[0];
            const parentEl = parentEdge ? atoms[parentEdge.to].element : 'C';
            if (parentEl === 'C') clogp += 0.123;
            else if (parentEl === 'N' || parentEl === 'O') clogp += 0.214;
            else clogp += 0.112;
            continue;
        }

        let hCount = 0;
        let sHeavy = 0;
        let dHeavy = 0;
        let tHeavy = 0;
        let aHeavy = 0;
        let heteroHeavy = 0;
        let cHeavy = 0;
        let hasDoubleO = false;
        let hasSingleOH = false;
        let bondedToCarbonyl = false;

        for (const e of edges) {
            const nb = atoms[e.to];
            if (nb.element === 'H') {
                hCount++;
                continue;
            }
            if (nb.element === 'C') cHeavy++;
            else heteroHeavy++;

            if (e.bond.isAromatic || e.bond.order === 1.5) aHeavy++;
            else if (e.bond.order >= 3) tHeavy++;
            else if (e.bond.order === 2) dHeavy++;
            else sHeavy++;

            if (nb.element === 'O' && e.bond.order === 2) hasDoubleO = true;
            if (nb.element === 'O' && e.bond.order === 1) {
                const oHasH = adj[e.to].some((oe) => atoms[oe.to].element === 'H');
                if (oHasH || (nb.charge || 0) < 0) hasSingleOH = true;
            }
            if (nb.element === 'C' && e.bond.order === 1) {
                if (adj[e.to].some((ce) => ce.bond.order === 2 && atoms[ce.to].element === 'O')) {
                    bondedToCarbonyl = true;
                }
            }
        }

        const isAromatic = Boolean(atom.isAromatic) || aHeavy >= 2;

        // Carboxylic acid detection (-C(=O)OH or -C(=O)O-)
        if (el === 'C' && hasDoubleO && hasSingleOH) {
            hasCarboxylicAcid = true;
        }

        // Permanent quaternary ammonium or formal ion check
        if (el === 'N' && q > 0 && hCount === 0 && (sHeavy + aHeavy) >= 4) {
            hasPermanentCharge = true;
        }

        // Lipinski / RDKit HBD (N or O atoms with >= 1 H) & HBA (N + O atoms)
        if ((el === 'N' || el === 'O') && hCount > 0) {
            hbd += 1;
        }
        if (el === 'N' || el === 'O') {
            hba += 1;
        }

        // --- Ertl TPSA (Å²) ---
        if (el === 'N') {
            if (q === 0) {
                if (isAromatic) {
                    if (hCount >= 1) tpsa += 15.79;
                    else if (dHeavy >= 1) tpsa += 8.39;
                    else if (sHeavy >= 1) tpsa += 4.93;
                    else tpsa += 12.89;
                } else if (tHeavy >= 1) {
                    tpsa += 23.79;
                } else if (dHeavy >= 2) {
                    tpsa += 13.60;
                } else if (dHeavy === 1) {
                    tpsa += hCount >= 1 ? 23.85 : 12.36;
                } else if (hCount >= 2) {
                    tpsa += 26.02;
                } else if (hCount === 1) {
                    tpsa += inRing3[i] ? 21.94 : 12.03;
                } else {
                    tpsa += inRing3[i] ? 3.01 : 3.24;
                }
            } else if (q > 0) {
                if (isAromatic) tpsa += hCount >= 1 ? 14.14 : 3.88;
                else if (dHeavy >= 1 && sHeavy >= 2) tpsa += 11.68; // nitro
                else if (hCount >= 3) tpsa += 27.64;
                else if (hCount === 2) tpsa += 16.61;
                else if (hCount === 1) tpsa += 4.44;
            }
        } else if (el === 'O') {
            if (q < 0) {
                tpsa += 23.06;
            } else if (isAromatic) {
                tpsa += 13.14;
            } else if (dHeavy >= 1) {
                tpsa += 17.07;
            } else if (hCount >= 1) {
                tpsa += 20.23;
            } else {
                tpsa += inRing3[i] ? 12.53 : 9.23;
            }
        }

        // --- Wildman-Crippen Atomic cLogP ---
        if (el === 'C') {
            if (isAromatic) {
                if (heteroHeavy > 0) clogp += 0.001;
                else if (hCount > 0) clogp += 0.158;
                else clogp += 0.296;
            } else if (hasDoubleO) {
                clogp += hasSingleOH ? -0.278 : -0.145;
            } else if (tHeavy >= 1) {
                clogp += heteroHeavy > 0 ? 0.015 : 0.337;
            } else if (dHeavy >= 1) {
                clogp += heteroHeavy > 0 ? 0.045 : 0.155;
            } else if (heteroHeavy > 0) {
                if (hCount >= 3) clogp += -0.203;
                else if (hCount === 2) clogp += -0.205;
                else if (hCount === 1) clogp += -0.205;
                else clogp += -0.205;
            } else {
                if (hCount >= 3) clogp += 0.144;
                else if (hCount === 2) clogp += 0.144;
                else if (hCount === 1) clogp += 0.144;
                else clogp += 0.144;
            }
        } else if (el === 'N') {
            if (isAromatic) {
                if (hCount > 0) clogp += -0.324;
                else if (sHeavy >= 1) clogp += -0.060; // N-alkylated pyrrole/purine N (no HBA lone pair)
                else clogp += -0.324; // pyridine-like :n:
            } else if (tHeavy >= 1) {
                clogp += -0.566; // nitrile
            } else if (q > 0 && dHeavy >= 1) {
                clogp += -0.340; // nitro
            } else if (bondedToCarbonyl) {
                clogp += -0.450; // amide
            } else if (dHeavy >= 1) {
                clogp += -0.210; // imine
            } else if (hCount >= 2) {
                clogp += -0.950; // primary amine
            } else if (hCount === 1) {
                clogp += -0.550; // secondary amine
            } else {
                clogp += -0.200; // tertiary amine
            }
        } else if (el === 'O') {
            if (q < 0) clogp += -0.775;
            else if (dHeavy >= 1) clogp += -0.245; // carbonyl =O
            else if (hCount >= 1) clogp += (cHeavy > 0 && adj[i].some((e) => atoms[e.to].isAromatic)) ? -0.153 : -0.289;
            else clogp += -0.419; // ether / ester -O-
        } else if (el === 'F') {
            clogp += 0.420;
        } else if (el === 'Cl') {
            clogp += 0.689;
        } else if (el === 'Br') {
            clogp += 0.846;
        } else if (el === 'I') {
            clogp += 0.886;
        } else if (el === 'S') {
            clogp += isAromatic ? 0.624 : (dHeavy >= 1 ? -0.002 : 0.648);
        } else if (el === 'P') {
            clogp += 0.861;
        }
    }

    // Count rotatable bonds (non-ring single heavy-heavy bonds, excluding terminal & amide C-N)
    let rotatableBonds = 0;
    for (const b of bonds) {
        const a = atoms[b.from];
        const c = atoms[b.to];
        if (!a || !c || a.element === 'H' || c.element === 'H') continue;
        if (b.order !== 1 || b.isAromatic) continue;
        if (isBondInRing(b)) continue;

        const degA = adj[b.from].filter((e) => atoms[e.to].element !== 'H').length;
        const degC = adj[b.to].filter((e) => atoms[e.to].element !== 'H').length;
        if (degA <= 1 || degC <= 1) continue;

        // Exclude rigid amide C(=O)-N bond
        const isAmide =
            (a.element === 'C' && c.element === 'N' && adj[b.from].some((e) => e.bond.order === 2 && atoms[e.to].element === 'O')) ||
            (c.element === 'C' && a.element === 'N' && adj[b.to].some((e) => e.bond.order === 2 && atoms[e.to].element === 'O'));
        if (isAmide) continue;

        rotatableBonds++;
    }

    const roundedMw = Number(mw.toFixed(2));
    const roundedLogP = Number(clogp.toFixed(2));
    const roundedTpsa = Number(tpsa.toFixed(1));

    // Lipinski's Rule of 5
    const lipinskiChecks = {
        mw: roundedMw <= 500,
        logp: roundedLogP <= 5,
        hbd: hbd <= 5,
        hba: hba <= 10,
    };
    const lipinskiViolations = Object.values(lipinskiChecks).filter((ok) => !ok).length;
    const lipinskiPass = lipinskiViolations <= 1;

    // Veber oral bioavailability rules
    const veberPass = rotatableBonds <= 10 && roundedTpsa <= 140;

    // Pfizer CNS MPO (0.0 - 6.0 desirability score)
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    const dLogP = roundedLogP <= 3 ? 1 : (roundedLogP >= 5 ? 0 : (5 - roundedLogP) / 2);
    const dMw = roundedMw <= 360 ? 1 : (roundedMw >= 500 ? 0 : (500 - roundedMw) / 140);
    let dTpsa = 1;
    if (roundedTpsa < 20) dTpsa = clamp01(0.5 + (roundedTpsa / 40));
    else if (roundedTpsa > 90) dTpsa = clamp01((120 - roundedTpsa) / 30);
    else if (roundedTpsa > 60) dTpsa = clamp01(1 - ((roundedTpsa - 60) / 60) * 0.3);
    const dHbd = hbd === 0 ? 1 : (hbd >= 4 ? 0 : 1 - hbd * 0.25);
    const dRot = rotatableBonds <= 5 ? 1 : (rotatableBonds >= 10 ? 0 : (10 - rotatableBonds) / 5);
    const cnsMpo = Number((((dLogP + dMw + dTpsa + dHbd + dRot) / 5) * 6).toFixed(1));

    // Passive Blood-Brain Barrier (BBB) Permeability prediction (BOILED-Egg + CNS heuristics)
    const bbbReasons = [];
    if (roundedTpsa > 90) bbbReasons.push('tpsaHigh');
    else if (roundedTpsa > 65) bbbReasons.push('tpsaMid');
    if (hbd > 3) bbbReasons.push('hbdHigh');
    else if (hbd === 3) bbbReasons.push('hbdMid');
    if (roundedMw > 500) bbbReasons.push('mwHigh');
    else if (roundedMw > 450) bbbReasons.push('mwMid');
    if (roundedLogP < -0.3) bbbReasons.push('logpLow');
    else if (roundedLogP > 5.5) bbbReasons.push('logpHigh');
    if (hasCarboxylicAcid) bbbReasons.push('acidic');
    if (hasPermanentCharge) bbbReasons.push('charged');

    let bbbTier = 'high';
    const smallNeutralCns = roundedMw <= 250 && hbd === 0 && !hasCarboxylicAcid && !hasPermanentCharge && roundedTpsa <= 65 && roundedLogP >= -0.6;
    if (smallNeutralCns) {
        bbbTier = 'high';
    } else if (
        hasPermanentCharge ||
        roundedTpsa > 90 ||
        hbd > 3 ||
        roundedMw > 500 ||
        roundedLogP < -0.5 ||
        roundedLogP > 6.0 ||
        (hbd >= 3 && (roundedTpsa > 65 || roundedLogP < 1.3))
    ) {
        bbbTier = 'low';
    } else if (
        hasCarboxylicAcid ||
        roundedTpsa > 65 ||
        hbd >= 3 ||
        roundedMw > 450 ||
        roundedLogP < 0.2 ||
        roundedLogP > 5.0 ||
        rotatableBonds > 8
    ) {
        bbbTier = 'moderate';
    }

    return {
        mw: roundedMw,
        clogp: roundedLogP,
        tpsa: roundedTpsa,
        hbd,
        hba,
        rotatableBonds,
        lipinskiChecks,
        lipinskiViolations,
        lipinskiPass,
        veberPass,
        cnsMpo,
        bbbTier, // 'high' | 'moderate' | 'low'
        bbbReasons,
        hasCarboxylicAcid,
    };
}

export const SAMPLE_MOLECULES = [
    {
        name: 'Caffeine',
        nameTh: 'คาเฟอีน',
        smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C',
        category: 'Alkaloid',
    },
    {
        name: 'Aspirin',
        nameTh: 'แอสไพริน',
        smiles: 'CC(=O)Oc1ccccc1C(=O)O',
        category: 'Analgesic',
    },
    {
        name: 'Amphetamine',
        nameTh: 'แอมเฟตามีน',
        smiles: 'CC(N)Cc1ccccc1',
        category: 'Phenethylamine',
    },
    {
        name: 'Dopamine',
        nameTh: 'โดพามีน',
        smiles: 'NCCc1ccc(O)c(O)c1',
        category: 'Neurotransmitter',
    },
    {
        name: 'Paracetamol',
        nameTh: 'พาราเซตามอล',
        smiles: 'CC(=O)Nc1ccc(O)cc1',
        category: 'Analgesic',
    },
    {
        name: 'Ibuprofen',
        nameTh: 'ไอบูโพรเฟน',
        smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1',
        category: 'NSAID',
    },
    {
        name: 'Glucose',
        nameTh: 'กลูโคส',
        smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O',
        category: 'Sugar',
    },
    {
        name: 'Adenine',
        nameTh: 'อะดีนีน',
        smiles: 'Nc1ncnc2[nH]cnc12',
        category: 'Nucleobase',
    },
    {
        name: 'Cyclohexane',
        nameTh: 'ไซโคลเฮกเซน',
        smiles: 'C1CCCCC1',
        category: 'Cycloalkane',
    },
    {
        name: 'Benzene',
        nameTh: 'เบนซีน',
        smiles: 'c1ccccc1',
        category: 'Aromatic',
    },
    {
        name: 'Nitrobenzene',
        nameTh: 'ไนโตรเบนซีน',
        smiles: '[O-][N+](=O)c1ccccc1',
        category: 'Charged',
    },
    {
        name: 'Ethanol',
        nameTh: 'เอทานอล',
        smiles: 'CCO',
        category: 'Alcohol',
    },
];
