/**
 * dockingService.js
 * Hybrid Molecular Docking Engine:
 * - Auto-detects AutoDock Vina (`vina`) + Open Babel (`obabel`) on PATH for real Vina ΔG docking.
 * - Seamlessly falls back to a built-in Pure JS Preliminary Docking Engine:
 *   1. Binding pocket detection (co-crystallized HETATM ligand or 3D grid cavity finder on high-pLDDT core)
 *   2. Multi-start 3D translation/rotation sampling + coordinate refinement
 *   3. Vina-inspired empirical scoring (Gauss1, Gauss2, steric repulsion, H-bond, hydrophobic, salt bridge)
 *   4. Detailed non-covalent interaction analysis (H-bonds, salt bridges, hydrophobic contacts, pocket residues)
 */

import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadDotEnv } from './env.js';
import { getElementData } from './js/chemistry.js';
import { parseSMILES } from './js/smilesParser.js';
import { generate3DCoordinates } from './js/layout3d.js';
import { PDB_CACHE_DIR, AMINO_ACIDS } from './proteinService.js';
import { getProteinCache, getDockingCache, saveDockingCache } from './db.js';

const DOCK_CACHE_SCHEMA_VERSION = 'v4';
const RECEPTOR_PDBQT_CACHE_TAG = 'clean_v2';

