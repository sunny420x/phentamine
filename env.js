/**
 * env.js
 * Lightweight zero-dependency .env loader shared by db.js, geminiService.js, and server.js.
 * Reads .env without overriding explicitly provided process.env variables.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ENV_PATH = path.join(__dirname, '.env');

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

loadDotEnv();
