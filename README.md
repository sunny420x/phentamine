# Phetamine — 3D Molecular Studio

เว็บแอปพลิเคชันสำหรับแปลงชื่อสารเคมี **IUPAC → SMILES → โมเดล 3 มิติ**, ค้นหาค่า **Receptor Affinity** จากฐานข้อมูลชีวสารสนเทศ, นำเข้าลำดับโปรตีน **FASTA** เพื่อดึงโครงสร้าง 3 มิติจาก **AlphaFold DB / RCSB PDB**, ทำ **Molecular Docking** เบื้องต้น และสรุปผลอันตรกิริยาในโพรงจับด้วย **Gemini AI**

---

## ตัวอย่างหน้าจอการใช้งาน

### 1. โมเลกุล 3 มิติจากชื่อ IUPAC และโปรไฟล์ Receptor Affinity (ChEMBL)
ตัวอย่างการค้นหา **Clozapine** (`3-chloro-6-(4-methylpiperazin-1-yl)-11H-benzo[b][1,4]benzodiazepine`) แสดงโครงสร้าง 3 มิติพร้อมค่า $K_i$ / $IC_{50}$ และ `pChEMBL` บนเป้าหมายมนุษย์ (`Homo sapiens`) ครบ 10 กลุ่มตัวรับ (`CHEMBL42`):

![3D Molecule Viewer and ChEMBL Receptor Affinity](docs/screenshots/01-molecule-receptor-affinity.png)

### 2. นำเข้าโปรตีน FASTA และ Molecular Docking ใน Binding Pocket
ตัวอย่างการนำเข้า **Human Dopamine D2 Receptor (`P14416` / `PDB: 7JVR`)** จาก FASTA และทำ Docking ด้วย **Dopamine** (`4-(2-aminoethyl)benzene-1,2-diol`) แสดง Top 5 Poses, เส้นประอันตรกิริยา และกรดอะมิโนสำคัญรอบโพรงจับ (`ASP114`, `TYR416`, `PHE389`, `THR412`):

![Protein FASTA and Molecular Docking](docs/screenshots/02-protein-docking.png)

### 3. สรุปผล Pocket Interactions ด้วย Gemini AI
แท็บ **AI Summary** สร้าง Prompt สำเร็จรูปจากข้อมูลโปรตีน ลิแกนด์ และอันตรกิริยาในโพรงจับ ส่งให้ **Gemini API** (เลือกโมเดลได้) เพื่ออธิบายบทบาทของกรดอะมิโนแต่ละตำแหน่งในภาพรวม:

![Gemini AI Pocket Interaction Summary](docs/screenshots/03-ai-summary.png)

---

## ฟังก์ชันหลักของระบบ

- **IUPAC → SMILES → 3D Conformer (Client + Server):**
  - แปลงชื่อ IUPAC เป็น SMILES ผ่านระบบ 3 ชั้น: **SQLite Cache → Local Systematic IUPAC Parser (ออฟไลน์) → PubChem / NCI OPSIN (ออนไลน์)**
  - สร้างพิกัด 3 มิติในเบราว์เซอร์ด้วย Ring-aware VSEPR + Force-Field Optimizer (FIRE) พร้อมเรนเดอร์ด้วย **Three.js** (โหมด `Ball & Stick`, `Space-Fill`, `Stick`, ซ่อน/แสดง Hydrogens, ป้ายชื่ออะตอม, Hover Tooltip และคำนวณสูตรเคมี/มวลโมเลกุล)
- **Search History & Caching บน SQLite:**
  - เก็บประวัติการค้นหา (`search_history`), แคชค่า Receptor (`receptor_cache`) และแคชโครงสร้างโปรตีน (`protein_cache`) ลงไฟล์ `data/history.db` ผ่าน `node:sqlite` พร้อมเรนเดอร์หน้าแรกฝั่งเซิร์ฟเวอร์ด้วย **Express.js + EJS**
- **Human Receptor Affinity Profile (10 กลุ่มตัวรับ):**
  - จับคู่ SMILES → `InChIKey` (PubChem) → ดึงค่า $K_i, K_d, IC_{50}, EC_{50}$ และ `pChEMBL` จาก **ChEMBL REST API** สำหรับ `D1`, `D2`, `5-HT1A`, `5-HT2A`, `Glutamate`, `GABA-A`, `nAChR`, `mAChR`, `Adrenergic` และ `Histamine H1`
- **FASTA Protein 3D Viewer:**
  - อัปโหลดไฟล์ `.fasta/.fa/.faa` หรือวางข้อความ (รองรับ Multi-FASTA) คำนวณมวลโมเลกุล (`kDa`), `pI`, `GRAVY`, ประจุที่ pH 7.4 และดึงโครงสร้าง 3 มิติจาก **AlphaFold DB / RCSB PDB / ESMFold** พร้อมโหมดสี `Spectrum`, `pLDDT`, `Secondary`
