/**
 * structureIO.js
 * Standards-compliant MDL V2000 (.sdf / .mol) and PDB (.pdb) serializer & parser
 * supporting full round-trip export and re-import for:
 *  - Small molecules (.sdf, .pdb)
 *  - Multi-pose docked ligands (.sdf)
 *  - Proteins (.pdb)
 *  - Full Protein + Docked Ligand Complexes (.pdb)
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getElementData } from './js/chemistry.js';
import {
    PDB_CACHE_DIR,
    parsePDBStructure,
    computeProteinStats,
    extractUniProtId,
} from './proteinService.js';
import {
    extractDockingAtomsFromPDB,
    extractDockingAtomsFromSchematic,
    prepareLigandForDocking,
} from './dockingService.js';

// --- MDL V2000 (.sdf / .mol) Serialization ---

function sanitizeTitle(str, fallback = 'PentamineMolecule') {
    const clean = String(str || fallback).replace(/[\r\n]+/g, ' ').trim();
    return clean.slice(0, 78) || fallback;
}

/**
 * Serializes a single 3D molecule ({ atoms, bonds }) into an MDL V2000 Molblock.
 */
export function serializeMolblockV2000({ name = 'PentamineMolecule', atoms = [], bonds = [] }) {
    const lines = [
        sanitizeTitle(name),
        '  Pentamine3D          3D',
        '',
        `${String(atoms.length).padStart(3, ' ')}${String(bonds.length).padStart(3, ' ')}  0  0  0  0  0  0  0  0999 V2000`,
    ];

    const charges = [];
    atoms.forEach((a, idx) => {
        const pos = a.position || a;
        const x = Number(pos.x || 0).toFixed(4).padStart(10, ' ');
        const y = Number(pos.y || 0).toFixed(4).padStart(10, ' ');
        const z = Number(pos.z || 0).toFixed(4).padStart(10, ' ');
        const sym = String(a.element || 'C').padEnd(3, ' ');
        lines.push(`${x}${y}${z} ${sym} 0  0  0  0  0  0  0  0  0  0  0  0`);
        if (a.charge && Number.isInteger(a.charge) && a.charge !== 0) {
            charges.push([idx + 1, a.charge]);
        }
    });

    for (const b of bonds) {
        const a1 = String(b.from + 1).padStart(3, ' ');
        const a2 = String(b.to + 1).padStart(3, ' ');
        const orderCode = (b.isAromatic || b.order === 1.5)
            ? 4
            : Math.max(1, Math.min(3, Math.round(b.order || 1)));
        const ord = String(orderCode).padStart(3, ' ');
        lines.push(`${a1}${a2}${ord}  0  0  0  0`);
    }

    // Standard V2000 formal charge lines (up to 8 entries per line)
    for (let i = 0; i < charges.length; i += 8) {
        const slice = charges.slice(i, i + 8);
        const parts = slice.map(([atomIdx, chg]) =>
            `${String(atomIdx).padStart(4, ' ')}${String(chg).padStart(4, ' ')}`
        ).join('');
        lines.push(`M  CHG${String(slice.length).padStart(3, ' ')}${parts}`);
    }

    lines.push('M  END');
    return lines.join('\n');
}

/**
 * Serializes one or more molecule records ({ name, atoms, bonds, properties }) into a standard .sdf file.
 */
export function serializeSDF(records = []) {
    const blocks = [];
    for (const rec of records) {
        const lines = [serializeMolblockV2000(rec)];
        const props = rec.properties || {};
        for (const [k, v] of Object.entries(props)) {
            if (v === undefined || v === null || v === '') continue;
            lines.push(`> <${k}>`);
            lines.push(String(v).replace(/\r?\n/g, ' '));
            lines.push('');
        }
        lines.push('$$$$');
        blocks.push(lines.join('\n'));
    }
    return blocks.join('\n') + '\n';
}

// --- MDL V2000 (.sdf / .mol) Parsing ---

