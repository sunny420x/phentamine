/**
 * urlState.js
 * URL state serializer, parser, and deflate-raw + Base64URL codec for Pentamine.
 *
 * Supports 3 seamless URL formats (100% backward-compatible):
 *  1. Short Share Link (`?s=<8-char-id>`) -> resolved via MariaDB GET /api/share/:id
 *  2. Compressed Stateless Link (`?z=<deflate-raw-base64url>`) -> zero DB rows, 40-60% shorter
 *  3. Readable Query Params (`?protein=...&dock=...&screen=...` or `?smiles=...`)
 */

const VALID_TABS = new Set(['docking', 'summary', 'sequence']);
const VALID_MODES = new Set(['ball-and-stick', 'space-filling', 'stick']);
const VALID_COLORS = new Set(['spectrum', 'plddt', 'secondary']);

export const DEFAULT_STUDIO_TITLE = 'Pentamine — Online Molecular Docking Studio';
export const TITLE_BRAND_SUFFIX = 'Pentamine Online Docking';

/**
 * Formats the browser <title> and OpenGraph og:title consistently on both server (SSR) and client:
 * - Default landing: "Pentamine — Online Molecular Docking Studio"
 * - 3D molecule view: "<IUPAC or SMILES> — Pentamine Online Docking"
 * - Docking (starting/active/shared): "<IUPAC or SMILES> & <Protein> — Pentamine Online Docking"
 * - Protein-only view: "<Protein> — Pentamine Online Docking"
 */
export function formatStudioPageTitle({
    view = 'default',
    moleculeLabel = '',
    proteinLabel = '',
    ligandLabel = '',
} = {}) {
    const clean = (v) => String(v || '').replace(/\s+/g, ' ').trim();
    const lig = clean(ligandLabel);
    const prot = clean(proteinLabel);
    const mol = clean(moleculeLabel);

    if (view === 'protein') {
        if (lig && prot) return `${lig} & ${prot} — ${TITLE_BRAND_SUFFIX}`;
        if (prot) return `${prot} — ${TITLE_BRAND_SUFFIX}`;
        if (lig) return `${lig} — ${TITLE_BRAND_SUFFIX}`;
        return DEFAULT_STUDIO_TITLE;
    }
    if (view === 'molecule' && mol) {
        return `${mol} — ${TITLE_BRAND_SUFFIX}`;
    }
    return DEFAULT_STUDIO_TITLE;
}

// --- Base64URL & deflate-raw helpers (works in modern browsers & Node 18+) ---

function bytesToBase64Url(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url) {
    let b64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function readStreamBytes(stream) {
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
            chunks.push(value);
            total += value.byteLength;
        }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
    }
    return merged;
}

async function deflateRawBytes(inputBytes) {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(inputBytes);
    writer.close();
    return readStreamBytes(cs.readable);
}

async function inflateRawBytes(compressedBytes) {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    return readStreamBytes(ds.readable);
}

// --- Compact Canonical State Packing ---

function packStateObject(state = {}) {
    const out = {};
    if (state.view === 'protein' && state.protein) {
        out.p = String(state.protein).trim();
        if (state.tab && VALID_TABS.has(state.tab) && state.tab !== 'docking') out.t = state.tab;
        if (state.color && VALID_COLORS.has(state.color) && state.color !== 'spectrum') out.c = state.color;
        if (state.dock) {
            out.d = String(state.dock).trim();
            if (state.dockName && String(state.dockName).trim() !== out.d) {
                out.dn = String(state.dockName).trim();
            }
            const poseNum = Number.parseInt(state.pose, 10);
            if (Number.isInteger(poseNum) && poseNum > 1) out.po = poseNum;
            if (state.ligandMode && VALID_MODES.has(state.ligandMode) && state.ligandMode !== 'ball-and-stick') {
                out.lm = state.ligandMode;
            }
        }
        if (Array.isArray(state.screening) && state.screening.length > 0) {
            const seen = new Set();
            const sc = [];
            for (const entry of state.screening.slice(0, 20)) {
                const smi = String(entry?.smiles || entry?.ligandSmiles || '').trim();
                if (!smi || seen.has(smi)) continue;
                seen.add(smi);
                const nm = String(entry?.name || entry?.ligandName || '').trim();
                sc.push(nm && nm !== smi ? [smi, nm] : smi);
            }
            if (sc.length > 0) out.sc = sc;
        }
    } else if (state.smiles) {
        out.sm = String(state.smiles).trim();
        if (state.name && state.name !== state.smiles) out.n = String(state.name).trim();
        if (state.showHydrogens === false) out.h = 0;
    }

    if (state.mode && VALID_MODES.has(state.mode) && state.mode !== 'ball-and-stick') out.m = state.mode;
    if (state.showLabels === true) out.lb = 1;
    return out;
}

