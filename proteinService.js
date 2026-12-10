/**
 * proteinService.js
 * FASTA parser, protein physicochemical property calculator,
 * AlphaFold DB / RCSB PDB / ESMFold 3D structure fetcher, PDB parser,
 * and offline schematic 3D C-alpha generator.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, getProteinCache, saveProteinCache } from './db.js';

export const PDB_CACHE_DIR = path.join(DATA_DIR, 'pdb_cache');
fs.mkdirSync(PDB_CACHE_DIR, { recursive: true });

const REQUEST_TIMEOUT_MS = 10000;
const WATER_MASS = 18.01528;

// Standard 20 amino acids (monoisotopic/average residue mass minus H2O, Kyte-Doolittle hydropathy, group)
export const AMINO_ACIDS = {
    A: { three: 'ALA', name: 'Alanine',       mass: 71.0788,  kd:  1.8, group: 'hydrophobic' },
    R: { three: 'ARG', name: 'Arginine',      mass: 156.1875, kd: -4.5, group: 'positive' },
    N: { three: 'ASN', name: 'Asparagine',    mass: 114.1038, kd: -3.5, group: 'polar' },
    D: { three: 'ASP', name: 'Aspartic acid', mass: 115.0886, kd: -3.5, group: 'negative' },
    C: { three: 'CYS', name: 'Cysteine',      mass: 103.1388, kd:  2.5, group: 'polar' },
    E: { three: 'GLU', name: 'Glutamic acid', mass: 129.1155, kd: -3.5, group: 'negative' },
    Q: { three: 'GLN', name: 'Glutamine',     mass: 128.1307, kd: -3.5, group: 'polar' },
    G: { three: 'GLY', name: 'Glycine',       mass: 57.0519,  kd: -0.4, group: 'special' },
    H: { three: 'HIS', name: 'Histidine',     mass: 137.1411, kd: -3.2, group: 'positive' },
    I: { three: 'ILE', name: 'Isoleucine',    mass: 113.1594, kd:  4.5, group: 'hydrophobic' },
    L: { three: 'LEU', name: 'Leucine',       mass: 113.1594, kd:  3.8, group: 'hydrophobic' },
    K: { three: 'LYS', name: 'Lysine',        mass: 128.1741, kd: -3.9, group: 'positive' },
    M: { three: 'MET', name: 'Methionine',    mass: 131.1926, kd:  1.9, group: 'hydrophobic' },
    F: { three: 'PHE', name: 'Phenylalanine', mass: 147.1766, kd:  2.8, group: 'hydrophobic' },
    P: { three: 'PRO', name: 'Proline',       mass: 97.1167,  kd: -1.6, group: 'special' },
    S: { three: 'SER', name: 'Serine',        mass: 87.0782,  kd: -0.8, group: 'polar' },
    T: { three: 'THR', name: 'Threonine',     mass: 101.1051, kd: -0.7, group: 'polar' },
    W: { three: 'TRP', name: 'Tryptophan',    mass: 186.2132, kd: -0.9, group: 'hydrophobic' },
    Y: { three: 'TYR', name: 'Tyrosine',      mass: 163.1760, kd: -1.3, group: 'polar' },
    V: { three: 'VAL', name: 'Valine',        mass: 99.1326,  kd:  4.2, group: 'hydrophobic' },
};

const THREE_TO_ONE = Object.fromEntries(
    Object.entries(AMINO_ACIDS).map(([one, info]) => [info.three, one])
);
THREE_TO_ONE.MSE = 'M'; // Selenomethionine
THREE_TO_ONE.SEC = 'C'; // Selenocysteine
THREE_TO_ONE.PYL = 'K';

// Standard pKa values (EMBOSS / Lehninger) for isoelectric point estimation
const PKA = {
    N_TERM: 8.6,
    C_TERM: 3.6,
    D: 3.9,
    E: 4.1,
    C: 8.5,
    Y: 10.1,
    H: 6.5,
    K: 10.8,
    R: 12.5,
};

/**
 * Extracts a UniProt accession (e.g. P14416, Q9Y5N1, A0A024RBG1) from a FASTA header if present.
 */
