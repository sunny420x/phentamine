/**
 * urlState.js
 * Pure URL query-parameter serializer & parser for Phetamine application state
 * (molecules, proteins, active tab, docked ligand/pose, Screening Ranking, and 3D display flags).
 */

const VALID_TABS = new Set(['docking', 'summary', 'sequence']);
const VALID_MODES = new Set(['ball-and-stick', 'space-filling', 'stick']);
const VALID_COLORS = new Set(['spectrum', 'plddt', 'secondary']);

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
        pose,
        screening,
        showHydrogens,
        showLabels,
    };
}