export function normalizeAppState(raw = {}) {
    if (!raw || typeof raw !== 'object') {
        return parseAppStateFromSearch('');
    }
    const protein = String(raw.protein ?? raw.p ?? '').trim() || null;
    const smiles = String(raw.smiles ?? raw.sm ?? '').trim() || null;
    const mol = String(raw.mol ?? '').trim() || null;
    const name = String(raw.name ?? raw.n ?? '').trim() || null;
    const rawTab = String(raw.tab ?? raw.t ?? 'docking').trim().toLowerCase();
    const tab = VALID_TABS.has(rawTab) ? rawTab : 'docking';
    const rawMode = String(raw.mode ?? raw.m ?? 'ball-and-stick').trim().toLowerCase();
    const mode = VALID_MODES.has(rawMode) ? rawMode : 'ball-and-stick';
    const rawLigMode = String(raw.ligandMode ?? raw.lm ?? 'ball-and-stick').trim().toLowerCase();
    const ligandMode = VALID_MODES.has(rawLigMode) ? rawLigMode : 'ball-and-stick';
    const rawColor = String(raw.color ?? raw.c ?? '').trim().toLowerCase();
    const color = VALID_COLORS.has(rawColor) ? rawColor : null;
    const dock = String(raw.dock ?? raw.d ?? '').trim() || null;
    const dockName = String(raw.dockName ?? raw.dn ?? '').trim() || null;
    const rawPose = Number.parseInt(raw.pose ?? raw.po ?? '1', 10);
    const pose = Number.isInteger(rawPose) && rawPose >= 1 ? rawPose : 1;

    const rawScreens = Array.isArray(raw.screening) ? raw.screening : (Array.isArray(raw.sc) ? raw.sc : []);
    const screening = [];
    const seen = new Set();
    for (const item of rawScreens.slice(0, 20)) {
        let ligSmiles = '';
        let ligName = '';
        if (typeof item === 'string') {
            const pipeIdx = item.indexOf('|');
            ligSmiles = (pipeIdx >= 0 ? item.slice(0, pipeIdx) : item).trim();
            ligName = (pipeIdx >= 0 ? item.slice(pipeIdx + 1) : '').trim();
        } else if (Array.isArray(item)) {
            ligSmiles = String(item[0] || '').trim();
            ligName = String(item[1] || '').trim();
        } else if (item && typeof item === 'object') {
            ligSmiles = String(item.smiles || item.ligandSmiles || '').trim();
            ligName = String(item.name || item.ligandName || '').trim();
        }
        if (!ligSmiles || seen.has(ligSmiles)) continue;
        seen.add(ligSmiles);
        screening.push({ smiles: ligSmiles, ligandName: ligName || ligSmiles });
    }

    const showHydrogens = raw.showHydrogens === false || raw.h === 0 || raw.h === '0' ? false : true;
    const showLabels = raw.showLabels === true || raw.lb === 1 || raw.lb === '1';
    const hasState = Boolean(protein || smiles || mol);

    return {
        hasState,
        view: protein ? 'protein' : 'molecule',
        protein,
        smiles,
        mol,
        name,
        tab,
        mode,
        ligandMode,
        color,
        dock,
        dockName,
        pose,
        screening,
        showHydrogens,
        showLabels,
    };
}

/**
 * Compresses an app state object using native `deflate-raw` + Base64URL.
 * Prefix `1` = deflate-raw compressed; prefix `0` = raw UTF-8 fallback.
 */