function detectRingsSimple(atomCount, bonds) {
    const adj = Array.from({ length: atomCount }, () => []);
    bonds.forEach((b, idx) => {
        adj[b.from].push({ to: b.to, idx });
        adj[b.to].push({ to: b.from, idx });
    });

    const ringMap = new Map();
    for (let bi = 0; bi < bonds.length; bi++) {
        const start = bonds[bi].from;
        const target = bonds[bi].to;
        const prev = new Int32Array(atomCount).fill(-1);
        const dist = new Int32Array(atomCount).fill(-1);
        const q = [start];
        dist[start] = 0;
        let head = 0, found = false;
        while (head < q.length) {
            const u = q[head++];
            if (dist[u] >= 9) continue;
            for (const e of adj[u]) {
                if (e.idx === bi) continue;
                if (dist[e.to] === -1) {
                    dist[e.to] = dist[u] + 1;
                    prev[e.to] = u;
                    if (e.to === target) { found = true; break; }
                    q.push(e.to);
                }
            }
            if (found) break;
        }
        if (found) {
            const cycle = [];
            let cur = target;
            while (cur !== -1) { cycle.push(cur); cur = prev[cur]; }
            const key = [...cycle].sort((a, b) => a - b).join(',');
            if (!ringMap.has(key)) ringMap.set(key, cycle);
        }
    }

    const rings = Array.from(ringMap.values()).sort((a, b) => a.length - b.length);
    return rings.map((atoms, id) => ({
        id,
        atoms,
        size: atoms.length,
        isAromatic: false,
    }));
}

function finalizeImportedMolecule({ atoms, bonds, name, iupacName = null, smiles = null, properties = {} }) {
    // Center coordinates around (0, 0, 0) for clean 3D viewing
    if (atoms.length > 0) {
        let cx = 0, cy = 0, cz = 0;
        for (const a of atoms) {
            cx += a.position.x; cy += a.position.y; cz += a.position.z;
        }
        cx /= atoms.length; cy /= atoms.length; cz /= atoms.length;
        for (const a of atoms) {
            a.position.x = Number((a.position.x - cx).toFixed(4));
            a.position.y = Number((a.position.y - cy).toFixed(4));
            a.position.z = Number((a.position.z - cz).toFixed(4));
        }
    }

    const rings = detectRingsSimple(atoms.length, bonds);
    const ringEdgeSet = new Set();
    rings.forEach((ring, rIdx) => {
        for (let k = 0; k < ring.atoms.length; k++) {
            const u = ring.atoms[k];
            const v = ring.atoms[(k + 1) % ring.atoms.length];
            atoms[u].ringIds.push(rIdx);
            ringEdgeSet.add(u < v ? `${u}-${v}` : `${v}-${u}`);
        }
    });
    for (const b of bonds) {
        const key = b.from < b.to ? `${b.from}-${b.to}` : `${b.to}-${b.from}`;
        b.isInRing = ringEdgeSet.has(key);
    }

    const adj = Array.from({ length: atoms.length }, () => []);
    bonds.forEach((b, bi) => {
        adj[b.from].push({ to: b.to, bond: b, bondIndex: bi });
        adj[b.to].push({ to: b.from, bond: b, bondIndex: bi });
    });

    // Assign simple hybridization for hover tooltips
    for (let i = 0; i < atoms.length; i++) {
        const a = atoms[i];
        const maxOrd = adj[i].reduce((m, e) => Math.max(m, e.bond.order), 0);
        if (a.element === 'H') a.hybridization = 's';
        else if (maxOrd >= 3) a.hybridization = 'sp';
        else if (maxOrd === 2 || maxOrd === 1.5 || a.isAromatic) a.hybridization = 'sp2';
        else a.hybridization = 'sp3';
    }

    const heavyAtomCount = atoms.filter((a) => a.element !== 'H').length;

    return {
        kind: 'molecule',
        name: name || iupacName || 'Imported Molecule',
        iupacName: iupacName || name || null,
        smiles: smiles || '',
        properties,
        molecule: {
            smiles: smiles || '',
            atoms,
            bonds,
            heavyAtomCount,
            rings,
        },
    };
}

/**
 * Parses an MDL V2000 .sdf or .mol string (uses the first record if multi-record SDF).
 */
