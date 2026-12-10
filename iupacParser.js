/**
 * iupacParser.js
 * Pure JavaScript IUPAC Name -> SMILES converter (zero external dependencies).
 * Handles:
 * 1. Curated dictionary of common & complex IUPAC names (pharmaceuticals, biomolecules, heterocycles)
 * 2. Systematic substituted benzene/phenol/toluene/aniline/benzoic acid derivatives
 * 3. Systematic acyclic & monocyclic IUPAC nomenclature:
 *    - Roots: meth..dodec (with optional cyclo-)
 *    - Unsaturation: -an-, -en-, -dien-, -trien-, -yn-, -diyn- (prefix or infix locants)
 *    - Principal groups: -oic acid, -dioic acid, -al, -dial, -one, -dione, -ol, -diol, -triol,
 *      -amine, -diamine, -thiol, -nitrile
 *    - Substituents with locants & multipliers (di/tri/tetra/penta/hexa):
 *      fluoro, chloro, bromo, iodo, methyl, ethyl, propyl, isopropyl, butyl, isobutyl,
 *      sec-butyl, tert-butyl, pentyl, hexyl, hydroxy, amino, nitro, cyano, oxo,
 *      methoxy, ethoxy, phenyl, acetyl, acetoxy
 */

const CURATED_IUPAC = {
    // Simple inorganic & organic
    'water': { smiles: 'O', iupac: 'oxidane' },
    'oxidane': { smiles: 'O', iupac: 'oxidane' },
    'ammonia': { smiles: 'N', iupac: 'azane' },
    'azane': { smiles: 'N', iupac: 'azane' },
    'carbon dioxide': { smiles: 'O=C=O', iupac: 'carbon dioxide' },
    'carbon monoxide': { smiles: '[C-]#[O+]', iupac: 'carbon monoxide' },
    'hydrogen peroxide': { smiles: 'OO', iupac: 'hydrogen peroxide' },
    'methane': { smiles: 'C', iupac: 'methane' },
    'ethane': { smiles: 'CC', iupac: 'ethane' },
    'propane': { smiles: 'CCC', iupac: 'propane' },
    'butane': { smiles: 'CCCC', iupac: 'butane' },
    'isobutane': { smiles: 'CC(C)C', iupac: '2-methylpropane' },
    'neopentane': { smiles: 'CC(C)(C)C', iupac: '2,2-dimethylpropane' },
    'ethylene': { smiles: 'C=C', iupac: 'ethene' },
    'acetylene': { smiles: 'C#C', iupac: 'ethyne' },
    'propylene': { smiles: 'CC=C', iupac: 'prop-1-ene' },
    'formaldehyde': { smiles: 'C=O', iupac: 'methanal' },
    'acetaldehyde': { smiles: 'CC=O', iupac: 'ethanal' },
    'acetone': { smiles: 'CC(=O)C', iupac: 'propan-2-one' },
    'formic acid': { smiles: 'C(=O)O', iupac: 'methanoic acid' },
    'acetic acid': { smiles: 'CC(=O)O', iupac: 'ethanoic acid' },
    'lactic acid': { smiles: 'CC(O)C(=O)O', iupac: '2-hydroxypropanoic acid' },
    'oxalic acid': { smiles: 'OC(=O)C(=O)O', iupac: 'ethanedioic acid' },
    'citric acid': { smiles: 'OC(=O)CC(O)(C(=O)O)CC(=O)O', iupac: '2-hydroxypropane-1,2,3-tricarboxylic acid' },
    '2-hydroxypropane-1,2,3-tricarboxylic acid': { smiles: 'OC(=O)CC(O)(C(=O)O)CC(=O)O', iupac: '2-hydroxypropane-1,2,3-tricarboxylic acid' },
    'glycerol': { smiles: 'OCC(O)CO', iupac: 'propane-1,2,3-triol' },
    'ethylene glycol': { smiles: 'OCCO', iupac: 'ethane-1,2-diol' },
    'isopropyl alcohol': { smiles: 'CC(O)C', iupac: 'propan-2-ol' },
    'isopropanol': { smiles: 'CC(O)C', iupac: 'propan-2-ol' },
    'chloroform': { smiles: 'ClC(Cl)Cl', iupac: 'trichloromethane' },
    'dichloromethane': { smiles: 'ClCCl', iupac: 'dichloromethane' },
    'carbon tetrachloride': { smiles: 'ClC(Cl)(Cl)Cl', iupac: 'tetrachloromethane' },
    'diethyl ether': { smiles: 'CCOCC', iupac: 'ethoxyethane' },
    'ethoxyethane': { smiles: 'CCOCC', iupac: 'ethoxyethane' },
    'dimethyl ether': { smiles: 'COC', iupac: 'methoxymethane' },
    'methoxymethane': { smiles: 'COC', iupac: 'methoxymethane' },
    'ethyl acetate': { smiles: 'CCOC(=O)C', iupac: 'ethyl ethanoate' },
    'ethyl ethanoate': { smiles: 'CCOC(=O)C', iupac: 'ethyl ethanoate' },
    'methyl acetate': { smiles: 'COC(=O)C', iupac: 'methyl ethanoate' },
    'methyl ethanoate': { smiles: 'COC(=O)C', iupac: 'methyl ethanoate' },
    'urea': { smiles: 'NC(=O)N', iupac: 'carbonyl diamide' },
    'glycine': { smiles: 'NCC(=O)O', iupac: '2-aminoethanoic acid' },
    'alanine': { smiles: 'CC(N)C(=O)O', iupac: '2-aminopropanoic acid' },
    'dimethyl sulfoxide': { smiles: 'CS(=O)C', iupac: 'methanesulfinylmethane' },
    'dmso': { smiles: 'CS(=O)C', iupac: 'methanesulfinylmethane' },

    // Aromatics & Heterocycles
    'benzene': { smiles: 'c1ccccc1', iupac: 'benzene' },
    'toluene': { smiles: 'Cc1ccccc1', iupac: 'methylbenzene' },
    'phenol': { smiles: 'Oc1ccccc1', iupac: 'phenol' },
    'aniline': { smiles: 'Nc1ccccc1', iupac: 'aniline' },
    'benzenamine': { smiles: 'Nc1ccccc1', iupac: 'aniline' },
    'styrene': { smiles: 'C=Cc1ccccc1', iupac: 'ethenylbenzene' },
    'ethenylbenzene': { smiles: 'C=Cc1ccccc1', iupac: 'ethenylbenzene' },
    'vinylbenzene': { smiles: 'C=Cc1ccccc1', iupac: 'ethenylbenzene' },
    'benzaldehyde': { smiles: 'O=Cc1ccccc1', iupac: 'benzaldehyde' },
    'benzoic acid': { smiles: 'OC(=O)c1ccccc1', iupac: 'benzoic acid' },
    'salicylic acid': { smiles: 'OC(=O)c1ccccc1O', iupac: '2-hydroxybenzoic acid' },
    'nitrobenzene': { smiles: '[O-][N+](=O)c1ccccc1', iupac: 'nitrobenzene' },
    'anisole': { smiles: 'COc1ccccc1', iupac: 'methoxybenzene' },
    'acetophenone': { smiles: 'CC(=O)c1ccccc1', iupac: '1-phenylethan-1-one' },
    '1-phenylethan-1-one': { smiles: 'CC(=O)c1ccccc1', iupac: '1-phenylethan-1-one' },
    'biphenyl': { smiles: 'c1ccccc1c2ccccc2', iupac: '1,1\'-biphenyl' },
    'naphthalene': { smiles: 'c1ccc2ccccc2c1', iupac: 'naphthalene' },
    'anthracene': { smiles: 'c1ccc2cc3ccccc3cc2c1', iupac: 'anthracene' },
    'pyridine': { smiles: 'c1ccncc1', iupac: 'pyridine' },
    'pyrrole': { smiles: 'c1cc[nH]c1', iupac: '1H-pyrrole' },
    'furan': { smiles: 'c1ccoc1', iupac: 'furan' },
    'thiophene': { smiles: 'c1ccsc1', iupac: 'thiophene' },
    'imidazole': { smiles: 'c1c[nH]cn1', iupac: '1H-imidazole' },
    'indole': { smiles: 'c1ccc2[nH]ccc2c1', iupac: '1H-indole' },
    'purine': { smiles: 'c1ncc2[nH]cnc2n1', iupac: '7H-purine' },
    'tnt': { smiles: 'Cc1c([N+](=O)[O-])cc([N+](=O)[O-])cc1[N+](=O)[O-]', iupac: '2-methyl-1,3,5-trinitrobenzene' },
    '2,4,6-trinitrotoluene': { smiles: 'Cc1c([N+](=O)[O-])cc([N+](=O)[O-])cc1[N+](=O)[O-]', iupac: '2-methyl-1,3,5-trinitrobenzene' },

    // Iconic Pharmaceuticals & Biomolecules (both common & systematic IUPAC)
    'caffeine': { smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', iupac: '1,3,7-trimethylpurine-2,6-dione' },
    '1,3,7-trimethylpurine-2,6-dione': { smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', iupac: '1,3,7-trimethylpurine-2,6-dione' },
    '1,3,7-trimethyl-3,7-dihydro-1h-purine-2,6-dione': { smiles: 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', iupac: '1,3,7-trimethylpurine-2,6-dione' },
    'aspirin': { smiles: 'CC(=O)Oc1ccccc1C(=O)O', iupac: '2-acetoxybenzoic acid' },
    '2-acetoxybenzoic acid': { smiles: 'CC(=O)Oc1ccccc1C(=O)O', iupac: '2-acetoxybenzoic acid' },
    '2-(acetyloxy)benzoic acid': { smiles: 'CC(=O)Oc1ccccc1C(=O)O', iupac: '2-acetoxybenzoic acid' },
    'acetylsalicylic acid': { smiles: 'CC(=O)Oc1ccccc1C(=O)O', iupac: '2-acetoxybenzoic acid' },
    'amphetamine': { smiles: 'CC(N)Cc1ccccc1', iupac: '1-phenylpropan-2-amine' },
    '1-phenylpropan-2-amine': { smiles: 'CC(N)Cc1ccccc1', iupac: '1-phenylpropan-2-amine' },
    'methamphetamine': { smiles: 'CNC(C)Cc1ccccc1', iupac: 'N-methyl-1-phenylpropan-2-amine' },
    'n-methyl-1-phenylpropan-2-amine': { smiles: 'CNC(C)Cc1ccccc1', iupac: 'N-methyl-1-phenylpropan-2-amine' },
    'dopamine': { smiles: 'NCCc1ccc(O)c(O)c1', iupac: '4-(2-aminoethyl)benzene-1,2-diol' },
    '4-(2-aminoethyl)benzene-1,2-diol': { smiles: 'NCCc1ccc(O)c(O)c1', iupac: '4-(2-aminoethyl)benzene-1,2-diol' },
    'paracetamol': { smiles: 'CC(=O)Nc1ccc(O)cc1', iupac: 'N-(4-hydroxyphenyl)acetamide' },
    'acetaminophen': { smiles: 'CC(=O)Nc1ccc(O)cc1', iupac: 'N-(4-hydroxyphenyl)acetamide' },
    'n-(4-hydroxyphenyl)acetamide': { smiles: 'CC(=O)Nc1ccc(O)cc1', iupac: 'N-(4-hydroxyphenyl)acetamide' },
    'n-(4-hydroxyphenyl)ethanamide': { smiles: 'CC(=O)Nc1ccc(O)cc1', iupac: 'N-(4-hydroxyphenyl)acetamide' },
    'ibuprofen': { smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1', iupac: '2-[4-(2-methylpropyl)phenyl]propanoic acid' },
    '2-(4-isobutylphenyl)propanoic acid': { smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1', iupac: '2-[4-(2-methylpropyl)phenyl]propanoic acid' },
    '2-[4-(2-methylpropyl)phenyl]propanoic acid': { smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1', iupac: '2-[4-(2-methylpropyl)phenyl]propanoic acid' },
    'glucose': { smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O', iupac: '(2R,3S,4R,5R)-2,3,4,5,6-pentahydroxyhexanal' },
    'd-glucose': { smiles: 'OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O', iupac: '(2R,3S,4R,5R)-2,3,4,5,6-pentahydroxyhexanal' },
    'adenine': { smiles: 'Nc1ncnc2[nH]cnc12', iupac: '9H-purin-6-amine' },
    '9h-purin-6-amine': { smiles: 'Nc1ncnc2[nH]cnc12', iupac: '9H-purin-6-amine' },
    'serotonin': { smiles: 'NCCc1c[nH]c2ccc(O)cc12', iupac: '3-(2-aminoethyl)-1H-indol-5-ol' },
    '3-(2-aminoethyl)-1h-indol-5-ol': { smiles: 'NCCc1c[nH]c2ccc(O)cc12', iupac: '3-(2-aminoethyl)-1H-indol-5-ol' },
    'nicotine': { smiles: 'CN1CCC[C@H]1c2cccnc2', iupac: '3-[(2S)-1-methylpyrrolidin-2-yl]pyridine' },
    'adrenaline': { smiles: 'CNC[C@H](O)c1ccc(O)c(O)c1', iupac: '4-[(1R)-1-hydroxy-2-(methylamino)ethyl]benzene-1,2-diol' },
    'epinephrine': { smiles: 'CNC[C@H](O)c1ccc(O)c(O)c1', iupac: '4-[(1R)-1-hydroxy-2-(methylamino)ethyl]benzene-1,2-diol' },
    'vanillin': { smiles: 'COc1cc(C=O)ccc1O', iupac: '4-hydroxy-3-methoxybenzaldehyde' },
    '4-hydroxy-3-methoxybenzaldehyde': { smiles: 'COc1cc(C=O)ccc1O', iupac: '4-hydroxy-3-methoxybenzaldehyde' },
    'menthol': { smiles: 'CC1CCC(C(C)C)C(O)C1', iupac: '5-methyl-2-(propan-2-yl)cyclohexan-1-ol' },
    '5-methyl-2-(propan-2-yl)cyclohexan-1-ol': { smiles: 'CC1CCC(C(C)C)C(O)C1', iupac: '5-methyl-2-(propan-2-yl)cyclohexan-1-ol' },
};

const ROOTS = [
    ['undec', 11], ['dodec', 12],
    ['meth', 1], ['eth', 2], ['prop', 3], ['but', 4], ['pent', 5],
    ['hex', 6], ['hept', 7], ['oct', 8], ['non', 9], ['dec', 10],
];

const MULTIPLIERS = {
    '': 1,
    'mono': 1,
    'di': 2,
    'tri': 3,
    'tetra': 4,
    'penta': 5,
    'hexa': 6,
};

const SUBSTITUENTS = {
    'fluoro': 'F',
    'chloro': 'Cl',
    'bromo': 'Br',
    'iodo': 'I',
    'methyl': 'C',
    'ethyl': 'CC',
    'propyl': 'CCC',
    'isopropyl': 'C(C)C',
    'propan-2-yl': 'C(C)C',
    'butyl': 'CCCC',
    'isobutyl': 'CC(C)C',
    '2-methylpropyl': 'CC(C)C',
    'sec-butyl': 'C(C)CC',
    'tert-butyl': 'C(C)(C)C',
    'pentyl': 'CCCCC',
    'hexyl': 'CCCCCC',
    'hydroxy': 'O',
    'amino': 'N',
    'nitro': '[N+](=O)[O-]',
    'cyano': 'C#N',
    'oxo': '=O',
    'methoxy': 'OC',
    'ethoxy': 'OCC',
    'phenyl': 'c1ccccc1',
    'acetyl': 'C(=O)C',
    'acetoxy': 'OC(=O)C',
    'acetyloxy': 'OC(=O)C',
    'carboxy': 'C(=O)O',
    'mercapto': 'S',
    'sulfanyl': 'S',
    'vinyl': 'C=C',
    'ethenyl': 'C=C',
};

const BENZENE_PARENTS = {
    'benzene': null,
    'toluene': 'C',
    'phenol': 'O',
    'aniline': 'N',
    'benzenamine': 'N',
    'benzaldehyde': 'C=O',
    'benzoic acid': 'C(=O)O',
    'anisole': 'OC',
    'styrene': 'C=C',
};

// Sort substituent names longest first for greedy matching
const SUB_KEYS = Object.keys(SUBSTITUENTS).sort((a, b) => b.length - a.length);
const MULT_KEYS = Object.keys(MULTIPLIERS).filter(Boolean).sort((a, b) => b.length - a.length);

/**
 * Parses a prefix chunk like "2,2,4-trimethyl", "3-chloro-2-methyl", "1,4-dichloro", "4-nitro"
 * into an array of { locants: number[] | null, smiles: string, count: number }.
 */
function parseSubstituentPrefix(prefixRaw) {
    let s = prefixRaw.trim().replace(/^-+|-+$/g, '');
    if (!s) return [];

    // Handle ortho/meta/para shorthand
    s = s.replace(/^o-/, '1,2-').replace(/^ortho-/, '1,2-')
         .replace(/^m-/, '1,3-').replace(/^meta-/, '1,3-')
         .replace(/^p-/, '1,4-').replace(/^para-/, '1,4-');

    const results = [];
    let guard = 0;

    while (s.length > 0 && guard++ < 30) {
        s = s.replace(/^-+/, '');
        if (!s) break;

        // Optional locant list like "2,3-" or "1-"
        let locants = null;
        const locMatch = s.match(/^(\d+(?:,\d+)*)-/);
        if (locMatch) {
            locants = locMatch[1].split(',').map((n) => parseInt(n, 10));
            s = s.slice(locMatch[0].length);
        }

        // Optional multiplier (di, tri, tetra, ...)
        let multCount = 1;
        for (const mKey of MULT_KEYS) {
            if (s.startsWith(mKey)) {
                const rest = s.slice(mKey.length);
                // Ensure what follows is a known substituent (possibly in parens)
                const cleanRest = rest.startsWith('(') ? rest.slice(1) : rest;
                if (SUB_KEYS.some((k) => cleanRest.startsWith(k))) {
                    multCount = MULTIPLIERS[mKey];
                    s = rest;
                    break;
                }
            }
        }

        // Match substituent (optionally wrapped in parentheses like (2-methylpropyl))
        let matchedKey = null;
        if (s.startsWith('(')) {
            const closeIdx = s.indexOf(')');
            if (closeIdx > 1) {
                const inner = s.slice(1, closeIdx);
                if (SUBSTITUENTS[inner]) {
                    matchedKey = inner;
                    s = s.slice(closeIdx + 1);
                }
            }
        }
        if (!matchedKey) {
            for (const subKey of SUB_KEYS) {
                if (s.startsWith(subKey)) {
                    matchedKey = subKey;
                    s = s.slice(subKey.length);
                    break;
                }
            }
        }

        if (!matchedKey) {
            return null; // Unrecognized prefix token
        }

        const count = locants ? locants.length : multCount;
        results.push({
            locants,
            smiles: SUBSTITUENTS[matchedKey],
            count,
        });
    }

    return results;
}

/**
 * Re-numbers ring closure digits inside a substituent SMILES (like phenyl c1ccccc1)
 * so they don't collide with an existing ring closure digit.
 */
function offsetRingDigits(subSmiles, offset) {
    if (offset === 0) return subSmiles;
    return subSmiles.replace(/(\d)/g, (d) => String(parseInt(d, 10) + offset));
}

/**
 * Builds SMILES for substituted benzene derivatives like:
 * "1,4-dichlorobenzene", "2-methylphenol", "4-aminobenzoic acid", "2-acetoxybenzoic acid", "chlorobenzene"
 */
function parseBenzeneDerivative(normalized) {
    for (const [parentName, c1Group] of Object.entries(BENZENE_PARENTS)) {
        if (!normalized.endsWith(parentName)) continue;
        const prefixPart = normalized.slice(0, normalized.length - parentName.length);
        if (!prefixPart) continue; // exact parent handled in CURATED_IUPAC

        const subs = parseSubstituentPrefix(prefixPart);
        if (!subs || subs.length === 0) continue;

        // Ring positions 1..6 (index 0..5)
        const attachments = Array.from({ length: 6 }, () => []);
        if (c1Group) {
            attachments[0].push(c1Group);
        }

        let nextRingDigit = 2;
        let valid = true;

        for (const sub of subs) {
            let locs = sub.locants;
            if (!locs) {
                // Default locant if omitted: pos 1 for benzene, pos 4 (para) or 2 for substituted benzene
                if (sub.count === 1) {
                    locs = [c1Group ? 4 : 1];
                } else {
                    locs = Array.from({ length: sub.count }, (_, idx) => idx + (c1Group ? 2 : 1));
                }
            }
            for (const loc of locs) {
                if (loc < 1 || loc > 6) {
                    valid = false;
                    break;
                }
                let subSmi = sub.smiles;
                if (/\d/.test(subSmi)) {
                    subSmi = offsetRingDigits(subSmi, nextRingDigit - 1);
                    nextRingDigit++;
                }
                attachments[loc - 1].push(subSmi);
            }
            if (!valid) break;
        }

        if (!valid) continue;

        // Assemble aromatic ring SMILES: c1...c...c...c...c...c1
        let smiles = '';
        for (let i = 0; i < 6; i++) {
            smiles += 'c';
            if (i === 0) smiles += '1';
            for (const g of attachments[i]) {
                smiles += `(${g})`;
            }
            if (i === 5) smiles += '1';
        }
        return smiles;
    }
    return null;
}

/**
 * Parses systematic acyclic or monocyclic organic IUPAC names.
 * Examples:
 *  - "2-methylpropane" -> "CC(C)C"
 *  - "2,2,4-trimethylpentane" -> "CC(C)(C)CC(C)C"
 *  - "butan-2-ol" -> "CC(O)CC"
 *  - "2-methylpropan-2-ol" -> "CC(C)(O)C"
 *  - "but-2-ene" / "2-butene" -> "CC=CC"
 *  - "hexa-1,3-diene" -> "C=CC=CCC"
 *  - "pent-2-yn-1-ol" -> "C(O)C#CCC"
 *  - "3-methylbutan-2-one" -> "CC(=O)C(C)C"
 *  - "2-hydroxypropanoic acid" -> "C(=O)(O)C(O)C"
 *  - "cyclohexanol" -> "C1(O)CCCCC1"
 *  - "1,2-dichloroethane" -> "C(Cl)C(Cl)"
 *  - "1-phenylpropan-2-amine" -> "C(c1ccccc1)C(N)C"
 */
function parseSystematicOrganic(normalized) {
    // 1. Identify principal suffix
    const SUFFIX_PATTERNS = [
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di)?oic acid$/, type: 'acid' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di)?al$/, type: 'aldehyde' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di|tri)?one$/, type: 'ketone' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di|tri|tetra)?ol$/, type: 'alcohol' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di|tri)?amine$/, type: 'amine' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di)?thiol$/, type: 'thiol' },
        { regex: /(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di)?nitrile$/, type: 'nitrile' },
        { regex: /e$/, type: 'hydrocarbon' },
    ];

    let suffixType = null;
    let suffixLocants = null;
    let suffixMult = 1;
    let stem = null;

    for (const sp of SUFFIX_PATTERNS) {
        const m = normalized.match(sp.regex);
        if (m) {
            suffixType = sp.type;
            if (m.groups?.loc) {
                suffixLocants = m.groups.loc.split(',').map((n) => parseInt(n, 10));
            }
            if (m.groups?.mult) {
                suffixMult = MULTIPLIERS[m.groups.mult] || 1;
            }
            stem = normalized.slice(0, normalized.length - m[0].length);
            break;
        }
    }
    if (!suffixType || !stem) return null;

    // 2. Parse unsaturation infix at end of stem: an / en / dien / trien / yn / diyn (with optional locants like -2-en, -1,3-dien)
    let bondType = 'an';
    let unsatLocants = null;
    let unsatMult = 1;

    const unsatMatch = stem.match(/(?:-(?<loc>\d+(?:,\d+)*)-)?(?<mult>di|tri)?(?<bond>an|en|yn)e?$/);
    if (!unsatMatch) return null;

    bondType = unsatMatch.groups.bond;
    if (unsatMatch.groups.loc) {
        unsatLocants = unsatMatch.groups.loc.split(',').map((n) => parseInt(n, 10));
    }
    if (unsatMatch.groups.mult) {
        unsatMult = MULTIPLIERS[unsatMatch.groups.mult] || 1;
    }

    let beforeUnsat = stem.slice(0, stem.length - unsatMatch[0].length);
    // Strip linking 'a' in dienes/diynes like "buta-1,3-diene" -> "but"
    if (beforeUnsat.endsWith('a') && unsatMult > 1) {
        beforeUnsat = beforeUnsat.slice(0, -1);
    }

    // 3. Extract root (meth..dodec) and optional "cyclo" right before root
    let chainLen = 0;
    let rootName = null;
    for (const [rName, rLen] of ROOTS) {
        if (beforeUnsat.endsWith(rName)) {
            chainLen = rLen;
            rootName = rName;
            beforeUnsat = beforeUnsat.slice(0, beforeUnsat.length - rName.length);
            break;
        }
    }
    if (!chainLen) return null;

    let isCyclic = false;
    if (beforeUnsat.endsWith('cyclo')) {
        isCyclic = true;
        beforeUnsat = beforeUnsat.slice(0, beforeUnsat.length - 'cyclo'.length);
    }
    if (isCyclic && chainLen < 3) return null;

    // 4. Handle older prefix locant right before root/cyclo like "2-butanol", "2-butene", "1,3-butadiene"
    let leadingRootLocants = null;
    const leadLocMatch = beforeUnsat.match(/(?:^|-)(\d+(?:,\d+)*)-$/);
    if (leadLocMatch) {
        leadingRootLocants = leadLocMatch[1].split(',').map((n) => parseInt(n, 10));
        beforeUnsat = beforeUnsat.slice(0, beforeUnsat.length - leadLocMatch[0].length);
    }

    // Assign leading locants to principal suffix or unsaturation if they had no infix locants
    if (leadingRootLocants) {
        if (suffixType !== 'hydrocarbon' && !suffixLocants) {
            suffixLocants = leadingRootLocants;
        } else if (bondType !== 'an' && !unsatLocants) {
            unsatLocants = leadingRootLocants;
        } else {
            // Reattach if unused (belongs to substituent)
            beforeUnsat = (beforeUnsat ? `${beforeUnsat}-` : '') + `${leadingRootLocants.join(',')}-`;
        }
    }

    // 5. Parse substituent prefixes
    const subs = parseSubstituentPrefix(beforeUnsat);
    if (subs === null) return null;

    // 6. Build carbon backbone graph (1..chainLen -> indices 0..chainLen-1)
    const attachments = Array.from({ length: chainLen }, () => []);
    const bondOrders = new Array(chainLen).fill(1); // bondOrders[i] is bond between i and i+1 (or last->0 if cyclic)

    // Apply unsaturation bonds
    if (bondType === 'en' || bondType === 'yn') {
        const order = bondType === 'en' ? 2 : 3;
        const locs = unsatLocants || [1];
        for (const loc of locs) {
            const maxLoc = isCyclic ? chainLen : chainLen - 1;
            if (loc < 1 || loc > maxLoc) return null;
            bondOrders[loc - 1] = order;
        }
    }

    // Apply principal functional group
    if (suffixType === 'acid') {
        const locs = suffixLocants || (suffixMult === 2 ? [1, chainLen] : [1]);
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('=O', 'O');
        }
    } else if (suffixType === 'aldehyde') {
        const locs = suffixLocants || (suffixMult === 2 ? [1, chainLen] : [1]);
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('=O');
        }
    } else if (suffixType === 'ketone') {
        const defaultLoc = isCyclic ? 1 : Math.min(2, chainLen);
        const locs = suffixLocants || [defaultLoc];
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('=O');
        }
    } else if (suffixType === 'alcohol') {
        const locs = suffixLocants || [1];
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('O');
        }
    } else if (suffixType === 'amine') {
        const locs = suffixLocants || [1];
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('N');
        }
    } else if (suffixType === 'thiol') {
        const locs = suffixLocants || [1];
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('S');
        }
    } else if (suffixType === 'nitrile') {
        const locs = suffixLocants || [1];
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            attachments[loc - 1].push('#N');
        }
    }

    // Apply substituents
    let nextRingDigit = isCyclic ? 2 : 1;
    for (const sub of subs) {
        let locs = sub.locants;
        if (!locs) {
            // Default locants when omitted (e.g. "chloromethane", "trichloromethane", "methylpropane")
            if (chainLen === 1) {
                locs = Array(sub.count).fill(1);
            } else if (isCyclic) {
                locs = Array.from({ length: sub.count }, (_, idx) => (idx % chainLen) + 1);
            } else {
                // e.g. methylpropane -> position 2; chloroethane -> position 1
                const def = (sub.smiles.startsWith('C') && chainLen >= 3) ? 2 : 1;
                locs = Array(sub.count).fill(def);
            }
        }
        for (const loc of locs) {
            if (loc < 1 || loc > chainLen) return null;
            let subSmi = sub.smiles;
            if (/\d/.test(subSmi)) {
                subSmi = offsetRingDigits(subSmi, nextRingDigit - 1);
                nextRingDigit++;
            }
            attachments[loc - 1].push(subSmi);
        }
    }

    // 7. Serialize backbone to SMILES
    const bondChar = (ord) => (ord === 2 ? '=' : ord === 3 ? '#' : '');
    let smiles = '';
    for (let i = 0; i < chainLen; i++) {
        if (i > 0) {
            smiles += bondChar(bondOrders[i - 1]);
        }
        smiles += 'C';
        if (isCyclic && i === 0) {
            smiles += '1';
        }
        for (const g of attachments[i]) {
            smiles += `(${g})`;
        }
        if (isCyclic && i === chainLen - 1) {
            smiles += bondChar(bondOrders[chainLen - 1]) + '1';
        }
    }

    return smiles;
}

/**
 * Offline IUPAC name -> SMILES converter.
 * Returns { smiles, iupacName, source: 'local-iupac' } or null if unrecognized.
 */
export function convertIUPACOffline(rawName) {
    const cleaned = (rawName || '').trim();
    if (!cleaned) return null;

    const normalized = cleaned.toLowerCase().replace(/\s+/g, ' ');

    // 1. Exact curated match
    if (CURATED_IUPAC[normalized]) {
        return {
            smiles: CURATED_IUPAC[normalized].smiles,
            iupacName: CURATED_IUPAC[normalized].iupac,
            source: 'local-iupac',
        };
    }

    // 2. Substituted benzene derivatives
    const benzeneSmi = parseBenzeneDerivative(normalized);
    if (benzeneSmi) {
        return {
            smiles: benzeneSmi,
            iupacName: cleaned,
            source: 'local-iupac',
        };
    }

    // 3. Systematic acyclic / monocyclic organic nomenclature
    const sysSmi = parseSystematicOrganic(normalized);
    if (sysSmi) {
        return {
            smiles: sysSmi,
            iupacName: cleaned,
            source: 'local-iupac',
        };
    }

    return null;
}
