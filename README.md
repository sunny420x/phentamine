# Phetamine — 3D Molecular & Docking Studio

เว็บแอปพลิเคชันสำหรับแปลงชื่อสารเคมี **IUPAC → SMILES → โมเดล 3 มิติ**, ค้นหาค่า **Receptor Affinity** จากฐานข้อมูลชีวสารสนเทศ, ค้นหาและนำเข้าโปรตีนจาก **UniProt / RCSB PDB / FASTA / SDF / PDB**, ทำ **Molecular Docking** และ **Batch Virtual Screening** ด้วย **AutoDock Vina** (พร้อมระบบจำกัด CPU, คิว, แคชฐานข้อมูล และ Toast `%` แบบเรียลไทม์), และสรุปผลอันตรกิริยาในโพรงจับด้วย **Gemini AI** รองรับ UI สองภาษา (**EN / TH**)

---

## ตัวอย่างหน้าจอการใช้งาน

### 1. โมเลกุล 3 มิติจากชื่อ IUPAC และโปรไฟล์ Receptor Affinity (ChEMBL)
ตัวอย่างการค้นหา **Clozapine** (`3-chloro-6-(4-methylpiperazin-1-yl)-11H-benzo[b][1,4]benzodiazepine`) แสดงโครงสร้าง 3 มิติพร้อมค่า $K_i$ / $IC_{50}$ และ `pChEMBL` บนเป้าหมายมนุษย์ (`Homo sapiens`) ครบ 10 กลุ่มตัวรับ (`CHEMBL42`):

![3D Molecule Viewer and ChEMBL Receptor Affinity](docs/screenshots/01-molecule-receptor-affinity.png)

### 2. นำเข้าโปรตีน และ Molecular Docking ใน Binding Pocket
ตัวอย่าง **Human Dopamine D2 Receptor (`P14416` / `PDB: 7JVR`)** ทำ Docking ด้วย **Dopamine** (`4-(2-aminoethyl)benzene-1,2-diol`) แสดง Top 5 Poses, เส้นประอันตรกิริยา และกรดอะมิโนสำคัญรอบโพรงจับ (`ASP114`, `TYR416`, `PHE389`, `THR412`):

![Protein FASTA and Molecular Docking](docs/screenshots/02-protein-docking.png)

### 3. สรุปผล Pocket Interactions ด้วย Gemini AI
แท็บ **AI Summary** สร้าง Prompt สำเร็จรูปจากข้อมูลโปรตีน ลิแกนด์ และอันตรกิริยาในโพรงจับ ส่งให้ **Gemini API** (เลือกโมเดลได้ และตอบตามภาษา UI ที่เลือก EN/TH) เพื่ออธิบายบทบาทของกรดอะมิโนแต่ละตำแหน่งในภาพรวม:

![Gemini AI Pocket Interaction Summary](docs/screenshots/03-ai-summary.png)

---

## ฟังก์ชันหลักของระบบ

- **IUPAC → SMILES → 3D Conformer (Client + Server):**
  - แปลงชื่อ IUPAC เป็น SMILES ผ่านระบบ 3 ชั้น: **Database Cache → Local Systematic IUPAC Parser (ออฟไลน์) → PubChem / NCI OPSIN (ออนไลน์)**
  - สร้างพิกัด 3 มิติในเบราว์เซอร์ด้วย Ring-aware VSEPR + Force-Field Optimizer (FIRE) และเรนเดอร์ด้วย **Three.js** (`Ball & Stick`, `Space-Fill`, `Stick`, ซ่อน/แสดง Hydrogens, ป้ายชื่ออะตอม, Hover Tooltip และคำนวณสูตรเคมี/มวลโมเลกุล)
- **Human Receptor Affinity Profile (10 กลุ่มตัวรับ):**
  - จับคู่ SMILES → `InChIKey` (PubChem) → ดึงค่า $K_i, K_d, IC_{50}, EC_{50}$ และ `pChEMBL` จาก **ChEMBL REST API** สำหรับ `D1`, `D2`, `5-HT1A`, `5-HT2A`, `Glutamate`, `GABA-A`, `nAChR`, `mAChR`, `Adrenergic` และ `Histamine H1`
