/**
 * renderer3d.js
 * Three.js 3D Molecule Renderer with:
 * - Glossy studio lighting (RoomEnvironment IBL + 3-point lights)
 * - Ball-and-Stick, Space-Filling (CPK), and Stick modes
 * - Split-color single, double (in-plane), triple, and aromatic (inward dashed) bonds
 * - Instant toggle for Hydrogens (H) and crisp screen-projected Atom Labels
 * - Smooth camera framing, OrbitControls, Auto-Rotate, and Atom Hover Raycasting
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getElementData, formatCharge } from './chemistry.js';

const UP_VEC = new THREE.Vector3(0, 1, 0);

export class MoleculeRenderer3D {
    constructor(canvas, labelsContainer, onHoverAtom = null, onHoverResidue = null, onLigandCenterChange = null) {
        this.canvas = canvas;
        this.labelsContainer = labelsContainer;
        this.onHoverAtom = onHoverAtom;
        this.onHoverResidue = onHoverResidue;
        this.onLigandCenterChange = onLigandCenterChange;
        this.isLigandCentered = false;

        this.renderKind = 'molecule'; // 'molecule' | 'protein'
        this.molecule = null;
        this.proteinData = null;
        this.proteinColorScheme = 'spectrum'; // 'spectrum' | 'plddt' | 'secondary'
        this.displayMode = 'ball-and-stick'; // 'ball-and-stick' | 'space-filling' | 'stick'
        this.ligandDisplayMode = 'ball-and-stick'; // 'ball-and-stick' | 'space-filling' | 'stick'
        this.showHydrogens = true;
        this.showLabels = false;
        this.autoRotate = false;

        this.atomMeshes = [];
        this.bondEntries = [];
        this.labelEntries = [];
        this.dockingLabelEntries = [];
        this.dockingLigandLabelEntries = [];
        this.gridBoxLabelEntries = [];
        this.proteinPickMeshes = [];
        this.proteinHoverMarker = null;
        this.activeDockedPose = null;
        this.disposableGeometries = [];
        this.disposableMaterials = [];
        this.dockingDisposables = [];
        this.gridBoxDisposables = [];
        this.materialCache = new Map();
        this.hoveredAtomIndex = -1;
        this._activeHighlightMat = null;

        // Smooth camera transition state
        this.cameraTransition = null;
        this.defaultCameraPos = new THREE.Vector3(0, 1.5, 10);
        this.defaultTarget = new THREE.Vector3(0, 0, 0);

        this._initScene();
        this._initInteraction();
        this._startLoop();
    }

    _initScene() {
        this.scene = new THREE.Scene();

        const width = this.canvas.clientWidth || window.innerWidth;
        const height = this.canvas.clientHeight || window.innerHeight;

        this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 300);
        this.camera.position.copy(this.defaultCameraPos);

        this.renderer = new THREE.WebGLRenderer({
            canvas: this.canvas,
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
        });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.setSize(width, height, false);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.08;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;

        // Studio reflections via RoomEnvironment
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        this.scene.environment = this.envRT.texture;
        this.scene.environmentIntensity = 0.55;
        pmrem.dispose();

        // 3-point studio lighting
        const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x0f172a, 0.65);
        this.scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
        keyLight.position.set(10, 14, 12);
        this.scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.65);
        rimLight.position.set(-12, -6, -10);
        this.scene.add(rimLight);

        const fillLight = new THREE.DirectionalLight(0xfef3c7, 0.35);
        fillLight.position.set(-10, 6, 10);
        this.scene.add(fillLight);

        // OrbitControls
        this.controls = new OrbitControls(this.camera, this.canvas);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.07;
        this.controls.rotateSpeed = 0.85;
        this.controls.zoomSpeed = 0.95;
        this.controls.panSpeed = 0.75;
        this.controls.minDistance = 1.8;
        this.controls.maxDistance = 85;
        this.controls.autoRotate = this.autoRotate;
        this.controls.autoRotateSpeed = 1.6;

        // Cancel smooth camera lerp if user starts dragging
        this.controls.addEventListener('start', () => {
            this.cameraTransition = null;
        });

        // Release ligand-center toggle if user pans the orbit target away from the ligand
        this.controls.addEventListener('change', () => {
            if (this.isLigandCentered && !this.cameraTransition) {
                const ligCenter = this.getDockedLigandCenter();
                if (ligCenter && this.controls.target.distanceToSquared(ligCenter) > 1.44) {
                    this._setLigandCentered(false);
                }
            }
        });

        // Root group for molecule/protein meshes
        this.moleculeGroup = new THREE.Group();
        this.scene.add(this.moleculeGroup);

        // Separate overlay group for docked ligand + interaction lines (avoids rebuilding protein ribbon)
        this.dockingGroup = new THREE.Group();
        this.scene.add(this.dockingGroup);

        // Separate overlay group for Interactive Binding Site / Grid Box wireframe & target residue highlights
        this.gridBoxGroup = new THREE.Group();
        this.scene.add(this.gridBoxGroup);

        // Reusable shared geometries
        this.sphereGeo = new THREE.SphereGeometry(1, 36, 28);
        this.cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, false);

        // Resize handling
        this._resizeObserver = new ResizeObserver(() => this._handleResize());
        this._resizeObserver.observe(this.canvas.parentElement || document.body);
        window.addEventListener('resize', () => this._handleResize());
    }

    _initInteraction() {
        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2(-99, -99);
        this._isPointerDown = false;

        this.canvas.addEventListener('pointerdown', () => {
            this._isPointerDown = true;
        });
        window.addEventListener('pointerup', () => {
            this._isPointerDown = false;
        });

        this.canvas.addEventListener('pointermove', (e) => {
            if (this._isPointerDown) {
                this._clearHover();
                return;
            }
            const rect = this.canvas.getBoundingClientRect();
            this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            this._checkHover(e.clientX, e.clientY);
        });

        this.canvas.addEventListener('pointerleave', () => {
            this._clearHover();
        });
    }

    _checkHover(clientX, clientY) {
        if (this.renderKind === 'protein') {
            if (this.proteinPickMeshes.length === 0) return;
            this.raycaster.setFromCamera(this.pointer, this.camera);
            const hits = this.raycaster.intersectObjects(this.proteinPickMeshes, false);
            if (hits.length > 0 && hits[0].instanceId !== undefined) {
                const hit = hits[0];
                const residues = hit.object.userData.residues;
                const res = residues?.[hit.instanceId];
                if (res) {
                    this.canvas.style.cursor = 'pointer';
                    if (this.proteinHoverMarker) {
                        this.proteinHoverMarker.position.set(res.x, res.y, res.z);
                        this.proteinHoverMarker.visible = true;
                    }
                    if (this.onHoverResidue) {
                        this.onHoverResidue(res, clientX, clientY);
                    }
                    return;
                }
            }
            this._clearHover();
            return;
        }

        if (!this.molecule || this.atomMeshes.length === 0) return;

        const visibleMeshes = this.atomMeshes.filter((m) => m.visible);
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hits = this.raycaster.intersectObjects(visibleMeshes, false);

        if (hits.length > 0) {
            const mesh = hits[0].object;
            const atomIdx = mesh.userData.atomIndex;
            if (atomIdx !== this.hoveredAtomIndex) {
                this._setHoverHighlight(atomIdx);
            }
            this.canvas.style.cursor = 'pointer';
            if (this.onHoverAtom) {
                this.onHoverAtom(this.molecule.atoms[atomIdx], clientX, clientY);
            }
        } else {
            this._clearHover();
        }
    }

    _setHoverHighlight(atomIdx) {
        // Restore previous & dispose temporary highlight material
        if (this.hoveredAtomIndex >= 0 && this.atomMeshes[this.hoveredAtomIndex]) {
            const prevMesh = this.atomMeshes[this.hoveredAtomIndex];
            prevMesh.material = prevMesh.userData.baseMaterial;
        }
        if (this._activeHighlightMat) {
            this._activeHighlightMat.dispose();
            this._activeHighlightMat = null;
        }
        this.hoveredAtomIndex = atomIdx;
        if (atomIdx >= 0 && this.atomMeshes[atomIdx]) {
            const mesh = this.atomMeshes[atomIdx];
            const highlightMat = mesh.userData.baseMaterial.clone();
            highlightMat.emissive = new THREE.Color(0x38bdf8);
            highlightMat.emissiveIntensity = 0.42;
            mesh.material = highlightMat;
            this._activeHighlightMat = highlightMat;
        }
    }

    _clearHover() {
        if (this.hoveredAtomIndex >= 0) {
            this._setHoverHighlight(-1);
        }
        if (this.proteinHoverMarker) {
            this.proteinHoverMarker.visible = false;
        }
        this.canvas.style.cursor = 'grab';
        if (this.onHoverAtom) {
            this.onHoverAtom(null, 0, 0);
        }
        if (this.onHoverResidue) {
            this.onHoverResidue(null, 0, 0);
        }
    }

    _getAtomMaterial(elementSymbol) {
        const key = `atom:${elementSymbol}`;
        if (this.materialCache.has(key)) {
            return this.materialCache.get(key);
        }
        const el = getElementData(elementSymbol);
        const mat = new THREE.MeshPhysicalMaterial({
            color: el.color,
            roughness: elementSymbol === 'H' ? 0.22 : 0.28,
            metalness: 0.05,
            clearcoat: 0.45,
            clearcoatRoughness: 0.16,
        });
        this.materialCache.set(key, mat);
        return mat;
    }

    _getBondMaterial(elementSymbol, isDashed = false) {
        const key = `bond:${elementSymbol}:${isDashed ? 'dash' : 'solid'}`;
        if (this.materialCache.has(key)) {
            return this.materialCache.get(key);
        }
        const el = getElementData(elementSymbol);
        const baseColor = new THREE.Color(el.color);
        if (isDashed) {
            baseColor.lerp(new THREE.Color(0x94a3b8), 0.35);
        }
        const mat = new THREE.MeshStandardMaterial({
            color: baseColor,
            roughness: 0.36,
            metalness: 0.08,
        });
        this.materialCache.set(key, mat);
        return mat;
    }

    _getAtomRadius(elementSymbol, mode) {
        const el = getElementData(elementSymbol);
        if (mode === 'space-filling') {
            return el.vdwRadius * 0.88;
        }
        if (mode === 'stick') {
            return 0.145;
        }
        // ball-and-stick
        if (elementSymbol === 'H') return 0.25;
        return Math.max(0.32, Math.min(0.56, el.covRadius * 0.52));
    }

    /**
     * Loads a new small molecule and renders it in 3D.
     */
    setMolecule(molecule, resetView = true) {
        this.clearDockedPose();
        this.clearGridBoxOverlay();
        this.renderKind = 'molecule';
        this.molecule = molecule;
        this.proteinData = null;
        this.controls.maxDistance = 85;
        this._clearHover();
        this._rebuildSceneObjects();
        if (resetView) {
            this.frameMolecule(true);
        }
    }

    /**
     * Loads a parsed protein structure (from AlphaFold DB / RCSB PDB / ESMFold / Schematic) and renders it in 3D.
     */
    setProtein(proteinData, resetView = true) {
        this.clearDockedPose();
        this.clearGridBoxOverlay();
        this.renderKind = 'protein';
        this.proteinData = proteinData;
        this.molecule = null;
        this.proteinColorScheme = proteinData?.structure?.hasPlddt ? 'plddt' : 'spectrum';
        this._clearHover();
        this._rebuildProteinObjects();
        if (resetView) {
            this.frameProtein(true);
        }
        return this.proteinColorScheme;
    }

    setProteinColorScheme(scheme) {
        if (this.proteinColorScheme === scheme) return;
        this.proteinColorScheme = scheme;
        if (this.renderKind === 'protein' && this.proteinData) {
            this._rebuildProteinObjects();
        }
    }

    setDisplayMode(mode) {
        if (this.displayMode === mode) return;
        this.displayMode = mode;
        if (this.renderKind === 'protein' && this.proteinData) {
            this._rebuildProteinObjects();
        } else if (this.molecule) {
            this._rebuildSceneObjects();
        }
    }

    setLigandDisplayMode(mode) {
        if (this.ligandDisplayMode === mode) return;
        this.ligandDisplayMode = mode;
        if (this.renderKind === 'protein' && this.activeDockedPose) {
            this.setDockedPose(this.activeDockedPose, { focusPocket: false });
        }
    }

    setShowHydrogens(show) {
        this.showHydrogens = show;
        this._applyVisibility();
    }

    setShowLabels(show) {
        this.showLabels = show;
        this._applyVisibility();
    }

    setAutoRotate(enabled) {
        this.autoRotate = enabled;
        this.controls.autoRotate = enabled;
    }

    resetCamera() {
        if (this.renderKind === 'protein') {
            this.frameProtein(true);
        } else {
            this.frameMolecule(true);
        }
    }

    _clearMoleculeGroup() {
        while (this.moleculeGroup.children.length > 0) {
            this.moleculeGroup.remove(this.moleculeGroup.children[0]);
        }
        for (const geo of this.disposableGeometries) geo.dispose();
        for (const mat of this.disposableMaterials) mat.dispose();
        this.disposableGeometries = [];
        this.disposableMaterials = [];
        this.atomMeshes = [];
        this.bondEntries = [];
        this.labelEntries = [];
        this.proteinPickMeshes = [];
        this.proteinHoverMarker = null;
        if (this.labelsContainer) {
            this.labelsContainer.innerHTML = '';
        }
        // Re-append docking labels if a docked pose is active (e.g. when changing protein color/mode)
        if (this.labelsContainer && this.dockingLabelEntries.length > 0) {
            for (const dl of this.dockingLabelEntries) {
                this.labelsContainer.appendChild(dl.el);
            }
        }
        if (this.labelsContainer && this.dockingLigandLabelEntries.length > 0) {
            for (const dl of this.dockingLigandLabelEntries) {
                this.labelsContainer.appendChild(dl.el);
            }
        }
        if (this.labelsContainer && this.gridBoxLabelEntries.length > 0) {
            for (const gl of this.gridBoxLabelEntries) {
                this.labelsContainer.appendChild(gl.el);
            }
        }
    }

    // --- Interactive Binding Site / Grid Box 3D Overlay ---

    clearGridBoxOverlay() {
        while (this.gridBoxGroup.children.length > 0) {
            this.gridBoxGroup.remove(this.gridBoxGroup.children[0]);
        }
        for (const res of this.gridBoxDisposables) {
            res.dispose?.();
        }
        this.gridBoxDisposables = [];
        for (const gl of this.gridBoxLabelEntries) {
            gl.el.remove();
        }
        this.gridBoxLabelEntries = [];
    }

    setGridBoxOverlay({ visible = true, center = null, size = 22, highlightResidues = [] } = {}) {
        this.clearGridBoxOverlay();
        if (!visible || !center) return;

        const safeSize = Math.max(14, Math.min(32, Number(size) || 22));
        const cx = Number(center.x) || 0;
        const cy = Number(center.y) || 0;
        const cz = Number(center.z) || 0;

        // 1. Wireframe cube showing exact AutoDock Vina search volume (size × size × size Å)
        const boxGeo = new THREE.BoxGeometry(safeSize, safeSize, safeSize);
        const edgesGeo = new THREE.EdgesGeometry(boxGeo);
        const wireMat = new THREE.LineBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.92,
        });
        const wireMesh = new THREE.LineSegments(edgesGeo, wireMat);
        wireMesh.position.set(cx, cy, cz);
        this.gridBoxGroup.add(wireMesh);

        // Subtle translucent interior faces so 3D depth of the box is immediately readable
        const fillMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.06,
            depthWrite: false,
            side: THREE.DoubleSide,
        });
        const fillMesh = new THREE.Mesh(boxGeo, fillMat);
        fillMesh.position.set(cx, cy, cz);
        this.gridBoxGroup.add(fillMesh);

        // Center anchor dot
        const centerMat = new THREE.MeshBasicMaterial({
            color: 0x34d399,
            transparent: true,
            opacity: 0.95,
        });
        const centerDot = new THREE.Mesh(this.sphereGeo, centerMat);
        centerDot.position.set(cx, cy, cz);
        centerDot.scale.setScalar(0.55);
        this.gridBoxGroup.add(centerDot);

        this.gridBoxDisposables.push(boxGeo, edgesGeo, wireMat, fillMat, centerMat);

        // 2. Highlight matched target pocket residues (e.g. ASN254, PHE171, TRP247, ILE274)
        if (Array.isArray(highlightResidues) && highlightResidues.length > 0) {
            const resMat = new THREE.MeshBasicMaterial({
                color: 0xf59e0b,
                transparent: true,
                opacity: 0.9,
            });
            this.gridBoxDisposables.push(resMat);

            for (const r of highlightResidues) {
                const pos = new THREE.Vector3(r.x, r.y, r.z);
                const sphere = new THREE.Mesh(this.sphereGeo, resMat);
                sphere.position.copy(pos);
                sphere.scale.setScalar(1.05);
                this.gridBoxGroup.add(sphere);

                if (this.labelsContainer) {
                    const el = document.createElement('div');
                    el.className = 'atom-label pocket-label gridbox-res-label';
                    el.style.display = 'flex';
                    el.textContent = r.label || `${r.resName || r.aa}${r.resSeq}`;
                    this.labelsContainer.appendChild(el);
                    this.gridBoxLabelEntries.push({
                        el,
                        worldPos: pos,
                        radius: 1.2,
                    });
                }
            }
        }
    }

    focusGridBox(center, size = 22, animate = true) {
        if (!center) return;
        const c = new THREE.Vector3(Number(center.x) || 0, Number(center.y) || 0, Number(center.z) || 0);
        const radius = Math.max((Number(size) || 22) * 0.72, 11);
        const fovRad = (this.camera.fov * Math.PI) / 180;
        const aspect = this.camera.aspect || 1;
        const vDist = radius / Math.sin(fovRad / 2);
        const hFov = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
        const hDist = radius / Math.sin(hFov / 2);
        const dist = Math.max(vDist, hDist) * 1.15;

        const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
        if (dir.lengthSq() < 1e-4) dir.set(0.22, 0.18, 0.96);
        dir.normalize();
        const targetPos = c.clone().addScaledVector(dir, dist);

        this._setLigandCentered(false);
        if (animate) {
            this.cameraTransition = {
                startPos: this.camera.position.clone(),
                endPos: targetPos,
                startTarget: this.controls.target.clone(),
                endTarget: c,
                progress: 0,
            };
        } else {
            this.camera.position.copy(targetPos);
            this.controls.target.copy(c);
            this.controls.update();
        }
    }

    // --- 3D Molecular Docking Complex Visualization ---

    _setLigandCentered(enabled) {
        const next = Boolean(enabled && this.activeDockedPose?.ligand?.atoms?.length);
        if (this.isLigandCentered === next) return;
        this.isLigandCentered = next;
        this.onLigandCenterChange?.(next);
    }

    getDockedLigandCenter() {
        const atoms = this.activeDockedPose?.ligand?.atoms;
        if (!atoms || atoms.length === 0) return null;
        const box = new THREE.Box3();
        for (const a of atoms) {
            box.expandByPoint(new THREE.Vector3(a.position.x, a.position.y, a.position.z));
        }
        const center = new THREE.Vector3();
        box.getCenter(center);
        return center;
    }

    clearDockedPose({ silentCenter = false } = {}) {
        while (this.dockingGroup.children.length > 0) {
            this.dockingGroup.remove(this.dockingGroup.children[0]);
        }
        for (const res of this.dockingDisposables) {
            res.dispose?.();
        }
        this.dockingDisposables = [];
        for (const dl of this.dockingLabelEntries) {
            dl.el.remove();
        }
        this.dockingLabelEntries = [];
        for (const dl of this.dockingLigandLabelEntries) {
            dl.el.remove();
        }
        this.dockingLigandLabelEntries = [];
        this.activeDockedPose = null;
        if (!silentCenter) {
            this._setLigandCentered(false);
        }
    }

    /**
     * Renders a docked ligand pose inside the active protein's binding pocket,
     * along with 3D dashed interaction lines (H-bond, salt bridge, hydrophobic)
     * and pocket residue anchor markers + labels.
     */
    setDockedPose(pose, { focusPocket = true } = {}) {
        const wasCentered = this.isLigandCentered;
        this.clearDockedPose({ silentCenter: true });
        if (!pose || !pose.ligand) {
            this._setLigandCentered(false);
            return;
        }

        this.activeDockedPose = pose;
        const { atoms, bonds } = pose.ligand;
        const ligMode = this.ligandDisplayMode || 'ball-and-stick';

        // 1. Render Docked Ligand Atoms (respects ligandDisplayMode: ball-and-stick | space-filling | stick)
        for (const atom of atoms) {
            if (!this.showHydrogens && atom.element === 'H') continue;
            const mat = this._getAtomMaterial(atom.element);
            let r;
            if (ligMode === 'space-filling') {
                r = this._getAtomRadius(atom.element, 'space-filling');
            } else if (ligMode === 'stick') {
                r = atom.element === 'H' ? 0.11 : 0.155;
            } else {
                r = atom.element === 'H' ? 0.24 : Math.max(0.38, Math.min(0.56, getElementData(atom.element).covRadius * 0.56));
            }
            const mesh = new THREE.Mesh(this.sphereGeo, mat);
            mesh.position.set(atom.position.x, atom.position.y, atom.position.z);
            mesh.scale.setScalar(r);
            this.dockingGroup.add(mesh);

            // Docked ligand element floating label (toggled with Labels button)
            if (this.labelsContainer) {
                const el = document.createElement('div');
                el.className = `atom-label atom-el-${atom.element.toLowerCase()}`;
                const chargeStr = formatCharge(atom.charge);
                el.textContent = `${atom.element}${chargeStr}`;
                el.style.display = this.showLabels ? 'flex' : 'none';
                this.labelsContainer.appendChild(el);
                this.dockingLigandLabelEntries.push({
                    el,
                    isHydrogen: atom.element === 'H',
                    worldPos: new THREE.Vector3(atom.position.x, atom.position.y, atom.position.z),
                    radius: r,
                });
            }
        }

        // 2. Render Docked Ligand Bonds (skipped in space-filling; thicker in stick mode)
        const baseR = ligMode === 'stick' ? 0.155 : 0.13;
        if (ligMode !== 'space-filling') for (const bond of bonds) {
            const atomA = atoms[bond.from];
            const atomB = atoms[bond.to];
            if (!atomA || !atomB) continue;
            if (!this.showHydrogens && (atomA.element === 'H' || atomB.element === 'H')) continue;

            const pA = new THREE.Vector3(atomA.position.x, atomA.position.y, atomA.position.z);
            const pB = new THREE.Vector3(atomB.position.x, atomB.position.y, atomB.position.z);
            const matA = this._getBondMaterial(atomA.element);
            const matB = this._getBondMaterial(atomB.element);

            const bondDir = new THREE.Vector3().subVectors(pB, pA).normalize();
            const perpRef = Math.abs(bondDir.x) < 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
            const offsetDir = new THREE.Vector3().crossVectors(bondDir, perpRef).normalize();

            if (bond.order === 2 || bond.order === 1.5) {
                const sep = 0.095;
                this._addSplitBondCylinder(
                    this.dockingGroup,
                    pA.clone().addScaledVector(offsetDir, sep),
                    pB.clone().addScaledVector(offsetDir, sep),
                    baseR * 0.72,
                    matA,
                    matB
                );
                this._addSplitBondCylinder(
                    this.dockingGroup,
                    pA.clone().addScaledVector(offsetDir, -sep),
                    pB.clone().addScaledVector(offsetDir, -sep),
                    baseR * 0.72,
                    matA,
                    matB
                );
            } else if (bond.order >= 3) {
                const sep = 0.12;
                this._addSplitBondCylinder(this.dockingGroup, pA, pB, baseR * 0.58, matA, matB);
                this._addSplitBondCylinder(
                    this.dockingGroup,
                    pA.clone().addScaledVector(offsetDir, sep),
                    pB.clone().addScaledVector(offsetDir, sep),
                    baseR * 0.58,
                    matA,
                    matB
                );
                this._addSplitBondCylinder(
                    this.dockingGroup,
                    pA.clone().addScaledVector(offsetDir, -sep),
                    pB.clone().addScaledVector(offsetDir, -sep),
                    baseR * 0.58,
                    matA,
                    matB
                );
            } else {
                const r = (atomA.element === 'H' || atomB.element === 'H') ? baseR * 0.75 : baseR;
                this._addSplitBondCylinder(this.dockingGroup, pA, pB, r, matA, matB);
            }
        }

        // 3. Render 3D Dashed Interaction Lines & Pocket Residue Anchors
        const interactionColors = {
            hbond: 0x38bdf8,
            'salt-bridge': 0xf472b6,
            'pi-stacking': 0xa78bfa,
            hydrophobic: 0xf59e0b,
        };

        const labeledResidues = new Set();
        for (const inter of pose.interactions || []) {
            const colorHex = interactionColors[inter.type] || 0x94a3b8;
            const pFrom = new THREE.Vector3(inter.from.x, inter.from.y, inter.from.z);
            const pTo = new THREE.Vector3(inter.to.x, inter.to.y, inter.to.z);

            const lineGeo = new THREE.BufferGeometry().setFromPoints([pFrom, pTo]);
            const lineMat = new THREE.LineDashedMaterial({
                color: colorHex,
                dashSize: 0.35,
                gapSize: 0.22,
                transparent: true,
                opacity: 0.92,
            });
            const line = new THREE.Line(lineGeo, lineMat);
            line.computeLineDistances();
            this.dockingGroup.add(line);
            this.dockingDisposables.push(lineGeo, lineMat);

            // Subtle glowing anchor sphere on the contacting protein atom
            const anchorMat = new THREE.MeshBasicMaterial({
                color: colorHex,
                transparent: true,
                opacity: 0.75,
            });
            const anchor = new THREE.Mesh(this.sphereGeo, anchorMat);
            anchor.position.copy(pTo);
            anchor.scale.setScalar(0.28);
            this.dockingGroup.add(anchor);
            this.dockingDisposables.push(anchorMat);

            // Pocket residue floating label
            if (this.labelsContainer && !labeledResidues.has(inter.residueLabel)) {
                labeledResidues.add(inter.residueLabel);
                const el = document.createElement('div');
                el.className = `atom-label pocket-label pocket-${inter.type}`;
                el.style.display = 'flex';
                el.textContent = `${inter.residueLabel} (${inter.distance}Å)`;
                this.labelsContainer.appendChild(el);
                this.dockingLabelEntries.push({
                    el,
                    worldPos: pTo.clone(),
                    radius: 0.5,
                });
            }
        }

        if (focusPocket) {
            this.focusDockedPocket(true);
        } else if (wasCentered) {
            this.recenterOnLigandPreserveView(true);
        } else {
            this._setLigandCentered(false);
        }
    }

    recenterOnLigandPreserveView(animate = true) {
        const center = this.getDockedLigandCenter();
        if (!center) return;

        const currentTarget = this.cameraTransition ? this.cameraTransition.endTarget : this.controls.target;
        const currentPos = this.cameraTransition ? this.cameraTransition.endPos : this.camera.position;
        const offset = new THREE.Vector3().subVectors(currentPos, currentTarget);
        const targetPos = center.clone().add(offset);

        this._setLigandCentered(true);

        if (animate) {
            this.cameraTransition = {
                startPos: this.camera.position.clone(),
                endPos: targetPos,
                startTarget: this.controls.target.clone(),
                endTarget: center,
                progress: 0,
            };
        } else {
            this.cameraTransition = null;
            this.camera.position.copy(targetPos);
            this.controls.target.copy(center);
            this.controls.update();
        }
    }

    toggleLigandCenter(animate = true) {
        if (!this.activeDockedPose?.ligand?.atoms?.length) return false;
        if (this.isLigandCentered) {
            this.frameProtein(animate);
            return false;
        }
        this.focusDockedPocket(animate);
        return true;
    }

    focusDockedPocket(animate = true) {
        const center = this.getDockedLigandCenter();
        if (!center) return;

        const box = new THREE.Box3();
        for (const a of this.activeDockedPose.ligand.atoms) {
            box.expandByPoint(new THREE.Vector3(a.position.x, a.position.y, a.position.z));
        }
        for (const inter of this.activeDockedPose.interactions || []) {
            box.expandByPoint(new THREE.Vector3(inter.to.x, inter.to.y, inter.to.z));
        }

        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);

        const radius = Math.max(sphere.radius + 3.0, 7.0);
        const fovRad = (this.camera.fov * Math.PI) / 180;
        const aspect = this.camera.aspect || 1;
        const vDist = radius / Math.sin(fovRad / 2);
        const hFov = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
        const hDist = radius / Math.sin(hFov / 2);
        const dist = Math.max(vDist, hDist) * 1.18;

        // Collect all protein C-alpha positions to avoid foreground ribbon occlusion
        const caPoints = [];
        for (const ch of this.proteinData?.structure?.chains || []) {
            for (const r of ch.residues) {
                caPoints.push(r);
            }
        }

        // Sample 32 candidate viewing directions on a Fibonacci sphere and pick the most unobstructed line of sight
        let bestDir = new THREE.Vector3(0.25, 0.20, 0.95).normalize();
        if (caPoints.length > 0) {
            let bestOcclusion = Infinity;
            const nSamples = 32;
            const golden = Math.PI * (3 - Math.sqrt(5));

            for (let s = 0; s < nSamples; s++) {
                const y = 1 - (s / (nSamples - 1)) * 2;
                const rad = Math.sqrt(Math.max(0, 1 - y * y));
                const theta = golden * s;
                const dx = Math.cos(theta) * rad;
                const dy = y;
                const dz = Math.sin(theta) * rad;

                // Score occlusion along a cone/cylinder from pocket center toward camera
                let occlusion = 0;
                for (let i = 0; i < caPoints.length; i++) {
                    const p = caPoints[i];
                    const vx = p.x - center.x;
                    const vy = p.y - center.y;
                    const vz = p.z - center.z;
                    const proj = vx * dx + vy * dy + vz * dz;
                    // Only residues in FRONT of the ligand (between pocket and camera) block the view
                    if (proj > 2.2 && proj < dist + 2.0) {
                        const perpSq = (vx * vx + vy * vy + vz * vz) - proj * proj;
                        // Wider cylinder closer to pocket mouth, weighted heavier when directly on center axis
                        const blockRadius = 4.6 + proj * 0.14;
                        if (perpSq < blockRadius * blockRadius) {
                            const weight = 1.0 / (1.0 + perpSq * 0.25);
                            occlusion += weight * (proj < 14 ? 2.5 : 1.0);
                        }
                    }
                }

                if (occlusion < bestOcclusion) {
                    bestOcclusion = occlusion;
                    bestDir.set(dx, dy, dz).normalize();
                }
            }
        }

        const targetPos = center.clone().addScaledVector(bestDir, dist);
        this._setLigandCentered(true);

        if (animate) {
            this.cameraTransition = {
                startPos: this.camera.position.clone(),
                endPos: targetPos,
                startTarget: this.controls.target.clone(),
                endTarget: center,
                progress: 0,
            };
        } else {
            this.camera.position.copy(targetPos);
            this.controls.target.copy(center);
            this.controls.update();
        }
    }

    /**
     * Computes a perpendicular offset vector for double/triple/aromatic bonds.
     * For aromatic bonds, points strictly INWARD toward the aromatic ring centroid.
     * For double bonds, lies inside the plane of connected substituents.
     */
    _computeBondOffsetDirection(bond, pA, pB, ringCentroids) {
        const { atoms, adj } = this.molecule;
        const bondDir = new THREE.Vector3().subVectors(pB, pA).normalize();

        // If aromatic bond inside a ring, orient toward ring centroid!
        if (bond.isAromatic) {
            const atomA = atoms[bond.from];
            const atomB = atoms[bond.to];
            const sharedRingId = atomA.ringIds.find((rid) => atomB.ringIds.includes(rid));
            if (sharedRingId !== undefined && ringCentroids.has(sharedRingId)) {
                const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
                const toCenter = new THREE.Vector3().subVectors(ringCentroids.get(sharedRingId), mid);
                toCenter.addScaledVector(bondDir, -toCenter.dot(bondDir));
                if (toCenter.lengthSq() > 1e-5) {
                    return toCenter.normalize();
                }
            }
        }

        // Otherwise find a neighbor of A or B to define the local molecular plane
        for (const [endIdx, otherIdx] of [[bond.from, bond.to], [bond.to, bond.from]]) {
            const endPos = endIdx === bond.from ? pA : pB;
            for (const nb of adj[endIdx]) {
                if (nb.to === otherIdx) continue;
                const nbAtom = atoms[nb.to];
                const nbPos = new THREE.Vector3(nbAtom.position.x, nbAtom.position.y, nbAtom.position.z);
                const v = new THREE.Vector3().subVectors(nbPos, endPos);
                // Project perpendicular to bondDir (in the plane of the substituent!)
                v.addScaledVector(bondDir, -v.dot(bondDir));
                if (v.lengthSq() > 1e-4) {
                    return v.normalize();
                }
            }
        }

        // Fallback arbitrary perpendicular
        const fallback = Math.abs(bondDir.x) < 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        return new THREE.Vector3().crossVectors(bondDir, fallback).normalize();
    }

    _createCylinderSegment(start, end, radius, material) {
        const vec = new THREE.Vector3().subVectors(end, start);
        const len = vec.length();
        if (len < 1e-5) return null;

        const mesh = new THREE.Mesh(this.cylinderGeo, material);
        mesh.scale.set(radius, len, radius);
        mesh.position.addVectors(start, end).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(UP_VEC, vec.clone().normalize());
        return mesh;
    }

    _addSplitBondCylinder(group, pA, pB, radius, matA, matB) {
        const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
        const segA = this._createCylinderSegment(pA, mid, radius, matA);
        const segB = this._createCylinderSegment(mid, pB, radius, matB);
        if (segA) group.add(segA);
        if (segB) group.add(segB);
    }

    _rebuildSceneObjects() {
        this._clearMoleculeGroup();
        if (!this.molecule) return;

        const { atoms, bonds, rings } = this.molecule;
        const mode = this.displayMode;

        // Precompute ring centroids for inward aromatic dashed bonds
        const ringCentroids = new Map();
        for (const ring of rings) {
            const c = new THREE.Vector3();
            for (const ai of ring.atoms) {
                const p = atoms[ai].position;
                c.add(new THREE.Vector3(p.x, p.y, p.z));
            }
            c.divideScalar(ring.atoms.length);
            ringCentroids.set(ring.id, c);
        }

        // 1. Create Atom Meshes & HTML Labels
        for (let i = 0; i < atoms.length; i++) {
            const atom = atoms[i];
            const mat = this._getAtomMaterial(atom.element);
            const radius = this._getAtomRadius(atom.element, mode);

            const mesh = new THREE.Mesh(this.sphereGeo, mat);
            mesh.position.set(atom.position.x, atom.position.y, atom.position.z);
            mesh.scale.setScalar(radius);
            mesh.userData = {
                atomIndex: i,
                element: atom.element,
                isHydrogen: atom.element === 'H',
                baseMaterial: mat,
            };

            this.moleculeGroup.add(mesh);
            this.atomMeshes.push(mesh);

            // Create floating label DOM node
            if (this.labelsContainer) {
                const el = document.createElement('div');
                el.className = `atom-label atom-el-${atom.element.toLowerCase()}`;
                const chargeStr = formatCharge(atom.charge);
                el.textContent = `${atom.element}${chargeStr}`;
                this.labelsContainer.appendChild(el);
                this.labelEntries.push({
                    el,
                    atomIndex: i,
                    isHydrogen: atom.element === 'H',
                    worldPos: new THREE.Vector3(atom.position.x, atom.position.y, atom.position.z),
                    radius,
                });
            }
        }

        // 2. Create Bond Meshes (skipped in space-filling mode)
        if (mode !== 'space-filling') {
            const baseRadius = mode === 'stick' ? 0.145 : 0.105;

            for (const bond of bonds) {
                const atomA = atoms[bond.from];
                const atomB = atoms[bond.to];
                const isHydrogenBond = atomA.element === 'H' || atomB.element === 'H';

                const pA = new THREE.Vector3(atomA.position.x, atomA.position.y, atomA.position.z);
                const pB = new THREE.Vector3(atomB.position.x, atomB.position.y, atomB.position.z);
                const matA = this._getBondMaterial(atomA.element);
                const matB = this._getBondMaterial(atomB.element);

                const bondGroup = new THREE.Group();
                const order = bond.order;

                if (order === 1) {
                    const r = isHydrogenBond ? baseRadius * 0.82 : baseRadius;
                    this._addSplitBondCylinder(bondGroup, pA, pB, r, matA, matB);
                } else if (order === 1.5) {
                    // Aromatic bond: 1 solid outer stick + 1 dashed inward stick
                    const offsetDir = this._computeBondOffsetDirection(bond, pA, pB, ringCentroids);
                    const sep = mode === 'stick' ? 0.11 : 0.095;
                    const solidR = baseRadius * 0.82;
                    const dashR = baseRadius * 0.56;

                    const sA = pA.clone().addScaledVector(offsetDir, -sep * 0.35);
                    const sB = pB.clone().addScaledVector(offsetDir, -sep * 0.35);
                    this._addSplitBondCylinder(bondGroup, sA, sB, solidR, matA, matB);

                    // Dashed inner pi-bond (3 clean dashes inset from atom centers)
                    const dStart = pA.clone().lerp(pB, 0.16).addScaledVector(offsetDir, sep * 1.15);
                    const dEnd = pA.clone().lerp(pB, 0.84).addScaledVector(offsetDir, sep * 1.15);
                    const dashMatA = this._getBondMaterial(atomA.element, true);
                    const dashMatB = this._getBondMaterial(atomB.element, true);
                    const numDashes = 3;
                    for (let d = 0; d < numDashes; d++) {
                        const t0 = d / numDashes + 0.05;
                        const t1 = (d + 1) / numDashes - 0.05;
                        const segStart = dStart.clone().lerp(dEnd, t0);
                        const segEnd = dStart.clone().lerp(dEnd, t1);
                        const segMat = (t0 + t1) * 0.5 < 0.5 ? dashMatA : dashMatB;
                        const seg = this._createCylinderSegment(segStart, segEnd, dashR, segMat);
                        if (seg) bondGroup.add(seg);
                    }
                } else if (order === 2) {
                    const offsetDir = this._computeBondOffsetDirection(bond, pA, pB, ringCentroids);
                    const sep = mode === 'stick' ? 0.105 : 0.095;
                    const r = baseRadius * 0.68;

                    const a1 = pA.clone().addScaledVector(offsetDir, sep);
                    const b1 = pB.clone().addScaledVector(offsetDir, sep);
                    const a2 = pA.clone().addScaledVector(offsetDir, -sep);
                    const b2 = pB.clone().addScaledVector(offsetDir, -sep);

                    this._addSplitBondCylinder(bondGroup, a1, b1, r, matA, matB);
                    this._addSplitBondCylinder(bondGroup, a2, b2, r, matA, matB);
                } else if (order >= 3) {
                    const offsetDir = this._computeBondOffsetDirection(bond, pA, pB, ringCentroids);
                    const sep = mode === 'stick' ? 0.125 : 0.115;
                    const r = baseRadius * 0.56;

                    this._addSplitBondCylinder(bondGroup, pA, pB, r, matA, matB);
                    this._addSplitBondCylinder(
                        bondGroup,
                        pA.clone().addScaledVector(offsetDir, sep),
                        pB.clone().addScaledVector(offsetDir, sep),
                        r,
                        matA,
                        matB
                    );
                    this._addSplitBondCylinder(
                        bondGroup,
                        pA.clone().addScaledVector(offsetDir, -sep),
                        pB.clone().addScaledVector(offsetDir, -sep),
                        r,
                        matA,
                        matB
                    );
                }

                this.moleculeGroup.add(bondGroup);
                this.bondEntries.push({
                    group: bondGroup,
                    isHydrogenBond,
                });
            }
        }

        this._applyVisibility();
    }

    // --- 3D Protein Rendering (Ribbon/Tube, C-alpha Trace, Space-Fill) ---

    _getResidueColor(residue, index, total) {
        const c = new THREE.Color();
        const scheme = this.proteinColorScheme;

        if (scheme === 'plddt' && residue.plddt !== null && residue.plddt !== undefined) {
            if (residue.plddt >= 90) return c.setHex(0x1d4ed8); // Very high (AlphaFold dark blue)
            if (residue.plddt >= 70) return c.setHex(0x38bdf8); // Confident (cyan)
            if (residue.plddt >= 50) return c.setHex(0xfacc15); // Low (yellow)
            return c.setHex(0xf97316); // Very low (orange)
        }

        if (scheme === 'secondary') {
            if (residue.ss === 'H') return c.setHex(0xec4899); // α-Helix (rose)
            if (residue.ss === 'E') return c.setHex(0xf59e0b); // β-Sheet (amber)
            return c.setHex(0x38bdf8); // Coil / loop (sky blue)
        }

        // Default: Rainbow spectrum (N-terminus blue -> C-terminus red)
        const t = total > 1 ? index / (total - 1) : 0;
        const hue = (1 - t) * 0.64; // 0.64 (blue) -> 0.0 (red)
        return c.setHSL(hue, 0.78, 0.56);
    }

    _rebuildProteinObjects() {
        this._clearMoleculeGroup();
        const chains = this.proteinData?.structure?.chains;
        if (!chains || chains.length === 0) return;

        const mode = this.displayMode;
        const tubeMat = new THREE.MeshPhysicalMaterial({
            vertexColors: true,
            roughness: 0.30,
            metalness: 0.06,
            clearcoat: 0.35,
            clearcoatRoughness: 0.20,
        });
        this.disposableMaterials.push(tubeMat);

        const sphereMat = new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            roughness: 0.28,
            metalness: 0.05,
            clearcoat: 0.38,
            clearcoatRoughness: 0.18,
        });
        this.disposableMaterials.push(sphereMat);

        const invisiblePickMat = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthWrite: false,
        });
        this.disposableMaterials.push(invisiblePickMat);

        const dummy = new THREE.Object3D();

        for (const chain of chains) {
            const residues = chain.residues;
            const total = residues.length;
            if (total < 2) continue;

            const enriched = residues.map((r, idx) => ({
                ...r,
                chainId: chain.id,
                color: this._getResidueColor(r, idx, total),
            }));

            // 1. Smooth spline tubes for continuous segments (split if gap > 6.5 Å)
            if (mode !== 'space-filling') {
                const segments = [];
                let curSeg = [enriched[0]];
                for (let i = 1; i < total; i++) {
                    const prev = enriched[i - 1];
                    const curr = enriched[i];
                    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y, curr.z - prev.z);
                    if (dist > 6.5) {
                        if (curSeg.length >= 2) segments.push(curSeg);
                        curSeg = [curr];
                    } else {
                        curSeg.push(curr);
                    }
                }
                if (curSeg.length >= 2) segments.push(curSeg);

                const tubeRadius = mode === 'stick' ? 0.28 : 0.62;
                const radialSegs = mode === 'stick' ? 8 : 12;

                for (const seg of segments) {
                    const points = seg.map((r) => new THREE.Vector3(r.x, r.y, r.z));
                    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
                    const tubularSegs = Math.min(1800, Math.max(seg.length * 4, 16));
                    const geo = new THREE.TubeGeometry(curve, tubularSegs, tubeRadius, radialSegs, false);

                    const posCount = geo.attributes.position.count;
                    const colors = new Float32Array(posCount * 3);
                    const ringVerts = radialSegs + 1;
                    const tmpColor = new THREE.Color();

                    for (let step = 0; step <= tubularSegs; step++) {
                        const f = (step / tubularSegs) * (seg.length - 1);
                        const i0 = Math.floor(f);
                        const i1 = Math.min(seg.length - 1, i0 + 1);
                        const frac = f - i0;
                        tmpColor.copy(seg[i0].color).lerp(seg[i1].color, frac);

                        for (let rv = 0; rv < ringVerts; rv++) {
                            const vIdx = step * ringVerts + rv;
                            if (vIdx < posCount) {
                                colors[vIdx * 3] = tmpColor.r;
                                colors[vIdx * 3 + 1] = tmpColor.g;
                                colors[vIdx * 3 + 2] = tmpColor.b;
                            }
                        }
                    }

                    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                    this.disposableGeometries.push(geo);

                    const mesh = new THREE.Mesh(geo, tubeMat);
                    this.moleculeGroup.add(mesh);
                }
            }

            // 2. InstancedMesh for C-alpha spheres (visible in stick & space-filling; pick target in ribbon)
            const showSpheres = mode === 'stick' || mode === 'space-filling';
            const sphereRadius = mode === 'space-filling' ? 1.85 : (mode === 'stick' ? 0.56 : 1.05);
            const inst = new THREE.InstancedMesh(
                this.sphereGeo,
                showSpheres ? sphereMat : invisiblePickMat,
                total
            );

            for (let i = 0; i < total; i++) {
                const r = enriched[i];
                dummy.position.set(r.x, r.y, r.z);
                dummy.scale.setScalar(sphereRadius);
                dummy.updateMatrix();
                inst.setMatrixAt(i, dummy.matrix);
                if (showSpheres) {
                    inst.setColorAt(i, r.color);
                }
            }
            inst.instanceMatrix.needsUpdate = true;
            if (showSpheres && inst.instanceColor) inst.instanceColor.needsUpdate = true;
            inst.userData = { residues: enriched };

            this.moleculeGroup.add(inst);
            this.proteinPickMeshes.push(inst);

            // 3. Landmark labels (N-term, C-term, and periodic residue indices)
            if (this.labelsContainer) {
                const stride = Math.max(15, Math.floor(total / 16));
                for (let i = 0; i < total; i++) {
                    const isLandmark = i === 0 || i === total - 1 || i % stride === 0;
                    if (!isLandmark) continue;
                    const r = enriched[i];
                    const el = document.createElement('div');
                    el.className = 'atom-label';
                    if (i === 0) el.textContent = `N·${r.aa}${r.resSeq}`;
                    else if (i === total - 1) el.textContent = `C·${r.aa}${r.resSeq}`;
                    else el.textContent = `${r.aa}${r.resSeq}`;
                    this.labelsContainer.appendChild(el);
                    this.labelEntries.push({
                        el,
                        atomIndex: i,
                        isHydrogen: false,
                        worldPos: new THREE.Vector3(r.x, r.y, r.z),
                        radius: 1.0,
                    });
                }
            }
        }

        // Hover highlight marker sphere for protein residues
        const markerMat = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.55,
        });
        this.disposableMaterials.push(markerMat);
        this.proteinHoverMarker = new THREE.Mesh(this.sphereGeo, markerMat);
        this.proteinHoverMarker.scale.setScalar(mode === 'space-filling' ? 2.1 : 1.15);
        this.proteinHoverMarker.visible = false;
        this.moleculeGroup.add(this.proteinHoverMarker);

        this._applyVisibility();
    }

    frameProtein(animate = true) {
        const chains = this.proteinData?.structure?.chains;
        if (!chains || chains.length === 0) return;

        const box = new THREE.Box3();
        for (const ch of chains) {
            for (const r of ch.residues) {
                box.expandByPoint(new THREE.Vector3(r.x, r.y, r.z));
            }
        }
        const center = new THREE.Vector3();
        box.getCenter(center);
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);

        const radius = Math.max(sphere.radius + 3.0, 8.0);
        this.controls.maxDistance = Math.max(120, radius * 6);
        this.camera.far = Math.max(600, radius * 12);
        this.camera.updateProjectionMatrix();

        const fovRad = (this.camera.fov * Math.PI) / 180;
        const aspect = this.camera.aspect || 1;
        const vDist = radius / Math.sin(fovRad / 2);
        const hFov = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
        const hDist = radius / Math.sin(hFov / 2);
        const dist = Math.max(vDist, hDist) * 1.12;

        const targetPos = new THREE.Vector3(
            center.x + dist * 0.16,
            center.y + dist * 0.14,
            center.z + dist * 0.97
        );

        this.defaultCameraPos.copy(targetPos);
        this.defaultTarget.copy(center);
        this._setLigandCentered(false);

        if (animate) {
            this.cameraTransition = {
                startPos: this.camera.position.clone(),
                endPos: targetPos,
                startTarget: this.controls.target.clone(),
                endTarget: center,
                progress: 0,
            };
        } else {
            this.camera.position.copy(targetPos);
            this.controls.target.copy(center);
            this.controls.update();
        }
    }

    _applyVisibility() {
        for (const mesh of this.atomMeshes) {
            mesh.visible = this.showHydrogens || !mesh.userData.isHydrogen;
        }
        for (const entry of this.bondEntries) {
            entry.group.visible = this.showHydrogens || !entry.isHydrogenBond;
        }
        for (const lbl of this.labelEntries) {
            const visible = this.showLabels && (this.showHydrogens || !lbl.isHydrogen);
            lbl.el.style.display = visible ? 'flex' : 'none';
        }
        for (const lbl of this.dockingLigandLabelEntries) {
            const visible = this.showLabels && (this.showHydrogens || !lbl.isHydrogen);
            lbl.el.style.display = visible ? 'flex' : 'none';
        }
    }

    /**
     * Smoothly positions camera to frame the entire molecule with comfortable padding.
     */
    frameMolecule(animate = true) {
        if (!this.molecule || this.molecule.atoms.length === 0) return;

        const box = new THREE.Box3();
        for (const atom of this.molecule.atoms) {
            const p = new THREE.Vector3(atom.position.x, atom.position.y, atom.position.z);
            box.expandByPoint(p);
        }

        const center = new THREE.Vector3();
        box.getCenter(center);
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);

        const radius = Math.max(sphere.radius + 1.1, 2.2);
        const fovRad = (this.camera.fov * Math.PI) / 180;
        const aspect = this.camera.aspect || 1;
        const vDist = radius / Math.sin(fovRad / 2);
        const hFov = 2 * Math.atan(Math.tan(fovRad / 2) * aspect);
        const hDist = radius / Math.sin(hFov / 2);
        const dist = Math.max(vDist, hDist) * 1.18;

        // Slight scenic tilt so 3D depth is immediately readable
        const targetPos = new THREE.Vector3(
            center.x + dist * 0.14,
            center.y + dist * 0.16,
            center.z + dist * 0.98
        );

        this.defaultCameraPos.copy(targetPos);
        this.defaultTarget.copy(center);
        this._setLigandCentered(false);

        if (animate) {
            this.cameraTransition = {
                startPos: this.camera.position.clone(),
                endPos: targetPos,
                startTarget: this.controls.target.clone(),
                endTarget: center,
                progress: 0,
            };
        } else {
            this.camera.position.copy(targetPos);
            this.controls.target.copy(center);
            this.controls.update();
        }
    }

    _updateLabels() {
        const width = this.canvas.clientWidth;
        const height = this.canvas.clientHeight;
        const temp = new THREE.Vector3();

        if (this.showLabels && this.labelEntries.length > 0) {
            for (const lbl of this.labelEntries) {
                if (!this.showHydrogens && lbl.isHydrogen) continue;
                temp.copy(lbl.worldPos);
                const toCam = new THREE.Vector3().subVectors(this.camera.position, temp).normalize();
                temp.addScaledVector(toCam, lbl.radius * 0.85);
                temp.project(this.camera);

                if (temp.z > 1) {
                    lbl.el.style.opacity = '0';
                    continue;
                }

                const x = (temp.x * 0.5 + 0.5) * width;
                const y = (-temp.y * 0.5 + 0.5) * height;
                lbl.el.style.opacity = '1';
                lbl.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            }
        }

        // Docked ligand atom element labels (shown when Labels toggle is ON)
        if (this.showLabels && this.dockingLigandLabelEntries.length > 0) {
            for (const lbl of this.dockingLigandLabelEntries) {
                if (!this.showHydrogens && lbl.isHydrogen) continue;
                temp.copy(lbl.worldPos);
                const toCam = new THREE.Vector3().subVectors(this.camera.position, temp).normalize();
                temp.addScaledVector(toCam, lbl.radius * 0.85);
                temp.project(this.camera);

                if (temp.z > 1) {
                    lbl.el.style.opacity = '0';
                    continue;
                }

                const x = (temp.x * 0.5 + 0.5) * width;
                const y = (-temp.y * 0.5 + 0.5) * height;
                lbl.el.style.opacity = '1';
                lbl.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            }
        }

        // Always project active docking pocket residue labels
        if (this.dockingLabelEntries.length > 0) {
            for (const dl of this.dockingLabelEntries) {
                temp.copy(dl.worldPos);
                const toCam = new THREE.Vector3().subVectors(this.camera.position, temp).normalize();
                temp.addScaledVector(toCam, dl.radius);
                temp.project(this.camera);

                if (temp.z > 1) {
                    dl.el.style.opacity = '0';
                    continue;
                }

                const x = (temp.x * 0.5 + 0.5) * width;
                const y = (-temp.y * 0.5 + 0.5) * height;
                dl.el.style.opacity = '1';
                dl.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            }
        }

        // Always project highlighted Grid Box target residue labels
        if (this.gridBoxLabelEntries.length > 0) {
            for (const gl of this.gridBoxLabelEntries) {
                temp.copy(gl.worldPos);
                const toCam = new THREE.Vector3().subVectors(this.camera.position, temp).normalize();
                temp.addScaledVector(toCam, gl.radius);
                temp.project(this.camera);

                if (temp.z > 1) {
                    gl.el.style.opacity = '0';
                    continue;
                }

                const x = (temp.x * 0.5 + 0.5) * width;
                const y = (-temp.y * 0.5 + 0.5) * height;
                gl.el.style.opacity = '1';
                gl.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            }
        }
    }

    _handleResize() {
        const parent = this.canvas.parentElement;
        const width = parent ? parent.clientWidth : window.innerWidth;
        const height = parent ? parent.clientHeight : window.innerHeight;
        if (width === 0 || height === 0) return;

        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height, false);
    }

    _startLoop() {
        const tick = () => {
            this._rafId = requestAnimationFrame(tick);

            if (this.cameraTransition) {
                this.cameraTransition.progress = Math.min(1, this.cameraTransition.progress + 0.065);
                const t = 1 - Math.pow(1 - this.cameraTransition.progress, 3); // easeOutCubic
                this.camera.position.lerpVectors(this.cameraTransition.startPos, this.cameraTransition.endPos, t);
                this.controls.target.lerpVectors(this.cameraTransition.startTarget, this.cameraTransition.endTarget, t);
                if (this.cameraTransition.progress >= 1) {
                    this.cameraTransition = null;
                }
            }

            this.controls.update();
            this.renderer.render(this.scene, this.camera);
            this._updateLabels();
        };
        tick();
    }

    dispose() {
        cancelAnimationFrame(this._rafId);
        this._resizeObserver?.disconnect();
        this.controls.dispose();
        this.renderer.dispose();
    }
}
