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
import { loadDotEnv } from './env.js';
import {
    initDatabase,
    getDatabaseStatus,
    GUEST_WORKSPACE_KEY,
    normalizeWorkspaceKey,
    deriveWorkspaceKeyFromPassphrase,
    getWorkspaceTag,
    listHistory,
    upsertHistory,
    deleteHistoryItem,
    clearAllHistory,
    listProteinLibrary,
    upsertProteinLibrary,
    getProteinLibraryItem,
    getProteinLibraryItemBySeqHash,
    deleteProteinLibraryItem,
    createOrGetSharedState,
    getSharedState,
    pruneStaleSharedStates,
    listDockingProfiles,
    createDockingProfile,
    getDockingProfile,
    renameDockingProfile,
    deleteDockingProfile,
    isWorkspaceWhitelisted,
} from './db.js';
import { computeMoleculeInfo } from './js/chemistry.js';
import {
    DEFAULT_STUDIO_TITLE,
    formatStudioPageTitle,
    parseAppStateFromSearch,
    decompressTokenToState,
    normalizeAppState,
} from './js/urlState.js';
import { resolveIUPACToSMILES } from './iupacResolver.js';
import { getReceptorAffinityProfile } from './receptorService.js';
import {
    resolveProteinFromFASTA,
    SAMPLE_PROTEIN_FASTAS,
    searchExternalProteins,
    importExternalProtein,
} from './proteinService.js';
import {
    checkDockingTools,
    getDockQueueStats,
    getDockJob,
    enqueueDockJob,
    lookupCachedSingleDock,
    normalizeCustomGridBox,
    runMolecularDocking,
    runBatchMolecularDocking,
} from './dockingService.js';
import {
    getGeminiApiKey,
    fetchAvailableGeminiModels,
    buildDockingSummaryPrompt,
    generateDockingAISummary,
} from './geminiService.js';
import {
    serializeSDF,
    parseSDF,
    serializeSmallMoleculePDB,
    serializeProteinOrComplexPDB,
    parseImportedPDB,
} from './structureIO.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp() {
    const app = express();

    // Configure EJS as the template engine for .html files (renders index.html directly)
    app.engine('html', ejs.renderFile);
    app.set('view engine', 'html');
    app.set('views', __dirname);

    // JSON body parser for API endpoints (supports large full-atom PDB uploads up to 15mb)
    app.use(express.json({ limit: '15mb' }));

    // Serve only public frontend asset directories (keep server.js, db.js, data/ private)
    app.use('/css', express.static(path.join(__dirname, 'css')));
    app.use('/js', express.static(path.join(__dirname, 'js')));

    // Serve Open Graph social preview image (1280x640 PNG) & SVG favicon
    const ogImagePath = path.join(__dirname, 'docs', 'screenshots', 'og-image.png');
    const faviconPath = path.join(__dirname, 'favicon.svg');
    app.get('/og-image.png', (req, res) => {
        res.set('Cache-Control', 'public, max-age=86400');
        res.sendFile(ogImagePath);
    });
    app.get(['/favicon.svg', '/favicon.ico'], (req, res) => {
        res.type('image/svg+xml');
        res.set('Cache-Control', 'public, max-age=604800');
        res.sendFile(faviconPath);
    });

    const WORKSPACE_COOKIE_NAME = 'pentamine_ws';

    function parseCookies(cookieHeader) {
        const out = {};
        if (!cookieHeader || typeof cookieHeader !== 'string') return out;
        for (const part of cookieHeader.split(';')) {
            const idx = part.indexOf('=');
            if (idx <= 0) continue;
            const k = part.slice(0, idx).trim();
            const v = part.slice(idx + 1).trim();
            if (!k) continue;
            try {
                out[k] = decodeURIComponent(v);
            } catch {
                out[k] = v;
            }
        }
        return out;
    }

    function getRequestWorkspace(req) {
        const headerPass = typeof req.headers['x-workspace-passphrase'] === 'string'
            ? req.headers['x-workspace-passphrase'].trim()
            : '';
        if (headerPass) {
            const key = deriveWorkspaceKeyFromPassphrase(headerPass);
            return { key, isGuest: false, selected: true, tag: getWorkspaceTag(key) };
        }

        const cookies = parseCookies(req.headers.cookie);
        const rawCookie = cookies[WORKSPACE_COOKIE_NAME];
        if (!rawCookie) {
            return { key: GUEST_WORKSPACE_KEY, isGuest: true, selected: false, tag: null };
        }
        if (rawCookie === GUEST_WORKSPACE_KEY) {
            return { key: GUEST_WORKSPACE_KEY, isGuest: true, selected: true, tag: null };
        }
        const normalized = normalizeWorkspaceKey(rawCookie);
        const isGuest = normalized === GUEST_WORKSPACE_KEY;
        return { key: normalized, isGuest, selected: true, tag: getWorkspaceTag(normalized) };
    }

    function setWorkspaceCookie(req, res, value, { remember = true, maxAgeSec = 60 * 60 * 24 * 30 } = {}) {
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const isHttps = req.secure || forwardedProto === 'https';
        const parts = [
            `${WORKSPACE_COOKIE_NAME}=${encodeURIComponent(value)}`,
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
        ];
        if (maxAgeSec === 0) {
            parts.push('Max-Age=0');
        } else if (remember) {
            parts.push(`Max-Age=${maxAgeSec}`);
        }
        if (isHttps) {
            parts.push('Secure');
        }
        res.setHeader('Set-Cookie', parts.join('; '));
    }

    async function resolveStudioPageTitleForRequest(req, historyItems = []) {
        try {
            let urlState = null;
            const shortId = typeof req.query?.s === 'string' ? req.query.s.trim() : '';
            const zToken = typeof req.query?.z === 'string' ? req.query.z.trim() : '';

            if (shortId) {
                const shared = await getSharedState(shortId);
                if (shared?.state) {
                    urlState = normalizeAppState(shared.state);
                }
            } else if (zToken) {
                urlState = await decompressTokenToState(zToken);
            } else {
                const qIdx = req.originalUrl.indexOf('?');
                if (qIdx >= 0) {
                    urlState = parseAppStateFromSearch(req.originalUrl.slice(qIdx));
                }
            }

            if (!urlState || !urlState.hasState) {
                return DEFAULT_STUDIO_TITLE;
            }

            if (urlState.view === 'protein' && urlState.protein) {
                let proteinLabel = urlState.protein;
                try {
                    let prot = null;
                    if (/^\d+$/.test(urlState.protein)) {
                        prot = await getProteinLibraryItem(Number.parseInt(urlState.protein, 10));
                    } else if (/^[a-f0-9]{12,64}$/i.test(urlState.protein)) {
                        prot = await getProteinLibraryItemBySeqHash(urlState.protein);
                    }
                    if (prot) {
                        proteinLabel = prot.name || prot.pdbId || prot.uniprotId || proteinLabel;
                    }
                } catch {
                    // Non-fatal DB lookup fallback
                }

                let ligandLabel = '';
                if (urlState.dock) {
                    const screenHit = Array.isArray(urlState.screening)
                        ? urlState.screening.find((it) => it.smiles === urlState.dock && it.ligandName && it.ligandName !== it.smiles)
                        : null;
                    const histHit = historyItems.find((h) => h.smiles === urlState.dock);
                    ligandLabel =
                        (urlState.dockName && urlState.dockName !== urlState.dock ? urlState.dockName : '') ||
                        screenHit?.ligandName ||
                        histHit?.iupacName ||
                        histHit?.name ||
                        urlState.dock;
                }

                return formatStudioPageTitle({
                    view: 'protein',
                    proteinLabel,
                    ligandLabel,
                });
            }

            const molSmiles = urlState.smiles || '';
            const histHit = molSmiles ? historyItems.find((h) => h.smiles === molSmiles) : null;
            const moleculeLabel =
                urlState.name ||
                urlState.mol ||
                histHit?.iupacName ||
                histHit?.name ||
                molSmiles;

            return formatStudioPageTitle({
                view: 'molecule',
                moleculeLabel,
            });
        } catch {
            return DEFAULT_STUDIO_TITLE;
        }
    }

    // Render index.html via EJS with server-side database history data (workspace-scoped)
    app.get('/', async (req, res) => {
        const ws = getRequestWorkspace(req);
        let historyItems = [];
        if (!ws.isGuest) {
            try {
                historyItems = await listHistory(40, ws.key);
            } catch (err) {
                console.warn('[DB] Failed to preload history on /:', err.message);
            }
        }

        const rawPublicUrl = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const proto = forwardedProto || req.protocol || 'http';
        const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
        const host = forwardedHost || req.get('host') || 'localhost:3000';
        const siteOrigin = rawPublicUrl || `${proto}://${host}`;

        const pageTitle = await resolveStudioPageTitleForRequest(req, historyItems);
        const ogUrl = req.originalUrl && req.originalUrl !== '/'
            ? `${siteOrigin}${req.originalUrl}`
            : `${siteOrigin}/`;

        const initialHistoryJson = JSON.stringify(historyItems).replace(/</g, '\\u003c');
        const initialWorkspaceJson = JSON.stringify({
            selected: ws.selected,
            isGuest: ws.isGuest,
            tag: ws.tag,
        }).replace(/</g, '\\u003c');
        res.set('Cache-Control', 'no-store');
        res.render('index.html', {
            title: pageTitle,
            description: 'Interactive 3D molecular viewer, human receptor affinity profiler (ChEMBL), FASTA/PDB protein viewer, molecular docking & Gemini AI pocket analysis.',
            ogUrl,
            ogImageUrl: `${siteOrigin}/og-image.png`,
            historyItems,
            initialHistoryJson,
            initialWorkspaceJson,
        });
    });

    // Render 2D Molecule Sketcher (/draw)
    app.get('/draw', (req, res) => {
        const ws = getRequestWorkspace(req);
        const rawPublicUrl = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        const proto = forwardedProto || req.protocol || 'http';
        const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
        const host = forwardedHost || req.get('host') || 'localhost:3000';
        const siteOrigin = rawPublicUrl || `${proto}://${host}`;

        const initialWorkspaceJson = JSON.stringify({
            selected: ws.selected,
            isGuest: ws.isGuest,
            tag: ws.tag,
        }).replace(/</g, '\\u003c');
        res.set('Cache-Control', 'no-store');
        res.render('draw.html', {
            title: 'Pentamine — 2D Molecule Sketcher',
            description: 'Draw custom 2D chemical structures with angle snapping, ring templates, live IUPAC & SMILES resolution, and 1-click export to 3D Studio and AutoDock Vina.',
            ogUrl: `${siteOrigin}/draw`,
            ogImageUrl: `${siteOrigin}/og-image.png`,
            initialWorkspaceJson,
        });
    });

    // --- Workspace / Passphrase Session API ---

    app.get('/api/workspace', (req, res) => {
        const ws = getRequestWorkspace(req);
        res.set('Cache-Control', 'no-store');
        res.json({
            selected: ws.selected,
            isGuest: ws.isGuest,
            tag: ws.tag,
        });
    });

    app.post('/api/workspace/select', async (req, res) => {
        const rawMode = typeof req.body?.mode === 'string' ? req.body.mode.trim().toLowerCase() : '';
        const remember = req.body?.remember !== false;

        if (rawMode === 'guest') {
            setWorkspaceCookie(req, res, GUEST_WORKSPACE_KEY, { remember });
            res.set('Cache-Control', 'no-store');
            return res.json({
                selected: true,
                isGuest: true,
                tag: null,
                history: [],
            });
        }

        const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase.trim() : '';
        if (!passphrase || passphrase.length > 200) {
            return res.status(400).json({ error: 'Please enter a passphrase (1–200 characters)' });
        }

        const wsKey = deriveWorkspaceKeyFromPassphrase(passphrase);
        const tag = getWorkspaceTag(wsKey);
        setWorkspaceCookie(req, res, wsKey, { remember });

        let history = [];
        try {
            history = await listHistory(50, wsKey);
        } catch (err) {
            console.warn('[DB] Failed to load workspace history:', err.message);
        }

        res.set('Cache-Control', 'no-store');
        return res.json({
            selected: true,
            isGuest: false,
            tag,
            history,
        });
    });

    app.post('/api/workspace/reset', (req, res) => {
        setWorkspaceCookie(req, res, '', { maxAgeSec: 0 });
        res.set('Cache-Control', 'no-store');
        res.json({ selected: false, isGuest: true, tag: null });
    });

    // Reverse lookup: SMILES -> IUPAC Name (PubChem PUG REST + NCI CACTUS fallback, cached)
    const smilesIupacCache = new Map();
    app.get('/api/smiles-to-iupac', async (req, res) => {
        const smiles = typeof req.query?.smiles === 'string' ? req.query.smiles.trim() : '';
        if (!smiles || smiles.length > 1000) {
            return res.status(400).json({ error: 'SMILES is required (1-1000 chars)' });
        }

        if (smilesIupacCache.has(smiles)) {
            res.set('Cache-Control', 'no-store');
            return res.json(smilesIupacCache.get(smiles));
        }

        let iupacName = null;
        let commonName = null;
        let source = null;

        // 1. PubChem PUG REST via POST (safely handles #, /, \ in SMILES)
        try {
            const pcRes = await fetch(
                'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/property/IUPACName,Title/JSON',
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        Accept: 'application/json',
                    },
                    body: new URLSearchParams({ smiles }).toString(),
                    signal: AbortSignal.timeout(7000),
                }
            );
            if (pcRes.ok) {
                const pcData = await pcRes.json();
                const prop = pcData?.PropertyTable?.Properties?.[0];
                if (prop?.IUPACName) {
                    iupacName = String(prop.IUPACName).trim();
                    commonName = prop.Title ? String(prop.Title).trim() : null;
                    source = 'PubChem';
                }
            }
        } catch {
            // Fall through to CACTUS
        }

        // 2. NCI CACTUS fallback
        if (!iupacName) {
            try {
                const cactusRes = await fetch(
                    `https://cactus.nci.nih.gov/chemical/structure/${encodeURIComponent(smiles)}/iupac_name`,
                    { signal: AbortSignal.timeout(6000) }
                );
                if (cactusRes.ok) {
                    const txt = (await cactusRes.text()).trim();
                    if (txt && !txt.toLowerCase().includes('<html') && txt.length < 300) {
                        iupacName = txt.split(/\r?\n/)[0].trim();
                        source = 'NCI CACTUS';
                    }
                }
            } catch {
                // Non-fatal
            }
        }

        const payload = { smiles, iupacName, commonName, source };
        if (iupacName) {
            if (smilesIupacCache.size >= 500) {
                const firstKey = smilesIupacCache.keys().next().value;
                smilesIupacCache.delete(firstKey);
            }
            smilesIupacCache.set(smiles, payload);
        }

        res.set('Cache-Control', 'no-store');
        return res.json(payload);
    });

    // Health & Database Schema Migration Status
    app.get('/api/health', async (req, res) => {
        try {
            await initDatabase();
            res.set('Cache-Control', 'no-store');
            return res.json({
                ok: true,
                database: getDatabaseStatus(),
            });
        } catch (err) {
            return res.status(503).json({
                ok: false,
                error: err?.message || 'Database unavailable',
            });
        }
    });

    // --- IUPAC -> SMILES Resolver API ---

    app.get('/api/resolve', async (req, res) => {
        const ws = getRequestWorkspace(req);
        const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        if (!query || query.length > 500) {
            return res.status(400).json({ error: 'Please enter an IUPAC name (1–500 characters)' });
        }

        const resolved = await resolveIUPACToSMILES(query, { workspaceKey: ws.key });
        res.set('Cache-Control', 'no-store');
        if (!resolved) {
            return res.status(404).json({
                error: `No structure found for IUPAC name "${query}". Please check the spelling.`,
            });
        }
        return res.json(resolved);
    });

    app.post('/api/resolve', async (req, res) => {
        const ws = getRequestWorkspace(req);
        const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
        if (!query || query.length > 500) {
            return res.status(400).json({ error: 'Please enter an IUPAC name (1–500 characters)' });
        }

        const resolved = await resolveIUPACToSMILES(query, { workspaceKey: ws.key });
        res.set('Cache-Control', 'no-store');
        if (!resolved) {
            return res.status(404).json({
                error: `No structure found for IUPAC name "${query}". Please check the spelling.`,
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
            return res.status(400).json({ error: 'Please paste FASTA text or upload a FASTA file' });
        }

        const recordIndex = Number.parseInt(req.body?.recordIndex ?? '0', 10) || 0;
        const forceRefresh = req.body?.refresh === true || req.body?.refresh === '1';

        try {
            const result = await resolveProteinFromFASTA(fasta, { recordIndex, forceRefresh });
            try { await upsertProteinLibrary(result); } catch { /* non-fatal */ }
            res.set('Cache-Control', 'no-store');
            return res.json(result);
        } catch (err) {
            return res.status(400).json({
                error: err?.message || 'Unable to parse this FASTA input',
            });
        }
    });

    // --- Hybrid Molecular Docking API (AutoDock Vina or Built-in Preliminary Engine) ---

    // Per-IP sliding-window rate limiter to protect against automated docking spam scripts
    const dockIpHits = new Map(); // ip -> number[] timestamps (ms)
    function checkDockRateLimit(req) {
        const limit = Math.max(1, Math.min(120, Number.parseInt(process.env.DOCK_RATE_LIMIT_PER_MIN || '12', 10) || 12));
        const windowMs = 60 * 1000;
        const now = Date.now();
        const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
        const clientIp = forwarded || req.ip || req.socket?.remoteAddress || 'unknown';

        // Periodic cleanup of stale entries
        if (dockIpHits.size > 500) {
            for (const [ip, list] of dockIpHits.entries()) {
                const kept = list.filter((ts) => now - ts < windowMs);
                if (kept.length === 0) dockIpHits.delete(ip);
                else dockIpHits.set(ip, kept);
            }
        }

        const recent = (dockIpHits.get(clientIp) || []).filter((ts) => now - ts < windowMs);
        if (recent.length >= limit) {
            const oldest = recent[0];
            const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
            return { allowed: false, retryAfterSec, limit };
        }
        recent.push(now);
        dockIpHits.set(clientIp, recent);
        return { allowed: true, retryAfterSec: 0, limit };
    }

    async function prepareSingleDockInput(body, workspaceKey = GUEST_WORKSPACE_KEY) {
        let smiles = typeof body?.smiles === 'string' ? body.smiles.trim() : '';
        let ligandName = typeof body?.ligandName === 'string' ? body.ligandName.trim() : null;
        let resolvedMeta = null;

        if (!smiles && typeof body?.iupacQuery === 'string' && body.iupacQuery.trim()) {
            const q = body.iupacQuery.trim();
            const resolved = await resolveIUPACToSMILES(q, { workspaceKey });
            if (!resolved) {
                const err = new Error(`No structure found for IUPAC name "${q}". Please check the spelling.`);
                err.statusCode = 404;
                throw err;
            }
            smiles = resolved.smiles;
            ligandName = resolved.iupacName || q;
            resolvedMeta = resolved;
        }

        if (!smiles) {
            const err = new Error('Please select a ligand from history or enter an IUPAC name to dock');
            err.statusCode = 400;
            throw err;
        }

        return {
            smiles,
            ligandName,
            resolvedMeta,
            seqHash: typeof body?.seqHash === 'string' ? body.seqHash.trim() : null,
            centerOffset: body?.centerOffset || { x: 0, y: 0, z: 0 },
            isAlphaFold: Boolean(body?.isAlphaFold),
            fallbackStructure: body?.fallbackStructure || null,
            gridBox: normalizeCustomGridBox(body?.gridBox),
            forceRefresh: body?.refresh === true || body?.refresh === '1',
        };
    }

    async function prepareBatchDockInput(body, workspaceKey = GUEST_WORKSPACE_KEY) {
        const rawItems = Array.isArray(body?.items) ? body.items : [];
        if (rawItems.length === 0) {
            const err = new Error('Please provide at least 1 ligand for Batch Virtual Screening');
            err.statusCode = 400;
            throw err;
        }
        if (rawItems.length > 20) {
            const err = new Error('Maximum 20 ligands per batch screening run');
            err.statusCode = 400;
            throw err;
        }

        const resolvedLigands = [];
        const seenSmiles = new Set();

        for (const entry of rawItems) {
            let smiles = typeof entry?.smiles === 'string' ? entry.smiles.trim() : '';
            let ligandName = typeof entry?.ligandName === 'string' ? entry.ligandName.trim() : '';
            const query = typeof entry?.query === 'string' ? entry.query.trim() : '';

            if (!smiles && query) {
                const resolved = await resolveIUPACToSMILES(query, { workspaceKey });
                if (resolved?.smiles) {
                    smiles = resolved.smiles;
                    ligandName = ligandName || resolved.iupacName || query;
                } else {
                    smiles = query;
                    ligandName = ligandName || query;
                }
            }

            if (!smiles || seenSmiles.has(smiles)) continue;
            seenSmiles.add(smiles);
            resolvedLigands.push({ smiles, ligandName: ligandName || smiles, originalQuery: query || ligandName });
        }

        if (resolvedLigands.length === 0) {
            const err = new Error('No valid ligands found in batch input');
            err.statusCode = 400;
            throw err;
        }

        return {
            ligands: resolvedLigands,
            seqHash: typeof body?.seqHash === 'string' ? body.seqHash.trim() : null,
            centerOffset: body?.centerOffset || { x: 0, y: 0, z: 0 },
            isAlphaFold: Boolean(body?.isAlphaFold),
            fallbackStructure: body?.fallbackStructure || null,
            gridBox: normalizeCustomGridBox(body?.gridBox),
            forceRefresh: body?.refresh === true || body?.refresh === '1',
        };
    }

    app.get('/api/dock/status', async (req, res) => {
        const status = await checkDockingTools();
        res.set('Cache-Control', 'no-store');
        res.json({
            ...status,
            queue: getDockQueueStats(),
        });
    });

    app.post('/api/dock/jobs', async (req, res) => {
        const rl = checkDockRateLimit(req);
        if (!rl.allowed) {
            res.set('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({
                error: `Too many docking requests (limit ${rl.limit}/min). Please wait ${rl.retryAfterSec}s.`,
                code: 'RATE_LIMITED',
                retryAfterSec: rl.retryAfterSec,
            });
        }

        try {
            const ws = getRequestWorkspace(req);
            const isBatch = req.body?.kind === 'batch' || Array.isArray(req.body?.items);
            if (isBatch) {
                const prepared = await prepareBatchDockInput(req.body, ws.key);
                const { snapshot } = enqueueDockJob({
                    kind: 'batch',
                    ligandName: `${prepared.ligands.length} ligands`,
                    totalCount: prepared.ligands.length,
                    executor: (onProgress) => runBatchMolecularDocking({ ...prepared, onProgress }),
                });
                res.set('Cache-Control', 'no-store');
                return res.status(202).json(snapshot);
            }

            const prepared = await prepareSingleDockInput(req.body, ws.key);
            // Fast path: return DB-cached docking result immediately without occupying a Vina CPU slot!
            if (!prepared.forceRefresh && prepared.seqHash) {
                const cached = await lookupCachedSingleDock(prepared);
                if (cached) {
                    const stats = getDockQueueStats();
                    res.set('Cache-Control', 'no-store');
                    return res.status(200).json({
                        jobId: 'cached',
                        kind: 'single',
                        status: 'completed',
                        progress: 100,
                        stage: 'cached',
                        engine: cached.engine,
                        ligandName: prepared.ligandName || cached.ligandName || prepared.smiles,
                        currentLigand: prepared.ligandName || cached.ligandName || prepared.smiles,
                        currentIndex: 1,
                        totalCount: 1,
                        queuePosition: 0,
                        activeCount: stats.activeCount,
                        queuedCount: stats.queuedCount,
                        maxConcurrent: stats.maxConcurrent,
                        vinaCpu: stats.vinaCpu,
                        vinaCpuPercent: stats.vinaCpuPercent,
                        elapsedMs: 1,
                        result: { ...cached, resolvedMeta: prepared.resolvedMeta },
                    });
                }
            }

            const { snapshot } = enqueueDockJob({
                kind: 'single',
                ligandName: prepared.ligandName || prepared.smiles,
                totalCount: 1,
                executor: async (onProgress) => {
                    const result = await runMolecularDocking({ ...prepared, onProgress });
                    return { ...result, resolvedMeta: prepared.resolvedMeta };
                },
            });
            res.set('Cache-Control', 'no-store');
            return res.status(202).json(snapshot);
        } catch (err) {
            const code = err?.statusCode || 400;
            return res.status(code).json({
                error: err?.message || 'Unable to start molecular docking job',
                code: err?.code,
            });
        }
    });

    app.get('/api/dock/jobs/:jobId', (req, res) => {
        const jobId = String(req.params.jobId || '').trim();
        if (!/^[a-f0-9]{8,40}$/i.test(jobId)) {
            return res.status(400).json({ error: 'Invalid docking job ID' });
        }
        const snapshot = getDockJob(jobId);
        if (!snapshot) {
            return res.status(404).json({ error: 'Docking job not found or expired' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json(snapshot);
    });

    app.post('/api/dock', async (req, res) => {
        const rl = checkDockRateLimit(req);
        if (!rl.allowed) {
            res.set('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({
                error: `Too many docking requests (limit ${rl.limit}/min). Please wait ${rl.retryAfterSec}s.`,
                code: 'RATE_LIMITED',
            });
        }
        try {
            const ws = getRequestWorkspace(req);
            const prepared = await prepareSingleDockInput(req.body, ws.key);
            const { donePromise } = enqueueDockJob({
                kind: 'single',
                ligandName: prepared.ligandName || prepared.smiles,
                totalCount: 1,
                executor: async (onProgress) => {
                    const result = await runMolecularDocking({ ...prepared, onProgress });
                    return { ...result, resolvedMeta: prepared.resolvedMeta };
                },
            });
            const result = await donePromise;
            res.set('Cache-Control', 'no-store');
            return res.json(result);
        } catch (err) {
            const code = err?.statusCode || 400;
            return res.status(code).json({
                error: err?.message || 'Unable to run molecular docking',
                code: err?.code,
            });
        }
    });

    app.post('/api/dock/batch', async (req, res) => {
        const rl = checkDockRateLimit(req);
        if (!rl.allowed) {
            res.set('Retry-After', String(rl.retryAfterSec));
            return res.status(429).json({
                error: `Too many docking requests (limit ${rl.limit}/min). Please wait ${rl.retryAfterSec}s.`,
                code: 'RATE_LIMITED',
            });
        }
        try {
            const ws = getRequestWorkspace(req);
            const prepared = await prepareBatchDockInput(req.body, ws.key);
            const { donePromise } = enqueueDockJob({
                kind: 'batch',
                ligandName: `${prepared.ligands.length} ligands`,
                totalCount: prepared.ligands.length,
                executor: (onProgress) => runBatchMolecularDocking({ ...prepared, onProgress }),
            });
            const batchRes = await donePromise;
            res.set('Cache-Control', 'no-store');
            return res.json(batchRes);
        } catch (err) {
            const code = err?.statusCode || 400;
            return res.status(code).json({
                error: err?.message || 'Unable to complete batch virtual screening',
                code: err?.code,
            });
        }
    });

    // --- Gemini AI Pocket Interaction Summary API ---
    // Server .env GEMINI_API_KEY is ONLY allowed when the active passphrase is in the `whitelist` table.
    // All other users (including Guest) can supply their own Gemini API key via X-Gemini-Api-Key header (stored locally in browser localStorage).

    async function resolveGeminiKeyAccess(req) {
        const userApiKey = typeof req.headers['x-gemini-api-key'] === 'string'
            ? req.headers['x-gemini-api-key'].trim().slice(0, 256)
            : '';
        const ws = getRequestWorkspace(req);
        let whitelisted = false;
        if (!ws.isGuest) {
            try {
                whitelisted = await isWorkspaceWhitelisted(ws.key);
            } catch (err) {
                console.warn('[DB] Whitelist check failed:', err.message);
            }
        }
        const envKey = getGeminiApiKey();
        const serverEnvConfigured = Boolean(envKey && envKey !== 'your_gemini_api_key_here');
        const canUseServerKey = Boolean(whitelisted && serverEnvConfigured);
        const keySource = userApiKey
            ? 'user'
            : (canUseServerKey ? 'server' : 'none');

        return {
            userApiKey,
            whitelisted,
            canUseServerKey,
            keySource,
        };
    }

    app.get('/api/ai/models', async (req, res) => {
        const access = await resolveGeminiKeyAccess(req);
        const payload = await fetchAvailableGeminiModels({
            apiKey: access.userApiKey || null,
            allowEnvKey: access.canUseServerKey,
        });
        res.set('Cache-Control', 'no-store');
        res.json({
            ...payload,
            keySource: access.keySource,
            whitelisted: access.whitelisted,
            canUseServerKey: access.canUseServerKey,
        });
    });

    app.post('/api/dock/summary', async (req, res) => {
        const { model, protein, ligand, docking, pose, previewOnly, lang } = req.body || {};
        const safeLang = lang === 'th' ? 'th' : 'en';
        if (!pose || !ligand) {
            return res.status(400).json({
                error: 'Please run Molecular Docking first to summarize pocket interactions.',
            });
        }

        if (previewOnly) {
            const prompt = buildDockingSummaryPrompt({ protein, ligand, docking, pose, lang: safeLang });
            res.set('Cache-Control', 'no-store');
            return res.json({ prompt });
        }

        const access = await resolveGeminiKeyAccess(req);
        if (access.keySource === 'none') {
            return res.status(403).json({
                error: safeLang === 'th'
                    ? 'กรุณากรอก Gemini API Key ของคุณเองในช่องด้านบน (เก็บไว้ใน localStorage ของเครื่องคุณเท่านั้น) หรือเข้าใช้งานด้วย Passphrase ที่อยู่ใน Whitelist'
                    : 'Please enter your own Gemini API key above (stored locally in your browser localStorage) or sign in with a whitelisted passphrase.',
                code: 'GEMINI_KEY_REQUIRED',
            });
        }

        try {
            const result = await generateDockingAISummary({
                model,
                protein,
                ligand,
                docking,
                pose,
                lang: safeLang,
                apiKey: access.userApiKey || null,
                allowEnvKey: access.canUseServerKey,
            });
            res.set('Cache-Control', 'no-store');
            return res.json({ ...result, keySource: access.keySource });
        } catch (err) {
            const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
            return res.status(status).json({
                error: err?.message || 'Failed to generate AI summary from Gemini API',
            });
        }
    });

    // --- Structure Export & Unified Round-Trip Import (.sdf, .mol, .pdb, .fasta) ---

    app.post('/api/export/sdf', (req, res) => {
        try {
            const records = Array.isArray(req.body?.records) ? req.body.records : [];
            if (records.length === 0) {
                return res.status(400).json({ error: 'No molecule records provided for SDF export' });
            }
            const sdfText = serializeSDF(records);
            const filename = String(req.body?.filename || 'molecule.sdf').replace(/[^a-zA-Z0-9._-]/g, '_');
            res.set('Content-Type', 'chemical/x-mdl-sdfile; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="${filename}"`);
            res.set('Cache-Control', 'no-store');
            return res.send(sdfText);
        } catch (err) {
            return res.status(400).json({ error: err?.message || 'Failed to export SDF' });
        }
    });

    app.post('/api/export/pdb', (req, res) => {
        try {
            const kind = req.body?.kind || 'molecule';
            let pdbText;
            if (kind === 'molecule') {
                pdbText = serializeSmallMoleculePDB(req.body || {});
            } else {
                pdbText = serializeProteinOrComplexPDB({
                    seqHash: req.body?.seqHash || null,
                    protein: req.body?.protein || {},
                    centerOffset: req.body?.centerOffset || { x: 0, y: 0, z: 0 },
                    dockedLigand: req.body?.dockedLigand || null,
                });
            }
            const filename = String(req.body?.filename || 'structure.pdb').replace(/[^a-zA-Z0-9._-]/g, '_');
            res.set('Content-Type', 'chemical/x-pdb; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="${filename}"`);
            res.set('Cache-Control', 'no-store');
            return res.send(pdbText);
        } catch (err) {
            return res.status(400).json({ error: err?.message || 'Failed to export PDB' });
        }
    });

    app.post('/api/import/structure', async (req, res) => {
        const content = typeof req.body?.content === 'string' ? req.body.content : '';
        const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
        if (!content.trim()) {
            return res.status(400).json({ error: 'Please choose a file (.fasta, .sdf, .mol, .pdb) or paste structure content' });
        }

        const ext = filename.includes('.') ? filename.split('.').pop().toLowerCase() : '';
        const head = content.slice(0, 4000);

        let format = ext;
        if (!['sdf', 'mol', 'pdb', 'fasta', 'fa', 'faa', 'fna'].includes(format)) {
            if (head.includes('V2000') || head.includes('M  END') || content.includes('$$$$')) {
                format = 'sdf';
            } else if (/^(?:ATOM  |HETATM|HEADER|REMARK)/m.test(head)) {
                format = 'pdb';
            } else {
                format = 'fasta';
            }
        }

        try {
            let result;
            if (format === 'sdf' || format === 'mol') {
                result = parseSDF(content);
            } else if (format === 'pdb') {
                result = parseImportedPDB(content, filename || 'imported.pdb');
            } else {
                result = await resolveProteinFromFASTA(content, { recordIndex: 0 });
            }

            // Automatically persist imported structures into MariaDB/MySQL Library
            // Proteins are shared globally; small-molecule history is scoped per passphrase (skipped in Guest mode)
            const ws = getRequestWorkspace(req);
            try {
                if (result?.kind === 'protein' && result.seqHash) {
                    await upsertProteinLibrary(result);
                } else if (result?.kind === 'molecule' && result.smiles && !ws.isGuest) {
                    const info = computeMoleculeInfo(result.molecule);
                    await upsertHistory({
                        smiles: result.smiles,
                        iupacName: result.iupacName || result.name,
                        name: result.name,
                        formula: info.formulaPretty,
                        molecularWeight: Number(info.molecularWeight.toFixed(2)),
                        workspaceKey: ws.key,
                    });
                }
            } catch {
                // Non-fatal library save error
            }

            res.set('Cache-Control', 'no-store');
            return res.json(result);
        } catch (err) {
            return res.status(400).json({
                error: err?.message || `Unable to import ${format.toUpperCase()} structure`,
            });
        }
    });

    // --- Database Library API (Molecules & Proteins Folders) ---

    app.get('/api/library', async (req, res) => {
        const ws = getRequestWorkspace(req);
        const limit = req.query.limit ?? 100;
        const [molecules, proteins, profiles] = await Promise.all([
            ws.isGuest ? Promise.resolve([]) : listHistory(limit, ws.key),
            listProteinLibrary(limit),
            ws.isGuest ? Promise.resolve([]) : listDockingProfiles(limit, ws.key),
        ]);
        res.set('Cache-Control', 'no-store');
        res.json({ molecules, proteins, profiles, isGuest: ws.isGuest });
    });

    // --- Saved Docking & Screening Profiles REST API (Passphrase-isolated; Disabled in Guest Mode) ---

    app.get('/api/library/profiles', async (req, res) => {
        const ws = getRequestWorkspace(req);
        const limit = req.query.limit ?? 100;
        const profiles = ws.isGuest ? [] : await listDockingProfiles(limit, ws.key);
        res.set('Cache-Control', 'no-store');
        res.json({ profiles, isGuest: ws.isGuest });
    });

    app.post('/api/library/profiles', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({
                error: 'Saving docking profiles is disabled in Guest mode. Please enter a passphrase first.',
                isGuest: true,
            });
        }

        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > 180) {
            return res.status(400).json({ error: 'Profile name is required (1–180 characters)' });
        }

        const proteinSeqHash = typeof req.body?.proteinSeqHash === 'string' ? req.body.proteinSeqHash.trim() : '';
        const proteinName = typeof req.body?.proteinName === 'string' ? req.body.proteinName.trim() : '';
        if (!proteinSeqHash) {
            return res.status(400).json({ error: 'Active protein seqHash is required' });
        }

        const payload = req.body?.payload;
        if (!payload || typeof payload !== 'object' || !Array.isArray(payload.screeningResults) || payload.screeningResults.length === 0) {
            return res.status(400).json({ error: 'At least one docking result is required to save a profile' });
        }

        const ranked = payload.screeningResults.slice(0, 30);
        const topEntry = ranked[0] || null;
        const summary = ranked.map((r, idx) => ({
            rank: idx + 1,
            ligandName: String(r?.ligandName || r?.ligandSmiles || '').slice(0, 160),
            ligandSmiles: String(r?.ligandSmiles || '').slice(0, 512),
            bestScore: Number.isFinite(Number(r?.bestScore)) ? Number(r.bestScore) : null,
            unit: typeof r?.poses?.[0]?.unit === 'string' ? r.poses[0].unit : (typeof r?.unit === 'string' ? r.unit : null),
        }));

        try {
            const profile = await createDockingProfile({
                workspaceKey: ws.key,
                name,
                proteinSeqHash,
                proteinName: proteinName || proteinSeqHash,
                proteinPdbId: typeof req.body?.proteinPdbId === 'string' ? req.body.proteinPdbId.trim() : null,
                proteinUniprotId: typeof req.body?.proteinUniprotId === 'string' ? req.body.proteinUniprotId.trim() : null,
                ligandCount: ranked.length,
                bestScore: Number.isFinite(Number(topEntry?.bestScore)) ? Number(topEntry.bestScore) : null,
                scoreUnit: topEntry?.poses?.[0]?.unit || topEntry?.unit || null,
                topLigandName: topEntry?.ligandName || topEntry?.ligandSmiles || null,
                engine: topEntry?.engine || null,
                summary,
                payload: {
                    ...payload,
                    screeningResults: ranked,
                },
            });
            res.set('Cache-Control', 'no-store');
            return res.status(201).json({ profile });
        } catch (err) {
            return res.status(400).json({ error: err?.message || 'Unable to save docking profile' });
        }
    });

    app.get('/api/library/profiles/:id', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({ error: 'Docking profiles are disabled in Guest mode', isGuest: true });
        }
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid profile ID' });
        }
        const profile = await getDockingProfile(id, ws.key);
        if (!profile) {
            return res.status(404).json({ error: 'Docking profile not found' });
        }
        let protein = null;
        try {
            if (profile.proteinSeqHash) {
                protein = await getProteinLibraryItemBySeqHash(profile.proteinSeqHash);
            }
        } catch {
            // Non-fatal
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ profile, protein });
    });

    app.patch('/api/library/profiles/:id', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({ error: 'Docking profiles are disabled in Guest mode', isGuest: true });
        }
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid profile ID' });
        }
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > 180) {
            return res.status(400).json({ error: 'Profile name is required (1–180 characters)' });
        }
        const profile = await renameDockingProfile(id, name, ws.key);
        if (!profile) {
            return res.status(404).json({ error: 'Docking profile not found' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ profile });
    });

    app.delete('/api/library/profiles/:id', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({ error: 'Docking profiles are disabled in Guest mode', isGuest: true });
        }
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid profile ID' });
        }
        const deleted = await deleteDockingProfile(id, ws.key);
        if (!deleted) {
            return res.status(404).json({ error: 'Docking profile not found' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json({ deleted: true, id });
    });

    app.get('/api/library/proteins/search', async (req, res) => {
        const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
        if (!q || q.length > 200) {
            return res.status(400).json({ error: 'Please enter a protein name, gene symbol, UniProt ID, or PDB ID' });
        }
        const rawProvider = typeof req.query?.provider === 'string' ? req.query.provider.trim().toLowerCase() : 'uniprot';
        const provider = rawProvider === 'rcsb' || rawProvider === 'auto' ? rawProvider : 'uniprot';
        const humanOnly = req.query?.humanOnly !== '0' && req.query?.humanOnly !== 'false';
        const limit = req.query?.limit ?? 12;

        try {
            const payload = await searchExternalProteins(q, { provider, humanOnly, limit });
            res.set('Cache-Control', 'no-store');
            return res.json(payload);
        } catch (err) {
            return res.status(502).json({
                error: err?.message || 'Unable to search external protein database',
            });
        }
    });

    app.post('/api/library/proteins/import', async (req, res) => {
        try {
            const provider = req.body?.provider === 'rcsb' ? 'rcsb' : 'uniprot';
            const uniprotId = typeof req.body?.uniprotId === 'string' ? req.body.uniprotId.trim() : null;
            const pdbId = typeof req.body?.pdbId === 'string' ? req.body.pdbId.trim() : null;
            const name = typeof req.body?.name === 'string' ? req.body.name.trim() : null;
            const organism = typeof req.body?.organism === 'string' ? req.body.organism.trim() : null;
            const gene = typeof req.body?.gene === 'string' ? req.body.gene.trim() : null;

            if (!uniprotId && !pdbId) {
                return res.status(400).json({ error: 'UniProt ID or PDB ID is required' });
            }

            const protein = await importExternalProtein({
                provider,
                uniprotId,
                pdbId,
                name,
                organism,
                gene,
            });

            let libraryItem = null;
            try {
                libraryItem = await upsertProteinLibrary(protein);
            } catch {
                // Non-fatal
            }

            res.set('Cache-Control', 'no-store');
            return res.json({ protein, libraryItem });
        } catch (err) {
            return res.status(400).json({
                error: err?.message || 'Unable to import protein from external database',
            });
        }
    });

    app.get('/api/library/proteins/:id', async (req, res) => {
        const raw = String(req.params.id || '').trim();
        let protein = null;

        if (/^\d+$/.test(raw)) {
            protein = await getProteinLibraryItem(Number.parseInt(raw, 10));
        } else if (/^[a-f0-9]{12,64}$/i.test(raw)) {
            protein = await getProteinLibraryItemBySeqHash(raw);
        } else {
            return res.status(400).json({ error: 'Invalid protein library ID' });
        }

        if (!protein) {
            return res.status(404).json({ error: 'Protein not found in library' });
        }

        res.set('Cache-Control', 'no-store');
        return res.json(protein);
    });

    app.delete('/api/library/proteins/:id', async (req, res) => {
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid protein library ID' });
        }

        const deleted = await deleteProteinLibraryItem(id);
        if (!deleted) {
            return res.status(404).json({ error: 'Protein not found in library' });
        }

        res.set('Cache-Control', 'no-store');
        return res.json({ deleted: true, id });
    });

    // --- Search History REST API (MariaDB / MySQL — Passphrase-isolated; Disabled in Guest Mode) ---

    app.get('/api/history', async (req, res) => {
        const ws = getRequestWorkspace(req);
        const limit = req.query.limit ?? 50;
        const items = ws.isGuest ? [] : await listHistory(limit, ws.key);
        res.set('Cache-Control', 'no-store');
        res.json({ items, isGuest: ws.isGuest });
    });

    app.post('/api/history', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            res.set('Cache-Control', 'no-store');
            return res.json({ item: null, saved: false, isGuest: true });
        }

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

        const item = await upsertHistory({
            smiles: rawSmiles,
            iupacName,
            name,
            formula,
            molecularWeight,
            workspaceKey: ws.key,
        });

        res.set('Cache-Control', 'no-store');
        return res.json({ item, saved: true, isGuest: false });
    });

    app.delete('/api/history', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({ error: 'Molecule history is disabled in Guest mode', isGuest: true });
        }
        const deletedCount = await clearAllHistory(ws.key);
        res.set('Cache-Control', 'no-store');
        res.json({ cleared: true, deletedCount });
    });

    app.delete('/api/history/:id', async (req, res) => {
        const ws = getRequestWorkspace(req);
        if (ws.isGuest) {
            return res.status(403).json({ error: 'Molecule history is disabled in Guest mode', isGuest: true });
        }
        const id = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(id) || String(id) !== req.params.id) {
            return res.status(400).json({ error: 'Invalid history ID' });
        }

        const deleted = await deleteHistoryItem(id, ws.key);
        if (!deleted) {
            return res.status(404).json({ error: 'History item not found' });
        }

        res.set('Cache-Control', 'no-store');
        return res.json({ deleted: true, id });
    });

    // --- Share Short Link REST API (MariaDB content-hash deduplicated + 90-day LRU TTL) ---

    function sanitizeSharedStateInput(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const VALID_TABS = new Set(['docking', 'summary', 'sequence']);
        const VALID_MODES = new Set(['ball-and-stick', 'space-filling', 'stick']);
        const VALID_COLORS = new Set(['spectrum', 'plddt', 'secondary']);

        const view = raw.view === 'protein' && raw.protein ? 'protein' : 'molecule';
        const out = { view };

        if (view === 'protein') {
            const protein = String(raw.protein || '').trim().slice(0, 80);
            if (!protein) return null;
            out.protein = protein;
            if (VALID_TABS.has(raw.tab) && raw.tab !== 'docking') out.tab = raw.tab;
            if (VALID_COLORS.has(raw.color) && raw.color !== 'spectrum') out.color = raw.color;
            if (typeof raw.dock === 'string' && raw.dock.trim()) {
                out.dock = raw.dock.trim().slice(0, 1024);
                if (typeof raw.dockName === 'string' && raw.dockName.trim() && raw.dockName.trim() !== out.dock) {
                    out.dockName = raw.dockName.trim().slice(0, 240);
                }
                const p = Number.parseInt(raw.pose, 10);
                if (Number.isInteger(p) && p > 1 && p <= 50) out.pose = p;
                if (VALID_MODES.has(raw.ligandMode) && raw.ligandMode !== 'ball-and-stick') {
                    out.ligandMode = raw.ligandMode;
                }
            }
            if (Array.isArray(raw.screening) && raw.screening.length > 0) {
                const seen = new Set();
                const list = [];
                for (const item of raw.screening.slice(0, 20)) {
                    const smi = String(item?.smiles || item?.ligandSmiles || '').trim().slice(0, 1024);
                    if (!smi || seen.has(smi)) continue;
                    seen.add(smi);
                    const nm = String(item?.name || item?.ligandName || '').trim().slice(0, 240);
                    list.push(nm && nm !== smi ? { smiles: smi, name: nm } : { smiles: smi });
                }
                if (list.length > 0) out.screening = list;
            }
        } else {
            const smiles = String(raw.smiles || '').trim().slice(0, 1024);
            if (!smiles) return null;
            out.smiles = smiles;
            if (typeof raw.name === 'string' && raw.name.trim() && raw.name.trim() !== smiles) {
                out.name = raw.name.trim().slice(0, 240);
            }
            if (raw.showHydrogens === false) out.showHydrogens = false;
        }

        if (VALID_MODES.has(raw.mode) && raw.mode !== 'ball-and-stick') out.mode = raw.mode;
        if (raw.showLabels === true) out.showLabels = true;
        return out;
    }

    app.post('/api/share', async (req, res) => {
        const cleanState = sanitizeSharedStateInput(req.body?.state || req.body);
        if (!cleanState) {
            return res.status(400).json({ error: 'A valid molecule or protein state is required to share' });
        }
        try {
            const { shortId } = await createOrGetSharedState(cleanState);
            const pathStr = `/?s=${shortId}`;
            res.set('Cache-Control', 'no-store');
            return res.status(201).json({ shortId, path: pathStr });
        } catch (err) {
            return res.status(400).json({ error: err?.message || 'Unable to create short share link' });
        }
    });

    app.get('/api/share/:shortId', async (req, res) => {
        const shortId = String(req.params.shortId || '').trim();
        if (!/^[a-zA-Z0-9_-]{6,16}$/.test(shortId)) {
            return res.status(400).json({ error: 'Invalid short link ID' });
        }
        const record = await getSharedState(shortId);
        if (!record) {
            return res.status(404).json({ error: 'Shared link not found or expired' });
        }
        res.set('Cache-Control', 'no-store');
        return res.json(record);
    });

    // Global API error handler (malformed JSON & unexpected DB errors)
    app.use((err, req, res, next) => {
        if (err?.type === 'entity.parse.failed') {
            return res.status(400).json({ error: 'Invalid JSON payload' });
        }
        if (req.path?.startsWith('/api/')) {
            console.error(`[API Error] ${req.method} ${req.path}:`, err?.message || err);
            return res.status(500).json({ error: err?.message || 'Internal server error' });
        }
        return next(err);
    });

    return app;
}