- **Hybrid Molecular Docking:**
  - เลือกลิแกนด์จาก `History` หรือค้นหา IUPAC ใหม่เพื่อทำ Docking บนโปรตีนที่เปิดอยู่ ตรวจหาโพรงจับอัตโนมัติ (จาก Co-ligand ใน PDB หรือ 3D Cavity Search) แสดง Top 5 Poses, H-Bond / Salt Bridge / Hydrophobic contacts และปุ่ม `Focus Pocket`
  - **รองรับ AutoDock Vina อัตโนมัติ:** หากติดตั้ง `vina` + `obabel` ในเครื่อง ระบบจะสลับไปคำนวณด้วย AutoDock Vina จริงทันที (หากไม่มีจะใช้ Built-in Preliminary Docking Engine ใน JavaScript)
- **Gemini AI Summary:**
  - ดึงรายชื่อโมเดล Gemini ที่ใช้งานได้จากคีย์ใน `.env`, ดูตัวอย่าง Prompt ก่อนส่ง และสรุปความหมายของ Pocket Interactions ในแต่ละ Pose

---

## คู่มือการติดตั้งและใช้งาน

### ความต้องการของระบบ
- **Node.js v22.5+** (แนะนำ v24/v26 ที่มี `node:sqlite` และ `fetch` ในตัว)
- *(ทางเลือก — สำหรับคำนวณ $\Delta G$ ด้วย AutoDock Vina จริง)* ติดตั้ง `autodock-vina` และ `open-babel`

### ขั้นตอนการติดตั้ง
```bash
# 1. ติดตั้ง dependencies
npm install

# 2. ตั้งค่า Gemini API Key (สำหรับแท็บ AI Summary)
cp .env.example .env
# เปิดไฟล์ .env แล้วใส่ค่า GEMINI_API_KEY=<your-api-key>

# 3. (ทางเลือกบน macOS) ติดตั้ง AutoDock Vina + Open Babel
brew install autodock-vina open-babel
```

### การรันใช้งาน
```bash
# รันปกติ
npm start

# หรือรันโหมดพัฒนา (auto-reload เมื่อแก้โค้ด)
npm run dev
```
เปิดเบราว์เซอร์ไปที่ `http://127.0.0.1:3000`

### วิธีใช้งานเบื้องต้น
1. **ดูโมเลกุลและ Receptor Affinity:** พิมพ์ชื่อ IUPAC (เช่น `clozapine`, `dopamine`, `2-acetoxybenzoic acid`) แล้วกด **Generate**
2. **นำเข้าโปรตีนจาก FASTA:** กดปุ่ม **FASTA Import Protein** ด้านบนขวา อัปโหลดไฟล์ `.fasta` หรือเลือกโปรตีนตัวอย่าง (เช่น *Dopamine D2 Receptor*) แล้วกด **Build 3D Structure**
3. **ทำ Molecular Docking:** ในแท็บ **Docking** ด้านขวา กดเลือกสารจากประวัติหรือพิมพ์ชื่อ IUPAC ใหม่เพื่อ Dock → สลับดู `Pose #1–#5` และกด **Focus Pocket**
4. **สรุปผลด้วย AI:** กดแท็บ **AI Summary** → เลือกโมเดล Gemini → กด **Generate AI Summary**

---

## ความเป็นไปได้ในการพัฒนาต่อ

- **Flexible Ligand / Side-Chain Docking & Binding Site Selection:** รองรับการปรับมุมบิด (torsional flexibility) ของลิแกนด์ใน JS Engine และให้ผู้ใช้คลิกเลือกจุดศูนย์กลาง/ขนาด Grid Box ของโพรงจับเองบน 3D canvas
- **Batch Virtual Screening:** นำเข้าชุดลิแกนด์หลายตัว (CSV / SDF / SMILES list) เพื่อทำ Docking เปรียบเทียบคะแนนและจัดอันดับ Hit Compounds บนโปรตีนเป้าหมายเดียวกัน
- **ADMET & Drug-Likeness Profiling:** คำนวณ Lipinski's Rule of 5, LogP, TPSA, BBB Permeability และ Toxicity alerts ควบคู่กับค่า Receptor Affinity
- **Export & Sharing:** ส่งออกโครงสร้างเป็น `.sdf`, `.pdb`, ภาพความละเอียดสูง (`.png`) และรายงานผล Docking + AI Summary เป็น PDF/Markdown
- **2D Ligand Interaction Diagram & Multi-Database Aggregation:** เพิ่มแผนภาพอันตรกิริยาแบบ 2 มิติ (คล้าย LigPlot+) และรวมข้อมูลกลไกการออกฤทธิ์ (Agonist / Antagonist) จาก **IUPHAR Guide to PHARMACOLOGY (GtoPdb)** และ **BindingDB**
