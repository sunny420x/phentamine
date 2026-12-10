/**
 * geminiService.js
 * Loads GEMINI_API_KEY from .env, constructs structured scientific prompts from
 * Molecular Docking pocket interactions, and calls the Gemini REST API.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENV_PATH = path.join(__dirname, '.env');

const REQUEST_TIMEOUT_MS = 35000;

export const GEMINI_MODELS = [
    {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite',
        description: 'Latest fast & lightweight reasoning',
    },
    {
        id: 'gemini-2.5-pro',
        label: 'Gemini 2.5 Pro',
        description: 'Deep pharmacological & structural analysis',
    },
    {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        description: 'Balanced structural reasoning',
    },
    {
        id: 'gemini-2.5-flash-lite',
        label: 'Gemini 2.5 Flash-Lite',
        description: 'Low-latency summary',
    },
];

const MODEL_ID_REGEX = /^gemini-[a-z0-9.\-]+$/i;

let cachedLiveModels = null;
let cachedLiveModelsAt = 0;
const LIVE_MODELS_TTL_MS = 10 * 60 * 1000;

/**
 * Lightweight zero-dependency .env file loader (reads current .env without overriding explicit process.env).
 */
export function loadDotEnv(envFilePath = ENV_PATH) {
    if (!fs.existsSync(envFilePath)) return {};
    const parsed = {};
    const content = fs.readFileSync(envFilePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        parsed[key] = val;
        if (process.env[key] === undefined || process.env[key] === '') {
            process.env[key] = val;
        }
    }
    return parsed;
}

// Load .env on module import
loadDotEnv();

export function getGeminiApiKey() {
    // Re-read .env if key wasn't loaded at startup (allows pasting key without restarting)
    if (!process.env.GEMINI_API_KEY) {
        const envVars = loadDotEnv();
        if (envVars.GEMINI_API_KEY) {
            return envVars.GEMINI_API_KEY.trim();
        }
    }
    return (process.env.GEMINI_API_KEY || '').trim();
}