export function normalizeCustomGridBox(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const c = raw.center || raw;
    const x = Number(c.x);
    const y = Number(c.y);
    const z = Number(c.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const rawSize = Number(raw.size ?? raw.boxSize ?? 22);
    const size = Number.isFinite(rawSize) ? Math.max(14, Math.min(32, Math.round(rawSize))) : 22;
    const residues = typeof raw.residues === 'string' ? raw.residues.trim().slice(0, 120) : '';
    const source = typeof raw.source === 'string' && raw.source.trim()
        ? raw.source.trim().slice(0, 120)
        : (residues ? `Custom (${residues})` : `Custom Grid Box (${size} Å)`);
    return {
        center: {
            x: Number(Math.max(-500, Math.min(500, x)).toFixed(2)),
            y: Number(Math.max(-500, Math.min(500, y)).toFixed(2)),
            z: Number(Math.max(-500, Math.min(500, z)).toFixed(2)),
        },
        size,
        radius: Number((size * 0.5).toFixed(2)),
        source,
        residues: residues || null,
        isCustom: true,
    };
}

export function buildDockingCacheKey({ seqHash, ligandSmiles, engineTag, gridBox = null }) {
    if (!seqHash || !ligandSmiles || !engineTag) return null;
    const gb = normalizeCustomGridBox(gridBox);
    const gbSuffix = gb
        ? `|gb:${gb.center.x.toFixed(1)},${gb.center.y.toFixed(1)},${gb.center.z.toFixed(1)},${gb.size}`
        : '';
    return crypto
        .createHash('sha256')
        .update(`${DOCK_CACHE_SCHEMA_VERSION}|${seqHash}|${ligandSmiles}|${engineTag}${gbSuffix}`)
        .digest('hex')
        .slice(0, 48);
}

const execFileAsync = promisify(execFile);

function clampInt(val, fallback, min, max) {
    const n = Number.parseInt(String(val ?? ''), 10);
    if (!Number.isInteger(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

export function getDockingConfig() {
    loadDotEnv();
    return {
        vinaCpu: clampInt(process.env.VINA_CPU, 1, 1, 16),
        vinaCpuPercent: clampInt(process.env.VINA_CPU_PERCENT, 50, 10, 100),
        vinaNice: clampInt(process.env.VINA_NICE, 15, 0, 19),
        exhaustiveness: clampInt(process.env.VINA_EXHAUSTIVENESS, 8, 1, 16),
        batchExhaustiveness: clampInt(process.env.VINA_BATCH_EXHAUSTIVENESS, 4, 1, 16),
        maxConcurrent: clampInt(process.env.VINA_MAX_CONCURRENT, 3, 1, 8),
        maxQueue: clampInt(process.env.DOCK_MAX_QUEUE, 12, 1, 50),
        vinaTimeoutMs: clampInt(process.env.VINA_TIMEOUT_MS, 180000, 15000, 600000),
        vinaSeed: clampInt(process.env.VINA_SEED, 42, 0, 2147483647),
    };
}

// --- Bounded Production Docking Queue & Job Progress Registry ---

const JOB_TTL_MS = 10 * 60 * 1000;
const dockJobs = new Map(); // jobId -> jobRecord
const pendingQueue = []; // [{ job, executor, resolveWait, rejectWait }]
let activeJobCount = 0;

function cleanupExpiredJobs() {
    const now = Date.now();
    for (const [id, job] of dockJobs.entries()) {
        if ((job.status === 'completed' || job.status === 'failed') && now - job.updatedAt > JOB_TTL_MS) {
            dockJobs.delete(id);
        }
    }
}

export function getDockQueueStats() {
    const cfg = getDockingConfig();
    return {
        activeCount: activeJobCount,
        queuedCount: pendingQueue.length,
        maxConcurrent: cfg.maxConcurrent,
        maxQueue: cfg.maxQueue,
        vinaCpu: cfg.vinaCpu,
        vinaCpuPercent: cfg.vinaCpuPercent,
    };
}

function snapshotJob(job) {
    if (!job) return null;
    const cfg = getDockingConfig();
    const queueIdx = pendingQueue.findIndex((entry) => entry.job.jobId === job.jobId);
    return {
        jobId: job.jobId,
        kind: job.kind,
        status: job.status,
        progress: job.progress,
        stage: job.stage,
        engine: job.engine,
        ligandName: job.ligandName,
        currentLigand: job.currentLigand,
        currentIndex: job.currentIndex,
        totalCount: job.totalCount,
        queuePosition: queueIdx >= 0 ? queueIdx + 1 : 0,
        activeCount: activeJobCount,
        queuedCount: pendingQueue.length,
        maxConcurrent: cfg.maxConcurrent,
        vinaCpu: cfg.vinaCpu,
        vinaCpuPercent: cfg.vinaCpuPercent,
        elapsedMs: (job.finishedAt || Date.now()) - job.createdAt,
        result: job.status === 'completed' ? job.result : undefined,
        error: job.status === 'failed' ? job.error : undefined,
    };
}

export function getDockJob(jobId) {
    cleanupExpiredJobs();
    const job = dockJobs.get(jobId);
    return snapshotJob(job);
}

function pumpDockQueue() {
    const cfg = getDockingConfig();
    while (activeJobCount < cfg.maxConcurrent && pendingQueue.length > 0) {
        const next = pendingQueue.shift();
        const { job, executor, resolveWait, rejectWait } = next;
        activeJobCount += 1;
        job.status = 'running';
        job.stage = 'preparing';
        job.progress = Math.max(job.progress, 2);
        job.updatedAt = Date.now();

        const updateProgress = (patch = {}) => {
            if (typeof patch.progress === 'number' && Number.isFinite(patch.progress)) {
                job.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
            }
            if (patch.stage) job.stage = patch.stage;
            if (patch.engine) job.engine = patch.engine;
            if (patch.currentLigand !== undefined) job.currentLigand = patch.currentLigand;
            if (typeof patch.currentIndex === 'number') job.currentIndex = patch.currentIndex;
            if (typeof patch.totalCount === 'number') job.totalCount = patch.totalCount;
            job.updatedAt = Date.now();
        };

        Promise.resolve()
            .then(() => executor(updateProgress))
            .then((result) => {
                job.status = 'completed';
                job.progress = 100;
                job.stage = 'completed';
                if (result?.engine) job.engine = result.engine;
                job.result = result;
                job.finishedAt = Date.now();
                job.updatedAt = job.finishedAt;
                resolveWait(result);
            })
            .catch((err) => {
                job.status = 'failed';
                job.stage = 'failed';
                job.error = err?.message || 'Unable to complete docking';
                job.finishedAt = Date.now();
                job.updatedAt = job.finishedAt;
                rejectWait(err);
            })
            .finally(() => {
                activeJobCount = Math.max(0, activeJobCount - 1);
                pumpDockQueue();
            });
    }
}

/**
 * Enqueues a docking job respecting max concurrent workers (default 3) and max queue size.
 * Rejects immediately with statusCode 429 if queue is full.
 */
export function enqueueDockJob({ kind = 'single', ligandName = '', totalCount = 1, executor }) {
    cleanupExpiredJobs();
    const cfg = getDockingConfig();

    if (activeJobCount >= cfg.maxConcurrent && pendingQueue.length >= cfg.maxQueue) {
        const err = new Error(
            `Docking queue is full (${activeJobCount}/${cfg.maxConcurrent} running, ${pendingQueue.length} waiting). Please retry in a moment.`
        );
        err.statusCode = 429;
        err.code = 'QUEUE_FULL';
        throw err;
    }

    const jobId = crypto.randomBytes(10).toString('hex');
    const now = Date.now();
    const job = {
        jobId,
        kind,
        status: 'queued',
        progress: 0,
        stage: 'queued',
        engine: cachedToolsCheck?.engineName || null,
        ligandName: ligandName || '',
        currentLigand: ligandName || '',
        currentIndex: 1,
        totalCount: Math.max(1, totalCount || 1),
        result: null,
        error: null,
        createdAt: now,
        updatedAt: now,
        finishedAt: null,
    };
    dockJobs.set(jobId, job);

    let resolveWait;
    let rejectWait;
    const donePromise = new Promise((res, rej) => {
        resolveWait = res;
        rejectWait = rej;
    });
    // Prevent unhandledRejection when callers poll getDockJob() instead of awaiting donePromise
    donePromise.catch(() => {});

    pendingQueue.push({ job, executor, resolveWait, rejectWait });
    pumpDockQueue();

    return {
        snapshot: snapshotJob(job),
        donePromise,
    };
}

const IGNORED_HETATMS = new Set([
    // Water, ions, salts
    'HOH', 'WAT', 'DOD', 'NA', 'CL', 'K', 'MG', 'CA', 'ZN', 'FE', 'MN', 'CU', 'BR', 'IOD',
    'SO4', 'PO4', 'SO3', 'NO3', 'BCT', 'ACT', 'FMT', 'CIT', 'TLA', 'TAR', 'MLI',
    // Buffers, cryoprotectants, crystallization additives
    'GOL', 'EDO', 'PEG', 'PGE', '1PE', 'P6G', '15P', 'PG4', 'HEZ', 'MPD', 'DMS',
    'TRS', 'MES', 'HEP', 'EPE', 'MOPS', 'IMD', 'ACE', 'NME', 'UNL', 'UNK',
    // Glycans & sugars
    'NAG', 'NDG', 'BMA', 'MAN', 'FUC', 'SUC', 'TRE', 'BGC', 'GLC', 'GAL', 'SIA',
    // Membrane lipids, cholesterol/CHS, and GPCR cryo-EM detergents
    'CLR', 'CHS', 'Y01', 'OLC', 'OLA', 'OLB', 'MPG', 'LMT', 'DDM', 'BOG', 'NGM', 'DMU',
    'PLM', 'STE', 'POP', 'POPE', 'POPC', 'PCW', 'P1O', 'PLC',
    // G-protein / kinase nucleotides & modified residues (prevent picking G-alpha GDP over GPCR orthosteric site)
    'GDP', 'GTP', 'GNP', 'GCP', 'ATP', 'ADP', 'SEP', 'TPO', 'PTR',
]);

const HYDROPHOBIC_RES = new Set(['ALA', 'VAL', 'ILE', 'LEU', 'MET', 'PHE', 'TRP', 'PRO', 'TYR']);
const POLAR_POCKET_RES = new Set(['ASP', 'GLU', 'SER', 'THR', 'TYR', 'TRP', 'PHE', 'HIS', 'ASN', 'GLN', 'ARG', 'LYS']);

let cachedToolsCheck = null;

/**
 * Checks whether `vina` and `obabel` are installed on the host machine.
 */
export async function checkDockingTools() {
    if (cachedToolsCheck) return cachedToolsCheck;

    const hasBin = async (name) => {
        try {
            await execFileAsync('which', [name], { timeout: 2000 });
            return true;
        } catch {
            return false;
        }
    };

    const [hasVina, hasObabel] = await Promise.all([hasBin('vina'), hasBin('obabel')]);
    const cfg = getDockingConfig();
    cachedToolsCheck = {
        hasVina,
        hasObabel,
        vinaReady: hasVina && hasObabel,
        engineName: hasVina && hasObabel ? 'AutoDock Vina' : 'Heuristic Docking (Preliminary)',
        limits: {
            maxConcurrent: cfg.maxConcurrent,
            maxQueue: cfg.maxQueue,
            vinaCpu: cfg.vinaCpu,
            vinaCpuPercent: cfg.vinaCpuPercent,
        },
    };
    return cachedToolsCheck;
}

const AROMATIC_RES = new Set(['PHE', 'TYR', 'TRP', 'HIS']);
const BACKBONE_ATOMS = new Set(['N', 'CA', 'C', 'O', 'OXT']);

function classifyProteinAtom(element, atomName, resName) {
    const el = element.toUpperCase();
    const vdwR = getElementData(el).vdwRadius || 1.7;
    const isPolar = el === 'N' || el === 'O';
    const isHydrophobic = (el === 'C' && atomName !== 'C' && atomName !== 'CA') || el === 'S';
    const isAromatic = AROMATIC_RES.has(resName) && !BACKBONE_ATOMS.has(atomName) && atomName !== 'CB' && (el === 'C' || el === 'N');

    let charge = 0;
    if ((resName === 'ASP' && (atomName === 'OD1' || atomName === 'OD2')) ||
        (resName === 'GLU' && (atomName === 'OE1' || atomName === 'OE2'))) {
        charge = -1;
    } else if ((resName === 'LYS' && atomName === 'NZ') ||
        (resName === 'ARG' && (atomName === 'NH1' || atomName === 'NH2' || atomName === 'NE'))) {
        charge = +1;
    }

    const isDonor = el === 'N' || (el === 'O' && (atomName === 'OG' || atomName === 'OG1' || atomName === 'OH'));
    const isAcceptor = el === 'O' || (el === 'N' && (resName === 'HIS'));

    return { vdwR, isPolar, isHydrophobic, isAromatic, isDonor, isAcceptor, charge };
}

/**
 * Extracts centered heavy protein atoms and any drug-like co-crystallized HETATM ligand from a PDB file.
 */
export function extractDockingAtomsFromPDB(pdbText, centerOffset = { x: 0, y: 0, z: 0 }, isAlphaFold = false) {
    const lines = pdbText.split(/\r?\n/);
    const atoms = [];
    const hetGroups = new Map(); // "chain:resName:resSeq" -> [{x,y,z}]
    const cx = centerOffset?.x || 0;
    const cy = centerOffset?.y || 0;
    const cz = centerOffset?.z || 0;

    for (const line of lines) {
        if (line.startsWith('ENDMDL')) break;

        if (line.startsWith('ATOM  ')) {
            const altLoc = line[16];
            if (altLoc && altLoc !== ' ' && altLoc !== 'A') continue;

            const atomName = line.slice(12, 16).trim();
            let element = line.slice(76, 78).trim();
            if (!element) element = atomName.replace(/[^A-Za-z]/g, '')[0] || 'C';
            element = element[0].toUpperCase() + element.slice(1).toLowerCase();
            if (element === 'H' || element === 'D') continue;

            const resName = line.slice(17, 20).trim().toUpperCase();
            const chainId = (line[21] || 'A').trim() || 'A';
            const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10) || 0;
            const x = Number.parseFloat(line.slice(30, 38).trim()) - cx;
            const y = Number.parseFloat(line.slice(38, 46).trim()) - cy;
            const z = Number.parseFloat(line.slice(46, 54).trim()) - cz;
            const bFactor = Number.parseFloat(line.slice(60, 66).trim());

            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

            const props = classifyProteinAtom(element, atomName, resName);
            atoms.push({
                x, y, z,
                element,
                atomName,
                resName,
                resSeq,
                chainId,
                plddt: isAlphaFold && Number.isFinite(bFactor) ? bFactor : 100,
                ...props,
            });
        } else if (line.startsWith('HETATM')) {
            const resName = line.slice(17, 20).trim().toUpperCase();
            if (IGNORED_HETATMS.has(resName)) continue;

            const atomName = line.slice(12, 16).trim();
            let element = line.slice(76, 78).trim();
            if (!element) element = atomName.replace(/[^A-Za-z]/g, '')[0] || 'C';
            if (element.toUpperCase() === 'H') continue;

            const chainId = (line[21] || 'A').trim() || 'A';
            const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10) || 0;
            const x = Number.parseFloat(line.slice(30, 38).trim()) - cx;
            const y = Number.parseFloat(line.slice(38, 46).trim()) - cy;
            const z = Number.parseFloat(line.slice(46, 54).trim()) - cz;
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

            const key = `${chainId}:${resName}:${resSeq}`;
            if (!hetGroups.has(key)) hetGroups.set(key, { resName, chainId, resSeq, pts: [] });
            hetGroups.get(key).pts.push({ x, y, z });
        }
    }

    // Pick best drug-like co-crystallized ligand (6..80 heavy atoms) ranked by burial inside protein pocket
    // (prevents surface lipids/detergents or peripheral cofactors from outranking buried orthosteric ligands)
    let coLigandPocket = null;
    if (hetGroups.size > 0 && atoms.length > 0) {
        const protGrid = buildSpatialGrid(atoms, 4.5);
        let bestScore = -Infinity;

        for (const grp of hetGroups.values()) {
            const n = grp.pts.length;
            if (n < 6 || n > 80) continue;

            let sx = 0, sy = 0, sz = 0;
            for (const p of grp.pts) { sx += p.x; sy += p.y; sz += p.z; }
            const lx = sx / n, ly = sy / n, lz = sz / n;

            // Measure burial depth: nearby protein atoms within 8 Å + 14-direction ray enclosure
            const nearProt = protGrid.query(lx, ly, lz, 8.0);
            if (nearProt.length < 10) continue; // Ignore detached/floating solvent or surface crystal contacts

            const surrProt = protGrid.query(lx, ly, lz, 13.0);
            let enclosedDirs = 0;
            for (let d = 0; d < ENCLOSURE_DIRS.length; d++) {
                const [dx, dy, dz] = ENCLOSURE_DIRS[d];
                for (let i = 0; i < surrProt.length; i++) {
                    const a = surrProt[i];
                    const vx = a.x - lx, vy = a.y - ly, vz = a.z - lz;
                    const proj = vx * dx + vy * dy + vz * dz;
                    if (proj > 2.2 && proj < 13.0) {
                        const perpSq = (vx * vx + vy * vy + vz * vz) - proj * proj;
                        if (perpSq < 12.25) {
                            enclosedDirs++;
                            break;
                        }
                    }
                }
            }

            // Favor deeply enclosed pockets + classic small-molecule drug size (10..48 heavy atoms)
            const sizeBonus = (n >= 10 && n <= 48) ? 6.0 : (n < 10 ? 2.0 : 3.0);
            const score = enclosedDirs * 4.0 + Math.min(nearProt.length, 80) * 0.25 + sizeBonus;
            if (score > bestScore) {
                bestScore = score;
                coLigandPocket = {
                    center: { x: lx, y: ly, z: lz },
                    resName: grp.resName,
                    atomCount: n,
                    enclosedDirs,
                };
            }
        }
    }

    return { atoms, coLigandPocket };
}

/**
 * Fallback docking atom representation when only a schematic C-alpha trace is available (offline mode).
 */
export function extractDockingAtomsFromSchematic(structure) {
    const atoms = [];
    for (const chain of structure?.chains || []) {
        for (const r of chain.residues || []) {
            const info = AMINO_ACIDS[r.aa];
            const isHydrophobic = info?.group === 'hydrophobic';
            const isPolar = info?.group === 'polar' || info?.group === 'positive' || info?.group === 'negative';
            const charge = info?.group === 'positive' ? 1 : (info?.group === 'negative' ? -1 : 0);
            atoms.push({
                x: r.x,
                y: r.y,
                z: r.z,
                element: isPolar ? 'O' : 'C',
                atomName: 'CA',
                resName: r.resName || info?.three || 'UNK',
                resSeq: r.resSeq,
                chainId: chain.id,
                plddt: 80,
                vdwR: 1.9,
                isPolar,
                isHydrophobic,
                isDonor: isPolar,
                isAcceptor: isPolar,
                charge,
            });
        }
    }
    return { atoms, coLigandPocket: null };
}

// --- Spatial Hash Helper ---

function buildSpatialGrid(atoms, cellSize = 4.0) {
    const inv = 1 / cellSize;
    const grid = new Map();
    const keyOf = (ix, iy, iz) => `${ix},${iy},${iz}`;

    for (let i = 0; i < atoms.length; i++) {
        const a = atoms[i];
        const k = keyOf(Math.floor(a.x * inv), Math.floor(a.y * inv), Math.floor(a.z * inv));
        let bucket = grid.get(k);
        if (!bucket) {
            bucket = [];
            grid.set(k, bucket);
        }
        bucket.push(a);
    }

    return {
        cellSize,
        inv,
        query(x, y, z, radius) {
            const span = Math.ceil(radius * inv);
            const ix0 = Math.floor(x * inv);
            const iy0 = Math.floor(y * inv);
            const iz0 = Math.floor(z * inv);
            const r2 = radius * radius;
            const out = [];
            for (let dx = -span; dx <= span; dx++) {
                for (let dy = -span; dy <= span; dy++) {
                    for (let dz = -span; dz <= span; dz++) {
                        const bucket = grid.get(keyOf(ix0 + dx, iy0 + dy, iz0 + dz));
                        if (!bucket) continue;
                        for (let j = 0; j < bucket.length; j++) {
                            const a = bucket[j];
                            const ddx = a.x - x, ddy = a.y - y, ddz = a.z - z;
                            if (ddx * ddx + ddy * ddy + ddz * ddz <= r2) {
                                out.push(a);
                            }
                        }
                    }
                }
            }
            return out;
        },
    };
}

const ENCLOSURE_DIRS = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    [0.577, 0.577, 0.577], [-0.577, 0.577, 0.577], [0.577, -0.577, 0.577], [-0.577, -0.577, 0.577],
    [0.577, 0.577, -0.577], [-0.577, 0.577, -0.577], [0.577, -0.577, -0.577], [-0.577, -0.577, -0.577],
];

/**
 * Detects the best binding pocket automatically:
 * - Uses co-crystallized ligand center if present in PDB
 * - Otherwise runs a 3D grid geometric cavity search over the confident protein core
 */
export function detectBindingPocket(atoms, coLigandPocket = null, isAlphaFold = false) {
    if (coLigandPocket) {
        return {
            center: {
                x: Number(coLigandPocket.center.x.toFixed(2)),
                y: Number(coLigandPocket.center.y.toFixed(2)),
                z: Number(coLigandPocket.center.z.toFixed(2)),
            },
            radius: 11.0,
            source: `Co-ligand (${coLigandPocket.resName})`,
        };
    }

    if (!atoms || atoms.length === 0) {
        return { center: { x: 0, y: 0, z: 0 }, radius: 10.0, source: 'Default Origin' };
    }

    // Focus bounding box on confident core residues (ignores floppy AlphaFold tails with pLDDT < 60)
    const coreAtoms = isAlphaFold ? atoms.filter((a) => a.plddt >= 60) : atoms;
    const refAtoms = coreAtoms.length >= 30 ? coreAtoms : atoms;

    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let avgX = 0, avgY = 0, avgZ = 0;

    for (const a of refAtoms) {
        if (a.x < minX) minX = a.x; if (a.x > maxX) maxX = a.x;
        if (a.y < minY) minY = a.y; if (a.y > maxY) maxY = a.y;
        if (a.z < minZ) minZ = a.z; if (a.z > maxZ) maxZ = a.z;
        avgX += a.x; avgY += a.y; avgZ += a.z;
    }
    avgX /= refAtoms.length;
    avgY /= refAtoms.length;
    avgZ /= refAtoms.length;

    const grid = buildSpatialGrid(atoms, 4.5);

    // Choose grid step to keep search <= ~4500 grid points (~25 ms)
    const vol = Math.max(1, (maxX - minX) * (maxY - minY) * (maxZ - minZ));
    const step = Math.max(2.6, Math.min(4.2, Math.cbrt(vol / 3500)));

    const candidates = [];
    for (let x = minX + 2; x <= maxX - 2; x += step) {
        for (let y = minY + 2; y <= maxY - 2; y += step) {
            for (let z = minZ + 2; z <= maxZ - 2; z += step) {
                const near = grid.query(x, y, z, 6.2);
                if (near.length < 4) continue;

                let minDistSq = Infinity;
                let druggability = 0;
                for (let i = 0; i < near.length; i++) {
                    const a = near[i];
                    const d2 = (a.x - x) ** 2 + (a.y - y) ** 2 + (a.z - z) ** 2;
                    if (d2 < minDistSq) minDistSq = d2;
                    if (POLAR_POCKET_RES.has(a.resName)) druggability += 0.25;
                    if (HYDROPHOBIC_RES.has(a.resName)) druggability += 0.18;
                }

                // Cavity must be free of severe clash (>2.4 Å) yet adjacent to protein walls (<5.6 Å)
                if (minDistSq < 2.4 * 2.4 || minDistSq > 5.6 * 5.6) continue;

                // Check 14-direction ray enclosure (buried pocket vs exposed solvent)
                const surrounding = grid.query(x, y, z, 13.5);
                if (surrounding.length < 18) continue;

                let enclosedDirs = 0;
                for (let d = 0; d < ENCLOSURE_DIRS.length; d++) {
                    const [dx, dy, dz] = ENCLOSURE_DIRS[d];
                    let hit = false;
                    for (let i = 0; i < surrounding.length; i++) {
                        const a = surrounding[i];
                        const vx = a.x - x, vy = a.y - y, vz = a.z - z;
                        const proj = vx * dx + vy * dy + vz * dz;
                        if (proj > 2.5 && proj < 13.5) {
                            const perpSq = (vx * vx + vy * vy + vz * vz) - proj * proj;
                            if (perpSq < 11.0) {
                                hit = true;
                                break;
                            }
                        }
                    }
                    if (hit) enclosedDirs++;
                }

                if (enclosedDirs < 8) continue;

                // Slight bias toward core center to avoid peripheral crevices
                const distCenter = Math.hypot(x - avgX, y - avgY, z - avgZ);
                const score = enclosedDirs * 3.2 + Math.min(druggability, 14) - distCenter * 0.12;
                candidates.push({ x, y, z, score, enclosedDirs });
            }
        }
    }

    if (candidates.length === 0) {
        return {
            center: {
                x: Number(avgX.toFixed(2)),
                y: Number(avgY.toFixed(2)),
                z: Number(avgZ.toFixed(2)),
            },
            radius: 11.0,
            source: 'Protein Core Center',
        };
    }

    candidates.sort((a, b) => b.score - a.score);
    const peak = candidates[0];
    const cluster = candidates.filter(
        (c) => Math.hypot(c.x - peak.x, c.y - peak.y, c.z - peak.z) <= 6.5
    ).slice(0, 12);

    let cx = 0, cy = 0, cz = 0, wSum = 0;
    for (const c of cluster) {
        const w = Math.max(0.1, c.score);
        cx += c.x * w; cy += c.y * w; cz += c.z * w; wSum += w;
    }

    return {
        center: {
            x: Number((cx / wSum).toFixed(2)),
            y: Number((cy / wSum).toFixed(2)),
            z: Number((cz / wSum).toFixed(2)),
        },
        radius: 11.0,
        source: 'Auto Cavity Detection',
    };
}

/**
 * Prepares a 3D ligand molecule with Vina-like pharmacophore annotations from SMILES.
 */
export function prepareLigandForDocking(smiles) {
    const parsed = parseSMILES(smiles);
    const mol3d = generate3DCoordinates(parsed);

    // Count rotatable single non-ring bonds between heavy atoms
    let rotatableBonds = 0;
    for (const b of mol3d.bonds) {
        const a = mol3d.atoms[b.from];
        const c = mol3d.atoms[b.to];
        if (b.order === 1 && !b.isInRing && a.element !== 'H' && c.element !== 'H') {
            const degA = mol3d.adj[b.from].filter((e) => mol3d.atoms[e.to].element !== 'H').length;
            const degC = mol3d.adj[b.to].filter((e) => mol3d.atoms[e.to].element !== 'H').length;
            if (degA > 1 && degC > 1) rotatableBonds++;
        }
    }

    const heavyAtoms = [];
    for (let i = 0; i < mol3d.atoms.length; i++) {
        const a = mol3d.atoms[i];
        if (a.element === 'H') continue;

        const el = a.element;
        const nbs = mol3d.adj[i];
        const hasH = nbs.some((e) => mol3d.atoms[e.to].element === 'H');
        const heteroNeighbors = nbs.filter((e) => {
            const oe = mol3d.atoms[e.to].element;
            return oe !== 'C' && oe !== 'H';
        }).length;

        const isPolar = el === 'N' || el === 'O';
        const heavyDeg = nbs.filter((e) => mol3d.atoms[e.to].element !== 'H').length;
        const hasDoubleO = nbs.some((e) => e.bond.order === 2 && (mol3d.atoms[e.to].element === 'O' || mol3d.atoms[e.to].element === 'S'));
        const isAromaticC = el === 'C' && Boolean(a.isAromatic) && !hasDoubleO;
        // Include aliphatic sp3 C with <= 1 heteroatom neighbor (e.g. N-CH3, O-CH3, C-CH2-N) & non-carbonyl aromatic C (e.g. purines/indoles)
        const isAliphaticHydrophobicC = el === 'C' && !hasDoubleO && (
            heteroNeighbors === 0 || (a.hybridization === 'sp3' && hasH && heteroNeighbors <= 1)
        );
        const isHydrophobic = isAromaticC || isAliphaticHydrophobicC || el === 'Cl' || el === 'Br' || el === 'I' || el === 'F' || el === 'S';
        const isAromatic = Boolean(a.isAromatic) && !hasDoubleO && (el === 'C' || el === 'N' || el === 'S');
        const isDonor = isPolar && hasH;
        // Planar sp2/aromatic tertiary N (e.g. amide N-Me or methylated purine N1/N3/N7) has delocalized lone pair -> not an H-bond acceptor
        const isDelocalizedTertiaryN = el === 'N' && (a.isAromatic || a.hybridization === 'sp2') && heavyDeg >= 3;
        const isAcceptor = el === 'O' || (el === 'N' && a.charge <= 0 && !isDelocalizedTertiaryN);

        // Physiological charge at pH 7.4: aliphatic sp3 amine N tends to be +1; carboxylic acid O tends to be -1
        let physCharge = a.charge || 0;
        if (el === 'N' && physCharge === 0 && a.hybridization === 'sp3' && !a.isAromatic) {
            const nextToCarbonyl = nbs.some((e) => {
                const nb = mol3d.atoms[e.to];
                return nb.element === 'C' && mol3d.adj[e.to].some((ce) => ce.bond.order === 2 && mol3d.atoms[ce.to].element === 'O');
            });
            if (!nextToCarbonyl) physCharge = +1;
        }

        heavyAtoms.push({
            id: a.id,
            element: el,
            x: a.position.x,
            y: a.position.y,
            z: a.position.z,
            vdwR: getElementData(el).vdwRadius || 1.7,
            isPolar,
            isHydrophobic,
            isAromatic,
            isDonor,
            isAcceptor,
            charge: physCharge,
        });
    }

    return {
        smiles: mol3d.smiles,
        mol3d,
        heavyAtoms,
        rotatableBonds,
    };
}

// --- 3D Rotation & Vina-Inspired Empirical Scoring ---

function eulerToMatrix(rx, ry, rz) {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    return [
        cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz,
        cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz,
        -sy,     sx * cy,                cx * cy,
    ];
}

function transformPoints(atoms, tx, ty, tz, mat) {
    const out = new Float64Array(atoms.length * 3);
    for (let i = 0; i < atoms.length; i++) {
        const a = atoms[i];
        out[i * 3]     = mat[0] * a.x + mat[1] * a.y + mat[2] * a.z + tx;
        out[i * 3 + 1] = mat[3] * a.x + mat[4] * a.y + mat[5] * a.z + ty;
        out[i * 3 + 2] = mat[6] * a.x + mat[7] * a.y + mat[8] * a.z + tz;
    }
    return out;
}

function ramp(d, low, high) {
    if (d <= low) return 1.0;
    if (d >= high) return 0.0;
    return (high - d) / (high - low);
}

/**
 * Vina-inspired empirical binding score (kcal/mol; more negative = stronger predicted affinity).
 */
function scoreLigandPose(ligHeavy, coords, pocketGrid, rotBonds) {
    let rawScore = 0;
    const n = ligHeavy.length;

    for (let i = 0; i < n; i++) {
        const la = ligHeavy[i];
        const lx = coords[i * 3];
        const ly = coords[i * 3 + 1];
        const lz = coords[i * 3 + 2];

        const neighbors = pocketGrid.query(lx, ly, lz, 6.2);
        for (let j = 0; j < neighbors.length; j++) {
            const pa = neighbors[j];
            const dx = lx - pa.x;
            const dy = ly - pa.y;
            const dz = lz - pa.z;
            const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (r > 6.2) continue;

            // Surface distance (AutoDock Vina uses smaller effective vdW radii for soft complementarity)
            const optimal = (la.vdwR + pa.vdwR) * 0.88;
            const d = r - optimal;

            // Gauss1 & Gauss2 attraction
            const g1 = Math.exp(-((d / 0.5) ** 2));
            const g2 = Math.exp(-(((d - 3.0) / 2.0) ** 2));
            rawScore += -0.0356 * g1 - 0.00516 * g2;

            // Steric clash repulsion
            if (d < 0) {
                rawScore += 0.92 * d * d;
                if (d < -1.0) rawScore += 2.4 * (d + 1.0) * (d + 1.0);
            }

            // Hydrophobic contact
            if (la.isHydrophobic && pa.isHydrophobic) {
                rawScore += -0.038 * ramp(d, 0.5, 1.5);
            }

            // Hydrogen bond
            if ((la.isDonor && pa.isAcceptor) || (la.isAcceptor && pa.isDonor)) {
                rawScore += -0.59 * ramp(d, -0.7, 0.05);
            }

            // Salt bridge / electrostatic complementarity
            if (la.charge !== 0 && pa.charge !== 0 && la.charge * pa.charge < 0 && r >= 2.2 && r <= 4.6) {
                rawScore += -0.95 * ramp(r, 3.2, 4.6);
            }
        }
    }

    // Vina torsional entropy normalization
    const normFactor = 1 + 0.05846 * rotBonds;
    return rawScore / normFactor;
}

/**
 * Analyzes non-covalent interactions between a docked ligand pose and surrounding pocket atoms.
 */
function analyzePoseInteractions(ligand, coords, pocketGrid) {
    const interactions = [];
    const residueMap = new Map();
    const seenPairs = new Map();

    for (let i = 0; i < ligand.heavyAtoms.length; i++) {
        const la = ligand.heavyAtoms[i];
        const lx = coords[i * 3];
        const ly = coords[i * 3 + 1];
        const lz = coords[i * 3 + 2];

        const neighbors = pocketGrid.query(lx, ly, lz, 4.5);
        for (const pa of neighbors) {
            const dist = Math.hypot(lx - pa.x, ly - pa.y, lz - pa.z);
            if (dist < 1.5 || dist > 4.5) continue;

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
            if (dist < rec.minDist) {
                rec.minDist = dist;
                rec.pos = { x: pa.x, y: pa.y, z: pa.z };
            }

            let interactionType = null;
            if (la.charge !== 0 && pa.charge !== 0 && la.charge * pa.charge < 0 && dist <= 4.3) {
                interactionType = 'salt-bridge';
            } else if (((la.isDonor && pa.isAcceptor) || (la.isAcceptor && pa.isDonor)) && dist <= 3.55) {
                interactionType = 'hbond';
            } else if (la.isAromatic && pa.isAromatic && dist <= 4.4) {
                interactionType = 'pi-stacking';
            } else if (la.isHydrophobic && pa.isHydrophobic && dist <= 4.0) {
                interactionType = 'hydrophobic';
            }

            if (interactionType) {
                rec.types.add(interactionType);
                const pairKey = `${interactionType}:${resKey}`;
                const existingIdx = seenPairs.get(pairKey);
                if (existingIdx === undefined) {
                    seenPairs.set(pairKey, interactions.length);
                    interactions.push({
                        type: interactionType,
                        distance: Number(dist.toFixed(2)),
                        residueLabel: `${pa.resName}${pa.resSeq}`,
                        chainId: pa.chainId,
                        atomName: pa.atomName,
                        from: { x: Number(lx.toFixed(3)), y: Number(ly.toFixed(3)), z: Number(lz.toFixed(3)) },
                        to: { x: Number(pa.x.toFixed(3)), y: Number(pa.y.toFixed(3)), z: Number(pa.z.toFixed(3)) },
                    });
                } else if (dist < interactions[existingIdx].distance) {
                    // Keep closest atom contact for this residue & interaction type
                    interactions[existingIdx] = {
                        type: interactionType,
                        distance: Number(dist.toFixed(2)),
                        residueLabel: `${pa.resName}${pa.resSeq}`,
                        chainId: pa.chainId,
                        atomName: pa.atomName,
                        from: { x: Number(lx.toFixed(3)), y: Number(ly.toFixed(3)), z: Number(lz.toFixed(3)) },
                        to: { x: Number(pa.x.toFixed(3)), y: Number(pa.y.toFixed(3)), z: Number(pa.z.toFixed(3)) },
                    };
                }
            }
        }
    }

    // Prioritize salt bridges, H-bonds & pi-stacking; suppress duplicate hydrophobic on residues already marked pi-stacking
    const salt = interactions.filter((x) => x.type === 'salt-bridge').sort((a, b) => a.distance - b.distance);
    const hbonds = interactions.filter((x) => x.type === 'hbond').sort((a, b) => a.distance - b.distance).slice(0, 8);
    const piStack = interactions.filter((x) => x.type === 'pi-stacking').sort((a, b) => a.distance - b.distance).slice(0, 6);
    const piResidueKeys = new Set(piStack.map((x) => `${x.chainId}:${x.residueLabel}`));
    const hydro = interactions
        .filter((x) => x.type === 'hydrophobic' && !piResidueKeys.has(`${x.chainId}:${x.residueLabel}`))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 8);
    const finalInteractions = [...salt, ...hbonds, ...piStack, ...hydro];

    const contactResidues = Array.from(residueMap.values())
        .map((r) => ({
            residueLabel: r.residueLabel,
            chainId: r.chainId,
            resName: r.resName,
            resSeq: r.resSeq,
            minDist: Number(r.minDist.toFixed(2)),
            types: Array.from(r.types),
            pos: {
                x: Number(r.pos.x.toFixed(3)),
                y: Number(r.pos.y.toFixed(3)),
                z: Number(r.pos.z.toFixed(3)),
            },
        }))
        .sort((a, b) => a.minDist - b.minDist)
        .slice(0, 12);

    return {
        interactions: finalInteractions,
        contactResidues,
        counts: {
            hbond: hbonds.length,
            saltBridge: salt.length,
            piStacking: piStack.length,
            hydrophobic: hydro.length,
        },
    };
}

