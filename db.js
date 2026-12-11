/**
 * db.js
 * MariaDB / MySQL persistence layer powered by mysql2/promise
 * with automatic schema tracking & migrations on startup (migrations.js).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { loadDotEnv } from './env.js';
import { runMigrations } from './migrations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Keep local data/ directory for cached .pdb structure files used by docking & export
export const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

let pool = null;
let initPromise = null;
let lastMigrationReport = null;
let activeDbConfig = null;

function readDbConfig() {
    loadDotEnv();
    const host = (process.env.DB_HOST || '127.0.0.1').trim();
    const parsedPort = Number.parseInt(process.env.DB_PORT || '3306', 10);
    const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3306;
    const user = (process.env.DB_USER || 'root').trim();
    const password = process.env.DB_PASSWORD ?? '';
    const database = (process.env.DB_NAME || 'pentamine').trim();
    const parsedLimit = Number.parseInt(process.env.DB_CONNECTION_LIMIT || '10', 10);
    const connectionLimit = Number.isInteger(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 50 ? parsedLimit : 10;

    return { host, port, user, password, database, connectionLimit };
}

function escapeIdentifier(name) {
    return `\`${String(name).replaceAll('`', '``')}\``;
}

function toIsoTimestamp(val) {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString();
    return String(val);
}

/**
 * Initializes the MariaDB/MySQL connection pool (auto-creating the database if permitted)
 * and runs all pending schema migrations automatically.
 */