export async function compressStateToToken(state) {
    const packed = packStateObject(state);
    if (Object.keys(packed).length === 0) return '';
    const utf8 = new TextEncoder().encode(JSON.stringify(packed));
    if (typeof CompressionStream === 'function') {
        try {
            const compressed = await deflateRawBytes(utf8);
            if (compressed.byteLength < utf8.byteLength) {
                return `1${bytesToBase64Url(compressed)}`;
            }
        } catch {
            // Fall through to uncompressed base64url
        }
    }
    return `0${bytesToBase64Url(utf8)}`;
}

/**
 * Decompresses a `?z=` or `?backto=` deflate-raw/Base64URL token back into a normalized app state.
 */
export async function decompressTokenToState(token) {
    const clean = String(token || '').trim();
    if (!clean || clean.length < 2) return null;
    const version = clean[0];
    const body = clean.slice(1);
    try {
        const rawBytes = base64UrlToBytes(body);
        let jsonBytes = rawBytes;
        if (version === '1') {
            if (typeof DecompressionStream !== 'function') return null;
            jsonBytes = await inflateRawBytes(rawBytes);
        } else if (version !== '0') {
            return null;
        }
        const parsed = JSON.parse(new TextDecoder().decode(jsonBytes));
        return normalizeAppState(parsed);
    } catch {
        return null;
    }
}

export function serializeAppStateToParams(state = {}) {
    const params = new URLSearchParams();

    if (state.view === 'protein' && state.protein) {
        params.set('protein', String(state.protein));
        if (state.tab && VALID_TABS.has(state.tab) && state.tab !== 'docking') {
            params.set('tab', state.tab);
        }
        if (state.color && VALID_COLORS.has(state.color) && state.color !== 'spectrum') {
            params.set('color', state.color);
        }
        if (state.dock) {
            params.set('dock', String(state.dock));
            if (state.dockName && String(state.dockName).trim() !== String(state.dock).trim()) {
                params.set('dn', String(state.dockName).trim());
            }
            const poseNum = Number.parseInt(state.pose, 10);
            if (Number.isInteger(poseNum) && poseNum > 1) {
                params.set('pose', String(poseNum));
            }
            if (state.ligandMode && VALID_MODES.has(state.ligandMode) && state.ligandMode !== 'ball-and-stick') {
                params.set('lmode', state.ligandMode);
            }
        }
        if (Array.isArray(state.screening) && state.screening.length > 0) {
            const seen = new Set();
            for (const entry of state.screening.slice(0, 20)) {
                const smiles = String(entry?.smiles || entry?.ligandSmiles || '').trim();
                if (!smiles || seen.has(smiles)) continue;
                seen.add(smiles);
                const name = String(entry?.name || entry?.ligandName || '').trim();
                const encoded = name && name !== smiles ? `${smiles}|${name}` : smiles;
                params.append('screen', encoded);
            }
        }
    } else if (state.smiles) {
        params.set('smiles', String(state.smiles));
        if (state.name && state.name !== state.smiles) {
            params.set('name', String(state.name));
        }
        if (state.showHydrogens === false) {
            params.set('h', '0');
        }
    }

    if (state.mode && VALID_MODES.has(state.mode) && state.mode !== 'ball-and-stick') {
        params.set('mode', state.mode);
    }
    if (state.showLabels === true) {
        params.set('labels', '1');
    }

    return params;
}

/**
 * Produces the shortest clean query string for `state`:
 * - Keeps human-readable params when short (<= 110 chars)
 * - Automatically compresses with `deflate-raw` + Base64URL (`?z=...`) when longer and strictly shorter!
 */
export async function serializeStateToSmartSearch(state = {}) {
    const plainQs = serializeAppStateToParams(state).toString();
    if (!plainQs) return '';
    if (plainQs.length <= 110) return `?${plainQs}`;

    const token = await compressStateToToken(state);
    const compressedQs = token ? `z=${token}` : '';
    if (compressedQs && compressedQs.length < plainQs.length) {
        return `?${compressedQs}`;
    }
    return `?${plainQs}`;
}