export function parseSDF(rawText) {
    const text = (rawText || '').replace(/\r\n/g, '\n');
    const blocks = text.split(/^\$\$\$\$$/m).map((b) => b.trim()).filter(Boolean);
    if (blocks.length === 0) {
        throw new Error('No molecule records found in SDF/MOL file');
    }

    const block = blocks[0];
    const lines = block.split('\n');
    if (lines.length < 4) {
        throw new Error('Invalid SDF/MOL header format');
    }

    const titleLine = lines[0].trim();
    // Locate V2000 counts line (usually line index 3)
    let countsIdx = 3;
    for (let i = 0; i < Math.min(lines.length, 8); i++) {
        if (lines[i].includes('V2000')) {
            countsIdx = i;
            break;
        }
    }

    const countsLine = lines[countsIdx] || '';
    if (countsLine.includes('V3000')) {
        throw new Error('MDL V3000 SDF format is not supported yet — please use V2000 SDF/MOL');
    }

    const atomCount = Number.parseInt(countsLine.slice(0, 3).trim(), 10);
    const bondCount = Number.parseInt(countsLine.slice(3, 6).trim(), 10);
    if (!Number.isFinite(atomCount) || atomCount <= 0 || !Number.isFinite(bondCount) || bondCount < 0) {
        throw new Error('Invalid atom/bond count in SDF/MOL file');
    }

    const atoms = [];
    for (let i = 0; i < atomCount; i++) {
        const line = lines[countsIdx + 1 + i];
        if (!line) throw new Error('Truncated atom block in SDF/MOL file');
        const x = Number.parseFloat(line.slice(0, 10).trim());
        const y = Number.parseFloat(line.slice(10, 20).trim());
        const z = Number.parseFloat(line.slice(20, 30).trim());
        const rawEl = line.slice(31, 34).trim() || 'C';
        const element = rawEl[0].toUpperCase() + rawEl.slice(1).toLowerCase();
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
            throw new Error(`Invalid 3D coordinates on atom #${i + 1}`);
        }
        atoms.push({
            id: i,
            element,
            isAromatic: false,
            isBracket: false,
            isotope: null,
            chirality: null,
            explicitH: 0,
            charge: 0,
            isImplicitH: element === 'H',
            hybridization: 'sp3',
            ringIds: [],
            position: { x, y, z },
        });
    }

    const bonds = [];
    const bondStart = countsIdx + 1 + atomCount;
    for (let i = 0; i < bondCount; i++) {
        const line = lines[bondStart + i];
        if (!line) break;
        const a1 = Number.parseInt(line.slice(0, 3).trim(), 10) - 1;
        const a2 = Number.parseInt(line.slice(3, 6).trim(), 10) - 1;
        const rawOrder = Number.parseInt(line.slice(6, 9).trim(), 10);
        if (a1 < 0 || a1 >= atomCount || a2 < 0 || a2 >= atomCount || a1 === a2) continue;

        const isAromatic = rawOrder === 4;
        const order = isAromatic ? 1.5 : Math.max(1, Math.min(3, rawOrder || 1));
        if (isAromatic) {
            atoms[a1].isAromatic = true;
            atoms[a2].isAromatic = true;
        }
        bonds.push({
            from: a1,
            to: a2,
            order,
            isAromatic,
            isInRing: false,
            isHydrogenBond: atoms[a1].element === 'H' || atoms[a2].element === 'H',
        });
    }

    // Parse M  CHG formal charges & SDF data properties (> <KEY>)
    const properties = {};
    let idx = bondStart + bondCount;
    while (idx < lines.length) {
        const line = lines[idx];
        if (line.startsWith('M  CHG')) {
            const count = Number.parseInt(line.slice(6, 9).trim(), 10) || 0;
            for (let c = 0; c < count; c++) {
                const aIdx = Number.parseInt(line.slice(9 + c * 8, 13 + c * 8).trim(), 10) - 1;
                const chg = Number.parseInt(line.slice(13 + c * 8, 17 + c * 8).trim(), 10);
                if (aIdx >= 0 && aIdx < atoms.length && Number.isFinite(chg)) {
                    atoms[aIdx].charge = chg;
                }
            }
        } else if (line.startsWith('>')) {
            const m = line.match(/<([^>]+)>/);
            if (m) {
                const key = m[1].trim();
                const vals = [];
                idx++;
                while (idx < lines.length && lines[idx].trim() !== '') {
                    vals.push(lines[idx].trim());
                    idx++;
                }
                properties[key] = vals.join(' ');
            }
        }
        idx++;
    }

    const smiles = properties.SMILES || properties.CANONICAL_SMILES || '';
    const iupacName = properties.IUPAC_NAME || properties.NAME || properties.LIGAND_NAME || titleLine || null;

    return finalizeImportedMolecule({
        atoms,
        bonds,
        name: properties.NAME || properties.LIGAND_NAME || titleLine || 'Imported SDF Molecule',
        iupacName,
        smiles,
        properties,
    });
}

// --- PDB (.pdb) Serialization (Small Molecule, Protein, and Full Docked Complex) ---