export async function initDatabase({ customPool = null } = {}) {
    if (pool && lastMigrationReport) {
        return { pool, migrations: lastMigrationReport, config: activeDbConfig };
    }
    if (initPromise) {
        return initPromise;
    }

    initPromise = (async () => {
        if (customPool) {
            pool = customPool;
            activeDbConfig = { host: 'custom-pool', port: 0, database: 'custom' };
        } else {
            const cfg = readDbConfig();
            activeDbConfig = {
                host: cfg.host,
                port: cfg.port,
                user: cfg.user,
                database: cfg.database,
            };

            // Best-effort CREATE DATABASE IF NOT EXISTS (skips gracefully if user only has privileges on existing DB)
            try {
                const bootstrapConn = await mysql.createConnection({
                    host: cfg.host,
                    port: cfg.port,
                    user: cfg.user,
                    password: cfg.password,
                    connectTimeout: 10000,
                });
                try {
                    await bootstrapConn.query(
                        `CREATE DATABASE IF NOT EXISTS ${escapeIdentifier(cfg.database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
                    );
                } finally {
                    await bootstrapConn.end();
                }
            } catch (err) {
                // Only ignore privilege/database-creation errors; real connection errors will surface immediately below
                if (err?.code && !['ER_DBACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ER_ACCESS_DENIED_ERROR'].includes(err.code)) {
                    // Let pool connection report the exact error clearly
                }
            }

            pool = mysql.createPool({
                host: cfg.host,
                port: cfg.port,
                user: cfg.user,
                password: cfg.password,
                database: cfg.database,
                waitForConnections: true,
                connectionLimit: cfg.connectionLimit,
                queueLimit: 0,
                timezone: 'Z',
                charset: 'utf8mb4',
                connectTimeout: 10000,
            });
        }

        lastMigrationReport = await runMigrations(pool);
        return { pool, migrations: lastMigrationReport, config: activeDbConfig };
    })().catch((err) => {
        initPromise = null;
        if (pool && !customPool) {
            pool.end().catch(() => {});
            pool = null;
        }
        throw err;
    });

    return initPromise;
}

async function getPool() {
    if (!pool || !lastMigrationReport) {
        await initDatabase();
    }
    return pool;
}

export async function closeDatabase() {
    if (pool) {
        const current = pool;
        pool = null;
        initPromise = null;
        lastMigrationReport = null;
        await current.end();
    }
}

export function getDatabaseStatus() {
    return {
        engine: 'mysql2',
        connected: Boolean(pool && lastMigrationReport),
        host: activeDbConfig?.host || null,
        port: activeDbConfig?.port || null,
        database: activeDbConfig?.database || null,
        schemaVersion: lastMigrationReport?.latestVersion ?? 0,
        totalMigrations: lastMigrationReport?.totalApplied ?? 0,
        migrations: lastMigrationReport?.migrations ?? [],
    };
}

// --- Workspace / Passphrase Scoping ---

export const GUEST_WORKSPACE_KEY = 'guest';
const WORKSPACE_KEY_RE = /^[a-f0-9]{64}$/;

/**
 * Validates a workspace key token (cookie/header). Returns 'guest' for empty/invalid values.
 */
export function normalizeWorkspaceKey(raw) {
    const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (WORKSPACE_KEY_RE.test(val)) return val;
    return GUEST_WORKSPACE_KEY;
}

export function isGuestWorkspace(workspaceKey) {
    return normalizeWorkspaceKey(workspaceKey) === GUEST_WORKSPACE_KEY;
}

/**
 * Derives an irreversible full 64-hex SHA-256 workspace hash from a user passphrase.
 * Raw passphrases are NEVER stored in MariaDB.
 */
export function deriveWorkspaceKeyFromPassphrase(passphrase) {
    const clean = typeof passphrase === 'string' ? passphrase.trim() : '';
    if (!clean) return GUEST_WORKSPACE_KEY;
    loadDotEnv();
    const pepper = (process.env.WORKSPACE_PEPPER || '').trim();
    return crypto
        .createHash('sha256')
        .update(`${pepper}:pentamine:ws:v1:${clean}`)
        .digest('hex');
}

/**
 * Returns a short non-sensitive 4-char fingerprint tag for UI badges (e.g. "A3F9"), or null for Guest.
 */
export function getWorkspaceTag(workspaceKey) {
    const key = normalizeWorkspaceKey(workspaceKey);
    if (key === GUEST_WORKSPACE_KEY) return null;
    return key.slice(0, 4).toUpperCase();
}

// --- Search History (Molecules — Isolated Per Passphrase Workspace; Disabled in Guest Mode) ---

function formatHistoryRow(row) {
    if (!row) return null;
    return {
        id: Number(row.id),
        smiles: row.smiles,
        iupacName: row.iupac_name,
        name: row.name,
        formula: row.formula,
        molecularWeight: row.molecular_weight !== null && row.molecular_weight !== undefined
            ? Number(row.molecular_weight)
            : null,
        searchCount: Number(row.search_count || 1),
        createdAt: toIsoTimestamp(row.created_at),
        lastUsedAt: toIsoTimestamp(row.last_used_at),
    };
}

export async function listHistory(limit = 50, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return [];
    const db = await getPool();
    const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 50));
    const [rows] = await db.query(
        `SELECT id, smiles, iupac_name, name, formula, molecular_weight,
                search_count, created_at, last_used_at
         FROM search_history
         WHERE workspace_key = ?
         ORDER BY last_used_at DESC, id DESC
         LIMIT ?`,
        [wsKey, safeLimit]
    );
    return rows.map(formatHistoryRow);
}

export async function findHistoryByQuery(query, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return null;
    const q = (query || '').trim();
    if (!q) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT id, smiles, iupac_name, name, formula, molecular_weight,
                search_count, created_at, last_used_at
         FROM search_history
         WHERE workspace_key = ?
           AND (LOWER(iupac_name) = LOWER(?) OR LOWER(name) = LOWER(?))
         ORDER BY last_used_at DESC
         LIMIT 1`,
        [wsKey, q, q]
    );
    return formatHistoryRow(rows[0]);
}

export async function upsertHistory({
    smiles,
    iupacName = null,
    name = null,
    formula = null,
    molecularWeight = null,
    workspaceKey = GUEST_WORKSPACE_KEY,
}) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return null;
    const db = await getPool();
    await db.query(
        `INSERT INTO search_history (workspace_key, smiles, iupac_name, name, formula, molecular_weight)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
             iupac_name = COALESCE(VALUES(iupac_name), iupac_name),
             name = COALESCE(VALUES(name), name),
             formula = COALESCE(VALUES(formula), formula),
             molecular_weight = COALESCE(VALUES(molecular_weight), molecular_weight),
             search_count = search_count + 1,
             last_used_at = CURRENT_TIMESTAMP(3)`,
        [wsKey, smiles, iupacName, name, formula, molecularWeight]
    );
    const [rows] = await db.query(
        `SELECT id, smiles, iupac_name, name, formula, molecular_weight,
                search_count, created_at, last_used_at
         FROM search_history
         WHERE workspace_key = ? AND smiles = ?
         LIMIT 1`,
        [wsKey, smiles]
    );
    return formatHistoryRow(rows[0]);
}

export async function deleteHistoryItem(id, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return false;
    const db = await getPool();
    const [result] = await db.query(
        'DELETE FROM search_history WHERE id = ? AND workspace_key = ?',
        [id, wsKey]
    );
    return Number(result.affectedRows || 0) > 0;
}

export async function clearAllHistory(workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return 0;
    const db = await getPool();
    const [result] = await db.query(
        'DELETE FROM search_history WHERE workspace_key = ?',
        [wsKey]
    );
    return Number(result.affectedRows || 0);
}

// --- Receptor Affinity Cache ---

export async function getReceptorCache(smiles) {
    if (!smiles) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT smiles, inchikey, chembl_id, pubchem_cid, payload_json, updated_at
         FROM receptor_cache
         WHERE smiles = ?
         LIMIT 1`,
        [smiles]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        return {
            ...JSON.parse(row.payload_json),
            cached: true,
            cachedAt: toIsoTimestamp(row.updated_at),
        };
    } catch {
        return null;
    }
}

export async function saveReceptorCache({
    smiles,
    inchikey = null,
    chemblId = null,
    pubchemCid = null,
    payload,
}) {
    if (!smiles || !payload) return;
    const db = await getPool();
    await db.query(
        `INSERT INTO receptor_cache (smiles, inchikey, chembl_id, pubchem_cid, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE
             inchikey = VALUES(inchikey),
             chembl_id = VALUES(chembl_id),
             pubchem_cid = VALUES(pubchem_cid),
             payload_json = VALUES(payload_json),
             updated_at = CURRENT_TIMESTAMP(3)`,
        [smiles, inchikey, chemblId, pubchemCid, JSON.stringify(payload)]
    );
}

export async function clearReceptorCache() {
    const db = await getPool();
    const [result] = await db.query('DELETE FROM receptor_cache');
    return Number(result.affectedRows || 0);
}

// --- Protein 3D Structure Cache ---

export async function getProteinCache(seqHash) {
    if (!seqHash) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT seq_hash, uniprot_id, pdb_id, source, payload_json, updated_at
         FROM protein_cache
         WHERE seq_hash = ?
         LIMIT 1`,
        [seqHash]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        return {
            ...JSON.parse(row.payload_json),
            cached: true,
            cachedAt: toIsoTimestamp(row.updated_at),
        };
    } catch {
        return null;
    }
}

export async function saveProteinCache({
    seqHash,
    uniprotId = null,
    pdbId = null,
    source = null,
    payload,
}) {
    if (!seqHash || !payload) return;
    const db = await getPool();
    await db.query(
        `INSERT INTO protein_cache (seq_hash, uniprot_id, pdb_id, source, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE
             uniprot_id = VALUES(uniprot_id),
             pdb_id = VALUES(pdb_id),
             source = VALUES(source),
             payload_json = VALUES(payload_json),
             updated_at = CURRENT_TIMESTAMP(3)`,
        [seqHash, uniprotId, pdbId, source, JSON.stringify(payload)]
    );
}

export async function clearProteinCache() {
    const db = await getPool();
    const [result] = await db.query('DELETE FROM protein_cache');
    return Number(result.affectedRows || 0);
}

// --- Protein Library ---

function formatProteinLibraryMeta(row) {
    if (!row) return null;
    return {
        id: Number(row.id),
        seqHash: row.seq_hash,
        name: row.name,
        uniprotId: row.uniprot_id,
        pdbId: row.pdb_id,
        source: row.source,
        length: row.length !== null && row.length !== undefined ? Number(row.length) : null,
        molecularWeightKDa: row.molecular_weight_kda !== null && row.molecular_weight_kda !== undefined
            ? Number(row.molecular_weight_kda)
            : null,
        hasDockedLigand: Boolean(row.has_docked_ligand),
        importCount: Number(row.import_count || 1),
        createdAt: toIsoTimestamp(row.created_at),
        lastUsedAt: toIsoTimestamp(row.last_used_at),
    };
}

export async function listProteinLibrary(limit = 100) {
    const db = await getPool();
    const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 100));
    const [rows] = await db.query(
        `SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
                molecular_weight_kda, has_docked_ligand, import_count, created_at, last_used_at
         FROM protein_library
         ORDER BY last_used_at DESC, id DESC
         LIMIT ?`,
        [safeLimit]
    );
    return rows.map(formatProteinLibraryMeta);
}

export async function upsertProteinLibrary(proteinPayload) {
    if (!proteinPayload?.seqHash) return null;
    const db = await getPool();
    await db.query(
        `INSERT INTO protein_library (
            seq_hash, name, uniprot_id, pdb_id, source, length,
            molecular_weight_kda, has_docked_ligand, payload_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            uniprot_id = COALESCE(VALUES(uniprot_id), uniprot_id),
            pdb_id = COALESCE(VALUES(pdb_id), pdb_id),
            source = COALESCE(VALUES(source), source),
            length = COALESCE(VALUES(length), length),
            molecular_weight_kda = COALESCE(VALUES(molecular_weight_kda), molecular_weight_kda),
            has_docked_ligand = VALUES(has_docked_ligand),
            payload_json = VALUES(payload_json),
            import_count = import_count + 1,
            last_used_at = CURRENT_TIMESTAMP(3)`,
        [
            proteinPayload.seqHash,
            String(proteinPayload.name || 'Imported Protein').slice(0, 250),
            proteinPayload.uniprotId || null,
            proteinPayload.pdbId || null,
            proteinPayload.source || null,
            proteinPayload.stats?.length || null,
            proteinPayload.stats?.molecularWeightKDa || null,
            proteinPayload.restoredDocking ? 1 : 0,
            JSON.stringify(proteinPayload),
        ]
    );
    const [rows] = await db.query(
        `SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
                molecular_weight_kda, has_docked_ligand, import_count, created_at, last_used_at
         FROM protein_library
         WHERE seq_hash = ?
         LIMIT 1`,
        [proteinPayload.seqHash]
    );
    return formatProteinLibraryMeta(rows[0]);
}

export async function getProteinLibraryItem(id) {
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
                molecular_weight_kda, has_docked_ligand, payload_json, import_count, created_at, last_used_at
         FROM protein_library
         WHERE id = ?
         LIMIT 1`,
        [id]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        await db.query(
            'UPDATE protein_library SET last_used_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
            [id]
        );
        const payload = JSON.parse(row.payload_json);
        return {
            ...payload,
            libraryId: Number(row.id),
        };
    } catch {
        return null;
    }
}

export async function getProteinLibraryItemBySeqHash(seqHash) {
    const clean = String(seqHash || '').trim();
    if (!clean) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT id, seq_hash, payload_json
         FROM protein_library
         WHERE seq_hash = ?
         LIMIT 1`,
        [clean]
    );
    const row = rows[0];
    if (row) {
        try {
            const payload = JSON.parse(row.payload_json);
            return {
                ...payload,
                libraryId: Number(row.id),
            };
        } catch {
            // Fall through to protein_cache
        }
    }
    return getProteinCache(clean);
}

export async function deleteProteinLibraryItem(id) {
    const db = await getPool();
    const [result] = await db.query('DELETE FROM protein_library WHERE id = ?', [id]);
    return Number(result.affectedRows || 0) > 0;
}

// --- Molecular Docking Results Cache ---

export async function getDockingCache(cacheKey) {
    if (!cacheKey) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT cache_key, engine, best_score, payload_json, hit_count, created_at, updated_at
         FROM docking_cache
         WHERE cache_key = ?
         LIMIT 1`,
        [cacheKey]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        await db.query(
            'UPDATE docking_cache SET hit_count = hit_count + 1, updated_at = CURRENT_TIMESTAMP(3) WHERE cache_key = ?',
            [cacheKey]
        );
        return {
            ...JSON.parse(row.payload_json),
            cached: true,
            hitCount: Number(row.hit_count || 1) + 1,
            cachedAt: toIsoTimestamp(row.created_at),
        };
    } catch {
        return null;
    }
}

export async function saveDockingCache({
    cacheKey,
    seqHash,
    ligandSmiles,
    ligandName = null,
    engine,
    bestScore = null,
    payload,
}) {
    if (!cacheKey || !seqHash || !ligandSmiles || !payload) return;
    const db = await getPool();
    await db.query(
        `INSERT INTO docking_cache (
            cache_key, seq_hash, ligand_smiles, ligand_name, engine, best_score, payload_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            ligand_name = COALESCE(VALUES(ligand_name), ligand_name),
            engine = VALUES(engine),
            best_score = VALUES(best_score),
            payload_json = VALUES(payload_json),
            hit_count = hit_count + 1,
            updated_at = CURRENT_TIMESTAMP(3)`,
        [
            cacheKey,
            seqHash,
            ligandSmiles,
            ligandName ? String(ligandName).slice(0, 250) : null,
            String(engine || 'Unknown').slice(0, 80),
            Number.isFinite(bestScore) ? bestScore : null,
            JSON.stringify(payload),
        ]
    );
}

export async function clearDockingCache() {
    const db = await getPool();
    const [result] = await db.query('DELETE FROM docking_cache');
    return Number(result.affectedRows || 0);
}

// --- Shared Short-Link States (Content-Hash Deduplicated + 90-day LRU TTL) ---

const BASE62_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function hashToBase62ShortId(payloadStr, length = 8) {
    const buf = crypto.createHash('sha256').update(payloadStr).digest();
    let num = buf.readBigUInt64BE(0);
    let out = '';
    const base = BigInt(BASE62_ALPHABET.length);
    for (let i = 0; i < length; i++) {
        out = BASE62_ALPHABET[Number(num % base)] + out;
        num /= base;
    }
    return out;
}

export async function createOrGetSharedState(stateObj) {
    if (!stateObj || typeof stateObj !== 'object') {
        throw new Error('State payload is required');
    }
    const serialized = JSON.stringify(stateObj);
    if (serialized.length > 32768) {
        throw new Error('State payload exceeds 32 KB limit');
    }
    const shortId = hashToBase62ShortId(serialized, 8);
    const db = await getPool();
    await db.query(
        `INSERT INTO shared_states (short_id, state_json, hit_count, created_at, last_accessed_at)
         VALUES (?, ?, 1, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE
             hit_count = hit_count + 1,
             last_accessed_at = CURRENT_TIMESTAMP(3)`,
        [shortId, serialized]
    );
    return { shortId };
}

export async function getSharedState(shortId) {
    const cleanId = String(shortId || '').trim();
    if (!/^[a-zA-Z0-9_-]{6,16}$/.test(cleanId)) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT short_id, state_json, hit_count, created_at, last_accessed_at
         FROM shared_states
         WHERE short_id = ?
         LIMIT 1`,
        [cleanId]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        const state = JSON.parse(row.state_json);
        await db.query(
            `UPDATE shared_states
             SET hit_count = hit_count + 1, last_accessed_at = CURRENT_TIMESTAMP(3)
             WHERE short_id = ?`,
            [cleanId]
        );
        return {
            shortId: row.short_id,
            state,
            hitCount: Number(row.hit_count || 1) + 1,
            createdAt: toIsoTimestamp(row.created_at),
            lastAccessedAt: toIsoTimestamp(row.last_accessed_at),
        };
    } catch {
        return null;
    }
}

export async function pruneStaleSharedStates(maxAgeDays = 90) {
    const safeDays = Math.max(1, Math.min(3650, Number.parseInt(maxAgeDays, 10) || 90));
    const db = await getPool();
    const [result] = await db.query(
        `DELETE FROM shared_states
         WHERE last_accessed_at < DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? DAY)`,
        [safeDays]
    );
    return Number(result.affectedRows || 0);
}

// --- Saved Docking & Screening Profiles (Isolated Per Passphrase Workspace; Disabled in Guest Mode) ---

function formatDockingProfileMeta(row) {
    if (!row) return null;
    let summary = [];
    if (row.summary_json) {
        try {
            const parsed = JSON.parse(row.summary_json);
            if (Array.isArray(parsed)) summary = parsed;
        } catch {
            summary = [];
        }
    }
    return {
        id: Number(row.id),
        name: row.name,
        proteinSeqHash: row.protein_seq_hash,
        proteinName: row.protein_name,
        proteinPdbId: row.protein_pdb_id || null,
        proteinUniprotId: row.protein_uniprot_id || null,
        ligandCount: Number(row.ligand_count || 0),
        bestScore: row.best_score !== null && row.best_score !== undefined ? Number(row.best_score) : null,
        scoreUnit: row.score_unit || null,
        topLigandName: row.top_ligand_name || null,
        engine: row.engine || null,
        summary,
        createdAt: toIsoTimestamp(row.created_at),
        updatedAt: toIsoTimestamp(row.updated_at),
    };
}

export async function listDockingProfiles(limit = 100, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return [];
    const db = await getPool();
    const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 100));
    const [rows] = await db.query(
        `SELECT id, name, protein_seq_hash, protein_name, protein_pdb_id, protein_uniprot_id,
                ligand_count, best_score, score_unit, top_ligand_name, engine, summary_json,
                created_at, updated_at
         FROM docking_profiles
         WHERE workspace_key = ?
         ORDER BY updated_at DESC, id DESC
         LIMIT ?`,
        [wsKey, safeLimit]
    );
    return rows.map(formatDockingProfileMeta);
}

