/**
 * iupacResolver.js
 * Resolves IUPAC (and chemical) names to SMILES using a fast, resilient multi-tier pipeline:
 * 1. Local SQLite cache (instant if previously searched)
 * 2. Built-in offline systematic IUPAC parser (iupacParser.js — instant for curated & standard systematic names)
 * 3. Online PubChem PUG REST + NCI CACTUS/OPSIN (covers millions of complex/stereochemical IUPAC names)
 */

import { findHistoryByQuery } from './db.js';
import { convertIUPACOffline } from './iupacParser.js';

const REQUEST_TIMEOUT_MS = 4500;

async function resolveViaPubChem(name) {
    const encoded = encodeURIComponent(name);
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encoded}/property/IsomericSMILES,CanonicalSMILES,IUPACName/JSON`;

    const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`PubChem HTTP ${res.status}`);

    const data = await res.json();
    const prop = data?.PropertyTable?.Properties?.[0];
    const smiles = prop?.IsomericSMILES || prop?.SMILES || prop?.CanonicalSMILES || prop?.ConnectivitySMILES;
    if (!smiles) throw new Error('No SMILES in PubChem response');

    return {
        smiles: String(smiles).trim(),
        iupacName: prop.IUPACName ? String(prop.IUPACName).trim() : name,
        source: 'PubChem',
    };
}

async function resolveViaCactusOPSIN(name) {
    const encoded = encodeURIComponent(name);
    const url = `https://cactus.nci.nih.gov/chemical/structure/${encoded}/smiles`;

    const res = await fetch(url, {
        headers: { Accept: 'text/plain' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`CACTUS HTTP ${res.status}`);

    const text = (await res.text()).trim();
    if (!text || text.toLowerCase().includes('<html') || text.includes('Page not found')) {
        throw new Error('Invalid CACTUS response');
    }
    const firstLine = text.split(/\r?\n/)[0].trim();
    if (!firstLine) throw new Error('Empty SMILES from CACTUS');

    return {
        smiles: firstLine,
        iupacName: name,
        source: 'OPSIN / CACTUS',
    };
}

/**
 * Resolves an IUPAC name to { smiles, iupacName, query, source }.
 * Returns null if all resolvers fail.
 */
export async function resolveIUPACToSMILES(rawQuery, { workspaceKey = null } = {}) {
    const query = (rawQuery || '').trim();
    if (!query) return null;

    // 1. Check workspace-scoped database history cache first (instant; skipped in Guest mode)
    let cached = null;
    try {
        cached = await findHistoryByQuery(query, workspaceKey);
    } catch {
        // Non-fatal cache miss
    }
    if (cached && cached.smiles) {
        return {
            query,
            smiles: cached.smiles,
            iupacName: cached.iupacName || cached.name || query,
            source: 'Database Cache',
        };
    }

    // 2. Try built-in offline systematic IUPAC parser (instant, works offline)
    const offline = convertIUPACOffline(query);
    if (offline) {
        return {
            query,
            smiles: offline.smiles,
            iupacName: offline.iupacName || query,
            source: 'Local IUPAC Engine',
        };
    }

    // 3. Query PubChem & NCI CACTUS/OPSIN concurrently (fastest valid match wins)
    try {
        const online = await Promise.any([
            resolveViaPubChem(query),
            resolveViaCactusOPSIN(query),
        ]);
        return { query, ...online };
    } catch {
        return null;
    }
}