function formatPdbAtomLine({
    record = 'HETATM',
    serial,
    atomName,
    resName = 'LIG',
    chainId = 'L',
    resSeq = 1,
    x, y, z,
    bFactor = 0.0,
    element = 'C',
}) {
    const rec = record.padEnd(6, ' ').slice(0, 6);
    const ser = String(serial).padStart(5, ' ').slice(-5);
    const elClean = String(element || 'C').toUpperCase().slice(0, 2);
    const aName = atomName.length >= 4 ? atomName.slice(0, 4) : ` ${atomName}`.padEnd(4, ' ');
    const rName = String(resName || 'LIG').padStart(3, ' ').slice(-3);
    const ch = String(chainId || 'A').slice(0, 1);
    const rSeq = String(resSeq).padStart(4, ' ').slice(-4);
    const fx = Number(x || 0).toFixed(3).padStart(8, ' ');
    const fy = Number(y || 0).toFixed(3).padStart(8, ' ');
    const fz = Number(z || 0).toFixed(3).padStart(8, ' ');
    const occ = '  1.00';
    const bf = Number(bFactor || 0).toFixed(2).padStart(6, ' ');
    const elCol = elClean.padStart(2, ' ');
    return `${rec}${ser} ${aName} ${rName} ${ch}${rSeq}    ${fx}${fy}${fz}${occ}${bf}          ${elCol}  `;
}

function buildLigandPdbBlock(atoms, bonds, { startSerial = 1, offset = { x: 0, y: 0, z: 0 }, resName = 'LIG', chainId = 'L' } = {}) {
    const lines = [];
    const elCounters = {};
    const serialByIdx = [];

    atoms.forEach((a, idx) => {
        const serial = startSerial + idx;
        serialByIdx.push(serial);
        const el = (a.element || 'C').toUpperCase();
        elCounters[el] = (elCounters[el] || 0) + 1;
        const atomName = `${el}${elCounters[el]}`.slice(0, 4);
        const pos = a.position || a;
        lines.push(formatPdbAtomLine({
            record: 'HETATM',
            serial,
            atomName,
            resName,
            chainId,
            resSeq: 1,
            x: pos.x + (offset?.x || 0),
            y: pos.y + (offset?.y || 0),
            z: pos.z + (offset?.z || 0),
            element: el,
        }));
    });

    // Write CONECT records for ligand bonds so ChimeraX/PyMOL/Pentamine preserve exact bonding
    const adjMap = new Map();
    for (const b of bonds || []) {
        const s1 = serialByIdx[b.from];
        const s2 = serialByIdx[b.to];
        if (!s1 || !s2) continue;
        if (!adjMap.has(s1)) adjMap.set(s1, []);
        if (!adjMap.has(s2)) adjMap.set(s2, []);
        adjMap.get(s1).push(s2);
        adjMap.get(s2).push(s1);
    }
    for (const [s1, neighbors] of adjMap.entries()) {
        for (let i = 0; i < neighbors.length; i += 4) {
            const chunk = neighbors.slice(i, i + 4).map((n) => String(n).padStart(5, ' ')).join('');
            lines.push(`CONECT${String(s1).padStart(5, ' ')}${chunk}`);
        }
    }

    return lines;
}

/**
 * Serializes a standalone small molecule into PDB format with REMARK metadata & CONECT records.
 */
export function serializeSmallMoleculePDB({ name = 'PentamineMolecule', iupacName = '', smiles = '', atoms = [], bonds = [] }) {
    const lines = [
        `HEADER    SMALL MOLECULE                          01-JAN-26   PHET`,
        `TITLE     ${sanitizeTitle(iupacName || name, 'SMALL MOLECULE')}`,
        `REMARK 900 Pentamine KIND: MOLECULE`,
        `REMARK 900 Pentamine NAME: ${sanitizeTitle(name)}`,
    ];
    if (iupacName) lines.push(`REMARK 900 Pentamine IUPAC_NAME: ${sanitizeTitle(iupacName)}`);
    if (smiles) lines.push(`REMARK 900 Pentamine SMILES: ${smiles}`);

    lines.push(...buildLigandPdbBlock(atoms, bonds, { startSerial: 1, resName: 'LIG', chainId: 'A' }));
    lines.push('END');
    return lines.join('\n') + '\n';
}

/**
 * Serializes a Protein (or full Protein + Docked Ligand Complex) into standard PDB format.
 * Uses the full all-atom cached PDB if available on disk, shifting the docked ligand back by +centerOffset
 * so the complex opens accurately in PyMOL, ChimeraX, Discovery Studio, PLIP, and Pentamine!
 */
