// Interactive Three.js 3D Viewer for Youns House
// Renders the uploaded floorplan at true centimeter->meter scale (1 unit = 1m = 100cm),
// 3D furniture volumes (W × D × H cm) with front-face details, soft shadows, labels,
// room floor highlights, click-to-select, and smooth camera fly-to-room.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { state, notify, pxToCm } from './state.js';

export class Viewer3DController {
    constructor(container) {
        this.container = container;
        this.active = false;
        this.initialized = false;

        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.controls = null;

        this.floorGroup = null;
        this.roomGroup = null;
        this.furnitureGroup = null;
        this.labelGroup = null;

        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this.selectableMeshes = [];

        this.floorWidthM = 10;
        this.floorHeightM = 8;

        this.animTargetPos = null;
        this.animTargetLook = null;
        this.rafId = null;
        this.lastTextureUrl = null;
        this.floorTexture = null;
        this.furnitureTextureCache = new Map();
        this.cachedTextures = new Set();
        this.textureLoader = new THREE.TextureLoader();
        this.textureLoader.setCrossOrigin('anonymous');
    }

    _getFurnitureTexture(url) {
        if (!url) return null;
        if (this.furnitureTextureCache.has(url)) {
            return this.furnitureTextureCache.get(url);
        }
        const tex = this.textureLoader.load(url);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        this.furnitureTextureCache.set(url, tex);
        this.cachedTextures.add(tex);
        return tex;
    }

    init() {
        if (this.initialized) return;
        this.initialized = true;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#eeeaf7');
        this.scene.fog = new THREE.Fog('#eeeaf7', 26, 75);

        const w = this.container.clientWidth || 800;
        const h = this.container.clientHeight || 600;

        this.camera = new THREE.PerspectiveCamera(44, w / h, 0.05, 160);
        this.camera.position.set(8, 9, 10);

        this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.setSize(w, h);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.08;

        this.container.innerHTML = '';
        this.container.appendChild(this.renderer.domElement);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
        this.controls.minDistance = 1.2;
        this.controls.maxDistance = 45;

        // Lighting
        const hemi = new THREE.HemisphereLight(0xffffff, 0xc7bfe0, 0.92);
        hemi.position.set(0, 20, 0);
        this.scene.add(hemi);

        const sun = new THREE.DirectionalLight(0xfffaf0, 1.15);
        sun.position.set(10, 18, 12);
        sun.castShadow = true;
        sun.shadow.mapSize.width = 2048;
        sun.shadow.mapSize.height = 2048;
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 55;
        const d = 16;
        sun.shadow.camera.left = -d;
        sun.shadow.camera.right = d;
        sun.shadow.camera.top = d;
        sun.shadow.camera.bottom = -d;
        sun.shadow.bias = -0.0005;
        this.scene.add(sun);

        const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.4);
        fillLight.position.set(-10, 8, -10);
        this.scene.add(fillLight);

        // Ambient Architectural Grid Floor
        const grid = new THREE.GridHelper(60, 60, 0xbdb3db, 0xddd7ef);
        grid.position.y = -0.025;
        this.scene.add(grid);

        this.floorGroup = new THREE.Group();
        this.roomGroup = new THREE.Group();
        this.furnitureGroup = new THREE.Group();
        this.labelGroup = new THREE.Group();
        this.scene.add(this.floorGroup, this.roomGroup, this.furnitureGroup, this.labelGroup);