function buildFullLigandPosePayload(ligand, tx, ty, tz, mat) {
    const allAtoms = ligand.mol3d.atoms.map((a) => ({
        id: a.id,
        element: a.element,
        charge: a.charge || 0,
        position: {
            x: Number((mat[0] * a.position.x + mat[1] * a.position.y + mat[2] * a.position.z + tx).toFixed(3)),
            y: Number((mat[3] * a.position.x + mat[4] * a.position.y + mat[5] * a.position.z + ty).toFixed(3)),
            z: Number((mat[6] * a.position.x + mat[7] * a.position.y + mat[8] * a.position.z + tz).toFixed(3)),
        },
    }));

    const bonds = ligand.mol3d.bonds.map((b) => ({
        from: b.from,
        to: b.to,
        order: b.order,
        isAromatic: Boolean(b.isAromatic),
    }));

    return { atoms: allAtoms, bonds };
}

function computeHeavyRMSD(coordsA, coordsB) {
    const n = coordsA.length / 3;
    if (n === 0) return 0;
    let sum = 0;
    for (let i = 0; i < coordsA.length; i++) {
        const d = coordsA[i] - coordsB[i];
        sum += d * d;
    }
    return Math.sqrt(sum / n);
}

/**
 * Pure JS Preliminary Rigid-Ligand Docking Engine (multi-start sampling + coordinate refinement).
 */