export function serializeProteinOrComplexPDB({
    seqHash = null,
    protein = {},
    centerOffset = { x: 0, y: 0, z: 0 },
    dockedLigand = null, // { name, smiles, pose, engine, pocketSource }
}) {
    const remarks = [
        `REMARK 900 Pentamine KIND: ${dockedLigand ? 'COMPLEX' : 'PROTEIN'}`,
        `REMARK 900 Pentamine PROTEIN_NAME: ${sanitizeTitle(protein.name || 'Protein')}`,
    ];
    if (protein.uniprotId) remarks.push(`REMARK 900 Pentamine UNIPROT_ID: ${protein.uniprotId}`);
    if (protein.pdbId) remarks.push(`REMARK 900 Pentamine PDB_ID: ${protein.pdbId}`);
    if (protein.source) remarks.push(`REMARK 900 Pentamine SOURCE: ${protein.source}`);

    if (dockedLigand) {
        remarks.push(`REMARK 900 Pentamine LIGAND_NAME: ${sanitizeTitle(dockedLigand.name || 'Ligand')}`);
        if (dockedLigand.smiles) remarks.push(`REMARK 900 Pentamine LIGAND_SMILES: ${dockedLigand.smiles}`);
        if (dockedLigand.pose?.score !== undefined) remarks.push(`REMARK 900 Pentamine DOCK_SCORE: ${dockedLigand.pose.score}`);
        if (dockedLigand.engine) remarks.push(`REMARK 900 Pentamine DOCK_ENGINE: ${dockedLigand.engine}`);
        if (dockedLigand.pocketSource) remarks.push(`REMARK 900 Pentamine POCKET_SOURCE: ${dockedLigand.pocketSource}`);
    }

    const pdbPath = seqHash ? path.join(PDB_CACHE_DIR, `${seqHash}.pdb`) : null;
    const hasRealPdb = Boolean(pdbPath && fs.existsSync(pdbPath));

    let bodyLines = [];
    let maxSerial = 0;

    if (hasRealPdb) {
        const rawLines = fs.readFileSync(pdbPath, 'utf8').split(/\r?\n/);
        for (const line of rawLines) {
            if (line.startsWith('END') && line.trim() === 'END') continue;
            if (line.startsWith('MASTER')) continue;
            if (line.startsWith('ATOM  ') || line.startsWith('HETATM')) {
                const ser = Number.parseInt(line.slice(6, 11).trim(), 10);
                if (Number.isFinite(ser) && ser > maxSerial) maxSerial = ser;
            }
            bodyLines.push(line);
        }
    } else if (protein.structure?.chains?.length) {
        // Build clean C-alpha PDB from schematic structure
        bodyLines.push(`HEADER    PROTEIN STRUCTURE                       01-JAN-26   PHET`);
        bodyLines.push(`TITLE     ${sanitizeTitle(protein.name || 'Protein Structure')}`);
        let ser = 1;
        for (const ch of protein.structure.chains) {
            for (const r of ch.residues || []) {
                bodyLines.push(formatPdbAtomLine({
                    record: 'ATOM  ',
                    serial: ser++,
                    atomName: 'CA',
                    resName: r.resName || 'ALA',
                    chainId: ch.id || 'A',
                    resSeq: r.resSeq || 1,
                    x: r.x,
                    y: r.y,
                    z: r.z,
                    bFactor: r.plddt ?? 0,
                    element: 'C',
                }));
            }
            bodyLines.push('TER');
        }
        maxSerial = ser;
        centerOffset = { x: 0, y: 0, z: 0 };
    } else {
        throw new Error('No protein structure available to export');
    }

    const outLines = [...remarks, ...bodyLines];

    if (dockedLigand?.pose?.ligand?.atoms?.length) {
        const ligStart = Math.max(maxSerial + 1, 1);
        outLines.push('TER');
        outLines.push(...buildLigandPdbBlock(
            dockedLigand.pose.ligand.atoms,
            dockedLigand.pose.ligand.bonds || [],
            {
                startSerial: ligStart,
                offset: centerOffset,
                resName: 'LIG',
                chainId: 'L',
            }
        ));
    }

    outLines.push('END');
    return outLines.join('\n') + '\n';
}

// --- PDB (.pdb) Smart Re-Import (Small Molecule, Protein, or Full Docked Complex!) ---

function inferBondsByDistance(atoms) {
    const bonds = [];
    for (let i = 0; i < atoms.length; i++) {
        const a = atoms[i];
        const rA = getElementData(a.element).covRadius || 0.76;
        for (let j = i + 1; j < atoms.length; j++) {
            const b = atoms[j];
            const rB = getElementData(b.element).covRadius || 0.76;
            const d = Math.hypot(
                a.position.x - b.position.x,
                a.position.y - b.position.y,
                a.position.z - b.position.z
            );
            if (d >= 0.45 && d <= (rA + rB) * 1.24) {
                bonds.push({
                    from: i,
                    to: j,
                    order: 1,
                    isAromatic: false,
                    isInRing: false,
                    isHydrogenBond: a.element === 'H' || b.element === 'H',
                });
            }
        }
    }
    return bonds;
}