        // Resize observer
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.container);

        // Click-to-select 3D furniture
        let downPos = { x: 0, y: 0 };
        this.renderer.domElement.addEventListener('pointerdown', (e) => {
            downPos = { x: e.clientX, y: e.clientY };
            this.animTargetPos = null;
            this.animTargetLook = null;
        });
        this.renderer.domElement.addEventListener('pointerup', (e) => {
            if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 5) return;
            this._handlePick(e);
        });
    }

    setActive(isActive) {
        this.active = isActive;
        if (isActive) {
            this.init();
            this.resize();
            this.syncScene();
            if (!this.rafId) this._animate();
        } else if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    resize() {
        if (!this.initialized) return;
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (w < 10 || h < 10) return;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
    }

    /**
     * Converts floorplan pixel coordinates (px) to centered 3D world meters (X, Z).
     */
    pxToWorldXZ(xPx, yPx) {
        const img = state.floorplanImage;
        if (!img) return { x: 0, z: 0 };
        const xM = pxToCm(xPx - img.width / 2) / 100;
        const zM = pxToCm(yPx - img.height / 2) / 100;
        return { x: xM, z: zM };
    }

    syncScene(resetCamera = false) {
        if (!this.initialized) return;
        const img = state.floorplanImage;
        if (!img) return;

        this.floorWidthM = pxToCm(img.width) / 100;
        this.floorHeightM = pxToCm(img.height) / 100;

        this._rebuildFloor(img);
        this._rebuildRooms();
        this._rebuildFurniture();

        if (resetCamera) {
            this.setCameraPreset('iso');
        }
    }

    _clearGroup(group) {
        while (group.children.length > 0) {
            const obj = group.children.pop();
            obj.traverse((child) => {
                if (child.geometry) child.geometry.dispose();
                if (child.material) {
                    const mats = Array.isArray(child.material) ? child.material : [child.material];
                    mats.forEach((m) => {
                        if (m.map && m.map !== this.floorTexture && !this.cachedTextures.has(m.map)) {
                            m.map.dispose();
                        }
                        m.dispose();
                    });
                }
            });
        }
    }

    _rebuildFloor(img) {
        this._clearGroup(this.floorGroup);

        const src = state.currentFloorplan?.image_url || img.src;
        if (src !== this.lastTextureUrl || !this.floorTexture) {
            if (this.floorTexture) this.floorTexture.dispose();
            const tex = new THREE.Texture(img);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = 8;
            tex.needsUpdate = true;
            this.floorTexture = tex;
            this.lastTextureUrl = src;
        }

        // Architectural base slab
        const slabGeo = new THREE.BoxGeometry(this.floorWidthM + 0.24, 0.08, this.floorHeightM + 0.24);
        const slabMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.02 });
        const slab = new THREE.Mesh(slabGeo, slabMat);
        slab.position.y = -0.045;
        slab.receiveShadow = true;
        this.floorGroup.add(slab);

        // Floorplan image plane on top
        const planeGeo = new THREE.PlaneGeometry(this.floorWidthM, this.floorHeightM);
        const planeMat = new THREE.MeshStandardMaterial({
            map: this.floorTexture,
            roughness: 0.9,
            metalness: 0.0,
        });
        const plane = new THREE.Mesh(planeGeo, planeMat);
        plane.rotation.x = -Math.PI / 2;
        plane.position.y = 0.0;
        plane.receiveShadow = true;
        this.floorGroup.add(plane);
    }

    _rebuildRooms() {
        this._clearGroup(this.roomGroup);
        if (!state.show3DRooms) return;

        for (const room of state.rooms) {
            const isSelected = String(room.id) === String(state.selectedRoomId);
            const wM = pxToCm(room.width_px) / 100;
            const dM = pxToCm(room.height_px) / 100;
            const center = this.pxToWorldXZ(room.x_px + room.width_px / 2, room.y_px + room.height_px / 2);
            const col = new THREE.Color(room.color || '#7c4dff');

            // Subtle floor pad highlight
            const padGeo = new THREE.PlaneGeometry(wM, dM);
            const padMat = new THREE.MeshBasicMaterial({
                color: col,
                transparent: true,
                opacity: isSelected ? 0.20 : 0.08,
                depthWrite: false,
            });
            const pad = new THREE.Mesh(padGeo, padMat);
            pad.rotation.x = -Math.PI / 2;
            pad.position.set(center.x, 0.008, center.z);
            this.roomGroup.add(pad);

            // Glowing border rectangle
            const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(wM, 0.02, dM));
            const lineMat = new THREE.LineBasicMaterial({
                color: col,
                transparent: true,
                opacity: isSelected ? 0.95 : 0.55,
            });
            const border = new THREE.LineSegments(edges, lineMat);
            border.position.set(center.x, 0.015, center.z);
            this.roomGroup.add(border);

            // Low architectural translucent room boundary curtain when selected
            if (isSelected) {
                const wallMat = new THREE.MeshBasicMaterial({
                    color: col,
                    transparent: true,
                    opacity: 0.09,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                });
                const h = 0.35;
                const walls = [
                    [wM, h, 0, -dM / 2, 0],
                    [wM, h, 0, dM / 2, 0],
                    [dM, h, -wM / 2, 0, Math.PI / 2],
                    [dM, h, wM / 2, 0, Math.PI / 2],
                ];
                for (const [len, wh, ox, oz, rotY] of walls) {
                    const wm = new THREE.Mesh(new THREE.PlaneGeometry(len, wh), wallMat);
                    wm.position.set(center.x + ox, wh / 2, center.z + oz);
                    wm.rotation.y = rotY;
                    this.roomGroup.add(wm);
                }
            }
        }
    }

    _rebuildFurniture() {
        this._clearGroup(this.furnitureGroup);
        this._clearGroup(this.labelGroup);
        this.selectableMeshes = [];

        for (const item of state.placedItems) {
            const wM = Math.max(0.05, Number(item.width_cm) / 100);
            const dM = Math.max(0.05, Number(item.depth_cm) / 100);
            const hM = Math.max(0.05, Number(item.height_cm) / 100);
            const pos = this.pxToWorldXZ(item.x_px, item.y_px);
            const isSelected = item.instanceId === state.selectedInstanceId;

            const group = new THREE.Group();
            group.position.set(pos.x, 0, pos.z);
            // Positive 2D clockwise rotation corresponds to -Y rotation in right-handed 3D
            group.rotation.y = -((item.rotation_deg || 0) * Math.PI) / 180;

            const baseColor = new THREE.Color(item.color || '#7c4dff');

            // Main furniture body (applies uploaded furniture image to top/front/back faces at exact cm dimensions)
            const bodyGeo = new THREE.BoxGeometry(wM, hM, dM);
            const emissiveCol = isSelected ? baseColor.clone().multiplyScalar(0.28) : new THREE.Color(0x000000);
            const sideMat = new THREE.MeshStandardMaterial({
                color: baseColor,
                roughness: 0.48,
                metalness: 0.08,
                emissive: emissiveCol,
            });

            let bodyMat = sideMat;
            if (item.image_url) {
                const tex = this._getFurnitureTexture(item.image_url);
                const imgMat = new THREE.MeshStandardMaterial({
                    map: tex,
                    color: 0xffffff,
                    roughness: 0.55,
                    metalness: 0.04,
                    emissive: isSelected ? new THREE.Color(0x2e1f66) : new THREE.Color(0x000000),
                });
                // BoxGeometry face order: +X (right), -X (left), +Y (top), -Y (bottom), +Z (front), -Z (back)
                bodyMat = [sideMat, sideMat, imgMat, sideMat, imgMat, imgMat];
            }

            const body = new THREE.Mesh(bodyGeo, bodyMat);
            body.position.y = hM / 2;
            body.castShadow = true;
            body.receiveShadow = true;
            body.userData = { instanceId: item.instanceId };
            group.add(body);
            this.selectableMeshes.push(body);

            // Crisp architectural edge lines
            const edgeGeo = new THREE.EdgesGeometry(bodyGeo);
            const edgeMat = new THREE.LineBasicMaterial({
                color: isSelected ? 0x1f1933 : 0xffffff,
                transparent: true,
                opacity: isSelected ? 0.95 : 0.42,
            });
            const edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
            edgeLines.position.y = hM / 2;
            group.add(edgeLines);

            // Front-face indicator trim (only when no custom photo is mapped so photo stays unobstructed)
            if (!item.image_url) {
                const trimW = wM * 0.72;
                const trimH = Math.min(0.09, hM * 0.16);
                const trimGeo = new THREE.BoxGeometry(trimW, trimH, 0.018);
                const trimMat = new THREE.MeshStandardMaterial({
                    color: 0xffffff,
                    roughness: 0.3,
                    metalness: 0.2,
                });
                const trim = new THREE.Mesh(trimGeo, trimMat);
                trim.position.set(0, Math.min(hM - trimH, hM * 0.76), dM / 2 + 0.008);
                group.add(trim);
            }

            // Selection ring on floor
            if (isSelected) {
                const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(wM + 0.1, 0.02, dM + 0.1));
                const ringMat = new THREE.LineBasicMaterial({ color: 0x6d4aff });
                const ring = new THREE.LineSegments(ringGeo, ringMat);
                ring.position.y = 0.02;
                group.add(ring);
            }

            this.furnitureGroup.add(group);

            // Floating name + cm dimension label sprite
            if (state.show3DLabels) {
                const sprite = this._createLabelSprite(
                    item.name,
                    `${item.width_cm}×${item.depth_cm}×${item.height_cm}cm`,
                    isSelected
                );
                sprite.position.set(pos.x, hM + 0.34, pos.z);
                this.labelGroup.add(sprite);
            }
        }
    }

    _createLabelSprite(title, subtitle, highlight) {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 96;
        const ctx = canvas.getContext('2d');

        // Rounded pill background
        ctx.fillStyle = highlight ? 'rgba(109, 74, 255, 0.94)' : 'rgba(31, 25, 51, 0.84)';
        const r = 18;
        ctx.beginPath();
        ctx.roundRect(8, 8, 304, 80, r);
        ctx.fill();

        ctx.strokeStyle = highlight ? '#ffffff' : 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 28px "Noto Sans KR", sans-serif';
        ctx.fillText(title.slice(0, 12), 160, 36);

        ctx.fillStyle = '#ddd6fe';
        ctx.font = '600 20px "Inter", sans-serif';
        ctx.fillText(subtitle, 160, 68);

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
        const sprite = new THREE.Sprite(mat);
        sprite.scale.set(1.35, 0.41, 1);
        sprite.renderOrder = 10;
        return sprite;
    }

    setCameraPreset(preset) {
        if (!this.initialized) return;
        const span = Math.max(this.floorWidthM, this.floorHeightM, 6);
        const target = new THREE.Vector3(0, 0, 0);

        if (preset === 'top') {
            this._flyTo(new THREE.Vector3(0, span * 1.42, 0.01), target);
        } else if (preset === 'low') {
            this._flyTo(new THREE.Vector3(0, 1.85, span * 0.72), new THREE.Vector3(0, 0.9, 0));
        } else {
            // 'iso' or 'reset'
            this._flyTo(new THREE.Vector3(span * 0.72, span * 0.85, span * 0.82), target);
        }
    }

    focusOnRoom(room) {
        if (!this.initialized || !room) return;
        const center = this.pxToWorldXZ(room.x_px + room.width_px / 2, room.y_px + room.height_px / 2);
        const wM = pxToCm(room.width_px) / 100;
        const dM = pxToCm(room.height_px) / 100;
        const span = Math.max(wM, dM, 2.2);

        const target = new THREE.Vector3(center.x, 0.4, center.z);
        const pos = new THREE.Vector3(center.x + span * 0.85, span * 1.05, center.z + span * 1.05);
        this._flyTo(pos, target);
    }

    _flyTo(pos, lookAt) {
        this.animTargetPos = pos.clone();
        this.animTargetLook = lookAt.clone();
    }

    _handlePick(e) {
        if (!this.renderer || this.selectableMeshes.length === 0) return;
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hits = this.raycaster.intersectObjects(this.selectableMeshes, false);
        if (hits.length > 0) {
            const instId = hits[0].object.userData?.instanceId;
            if (instId) {
                state.selectedInstanceId = instId;
                notify('selection');
                return;
            }
        }
        state.selectedInstanceId = null;
        notify('selection');
    }

    _animate() {
        if (!this.active) return;
        this.rafId = requestAnimationFrame(() => this._animate());

        if (this.animTargetPos && this.animTargetLook) {
            this.camera.position.lerp(this.animTargetPos, 0.12);
            this.controls.target.lerp(this.animTargetLook, 0.12);
            if (
                this.camera.position.distanceTo(this.animTargetPos) < 0.03 &&
                this.controls.target.distanceTo(this.animTargetLook) < 0.03
            ) {
                this.animTargetPos = null;
                this.animTargetLook = null;
            }
        }

        this.controls.update();
        this.renderer.render(this.scene, this.camera);
    }
}