- **Database Library & Online Protein Search (`Molecules` / `Proteins` / `Online Search`):**
  - จัดเก็บโมเลกุลที่เคยค้นหาและโปรตีนที่เคยนำเข้าไว้ใน **MariaDB / MySQL** พร้อมค้นหาและนำเข้าโปรตีนจากภายนอกได้โดยตรงผ่าน **UniProt REST API** และ **RCSB PDB Search/GraphQL API** (บันทึกเข้าคลังหรือเปิดขึ้น Canvas ได้ทันที)
  - มีปุ่มลูกศร (`↑`) ในแฟ้ม Molecules เพื่อส่งโมเลกุลเข้าทำ Docking กับโปรตีนที่กำลังเปิดอยู่ได้ทันที
- **Structure Export & Round-Trip Import (`.sdf`, `.mol`, `.pdb`, `.fasta`):**
  - ส่งออกโมเลกุล, โปรตีน, Multi-Pose SDF หรือ **Docked Complex (`.pdb`)** ไปเปิดต่อใน **PyMOL / ChimeraX / Mol\* / Avogadro** และสามารถนำเข้าไฟล์ที่ส่งออกกลับมาเปิดบน Phetamine ได้ครบทั้งโครงสร้างและผล Docking
- **Hybrid Molecular Docking & Batch Virtual Screening (Production-Ready AutoDock Vina):**
  - **รองรับ AutoDock Vina อัตโนมัติ:** หากติดตั้ง `vina` + `openbabel` ระบบจะคำนวณ $\Delta G$ จริงด้วย `--seed 42` พร้อมปรับสไตล์โปรตีน (`Ribbon` / `Surface` / `Cα Trace`) และสไตล์ลิแกนด์ (`Ball & Stick` / `Space-Fill` / `Stick`) แยกกันได้ (หากไม่มี Vina จะใช้ Built-in Preliminary Engine ใน JavaScript)
  - **Batch Virtual Screening & Screening Ranking:** เปรียบเทียบหลายโมเลกุลพร้อมกันบนโพรงจับเดียวกัน จัดอันดับคะแนนบน Leaderboard, ส่งออกเป็น `.csv`, และสลับดูแต่ละสารโดยล็อกมุมกล้องปัจจุบันไว้ให้เทียบตำแหน่งได้ทันที
  - **Production Safeguards & Live Progress:** จำกัดคอร์ (`VINA_CPU`), ลด OS priority (`VINA_NICE`), จำกัด `% CPU` ในตัว (`VINA_CPU_PERCENT`), แคช `receptor.pdbqt` และแคชผล Docking ลงตาราง `docking_cache` (พร้อมปุ่ม `↻ Re-dock`), จำกัดคิวสูงสุด `3` งานพร้อมกัน + Rate Limit ต่อ IP, และแสดง **Toast `%` ความคืบหน้าของ Vina มุมขวาล่าง** แบบเรียลไทม์ผ่าน Async Job API (`/api/dock/jobs`)
- **Gemini AI Summary & Bilingual UI (`EN | TH`):**
  - ดึงรายชื่อโมเดล Gemini ล่าสุดจาก `.env`, ดูตัวอย่าง Prompt ก่อนส่ง, สลับภาษา UI อังกฤษ/ไทย (จำค่าใน `localStorage`) โดย Gemini จะสรุปคำตอบตามภาษาที่เลือก
- **Shareable URL States & Browser History:**
  - ซิงค์สถานะการทำงานทั้งหมดลง URL Query Params (โมเลกุล, โปรตีน, แท็บ, โมเลกุลที่ Dock, Pose, รายการ **Screening Ranking**, และสไตล์การแสดงผล) ทำให้รีเฟรชหน้า กด Back/Forward หรือส่งลิงก์ให้ผู้อื่นเปิดกลับมาที่จุดเดิมได้ทันที พร้อม meta `og:image` สำหรับแชร์บนโซเชียล
