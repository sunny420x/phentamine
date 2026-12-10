# Phetamine — 3D Molecular & Docking Studio

เว็บแอปพลิเคชันสำหรับงานเคมีคำนวณและการออกแบบยาครบวงจร ตั้งแต่การแปลงชื่อสาร **IUPAC → SMILES → โมเดล 3 มิติ**, วิเคราะห์ **Drug-Likeness / ADMET / BBB**, ค้นหาค่า **Receptor Affinity (ChEMBL)**, วาดโครงสร้าง 2 มิติและแผนผังปฏิกิริยา (**2D Sketcher & Synthetic Scheme Editor**), นำเข้าโปรตีนจาก **UniProt / RCSB PDB / AlphaFold / FASTA / SDF / PDB**, ทำ **Molecular Docking** และ **Batch Virtual Screening** ด้วย **AutoDock Vina** (พร้อมระบบคุม CPU, คิว, แคชฐานข้อมูล, Toast `%` แบบเรียลไทม์), และสรุปผลอันตรกิริยาในโพรงจับด้วย **Gemini AI** — รองรับ **Light / Dark Theme** (ตามธีมเครื่องอัตโนมัติ), สองภาษา (**EN / TH**), และ **Share Short Link (`/?s=...`)**

---

## ตัวอย่างหน้าจอการใช้งาน

### 1. โมเลกุล 3 มิติ, Drug-Likeness & BBB, SMILES Card และ Receptor Affinity (Light Theme)
ตัวอย่างการค้นหา **Clozapine** (`3-chloro-6-(4-methylpiperazin-1-yl)-11H-benzo[b][1,4]benzodiazepine`) แสดงโครงสร้าง 3 มิติ, ค่า **Drug-Likeness & BBB** (`cLogP`, `TPSA`, `HBD/HBA`, `Lipinski Ro5`, `CNS MPO 5.7/6`, `BBB: High`), กล่อง **Molecule SMILES** พร้อมปุ่ม `Copy / Edit`, และโปรไฟล์ **Receptor Affinity (ChEMBL 10/10)** บนเป้าหมายมนุษย์ (`Homo sapiens`):

![3D Molecule Viewer, ADMET/BBB, and ChEMBL Receptor Affinity](docs/screenshots/01-molecule-receptor-affinity.png)

### 2. Molecular Docking, Batch Virtual Screening, Ligand Labels และ Center Ligand (Dark Theme)
ตัวอย่าง **Human Dopamine D2 Receptor (`P14416` / `PDB: 7JVR`)** ทำ **Batch Virtual Screening** เปรียบเทียบ **Clozapine / Dopamine / Amphetamine** พร้อมตารางจัดอันดับ **Screening Ranking** (`CSV` export), ป้ายธาตุบนลิแกนด์ (`Cl`, `C`, `N`, `H`) และป้ายกรดอะมิโนรอบโพรงจับ (`ASP114`, `TYR408`, `PHE389`, `VAL190`, `ILE184`), ปุ่ม **Center Ligand** สำหรับล็อกจุดหมุนรอบลิแกนด์, แถบปรับสไตล์โปรตีน/ลิแกนด์แยกกัน, และปุ่ม **Edit** เพื่อส่งลิแกนด์ไปแก้โครงสร้างใน `/draw` แล้วนำกลับมา Re-dock เทียบคะแนนทันที:

![Protein Docking, Batch Virtual Screening, and Ligand Labels](docs/screenshots/02-protein-docking.png)

### 3. สรุปผล Pocket Interactions ด้วย Gemini AI
แท็บ **AI Summary** สร้าง Prompt จากข้อมูลโปรตีน ลิแกนด์ และอันตรกิริยาในโพรงจับส่งให้ **Gemini API** (เลือกโมเดลได้จาก `.env` และสรุปตามภาษา UI EN/TH) เพื่ออธิบายบทบาทของแต่ละ residue ในโพรงจับอย่างเป็นระบบ:

![Gemini AI Pocket Interaction Summary](docs/screenshots/03-ai-summary.png)

### 4. หน้าวาดโครงสร้าง 2 มิติ (`/draw`) — Native 2D Layout & ACS Resonance Style
รองรับการวาดพันธะแบบ Snap ทุก 30°, วางวงแหวน 3–6 เหลี่ยมและฟิวส์วงบนขอบพันธะ, พันธะคู่ในวงสไตล์ ACS/ChemDraw, ช่องกรอก **SMILES** เพื่อวาดโครงสร้างซับซ้อน (เช่น **Lysergic acid**) ด้วย Native 2D Structure Diagram Generation, ซูมเฉพาะกระดานวาด (`Ctrl + Wheel` / `Ctrl + +/-`), แปลงชื่อ **IUPAC & SMILES** สด, บันทึกลง **Library** และส่งกลับไป **Re-dock & Compare** ในหน้า 3 มิติได้ทันที:

