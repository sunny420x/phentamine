/**
 * db.js
 * SQLite persistence layer for search history and receptor affinity cache
 * using Node.js built-in node:sqlite.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.join(__dirname, 'data');
export const DB_PATH = path.join(DATA_DIR, 'history.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
    CREATE TABLE IF NOT EXISTS search_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        smiles TEXT NOT NULL UNIQUE,
        iupac_name TEXT,
        name TEXT,
        formula TEXT,
        molecular_weight REAL,
        search_count INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        last_used_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_history_last_used
    ON search_history(last_used_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS receptor_cache (
        smiles TEXT PRIMARY KEY,
        inchikey TEXT,
        chembl_id TEXT,
        pubchem_cid INTEGER,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS protein_cache (
        seq_hash TEXT PRIMARY KEY,
        uniprot_id TEXT,
        pdb_id TEXT,
        source TEXT,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS protein_library (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        seq_hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        uniprot_id TEXT,
        pdb_id TEXT,
        source TEXT,
        length INTEGER,
        molecular_weight_kda REAL,
        has_docked_ligand INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        import_count INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        last_used_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS idx_protein_library_last_used
    ON protein_library(last_used_at DESC, id DESC);
`);

// Safe migration if database was created before iupac_name existed
const columns = db.prepare('PRAGMA table_info(search_history)').all();
if (!columns.some((col) => col.name === 'iupac_name')) {
    db.exec('ALTER TABLE search_history ADD COLUMN iupac_name TEXT;');
}

const stmtList = db.prepare(`
    SELECT id, smiles, iupac_name, name, formula, molecular_weight,
           search_count, created_at, last_used_at
    FROM search_history
    ORDER BY last_used_at DESC, id DESC
    LIMIT ?
`);

const stmtUpsert = db.prepare(`
    INSERT INTO search_history (smiles, iupac_name, name, formula, molecular_weight)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(smiles) DO UPDATE SET
        iupac_name = COALESCE(excluded.iupac_name, search_history.iupac_name),
        name = COALESCE(excluded.name, search_history.name),
        formula = COALESCE(excluded.formula, search_history.formula),
        molecular_weight = COALESCE(excluded.molecular_weight, search_history.molecular_weight),
        search_count = search_history.search_count + 1,
        last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
`);

const stmtGetBySmiles = db.prepare(`
    SELECT id, smiles, iupac_name, name, formula, molecular_weight,
           search_count, created_at, last_used_at
    FROM search_history
    WHERE smiles = ?
`);

const stmtFindByQuery = db.prepare(`
    SELECT id, smiles, iupac_name, name, formula, molecular_weight,
           search_count, created_at, last_used_at
    FROM search_history
    WHERE lower(iupac_name) = lower(?) OR lower(name) = lower(?)
    ORDER BY last_used_at DESC
    LIMIT 1
`);

const stmtDeleteById = db.prepare('DELETE FROM search_history WHERE id = ?');
const stmtClearAll = db.prepare('DELETE FROM search_history');

// Receptor cache statements
const stmtGetReceptorCache = db.prepare(`
    SELECT smiles, inchikey, chembl_id, pubchem_cid, payload_json, updated_at
    FROM receptor_cache
    WHERE smiles = ?
`);

const stmtUpsertReceptorCache = db.prepare(`
    INSERT INTO receptor_cache (smiles, inchikey, chembl_id, pubchem_cid, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(smiles) DO UPDATE SET
        inchikey = excluded.inchikey,
        chembl_id = excluded.chembl_id,
        pubchem_cid = excluded.pubchem_cid,
        payload_json = excluded.payload_json,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
`);

const stmtClearReceptorCache = db.prepare('DELETE FROM receptor_cache');

// Protein 3D structure cache statements
const stmtGetProteinCache = db.prepare(`
    SELECT seq_hash, uniprot_id, pdb_id, source, payload_json, updated_at
    FROM protein_cache
    WHERE seq_hash = ?
`);

const stmtUpsertProteinCache = db.prepare(`
    INSERT INTO protein_cache (seq_hash, uniprot_id, pdb_id, source, payload_json, updated_at)
    VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(seq_hash) DO UPDATE SET
        uniprot_id = excluded.uniprot_id,
        pdb_id = excluded.pdb_id,
        source = excluded.source,
        payload_json = excluded.payload_json,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
`);

const stmtClearProteinCache = db.prepare('DELETE FROM protein_cache');

// Protein library statements
const stmtListProteinLibrary = db.prepare(`
    SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
           molecular_weight_kda, has_docked_ligand, import_count, created_at, last_used_at
    FROM protein_library
    ORDER BY last_used_at DESC, id DESC
    LIMIT ?
`);

const stmtGetProteinLibraryById = db.prepare(`
    SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
           molecular_weight_kda, has_docked_ligand, payload_json, import_count, created_at, last_used_at
    FROM protein_library
    WHERE id = ?
`);

const stmtUpsertProteinLibrary = db.prepare(`
    INSERT INTO protein_library (
        seq_hash, name, uniprot_id, pdb_id, source, length,
        molecular_weight_kda, has_docked_ligand, payload_json
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(seq_hash) DO UPDATE SET
        name = excluded.name,
        uniprot_id = COALESCE(excluded.uniprot_id, protein_library.uniprot_id),
        pdb_id = COALESCE(excluded.pdb_id, protein_library.pdb_id),
        source = COALESCE(excluded.source, protein_library.source),
        length = COALESCE(excluded.length, protein_library.length),
        molecular_weight_kda = COALESCE(excluded.molecular_weight_kda, protein_library.molecular_weight_kda),
        has_docked_ligand = excluded.has_docked_ligand,
        payload_json = excluded.payload_json,
        import_count = protein_library.import_count + 1,
        last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
`);

const stmtTouchProteinLibrary = db.prepare(`
    UPDATE protein_library
    SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ?
`);

const stmtDeleteProteinLibraryById = db.prepare('DELETE FROM protein_library WHERE id = ?');

// One-time backfill from existing protein_cache rows so previously imported proteins appear immediately
const existingCachedProteins = db.prepare('SELECT seq_hash, uniprot_id, pdb_id, source, payload_json, updated_at FROM protein_cache').all();
for (const row of existingCachedProteins) {
    try {
        const p = JSON.parse(row.payload_json);
        const already = db.prepare('SELECT 1 FROM protein_library WHERE seq_hash = ?').get(row.seq_hash);
        if (!already && p && p.structure) {
            db.prepare(`
                INSERT OR IGNORE INTO protein_library (
                    seq_hash, name, uniprot_id, pdb_id, source, length,
                    molecular_weight_kda, has_docked_ligand, payload_json, created_at, last_used_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                row.seq_hash,
                p.name || 'Imported Protein',
                row.uniprot_id || p.uniprotId || null,
                row.pdb_id || p.pdbId || null,
                row.source || p.source || null,
                p.stats?.length || null,
                p.stats?.molecularWeightKDa || null,
                p.restoredDocking ? 1 : 0,
                row.payload_json,
                row.updated_at,
                row.updated_at
            );
        }
    } catch {
        // Ignore malformed legacy cache row
    }
}

function formatRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        smiles: row.smiles,
        iupacName: row.iupac_name,
        name: row.name,
        formula: row.formula,
        molecularWeight: row.molecular_weight,
        searchCount: row.search_count,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
    };
}

export function listHistory(limit = 50) {
    const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 50));
    return stmtList.all(safeLimit).map(formatRow);
}

export function findHistoryByQuery(query) {
    const q = (query || '').trim();
    if (!q) return null;
    return formatRow(stmtFindByQuery.get(q, q));
}

export function upsertHistory({
    smiles,
    iupacName = null,
    name = null,
    formula = null,
    molecularWeight = null,
}) {
    stmtUpsert.run(smiles, iupacName, name, formula, molecularWeight);
    return formatRow(stmtGetBySmiles.get(smiles));
}

export function deleteHistoryItem(id) {
    const result = stmtDeleteById.run(id);
    return result.changes > 0;
}

export function clearAllHistory() {
    const result = stmtClearAll.run();
    return Number(result.changes || 0);
}

export function getReceptorCache(smiles, maxAgeDays = 30) {
    const key = (smiles || '').trim();
    if (!key) return null;
    const row = stmtGetReceptorCache.get(key);
    if (!row) return null;

    const updatedMs = Date.parse(row.updated_at);
    if (Number.isFinite(updatedMs)) {
        const ageDays = (Date.now() - updatedMs) / (1000 * 60 * 60 * 24);
        if (ageDays > maxAgeDays) return null;
    }

    try {
        const payload = JSON.parse(row.payload_json);
        return {
            ...payload,
            cached: true,
            cachedAt: row.updated_at,
        };
    } catch {
        return null;
    }
}

export function saveReceptorCache({ smiles, inchikey = null, chemblId = null, pubchemCid = null, payload }) {
    const key = (smiles || '').trim();
    if (!key) return;
    stmtUpsertReceptorCache.run(
        key,
        inchikey,
        chemblId,
        pubchemCid,
        JSON.stringify(payload)
    );
}

export function clearReceptorCache() {
    const result = stmtClearReceptorCache.run();
    return Number(result.changes || 0);
}

export function getProteinCache(seqHash, maxAgeDays = 30) {
    if (!seqHash) return null;
    const row = stmtGetProteinCache.get(seqHash);
    if (!row) return null;

    const updatedMs = Date.parse(row.updated_at);
    if (Number.isFinite(updatedMs)) {
        const ageDays = (Date.now() - updatedMs) / (1000 * 60 * 60 * 24);
        if (ageDays > maxAgeDays) return null;
    }

    try {
        const payload = JSON.parse(row.payload_json);
        return {
            ...payload,
            cached: true,
            cachedAt: row.updated_at,
        };
    } catch {
        return null;
    }
}

export function saveProteinCache({ seqHash, uniprotId = null, pdbId = null, source = null, payload }) {
    if (!seqHash) return;
    stmtUpsertProteinCache.run(
        seqHash,
        uniprotId,
        pdbId,
        source,
        JSON.stringify(payload)
    );
}

export function clearProteinCache() {
    const result = stmtClearProteinCache.run();
    return Number(result.changes || 0);
}

function formatProteinLibraryMeta(row) {
    if (!row) return null;
    return {
        id: row.id,
        seqHash: row.seq_hash,
        name: row.name,
        uniprotId: row.uniprot_id,
        pdbId: row.pdb_id,
        source: row.source,
        length: row.length,
        molecularWeightKDa: row.molecular_weight_kda,
        hasDockedLigand: Boolean(row.has_docked_ligand),
        importCount: row.import_count,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
    };
}

export function listProteinLibrary(limit = 100) {
    const safeLimit = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 100));
    return stmtListProteinLibrary.all(safeLimit).map(formatProteinLibraryMeta);
}

export function upsertProteinLibrary(proteinPayload) {
    if (!proteinPayload?.seqHash) return null;
    stmtUpsertProteinLibrary.run(
        proteinPayload.seqHash,
        String(proteinPayload.name || 'Imported Protein').slice(0, 180),
        proteinPayload.uniprotId || null,
        proteinPayload.pdbId || null,
        proteinPayload.source || null,
        proteinPayload.stats?.length || null,
        proteinPayload.stats?.molecularWeightKDa || null,
        proteinPayload.restoredDocking ? 1 : 0,
        JSON.stringify(proteinPayload)
    );
    const row = db.prepare(`
        SELECT id, seq_hash, name, uniprot_id, pdb_id, source, length,
               molecular_weight_kda, has_docked_ligand, import_count, created_at, last_used_at
        FROM protein_library WHERE seq_hash = ?
    `).get(proteinPayload.seqHash);
    return formatProteinLibraryMeta(row);
}

export function getProteinLibraryItem(id) {
    const row = stmtGetProteinLibraryById.get(id);
    if (!row) return null;
    try {
        stmtTouchProteinLibrary.run(id);
        const payload = JSON.parse(row.payload_json);
        return {
            ...payload,
            libraryId: row.id,
        };
    } catch {
        return null;
    }
}

export function deleteProteinLibraryItem(id) {
    const result = stmtDeleteProteinLibraryById.run(id);
    return result.changes > 0;
}