export function runHeuristicDocking(ligand, allProteinAtoms, pocket) {
    const pc = pocket.center;
    const pocketAtoms = allProteinAtoms.filter(
        (a) => Math.hypot(a.x - pc.x, a.y - pc.y, a.z - pc.z) <= 16.5
    );
    const activeAtoms = pocketAtoms.length >= 10 ? pocketAtoms : allProteinAtoms;
    const pocketGrid = buildSpatialGrid(activeAtoms, 4.0);

    // 1. Deterministic quasi-random sampling across pocket offsets and 3D rotations
    const samples = [];
    const totalSamples = 180;
    const golden = 1.61803398875;

    for (let s = 0; s < totalSamples; s++) {
        // Halton-like quasi-random in [-1, 1]
        const u1 = ((s * 0.6180339887) % 1) * 2 - 1;
        const u2 = ((s * 0.3247179572) % 1) * 2 - 1;
        const u3 = ((s * 0.2207440846) % 1) * 2 - 1;

        const tx = pc.x + u1 * 3.4;
        const ty = pc.y + u2 * 3.4;
        const tz = pc.z + u3 * 3.4;

        const rx = ((s * golden * 2.1) % (2 * Math.PI));
        const ry = Math.acos(1 - 2 * ((s + 0.5) / totalSamples));
        const rz = ((s * 2.3999632297) % (2 * Math.PI));

        const mat = eulerToMatrix(rx, ry, rz);
        const coords = transformPoints(ligand.heavyAtoms, tx, ty, tz, mat);
        const score = scoreLigandPose(ligand.heavyAtoms, coords, pocketGrid, ligand.rotatableBonds);
        samples.push({ tx, ty, tz, rx, ry, rz, score });
    }

    samples.sort((a, b) => a.score - b.score);
    const topSeeds = samples.slice(0, 14);

    // 2. Local multi-scale coordinate refinement on top seeds
    const stepSchedule = [
        { tStep: 1.0, rStep: 0.42 },
        { tStep: 0.45, rStep: 0.18 },
        { tStep: 0.18, rStep: 0.07 },
    ];

    const refined = [];
    for (const seed of topSeeds) {
        let state = { ...seed };

        for (const { tStep, rStep } of stepSchedule) {
            let improved = true;
            let iter = 0;
            while (improved && iter++ < 5) {
                improved = false;
                const keys = [
                    ['tx', tStep], ['ty', tStep], ['tz', tStep],
                    ['rx', rStep], ['ry', rStep], ['rz', rStep],
                ];
                for (const [k, delta] of keys) {
                    for (const dir of [-1, 1]) {
                        const cand = { ...state, [k]: state[k] + dir * delta };
                        // Keep pose near pocket center
                        if (Math.hypot(cand.tx - pc.x, cand.ty - pc.y, cand.tz - pc.z) > 7.5) continue;
                        const mat = eulerToMatrix(cand.rx, cand.ry, cand.rz);
                        const coords = transformPoints(ligand.heavyAtoms, cand.tx, cand.ty, cand.tz, mat);
                        const sc = scoreLigandPose(ligand.heavyAtoms, coords, pocketGrid, ligand.rotatableBonds);
                        if (sc < state.score - 1e-4) {
                            state = { ...cand, score: sc };
                            improved = true;
                        }
                    }
                }
            }
        }

        const mat = eulerToMatrix(state.rx, state.ry, state.rz);
        const coords = transformPoints(ligand.heavyAtoms, state.tx, state.ty, state.tz, mat);
        refined.push({ ...state, mat, coords });
    }

    refined.sort((a, b) => a.score - b.score);

    // 3. Cluster by RMSD >= 1.8 Å to keep top 5 distinct poses
    const selected = [];
    for (const cand of refined) {
        const isDistinct = selected.every((s) => computeHeavyRMSD(cand.coords, s.coords) >= 1.8);
        if (isDistinct) {
            selected.push(cand);
            if (selected.length >= 5) break;
        }
    }
    if (selected.length === 0 && refined.length > 0) {
        selected.push(refined[0]);
    }

    return selected.map((pose, idx) => {
        const analysis = analyzePoseInteractions(ligand, pose.coords, pocketGrid);
        const fullLigand = buildFullLigandPosePayload(ligand, pose.tx, pose.ty, pose.tz, pose.mat);
        return {
            rank: idx + 1,
            score: Number(pose.score.toFixed(2)),
            unit: 'kcal/mol (est.)',
            center: {
                x: Number(pose.tx.toFixed(2)),
                y: Number(pose.ty.toFixed(2)),
                z: Number(pose.tz.toFixed(2)),
            },
            ligand: fullLigand,
            interactions: analysis.interactions,
            contactResidues: analysis.contactResidues,
            counts: analysis.counts,
        };
    });
}