![2D Molecule Sketcher with Native 2D SDG Layout](docs/screenshots/04-2d-draw-sketcher.png)

### 5. โหมดเขียนแผนผังปฏิกิริยาเคมี (`Synthetic Scheme Mode`)
สลับโหมดเพื่อซ่อนกล่อง Live Preview และขยายกระดานเต็มพื้นที่ พร้อมเครื่องมือลูกศร 6 แบบ (`→`, `←`, `⇌`, `↔`, `⇒`, `↛`), ลูกศรโค้งชี้การเคลื่อนที่ของอิเล็กตรอน (`↷`), สัญลักษณ์ `+`, `Δ` (Heat), *h*ν (Light), วงเล็บ `[ ]`, ข้อความตัวห้อยสูตรเคมีอัตโนมัติ (เช่น `AlCl3` → `AlCl₃`, `CH2Cl2` → `CH₂Cl₂`), ดับเบิลคลิกลูกศรเพื่อใส่รีเอเจนต์บน/ล่าง, ย้ายทั้งโมเลกุลด้วยการลากพันธะ, และส่งออกเป็นภาพ **PNG (2× Hi-DPI)**:

![Synthetic Scheme Editor Mode](docs/screenshots/05-synthetic-scheme.png)

---

## ฟังก์ชันหลักของระบบ

- **IUPAC → SMILES → 3D Conformer & Drug-Likeness / ADMET:**
  - แปลงชื่อ IUPAC เป็น SMILES ผ่าน 3 ชั้น: **Database Cache → Local Systematic IUPAC Parser (ออฟไลน์) → PubChem / NCI OPSIN (ออนไลน์)**
  - คำนวณ **Drug-Likeness & ADMET / BBB** ทันทีฝั่งเบราว์เซอร์: **Wildman–Crippen cLogP**, **Ertl TPSA**, **HBD / HBA**, **Rotatable Bonds**, **Lipinski's Rule of 5**, **Pfizer CNS MPO (0–6)** และประเมิน **Passive BBB Permeability** (`High / Moderate / Low`)
  - เรนเดอร์ 3 มิติด้วย **Three.js** (`Ball & Stick`, `Space-Fill`, `Stick`, ซ่อน/แสดง Hydrogens, ป้ายชื่ออะตอม, Hover Tooltip)
- **Continuous Lead Optimization Workflow (`Dock → Edit → Re-dock & Compare`):**
  - กล่อง **SMILES Card** ใต้ Info Card แสดง SMILES ของโมเลกุลปัจจุบันหรือลิแกนด์ที่กำลัง Dock พร้อมปุ่ม `Copy` และ `Edit`
  - กด **Edit** จะเปิดหน้า `/draw` พร้อมโครงสร้างและพารามิเตอร์ `backto` (บีบอัดด้วย `deflate-raw`) เมื่อแก้โครงสร้างแล้วกด **Re-dock & Compare in 3D →** จะนำกลับไปรัน Docking ตัวที่แก้ใหม่และจัดอันดับเปรียบเทียบคู่กับสารต้นฉบับใน **Screening Ranking** โดยอัตโนมัติ
- **2D Molecule Sketcher & Synthetic Scheme Editor (`/draw`):**
  - วาดพันธะ (Snap 30°), แม่แบบวงแหวน 3–6 เหลี่ยม, เปลี่ยนชนิดธาตุ/ประจุ, Native 2D SDG Layout จาก SMILES (รองรับวง peri-fused ซับซ้อนอย่าง ergoline/pyrene), และโหมด **Synthetic Scheme** พร้อมลูกศรปฏิกิริยาทุกชนิด, รีเอเจนต์บน/ล่างลูกศร, ตัวห้อยสูตรเคมีอัตโนมัติ และ Export PNG 2×
- **Human Receptor Affinity Profile (Lazy Dropdown — 10 กลุ่มตัวรับ):**
  - พับซ่อนเป็น Dropdown ไว้ก่อนและเริ่มดึงข้อมูลจาก **PubChem + ChEMBL REST API** เฉพาะตอนเปิดดู ครอบคลุม `D1`, `D2`, `5-HT1A`, `5-HT2A`, `Glutamate`, `GABA-A`, `nAChR`, `mAChR`, `Adrenergic` และ `Histamine H1`
