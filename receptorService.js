/**
 * receptorService.js
 * Fetches and aggregates human receptor binding affinity (Ki, Kd, IC50, EC50, pChEMBL)
 * using PubChem (SMILES -> InChIKey / CID) and ChEMBL REST API (InChIKey -> Human Bioactivities),
 * with SQLite caching.
 *
 * Covers the 10 target receptor groups:
 *   D1, D2, 5-HT1A, 5-HT2A, Glutamate, GABA-A, nAChR, mAChR, Adrenergic, Histamine (H1)
 */

import { getReceptorCache, saveReceptorCache } from './db.js';

const REQUEST_TIMEOUT_MS = 15000;

/**
 * Curated mapping of the 10 human receptor panels to ChEMBL target IDs and name patterns.
 */
export const RECEPTOR_PANELS = [
    {
        id: 'D1',
        label: 'Dopamine D1',
        shortLabel: 'D1',
        family: 'Dopaminergic',
        targets: {
            CHEMBL2056: 'D1',
        },
        namePattern: /dopamine\s+d1\b/i,
    },
    {
        id: 'D2',
        label: 'Dopamine D2',
        shortLabel: 'D2',
        family: 'Dopaminergic',
        targets: {
            CHEMBL217: 'D2',
        },
        namePattern: /dopamine\s+d2\b/i,
    },
    {
        id: '5-HT1A',
        label: 'Serotonin 5-HT1A',
        shortLabel: '5-HT1A',
        family: 'Serotonergic',
        targets: {
            CHEMBL214: '5-HT1A',
        },
        namePattern: /5-ht1a\b|serotonin\s+1a\b/i,
    },
    {
        id: '5-HT2A',
        label: 'Serotonin 5-HT2A',
        shortLabel: '5-HT2A',
        family: 'Serotonergic',
        targets: {
            CHEMBL224: '5-HT2A',
        },
        namePattern: /5-ht2a\b|serotonin\s+2a\b/i,
    },
    {
        id: 'Glutamate',
        label: 'Glutamate',
        shortLabel: 'Glutamate',
        family: 'NMDA / AMPA / mGluR',
        targets: {
            CHEMBL1907601: 'NMDA',
            CHEMBL2094124: 'NMDA',
            CHEMBL1907599: 'NMDA (NR1/2B)',
            CHEMBL2094132: 'NMDA (NR1/2A)',
            CHEMBL2014: 'NMDA (NR2B)',
            CHEMBL1994: 'NMDA (NR2A)',
            CHEMBL2111389: 'NMDA',
            CHEMBL2096675: 'AMPA',
            CHEMBL4029: 'AMPA (GluA2)',
            CHEMBL2095179: 'AMPA',
            CHEMBL2363063: 'AMPA (GluA1)',
            CHEMBL3563: 'Kainate',
            CHEMBL4527: 'Kainate',
            CHEMBL3772: 'mGluR1',
            CHEMBL5137: 'mGluR2',
            CHEMBL2888: 'mGluR3',
            CHEMBL2409: 'mGluR4',
            CHEMBL3227: 'mGluR5',
            CHEMBL3072: 'mGluR6',
            CHEMBL2563: 'mGluR7',
            CHEMBL2638: 'mGluR8',
        },
        namePattern: /\bglutamate\b|\bnmda\b|\bampa\b|\bkainate\b|metabotropic glutamate/i,
    },
    {
        id: 'GABA-A',
        label: 'GABA-A',
        shortLabel: 'GABA-A',
        family: 'GABAergic',
        targets: {
            CHEMBL2093872: 'GABA-A',
            CHEMBL2095172: 'α1β2γ2',
            CHEMBL2095173: 'α2β2γ2',
            CHEMBL2095174: 'α3β2γ2',
            CHEMBL2095175: 'α5β2γ2',
            CHEMBL2094133: 'α1β3γ2',
            CHEMBL2094134: 'α2β3γ2',
            CHEMBL2094135: 'α3β3γ2',
            CHEMBL2094136: 'α5β3γ2',
            CHEMBL2093864: 'GABA-A (BZD)',
            CHEMBL1907607: 'GABA-A',
        },
        namePattern: /\bgaba-a\b|gamma-aminobutyric acid receptor subunit (alpha|beta|gamma|delta)/i,
    },
    {
        id: 'nAChR',
        label: 'nAChR',
        shortLabel: 'nAChR',
        family: 'Nicotinic Cholinergic',
        targets: {
            CHEMBL1907589: 'α4β2',
            CHEMBL2492: 'α7',
            CHEMBL1907594: 'α3β4',
            CHEMBL2095200: 'α4β4',
            CHEMBL2095201: 'α3β2',
            CHEMBL2095202: 'α6β2',
            CHEMBL2111367: 'Muscle nAChR',
            CHEMBL3196: 'α4',
        },
        namePattern: /nicotinic acetylcholine|neuronal acetylcholine receptor/i,
    },
    {
        id: 'mAChR',
        label: 'mAChR',
        shortLabel: 'mAChR',
        family: 'Muscarinic (M1–M5)',
        targets: {
            CHEMBL216: 'M1',
            CHEMBL211: 'M2',
            CHEMBL245: 'M3',
            CHEMBL1821: 'M4',
            CHEMBL2035: 'M5',
            CHEMBL2094109: 'mAChR',
        },
        namePattern: /muscarinic acetylcholine/i,
    },
    {
        id: 'Adrenergic',
        label: 'Adrenergic',
        shortLabel: 'Adrenergic',
        family: 'α1 / α2 / β1–β3',
        targets: {
            CHEMBL229: 'α1A',
            CHEMBL232: 'α1B',
            CHEMBL223: 'α1D',
            CHEMBL1867: 'α2A',
            CHEMBL1942: 'α2B',
            CHEMBL1916: 'α2C',
            CHEMBL213: 'β1',
            CHEMBL210: 'β2',
            CHEMBL246: 'β3',
        },
        namePattern: /adrenergic receptor/i,
    },
    {
        id: 'H1',
        label: 'Histamine H1',
        shortLabel: 'H1',
        family: 'Histaminergic',
        targets: {
            CHEMBL231: 'H1',
        },
        namePattern: /histamine\s+h1\b/i,
    },
];