// --- AutoDock Vina Integration (runs automatically when `vina` + `obabel` are installed) ---

function serializeLigandToMolV2000(mol3d) {
    const atoms = mol3d.atoms;
    const bonds = mol3d.bonds;
    const lines = [
        'PentamineLigand',
        '  Pentamine3D',
        '',
        `${String(atoms.length).padStart(3, ' ')}${String(bonds.length).padStart(3, ' ')}  0  0  0  0  0  0  0  0999 V2000`,
    ];

    for (const a of atoms) {
        const x = a.position.x.toFixed(4).padStart(10, ' ');
        const y = a.position.y.toFixed(4).padStart(10, ' ');
        const z = a.position.z.toFixed(4).padStart(10, ' ');
        const sym = a.element.padEnd(3, ' ');
        lines.push(`${x}${y}${z} ${sym} 0  0  0  0  0  0  0  0  0  0  0  0`);
    }

    for (const b of bonds) {
        const a1 = String(b.from + 1).padStart(3, ' ');
        const a2 = String(b.to + 1).padStart(3, ' ');
        const ord = String(b.isAromatic ? 4 : Math.max(1, Math.min(3, Math.round(b.order)))).padStart(3, ' ');
        lines.push(`${a1}${a2}${ord}  0  0  0  0`);
    }
    lines.push('M  END');
    return lines.join('\n') + '\n';
}

const AUTODOCK_TYPE_TO_ELEMENT = {
    C: 'C', A: 'C',
    N: 'N', NA: 'N', NS: 'N',
    O: 'O', OA: 'O', OS: 'O',
    S: 'S', SA: 'S',
    P: 'P',
    F: 'F',
    CL: 'Cl',
    BR: 'Br',
    I: 'I',
    B: 'B',
    SI: 'Si',
    H: 'H', HD: 'H', HS: 'H',
};

const COVALENT_RADIUS = {
    C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07,
    F: 0.57, Cl: 1.02, Br: 1.20, I: 1.39, B: 0.84, Si: 1.11,
};

function parsePdbqtElement(line) {
    // AutoDock PDBQT stores atom type in columns 77-79 (last whitespace-delimited token)
    const adType = (line.slice(76, 80).trim() || line.trim().split(/\s+/).pop() || '').toUpperCase();
    if (AUTODOCK_TYPE_TO_ELEMENT[adType]) {
        return AUTODOCK_TYPE_TO_ELEMENT[adType];
    }
    const atomName = line.slice(12, 16).trim().replace(/[^A-Za-z]/g, '');
    const upper = atomName.toUpperCase();
    if (upper.startsWith('CL')) return 'Cl';
    if (upper.startsWith('BR')) return 'Br';
    if (upper.startsWith('SI')) return 'Si';
    return upper[0] || 'C';
}

function extractPdbqtHeavyAtoms(blockText, cx = 0, cy = 0, cz = 0) {
    const atoms = [];
    for (const line of blockText.split(/\r?\n/)) {
        if (!line.startsWith('ATOM') && !line.startsWith('HETATM')) continue;
        const el = parsePdbqtElement(line);
        if (el === 'H') continue;
        const x = Number.parseFloat(line.slice(30, 38).trim()) - cx;
        const y = Number.parseFloat(line.slice(38, 46).trim()) - cy;
        const z = Number.parseFloat(line.slice(46, 54).trim()) - cz;
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            atoms.push({ x, y, z, element: el });
        }
    }
    return atoms;
}

/**
 * Open Babel reorders ligand atoms into a torsion tree (ROOT / BRANCH) when writing PDBQT,
 * and AutoDock Vina preserves that PDBQT order in its output.
 * By matching the pre-docking ligand.pdbqt coordinates against ligand.heavyAtoms (same coords),
 * we recover the exact 1-to-1 bijection pdbqtIndex -> originalHeavyIndex!
 */