export function parseAppStateFromSearch(searchStr = '') {
    const params = new URLSearchParams(searchStr || '');
    const protein = (params.get('protein') || '').trim() || null;
    const smiles = (params.get('smiles') || '').trim() || null;
    const mol = (params.get('mol') || '').trim() || null;
    const name = (params.get('name') || '').trim() || null;
    const rawTab = (params.get('tab') || '').trim().toLowerCase();
    const tab = VALID_TABS.has(rawTab) ? rawTab : 'docking';
    const rawMode = (params.get('mode') || '').trim().toLowerCase();
    const mode = VALID_MODES.has(rawMode) ? rawMode : 'ball-and-stick';
    const rawLigMode = (params.get('lmode') || '').trim().toLowerCase();
    const ligandMode = VALID_MODES.has(rawLigMode) ? rawLigMode : 'ball-and-stick';
    const rawColor = (params.get('color') || '').trim().toLowerCase();
    const color = VALID_COLORS.has(rawColor) ? rawColor : null;
    const dock = (params.get('dock') || '').trim() || null;
    const dockName = (params.get('dn') || params.get('dockName') || '').trim() || null;
    const rawPose = Number.parseInt(params.get('pose') || '1', 10);
    const pose = Number.isInteger(rawPose) && rawPose >= 1 ? rawPose : 1;

    const rawScreens = params.getAll('screen');
    const screening = [];
    const seen = new Set();
    for (const token of rawScreens.slice(0, 20)) {
        const clean = String(token || '').trim();
        if (!clean) continue;
        const pipeIdx = clean.indexOf('|');
        const ligSmiles = (pipeIdx >= 0 ? clean.slice(0, pipeIdx) : clean).trim();
        const ligName = (pipeIdx >= 0 ? clean.slice(pipeIdx + 1) : '').trim() || ligSmiles;
        if (!ligSmiles || seen.has(ligSmiles)) continue;
        seen.add(ligSmiles);
        screening.push({ smiles: ligSmiles, ligandName: ligName });
    }

    const showHydrogens = params.get('h') !== '0';
    const showLabels = params.get('labels') === '1';
    const hasState = Boolean(protein || smiles || mol);

    return {
        hasState,
        view: protein ? 'protein' : 'molecule',
        protein,
        smiles,
        mol,
        name,
        tab,
        mode,
        ligandMode,
        color,
        dock,
        dockName,
        pose,
        screening,
        showHydrogens,
        showLabels,
    };
}

/**
 * Resolves ANY URL search string (`?s=<shortId>`, `?z=<deflate-raw>`, or plain params)
 * into a unified normalized app state object.
 */
export async function resolveAppStateFromSearch(searchStr = '') {
    const params = new URLSearchParams(searchStr || '');

    // 1. Short Share Link (`?s=<shortId>`) resolved via MariaDB
    const shortId = (params.get('s') || '').trim();
    if (shortId && /^[a-zA-Z0-9_-]{6,16}$/.test(shortId)) {
        try {
            const res = await fetch(`/api/share/${encodeURIComponent(shortId)}`, { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                if (data?.state) {
                    return normalizeAppState(data.state);
                }
            }
        } catch (err) {
            console.warn('Unable to resolve short share link:', err);
        }
    }

    // 2. Stateless `deflate-raw` + Base64URL (`?z=<token>`)
    const zToken = (params.get('z') || '').trim();
    if (zToken) {
        const decoded = await decompressTokenToState(zToken);
        if (decoded && decoded.hasState) {
            return decoded;
        }
    }

    // 3. Plain readable query parameters
    return parseAppStateFromSearch(searchStr);
}

/**
 * Decodes a `/draw` `backto` parameter whether it was encoded as a `deflate-raw` token
 * or as a legacy plain query string (`protein=...&dock=...`).
 */
export async function decodeBacktoParam(rawBackto = '') {
    const clean = String(rawBackto || '').trim().replace(/^\?/, '');
    if (!clean) return null;
    if (clean.includes('=')) {
        const parsed = parseAppStateFromSearch(`?${clean}`);
        return parsed.hasState ? parsed : null;
    }
    const decoded = await decompressTokenToState(clean);
    return decoded && decoded.hasState ? decoded : null;
}