export function extractUniProtId(header) {
    if (!header) return null;
    // Standard UniProt format: sp|P14416|DRD2_HUMAN or tr|A0A...|...
    const pipeMatch = header.match(/\b(?:sp|tr)\|([A-Z0-9]{6,10})(?:-\d+)?\|/i);
    if (pipeMatch) return pipeMatch[1].toUpperCase();

    // Explicit UniProt accession pattern
    const accMatch = header.match(/\b([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/);
    if (accMatch) return accMatch[1].toUpperCase();

    return null;
}

/**
 * Parses raw FASTA text (single or multi-record) or a plain amino-acid sequence.
 */
export function parseFASTA(rawText) {
    const text = (rawText || '').trim();
    if (!text) {
        throw new Error('Please paste FASTA text or upload a FASTA file');
    }

    const lines = text.split(/\r?\n/);
    const records = [];
    let current = null;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(';')) continue;

        if (line.startsWith('>')) {
            if (current && current.sequence.length > 0) {
                records.push(current);
            }
            const header = line.slice(1).trim() || `Sequence ${records.length + 1}`;
            current = {
                header,
                name: extractDisplayName(header),
                uniprotId: extractUniProtId(header),
                sequence: '',
            };
        } else {
            if (!current) {
                current = {
                    header: 'Custom Protein Sequence',
                    name: 'Custom Protein Sequence',
                    uniprotId: null,
                    sequence: '',
                };
            }
            // Strip numbers, whitespace, gaps, stop codons (*)
            const cleaned = line.toUpperCase().replace(/[\s0-9\-*.]/g, '');
            current.sequence += cleaned;
        }
    }

    if (current && current.sequence.length > 0) {
        records.push(current);
    }

    if (records.length === 0) {
        throw new Error('No amino acid sequence found in the FASTA input');
    }

    // Validate amino-acid characters
    for (const rec of records) {
        if (rec.sequence.length < 3) {
            throw new Error(`Sequence "${rec.name}" is too short (minimum 3 amino acids)`);
        }
        if (rec.sequence.length > 10000) {
            throw new Error(`Sequence "${rec.name}" exceeds the 10,000 amino acid limit`);
        }
        const invalid = rec.sequence.replace(/[ACDEFGHIKLMNPQRSTVWYBXZUO]/g, '');
        if (invalid.length > 0) {
            throw new Error(`Invalid amino acid character "${invalid[0]}" in sequence "${rec.name}"`);
        }
    }

    return records;
}

function extractDisplayName(header) {
    // e.g. "sp|P14416|DRD2_HUMAN D(2) dopamine receptor OS=Homo sapiens OX=9606 GN=DRD2 PE=1 SV=2"
    let s = header.replace(/^(?:sp|tr)\|[^|]+\|\S+\s*/, '');
    s = s.replace(/\s+(?:OS|OX|GN|PE|SV)=.*$/, '').trim();
    if (!s) {
        const pipeParts = header.split('|');
        s = pipeParts[2] ? pipeParts[2].split(/\s+/)[0] : header.slice(0, 60);
    }
    return s.slice(0, 120);
}

/**
 * Computes net charge at a given pH using Henderson-Hasselbalch equation.
 */
function netChargeAtPH(counts, ph) {
    const pos =
        1 / (1 + Math.pow(10, ph - PKA.N_TERM)) +
        (counts.K || 0) / (1 + Math.pow(10, ph - PKA.K)) +
        (counts.R || 0) / (1 + Math.pow(10, ph - PKA.R)) +
        (counts.H || 0) / (1 + Math.pow(10, ph - PKA.H));

    const neg =
        1 / (1 + Math.pow(10, PKA.C_TERM - ph)) +
        (counts.D || 0) / (1 + Math.pow(10, PKA.D - ph)) +
        (counts.E || 0) / (1 + Math.pow(10, PKA.E - ph)) +
        (counts.C || 0) / (1 + Math.pow(10, PKA.C - ph)) +
        (counts.Y || 0) / (1 + Math.pow(10, PKA.Y - ph));

    return pos - neg;
}

/**
 * Computes biochemical properties of a protein sequence.
 */
export function computeProteinStats(sequence) {
    const counts = {};
    const groupCounts = { hydrophobic: 0, polar: 0, positive: 0, negative: 0, special: 0 };
    let totalMass = WATER_MASS;
    let totalKD = 0;
    let validKD = 0;
    let aromaticCount = 0;

    for (const aa of sequence) {
        counts[aa] = (counts[aa] || 0) + 1;
        const info = AMINO_ACIDS[aa];
        if (info) {
            totalMass += info.mass;
            totalKD += info.kd;
            validKD++;
            groupCounts[info.group]++;
            if (aa === 'F' || aa === 'W' || aa === 'Y') aromaticCount++;
        } else {
            totalMass += 110.0; // average residue weight for ambiguous B/X/Z
        }
    }

    // Bisection for Isoelectric Point (pI)
    let lo = 0.0;
    let hi = 14.0;
    for (let iter = 0; iter < 30; iter++) {
        const mid = (lo + hi) * 0.5;
        if (netChargeAtPH(counts, mid) > 0) lo = mid;
        else hi = mid;
    }
    const isoelectricPoint = Number(((lo + hi) * 0.5).toFixed(2));
    const chargeAt74 = Number(netChargeAtPH(counts, 7.4).toFixed(1));
    const gravy = validKD > 0 ? Number((totalKD / validKD).toFixed(3)) : 0;

    return {
        length: sequence.length,
        molecularWeightDa: Number(totalMass.toFixed(1)),
        molecularWeightKDa: Number((totalMass / 1000).toFixed(2)),
        isoelectricPoint,
        chargeAt74,
        gravy,
        aromaticityPercent: Number(((aromaticCount / sequence.length) * 100).toFixed(1)),
        groupCounts,
        aaCounts: counts,
    };
}

/**
 * Parses a PDB file into a compact per-chain C-alpha 3D trace with secondary structure and B-factor (pLDDT).
 */