- **Database Library & Online Protein Search (`Molecules` / `Proteins` / `Online Search`):**
  - ค้นหาและนำเข้าโปรตีนโดยตรงจาก **UniProt REST API** และ **RCSB PDB Search/GraphQL API** พร้อมปุ่มลูกศร (`↑`) ส่งสารจาก Library เข้าทำ Docking ได้ในคลิกเดียว
- **Production-Ready AutoDock Vina & Batch Virtual Screening:**
  - รัน **AutoDock Vina** (`--seed 42`) อัตโนมัติเมื่อติดตั้ง `vina` + `openbabel` (พร้อม Preliminary Engine สำรอง), ปรับสไตล์โปรตีนและลิแกนด์แยกกัน, ปุ่ม **Center Ligand** ล็อกจุดหมุนรอบลิแกนด์, แสดงป้ายธาตุของลิแกนด์ที่กำลัง Dock, ล็อกมุมกล้องเมื่อสลับสารใน **Screening Ranking**, Export `.csv` / `.sdf` / `.pdb`
  - ป้องกันโหลดเกินบน Production: `VINA_CPU`, `VINA_NICE`, ตัวคุม `% CPU` ในตัว (`VINA_CPU_PERCENT`), แคช `receptor.pdbqt` และผล Docking ลง `docking_cache`, จำกัดคิว 3 งานพร้อมกัน + Rate Limit ต่อ IP + **Toast `%` ความคืบหน้า** แบบเรียลไทม์ (พร้อมยืด–หดแผงขวาหลบ Toast อัตโนมัติ)
- **Gemini AI Summary, Light/Dark Theme & Bilingual UI (`EN | TH`):**
  - สลับธีม **Light / Dark** (ตามธีมของอุปกรณ์อัตโนมัติ + ปุ่มพระอาทิตย์/พระจันทร์จำค่าใน `localStorage`), สลับภาษา **EN / TH** (ให้ Gemini ตอบตามภาษาที่เลือก), แถบประวัติพร้อมปุ่มเลื่อนซ้าย–ขวาไร้ scrollbar และ responsive control dock
- **Share Short Link (`/?s=...`) & `deflate-raw` URL Compression (`/?z=...`):**
  - ซิงค์ state ลง URL โดยบีบอัดด้วย `deflate-raw` + Base64URL อัตโนมัติเมื่อ URL ยาว (ไม่ใช้ DB) และมีปุ่ม **Share** สร้างลิงก์สั้น 8 ตัวอักษร (`/?s=xxxxxxxx`) เก็บลงตาราง `shared_states` (content-hash deduplication + ลบอัตโนมัติหลังไม่มีคนเปิดเกิน 90 วัน)
- **MariaDB / MySQL + Auto Schema Migrations (`mysql2`):**
  - ติดตามเวอร์ชัน Schema ใน `schema_migrations` และรัน Migration (`v1–v6`) อัตโนมัติตอนเปิดเซิร์ฟเวอร์ด้วย `GET_LOCK` พร้อม `GET /api/health`

---

## คู่มือการติดตั้งและใช้งาน

### ความต้องการของระบบ
- **Node.js v18+** (แนะนำ **v20 / v22 / v24 LTS**)
- **MariaDB 10.3+** หรือ **MySQL 8.0+**
- *(แนะนำสำหรับ Production — คำนวณ $\Delta G$ จริง)* **`autodock-vina`** และ **`openbabel`**

### ขั้นตอนการติดตั้ง
```bash
# 1. ติดตั้ง dependencies
npm install

# 2. สร้างไฟล์ .env และกำหนดค่าฐานข้อมูล + พอร์ต + Gemini API Key
cp .env.example .env
```

ตัวอย่างการตั้งค่าใน `.env`:
```env
# Gemini AI Summary
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_DEFAULT_MODEL=gemini-3.6-flash

# Server
PORT=3000
# HOST=127.0.0.1
# PUBLIC_URL=https://mol.yourdomain.com
# SHARE_TTL_DAYS=90

# MariaDB / MySQL (mysql2)
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_db_password
DB_NAME=phetamine
# DB_CONNECTION_LIMIT=10

# AutoDock Vina CPU Throttle & Anti-Abuse Queue Limits
VINA_CPU=1
VINA_CPU_PERCENT=50
VINA_NICE=15
VINA_MAX_CONCURRENT=3
DOCK_MAX_QUEUE=12
DOCK_RATE_LIMIT_PER_MIN=12
```