const isDirectRun = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
const isPm2Target = Boolean(process.env.pm_exec_path) && path.resolve(process.env.pm_exec_path) === __filename;
const isMainModule = isDirectRun || isPm2Target;
if (isMainModule) {
    loadDotEnv();
    const HOST = (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1';
    const parsedPort = Number.parseInt(process.env.PORT || '', 10);
    const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;

    try {
        const { migrations, config } = await initDatabase();
        const appliedNote = migrations.newlyApplied.length > 0
            ? `applied ${migrations.newlyApplied.length} new migration(s)`
            : 'schema up to date';
        console.log(
            `[DB] Connected to MariaDB/MySQL ${config.host}:${config.port}/${config.database} (schema v${migrations.latestVersion}, ${appliedNote})`
        );
        const shareTtlDays = Number.parseInt(process.env.SHARE_TTL_DAYS || '90', 10) || 90;
        pruneStaleSharedStates(shareTtlDays)
            .then((n) => {
                if (n > 0) console.log(`[DB] Pruned ${n} expired shared link(s) older than ${shareTtlDays} days`);
            })
            .catch(() => {});
        const pruneInterval = setInterval(() => {
            pruneStaleSharedStates(shareTtlDays).catch(() => {});
        }, 6 * 60 * 60 * 1000);
        if (typeof pruneInterval.unref === 'function') pruneInterval.unref();
    } catch (err) {
        console.error('[DB] Failed to initialize MariaDB/MySQL or run migrations:', err?.message || err);
        process.exit(1);
    }

    const app = createApp();
    app.listen(PORT, HOST, (err) => {
        if (err) {
            console.error(`Failed to start server on ${HOST}:${PORT}:`, err.message);
            process.exit(1);
        }
        console.log(`Pentamine Express+EJS server running at http://${HOST}:${PORT}`);
    });
}
