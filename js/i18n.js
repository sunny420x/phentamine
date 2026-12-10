/**
 * i18n.js
 * Bilingual English (default) / Thai UI dictionary with localStorage persistence.
 */

const STORAGE_KEY = 'phetamine_lang';

let currentLang = 'en';

export const TRANSLATIONS = {
    en: {
        brandSubtitle: 'IUPAC 3D Molecular Studio',
        searchPlaceholder: 'Enter IUPAC name, e.g. 2-acetoxybenzoic acid, propan-2-ol, 1-phenylpropan-2-amine',
        generateBtn: 'Generate',
        resolvingBtn: 'Resolving...',
        importTag: 'IMPORT',
        importLabel: 'FASTA / SDF / PDB',
        exportTag: 'EXPORT',
        libraryBtn: 'Library',
        historyLabel: 'History:',
        clearAll: 'Clear All',
        historyEmpty: 'No search history yet — enter an IUPAC name above to generate a 3D molecule',
        historyUnavailable: 'Database server unavailable (check MariaDB/MySQL settings in .env)',
        removeFromHistory: 'Remove from history',
        searchedTimes: 'searched {count}×',
        starterSample: 'Starter Sample',
        importedFile: 'Imported File',
        sqliteHistory: 'Database History',

        // Info card (Molecule & Protein)
        molecularWeight: 'Molecular Weight',
        atoms: 'Atoms',
        bonds: 'Bonds',
        ringsCharge: 'Rings / Charge',
        elementsCpk: 'Elements (CPK)',
        isoelectricPoint: 'Isoelectric Point (pI)',
        gravyHydropathy: 'GRAVY Hydropathy',
        netChargePh74: 'Net Charge (pH 7.4)',
        aminoAcidGroups: 'Amino Acid Groups',
        molecule3D: '3D Molecule',

        // Screening Ranking card
        screeningRanking: 'Screening Ranking',
        hitsSingular: '{count} hit',
        hitsPlural: '{count} hits',

        // Right panel headers & tabs
        receptorAffinity: 'Receptor Affinity',
        molecularDocking: 'Molecular Docking',
        aiInteractionSummary: 'AI Interaction Summary',
        proteinSequence: 'Protein Sequence',
        tabDocking: 'Docking',
        tabAiSummary: 'AI Summary',
        tabSequence: 'Sequence',
        sequenceSelector: 'Sequence:',
        openSource: 'Open Source',

        // Receptor Affinity
        noData: 'No Data',
        retry: 'Retry',
        queryingChEMBL: 'Querying PubChem / ChEMBL...',
        fetchingChEMBL: 'Fetching human receptor affinity from ChEMBL (Homo sapiens)...',
        chemblOffline: 'Unable to connect to ChEMBL',
        chemblNotFound: 'Compound not found in ChEMBL (may be novel or untested experimentally)',
        chemblNoReceptorData: 'Found in ChEMBL, but no affinity data reported for these 10 receptor groups',
        connectionFailed: 'Connection failed',
        failedReceptorLoad: 'Unable to load Receptor Affinity data',
        importedNoSmiles: 'Imported 3D file has no SMILES tag for ChEMBL lookup.',
        importedCoords: 'Imported 3D Coordinates',
        receptorFooterLeft: 'Lower Ki / IC50 = Stronger',
        receptorFooterRight: 'Higher pChEMBL = Stronger',
        potencyVeryHigh: 'Very High',
        potencyHigh: 'High',
        potencyModerate: 'Moderate',
        potencyLow: 'Low',
        potencyWeak: 'Weak',
        potencyInactive: 'Weak / Inactive',

        // Docking & Batch Virtual Screening
        dockPlaceholder: 'Enter IUPAC to dock, e.g. dopamine',
        dockBtn: 'Dock',
        dockingBtn: 'Docking...',
        selectFromHistory: 'Select ligand from search history:',
        noHistoryTryStarter: 'No history yet — try a starter ligand:',
        batchTitle: 'Batch Virtual Screening',
        compareMultiple: 'Compare Multiple ▾',
        hideBatch: 'Hide',
        batchPlaceholder: 'One IUPAC name or SMILES per line:\ndopamine\nclozapine\namphetamine\ncaffeine',
        fromHistoryBtn: '+ From History',
        cnsPanelBtn: '+ CNS Panel',
        runBatchBtn: 'Run Batch Screen',
        screeningBtn: 'Screening...',
        focusPocket: 'Focus Pocket',
        fullProtein: 'Full Protein',
        aiSummaryShortcut: 'AI Summary',
        clearBtn: 'Clear',
        topPosesTitle: 'Top {count} Poses ({unit}):',
        pocketInteractions: 'Pocket Interactions:',
        dockFooterHbond: 'Cyan: H-Bond',
        dockFooterSalt: 'Pink: Salt',
        dockFooterHydro: 'Amber: Hydrophobic',
        runningDocking: 'Running Molecular Docking ({name})...',
        runningBatch: 'Running Batch Virtual Screening ({count} ligands)...',
        batchComplete: 'Batch complete: ranked {count} ligands in {ms} ms.',
        batchPartial: 'Screened {ok}/{total} ligands ({ms} ms). Skipped: {failed}',
        batchEmptyErr: 'Enter at least 1 IUPAC name or SMILES in the batch box.',
        batchNoneErr: 'None of the provided ligands could be docked. Please check the names or SMILES.',
        dockFailed: 'Unable to complete docking',
        batchFailed: 'Batch screening failed',
        preliminaryTag: 'Preliminary',
        dockToastQueued: 'Queued (#{pos}) · Waiting for slot ({active}/{max})',
        dockToastPreparing: 'Preparing structures...',
        dockToastPreparingReceptor: 'Converting receptor to PDBQT...',
        dockToastPreparingLigand: 'Preparing ligand 3D conformer...',
        dockToastRunningVina: 'AutoDock Vina searching pocket...',
        dockToastRunningPrelim: 'Running preliminary docking...',
        dockToastAnalyzing: 'Analyzing pocket interactions...',
        dockToastDone: 'Completed in {sec}s',
        dockToastCached: 'Loaded instantly from database cache',
        dockCachedBadge: 'DB Cache',
        reDockBtn: '↻ Re-dock',
        dockToastBatchItem: 'Ligand {idx}/{total}: {name}',
        dockToastMeta: 'Slots {active}/{max} · CPU {pct}%',

        // AI Summary
        geminiModel: 'Gemini Model:',
        envKeyReady: '.env Key Ready',
        envKeyMissing: 'Set GEMINI_API_KEY in .env',
        aiEmptyState: 'Run a Molecular Docking pose in the Docking tab first, then return here to summarize what each pocket interaction means using Gemini AI.',
        goToDocking: '← Go to Docking Tab',
        generateAiSummary: 'Generate AI Summary',
        regenerateSummary: 'Regenerate Summary',
        analyzingGemini: 'Analyzing with Gemini...',
        showPrompt: 'Prompt',
        hidePrompt: 'Hide Prompt',
        sendingToGemini: 'Sending pocket interactions to {model}...',
        aiFooterLeft: 'Powered by Gemini API',
        aiFooterRight: 'Pocket Analysis',
        aiFooterEnv: '.env config',
        promptPreviewFailed: 'Unable to preview prompt',
        aiSummaryFailed: 'Failed to generate AI summary',

        // Protein Sequence footer
        seqFooterPlddtLeft: 'Blue: pLDDT >90',
        seqFooterPlddtRight: 'Orange: <50',
        seqFooterSpectrum: 'N-term (Blue) → C-term (Red)',

        // Bottom Controls & Hint
        controlsHint: 'Left Drag: Rotate · Scroll: Zoom · Right Drag: Pan',
        hydrogensBtn: 'Hydrogens (H)',
        labelsBtn: 'Labels',
        autoRotateBtn: 'Auto-Rotate',
        resetViewBtn: 'Reset View',
        modeBallStick: 'Ball & Stick',
        modeSpaceFill: 'Space-Fill',
        modeStick: 'Stick',
        modeRibbon: 'Ribbon',
        modeSurface: 'Surface',
        modeCaTrace: 'Cα Trace',
        ligandStyleTag: 'Ligand',

        // Tooltips
        atomSub: 'Atomic #{num} · Atom #{idx}',
        hybridization: 'Hybridization',
        hybSp: 'sp (Linear)',
        hybSp2: 'sp² (Trigonal Planar)',
        hybSp3: 'sp³ (Tetrahedral)',
        hybS: '1s (Hydrogen)',
        atomicMass: 'Atomic Mass',
        charge: 'Charge',
        coords: 'Coords',
        residueGroup: 'Residue Group',
        caCoords: 'Cα Coords',

        // Import Modal
        importModalTitle: 'Import Structure (FASTA / SDF / PDB)',
        importModalSubtitle: 'Load exported .sdf, .mol, .pdb (including docked complexes), or FASTA protein sequences',
        dropzoneTitle: 'Click to choose .fasta, .sdf, .mol, or .pdb — or drag & drop here',
        dropzoneSub: 'Automatically detects small molecules, proteins, and docked PDB complexes',
        sampleProteinsLabel: 'Sample Proteins:',
        importTextareaPlaceholder: 'Paste FASTA sequence, MDL V2000 SDF/MOL block, or PDB coordinates here...',
        cancelBtn: 'Cancel',
        load3dBtn: 'Load 3D Structure',
        importingBtn: 'Importing...',
        selectedSample: 'Selected sample: {label}',
        selectedFile: 'Selected file: {name} ({kb} KB)',

        // Export Menu
        exportMolSdfTitle: 'Export Molecule (.sdf)',
        exportMolSdfSub: '3D coordinates, bonds & metadata (ChimeraX / Avogadro)',
        exportMolPdbTitle: 'Export Molecule (.pdb)',
        exportMolPdbSub: 'Standard PDB HETATM + CONECT bonds (PyMOL / Mol*)',
        exportComplexPdbTitle: 'Export Docked Complex (.pdb)',
        exportComplexPdbSub: 'Protein + Pose #{rank} ({score}) — re-importable',
        exportPosesSdfTitle: 'Export All {count} Poses (.sdf)',
        exportPosesSdfSub: 'Multi-pose docked ligands with docking scores',
        exportProteinOnlyPdb: 'Export Protein Only (.pdb)',
        exportProteinPdb: 'Export Protein (.pdb)',
        exportProteinPdbSub: 'Full receptor PDB structure (PyMOL / ChimeraX)',
        exportFastaTitle: 'Export Sequence (.fasta)',
        exportFastaSub: 'Amino acid sequence ({len} aa)',

        // Library Modal
        libraryModalTitle: 'Library',
        libraryModalSubtitle: 'Saved molecules and imported proteins stored in database',
        libraryFolderMolecules: 'Molecules',
        libraryFolderProteins: 'Proteins',
        libraryFolderOnline: 'Online Search',
        librarySearchPlaceholder: 'Search by name, formula, PDB/UniProt ID, or SMILES...',
        libraryOnlinePlaceholder: 'Search protein name, gene, UniProt or PDB ID (e.g. DRD2, ACE2, 7JVR)...',
        libraryOnlineSearchBtn: 'Search',
        libraryOnlineSearching: 'Searching {provider}...',
        libraryOnlineEmptyPrompt: 'Search UniProt (Human / Swiss-Prot) or RCSB PDB to download 3D proteins directly into your library database.',
        libraryOnlineNoResults: 'No proteins found on {provider} for "{query}".',
        libraryOnlineQuickLabel: 'Quick search:',
        libraryProviderUniprot: 'UniProt (Human)',
        libraryProviderRcsb: 'RCSB PDB (3D)',
        librarySaveBtn: '+ Save',
        librarySavingBtn: 'Saving...',
        librarySavedBadge: 'Saved',
        libraryOpenBtn: 'Import & Open',
        libraryImportingBtn: 'Importing...',
        libraryInLibraryBadge: 'In Library',
        libraryImportSuccess: 'Saved "{name}" into your Proteins library.',
        libraryLoading: 'Fetching latest records from database...',
        libraryLoadingItem: 'Loading 3D protein structure...',
        libraryEmptyMolecules: 'No molecules saved yet. Search an IUPAC name to save it here.',
        libraryEmptyProteins: 'No proteins imported yet. Click Import to load a FASTA or PDB file.',
        libraryNoMatches: 'No matching items found.',
        libraryLoadError: 'Unable to load library from database.',
        libraryDockedBadge: 'Docked',
        libraryDeleteMolecule: 'Delete molecule from library',
        libraryDockMolecule: 'Dock into current protein',
        libraryDeleteProtein: 'Delete protein from library',
        libraryRefreshTitle: 'Refresh from database',
        libraryImportedTimes: 'imported {count}×',

        // Validation / Errors
        enterIupacErr: 'Please enter an IUPAC name, e.g. 2-acetoxybenzoic acid or propan-2-ol',
        convertIupacErr: 'Unable to convert IUPAC name to 3D structure',
        deleteHistErr: 'Unable to delete history entry',
        clearHistErr: 'Unable to clear search history',
        exportFailedErr: 'Unable to export structure file',
    },

    th: {
        brandSubtitle: 'สตูดิโอโมเลกุล 3 มิติ (IUPAC / FASTA)',
        searchPlaceholder: 'กรอกชื่อ IUPAC เช่น 2-acetoxybenzoic acid, propan-2-ol, 1-phenylpropan-2-amine',
        generateBtn: 'สร้างโมเลกุล',
        resolvingBtn: 'กำลังแปลง...',
        importTag: 'นำเข้า',
        importLabel: 'FASTA / SDF / PDB',
        exportTag: 'ส่งออก',
        libraryBtn: 'คลังข้อมูล',
        historyLabel: 'ประวัติ:',
        clearAll: 'ล้างทั้งหมด',
        historyEmpty: 'ยังไม่มีประวัติการค้นหา — กรอกชื่อ IUPAC ด้านบนเพื่อสร้างโมเลกุล 3 มิติ',
        historyUnavailable: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ (ตรวจสอบค่า MariaDB/MySQL ใน .env)',
        removeFromHistory: 'ลบออกจากประวัติ',
        searchedTimes: 'ค้นหา {count} ครั้ง',
        starterSample: 'ตัวอย่างเริ่มต้น',
        importedFile: 'ไฟล์ที่นำเข้า',
        sqliteHistory: 'ประวัติฐานข้อมูล',

        // Info card (Molecule & Protein)
        molecularWeight: 'มวลโมเลกุล',
        atoms: 'จำนวนอะตอม',
        bonds: 'พันธะเคมี',
        ringsCharge: 'วงแหวน / ประจุ',
        elementsCpk: 'องค์ประกอบธาตุ (CPK)',
        isoelectricPoint: 'จุดไอโซอิเล็กทริก (pI)',
        gravyHydropathy: 'ค่า GRAVY Hydropathy',
        netChargePh74: 'ประจุสุทธิ (pH 7.4)',
        aminoAcidGroups: 'กลุ่มกรดอะมิโน',
        molecule3D: 'โมเลกุล 3 มิติ',

        // Screening Ranking card
        screeningRanking: 'จัดอันดับ Docking',
        hitsSingular: '{count} สาร',
        hitsPlural: '{count} สาร',

        // Right panel headers & tabs
        receptorAffinity: 'Receptor Affinity',
        molecularDocking: 'Molecular Docking',
        aiInteractionSummary: 'สรุปอันตรกิริยาด้วย AI',
        proteinSequence: 'ลำดับกรดอะมิโน',
        tabDocking: 'Docking',
        tabAiSummary: 'สรุป AI',
        tabSequence: 'ลำดับ',
        sequenceSelector: 'ลำดับในไฟล์:',
        openSource: 'เปิดแหล่งข้อมูล',

        // Receptor Affinity
        noData: 'ไม่มีข้อมูล',
        retry: 'ลองใหม่',
        queryingChEMBL: 'กำลังค้นหา PubChem / ChEMBL...',
        fetchingChEMBL: 'กำลังดึงข้อมูล Receptor Affinity ของมนุษย์จาก ChEMBL...',
        chemblOffline: 'ไม่สามารถเชื่อมต่อ ChEMBL ได้',
        chemblNotFound: 'ไม่พบสารนี้ในฐานข้อมูล ChEMBL (อาจเป็นสารใหม่หรือยังไม่มีข้อมูลเชิงทดลอง)',
        chemblNoReceptorData: 'พบสารใน ChEMBL แต่ยังไม่มีรายงานค่า Affinity สำหรับทั้ง 10 กลุ่มตัวรับนี้',
        connectionFailed: 'เชื่อมต่อไม่สำเร็จ',
        failedReceptorLoad: 'ไม่สามารถโหลดข้อมูล Receptor Affinity ได้',
        importedNoSmiles: 'ไฟล์ 3 มิติที่นำเข้าไม่มีแท็ก SMILES สำหรับค้นหาบน ChEMBL',
        importedCoords: 'พิกัด 3 มิติจากไฟล์นำเข้า',
        receptorFooterLeft: 'Ki / IC50 ต่ำ = จับแรง',
        receptorFooterRight: 'pChEMBL สูง = จับแรง',
        potencyVeryHigh: 'สูงมาก',
        potencyHigh: 'สูง',
        potencyModerate: 'ปานกลาง',
        potencyLow: 'ต่ำ',
        potencyWeak: 'อ่อนมาก',
        potencyInactive: 'จับอ่อน / ไม่จับ',

        // Docking & Batch Virtual Screening
        dockPlaceholder: 'กรอกชื่อ IUPAC เพื่อ Dock เช่น dopamine',
        dockBtn: 'Dock',
        dockingBtn: 'กำลัง Dock...',
        selectFromHistory: 'เลือกโมเลกุลจากประวัติการค้นหา:',
        noHistoryTryStarter: 'ยังไม่มีประวัติ — เลือกลิแกนด์ตัวอย่างเพื่อลอง Dock:',
        batchTitle: 'Batch Virtual Screening',
        compareMultiple: 'เทียบหลายโมเลกุล ▾',
        hideBatch: 'ซ่อน',
        batchPlaceholder: 'ใส่ชื่อ IUPAC หรือ SMILES บรรทัดละ 1 ตัว:\ndopamine\nclozapine\namphetamine\ncaffeine',
        fromHistoryBtn: '+ จากประวัติ',
        cnsPanelBtn: '+ ชุด CNS',
        runBatchBtn: 'เริ่ม Batch Screen',
        screeningBtn: 'กำลังสกรีน...',
        focusPocket: 'ซูมโพรงจับ',
        fullProtein: 'ดูโปรตีนทั้งหมด',
        aiSummaryShortcut: 'สรุป AI',
        clearBtn: 'ล้าง',
        topPosesTitle: 'Top {count} Poses ({unit}):',
        pocketInteractions: 'อันตรกิริยาในโพรงจับ:',
        dockFooterHbond: 'ฟ้า: H-Bond',
        dockFooterSalt: 'ชมพู: Salt',
        dockFooterHydro: 'ส้ม: Hydrophobic',
        runningDocking: 'กำลังคำนวณ Molecular Docking ({name})...',
        runningBatch: 'กำลังรัน Batch Virtual Screening ({count} โมเลกุล)...',
        batchComplete: 'สกรีนเสร็จแล้ว: จัดอันดับ {count} โมเลกุลใน {ms} ms',
        batchPartial: 'สกรีนได้ {ok}/{total} โมเลกุล ({ms} ms) · ข้าม: {failed}',
        batchEmptyErr: 'กรุณากรอกชื่อ IUPAC หรือ SMILES อย่างน้อย 1 รายการ',
        batchNoneErr: 'ไม่สามารถ Dock โมเลกุลที่กรอกได้ กรุณาตรวจสอบตัวสะกดหรือ SMILES',
        dockFailed: 'ไม่สามารถคำนวณ Docking ได้',
        batchFailed: 'การรัน Batch Screening ล้มเหลว',
        preliminaryTag: 'เบื้องต้น',
        dockToastQueued: 'รอคิวอันดับ #{pos} · ใช้งานอยู่ ({active}/{max})',
        dockToastPreparing: 'กำลังเตรียมโครงสร้าง...',
        dockToastPreparingReceptor: 'กำลังแปลงโปรตีนเป็น PDBQT...',
        dockToastPreparingLigand: 'กำลังเตรียมโครงสร้างลิแกนด์ 3 มิติ...',
        dockToastRunningVina: 'AutoDock Vina กำลังค้นหาโพรงจับ...',
        dockToastRunningPrelim: 'กำลังคำนวณ Docking เบื้องต้น...',
        dockToastAnalyzing: 'กำลังวิเคราะห์อันตรกิริยาในโพรงจับ...',
        dockToastDone: 'คำนวณเสร็จสิ้นใน {sec} วินาที',
        dockToastCached: 'โหลดทันทีจากแคชฐานข้อมูล',
        dockCachedBadge: 'จากแคช',
        reDockBtn: '↻ คำนวณใหม่',
        dockToastBatchItem: 'สารที่ {idx}/{total}: {name}',
        dockToastMeta: 'คิว {active}/{max} · CPU {pct}%',

        // AI Summary
        geminiModel: 'โมเดล Gemini:',
        envKeyReady: 'พร้อมใช้งาน (.env)',
        envKeyMissing: 'ตั้งค่า GEMINI_API_KEY ใน .env',
        aiEmptyState: 'กรุณารัน Molecular Docking ในแท็บ Docking ก่อน แล้วกลับมาที่นี่เพื่อใช้ Gemini AI สรุปความหมายของอันตรกิริยาในโพรงจับ',
        goToDocking: '← ไปที่แท็บ Docking',
        generateAiSummary: 'สร้างสรุปด้วย AI',
        regenerateSummary: 'สร้างสรุปใหม่',
        analyzingGemini: 'กำลังวิเคราะห์ด้วย Gemini...',
        showPrompt: 'ดู Prompt',
        hidePrompt: 'ซ่อน Prompt',
        sendingToGemini: 'กำลังส่งข้อมูล Pocket Interactions ให้ {model}...',
        aiFooterLeft: 'ขับเคลื่อนด้วย Gemini API',
        aiFooterRight: 'วิเคราะห์โพรงจับ',
        aiFooterEnv: 'ตั้งค่า .env',
        promptPreviewFailed: 'ไม่สามารถแสดงตัวอย่าง Prompt ได้',
        aiSummaryFailed: 'ไม่สามารถสร้างสรุปจาก Gemini API ได้',

        // Protein Sequence footer
        seqFooterPlddtLeft: 'น้ำเงิน: pLDDT >90',
        seqFooterPlddtRight: 'ส้ม: <50',
        seqFooterSpectrum: 'N-term (น้ำเงิน) → C-term (แดง)',

        // Bottom Controls & Hint
        controlsHint: 'ลากซ้าย: หมุน · เลื่อนล้อเมาส์: ซูม · ลากขวา: แพน',
        hydrogensBtn: 'ไฮโดรเจน (H)',
        labelsBtn: 'ป้ายชื่อ',
        autoRotateBtn: 'หมุนอัตโนมัติ',
        resetViewBtn: 'รีเซ็ตกล้อง',
        modeBallStick: 'Ball & Stick',
        modeSpaceFill: 'Space-Fill',
        modeStick: 'Stick',
        modeRibbon: 'Ribbon',
        modeSurface: 'Surface',
        modeCaTrace: 'Cα Trace',
        ligandStyleTag: 'ลิแกนด์',

        // Tooltips
        atomSub: 'เลขอะตอม {num} · อะตอม #{idx}',
        hybridization: 'ไฮบริไดเซชัน',
        hybSp: 'sp (เส้นตรง)',
        hybSp2: 'sp² (แบนราบ)',
        hybSp3: 'sp³ (ทรงสี่หน้า)',
        hybS: '1s (ไฮโดรเจน)',
        atomicMass: 'มวลอะตอม',
        charge: 'ประจุ',
        coords: 'พิกัด',
        residueGroup: 'กลุ่มกรดอะมิโน',
        caCoords: 'พิกัด Cα',

        // Import Modal
        importModalTitle: 'นำเข้าโครงสร้าง (FASTA / SDF / PDB)',
        importModalSubtitle: 'รองรับไฟล์ .sdf, .mol, .pdb (รวม Docked Complex) และลำดับโปรตีน FASTA',
        dropzoneTitle: 'คลิกเลือกไฟล์ .fasta, .sdf, .mol หรือ .pdb — หรือลากมาวางที่นี่',
        dropzoneSub: 'ตรวจจับชนิดไฟล์อัตโนมัติทั้งโมเลกุลเล็ก โปรตีน และ Docked Complex',
        sampleProteinsLabel: 'ตัวอย่างโปรตีน:',
        importTextareaPlaceholder: 'วางข้อความ FASTA, โครงสร้าง MDL V2000 SDF/MOL หรือพิกัด PDB ที่นี่...',
        cancelBtn: 'ยกเลิก',
        load3dBtn: 'โหลดโครงสร้าง 3 มิติ',
        importingBtn: 'กำลังนำเข้า...',
        selectedSample: 'เลือกตัวอย่าง: {label}',
        selectedFile: 'ไฟล์ที่เลือก: {name} ({kb} KB)',

        // Export Menu
        exportMolSdfTitle: 'ส่งออกโมเลกุล (.sdf)',
        exportMolSdfSub: 'พิกัด 3 มิติ พันธะ และข้อมูลเสริม (ChimeraX / Avogadro)',
        exportMolPdbTitle: 'ส่งออกโมเลกุล (.pdb)',
        exportMolPdbSub: 'ไฟล์ PDB มาตรฐานพร้อมพันธะ CONECT (PyMOL / Mol*)',
        exportComplexPdbTitle: 'ส่งออก Docked Complex (.pdb)',
        exportComplexPdbSub: 'โปรตีน + Pose #{rank} ({score}) — นำเข้ากลับได้',
        exportPosesSdfTitle: 'ส่งออกทั้ง {count} Poses (.sdf)',
        exportPosesSdfSub: 'ไฟล์ Multi-Pose SDF พร้อมคะแนน Docking',
        exportProteinOnlyPdb: 'ส่งออกเฉพาะโปรตีน (.pdb)',
        exportProteinPdb: 'ส่งออกโปรตีน (.pdb)',
        exportProteinPdbSub: 'โครงสร้างโปรตีน PDB เต็มรูปแบบ (PyMOL / ChimeraX)',
        exportFastaTitle: 'ส่งออกลำดับ (.fasta)',
        exportFastaSub: 'ลำดับกรดอะมิโน ({len} aa)',

        // Library Modal
        libraryModalTitle: 'คลังข้อมูล (Library)',
        libraryModalSubtitle: 'โมเลกุลที่เคยค้นหาและโปรตีนที่เคยนำเข้าจากฐานข้อมูล',
        libraryFolderMolecules: 'โมเลกุล',
        libraryFolderProteins: 'โปรตีน',
        libraryFolderOnline: 'ค้นหาออนไลน์',
        librarySearchPlaceholder: 'ค้นหาตามชื่อ สูตรเคมี รหัส PDB/UniProt หรือ SMILES...',
        libraryOnlinePlaceholder: 'พิมพ์ชื่อโปรตีน ยีน รหัส UniProt หรือ PDB เช่น DRD2, ACE2, 7JVR...',
        libraryOnlineSearchBtn: 'ค้นหา',
        libraryOnlineSearching: 'กำลังค้นหาจาก {provider}...',
        libraryOnlineEmptyPrompt: 'ค้นหาโปรตีนจาก UniProt หรือ RCSB PDB เพื่อดาวน์โหลดโครงสร้าง 3 มิติเข้าคลังฐานข้อมูลได้ทันที',
        libraryOnlineNoResults: 'ไม่พบโปรตีนที่ตรงกับ "{query}" ใน {provider}',
        libraryOnlineQuickLabel: 'ตัวอย่างคำค้น:',
        libraryProviderUniprot: 'UniProt (มนุษย์)',
        libraryProviderRcsb: 'RCSB PDB (3 มิติ)',
        librarySaveBtn: '+ เก็บเข้าคลัง',
        librarySavingBtn: 'กำลังบันทึก...',
        librarySavedBadge: 'บันทึกแล้ว',
        libraryOpenBtn: 'นำเข้าและเปิด',
        libraryImportingBtn: 'กำลังนำเข้า...',
        libraryInLibraryBadge: 'มีในคลังแล้ว',
        libraryImportSuccess: 'บันทึก "{name}" เข้าคลังโปรตีนเรียบร้อยแล้ว',
        libraryLoading: 'กำลังดึงข้อมูลล่าสุดจากฐานข้อมูล...',
        libraryLoadingItem: 'กำลังโหลดโครงสร้างโปรตีน 3 มิติ...',
        libraryEmptyMolecules: 'ยังไม่มีโมเลกุลที่บันทึกไว้ ลองค้นหาชื่อ IUPAC เพื่อเพิ่มเข้าคลัง',
        libraryEmptyProteins: 'ยังไม่มีโปรตีนที่บันทึกไว้ กดปุ่มนำเข้าเพื่อโหลดไฟล์ FASTA หรือ PDB',
        libraryNoMatches: 'ไม่พบรายการที่ตรงกับคำค้นหา',
        libraryLoadError: 'ไม่สามารถโหลดข้อมูลคลังจากฐานข้อมูลได้',
        libraryDockedBadge: 'มีผล Docking',
        libraryDeleteMolecule: 'ลบโมเลกุลออกจากคลัง',
        libraryDockMolecule: 'ส่งเข้า Docking กับโปรตีนนี้',
        libraryDeleteProtein: 'ลบโปรตีนออกจากคลัง',
        libraryRefreshTitle: 'ดึงข้อมูลใหม่จากฐานข้อมูล',
        libraryImportedTimes: 'นำเข้า {count} ครั้ง',

        // Validation / Errors
        enterIupacErr: 'กรุณากรอกชื่อ IUPAC เช่น 2-acetoxybenzoic acid หรือ propan-2-ol',
        convertIupacErr: 'ไม่สามารถแปลงชื่อ IUPAC เป็นโครงสร้าง 3 มิติได้',
        deleteHistErr: 'ไม่สามารถลบรายการประวัติได้',
        clearHistErr: 'ไม่สามารถล้างประวัติการค้นหาได้',
        exportFailedErr: 'ไม่สามารถส่งออกไฟล์โครงสร้างได้',
    },
};