export function parsePDBStructure(pdbText, { isAlphaFold = false } = {}) {
    const lines = pdbText.split(/\r?\n/);

    // 1. Parse HELIX and SHEET records for secondary structure annotations
    const ssMap = new Map(); // "chain:resSeq" -> 'H' | 'E'
    for (const line of lines) {
        if (line.startsWith('HELIX ')) {
            const chain = (line[19] || 'A').trim() || 'A';
            const start = Number.parseInt(line.slice(21, 25).trim(), 10);
            const end = Number.parseInt(line.slice(33, 37).trim(), 10);
            if (Number.isFinite(start) && Number.isFinite(end)) {
                for (let r = start; r <= end; r++) ssMap.set(`${chain}:${r}`, 'H');
            }
        } else if (line.startsWith('SHEET ')) {
            const chain = (line[21] || 'A').trim() || 'A';
            const start = Number.parseInt(line.slice(22, 26).trim(), 10);
            const end = Number.parseInt(line.slice(33, 37).trim(), 10);
            if (Number.isFinite(start) && Number.isFinite(end)) {
                for (let r = start; r <= end; r++) ssMap.set(`${chain}:${r}`, 'E');
            }
        }
    }

    // 2. Parse C-alpha (CA) ATOM records (first MODEL only if multi-model NMR)
    const chainMap = new Map();
    const seenRes = new Set();

    for (const line of lines) {
        if (line.startsWith('ENDMDL')) break;
        if (!line.startsWith('ATOM  ')) continue;

        const atomName = line.slice(12, 16).trim();
        if (atomName !== 'CA') continue;

        const altLoc = line[16];
        if (altLoc && altLoc !== ' ' && altLoc !== 'A') continue;

        const resName = line.slice(17, 20).trim().toUpperCase();
        const chainId = (line[21] || 'A').trim() || 'A';
        const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10);
        const x = Number.parseFloat(line.slice(30, 38).trim());
        const y = Number.parseFloat(line.slice(38, 46).trim());
        const z = Number.parseFloat(line.slice(46, 54).trim());
        const bFactor = Number.parseFloat(line.slice(60, 66).trim());

        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

        const key = `${chainId}:${resSeq}`;
        if (seenRes.has(key)) continue;
        seenRes.add(key);

        if (!chainMap.has(chainId)) chainMap.set(chainId, []);
        const oneLetter = THREE_TO_ONE[resName] || 'X';
        chainMap.get(chainId).push({
            resSeq: Number.isFinite(resSeq) ? resSeq : chainMap.get(chainId).length + 1,
            resName,
            aa: oneLetter,
            ss: ssMap.get(key) || 'C',
            plddt: isAlphaFold && Number.isFinite(bFactor) ? Number(bFactor.toFixed(1)) : null,
            bFactor: Number.isFinite(bFactor) ? Number(bFactor.toFixed(1)) : null,
            x: Number(x.toFixed(3)),
            y: Number(y.toFixed(3)),
            z: Number(z.toFixed(3)),
        });
    }

    if (chainMap.size === 0) {
        return null;
    }

    // 3. If no HELIX/SHEET records were present (e.g. AlphaFold or ESMFold PDBs), infer simple local SS from Cα-Cα(i+3) distance!
    const hasExplicitSS = ssMap.size > 0;
    const chains = [];
    let sumX = 0, sumY = 0, sumZ = 0, totalRes = 0;

    for (const [chainId, residues] of chainMap.entries()) {
        if (residues.length < 3) continue;

        if (!hasExplicitSS) {
            for (let i = 0; i < residues.length - 3; i++) {
                const a = residues[i];
                const d = residues[i + 3];
                const dist = Math.hypot(d.x - a.x, d.y - a.y, d.z - a.z);
                // Ideal α-helix Cα(i)-Cα(i+3) is ~5.1-5.8 Å; β-strand is ~9.5-11.0 Å
                if (dist >= 4.7 && dist <= 6.2) {
                    residues[i].ss = 'H';
                    residues[i + 1].ss = 'H';
                    residues[i + 2].ss = 'H';
                } else if (dist >= 9.2 && dist <= 11.2) {
                    if (residues[i + 1].ss === 'C') residues[i + 1].ss = 'E';
                    if (residues[i + 2].ss === 'C') residues[i + 2].ss = 'E';
                }
            }
        }

        for (const r of residues) {
            sumX += r.x;
            sumY += r.y;
            sumZ += r.z;
            totalRes++;
        }
        chains.push({ id: chainId, residues });
    }

    if (totalRes === 0) return null;

    // 4. Center all chains around (0, 0, 0)
    const cx = sumX / totalRes;
    const cy = sumY / totalRes;
    const cz = sumZ / totalRes;
    for (const ch of chains) {
        for (const r of ch.residues) {
            r.x = Number((r.x - cx).toFixed(3));
            r.y = Number((r.y - cy).toFixed(3));
            r.z = Number((r.z - cz).toFixed(3));
        }
    }

    // Keep up to 4 largest chains (avoids gigantic 60-chain viral capsids crashing browser)
    chains.sort((a, b) => b.residues.length - a.residues.length);
    const trimmedChains = chains.slice(0, 4);

    // Compute mean pLDDT if AlphaFold
    let meanPlddt = null;
    if (isAlphaFold) {
        let pSum = 0, pCount = 0;
        for (const ch of trimmedChains) {
            for (const r of ch.residues) {
                if (r.plddt !== null) { pSum += r.plddt; pCount++; }
            }
        }
        if (pCount > 0) meanPlddt = Number((pSum / pCount).toFixed(1));
    }

    return {
        chains: trimmedChains,
        totalResiduesRendered: trimmedChains.reduce((s, c) => s + c.residues.length, 0),
        hasPlddt: isAlphaFold,
        meanPlddt,
        centerOffset: {
            x: Number(cx.toFixed(3)),
            y: Number(cy.toFixed(3)),
            z: Number(cz.toFixed(3)),
        },
    };
}