export async function fetchAvailableGeminiModels() {
    const apiKey = getGeminiApiKey();
    const configured = Boolean(apiKey && apiKey !== 'your_gemini_api_key_here');
    const defaultModel = process.env.GEMINI_DEFAULT_MODEL || GEMINI_MODELS[0].id;

    if (!configured) {
        return { configured: false, defaultModel, models: GEMINI_MODELS, live: false };
    }

    if (cachedLiveModels && (Date.now() - cachedLiveModelsAt) < LIVE_MODELS_TTL_MS) {
        const chosenDefault = cachedLiveModels.some((m) => m.id === defaultModel)
            ? defaultModel
            : cachedLiveModels[0].id;
        return { configured: true, defaultModel: chosenDefault, models: cachedLiveModels, live: true };
    }

    try {
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
            headers: {
                Accept: 'application/json',
                'x-goog-api-key': apiKey,
            },
            signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();
        const liveModels = (data?.models || [])
            .filter((m) =>
                Array.isArray(m.supportedGenerationMethods) &&
                m.supportedGenerationMethods.includes('generateContent') &&
                typeof m.name === 'string' &&
                /^models\/gemini-/i.test(m.name) &&
                !/embedding|imagen|veo|tts|audio|robotics|computer-use|live|image-generation/i.test(m.name)
            )
            .map((m) => ({
                id: m.name.replace(/^models\//, ''),
                label: m.displayName || m.name.replace(/^models\//, ''),
                description: m.description || '',
            }))
            .sort((a, b) => {
                const rank = (id) => {
                    if (id === 'gemini-3.5-flash-lite') return 0;
                    if (id === 'gemini-3.5-flash') return 1;
                    if (id.startsWith('gemini-3.5')) return 2;
                    if (id.startsWith('gemini-3-flash')) return 3;
                    if (id.startsWith('gemini-3')) return 4;
                    if (id === 'gemini-2.5-pro') return 10;
                    if (id === 'gemini-2.5-flash-lite') return 11;
                    if (id === 'gemini-2.5-flash') return 12;
                    if (id.includes('preview') || id.includes('exp')) return 50;
                    return 25;
                };
                const diff = rank(a.id) - rank(b.id);
                return diff !== 0 ? diff : b.id.localeCompare(a.id);
            });

        if (liveModels.length > 0) {
            cachedLiveModels = liveModels;
            cachedLiveModelsAt = Date.now();
            // Prefer newest ranked live model if configured default is legacy 2.5-flash or missing
            const preferredDefault = (defaultModel && defaultModel !== 'gemini-2.5-flash' && liveModels.some((m) => m.id === defaultModel))
                ? defaultModel
                : liveModels[0].id;
            return { configured: true, defaultModel: preferredDefault, models: liveModels, live: true };
        }
    } catch {
        // Fall back gracefully to curated Gemini model list
    }

    return { configured: true, defaultModel, models: GEMINI_MODELS, live: false };
}

/**
 * Builds the pre-built structured scientific prompt populated with Protein, Ligand, Pose,
 * and Pocket Interactions data.
 */
export function buildDockingSummaryPrompt({ protein = {}, ligand = {}, docking = {}, pose = {}, lang = 'en' }) {
    const isThai = lang === 'th';
    const interactions = Array.isArray(pose.interactions) ? pose.interactions : [];
    const contactResidues = Array.isArray(pose.contactResidues) ? pose.contactResidues : [];
    const counts = pose.counts || { hbond: 0, saltBridge: 0, hydrophobic: 0 };

    const interactionsBlock = interactions.length > 0
        ? interactions
            .map((it, i) => `${i + 1}. ${it.residueLabel} (Chain ${it.chainId || 'A'}, Atom ${it.atomName}) — ${it.type.toUpperCase()} at ${it.distance} Å`)
            .join('\n')
        : 'None detected within standard cutoff distances (<= 4.5 Å).';

    const residuesBlock = contactResidues.length > 0
        ? contactResidues
            .map((r) => `- ${r.residueLabel} (Chain ${r.chainId || 'A'}): min distance ${r.minDist} Å, interactions: ${r.types?.length ? r.types.join(', ') : 'steric contact'}`)
            .join('\n')
        : 'No close contact residues listed.';

    const outputSection = isThai
        ? [
            '=== REQUIRED OUTPUT FORMAT (Markdown, concise & scientific, in Thai) ===',
            'LANGUAGE REQUIREMENT: กรุณาเขียนคำตอบทั้งหมดเป็นภาษาไทยที่กระชับ ชัดเจน และถูกต้องตามหลักชีววิทยาโครงสร้างและเภสัชเคมี (สามารถคงชื่อเฉพาะทางเคมี, รหัสกรดอะมิโน เช่น ASP114, PHE389, ชื่อ SMILES และหน่วย เช่น Å, kcal/mol เป็นภาษาอังกฤษได้)',
            'FORMATTING RULE: Do NOT use LaTeX, TeX, or dollar-sign math syntax (never use $...$, $$...$$, \\text{}, \\mathrm{}, \\Delta, _ or ^). Write all chemical groups, ions, Greek letters, and units in clean plain Unicode text instead (e.g., R-NH₃⁺, COO⁻, ΔG, α, β, π-π stacking, Å, kcal/mol).',
            '1. **ภาพรวมการยึดจับ (Overall Binding Summary)**: สรุปสั้น ๆ 2–3 ประโยคว่าลิแกนด์วางตัวในโพรงจับได้ดีเพียงใด แรงยึดจับหลักคืออะไร และคะแนนที่ได้สื่อถึงอะไร',
            '2. **รายละเอียดอันตรกิริยาในโพรงจับ (Pocket Interaction Breakdown)**: อธิบายแต่ละอันตรกิริยาที่ตรวจพบ (แยกตามกรดอะมิโนหรือกลุ่มแรง) ว่ากรดอะมิโนนั้นทำหน้าที่ทางเคมีอย่างไร (เช่น ตัวยึดประจุไฟฟ้า, H-bond donor/acceptor, โพรงไฮโดรโฟบิก/อะโรมาติก) และระยะทางที่วัดได้ (Å) บ่งบอกความแข็งแรงอย่างไร',
            '3. **ข้อสังเกตทางเภสัชวิทยาและข้อจำกัด (Key Takeaways & Limitations)**: เน้นกรดอะมิโนหลักที่สำคัญต่อการยึดจับ (ระบุหากตรงกับตำแหน่งอนุรักษ์ที่รู้จักในตัวรับชนิดนี้) และกล่าวถึงข้อจำกัดสั้น ๆ เช่น การประมาณการเบื้องต้นหรือโครงสร้างโปรตีนแบบไม่ยืดหยุ่น',
        ]
        : [
            '=== REQUIRED OUTPUT FORMAT (Markdown, concise & scientific, in English) ===',
            'FORMATTING RULE: Do NOT use LaTeX, TeX, or dollar-sign math syntax (never use $...$, $$...$$, \\text{}, \\mathrm{}, \\Delta, _ or ^). Write all chemical groups, ions, Greek letters, and units in clean plain Unicode text instead (e.g., R-NH₃⁺, COO⁻, ΔG, α, β, π-π stacking, Å, kcal/mol).',
            '1. **Overall Binding Summary**: 2–3 sentences summarizing how well the ligand fits this binding pocket, the dominant stabilizing forces, and what the score indicates.',
            '2. **Pocket Interaction Breakdown**: For each detected interaction (grouped or per residue), explain in plain scientific language what chemical role that residue plays (e.g., electrostatic anchor, H-bond donor/acceptor, hydrophobic/aromatic cage) and what the measured distance (Å) implies about its strength.',
            '3. **Key Pharmacological Takeaways & Limitations**: Highlight the most critical anchoring residue(s) (noting any known conserved receptor motifs if recognized) and briefly state key limitations (e.g., rigid-receptor/preliminary heuristic estimate vs experimental binding affinity).',
        ];

    return [
        'You are an expert structural biologist and medicinal chemist.',
        'Analyze the molecular docking result below and explain clearly what each pocket interaction means for ligand binding overall.',
        '',
        '=== RECEPTOR / PROTEIN ===',
        `- Name: ${protein.name || 'Unknown Protein'}`,
        `- UniProt ID: ${protein.uniprotId || 'N/A'}`,
        `- PDB ID: ${protein.pdbId || 'N/A'}`,
        `- Gene / Organism: ${[protein.gene, protein.organism].filter(Boolean).join(' · ') || 'N/A'}`,
        `- Sequence Length: ${protein.length ? `${protein.length} aa` : 'N/A'}`,
        `- Structure Source: ${protein.source || 'N/A'}${protein.meanPlddt != null ? ` (Mean pLDDT: ${protein.meanPlddt})` : ''}`,
        '',
        '=== LIGAND ===',
        `- Name: ${ligand.name || 'Unknown Ligand'}`,
        `- SMILES: ${ligand.smiles || 'N/A'}`,
        `- Formula / MW: ${ligand.formula || 'N/A'}${ligand.molecularWeight ? ` (${ligand.molecularWeight} g/mol)` : ''}`,
        '',
        '=== DOCKING POSE SUMMARY ===',
        `- Docking Engine: ${docking.engine || 'Preliminary Heuristic Docking'}`,
        `- Binding Pocket Detection: ${docking.pocketSource || 'Auto'}`,
        `- Selected Pose: Pose #${pose.rank || 1}`,
        `- Predicted Score: ${pose.score !== undefined ? `${pose.score} ${pose.unit || 'kcal/mol'}` : 'N/A'}`,
        `- Interaction Counts: ${counts.hbond || 0} H-Bond(s), ${counts.saltBridge || 0} Salt Bridge(s), ${counts.hydrophobic || 0} Hydrophobic contact(s)`,
        '',
        '=== DETECTED POCKET INTERACTIONS ===',
        interactionsBlock,
        '',
        '=== SURROUNDING POCKET RESIDUES ===',
        residuesBlock,
        '',
        ...outputSection,
    ].join('\n');
}

const SUB_CHARS = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋' };
const SUP_CHARS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };

function toUnicodeSub(str) {
    return str.split('').map((c) => SUB_CHARS[c] || c).join('');
}

function toUnicodeSup(str) {
    return str.split('').map((c) => SUP_CHARS[c] || c).join('');
}

function convertMathExpression(expr) {
    let s = expr;
    // Unwrap common LaTeX wrappers like \text{...}, \mathrm{...}, \ce{...}
    for (let pass = 0; pass < 3; pass++) {
        s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|ce|rm|bf)\s*\{([^{}]*)\}/g, '$1');
    }
    // Greek & chemistry symbols
    const symbols = [
        [/\\Delta\b/g, 'Δ'],
        [/\\alpha\b/g, 'α'],
        [/\\beta\b/g, 'β'],
        [/\\gamma\b/g, 'γ'],
        [/\\delta\b/g, 'δ'],
        [/\\pi\b/g, 'π'],
        [/\\sigma\b/g, 'σ'],
        [/\\mu\b/g, 'µ'],
        [/\\AA\b/g, 'Å'],
        [/\\pm\b/g, '±'],
        [/\\approx\b/g, '≈'],
        [/\\leq?\b/g, '≤'],
        [/\\geq?\b/g, '≥'],
        [/\\times\b/g, '×'],
        [/\\cdot\b/g, '·'],
        [/\\(?:rightarrow|to)\b/g, '→'],
        [/\\(?:leftarrow)\b/g, '←'],
        [/\\(?:leftrightarrow)\b/g, '↔'],
        [/\\[,;:! ]/g, ' '],
    ];
    for (const [re, rep] of symbols) s = s.replace(re, rep);

    // Subscripts and superscripts (braced or single-char)
    s = s.replace(/_\{([^{}]+)\}/g, (_, g) => toUnicodeSub(g));
    s = s.replace(/_([0-9+-])/g, (_, g) => toUnicodeSub(g));
    s = s.replace(/_([A-Za-z])/g, '$1');

    s = s.replace(/\^\{([^{}]+)\}/g, (_, g) => toUnicodeSup(g));
    s = s.replace(/\^([0-9+-])/g, (_, g) => toUnicodeSup(g));

    // Remove remaining braces/backslashes inside math spans
    s = s.replace(/[{}]/g, '').replace(/\\/g, '').replace(/\s+/g, ' ').trim();
    s = s.replace(/Δ\s+([GHS])\b/g, 'Δ$1');
    return s;
}

