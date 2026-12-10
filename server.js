/**
 * server.js
 * Express.js application connecting SQLite (data/history.db),
 * IUPAC -> SMILES resolution (/api/resolve),
 * and EJS as the template engine to render index.html.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import ejs from 'ejs';
import {
    DB_PATH,
    listHistory,
    upsertHistory,
    deleteHistoryItem,
    clearAllHistory,
} from './db.js';
import { resolveIUPACToSMILES } from './iupacResolver.js';
import { getReceptorAffinityProfile } from './receptorService.js';
import { resolveProteinFromFASTA, SAMPLE_PROTEIN_FASTAS } from './proteinService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp() {
    const app = express();

    // Configure EJS as the template engine for .html files (renders index.html directly)
    app.engine('html', ejs.renderFile);
    app.set('view engine', 'html');
    app.set('views', __dirname);

    // JSON body parser for API endpoints (supports multi-record FASTA uploads up to 512kb)
    app.use(express.json({ limit: '512kb' }));

    // Serve only public frontend asset directories (keep server.js, db.js, data/ private)
    app.use('/css', express.static(path.join(__dirname, 'css')));
    app.use('/js', express.static(path.join(__dirname, 'js')));

    // Render index.html via EJS with server-side SQLite history data
    app.get('/', (req, res) => {
        const historyItems = listHistory(40);
        const initialHistoryJson = JSON.stringify(historyItems).replace(/</g, '\\u003c');
        res.render('index.html', {
            title: 'Phetamine — 3D IUPAC Molecular Viewer',
            historyItems,
            initialHistoryJson,
        });
    });

    // --- IUPAC -> SMILES Resolver API ---

    app.get('/api/resolve', async (req, res) => {
        const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        if (!query || query.length > 500) {
            return res.status(400).json({ error: 'กรุณากรอกชื่อ IUPAC (1-500 ตัวอักษร)' });
        }

        const resolved = await resolveIUPACToSMILES(query);
        res.set('Cache-Control', 'no-store');
        if (!resolved) {
            return res.status(404).json({
                error: `ไม่พบโครงสร้างสำหรับชื่อ IUPAC "${query}" กรุณาตรวจสอบตัวสะกดอีกครั้ง`,
            });
        }
        return res.json(resolved);
    });

    app.post('/api/resolve', async (req, res) => {
        const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        if (!query || query.length > 500) {
            return res.status(400).json({ error: 'กรุณากรอกชื่อ IUPAC (1-500 ตัวอักษร)' });
        }

        const resolved = await resolveIUPACToSMILES(query);
        res.set('Cache-Control', 'no-store');
        if (!resolved) {
            return res.status(404).json({
                error: `ไม่พบโครงสร้างสำหรับชื่อ IUPAC "${query}" กรุณาตรวจสอบตัวสะกดอีกครั้ง`,
            });
        }
        return res.json(resolved);
    });

    // --- Receptor Affinity API (PubChem InChIKey -> ChEMBL Human Targets + SQLite Cache) ---

    app.get('/api/receptors', async (req, res) => {
        const smiles = typeof req.query.smiles === 'string' ? req.query.smiles.trim() : '';
        if (!smiles || smiles.length > 2000) {
            return res.status(400).json({ error: 'SMILES is required (1-2000 chars)' });
        }

        const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
        const result = await getReceptorAffinityProfile(smiles, { forceRefresh });
        res.set('Cache-Control', 'no-store');
        return res.json(result);
    });

    // --- FASTA Protein 3D Structure API (AlphaFold DB / RCSB PDB / ESMFold + SQLite Cache) ---

    app.get('/api/fasta/samples', (req, res) => {
        res.json({ samples: SAMPLE_PROTEIN_FASTAS });
    });

    app.post('/api/fasta', async (req, res) => {
        const fasta = typeof req.body?.fasta === 'string' ? req.body.fasta : '';
        if (!fasta.trim()) {
            return res.status(400).json({ error: 'กรุณาวางข้อความหรืออัปโหลดไฟล์ FASTA' });
        }

        const recordIndex = Number.parseInt(req.body?.recordIndex ?? '0', 10) || 0;
        const forceRefresh = req.body?.refresh === true || req.body?.refresh === '1';

        try {
            const result = await resolveProteinFromFASTA(fasta, { recordIndex, forceRefresh });
            res.set('Cache-Control', 'no-store');
            return res.json(result);
        } catch (err) {
            return res.status(400).json({
                error: err?.message || 'ไม่สามารถอ่านข้อมูล FASTA นี้ได้',
            });
        }
    });

    // --- Search History REST API (SQLite) ---

    app.get('/api/history', (req, res) => {
        const limit = req.query.limit ?? 50;
        res.set('Cache-Control', 'no-store');
        res.json({ items: listHistory(limit) });
    });

    app.post('/api/history', (req, res) => {
        const rawSmiles = typeof req.body?.smiles === 'string' ? req.body.smiles.trim() : '';
        if (!rawSmiles || rawSmiles.length > 2000) {
            return res.status(400).json({ error: 'SMILES is required (1-2000 chars)' });
        }

        const iupacName = typeof req.body?.iupacName === 'string'
            ? (req.body.iupacName.trim().slice(0, 300) || null)
            : null;
        const name = typeof req.body?.name === 'string'
            ? (req.body.name.trim().slice(0, 120) || null)
            : null;
        const formula = typeof req.body?.formula === 'string'
            ? (req.body.formula.trim().slice(0, 80) || null)
            : null;

        let molecularWeight = null;
        if (req.body?.molecularWeight !== undefined && req.body?.molecularWeight !== null) {
            const parsedMw = Number(req.body.molecularWeight);
            if (Number.isFinite(parsedMw)) {
                molecularWeight = parsedMw;
            }
        }

        const item = upsertHistory({
            smiles: rawSmiles,
            iupacName,
            name,
            formula,
            molecularWeight,
        });

        res.set('Cache-Control', 'no-store');
        return res.json({ item });
    });

    app.delete('/api/history', (req, res) => {
        const deletedCount = clearAllHistory();
        res.set('Cache-Control', 'no-store');
        res.json({ cleared: true, deletedCount });
    });

    app.delete('/api/history/:id', (req, res) => {
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid history ID' });
        }

        const deleted = deleteHistoryItem(id);
        if (!deleted) {
            return res.status(404).json({ error: 'History item not found' });
        }

        res.set('Cache-Control', 'no-store');
        return res.json({ deleted: true, id });
    });

    // JSON error handler for malformed payloads
    app.use((err, req, res, next) => {
        if (err?.type === 'entity.parse.failed') {
            return res.status(400).json({ error: 'Invalid JSON payload' });
        }
        return next(err);
    });

    return app;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMainModule) {
    const app = createApp();
    const HOST = process.env.HOST || '127.0.0.1';
    const PORT = Number.parseInt(process.env.PORT || '3000', 10);

    app.listen(PORT, HOST, (err) => {
        if (err) {
            console.error(`Failed to start server on ${HOST}:${PORT}:`, err.message);
            process.exit(1);
        }
        console.log(`Phetamine Express+EJS server running at http://${HOST}:${PORT} (SQLite DB: ${DB_PATH})`);
    });
}