function parsePdbRemarks(pdbText) {
    const meta = {};
    let title = '';
    for (const line of pdbText.split(/\r?\n/)) {
        if (line.startsWith('REMARK 900 Pentamine ')) {
            const rest = line.slice('REMARK 900 Pentamine '.length);
            const colonIdx = rest.indexOf(':');
            if (colonIdx > 0) {
                const k = rest.slice(0, colonIdx).trim();
                const v = rest.slice(colonIdx + 1).trim();
                meta[k] = v;
            }
        } else if (line.startsWith('TITLE ')) {
            title += (title ? ' ' : '') + line.slice(10).trim();
        }
    }
    meta._TITLE = title;
    return meta;
}

function extractHetatmLigandFromPDB(pdbText, centerOffset = { x: 0, y: 0, z: 0 }) {
    const lines = pdbText.split(/\r?\n/);
    const cx = centerOffset?.x || 0;
    const cy = centerOffset?.y || 0;
    const cz = centerOffset?.z || 0;

    // Collect HETATM groups (prefer resName === 'LIG', else largest organic group 4..120 atoms)
    const groups = new Map();
    const conectEdges = [];

    for (const line of lines) {
        if (line.startsWith('ENDMDL')) break;
        if (line.startsWith('HETATM')) {
            const resName = line.slice(17, 20).trim().toUpperCase();
            if (['HOH', 'WAT', 'NA', 'CL', 'MG', 'CA', 'K', 'ZN', 'SO4', 'PO4'].includes(resName)) continue;

            const serial = Number.parseInt(line.slice(6, 11).trim(), 10);
            const atomName = line.slice(12, 16).trim();
            let rawEl = line.slice(76, 78).trim();
            if (!rawEl) rawEl = atomName.replace(/[^A-Za-z]/g, '')[0] || 'C';
            const element = rawEl[0].toUpperCase() + rawEl.slice(1).toLowerCase();
            const chainId = (line[21] || 'L').trim() || 'L';
            const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10) || 1;
            const x = Number.parseFloat(line.slice(30, 38).trim()) - cx;
            const y = Number.parseFloat(line.slice(38, 46).trim()) - cy;
            const z = Number.parseFloat(line.slice(46, 54).trim()) - cz;
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

            const key = `${chainId}:${resName}:${resSeq}`;
            if (!groups.has(key)) groups.set(key, { resName, chainId, resSeq, atoms: [] });
            groups.get(key).atoms.push({ serial, element, x, y, z });
        } else if (line.startsWith('CONECT')) {
            const a1 = Number.parseInt(line.slice(6, 11).trim(), 10);
            if (!Number.isFinite(a1)) continue;
            for (let col = 11; col < Math.min(line.length, 31); col += 5) {
                const a2 = Number.parseInt(line.slice(col, col + 5).trim(), 10);
                if (Number.isFinite(a2) && a2 > a1) {
                    conectEdges.push([a1, a2]);
                }
            }
        }
    }

    if (groups.size === 0) return null;

    // Prefer our exported 'LIG' group; otherwise largest drug-like group
    let chosen = null;
    for (const grp of groups.values()) {
        if (grp.resName === 'LIG') { chosen = grp; break; }
    }
    if (!chosen) {
        const sorted = Array.from(groups.values())
            .filter((g) => g.atoms.length >= 4 && g.atoms.length <= 150)
            .sort((a, b) => b.atoms.length - a.atoms.length);
        chosen = sorted[0] || Array.from(groups.values())[0];
    }
    if (!chosen || chosen.atoms.length === 0) return null;

    const serialToIdx = new Map();
    const atoms = chosen.atoms.map((a, idx) => {
        serialToIdx.set(a.serial, idx);
        return {
            id: idx,
            element: a.element,
            isAromatic: false,
            isBracket: false,
            isotope: null,
            chirality: null,
            explicitH: 0,
            charge: 0,
            isImplicitH: a.element === 'H',
            hybridization: 'sp3',
            ringIds: [],
            position: {
                x: Number(a.x.toFixed(4)),
                y: Number(a.y.toFixed(4)),
                z: Number(a.z.toFixed(4)),
            },
        };
    });

    const bonds = [];
    const seen = new Set();
    for (const [s1, s2] of conectEdges) {
        if (serialToIdx.has(s1) && serialToIdx.has(s2)) {
            const i1 = serialToIdx.get(s1);
            const i2 = serialToIdx.get(s2);
            const k = i1 < i2 ? `${i1}-${i2}` : `${i2}-${i1}`;
            if (i1 !== i2 && !seen.has(k)) {
                seen.add(k);
                bonds.push({
                    from: i1,
                    to: i2,
                    order: 1,
                    isAromatic: false,
                    isInRing: false,
                    isHydrogenBond: atoms[i1].element === 'H' || atoms[i2].element === 'H',
                });
            }
        }
    }

    const finalBonds = bonds.length > 0 ? bonds : inferBondsByDistance(atoms);
    return { resName: chosen.resName, atoms, bonds: finalBonds };
}