// Fast reverse lookup: target_chembl_id -> { panelId, subtypeLabel }
const TARGET_ID_MAP = new Map();
const ALL_TARGET_IDS = [];
for (const panel of RECEPTOR_PANELS) {
    for (const [tid, subtypeLabel] of Object.entries(panel.targets)) {
        TARGET_ID_MAP.set(tid, { panelId: panel.id, subtypeLabel });
        ALL_TARGET_IDS.push(tid);
    }
}

const TYPE_PRIORITY = { Ki: 1, Kd: 2, IC50: 3, EC50: 4 };

function median(values) {
    if (!values || values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
}

function classifyPotency(nM, isInactiveBound = false) {
    if (isInactiveBound || nM === null || !Number.isFinite(nM)) {
        return { tier: 'inactive', label: 'Weak / Inactive', labelTh: 'จับอ่อน / ไม่จับ', barPercent: 8 };
    }
    const pValue = 9 - Math.log10(Math.max(nM, 0.01));
    // Map pChEMBL 4.0 -> 10.0 to 8% -> 100%
    const barPercent = Math.max(8, Math.min(100, Math.round(((pValue - 4.0) / 6.0) * 92 + 8)));

    if (nM < 10) return { tier: 'very-high', label: 'Very High', labelTh: 'สูงมาก', barPercent };
    if (nM < 100) return { tier: 'high', label: 'High', labelTh: 'สูง', barPercent };
    if (nM < 1000) return { tier: 'moderate', label: 'Moderate', labelTh: 'ปานกลาง', barPercent };
    if (nM < 10000) return { tier: 'low', label: 'Low', labelTh: 'ต่ำ', barPercent };
    return { tier: 'inactive', label: 'Weak', labelTh: 'อ่อนมาก', barPercent };
}

function extractSubtypeLabel(panel, targetId, targetPrefName) {
    const mapped = TARGET_ID_MAP.get(targetId);
    if (mapped && mapped.panelId === panel.id) {
        return mapped.subtypeLabel;
    }
    const name = targetPrefName || '';
    if (panel.id === 'Adrenergic') {
        const m = name.match(/(alpha|beta)[-\s]?(\d[a-d]?)/i);
        if (m) return `${m[1].toLowerCase() === 'alpha' ? 'α' : 'β'}${m[2].toUpperCase()}`;
    }
    if (panel.id === 'mAChR') {
        const m = name.match(/\bM([1-5])\b/i);
        if (m) return `M${m[1]}`;
    }
    if (panel.id === 'Glutamate') {
        if (/mglur\s*\d|metabotropic glutamate receptor\s*\d/i.test(name)) {
            const num = name.match(/(\d)/)?.[1];
            return num ? `mGluR${num}` : 'mGluR';
        }
        if (/nmda/i.test(name)) return 'NMDA';
        if (/ampa/i.test(name)) return 'AMPA';
        if (/kainate/i.test(name)) return 'Kainate';
    }
    return panel.shortLabel;
}

/**
 * Classifies a ChEMBL bioactivity record into one of the 10 receptor panels.
 */
function matchActivityToPanel(act) {
    const tid = act.target_chembl_id;
    if (tid && TARGET_ID_MAP.has(tid)) {
        const { panelId, subtypeLabel } = TARGET_ID_MAP.get(tid);
        return { panelId, subtypeLabel };
    }
    const prefName = act.target_pref_name || '';
    for (const panel of RECEPTOR_PANELS) {
        if (panel.namePattern.test(prefName)) {
            return {
                panelId: panel.id,
                subtypeLabel: extractSubtypeLabel(panel, tid, prefName),
            };
        }
    }
    return null;
}

/**
 * Aggregates raw ChEMBL activity rows into the 10 structured receptor panel summaries.
 * Exported separately so it can be thoroughly unit-tested offline.
 */
export function aggregateReceptorActivities(activities = []) {
    const buckets = new Map();
    for (const panel of RECEPTOR_PANELS) {
        buckets.set(panel.id, {
            panel,
            exactBySubtype: new Map(), // subtype -> [{ type, valueNm, pChEMBL }]
            boundBySubtype: new Map(), // subtype -> [{ type, relation, valueNm }]
            totalCount: 0,
        });
    }

    for (const act of activities) {
        const stdType = act.standard_type;
        if (!TYPE_PRIORITY[stdType]) continue;

        const val = Number.parseFloat(act.standard_value);
        if (!Number.isFinite(val) || val <= 0) continue;

        // Normalize units to nM (ChEMBL standard_units is almost always 'nM', handle uM/pM if present)
        const units = (act.standard_units || 'nM').trim();
        let valueNm = val;
        if (units === 'uM' || units === 'µM') valueNm = val * 1000;
        else if (units === 'mM') valueNm = val * 1e6;
        else if (units === 'pM') valueNm = val / 1000;
        else if (units !== 'nM') continue;

        const matched = matchActivityToPanel(act);
        if (!matched) continue;

        const bucket = buckets.get(matched.panelId);
        const rel = (act.standard_relation || '=').trim();
        const subtype = matched.subtypeLabel;
        bucket.totalCount++;

        if (rel === '=' || rel === '~') {
            const pVal = act.pchembl_value != null && Number.isFinite(Number(act.pchembl_value))
                ? Number(act.pchembl_value)
                : Number((9 - Math.log10(Math.max(valueNm, 0.001))).toFixed(2));
            if (!bucket.exactBySubtype.has(subtype)) bucket.exactBySubtype.set(subtype, []);
            bucket.exactBySubtype.get(subtype).push({ type: stdType, valueNm, pChEMBL: pVal });
        } else if (rel === '>' || rel === '>=') {
            if (!bucket.boundBySubtype.has(subtype)) bucket.boundBySubtype.set(subtype, []);
            bucket.boundBySubtype.get(subtype).push({ type: stdType, relation: rel, valueNm });
        }
    }

    // Build summary for each of the 10 panels
    return RECEPTOR_PANELS.map((panel) => {
        const bucket = buckets.get(panel.id);

        if (bucket.totalCount === 0) {
            return {
                id: panel.id,
                label: panel.label,
                shortLabel: panel.shortLabel,
                family: panel.family,
                hasData: false,
                status: 'no_data',
                primaryType: null,
                relation: null,
                medianNm: null,
                pChEMBL: null,
                measurementCount: 0,
                potency: { tier: 'none', label: 'No Data', labelTh: 'ไม่มีข้อมูล', barPercent: 0 },
                subtypes: [],
            };
        }

        // Summarize each subtype independently
        const subtypeNames = new Set([
            ...bucket.exactBySubtype.keys(),
            ...bucket.boundBySubtype.keys(),
        ]);

        const subtypes = [];
        for (const stName of subtypeNames) {
            const exactRows = bucket.exactBySubtype.get(stName) || [];
            const boundRows = bucket.boundBySubtype.get(stName) || [];

            if (exactRows.length > 0) {
                // Pick highest-priority measurement type available (Ki > Kd > IC50 > EC50)
                const bestType = exactRows
                    .map((r) => r.type)
                    .sort((a, b) => TYPE_PRIORITY[a] - TYPE_PRIORITY[b])[0];
                const ofType = exactRows.filter((r) => r.type === bestType);
                const medNm = median(ofType.map((r) => r.valueNm));
                const medP = median(ofType.map((r) => r.pChEMBL));
                subtypes.push({
                    name: stName,
                    type: bestType,
                    relation: '=',
                    medianNm: Number(medNm.toFixed(medNm < 10 ? 2 : 1)),
                    pChEMBL: Number(medP.toFixed(2)),
                    count: exactRows.length,
                    isInactiveBound: false,
                });
            } else if (boundRows.length > 0) {
                const bestType = boundRows
                    .map((r) => r.type)
                    .sort((a, b) => TYPE_PRIORITY[a] - TYPE_PRIORITY[b])[0];
                const ofType = boundRows.filter((r) => r.type === bestType);
                const maxBound = Math.max(...ofType.map((r) => r.valueNm));
                subtypes.push({
                    name: stName,
                    type: bestType,
                    relation: '>',
                    medianNm: Number(maxBound.toFixed(0)),
                    pChEMBL: null,
                    count: boundRows.length,
                    isInactiveBound: true,
                });
            }
        }

        // Sort subtypes: active exact values first (strongest / lowest nM first), then inactive bounds
        subtypes.sort((a, b) => {
            if (a.isInactiveBound !== b.isInactiveBound) return a.isInactiveBound ? 1 : -1;
            return a.medianNm - b.medianNm;
        });

        const best = subtypes[0];
        const potency = classifyPotency(best.medianNm, best.isInactiveBound);

        return {
            id: panel.id,
            label: panel.label,
            shortLabel: panel.shortLabel,
            family: panel.family,
            hasData: true,
            status: best.isInactiveBound ? 'inactive' : 'active',
            primaryType: best.type,
            relation: best.relation,
            medianNm: best.medianNm,
            pChEMBL: best.pChEMBL,
            bestSubtype: best.name,
            measurementCount: bucket.totalCount,
            potency,
            subtypes: subtypes.slice(0, 6),
        };
    });
}

// --- External API Clients ---

async function lookupPubChemInChIKey(smiles) {
    const url = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/property/InChIKey,CanonicalSMILES/JSON';
    const body = new URLSearchParams({ smiles });

    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const prop = data?.PropertyTable?.Properties?.[0];
    if (!prop) return null;

    return {
        pubchemCid: prop.CID || null,
        inchikey: prop.InChIKey || null,
    };
}

async function lookupChEMBLMolecule({ inchikey, smiles }) {
    const base = 'https://www.ebi.ac.uk/chembl/api/data/molecule.json';

    const tryQuery = async (params) => {
        const res = await fetch(`${base}?${params}`, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const mols = data?.molecules || [];
        return mols.length > 0 ? mols[0] : null;
    };

    let mol = null;

    // 1. Exact InChIKey match
    if (inchikey) {
        mol = await tryQuery(`molecule_structures__standard_inchi_key=${encodeURIComponent(inchikey)}&limit=3`);
    }

    // 2. Connectivity block (first 14 chars of InChIKey — handles stereoisomers & salts)
    if (!mol && inchikey && inchikey.length >= 14) {
        const block = inchikey.slice(0, 14);
        mol = await tryQuery(`molecule_structures__standard_inchi_key__startswith=${encodeURIComponent(block)}&limit=5`);
    }

    // 3. Direct SMILES flexmatch fallback if PubChem didn't return an InChIKey
    if (!mol && smiles) {
        mol = await tryQuery(`molecule_structures__canonical_smiles__flexmatch=${encodeURIComponent(smiles)}&limit=3`);
    }

    if (!mol) return null;

    const chemblId = mol.molecule_chembl_id;
    const parentId = mol.molecule_hierarchy?.parent_chembl_id || null;
    const chemblIds = parentId && parentId !== chemblId ? [chemblId, parentId] : [chemblId];

    return {
        chemblId: parentId || chemblId,
        chemblIds,
        prefName: mol.pref_name || null,
        inchikey: mol.molecule_structures?.standard_inchi_key || inchikey || null,
    };
}

async function fetchChEMBLReceptorActivities(chemblIds) {
    const idsParam = chemblIds.join(',');
    const targetsParam = ALL_TARGET_IDS.join(',');
    const base = 'https://www.ebi.ac.uk/chembl/api/data/activity.json';

    // Targeted query for exact human receptor ChEMBL IDs (fast and never truncated by non-CNS assays)
    const targetedUrl =
        `${base}?molecule_chembl_id__in=${encodeURIComponent(idsParam)}` +
        `&target_chembl_id__in=${encodeURIComponent(targetsParam)}` +
        `&standard_type__in=Ki,Kd,IC50,EC50&limit=1000`;

    const res = await fetch(targetedUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
        throw new Error(`ChEMBL activity HTTP ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data?.activities) ? data.activities : [];
}

/**
 * Main entrypoint: resolves receptor affinity profile for a given SMILES string.
 * Uses SQLite cache unless `forceRefresh` is true.
 */
export async function getReceptorAffinityProfile(rawSmiles, { forceRefresh = false } = {}) {
    const smiles = (rawSmiles || '').trim();
    if (!smiles) {
        throw new Error('SMILES is required');
    }

    // 1. Check database cache
    if (!forceRefresh) {
        const cached = await getReceptorCache(smiles).catch(() => null);
        if (cached) {
            return cached;
        }
    }

    try {
        // 2. SMILES -> InChIKey / CID via PubChem
        let pubchemInfo = null;
        try {
            pubchemInfo = await lookupPubChemInChIKey(smiles);
        } catch {
            // Continue to ChEMBL flexmatch if PubChem fails
        }

        // 3. InChIKey / SMILES -> ChEMBL molecule ID
        const chemblMol = await lookupChEMBLMolecule({
            inchikey: pubchemInfo?.inchikey || null,
            smiles,
        });

        if (!chemblMol) {
            const notFoundPayload = {
                smiles,
                status: 'not_found',
                source: 'ChEMBL',
                inchikey: pubchemInfo?.inchikey || null,
                pubchemCid: pubchemInfo?.pubchemCid || null,
                chemblId: null,
                chemblName: null,
                chemblUrl: null,
                matchedCount: 0,
                receptors: aggregateReceptorActivities([]),
            };
            await saveReceptorCache({
                smiles,
                inchikey: notFoundPayload.inchikey,
                chemblId: null,
                pubchemCid: notFoundPayload.pubchemCid,
                payload: notFoundPayload,
            }).catch(() => {});
            return { ...notFoundPayload, cached: false };
        }

        // 4. Fetch human receptor activities from ChEMBL
        const activities = await fetchChEMBLReceptorActivities(chemblMol.chemblIds);
        const receptors = aggregateReceptorActivities(activities);
        const matchedCount = receptors.filter((r) => r.hasData).length;

        const payload = {
            smiles,
            status: matchedCount > 0 ? 'ok' : 'no_receptor_data',
            source: 'ChEMBL (Homo sapiens)',
            inchikey: chemblMol.inchikey,
            pubchemCid: pubchemInfo?.pubchemCid || null,
            chemblId: chemblMol.chemblId,
            chemblName: chemblMol.prefName,
            chemblUrl: `https://www.ebi.ac.uk/chembl/compound_report_card/${chemblMol.chemblId}/`,
            matchedCount,
            receptors,
        };

        await saveReceptorCache({
            smiles,
            inchikey: payload.inchikey,
            chemblId: payload.chemblId,
            pubchemCid: payload.pubchemCid,
            payload,
        }).catch(() => {});

        return { ...payload, cached: false };
    } catch (err) {
        // Network/timeout failure — do NOT poison SQLite cache
        return {
            smiles,
            status: 'offline',
            source: 'ChEMBL',
            error: 'Unable to connect to PubChem / ChEMBL API right now. Please check your connection and retry.',
            detail: err?.message || String(err),
            inchikey: null,
            pubchemCid: null,
            chemblId: null,
            chemblName: null,
            chemblUrl: null,
            matchedCount: 0,
            receptors: aggregateReceptorActivities([]),
            cached: false,
        };
    }
}