export function buildPdbqtToOriginalHeavyMap(inputPdbqtText, heavyAtoms) {
    const pdbqtAtoms = extractPdbqtHeavyAtoms(inputPdbqtText, 0, 0, 0);
    if (pdbqtAtoms.length !== heavyAtoms.length) return null;

    const usedOrig = new Set();
    const mapping = new Array(pdbqtAtoms.length);

    for (let k = 0; k < pdbqtAtoms.length; k++) {
        const pa = pdbqtAtoms[k];
        let bestIdx = -1;
        let bestDist = Infinity;

        for (let i = 0; i < heavyAtoms.length; i++) {
            if (usedOrig.has(i)) continue;
            const ha = heavyAtoms[i];
            if (ha.element !== pa.element) continue;
            const d = Math.hypot(pa.x - ha.x, pa.y - ha.y, pa.z - ha.z);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }

        // Fallback ignoring element only if coordinates match identically (<0.05 Å)
        if (bestIdx < 0 || bestDist > 0.15) {
            for (let i = 0; i < heavyAtoms.length; i++) {
                if (usedOrig.has(i)) continue;
                const ha = heavyAtoms[i];
                const d = Math.hypot(pa.x - ha.x, pa.y - ha.y, pa.z - ha.z);
                if (d < bestDist) {
                    bestDist = d;
                    bestIdx = i;
                }
            }
        }

        if (bestIdx < 0 || bestDist > 0.25) return null;
        usedOrig.add(bestIdx);
        mapping[k] = bestIdx;
    }

    return mapping;
}

function inferCovalentBondsFromCoords(atoms) {
    const bonds = [];
    for (let i = 0; i < atoms.length; i++) {
        const a = atoms[i];
        const rA = COVALENT_RADIUS[a.element] || 0.77;
        for (let j = i + 1; j < atoms.length; j++) {
            const b = atoms[j];
            const rB = COVALENT_RADIUS[b.element] || 0.77;
            const d = Math.hypot(
                a.position.x - b.position.x,
                a.position.y - b.position.y,
                a.position.z - b.position.z
            );
            if (d >= 0.4 && d <= rA + rB + 0.42) {
                bonds.push({ from: i, to: j, order: 1, isAromatic: false });
            }
        }
    }
    return bonds;
}

export function parseVinaOutputPdbqt(pdbqtText, ligand, centerOffset, pocketGrid, pdbqtToOrig = null) {
    const models = pdbqtText.split(/^ENDMDL/m).filter((m) => m.includes('ATOM') || m.includes('HETATM'));
    const cx = centerOffset?.x || 0;
    const cy = centerOffset?.y || 0;
    const cz = centerOffset?.z || 0;
    const n = ligand.heavyAtoms.length;

    const poses = [];
    for (let mIdx = 0; mIdx < Math.min(5, models.length); mIdx++) {
        const block = models[mIdx];
        const scoreMatch = block.match(/REMARK VINA RESULT:\s+([-\d.]+)/);
        const score = scoreMatch ? Number.parseFloat(scoreMatch[1]) : 0;

        const dockedCoords = extractPdbqtHeavyAtoms(block, cx, cy, cz);
        if (dockedCoords.length < n) continue;

        const useExactMap = Array.isArray(pdbqtToOrig) && pdbqtToOrig.length === n;
        const flat = new Float64Array(n * 3);
        const allAtoms = new Array(n);
        const heavyIdToNew = new Map();
        let sx = 0, sy = 0, sz = 0;

        if (useExactMap) {
            // Re-place Vina's torsion-tree-ordered atoms back into original heavyAtoms indices
            for (let k = 0; k < n; k++) {
                const origIdx = pdbqtToOrig[k];
                const p = dockedCoords[k];
                const ha = ligand.heavyAtoms[origIdx];
                flat[origIdx * 3] = p.x;
                flat[origIdx * 3 + 1] = p.y;
                flat[origIdx * 3 + 2] = p.z;
                sx += p.x; sy += p.y; sz += p.z;
                heavyIdToNew.set(ha.id, origIdx);
                allAtoms[origIdx] = {
                    id: origIdx,
                    element: ha.element,
                    charge: ha.charge || 0,
                    position: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)) },
                };
            }
        } else {
            for (let k = 0; k < n; k++) {
                const p = dockedCoords[k];
                flat[k * 3] = p.x;
                flat[k * 3 + 1] = p.y;
                flat[k * 3 + 2] = p.z;
                sx += p.x; sy += p.y; sz += p.z;
                allAtoms[k] = {
                    id: k,
                    element: p.element,
                    charge: 0,
                    position: { x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)) },
                };
            }
        }

        let bonds = [];
        if (useExactMap) {
            let hasStretchedBond = false;
            for (const b of ligand.mol3d.bonds) {
                if (heavyIdToNew.has(b.from) && heavyIdToNew.has(b.to)) {
                    const fromIdx = heavyIdToNew.get(b.from);
                    const toIdx = heavyIdToNew.get(b.to);
                    const a = allAtoms[fromIdx].position;
                    const c = allAtoms[toIdx].position;
                    if (Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z) > 2.6) {
                        hasStretchedBond = true;
                        break;
                    }
                    bonds.push({
                        from: fromIdx,
                        to: toIdx,
                        order: b.order,
                        isAromatic: Boolean(b.isAromatic),
                    });
                }
            }
            if (hasStretchedBond) {
                bonds = inferCovalentBondsFromCoords(allAtoms);
            }
        } else {
            bonds = inferCovalentBondsFromCoords(allAtoms);
        }

        const analysis = analyzePoseInteractions(ligand, flat, pocketGrid);
        poses.push({
            rank: poses.length + 1,
            score: Number(score.toFixed(2)),
            unit: 'kcal/mol (Vina ΔG)',
            center: { x: Number((sx / n).toFixed(2)), y: Number((sy / n).toFixed(2)), z: Number((sz / n).toFixed(2)) },
            ligand: { atoms: allAtoms, bonds },
            interactions: analysis.interactions,
            contactResidues: analysis.contactResidues,
            counts: analysis.counts,
        });
    }
    return poses;
}

/**
 * Strips co-crystallized ligands (HETATM), crystallographic waters, lipids, detergents,
 * alternate conformers, and extra models so the binding pocket is completely open
 * before converting the receptor to PDBQT for AutoDock Vina.
 */
export function prepareCleanReceptorPdb(pdbText) {
    const lines = String(pdbText || '').split(/\r?\n/);
    const clean = [];
    for (const line of lines) {
        if (line.startsWith('ENDMDL')) break;
        if (line.startsWith('TER')) {
            clean.push('TER');
            continue;
        }
        if (!line.startsWith('ATOM  ')) continue;

        // Keep only primary conformer (blank or 'A') to avoid ghost overlapping side-chains
        const altLoc = line[16];
        if (altLoc && altLoc !== ' ' && altLoc !== 'A') continue;

        // Drop pre-existing H/D atoms so Open Babel builds clean pH 7.4 polar hydrogens
        const atomName = line.slice(12, 16).trim();
        let el = line.slice(76, 78).trim();
        if (!el) el = atomName.replace(/[^A-Za-z]/g, '')[0] || 'C';
        const elUp = el.toUpperCase();
        if (elUp === 'H' || elUp === 'D') continue;

        const normalized = altLoc === 'A'
            ? `${line.slice(0, 16)} ${line.slice(17)}`
            : line;
        clean.push(normalized);
    }
    clean.push('END');
    return `${clean.join('\n')}\n`;
}

/**
 * Converts a cleaned protein-only PDB to PDBQT (with pH 7.4 polar hydrogens for Vina H-bonding)
 * and caches it on disk under `<seqHash>.clean_v2.pdbqt` so co-ligands & waters never plug the pocket.
 */
async function ensureReceptorPdbqt(pdbPath, seqHash, tmpDir) {
    const cachedPdbqt = seqHash ? path.join(PDB_CACHE_DIR, `${seqHash}.${RECEPTOR_PDBQT_CACHE_TAG}.pdbqt`) : null;
    if (cachedPdbqt && fs.existsSync(cachedPdbqt) && fs.statSync(cachedPdbqt).size > 0) {
        return cachedPdbqt;
    }

    const rawPdb = fs.readFileSync(pdbPath, 'utf8');
    const cleanPdbPath = path.join(tmpDir, 'receptor_clean.pdb');
    fs.writeFileSync(cleanPdbPath, prepareCleanReceptorPdb(rawPdb), 'utf8');

    const tempOut = path.join(tmpDir, 'receptor.pdbqt');
    try {
        await execFileAsync('obabel', ['-ipdb', cleanPdbPath, '-opdbqt', '-O', tempOut, '-xr', '-p', '7.4'], { timeout: 30000 });
    } catch {
        // Fallback if a non-standard residue fails pH protonation
        await execFileAsync('obabel', ['-ipdb', cleanPdbPath, '-opdbqt', '-O', tempOut, '-xr', '-h'], { timeout: 30000 });
    }

    if (cachedPdbqt) {
        try {
            fs.copyFileSync(tempOut, cachedPdbqt);
            return cachedPdbqt;
        } catch {
            return tempOut;
        }
    }
    return tempOut;
}

/**
 * Spawns AutoDock Vina with:
 * - `--cpu <VINA_CPU>` thread cap
 * - Low OS scheduling priority (`os.setPriority(pid, VINA_NICE)`)
 * - Pure-Node POSIX SIGSTOP/SIGCONT duty-cycle CPU% limiter (`VINA_CPU_PERCENT < 100`)
 * - Real-time stdout progress parser (parses Vina's 51-star progress bar -> 0..100%)
 */