- **MariaDB / MySQL + Auto Schema Migrations (`mysql2`):**
  - ติดตามเวอร์ชัน Schema ในตาราง `schema_migrations` และรัน Migration (`v1–v5`) ให้อัตโนมัติตอนเปิดเซิร์ฟเวอร์ (ป้องกัน race condition ด้วย `GET_LOCK`) พร้อม endpoint `GET /api/health` ตรวจสอบสถานะฐานข้อมูลและเวอร์ชัน Schema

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
GEMINI_DEFAULT_MODEL=gemini-3.5-flash-lite

# Server
PORT=3000
# HOST=127.0.0.1
# PUBLIC_URL=https://mol.yourdomain.com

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
# รันปกติ (สร้างฐานข้อมูลและรัน Schema Migrations อัตโนมัติตอนเปิดแอพ)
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
1. **ดูโมเลกุลและ Receptor Affinity:** พิมพ์ชื่อ IUPAC (เช่น `clozapine`, `dopamine`, `2-acetoxybenzoic acid`) แล้วกด **Generate**
2. **เปิดคลังข้อมูล / ค้นหาโปรตีนออนไลน์:** กดปุ่ม **Library** → แท็บ **Online Search** ค้นหาชื่อโปรตีน/ยีน/PDB ID (เช่น `DRD2`, `HTR2A`, `ACE2`, `7JVR`) แล้วกด **Import & Open** หรือ **+ Save** (หรือกดปุ่ม **Import** เพื่ออัปโหลด `.fasta`, `.sdf`, `.mol`, `.pdb`)
3. **ทำ Molecular Docking & Batch Screening:** ในแท็บ **Docking** เลือกสารจากประวัติ, กดลูกศร `↑` จาก Library, หรือเปิด **Compare Multiple** เพื่อรัน Batch Screening เปรียบเทียบหลายโมเลกุลบน Screening Ranking และปรับสไตล์โปรตีน/ลิแกนด์แยกกันที่แถบด้านล่าง
4. **สรุปผลด้วย AI & แชร์ลิงก์:** กดแท็บ **AI Summary** เพื่อวิเคราะห์ Pocket Interactions ด้วย Gemini AI หรือคัดลอก URL ปัจจุบัน (พร้อม Query Params) เพื่อแชร์หน้าผลลัพธ์ให้ผู้อื่นเปิดดูต่อได้ทันที

---

## ความเป็นไปได้ในการพัฒนาต่อ

- **Binding Site / Grid Box Selector:** ให้ผู้ใช้คลิกเลือกกรดอะมิโนเป้าหมายหรือปรับตำแหน่ง/ขนาด Grid Box ของโพรงจับเองได้โดยตรงบน 3D Canvas (รองรับ Allosteric Sites)
- **ADMET & Drug-Likeness Profiling:** คำนวณ Lipinski's Rule of 5, LogP, TPSA, BBB Permeability และ PAINS / Toxicity alerts ควบคู่กับค่า Receptor Affinity และ Docking Score
- **2D Ligand Interaction Diagram & Multi-Database Aggregation:** เพิ่มแผนภาพอันตรกิริยาแบบ 2 มิติ (คล้าย LigPlot+) และรวมข้อมูลกลไกการออกฤทธิ์ (Agonist / Antagonist) จาก **IUPHAR Guide to PHARMACOLOGY (GtoPdb)** และ **BindingDB**
- **MD Simulation Export / Trajectory Viewer:** ส่งออกสคริปต์เตรียมระบบสำหรับ **OpenMM / GROMACS** และรองรับการเปิดดูไฟล์ Trajectory การเคลื่อนไหวของโมเลกุลในเบราว์เซอร์
- **Shared Queue Store (Redis / DB Job Table):** เก็บสถานะ Docking Jobs ลงฐานข้อมูลหรือ Redis เพื่อรองรับการขยายเป็น PM2 Cluster Mode / Multi-Node Worker