function computeRestoredInteractions(proteinAtoms, ligandAtoms) {
    const interactions = [];
    const seen = new Set();
    const residueMap = new Map();

    for (const la of ligandAtoms) {
        if (la.element === 'H') continue;
        const isPolar = la.element === 'N' || la.element === 'O';
        const isHydro = la.element === 'C' || la.element === 'S' || la.element === 'Cl' || la.element === 'Br' || la.element === 'F';
        const lp = la.position;

        for (const pa of proteinAtoms) {
            const dist = Math.hypot(lp.x - pa.x, lp.y - pa.y, lp.z - pa.z);
            if (dist < 1.5 || dist > 4.2) continue;

            const resKey = `${pa.chainId}:${pa.resName}${pa.resSeq}`;
            let rec = residueMap.get(resKey);
            if (!rec) {
                rec = {
                    residueLabel: `${pa.resName}${pa.resSeq}`,
                    chainId: pa.chainId,
                    resName: pa.resName,
                    resSeq: pa.resSeq,
                    minDist: dist,
                    types: new Set(),
                    pos: { x: pa.x, y: pa.y, z: pa.z },
                };
                residueMap.set(resKey, rec);
            }
            if (dist < rec.minDist) rec.minDist = dist;

            let type = null;
            if (la.element === 'N' && pa.charge < 0 && dist <= 4.1) type = 'salt-bridge';
            else if (isPolar && pa.isPolar && dist <= 3.55) type = 'hbond';
            else if (isHydro && pa.isHydrophobic && dist <= 4.0) type = 'hydrophobic';

            if (type) {
                rec.types.add(type);
                const pk = `${type}:${resKey}`;
                if (!seen.has(pk)) {
                    seen.add(pk);
                    interactions.push({
                        type,
                        distance: Number(dist.toFixed(2)),
                        residueLabel: `${pa.resName}${pa.resSeq}`,
                        chainId: pa.chainId,
                        atomName: pa.atomName,
                        from: { x: lp.x, y: lp.y, z: lp.z },
                        to: { x: Number(pa.x.toFixed(3)), y: Number(pa.y.toFixed(3)), z: Number(pa.z.toFixed(3)) },
                    });
                }
            }
        }
    }

    const salt = interactions.filter((x) => x.type === 'salt-bridge').sort((a, b) => a.distance - b.distance);
    const hbonds = interactions.filter((x) => x.type === 'hbond').sort((a, b) => a.distance - b.distance).slice(0, 8);
    const hydro = interactions.filter((x) => x.type === 'hydrophobic').sort((a, b) => a.distance - b.distance).slice(0, 8);
    const contactResidues = Array.from(residueMap.values())
        .map((r) => ({ ...r, minDist: Number(r.minDist.toFixed(2)), types: Array.from(r.types) }))
        .sort((a, b) => a.minDist - b.minDist)
        .slice(0, 12);

    return {
        interactions: [...salt, ...hbonds, ...hydro],
        contactResidues,
        counts: { hbond: hbonds.length, saltBridge: salt.length, hydrophobic: hydro.length },
    };
}

/**
 * Smartly imports any .pdb file:
 * - If it has protein C-alpha chains -> returns a Protein payload (and caches the PDB for Docking),
 *   AND if a docked ligand HETATM is present, automatically restores the full Docked Complex!
 * - If it only has HETATM atoms (small molecule PDB) -> returns a Small Molecule payload!
 */