export async function createDockingProfile({
    workspaceKey = GUEST_WORKSPACE_KEY,
    name,
    proteinSeqHash,
    proteinName,
    proteinPdbId = null,
    proteinUniprotId = null,
    ligandCount = 1,
    bestScore = null,
    scoreUnit = null,
    topLigandName = null,
    engine = null,
    summary = [],
    payload,
}) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return null;
    if (!name || !proteinSeqHash || !payload) {
        throw new Error('Profile name, protein, and docking payload are required');
    }

    const serializedPayload = JSON.stringify(payload);
    if (serializedPayload.length > 8 * 1024 * 1024) {
        throw new Error('Docking profile payload exceeds 8 MB limit');
    }
    const serializedSummary = JSON.stringify(Array.isArray(summary) ? summary.slice(0, 20) : []);

    const db = await getPool();
    const [res] = await db.query(
        `INSERT INTO docking_profiles (
            workspace_key, name, protein_seq_hash, protein_name, protein_pdb_id, protein_uniprot_id,
            ligand_count, best_score, score_unit, top_ligand_name, engine, summary_json, payload_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            wsKey,
            String(name).trim().slice(0, 180),
            String(proteinSeqHash).trim().slice(0, 64),
            String(proteinName || 'Protein').trim().slice(0, 255),
            proteinPdbId ? String(proteinPdbId).trim().slice(0, 32) : null,
            proteinUniprotId ? String(proteinUniprotId).trim().slice(0, 32) : null,
            Math.max(0, Number.parseInt(ligandCount, 10) || 0),
            bestScore !== null && bestScore !== undefined && Number.isFinite(Number(bestScore)) ? Number(bestScore) : null,
            scoreUnit ? String(scoreUnit).trim().slice(0, 64) : null,
            topLigandName ? String(topLigandName).trim().slice(0, 255) : null,
            engine ? String(engine).trim().slice(0, 80) : null,
            serializedSummary,
            serializedPayload,
        ]
    );
    const insertId = Number(res.insertId);
    const [rows] = await db.query(
        `SELECT id, name, protein_seq_hash, protein_name, protein_pdb_id, protein_uniprot_id,
                ligand_count, best_score, score_unit, top_ligand_name, engine, summary_json,
                created_at, updated_at
         FROM docking_profiles
         WHERE id = ? AND workspace_key = ?
         LIMIT 1`,
        [insertId, wsKey]
    );
    return formatDockingProfileMeta(rows[0]);
}

export async function getDockingProfile(id, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return null;
    const db = await getPool();
    const [rows] = await db.query(
        `SELECT id, name, protein_seq_hash, protein_name, protein_pdb_id, protein_uniprot_id,
                ligand_count, best_score, score_unit, top_ligand_name, engine, summary_json,
                payload_json, created_at, updated_at
         FROM docking_profiles
         WHERE id = ? AND workspace_key = ?
         LIMIT 1`,
        [id, wsKey]
    );
    const row = rows[0];
    if (!row) return null;
    try {
        const meta = formatDockingProfileMeta(row);
        return {
            ...meta,
            payload: JSON.parse(row.payload_json),
        };
    } catch {
        return null;
    }
}

export async function renameDockingProfile(id, name, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return null;
    const cleanName = String(name || '').trim().slice(0, 180);
    if (!cleanName) return null;
    const db = await getPool();
    const [res] = await db.query(
        `UPDATE docking_profiles
         SET name = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ? AND workspace_key = ?`,
        [cleanName, id, wsKey]
    );
    if (Number(res.affectedRows || 0) === 0) return null;
    const [rows] = await db.query(
        `SELECT id, name, protein_seq_hash, protein_name, protein_pdb_id, protein_uniprot_id,
                ligand_count, best_score, score_unit, top_ligand_name, engine, summary_json,
                created_at, updated_at
         FROM docking_profiles
         WHERE id = ? AND workspace_key = ?
         LIMIT 1`,
        [id, wsKey]
    );
    return formatDockingProfileMeta(rows[0]);
}

export async function deleteDockingProfile(id, workspaceKey = GUEST_WORKSPACE_KEY) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return false;
    const db = await getPool();
    const [result] = await db.query(
        'DELETE FROM docking_profiles WHERE id = ? AND workspace_key = ?',
        [id, wsKey]
    );
    return Number(result.affectedRows || 0) > 0;
}

// --- Gemini .env API Key Whitelist (Checked per Passphrase Workspace) ---

/**
 * Checks whether a workspaceKey (64-hex SHA-256 hash) matches any entry in the `whitelist` table.
 * Supports BOTH plain passphrases inserted directly via SQL client AND pre-hashed 64-hex SHA-256 strings.
 */
export async function isWorkspaceWhitelisted(workspaceKey) {
    const wsKey = normalizeWorkspaceKey(workspaceKey);
    if (wsKey === GUEST_WORKSPACE_KEY) return false;
    const db = await getPool();
    const [rows] = await db.query('SELECT passphrase FROM whitelist');
    for (const row of rows) {
        const raw = typeof row?.passphrase === 'string' ? row.passphrase.trim() : '';
        if (!raw) continue;
        if (raw.toLowerCase() === wsKey) return true;
        if (deriveWorkspaceKeyFromPassphrase(raw) === wsKey) return true;
    }
    return false;
}