/**
 * Generates an offline 3D schematic C-alpha backbone using Kyte-Doolittle hydropathy
 * (hydrophobic stretches form realistic α-helical bundles; polar loops connect them).
 */
export function generateSchematicBackbone(sequence) {
    const n = sequence.length;
    // Sliding window hydropathy (window 9) to identify likely helical segments
    const ss = new Array(n).fill('C');
    for (let i = 0; i < n; i++) {
        let sum = 0, cnt = 0;
        for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) {
            sum += AMINO_ACIDS[sequence[j]]?.kd ?? 0;
            cnt++;
        }
        if (sum / cnt > 0.75) ss[i] = 'H';
    }

    const residues = [];
    let x = 0, y = 0, z = 0;
    let dir = 1; // alternates up/down for transmembrane-like helix bundles
    let helixIndex = 0;
    let inHelix = false;
    let bundleAngle = 0;
    let bx = 0, bz = 0;

    for (let i = 0; i < n; i++) {
        const aa = sequence[i];
        const three = AMINO_ACIDS[aa]?.three || 'UNK';

        if (ss[i] === 'H') {
            if (!inHelix) {
                inHelix = true;
                helixIndex++;
                dir = helixIndex % 2 === 1 ? 1 : -1;
                bundleAngle = (helixIndex - 1) * 0.92;
                const bundleRadius = helixIndex === 1 ? 0 : 7.2 + Math.floor((helixIndex - 1) / 7) * 6.5;
                bx = Math.cos(bundleAngle) * bundleRadius;
                bz = Math.sin(bundleAngle) * bundleRadius;
            }
            const theta = i * (100 * Math.PI / 180); // 3.6 residues per α-helix turn
            x = bx + 2.3 * Math.cos(theta);
            z = bz + 2.3 * Math.sin(theta);
            y += dir * 1.5; // 1.5 Å rise per residue
        } else {
            inHelix = false;
            const theta = i * 0.55;
            x += Math.cos(theta) * 2.1;
            z += Math.sin(theta) * 2.1;
            y += dir * 0.9;
        }

        residues.push({
            resSeq: i + 1,
            resName: three,
            aa,
            ss: ss[i],
            plddt: null,
            bFactor: null,
            x: Number(x.toFixed(3)),
            y: Number(y.toFixed(3)),
            z: Number(z.toFixed(3)),
        });
    }

    // Center coordinates
    let cx = 0, cy = 0, cz = 0;
    for (const r of residues) { cx += r.x; cy += r.y; cz += r.z; }
    cx /= n; cy /= n; cz /= n;
    for (const r of residues) {
        r.x = Number((r.x - cx).toFixed(3));
        r.y = Number((r.y - cy).toFixed(3));
        r.z = Number((r.z - cz).toFixed(3));
    }

    return {
        chains: [{ id: 'A', residues }],
        totalResiduesRendered: n,
        hasPlddt: false,
        meanPlddt: null,
    };
}

// --- External Protein Structure APIs (AlphaFold DB, RCSB PDB, ESMFold) ---

async function fetchAlphaFoldByUniProt(uniprotId) {
    const metaUrl = `https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(uniprotId)}`;
    const metaRes = await fetch(metaUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!metaRes.ok) return null;

    const entries = await metaRes.json();
    const entry = Array.isArray(entries) ? entries[0] : null;
    if (!entry?.pdbUrl) return null;

    const pdbRes = await fetch(entry.pdbUrl, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!pdbRes.ok) return null;

    const pdbText = await pdbRes.text();
    const structure = parsePDBStructure(pdbText, { isAlphaFold: true });
    if (!structure) return null;

    return {
        source: 'AlphaFold DB',
        uniprotId: entry.uniprotAccession || uniprotId,
        pdbId: entry.entryId || null,
        organism: entry.organismScientificName || null,
        gene: entry.gene || null,
        proteinName: entry.uniprotDescription || null,
        externalUrl: `https://alphafold.ebi.ac.uk/entry/${entry.uniprotAccession || uniprotId}`,
        structure,
        rawPdb: pdbText,
    };
}