function spawnVinaWithProgress(args, { cfg, onPercent }) {
    return new Promise((resolve, reject) => {
        const child = spawn('vina', args, {
            stdio: ['ignore', 'pipe', 'pipe'],
        });

        // Lower OS priority so other PM2 apps, MariaDB, and Nginx always preempt Vina
        if (child.pid && cfg.vinaNice > 0) {
            try {
                os.setPriority(child.pid, cfg.vinaNice);
            } catch {
                // Non-fatal if OS disallows renice
            }
        }

        // Duty-cycle CPU% throttle (e.g. 50% -> 100ms run / 100ms SIGSTOP) on Linux/macOS
        let throttleTimer = null;
        let isPaused = false;
        let finished = false;
        const canThrottle = process.platform !== 'win32' && cfg.vinaCpuPercent < 100 && child.pid;
        if (canThrottle) {
            const cycleMs = 200;
            const runMs = Math.max(20, Math.round((cycleMs * cfg.vinaCpuPercent) / 100));
            const pauseMs = Math.max(20, cycleMs - runMs);

            const scheduleNext = () => {
                if (finished) return;
                throttleTimer = setTimeout(() => {
                    if (finished) return;
                    try {
                        if (!isPaused) {
                            child.kill('SIGSTOP');
                            isPaused = true;
                        }
                    } catch {
                        return;
                    }
                    throttleTimer = setTimeout(() => {
                        if (finished) return;
                        try {
                            if (isPaused) {
                                child.kill('SIGCONT');
                                isPaused = false;
                            }
                        } catch {
                            return;
                        }
                        scheduleNext();
                    }, pauseMs);
                }, runMs);
            };
            scheduleNext();
        }

        const resumeIfPaused = () => {
            if (isPaused) {
                try {
                    child.kill('SIGCONT');
                } catch {
                    // Process already exited
                }
                isPaused = false;
            }
        };

        const cleanupTimers = () => {
            finished = true;
            if (throttleTimer) {
                clearTimeout(throttleTimer);
                throttleTimer = null;
            }
            if (timeoutHandle) {
                clearTimeout(timeoutHandle);
                timeoutHandle = null;
            }
            resumeIfPaused();
        };

        let timedOut = false;
        let timeoutHandle = setTimeout(() => {
            timedOut = true;
            cleanupTimers();
            try {
                child.kill('SIGTERM');
            } catch {
                // Ignore
            }
        }, cfg.vinaTimeoutMs);

        let stdoutBuf = '';
        let stderrBuf = '';
        let seenRuler = false;
        let starCount = 0;
        let lastReportedPct = -1;

        child.stdout.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            stdoutBuf += text;

            if (!seenRuler && stdoutBuf.includes('|----|')) {
                seenRuler = true;
                const afterRuler = stdoutBuf.slice(stdoutBuf.lastIndexOf('|----|') + 6);
                const rulerEnd = afterRuler.indexOf('\n');
                const initialStars = rulerEnd >= 0 ? afterRuler.slice(rulerEnd + 1) : '';
                starCount = (initialStars.match(/\*/g) || []).length;
            } else if (seenRuler) {
                const added = (text.match(/\*/g) || []).length;
                starCount += added;
            }

            if (seenRuler && onPercent) {
                const pct = Math.min(100, Math.round((starCount / 51) * 100));
                if (pct !== lastReportedPct) {
                    lastReportedPct = pct;
                    onPercent(pct);
                }
            }
        });

        child.stderr.on('data', (chunk) => {
            stderrBuf += chunk.toString('utf8');
        });

        child.on('error', (err) => {
            cleanupTimers();
            reject(err);
        });

        child.on('close', (code) => {
            cleanupTimers();
            if (timedOut) {
                reject(new Error(`AutoDock Vina timed out after ${Math.round(cfg.vinaTimeoutMs / 1000)}s`));
                return;
            }
            if (code !== 0) {
                reject(new Error(stderrBuf.trim() || `AutoDock Vina exited with code ${code}`));
                return;
            }
            if (onPercent && lastReportedPct < 100) {
                onPercent(100);
            }
            resolve({ stdout: stdoutBuf, stderr: stderrBuf });
        });
    });
}