export function initLanguage() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        currentLang = saved === 'th' ? 'th' : 'en';
    } catch {
        currentLang = 'en';
    }
    if (typeof document !== 'undefined') {
        document.documentElement.lang = currentLang;
    }
    return currentLang;
}

export function getLanguage() {
    return currentLang;
}

export function setLanguage(lang) {
    currentLang = lang === 'th' ? 'th' : 'en';
    try {
        localStorage.setItem(STORAGE_KEY, currentLang);
    } catch {
        // Ignore storage errors in private mode
    }
    if (typeof document !== 'undefined') {
        document.documentElement.lang = currentLang;
    }
    return currentLang;
}

export function t(key, vars = null) {
    const dict = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
    let str = dict[key] ?? TRANSLATIONS.en[key] ?? key;
    if (vars) {
        for (const [k, v] of Object.entries(vars)) {
            str = str.replaceAll(`{${k}}`, String(v));
        }
    }
    return str;
}

export function translatePotencyTier(potency) {
    if (!potency) return t('noData');
    const map = {
        'very-high': 'potencyVeryHigh',
        high: 'potencyHigh',
        moderate: 'potencyModerate',
        low: 'potencyLow',
        inactive: potency.label === 'Weak' ? 'potencyWeak' : 'potencyInactive',
        none: 'noData',
    };
    return t(map[potency.tier] || 'noData');
}