async function fetchRCSBBySequence(sequence) {
    const searchUrl = 'https://search.rcsb.org/rcsbsearch/v2/query';
    const body = {
        query: {
            type: 'terminal',
            service: 'sequence',
            parameters: {
                evalue_cutoff: 0.1,
                identity_cutoff: 0.7,
                sequence_type: 'protein',
                value: sequence,
            },
        },
        request_options: {
            paginate: { start: 0, rows: 3 },
        },
        return_type: 'entry',
    };

    const res = await fetch(searchUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const data = await res.json();
    const topHit = data?.result_set?.[0];
    const pdbId = topHit?.identifier;
    if (!pdbId) return null;

    const pdbRes = await fetch(`https://files.rcsb.org/download/${encodeURIComponent(pdbId)}.pdb`, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!pdbRes.ok) return null;

    const pdbText = await pdbRes.text();
    const structure = parsePDBStructure(pdbText, { isAlphaFold: false });
    if (!structure) return null;

    return {
        source: `RCSB PDB (${pdbId})`,
        uniprotId: null,
        pdbId,
        organism: null,
        gene: null,
        proteinName: null,
        identityScore: topHit.score ? Number((topHit.score * 100).toFixed(1)) : null,
        externalUrl: `https://www.rcsb.org/structure/${pdbId}`,
        structure,
        rawPdb: pdbText,
    };
}

async function fetchESMFold(sequence) {
    // ESMFold public API supports sequences up to 400 residues
    if (sequence.length > 400) return null;

    const res = await fetch('https://api.esmatlas.com/foldSequence/v1/pdb/', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: sequence,
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;

    const pdbText = await res.text();
    const structure = parsePDBStructure(pdbText, { isAlphaFold: true });
    if (!structure) return null;

    return {
        source: 'ESMFold (AI Folding)',
        uniprotId: null,
        pdbId: null,
        organism: null,
        gene: null,
        proteinName: null,
        externalUrl: 'https://esmatlas.com/',
        structure,
        rawPdb: pdbText,
    };
}

/**
 * Main entrypoint: parses FASTA record(s), computes biochemical stats,
 * and fetches/caches 3D structure from AlphaFold DB / RCSB PDB / ESMFold (with schematic fallback).
 */
export async function resolveProteinFromFASTA(rawFasta, { recordIndex = 0, forceRefresh = false } = {}) {
    const records = parseFASTA(rawFasta);
    const safeIdx = Math.max(0, Math.min(records.length - 1, Number.parseInt(recordIndex, 10) || 0));
    const rec = records[safeIdx];
    const stats = computeProteinStats(rec.sequence);
    const seqHash = crypto.createHash('sha256').update(rec.sequence).digest('hex').slice(0, 24);

    const recordList = records.map((r, idx) => ({
        index: idx,
        name: r.name,
        uniprotId: r.uniprotId,
        length: r.sequence.length,
    }));

    // 1. Check database cache (ensure PDB file & centerOffset also exist for docking)
    if (!forceRefresh) {
        const cached = await getProteinCache(seqHash).catch(() => null);
        const pdbExists = fs.existsSync(path.join(PDB_CACHE_DIR, `${seqHash}.pdb`));
        if (cached && pdbExists && cached.structure?.centerOffset) {
            return {
                ...cached,
                header: rec.header,
                name: cached.proteinName || rec.name,
                records: recordList,
                selectedIndex: safeIdx,
            };
        }
    }

    // 2. Try AlphaFold DB (if UniProt ID found) -> RCSB PDB (sequence match) -> ESMFold (<=400 aa)
    let fetched = null;
    let onlineError = null;

    try {
        if (rec.uniprotId) {
            fetched = await fetchAlphaFoldByUniProt(rec.uniprotId).catch(() => null);
        }
        if (!fetched) {
            fetched = await fetchRCSBBySequence(rec.sequence).catch(() => null);
        }
        if (!fetched && rec.sequence.length <= 400) {
            fetched = await fetchESMFold(rec.sequence).catch(() => null);
        }
    } catch (err) {
        onlineError = err?.message || String(err);
    }

    if (fetched) {
        if (fetched.rawPdb) {
            try {
                fs.writeFileSync(path.join(PDB_CACHE_DIR, `${seqHash}.pdb`), fetched.rawPdb, 'utf8');
            } catch {
                // Non-fatal if PDB cache write fails
            }
        }

        const payload = {
            kind: 'protein',
            seqHash,
            header: rec.header,
            name: fetched.proteinName || rec.name,
            sequence: rec.sequence,
            stats,
            source: fetched.source,
            uniprotId: fetched.uniprotId || rec.uniprotId,
            pdbId: fetched.pdbId,
            organism: fetched.organism,
            gene: fetched.gene,
            externalUrl: fetched.externalUrl,
            structure: fetched.structure,
            isSchematicFallback: false,
        };

        await saveProteinCache({
            seqHash,
            uniprotId: payload.uniprotId,
            pdbId: payload.pdbId,
            source: payload.source,
            payload,
        }).catch(() => {});

        return {
            ...payload,
            cached: false,
            records: recordList,
            selectedIndex: safeIdx,
        };
    }

    // 3. Offline / unmatched fallback: deterministic 3D schematic backbone (do not cache as authoritative)
    const fallbackStructure = generateSchematicBackbone(rec.sequence);
    return {
        kind: 'protein',
        seqHash,
        header: rec.header,
        name: rec.name,
        sequence: rec.sequence,
        stats,
        source: 'Schematic 3D (Offline Fallback)',
        uniprotId: rec.uniprotId,
        pdbId: null,
        organism: null,
        gene: null,
        externalUrl: rec.uniprotId ? `https://alphafold.ebi.ac.uk/entry/${rec.uniprotId}` : null,
        structure: fallbackStructure,
        isSchematicFallback: true,
        notice: onlineError
            ? 'Unable to reach AlphaFold / RCSB PDB. Showing a preliminary schematic 3D backbone.'
            : 'No 3D structure found in AlphaFold DB / RCSB PDB (or offline). Showing a hydropathy-based schematic 3D backbone.',
        cached: false,
        records: recordList,
        selectedIndex: safeIdx,
    };
}

// --- Online Protein Search & Direct Import (UniProt REST API + RCSB PDB Search/Data API) ---

function isLikelyUniProtAccession(str) {
    return /^([OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/i.test((str || '').trim());
}

function isLikelyPdbId(str) {
    return /^[0-9][A-Za-z0-9]{3}$/.test((str || '').trim());
}

async function queryUniProtOnce(uniprotQuery, limit) {
    const params = new URLSearchParams({
        query: uniprotQuery,
        fields: 'accession,id,protein_name,gene_names,organism_name,length,xref_pdb',
        format: 'json',
        size: String(limit),
    });
    const url = `https://rest.uniprot.org/uniprotkb/search?${params.toString()}`;
    const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
        throw new Error(`UniProt API error (HTTP ${res.status})`);
    }
    const data = await res.json();
    const list = Array.isArray(data?.results) ? data.results : [];
    return list.map((r) => {
        const recName = r.proteinDescription?.recommendedName?.fullName?.value
            || r.proteinDescription?.submissionNames?.[0]?.fullName?.value
            || r.proteinDescription?.alternativeNames?.[0]?.fullName?.value
            || r.uniProtkbId
            || r.primaryAccession;
        const gene = r.genes?.[0]?.geneName?.value || null;
        const pdbIds = (r.uniProtKBCrossReferences || [])
            .filter((x) => x.database === 'PDB' && x.id)
            .map((x) => String(x.id).toUpperCase())
            .slice(0, 5);
        return {
            provider: 'uniprot',
            uniprotId: r.primaryAccession,
            entryId: r.uniProtkbId || null,
            pdbId: pdbIds[0] || null,
            pdbIds,
            name: recName,
            gene,
            organism: r.organism?.scientificName || null,
            length: r.sequence?.length || null,
            resolution: null,
            method: null,
            externalUrl: `https://www.uniprot.org/uniprotkb/${r.primaryAccession}`,
        };
    });
}

export async function searchUniProtProteins(rawQuery, { humanOnly = true, limit = 12 } = {}) {
    const q = String(rawQuery || '').trim();
    if (!q) return [];
    const safeLimit = Math.max(1, Math.min(25, Number.parseInt(limit, 10) || 12));

    if (isLikelyUniProtAccession(q)) {
        return queryUniProtOnce(`accession:${q.toUpperCase()}`, safeLimit);
    }

    const sanitized = q.replace(/["()]/g, ' ').trim();
    if (!sanitized) return [];

    if (humanOnly) {
        const humanHits = await queryUniProtOnce(`(${sanitized}) AND reviewed:true AND organism_id:9606`, safeLimit);
        if (humanHits.length > 0) return humanHits;
    }

    // Fallback to all reviewed Swiss-Prot entries across species (e.g. GFP, bacterial/viral proteins)
    const reviewedHits = await queryUniProtOnce(`(${sanitized}) AND reviewed:true`, safeLimit);
    if (reviewedHits.length > 0) return reviewedHits;

    return queryUniProtOnce(`(${sanitized})`, safeLimit);
}

async function fetchRCSBEntrySummaries(pdbIds) {
    if (!Array.isArray(pdbIds) || pdbIds.length === 0) return [];
    const query = `
        query($ids: [String!]!) {
            entries(entry_ids: $ids) {
                rcsb_id
                struct { title }
                exptl { method }
                rcsb_entry_info {
                    resolution_combined
                    deposited_polymer_monomer_count
                }
                polymer_entities {
                    rcsb_polymer_entity { pdbx_description }
                    rcsb_entity_source_organism { ncbi_scientific_name }
                    rcsb_polymer_entity_container_identifiers { uniprot_ids }
                }
            }
        }
    `;
    const res = await fetch('https://data.rcsb.org/graphql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables: { ids: pdbIds } }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
        throw new Error(`RCSB Data API error (HTTP ${res.status})`);
    }
    const json = await res.json();
    const entries = Array.isArray(json?.data?.entries) ? json.data.entries : [];

    return entries.filter(Boolean).map((e) => {
        const entities = Array.isArray(e.polymer_entities) ? e.polymer_entities : [];
        let organism = null;
        let uniprotId = null;
        let entityDesc = null;
        for (const ent of entities) {
            if (!entityDesc && ent?.rcsb_polymer_entity?.pdbx_description) {
                entityDesc = ent.rcsb_polymer_entity.pdbx_description;
            }
            if (!organism && ent?.rcsb_entity_source_organism?.[0]?.ncbi_scientific_name) {
                organism = ent.rcsb_entity_source_organism[0].ncbi_scientific_name;
            }
            if (!uniprotId && ent?.rcsb_polymer_entity_container_identifiers?.uniprot_ids?.[0]) {
                uniprotId = ent.rcsb_polymer_entity_container_identifiers.uniprot_ids[0];
            }
        }
        const rawRes = e.rcsb_entry_info?.resolution_combined?.[0];
        return {
            provider: 'rcsb',
            pdbId: e.rcsb_id,
            pdbIds: [e.rcsb_id],
            uniprotId,
            entryId: null,
            name: e.struct?.title || entityDesc || e.rcsb_id,
            gene: null,
            organism,
            length: e.rcsb_entry_info?.deposited_polymer_monomer_count || null,
            resolution: Number.isFinite(rawRes) ? Number(rawRes.toFixed(2)) : null,
            method: e.exptl?.[0]?.method || null,
            externalUrl: `https://www.rcsb.org/structure/${e.rcsb_id}`,
        };
    });
}

export async function searchRCSBProteins(rawQuery, { limit = 12 } = {}) {
    const q = String(rawQuery || '').trim();
    if (!q) return [];
    const safeLimit = Math.max(1, Math.min(25, Number.parseInt(limit, 10) || 12));

    if (isLikelyPdbId(q)) {
        return fetchRCSBEntrySummaries([q.toUpperCase()]);
    }

    const body = {
        query: {
            type: 'terminal',
            service: 'full_text',
            parameters: { value: q },
        },
        request_options: {
            paginate: { start: 0, rows: safeLimit },
            sort: [{ sort_by: 'score', direction: 'desc' }],
        },
        return_type: 'entry',
    };

    const res = await fetch('https://search.rcsb.org/rcsbsearch/v2/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 204) return [];
    if (!res.ok) {
        throw new Error(`RCSB Search API error (HTTP ${res.status})`);
    }
    const data = await res.json();
    const ids = (data?.result_set || []).map((r) => r.identifier).filter(Boolean).slice(0, safeLimit);
    if (ids.length === 0) return [];
    return fetchRCSBEntrySummaries(ids);
}

export async function searchExternalProteins(rawQuery, { provider = 'uniprot', humanOnly = true, limit = 12 } = {}) {
    const q = String(rawQuery || '').trim();
    if (!q) return { provider, query: q, results: [] };

    const effectiveProvider = provider === 'rcsb' || (provider === 'auto' && isLikelyPdbId(q))
        ? 'rcsb'
        : 'uniprot';

    const results = effectiveProvider === 'rcsb'
        ? await searchRCSBProteins(q, { limit })
        : await searchUniProtProteins(q, { humanOnly, limit });

    return {
        provider: effectiveProvider,
        query: q,
        results,
    };
}

/**
 * Downloads a protein directly from RCSB PDB (by PDB ID) or UniProt + AlphaFold DB (by UniProt ID),
 * caches its .pdb coordinates on disk and in SQLite, and returns the standard protein payload.
 */
export async function importExternalProtein({
    provider = 'uniprot',
    uniprotId = null,
    pdbId = null,
    name = null,
    organism = null,
    gene = null,
} = {}) {
    const cleanPdb = pdbId ? String(pdbId).trim().toUpperCase() : null;
    const cleanUniProt = uniprotId ? String(uniprotId).trim().toUpperCase() : null;

    if (provider === 'rcsb' || (cleanPdb && !cleanUniProt)) {
        if (!cleanPdb || !isLikelyPdbId(cleanPdb)) {
            throw new Error('Invalid PDB ID (expected 4 characters, e.g. 7JVR)');
        }
        const pdbUrl = `https://files.rcsb.org/download/${encodeURIComponent(cleanPdb)}.pdb`;
        const pdbRes = await fetch(pdbUrl, {
            signal: AbortSignal.timeout(15000),
        });
        if (!pdbRes.ok) {
            // Very large structures on RCSB may only have mmCIF (not legacy .pdb). If we have a UniProt ID, fall back cleanly!
            if (pdbRes.status === 404 && cleanUniProt) {
                return importExternalProtein({
                    provider: 'uniprot',
                    uniprotId: cleanUniProt,
                    name,
                    organism,
                    gene,
                });
            }
            throw new Error(`Unable to download PDB ${cleanPdb} from RCSB (HTTP ${pdbRes.status}). Very large complexes may only be available in mmCIF format.`);
        }

        const pdbText = await pdbRes.text();
        const structure = parsePDBStructure(pdbText, { isAlphaFold: false });
        if (!structure) {
            throw new Error(`PDB ${cleanPdb} contains no C-alpha protein backbone records.`);
        }

        const primaryChain = structure.chains[0];
        const sequence = (primaryChain?.residues || [])
            .map((r) => (AMINO_ACIDS[r.aa] ? r.aa : 'A'))
            .join('');
        const stats = computeProteinStats(sequence || 'ALA');

        // Include PDB ID in seqHash so different experimental structures of the same protein can coexist in Library
        const seqHash = crypto.createHash('sha256').update(`rcsb:${cleanPdb}:${sequence}`).digest('hex').slice(0, 24);
        try {
            fs.writeFileSync(path.join(PDB_CACHE_DIR, `${seqHash}.pdb`), pdbText, 'utf8');
        } catch {
            // Non-fatal
        }

        const titleLine = pdbText.split(/\r?\n/).find((l) => l.startsWith('TITLE'));
        const pdbTitle = titleLine ? titleLine.slice(10).trim() : null;
        const displayName = (name || pdbTitle || `RCSB PDB ${cleanPdb}`).slice(0, 180);

        const payload = {
            kind: 'protein',
            seqHash,
            header: `>rcsb|${cleanPdb}|${displayName}`,
            name: displayName,
            sequence,
            stats,
            source: `RCSB PDB (${cleanPdb})`,
            uniprotId: cleanUniProt,
            pdbId: cleanPdb,
            organism: organism || null,
            gene: gene || null,
            externalUrl: `https://www.rcsb.org/structure/${cleanPdb}`,
            structure,
            isSchematicFallback: false,
            records: [{
                index: 0,
                name: displayName,
                uniprotId: cleanUniProt,
                length: stats.length,
            }],
            selectedIndex: 0,
        };

        await saveProteinCache({
            seqHash,
            uniprotId: payload.uniprotId,
            pdbId: payload.pdbId,
            source: payload.source,
            payload,
        }).catch(() => {});

        return payload;
    }

    if (!cleanUniProt) {
        throw new Error('Please provide a UniProt ID or PDB ID to import');
    }

    const fastaUrl = `https://rest.uniprot.org/uniprotkb/${encodeURIComponent(cleanUniProt)}.fasta`;
    const fastaRes = await fetch(fastaUrl, {
        headers: { Accept: 'text/plain' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!fastaRes.ok) {
        throw new Error(`Unable to fetch FASTA for UniProt ${cleanUniProt} (HTTP ${fastaRes.status})`);
    }
    const fastaText = await fastaRes.text();
    const resolved = await resolveProteinFromFASTA(fastaText, { recordIndex: 0, forceRefresh: false });
    return {
        ...resolved,
        name: name || resolved.name,
        organism: organism || resolved.organism,
        gene: gene || resolved.gene,
    };
}

export const SAMPLE_PROTEIN_FASTAS = [
    {
        id: 'DRD2',
        label: 'Dopamine D2 Receptor (DRD2)',
        uniprotId: 'P14416',
        length: 443,
        fasta: `>sp|P14416|DRD2_HUMAN D(2) dopamine receptor OS=Homo sapiens OX=9606 GN=DRD2 PE=1 SV=2
MDPLNLSWYDDDLERQNWSRPFNGSDGKADRPHYNYYATLLTLLIAVIVFGNVLVCMAVS
REKALQTTTNYLIVSLAVADLLVATLVMPWVVYLEVVGEWKFSRIHCDIFVTLDVMMCTA
SILNLCAISIDRYTAVAMPMLYNTRYSSKRRVTVMISIVWVLSFTISCPLLFGLNNADQN
ECIIANPAFVVYSSIVSFYVPFIVTLLVYIKIYIVLRRRRKRVNTKRSSRAFRAHLRAPL
KGNCTHPEDMKLCTVIMKSNGSFPVNRRRVEAARRAQELEMEMLSSTSPPERTRYSPIPP
SHHQLTLPDPSHHGLHSTPDSPAKPEKNGHAKDHPKIAKIFEIQTMPNGKTRTSLKTMSR
RKLSQQKEKKATQMLAIVLGVFIICWLPFFITHILNIHCDCNIPPVLYSAFTWLGYVNSA
VNPIIYTTFNIEFRKAFLKILHC`,
    },
    {
        id: 'HTR2A',
        label: 'Serotonin 5-HT2A Receptor (HTR2A)',
        uniprotId: 'P28223',
        length: 471,
        fasta: `>sp|P28223|5HT2A_HUMAN 5-hydroxytryptamine receptor 2A OS=Homo sapiens OX=9606 GN=HTR2A PE=1 SV=2
MDILCEENTSLSSTTNSLMQLNDDTRLYSNDFNSGEANTSDAFNWTVDSENRTNLSCEGC
LSPSCLSLLHLQEKNWSALLTAVVIILTIAGNILVIMAVSLEKKLQNATNYFLMSLAIAD
MLLGFLVMPVSMLTILYGYRWPLPSKLCAVWIYLDVLFSTASIMHLCAISLDRYVAIQNP
IHHSRFNSRTKAFLKIIAVWTISVGISMPIPVFGLQDDSKVFKEGSCLLADDNFVLIGSF
VSFFIPLTIMVITYFLTIKSLQKEATLCVSDLGTRAKLASFSFLPQSSLSSEKLFQRSIH
REPGSYTGRRTMQSISNEQKACKVLGIVFFLFVVMWCPFFITNIMAVICKESCNEDVIGA
LLNVFVWIGYLSSAVNPLVYTLFNKTYRSAFSRYIQCQYKENKKPLQLILVNTIPALAYK
SSQLQMGQKKNSKQDAKTTDNDCSMVALGKQHSEEASKDNSDGVNEKVSCV`,
    },
    {
        id: 'LYZ',
        label: 'Human Lysozyme C (Enzyme)',
        uniprotId: 'P61626',
        length: 148,
        fasta: `>sp|P61626|LYSC_HUMAN Lysozyme C OS=Homo sapiens OX=9606 GN=LYZ PE=1 SV=1
MKALIVLGLVLLSVTVQGKVFERCELARTLKRLGMDGYRGISLANWMCLAKWESGYNTRA
TNYNAGDRSTDYGIFQINSRYWCNDGKTPGAVNACHLSCSALLQDNIADAVACAKRVVRD
PQGIRAWVAWRNRCQNRDVRQYVQGCGV`,
    },
    {
        id: 'INS',
        label: 'Human Insulin (Hormone)',
        uniprotId: 'P01308',
        length: 110,
        fasta: `>sp|P01308|INS_HUMAN Insulin OS=Homo sapiens OX=9606 GN=INS PE=1 SV=1
MALWMRLLPLLALLALWGPDPAAAFVNQHLCGSHLVEALYLVCGERGFFYTPKTRREAED
LQVGQVELGGGPGAGSLQPLALEGSLQKRGIVEQCCTSICSLYQLENYCN`,
    },
];