/**
 * Strips any residual LaTeX / TeX math syntax ($...$, $$...$$, \(...\)) into clean Unicode text.
 */
export function cleanLatexFormatting(text) {
    if (!text) return '';
    let out = String(text);
    // Display math $$...$$
    out = out.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => convertMathExpression(inner));
    // Inline math $...$
    out = out.replace(/\$([^$\n]+?)\$/g, (match, inner) => {
        if (/^\s*\d[\d,.]*\s*$/.test(inner)) return inner.trim();
        return convertMathExpression(inner);
    });
    // \( ... \) and \[ ... \]
    out = out.replace(/\\\(([^)\n]+?)\\\)/g, (_, inner) => convertMathExpression(inner));
    out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_, inner) => convertMathExpression(inner));
    // Stray \text{...} or \Delta outside dollar signs
    out = out.replace(/\\(?:text|mathrm|ce)\{([^{}]*)\}/g, '$1');
    out = out.replace(/\\Delta\b/g, 'Δ').replace(/\\pi\b/g, 'π').replace(/\\alpha\b/g, 'α').replace(/\\beta\b/g, 'β');
    return out;
}

/**
 * Calls the Gemini REST API with the pre-built docking interaction summary prompt.
 */
export async function generateDockingAISummary({ model, protein, ligand, docking, pose, lang = 'en' }) {
    const apiKey = getGeminiApiKey();
    if (!apiKey || apiKey === 'your_gemini_api_key_here') {
        const err = new Error('GEMINI_API_KEY is not configured. Please add your key to .env and try again.');
        err.statusCode = 400;
        throw err;
    }

    const chosenModel = (model || process.env.GEMINI_DEFAULT_MODEL || GEMINI_MODELS[0].id).trim();
    if (!MODEL_ID_REGEX.test(chosenModel)) {
        const err = new Error(`Invalid Gemini model ID: "${chosenModel}"`);
        err.statusCode = 400;
        throw err;
    }

    const prompt = buildDockingSummaryPrompt({ protein, ligand, docking, pose, lang });
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent`;

    const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
                temperature: 0.35,
                maxOutputTokens: 8192,
            },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = data?.error?.message || `Gemini API returned HTTP ${res.status}`;
        console.error(`[Gemini API Error] model=${chosenModel} status=${res.status}: ${msg}`);
        const err = new Error(`Gemini API (${res.status}): ${msg}`);
        // Never forward upstream 404 as Express 404 (prevents confusion with missing local routes)
        err.statusCode = res.status === 404 ? 502 : (res.status >= 400 && res.status < 600 ? res.status : 502);
        throw err;
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const visibleParts = parts.filter((p) => !p.thought && typeof p.text === 'string');
    const rawSummaryText = (visibleParts.length > 0 ? visibleParts : parts)
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim();
    const summaryText = cleanLatexFormatting(rawSummaryText);

    if (!summaryText) {
        const blockReason = data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason;
        console.error(`[Gemini API Empty] model=${chosenModel} reason=${blockReason}`);
        const err = new Error(`Gemini returned an empty response${blockReason ? ` (${blockReason})` : ''}`);
        err.statusCode = 502;
        throw err;
    }

    return {
        model: chosenModel,
        summary: summaryText,
        prompt,
        usage: data?.usageMetadata || null,
    };
}
