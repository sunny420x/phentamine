/**
 * migrations.js
 * Versioned schema tracking & automatic migration runner for MariaDB / MySQL (mysql2).
 *
 * To add a schema change for a future feature:
 * 1. Append a new entry to MIGRATIONS with the next sequential integer `version` and unique `name`.
 * 2. Provide either `statements: ['SQL...']` or `async up(conn) { ... }`.
 * 3. Restart the app — pending migrations run automatically in order and are recorded in `schema_migrations`.
 */

import crypto from 'node:crypto';

/**
 * Helper for safe conditional migrations (works on all MariaDB & MySQL versions).
 */
export async function columnExists(conn, tableName, columnName) {
    const [rows] = await conn.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?
         LIMIT 1`,
        [tableName, columnName]
    );
    return rows.length > 0;
}

export async function indexExists(conn, tableName, indexName) {
    const [rows] = await conn.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?
         LIMIT 1`,
        [tableName, indexName]
    );
    return rows.length > 0;
}

export const MIGRATIONS = [
    {
        version: 1,
        name: '001_create_search_history',
        statements: [
            `CREATE TABLE IF NOT EXISTS search_history (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                smiles VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                iupac_name VARCHAR(300) NULL,
                name VARCHAR(180) NULL,
                formula VARCHAR(80) NULL,
                molecular_weight DOUBLE NULL,
                search_count INT UNSIGNED NOT NULL DEFAULT 1,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                last_used_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                UNIQUE KEY uq_search_history_smiles (smiles),
                KEY idx_search_history_last_used (last_used_at, id),
                KEY idx_search_history_iupac (iupac_name(191)),
                KEY idx_search_history_name (name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 2,
        name: '002_create_receptor_cache',
        statements: [
            `CREATE TABLE IF NOT EXISTS receptor_cache (
                smiles VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                inchikey VARCHAR(64) NULL,
                chembl_id VARCHAR(64) NULL,
                pubchem_cid BIGINT NULL,
                payload_json LONGTEXT NOT NULL,
                updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (smiles)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 3,
        name: '003_create_protein_cache',
        statements: [
            `CREATE TABLE IF NOT EXISTS protein_cache (
                seq_hash VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                uniprot_id VARCHAR(32) NULL,
                pdb_id VARCHAR(32) NULL,
                source VARCHAR(120) NULL,
                payload_json LONGTEXT NOT NULL,
                updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (seq_hash)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 4,
        name: '004_create_protein_library',
        statements: [
            `CREATE TABLE IF NOT EXISTS protein_library (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                seq_hash VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                name VARCHAR(255) NOT NULL,
                uniprot_id VARCHAR(32) NULL,
                pdb_id VARCHAR(32) NULL,
                source VARCHAR(120) NULL,
                length INT UNSIGNED NULL,
                molecular_weight_kda DOUBLE NULL,
                has_docked_ligand TINYINT(1) NOT NULL DEFAULT 0,
                payload_json LONGTEXT NOT NULL,
                import_count INT UNSIGNED NOT NULL DEFAULT 1,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                last_used_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                UNIQUE KEY uq_protein_library_seq_hash (seq_hash),
                KEY idx_protein_library_last_used (last_used_at, id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 5,
        name: '005_create_docking_cache',
        statements: [
            `CREATE TABLE IF NOT EXISTS docking_cache (
                cache_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                seq_hash VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                ligand_smiles VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                ligand_name VARCHAR(255) NULL,
                engine VARCHAR(80) NOT NULL,
                best_score DOUBLE NULL,
                payload_json LONGTEXT NOT NULL,
                hit_count INT UNSIGNED NOT NULL DEFAULT 1,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (cache_key),
                KEY idx_docking_cache_seq_hash (seq_hash),
                KEY idx_docking_cache_updated (updated_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 6,
        name: '006_create_shared_states',
        statements: [
            `CREATE TABLE IF NOT EXISTS shared_states (
                short_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                state_json LONGTEXT NOT NULL,
                hit_count INT UNSIGNED NOT NULL DEFAULT 1,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                last_accessed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (short_id),
                KEY idx_shared_states_accessed (last_accessed_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 7,
        name: '007_add_workspace_key_to_search_history',
        async up(conn) {
            const hasCol = await columnExists(conn, 'search_history', 'workspace_key');
            if (!hasCol) {
                await conn.query(
                    `ALTER TABLE search_history
                     ADD COLUMN workspace_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'legacy' AFTER id`
                );
            }
            const hasOldUnique = await indexExists(conn, 'search_history', 'uq_search_history_smiles');
            if (hasOldUnique) {
                await conn.query('ALTER TABLE search_history DROP INDEX uq_search_history_smiles');
            }
            const hasNewUnique = await indexExists(conn, 'search_history', 'uq_search_history_ws_smiles');
            if (!hasNewUnique) {
                await conn.query(
                    'ALTER TABLE search_history ADD UNIQUE KEY uq_search_history_ws_smiles (workspace_key, smiles)'
                );
            }
            const hasWsIdx = await indexExists(conn, 'search_history', 'idx_search_history_ws_last_used');
            if (!hasWsIdx) {
                await conn.query(
                    'ALTER TABLE search_history ADD KEY idx_search_history_ws_last_used (workspace_key, last_used_at, id)'
                );
            }
        },
    },
    {
        version: 7,
        name: '007_add_workspace_key_to_search_history',
        async up(conn) {
            const hasCol = await columnExists(conn, 'search_history', 'workspace_key');
            if (!hasCol) {
                await conn.query(
                    `ALTER TABLE search_history
                     ADD COLUMN workspace_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'legacy' AFTER id`
                );
            }
            const hasOldUnique = await indexExists(conn, 'search_history', 'uq_search_history_smiles');
            if (hasOldUnique) {
                await conn.query('ALTER TABLE search_history DROP INDEX uq_search_history_smiles');
            }
            const hasNewUnique = await indexExists(conn, 'search_history', 'uq_search_history_ws_smiles');
            if (!hasNewUnique) {
                await conn.query(
                    'ALTER TABLE search_history ADD UNIQUE KEY uq_search_history_ws_smiles (workspace_key, smiles)'
                );
            }
            const hasWsIdx = await indexExists(conn, 'search_history', 'idx_search_history_ws_last_used');
            if (!hasWsIdx) {
                await conn.query(
                    'ALTER TABLE search_history ADD KEY idx_search_history_ws_last_used (workspace_key, last_used_at, id)'
                );
            }
        },
    },
    {
        version: 8,
        name: '008_create_docking_profiles',
        statements: [
            `CREATE TABLE IF NOT EXISTS docking_profiles (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                workspace_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                name VARCHAR(180) NOT NULL,
                protein_seq_hash VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                protein_name VARCHAR(255) NOT NULL,
                protein_pdb_id VARCHAR(32) NULL,
                protein_uniprot_id VARCHAR(32) NULL,
                ligand_count INT UNSIGNED NOT NULL DEFAULT 1,
                best_score DOUBLE NULL,
                score_unit VARCHAR(64) NULL,
                top_ligand_name VARCHAR(255) NULL,
                engine VARCHAR(80) NULL,
                summary_json TEXT NULL,
                payload_json LONGTEXT NOT NULL,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                KEY idx_docking_profiles_ws_updated (workspace_key, updated_at, id),
                KEY idx_docking_profiles_protein (protein_seq_hash)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
    {
        version: 9,
        name: '009_create_whitelist',
        statements: [
            `CREATE TABLE IF NOT EXISTS whitelist (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                passphrase VARCHAR(255) NOT NULL,
                note VARCHAR(255) NULL,
                created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (id),
                UNIQUE KEY uq_whitelist_passphrase (passphrase)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
        ],
    },
];

function computeMigrationChecksum(migration) {
    const raw = migration.statements
        ? migration.statements.join('\n;\n')
        : String(migration.up || '');
    return crypto.createHash('sha256').update(`${migration.version}:${migration.name}:${raw}`).digest('hex');
}

/**
 * Ensures `schema_migrations` exists, acquires an advisory DB lock to prevent race conditions
 * across multi-instance / PM2 restarts, and applies all pending migrations in ascending order.
 */
export async function runMigrations(pool, migrations = MIGRATIONS) {
    const conn = await pool.getConnection();
    const lockName = 'pentamine_schema_migrations';
    let lockAcquired = false;

    try {
        const [lockRows] = await conn.query('SELECT GET_LOCK(?, 30) AS acquired', [lockName]);
        lockAcquired = Number(lockRows?.[0]?.acquired) === 1;
        if (!lockAcquired) {
            throw new Error('Timed out waiting for MariaDB/MySQL migration lock');
        }

        await conn.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INT NOT NULL,
                name VARCHAR(191) NOT NULL,
                checksum VARCHAR(64) NOT NULL,
                applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (version)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);

        const [appliedRows] = await conn.query(
            'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC'
        );
        const appliedMap = new Map(appliedRows.map((r) => [Number(r.version), r]));

        const sorted = [...migrations].sort((a, b) => a.version - b.version);
        const newlyApplied = [];

        for (const migration of sorted) {
            const checksum = computeMigrationChecksum(migration);
            const existing = appliedMap.get(migration.version);

            if (existing) {
                if (existing.checksum !== checksum) {
                    console.warn(
                        `[DB] Warning: migration v${migration.version} (${migration.name}) checksum differs from recorded schema_migrations.`
                    );
                }
                continue;
            }

            if (typeof migration.up === 'function') {
                await migration.up(conn);
            } else if (Array.isArray(migration.statements)) {
                for (const sql of migration.statements) {
                    await conn.query(sql);
                }
            }

            await conn.query(
                'INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)',
                [migration.version, migration.name, checksum]
            );

            newlyApplied.push({ version: migration.version, name: migration.name });
            console.log(`[DB] Applied migration v${migration.version}: ${migration.name}`);
        }

        const [finalRows] = await conn.query(
            'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
        );

        const latestVersion = finalRows.length > 0 ? Number(finalRows[finalRows.length - 1].version) : 0;
        return {
            latestVersion,
            totalApplied: finalRows.length,
            newlyApplied,
            migrations: finalRows.map((r) => ({
                version: Number(r.version),
                name: r.name,
                appliedAt: r.applied_at instanceof Date ? r.applied_at.toISOString() : String(r.applied_at),
            })),
        };
    } finally {
        if (lockAcquired) {
            try {
                await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
            } catch {
                // Ignore unlock error on closed connection
            }
        }
        conn.release();
    }
}