async function runAutoDockVina(
    pdbPath,
    ligand,
    pocket,
    centerOffset,
    allProteinAtoms,
    { seqHash = null, exhaustiveness = null, onStageProgress = null } = {}
) {
    const cfg = getDockingConfig();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pentamine-vina-'));
    try {
        const ligMolPath = path.join(tmpDir, 'ligand.mol');
        const ligPdbqtPath = path.join(tmpDir, 'ligand.pdbqt');
        const outPdbqtPath = path.join(tmpDir, 'docked.pdbqt');

        onStageProgress?.({ progress: 6, stage: 'preparing_receptor' });
        const recPdbqtPath = await ensureReceptorPdbqt(pdbPath, seqHash, tmpDir);

        onStageProgress?.({ progress: 12, stage: 'preparing_ligand' });
        fs.writeFileSync(ligMolPath, serializeLigandToMolV2000(ligand.mol3d), 'utf8');
        await execFileAsync('obabel', ['-imol', ligMolPath, '-opdbqt', '-O', ligPdbqtPath, '-h'], { timeout: 15000 });
        const ligPdbqtText = fs.readFileSync(ligPdbqtPath, 'utf8');
        const pdbqtToOrig = buildPdbqtToOriginalHeavyMap(ligPdbqtText, ligand.heavyAtoms);

        const cx = pocket.center.x + (centerOffset?.x || 0);
        const cy = pocket.center.y + (centerOffset?.y || 0);
        const cz = pocket.center.z + (centerOffset?.z || 0);
        const boxSize = Math.max(14, Math.min(32, Math.round(pocket.size || 22)));
        const exVal = exhaustiveness ?? cfg.exhaustiveness;

        onStageProgress?.({ progress: 15, stage: 'running_vina' });
        await spawnVinaWithProgress(
            [
                '--receptor', recPdbqtPath,
                '--ligand', ligPdbqtPath,
                '--center_x', cx.toFixed(3),
                '--center_y', cy.toFixed(3),
                '--center_z', cz.toFixed(3),
                '--size_x', String(boxSize),
                '--size_y', String(boxSize),
                '--size_z', String(boxSize),
                '--cpu', String(cfg.vinaCpu),
                '--seed', String(cfg.vinaSeed),
                '--exhaustiveness', String(exVal),
                '--num_modes', '5',
                '--out', outPdbqtPath,
            ],
            {
                cfg,
                onPercent: (vinaPct) => {
                    const mapped = 15 + Math.round((vinaPct / 100) * 80);
                    onStageProgress?.({ progress: mapped, stage: 'running_vina' });
                },
            }
        );

        onStageProgress?.({ progress: 96, stage: 'analyzing_interactions' });
        const outText = fs.readFileSync(outPdbqtPath, 'utf8');
        const contactRadius = Math.max(16.5, boxSize * 0.8);
        const pocketAtoms = allProteinAtoms.filter(
            (a) => Math.hypot(a.x - pocket.center.x, a.y - pocket.center.y, a.z - pocket.center.z) <= contactRadius
        );
        const pocketGrid = buildSpatialGrid(pocketAtoms.length ? pocketAtoms : allProteinAtoms, 4.0);
        const poses = parseVinaOutputPdbqt(outText, ligand, centerOffset, pocketGrid, pdbqtToOrig);
        return poses.length > 0 ? poses : null;
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

/**
 * Fast cache lookup for a single docking request (bypasses the 3-slot CPU queue on hit).
 */
export async function lookupCachedSingleDock({ smiles, ligandName = null, seqHash = null, gridBox = null }) {
    if (!smiles || !seqHash) return null;
    try {
        const parsed = parseSMILES(smiles);
        const pdbPath = path.join(PDB_CACHE_DIR, `${seqHash}.pdb`);
        const hasRealPdb = fs.existsSync(pdbPath);
        const tools = await checkDockingTools();
        const engineTag = tools.vinaReady && hasRealPdb ? 'vina' : 'prelim';
        const cacheKey = buildDockingCacheKey({ seqHash, ligandSmiles: parsed.smiles, engineTag, gridBox });
        const cached = await getDockingCache(cacheKey);
        if (!cached) return null;
        return {
            ...cached,
            ligandName: ligandName || cached.ligandName || smiles,
            cached: true,
        };
    } catch {
        return null;
    }
}

/**
 * Main Hybrid Docking entrypoint.
 */
export async function runMolecularDocking({
    smiles,
    ligandName = null,
    seqHash = null,
    centerOffset = { x: 0, y: 0, z: 0 },
    isAlphaFold = false,
    fallbackStructure = null,
    gridBox = null,
    forceRefresh = false,
    onProgress = null,
}) {
    const startedAt = Date.now();
    const ligand = prepareLigandForDocking(smiles);
    const customPocket = normalizeCustomGridBox(gridBox);

    if (ligand.heavyAtoms.length === 0) {
        throw new Error('Ligand must contain at least 1 heavy atom');
    }

    // 1. Load protein heavy atoms from cached PDB file (or database cache / schematic fallback)
    const pdbPath = seqHash ? path.join(PDB_CACHE_DIR, `${seqHash}.pdb`) : null;
    const hasRealPdb = Boolean(pdbPath && fs.existsSync(pdbPath));
    const tools = await checkDockingTools();
    const expectedEngineTag = tools.vinaReady && hasRealPdb ? 'vina' : 'prelim';
    const cacheKey = buildDockingCacheKey({
        seqHash,
        ligandSmiles: ligand.smiles,
        engineTag: expectedEngineTag,
        gridBox: customPocket,
    });

    if (!forceRefresh && cacheKey) {
        const cached = await getDockingCache(cacheKey).catch(() => null);
        if (cached && cached.poses?.length > 0) {
            onProgress?.({ progress: 100, stage: 'cached', engine: cached.engine });
            return {
                ...cached,
                ligandName: ligandName || cached.ligandName || smiles,
                elapsedMs: Date.now() - startedAt,
                cached: true,
            };
        }
    }

    let proteinData;
    if (hasRealPdb) {
        const pdbText = fs.readFileSync(pdbPath, 'utf8');
        proteinData = extractDockingAtomsFromPDB(pdbText, centerOffset, isAlphaFold);
    } else if (fallbackStructure?.chains?.length) {
        proteinData = extractDockingAtomsFromSchematic(fallbackStructure);
    } else if (seqHash) {
        const cachedProtein = await getProteinCache(seqHash).catch(() => null);
        if (cachedProtein?.structure?.chains?.length) {
            proteinData = extractDockingAtomsFromSchematic(cachedProtein.structure);
        }
    }

    if (!proteinData || !proteinData.atoms?.length) {
        throw new Error('Protein structure data not found for docking. Please import a FASTA sequence again.');
    }

    // 2. Detect binding pocket (or use user-specified custom Grid Box)
    const pocket = customPocket || detectBindingPocket(proteinData.atoms, proteinData.coLigandPocket, isAlphaFold);

    // 3. Try AutoDock Vina if installed and real PDB exists; otherwise use Built-in Heuristic Engine
    let poses = null;
    let engine = 'Heuristic Docking (Preliminary)';
    let isRealVina = false;

    if (tools.vinaReady && hasRealPdb) {
        onProgress?.({ progress: 5, stage: 'preparing_receptor', engine: 'AutoDock Vina' });
        try {
            poses = await runAutoDockVina(pdbPath, ligand, pocket, centerOffset, proteinData.atoms, {
                seqHash,
                onStageProgress: ({ progress, stage }) => {
                    onProgress?.({ progress, stage, engine: 'AutoDock Vina' });
                },
            });
            if (poses && poses.length > 0) {
                engine = 'AutoDock Vina';
                isRealVina = true;
            }
        } catch {
            // Fall back smoothly to Built-in Heuristic Engine
            poses = null;
        }
    }

    if (!poses) {
        onProgress?.({ progress: 35, stage: 'running_preliminary', engine: 'Heuristic Docking (Preliminary)' });
        poses = runHeuristicDocking(ligand, proteinData.atoms, pocket);
        onProgress?.({ progress: 95, stage: 'analyzing_interactions', engine: 'Heuristic Docking (Preliminary)' });
    }

    const resultPayload = {
        engine,
        isRealVina,
        vinaInstalled: tools.vinaReady,
        elapsedMs: Date.now() - startedAt,
        ligandName: ligandName || smiles,
        ligandSmiles: ligand.smiles,
        pocket,
        poses,
        cached: false,
        disclaimer: isRealVina
            ? 'Binding free energy ΔG computed via AutoDock Vina'
            : 'Preliminary heuristic estimate for educational visualization (install vina + obabel to enable AutoDock Vina)',
    };

    const actualEngineTag = isRealVina ? 'vina' : 'prelim';
    const saveKey = buildDockingCacheKey({
        seqHash,
        ligandSmiles: ligand.smiles,
        engineTag: actualEngineTag,
        gridBox: customPocket,
    });
    if (saveKey && poses.length > 0) {
        await saveDockingCache({
            cacheKey: saveKey,
            seqHash,
            ligandSmiles: ligand.smiles,
            ligandName: resultPayload.ligandName,
            engine,
            bestScore: poses[0]?.score ?? null,
            payload: resultPayload,
        }).catch(() => {});
    }

    return resultPayload;
}

/**
 * Batch Virtual Screening: loads protein heavy atoms and detects the binding pocket ONCE,
 * then docks all provided ligands into the exact same pocket (reusing DB cache per ligand!)
 * and returns them ranked by best score.
 */
export async function runBatchMolecularDocking({
    ligands = [], // [{ smiles, ligandName }]
    seqHash = null,
    centerOffset = { x: 0, y: 0, z: 0 },
    isAlphaFold = false,
    fallbackStructure = null,
    gridBox = null,
    forceRefresh = false,
    onProgress = null,
}) {
    const startedAt = Date.now();
    const customPocket = normalizeCustomGridBox(gridBox);
    if (!Array.isArray(ligands) || ligands.length === 0) {
        throw new Error('Please provide at least 1 ligand for Batch Virtual Screening');
    }

    // 1. Load protein heavy atoms ONCE
    const pdbPath = seqHash ? path.join(PDB_CACHE_DIR, `${seqHash}.pdb`) : null;
    const hasRealPdb = Boolean(pdbPath && fs.existsSync(pdbPath));

    let proteinData;
    if (hasRealPdb) {
        const pdbText = fs.readFileSync(pdbPath, 'utf8');
        proteinData = extractDockingAtomsFromPDB(pdbText, centerOffset, isAlphaFold);
    } else if (fallbackStructure?.chains?.length) {
        proteinData = extractDockingAtomsFromSchematic(fallbackStructure);
    } else if (seqHash) {
        const cachedProtein = await getProteinCache(seqHash).catch(() => null);
        if (cachedProtein?.structure?.chains?.length) {
            proteinData = extractDockingAtomsFromSchematic(cachedProtein.structure);
        }
    }

    if (!proteinData || !proteinData.atoms?.length) {
        throw new Error('Protein structure data not found for batch docking. Please import a FASTA/PDB structure first.');
    }

    // 2. Detect shared binding pocket ONCE for fair side-by-side comparison (or use custom Grid Box)
    const pocket = customPocket || detectBindingPocket(proteinData.atoms, proteinData.coLigandPocket, isAlphaFold);
    const tools = await checkDockingTools();

    const cfg = getDockingConfig();
    const batchList = ligands.slice(0, 20);
    const total = batchList.length;
    const results = [];
    const errors = [];

    for (let idx = 0; idx < total; idx++) {
        const entry = batchList[idx];
        const ligStart = Date.now();
        const ligLabel = entry.ligandName || entry.smiles;
        const basePct = Math.round((idx / total) * 100);
        const sliceSpan = 100 / total;

        onProgress?.({
            progress: Math.max(2, basePct),
            stage: tools.vinaReady && hasRealPdb ? 'running_vina' : 'running_preliminary',
            engine: tools.vinaReady && hasRealPdb ? 'AutoDock Vina' : 'Heuristic Docking (Preliminary)',
            currentIndex: idx + 1,
            totalCount: total,
            currentLigand: ligLabel,
        });

        try {
            const ligand = prepareLigandForDocking(entry.smiles);
            if (ligand.heavyAtoms.length === 0) {
                throw new Error('Ligand has no heavy atoms');
            }

            const expectedTag = tools.vinaReady && hasRealPdb ? 'vina' : 'prelim';
            const cacheKey = buildDockingCacheKey({
                seqHash,
                ligandSmiles: ligand.smiles,
                engineTag: expectedTag,
                gridBox: customPocket,
            });
            if (!forceRefresh && cacheKey) {
                const cachedHit = await getDockingCache(cacheKey).catch(() => null);
                if (cachedHit && cachedHit.poses?.length > 0) {
                    results.push({
                        ...cachedHit,
                        ligandName: entry.ligandName || cachedHit.ligandName || entry.smiles,
                        bestScore: cachedHit.poses[0]?.score ?? 0,
                        elapsedMs: Date.now() - ligStart,
                        cached: true,
                    });
                    onProgress?.({
                        progress: Math.min(99, Math.round(((idx + 1) / total) * 100)),
                        stage: 'cached',
                        engine: cachedHit.engine,
                        currentIndex: idx + 1,
                        totalCount: total,
                        currentLigand: ligLabel,
                    });
                    continue;
                }
            }

            let poses = null;
            let engine = 'Heuristic Docking (Preliminary)';
            let isRealVina = false;

            if (tools.vinaReady && hasRealPdb) {
                try {
                    poses = await runAutoDockVina(pdbPath, ligand, pocket, centerOffset, proteinData.atoms, {
                        seqHash,
                        exhaustiveness: cfg.batchExhaustiveness,
                        onStageProgress: ({ progress, stage }) => {
                            const overall = Math.min(99, Math.round(basePct + (progress / 100) * sliceSpan));
                            onProgress?.({
                                progress: overall,
                                stage,
                                engine: 'AutoDock Vina',
                                currentIndex: idx + 1,
                                totalCount: total,
                                currentLigand: ligLabel,
                            });
                        },
                    });
                    if (poses && poses.length > 0) {
                        engine = 'AutoDock Vina';
                        isRealVina = true;
                    }
                } catch {
                    poses = null;
                }
            }

            if (!poses) {
                poses = runHeuristicDocking(ligand, proteinData.atoms, pocket);
                onProgress?.({
                    progress: Math.min(99, Math.round(((idx + 1) / total) * 100)),
                    stage: 'running_preliminary',
                    engine: 'Heuristic Docking (Preliminary)',
                    currentIndex: idx + 1,
                    totalCount: total,
                    currentLigand: ligLabel,
                });
            }

            const itemPayload = {
                engine,
                isRealVina,
                vinaInstalled: tools.vinaReady,
                elapsedMs: Date.now() - ligStart,
                ligandName: entry.ligandName || entry.smiles,
                ligandSmiles: ligand.smiles,
                pocket,
                poses,
                bestScore: poses[0]?.score ?? 0,
                cached: false,
                disclaimer: isRealVina
                    ? 'Binding free energy ΔG computed via AutoDock Vina'
                    : 'Preliminary heuristic estimate for educational visualization (install vina + obabel to enable AutoDock Vina)',
            };

            const saveKey = buildDockingCacheKey({
                seqHash,
                ligandSmiles: ligand.smiles,
                engineTag: isRealVina ? 'vina' : 'prelim',
                gridBox: customPocket,
            });
            if (saveKey && poses.length > 0) {
                await saveDockingCache({
                    cacheKey: saveKey,
                    seqHash,
                    ligandSmiles: ligand.smiles,
                    ligandName: itemPayload.ligandName,
                    engine,
                    bestScore: itemPayload.bestScore,
                    payload: itemPayload,
                }).catch(() => {});
            }

            results.push(itemPayload);
        } catch (err) {
            errors.push({
                query: entry.ligandName || entry.smiles || 'Unknown',
                error: err?.message || 'Docking failed',
            });
        }
    }

    // Rank best (most negative score) first
    results.sort((a, b) => a.bestScore - b.bestScore);
    results.forEach((r, idx) => {
        r.screenRank = idx + 1;
    });

    return {
        pocket,
        elapsedMs: Date.now() - startedAt,
        totalRequested: ligands.length,
        succeeded: results.length,
        results,
        errors,
    };
}