ติดตั้ง AutoDock Vina + Open Babel (ทางเลือกแต่แนะนำ):
```bash
# Ubuntu / Debian
sudo apt-get update && sudo apt-get install -y autodock-vina openbabel

# macOS
brew install autodock-vina open-babel
```

### การรันใช้งาน
```bash
# รันปกติ (สร้างฐานข้อมูลและรัน Schema Migrations v1–v6 อัตโนมัติตอนเปิดแอพ)
npm start

# โหมดพัฒนา (auto-reload เมื่อแก้โค้ด)
npm run dev
```

### การ Deploy บน Production Server ด้วย PM2
แนะนำให้รันใน **Fork Mode (1 โปรเซส)** เพื่อให้คิว Vina (`VINA_MAX_CONCURRENT=3`), Rate Limiter และ Job Progress ทำงานร่วมกันแม่นยำและประหยัดทรัพยากร:
```bash
pm2 start server.js -n phetamine
pm2 save
```
ตรวจสอบสถานะเซิร์ฟเวอร์และเวอร์ชัน Schema ได้ที่ `http://127.0.0.1:<PORT>/api/health`

### วิธีใช้งานเบื้องต้น
1. **ดูโมเลกุล, ADMET/BBB และ Receptor Affinity:** พิมพ์ชื่อ IUPAC (เช่น `clozapine`, `dopamine`, `lysergic acid`) แล้วกด **Generate** — กดเปิด Dropdown **Receptor Affinity** ด้านขวาเมื่อต้องการดูค่าจาก ChEMBL
2. **วาดโครงสร้าง 2 มิติ & แผนผังปฏิกิริยา:** กดปุ่ม **Draw** (หรือกด **Edit** ที่กล่อง SMILES ใต้ Info Card) เพื่อวาด/แก้โครงสร้าง, พิมพ์ SMILES ให้วาดทันที หรือเปิดโหมด **Synthetic Scheme** เพื่อเขียนสมการปฏิกิริยาและบันทึกเป็น PNG
3. **นำเข้าโปรตีน & ทำ Molecular Docking / Batch Screening:** กดปุ่ม **Library** → **Online Search** ค้นหาจาก UniProt / RCSB PDB (เช่น `DRD2`, `HTR2A`, `7JVR`) หรือกด **Import** อัปโหลด `.fasta` / `.sdf` / `.pdb` จากนั้นรัน Docking เดี่ยวหรือเปิด **Compare Multiple** เพื่อเทียบหลายสารบน **Screening Ranking**
4. **วนลูปปรับโครงสร้าง, สรุปผล AI & แชร์ลิงก์สั้น:** กด **Edit** บนลิแกนด์ที่กำลัง Dock เพื่อแก้โครงสร้างใน `/draw` แล้วส่งกลับมา **Re-dock & Compare** คู่กับสารเดิม, เปิดแท็บ **AI Summary** ให้ Gemini สรุปโพรงจับ หรือกดปุ่ม **Share** เพื่อคัดลอกลิงก์สั้น (`/?s=...`) แชร์ให้ทีมได้ทันที

---

## ความเป็นไปได้ในการพัฒนาต่อ

- **Interactive Binding Site / Grid Box Selector:** ให้ผู้ใช้คลิกเลือกกรดอะมิโนเป้าหมายหรือปรับตำแหน่ง/ขนาด Grid Box ของโพรงจับเองได้โดยตรงบน 3D Canvas (รองรับ Allosteric Sites)
- **Toxicity & PAINS Structural Alerts:** เพิ่มการตรวจจับโครงสร้างที่อาจเกิด False Positive (PAINS), hERG / Hepatotoxicity alerts และ Synthetic Accessibility Score (SA Score) ควบคู่กับ ADMET/BBB
- **2D Ligand Interaction Diagram & Multi-Database Aggregation:** เพิ่มแผนภาพอันตรกิริยา 2 มิติ (คล้าย LigPlot+) และรวมข้อมูลกลไกการออกฤทธิ์ (Agonist / Antagonist) จาก **IUPHAR/GtoPdb** และ **BindingDB**
- **MD Simulation Export / Trajectory Viewer:** ส่งออกสคริปต์เตรียมระบบสำหรับ **OpenMM / GROMACS** และรองรับการเปิดดู Trajectory การเคลื่อนไหวของโมเลกุลในเบราว์เซอร์
- **Shared Queue Store (Redis / DB Job Table):** เก็บสถานะ Docking Jobs ลงฐานข้อมูลหรือ Redis เพื่อรองรับการขยายเป็น PM2 Cluster Mode / Multi-Node Worker