export function parseImportedPDB(rawPdbText, filename = 'imported.pdb') {
    const pdbText = (rawPdbText || '').replace(/\r\n/g, '\n');
    if (!pdbText.trim()) {
        throw new Error('PDB file is empty');
    }

    const meta = parsePdbRemarks(pdbText);
    const isAlphaFold = /alphafold/i.test(meta.SOURCE || '') || /alphafold/i.test(pdbText.slice(0, 2000));
    const proteinStruct = parsePDBStructure(pdbText, { isAlphaFold });

    // Case A: Small-molecule-only PDB (no protein backbone)
    if (!proteinStruct) {
        const het = extractHetatmLigandFromPDB(pdbText, { x: 0, y: 0, z: 0 });
        if (!het) {
            throw new Error('No valid ATOM or HETATM coordinates found in PDB file');
        }
        const name = meta.NAME || meta.IUPAC_NAME || meta._TITLE || filename.replace(/\.pdb$/i, '');
        return finalizeImportedMolecule({
            atoms: het.atoms,
            bonds: het.bonds,
            name,
            iupacName: meta.IUPAC_NAME || name,
            smiles: meta.SMILES || '',
            properties: meta,
        });
    }

    // Case B: Protein PDB (or full Docked Complex PDB!)
    const primaryChain = proteinStruct.chains[0];
    const sequence = primaryChain.residues.map((r) => r.aa).join('');
    const stats = computeProteinStats(sequence);
    const seqHash = crypto.createHash('sha256').update(sequence).digest('hex').slice(0, 24);

    // Save imported PDB to data/pdb_cache so Docking works immediately on imported PDB files
    try {
        fs.writeFileSync(path.join(PDB_CACHE_DIR, `${seqHash}.pdb`), pdbText, 'utf8');
    } catch {
        // Non-fatal
    }

    const proteinName = meta.PROTEIN_NAME || meta._TITLE || filename.replace(/\.pdb$/i, '');
    const uniprotId = meta.UNIPROT_ID || extractUniProtId(meta._TITLE || '') || null;
    const pdbId = meta.PDB_ID || null;

    // Check for an embedded docked / co-crystallized ligand inside the PDB!
    let restoredDocking = null;
    const het = extractHetatmLigandFromPDB(pdbText, proteinStruct.centerOffset);
    if (het && het.atoms.length >= 4) {
        const extractedProtein = extractDockingAtomsFromPDB(pdbText, proteinStruct.centerOffset, isAlphaFold);
        const protAtoms = extractedProtein.atoms.length > 0
            ? extractedProtein.atoms
            : extractDockingAtomsFromSchematic(proteinStruct).atoms;

        // If we have stored SMILES, preserve bond orders if atom counts match
        let finalBonds = het.bonds;
        if (meta.LIGAND_SMILES) {
            try {
                const prep = prepareLigandForDocking(meta.LIGAND_SMILES);
                if (prep.mol3d.atoms.length === het.atoms.length) {
                    finalBonds = prep.mol3d.bonds.map((b) => ({
                        from: b.from,
                        to: b.to,
                        order: b.order,
                        isAromatic: Boolean(b.isAromatic),
                    }));
                }
            } catch {
                // Keep CONECT / distance-inferred bonds
            }
        }

        const analysis = computeRestoredInteractions(protAtoms, het.atoms);
        const parsedScore = meta.DOCK_SCORE !== undefined ? Number.parseFloat(meta.DOCK_SCORE) : 0;

        let cx = 0, cy = 0, cz = 0;
        for (const a of het.atoms) { cx += a.position.x; cy += a.position.y; cz += a.position.z; }
        cx /= het.atoms.length; cy /= het.atoms.length; cz /= het.atoms.length;

        restoredDocking = {
            engine: meta.DOCK_ENGINE || 'Imported PDB Complex',
            isRealVina: /vina/i.test(meta.DOCK_ENGINE || ''),
            elapsedMs: 0,
            ligandName: meta.LIGAND_NAME || het.resName || 'Imported Ligand',
            ligandSmiles: meta.LIGAND_SMILES || '',
            pocket: {
                center: { x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), z: Number(cz.toFixed(2)) },
                radius: 11.0,
                source: meta.POCKET_SOURCE || `Imported Complex (${het.resName})`,
            },
            poses: [
                {
                    rank: 1,
                    score: Number.isFinite(parsedScore) ? parsedScore : 0,
                    unit: meta.DOCK_SCORE !== undefined ? 'kcal/mol (imported)' : 'imported pose',
                    center: { x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)), z: Number(cz.toFixed(2)) },
                    ligand: { atoms: het.atoms, bonds: finalBonds },
                    interactions: analysis.interactions,
                    contactResidues: analysis.contactResidues,
                    counts: analysis.counts,
                },
            ],
            disclaimer: 'Restored docked complex from imported PDB file',
        };
    }

    return {
        kind: 'protein',
        seqHash,
        header: `>${proteinName}`,
        name: proteinName,
        sequence,
        stats,
        source: meta.SOURCE ? `${meta.SOURCE} (Imported PDB)` : 'Imported PDB',
        uniprotId,
        pdbId,
        organism: null,
        gene: null,
        externalUrl: pdbId
            ? `https://www.rcsb.org/structure/${pdbId}`
            : (uniprotId ? `https://alphafold.ebi.ac.uk/entry/${uniprotId}` : null),
        structure: proteinStruct,
        isSchematicFallback: false,
        cached: false,
        records: [{ index: 0, name: proteinName, uniprotId, length: sequence.length }],
        selectedIndex: 0,
        restoredDocking,
    };
}
