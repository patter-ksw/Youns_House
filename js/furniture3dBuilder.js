// Procedural 3D Furniture Builder for Youns House
// Constructs realistic, centimeter-accurate 3D furniture meshes (TV, Sofa, Table,
// Round Table, Desk, Bed, Fridge, Wardrobe, Cabinet, Chair, Box) fitted strictly
// inside width_cm × height_cm × depth_cm, mapping uploaded photos onto key surfaces
// and matching sides/back/underside to the photo's auto-extracted color.

import * as THREE from 'three';
import { resolveModelType } from './state.js';

/**
 * Extracts a representative furniture color from a loaded HTMLImageElement
 * by ignoring transparent pixels and near-white studio background pixels.
 */
export function extractDominantColorFromImage(img) {
    try {
        const size = 24;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        let rSum = 0, gSum = 0, bSum = 0, count = 0;
        let fallbackR = 0, fallbackG = 0, fallbackB = 0, fallbackCount = 0;

        for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3];
            if (a < 80) continue;
            const r = data[i], g = data[i + 1], b = data[i + 2];
            fallbackR += r; fallbackG += g; fallbackB += b; fallbackCount++;

            // Skip pure white margin leftovers unless entire furniture is white
            if (r > 246 && g > 246 && b > 246) continue;
            rSum += r; gSum += g; bSum += b; count++;
        }

        if (count >= 8) {
            return new THREE.Color(
                (rSum / count) / 255,
                (gSum / count) / 255,
                (bSum / count) / 255
            );
        }
        if (fallbackCount > 0) {
            return new THREE.Color(
                (fallbackR / fallbackCount) / 255,
                (fallbackG / fallbackCount) / 255,
                (fallbackB / fallbackCount) / 255
            );
        }
    } catch {
        // Cross-origin tainted canvas fallback
    }
    return null;
}

function makePalette(item, extractedColor, isSelected) {
    const base = extractedColor
        ? extractedColor.clone()
        : new THREE.Color(item.color || '#7c4dff');

    const darker = base.clone().multiplyScalar(0.76);
    const lighter = base.clone().lerp(new THREE.Color(0xffffff), 0.22);
    const emissive = isSelected ? new THREE.Color(0x2a1b66) : new THREE.Color(0x000000);

    const bodyMat = new THREE.MeshStandardMaterial({
        color: base,
        roughness: 0.52,
        metalness: 0.08,
        emissive,
    });

    const darkMat = new THREE.MeshStandardMaterial({
        color: darker,
        roughness: 0.6,
        metalness: 0.12,
        emissive,
    });

    const lightMat = new THREE.MeshStandardMaterial({
        color: lighter,
        roughness: 0.58,
        metalness: 0.04,
        emissive,
    });

    const metalMat = new THREE.MeshStandardMaterial({
        color: 0xd4d4dc,
        roughness: 0.28,
        metalness: 0.72,
        emissive,
    });

    const screenDarkMat = new THREE.MeshStandardMaterial({
        color: 0x1a1c24,
        roughness: 0.25,
        metalness: 0.35,
        emissive,
    });

    const pillowMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.85,
        metalness: 0.0,
        emissive,
    });

    return { base, bodyMat, darkMat, lightMat, metalMat, screenDarkMat, pillowMat, emissive };
}

function makePhotoMat(texture, isSelected) {
    return new THREE.MeshStandardMaterial({
        map: texture,
        color: 0xffffff,
        roughness: 0.45,
        metalness: 0.05,
        emissive: isSelected ? new THREE.Color(0x241757) : new THREE.Color(0x000000),
    });
}

function addPart(group, geo, mat, x, y, z, instanceId, selectableMeshes) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData = { instanceId };
    group.add(mesh);
    selectableMeshes.push(mesh);
    return mesh;
}

/**
 * Builds a realistic procedural 3D furniture Group sized strictly to (wM, hM, dM).
 * Local coordinate convention:
 *   X: width (-wM/2 .. +wM/2)
 *   Y: height (0 = floor .. hM = top)
 *   Z: depth (-dM/2 = back .. +dM/2 = front)
 */
export function buildFurniture3DMesh(item, { wM, dM, hM, texture, extractedColor, isSelected, selectableMeshes }) {
    const group = new THREE.Group();
    const id = item.instanceId;
    const type = resolveModelType(item);
    const p = makePalette(item, extractedColor, isSelected);
    const photoMat = texture ? makePhotoMat(texture, isSelected) : null;

    switch (type) {
        case 'tv':
            buildTV(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'sofa':
            buildSofa(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'table':
            buildTable(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'round_table':
            buildRoundTable(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'desk':
            buildDesk(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'bed':
            buildBed(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'fridge':
            buildFridge(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'wardrobe':
            buildWardrobe(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'cabinet':
            buildCabinet(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'chair':
            buildChair(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'piano':
            buildPiano(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'treadmill':
            buildTreadmill(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        case 'exercise_bike':
            buildExerciseBike(group, wM, dM, hM, p, photoMat, id, selectableMeshes);
            break;
        default:
            buildBox(group, wM, dM, hM, p, photoMat, id, selectableMeshes, isSelected);
            break;
    }

    // Subtle selection floor footprint ring
    if (isSelected) {
        const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(wM + 0.08, 0.02, dM + 0.08));
        const ringMat = new THREE.LineBasicMaterial({ color: 0x6d4aff });
        const ring = new THREE.LineSegments(ringGeo, ringMat);
        ring.position.y = 0.015;
        group.add(ring);
    }

    return group;
}

// ============================================================================
// 1. TV / Monitor — Slim screen + rear casing + neck + stand base
// ============================================================================
function buildTV(group, w, d, h, p, photoMat, id, sel) {
    const baseH = Math.min(0.03, h * 0.05);
    const neckH = Math.min(0.14, h * 0.16);
    const screenH = Math.max(h * 0.6, h - baseH - neckH * 0.7);
    const screenT = Math.min(Math.max(0.04, d * 0.22), 0.09);

    // Base stand foot (uses full depth footprint cleanly)
    addPart(group, new THREE.BoxGeometry(w * 0.48, baseH, d * 0.85), p.screenDarkMat, 0, baseH / 2, 0, id, sel);

    // Stand neck
    addPart(group, new THREE.BoxGeometry(Math.min(0.16, w * 0.14), neckH, Math.min(0.08, d * 0.3)), p.metalMat, 0, baseH + neckH / 2, -d * 0.05, id, sel);

    // Slim screen bezel & display panel
    const screenCenterY = h - screenH / 2;
    const panelMats = photoMat
        ? [p.screenDarkMat, p.screenDarkMat, p.screenDarkMat, p.screenDarkMat, photoMat, p.screenDarkMat]
        : [p.screenDarkMat, p.screenDarkMat, p.screenDarkMat, p.screenDarkMat, p.bodyMat, p.screenDarkMat];
    addPart(group, new THREE.BoxGeometry(w, screenH, screenT), panelMats, 0, screenCenterY, d * 0.12, id, sel);
}

// ============================================================================
// 2. Sofa — Legs + base deck + seat cushions + backrest + left/right armrests
// ============================================================================
function buildSofa(group, w, d, h, p, photoMat, id, sel) {
    const legH = Math.min(0.10, h * 0.14);
    const seatH = Math.max(0.18, h * 0.34);
    const armW = Math.min(0.20, w * 0.12);
    const armH = Math.min(h * 0.72, legH + seatH + h * 0.24);
    const backD = Math.min(0.22, d * 0.26);
    const innerW = Math.max(0.2, w - armW * 2);

    // 4 short legs
    const legW = Math.min(0.06, w * 0.04);
    const lx = w / 2 - legW;
    const lz = d / 2 - legW;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
        addPart(group, new THREE.CylinderGeometry(legW * 0.45, legW * 0.35, legH, 8), p.darkMat, x, legH / 2, z, id, sel);
    }

    // Main seat base + cushions
    const baseThick = seatH * 0.45;
    addPart(group, new THREE.BoxGeometry(innerW, baseThick, d), p.darkMat, 0, legH + baseThick / 2, 0, id, sel);

    const cushionH = seatH * 0.58;
    const cushionCount = w >= 1.7 ? 3 : w >= 1.1 ? 2 : 1;
    const gap = 0.015;
    const cw = (innerW - gap * (cushionCount - 1)) / cushionCount;
    const seatDepth = d - backD * 0.65;
    const cushionMats = photoMat
        ? [p.bodyMat, p.bodyMat, p.lightMat, p.darkMat, photoMat, p.bodyMat]
        : p.lightMat;

    for (let i = 0; i < cushionCount; i++) {
        const cx = -innerW / 2 + cw / 2 + i * (cw + gap);
        addPart(group, new THREE.BoxGeometry(cw, cushionH, seatDepth), cushionMats, cx, legH + baseThick + cushionH / 2, backD * 0.32, id, sel);
    }

    // Backrest (tall rear structure + photo on front face if provided)
    const backH = Math.max(0.2, h - legH - baseThick);
    const backMats = photoMat
        ? [p.bodyMat, p.bodyMat, p.bodyMat, p.darkMat, photoMat, p.darkMat]
        : p.bodyMat;
    addPart(group, new THREE.BoxGeometry(w - armW * 0.4, backH, backD), backMats, 0, legH + baseThick + backH / 2, -d / 2 + backD / 2, id, sel);

    // Left & Right Armrests
    const armBodyH = armH - legH;
    addPart(group, new THREE.BoxGeometry(armW, armBodyH, d * 0.96), p.bodyMat, -w / 2 + armW / 2, legH + armBodyH / 2, 0, id, sel);
    addPart(group, new THREE.BoxGeometry(armW, armBodyH, d * 0.96), p.bodyMat, w / 2 - armW / 2, legH + armBodyH / 2, 0, id, sel);
}

// ============================================================================
// 3. Table / Dining Table — Tabletop + apron + 4 legs
// ============================================================================
function buildTable(group, w, d, h, p, photoMat, id, sel) {
    const topT = Math.min(0.06, Math.max(0.03, h * 0.08));
    const apronH = Math.min(0.07, h * 0.09);
    const legH = Math.max(0.1, h - topT);
    const legT = Math.min(0.065, Math.min(w, d) * 0.08);

    // Tabletop (photo mapped on top face +Y!)
    const topMats = photoMat
        ? [p.darkMat, p.darkMat, photoMat, p.darkMat, p.darkMat, p.darkMat]
        : p.bodyMat;
    addPart(group, new THREE.BoxGeometry(w, topT, d), topMats, 0, h - topT / 2, 0, id, sel);

    // Subtle under-frame apron
    addPart(group, new THREE.BoxGeometry(w - legT * 2, apronH, d - legT * 2), p.darkMat, 0, h - topT - apronH / 2, 0, id, sel);

    // 4 sturdy legs
    const lx = w / 2 - legT * 0.9;
    const lz = d / 2 - legT * 0.9;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
        addPart(group, new THREE.BoxGeometry(legT, legH, legT), p.darkMat, x, legH / 2, z, id, sel);
    }
}

// ============================================================================
// 4. Round Table — Circular/elliptical tabletop + central pedestal & base
// ============================================================================
function buildRoundTable(group, w, d, h, p, photoMat, id, sel) {
    const topT = Math.min(0.055, Math.max(0.03, h * 0.08));
    const baseH = Math.min(0.035, h * 0.05);
    const colH = Math.max(0.1, h - topT - baseH);

    // Tabletop (Cylinder scaled to exact w × d ellipse)
    const topGeo = new THREE.CylinderGeometry(0.5, 0.5, topT, 32);
    const topMats = photoMat
        ? [p.darkMat, photoMat, p.darkMat]
        : p.bodyMat;
    const topMesh = addPart(group, topGeo, topMats, 0, h - topT / 2, 0, id, sel);
    topMesh.scale.set(w, 1, d);

    // Pedestal column
    const colR = Math.min(0.08, Math.min(w, d) * 0.11);
    addPart(group, new THREE.CylinderGeometry(colR * 0.85, colR, colH, 16), p.darkMat, 0, baseH + colH / 2, 0, id, sel);

    // Circular base foot
    const baseGeo = new THREE.CylinderGeometry(0.28, 0.30, baseH, 24);
    const baseMesh = addPart(group, baseGeo, p.darkMat, 0, baseH / 2, 0, id, sel);
    baseMesh.scale.set(w, 1, d);
}

// ============================================================================
// 5. Desk — Desktop + side panel legs + modesty panel + right drawer pedestal
// ============================================================================
function buildDesk(group, w, d, h, p, photoMat, id, sel) {
    const topT = Math.min(0.045, h * 0.07);
    const legH = Math.max(0.1, h - topT);
    const panelT = 0.035;

    // Desktop surface (photo on top +Y)
    const topMats = photoMat
        ? [p.darkMat, p.darkMat, photoMat, p.darkMat, p.darkMat, p.darkMat]
        : p.bodyMat;
    addPart(group, new THREE.BoxGeometry(w, topT, d), topMats, 0, h - topT / 2, 0, id, sel);

    // Left leg frame
    addPart(group, new THREE.BoxGeometry(panelT, legH, d * 0.88), p.darkMat, -w / 2 + panelT, legH / 2, 0, id, sel);

    // Right drawer pedestal (if desk wide enough, else right leg panel)
    if (w >= 1.0) {
        const pedW = Math.min(0.42, w * 0.30);
        const pedH = legH * 0.92;
        addPart(group, new THREE.BoxGeometry(pedW, pedH, d * 0.86), p.bodyMat, w / 2 - pedW / 2 - 0.02, pedH / 2 + 0.02, 0, id, sel);
        // 3 metallic drawer handles on front (+Z)
        for (let i = 0; i < 3; i++) {
            const hy = 0.02 + (pedH / 3) * (i + 0.55);
            addPart(group, new THREE.BoxGeometry(pedW * 0.45, 0.015, 0.018), p.metalMat, w / 2 - pedW / 2 - 0.02, hy, d * 0.43 + 0.009, id, sel);
        }
    } else {
        addPart(group, new THREE.BoxGeometry(panelT, legH, d * 0.88), p.darkMat, w / 2 - panelT, legH / 2, 0, id, sel);
    }

    // Rear modesty panel
    addPart(group, new THREE.BoxGeometry(w * 0.88, legH * 0.48, 0.022), p.darkMat, 0, h - topT - legH * 0.26, -d / 2 + 0.06, id, sel);
}

// ============================================================================
// 6. Bed — Frame + tall headboard + mattress + 2 pillows + blanket
// ============================================================================
function buildBed(group, w, d, h, p, photoMat, id, sel) {
    const legH = Math.min(0.10, h * 0.12);
    const frameH = Math.min(0.20, h * 0.22);
    const mattH = Math.min(0.24, h * 0.25);
    const headT = Math.min(0.12, d * 0.08);
    const bedY = legH + frameH;

    // 4 short legs
    const lx = w / 2 - 0.06;
    const lz = d / 2 - 0.06;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
        addPart(group, new THREE.BoxGeometry(0.06, legH, 0.06), p.darkMat, x, legH / 2, z, id, sel);
    }

    // Bed frame base
    addPart(group, new THREE.BoxGeometry(w, frameH, d), p.darkMat, 0, legH + frameH / 2, 0, id, sel);

    // Tall Headboard at back (-Z)
    addPart(group, new THREE.BoxGeometry(w, h - legH, headT), p.bodyMat, 0, legH + (h - legH) / 2, -d / 2 + headT / 2, id, sel);

    // Mattress
    const mattD = d - headT - 0.04;
    const mattZ = headT / 2;
    addPart(group, new THREE.BoxGeometry(w * 0.94, mattH, mattD), p.pillowMat, 0, bedY + mattH / 2, mattZ, id, sel);

    // Blanket / Duvet covering lower 68% of mattress (photo mapped onto top if uploaded)
    const duvetD = mattD * 0.68;
    const duvetZ = d / 2 - duvetD / 2 - 0.02;
    const duvetMats = photoMat
        ? [p.bodyMat, p.bodyMat, photoMat, p.bodyMat, p.bodyMat, p.bodyMat]
        : p.lightMat;
    addPart(group, new THREE.BoxGeometry(w * 0.97, mattH * 0.32, duvetD), duvetMats, 0, bedY + mattH + mattH * 0.12, duvetZ, id, sel);

    // Pillows (2 for wide bed, 1 for single)
    const pCount = w >= 1.25 ? 2 : 1;
    const pw = pCount === 2 ? w * 0.38 : w * 0.6;
    const pd = Math.min(0.42, mattD * 0.22);
    const ph = 0.11;
    const pz = -d / 2 + headT + pd / 2 + 0.06;
    if (pCount === 2) {
        addPart(group, new THREE.BoxGeometry(pw, ph, pd), p.pillowMat, -w * 0.22, bedY + mattH + ph / 2, pz, id, sel);
        addPart(group, new THREE.BoxGeometry(pw, ph, pd), p.pillowMat, w * 0.22, bedY + mattH + ph / 2, pz, id, sel);
    } else {
        addPart(group, new THREE.BoxGeometry(pw, ph, pd), p.pillowMat, 0, bedY + mattH + ph / 2, pz, id, sel);
    }
}

// ============================================================================
// 7. Refrigerator — Plinth + main cabinet + distinct doors + metallic handles
// ============================================================================
function buildFridge(group, w, d, h, p, photoMat, id, sel) {
    const plinthH = Math.min(0.05, h * 0.03);
    const doorT = Math.min(0.06, d * 0.1);
    const bodyD = Math.max(0.1, d - doorT);
    const bodyH = h - plinthH;

    // Bottom plinth / feet
    addPart(group, new THREE.BoxGeometry(w * 0.94, plinthH, d * 0.9), p.screenDarkMat, 0, plinthH / 2, 0, id, sel);

    // Main insulated rear body (sides/top/back seamlessly use photo's extracted color!)
    addPart(group, new THREE.BoxGeometry(w, bodyH, bodyD), p.bodyMat, 0, plinthH + bodyH / 2, -doorT / 2, id, sel);

    // Front door panel (maps uploaded fridge photo cleanly onto +Z face)
    const doorZ = d / 2 - doorT / 2;
    if (photoMat) {
        const doorMats = [p.bodyMat, p.bodyMat, p.bodyMat, p.darkMat, photoMat, p.darkMat];
        addPart(group, new THREE.BoxGeometry(w * 0.99, bodyH * 0.985, doorT), doorMats, 0, plinthH + bodyH / 2, doorZ, id, sel);
    } else {
        // Side-by-side double doors + seam + handles when no photo
        const gap = 0.012;
        const dw = (w - gap) / 2;
        addPart(group, new THREE.BoxGeometry(dw, bodyH * 0.98, doorT), p.lightMat, -dw / 2 - gap / 2, plinthH + bodyH / 2, doorZ, id, sel);
        addPart(group, new THREE.BoxGeometry(dw, bodyH * 0.98, doorT), p.lightMat, dw / 2 + gap / 2, plinthH + bodyH / 2, doorZ, id, sel);

        // Horizontal freezer/fridge split trim
        addPart(group, new THREE.BoxGeometry(w * 0.99, 0.012, doorT + 0.004), p.darkMat, 0, plinthH + bodyH * 0.42, doorZ, id, sel);

        // Vertical metallic handles
        const handleH = Math.min(0.55, bodyH * 0.32);
        addPart(group, new THREE.BoxGeometry(0.018, handleH, 0.025), p.metalMat, -0.045, plinthH + bodyH * 0.62, d / 2 + 0.012, id, sel);
        addPart(group, new THREE.BoxGeometry(0.018, handleH, 0.025), p.metalMat, 0.045, plinthH + bodyH * 0.62, d / 2 + 0.012, id, sel);
    }
}

// ============================================================================
// 8. Wardrobe / Chest of Drawers — Plinth + body + doors/drawers + handles
// ============================================================================
function buildWardrobe(group, w, d, h, p, photoMat, id, sel) {
    const plinthH = Math.min(0.07, h * 0.05);
    const doorT = 0.025;
    const bodyD = Math.max(0.1, d - doorT);
    const bodyH = h - plinthH;

    // Base plinth
    addPart(group, new THREE.BoxGeometry(w * 0.96, plinthH, d * 0.92), p.darkMat, 0, plinthH / 2, 0, id, sel);

    // Main cabinet carcass
    addPart(group, new THREE.BoxGeometry(w, bodyH, bodyD), p.bodyMat, 0, plinthH + bodyH / 2, -doorT / 2, id, sel);

    const frontZ = d / 2 - doorT / 2;
    if (photoMat) {
        const frontMats = [p.bodyMat, p.bodyMat, p.bodyMat, p.darkMat, photoMat, p.darkMat];
        addPart(group, new THREE.BoxGeometry(w * 0.99, bodyH * 0.99, doorT), frontMats, 0, plinthH + bodyH / 2, frontZ, id, sel);
    } else if (h < 1.25) {
        // Chest of drawers (horizontal drawers)
        const rows = h >= 0.8 ? 4 : 3;
        const gap = 0.012;
        const rh = (bodyH - gap * (rows + 1)) / rows;
        for (let i = 0; i < rows; i++) {
            const ry = plinthH + gap + rh / 2 + i * (rh + gap);
            addPart(group, new THREE.BoxGeometry(w * 0.96, rh, doorT), p.lightMat, 0, ry, frontZ, id, sel);
            addPart(group, new THREE.BoxGeometry(Math.min(0.22, w * 0.24), 0.016, 0.02), p.metalMat, 0, ry, d / 2 + 0.01, id, sel);
        }
    } else {
        // Tall wardrobe doors
        const doors = w >= 1.5 ? 3 : 2;
        const gap = 0.01;
        const dw = (w - gap * (doors + 1)) / doors;
        for (let i = 0; i < doors; i++) {
            const dx = -w / 2 + gap + dw / 2 + i * (dw + gap);
            addPart(group, new THREE.BoxGeometry(dw, bodyH * 0.97, doorT), p.lightMat, dx, plinthH + bodyH / 2, frontZ, id, sel);
            const handleX = i % 2 === 0 ? dx + dw * 0.36 : dx - dw * 0.36;
            addPart(group, new THREE.BoxGeometry(0.016, Math.min(0.32, bodyH * 0.2), 0.022), p.metalMat, handleX, plinthH + bodyH * 0.52, d / 2 + 0.011, id, sel);
        }
    }
}

// ============================================================================
// 9. Low Cabinet / TV Console — Short legs + sleek console body + front panels
// ============================================================================
function buildCabinet(group, w, d, h, p, photoMat, id, sel) {
    const legH = Math.min(0.14, h * 0.24);
    const bodyH = Math.max(0.15, h - legH);
    const topT = 0.025;

    // 4 short legs
    const lx = w / 2 - 0.08;
    const lz = d / 2 - 0.07;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
        addPart(group, new THREE.CylinderGeometry(0.022, 0.016, legH, 8), p.darkMat, x, legH / 2, z, id, sel);
    }

    // Console body (front photo if uploaded)
    const bodyMats = photoMat
        ? [p.bodyMat, p.bodyMat, p.lightMat, p.darkMat, photoMat, p.darkMat]
        : p.bodyMat;
    addPart(group, new THREE.BoxGeometry(w, bodyH - topT, d), bodyMats, 0, legH + (bodyH - topT) / 2, 0, id, sel);

    // Top slab
    addPart(group, new THREE.BoxGeometry(w + 0.01, topT, d + 0.01), p.lightMat, 0, h - topT / 2, 0, id, sel);

    // Decorative front dividers when no photo
    if (!photoMat) {
        const sections = w >= 1.4 ? 3 : 2;
        const sw = (w - 0.04) / sections;
        for (let i = 0; i < sections; i++) {
            const sx = -w / 2 + 0.02 + sw / 2 + i * sw;
            addPart(group, new THREE.BoxGeometry(sw * 0.35, 0.014, 0.016), p.metalMat, sx, legH + bodyH * 0.65, d / 2 + 0.008, id, sel);
        }
    }
}

// ============================================================================
// 10. Chair — 4 legs + seat cushion + backrest
// ============================================================================
function buildChair(group, w, d, h, p, photoMat, id, sel) {
    const seatY = h * 0.48;
    const seatT = Math.min(0.06, h * 0.09);
    const legT = Math.min(0.04, Math.min(w, d) * 0.09);

    // 4 legs
    const lx = w / 2 - legT;
    const lz = d / 2 - legT;
    for (const [x, z] of [[-lx, -lz], [lx, -lz], [-lx, lz], [lx, lz]]) {
        addPart(group, new THREE.BoxGeometry(legT, seatY, legT), p.darkMat, x, seatY / 2, z, id, sel);
    }

    // Seat
    addPart(group, new THREE.BoxGeometry(w, seatT, d), p.lightMat, 0, seatY, 0, id, sel);

    // Backrest
    const backH = Math.max(0.15, h - seatY);
    const backMats = photoMat
        ? [p.bodyMat, p.bodyMat, p.bodyMat, p.darkMat, photoMat, p.darkMat]
        : p.bodyMat;
    addPart(group, new THREE.BoxGeometry(w, backH, Math.min(0.06, d * 0.14)), backMats, 0, seatY + backH / 2, -d / 2 + 0.03, id, sel);
}

// ============================================================================
// 11. Piano — Upright/digital piano body + keybed + white/black keys + music rest + pedals
// ============================================================================
function buildPiano(group, w, d, h, p, photoMat, id, sel) {
    const bodyD = d * 0.56;
    const keybedY = Math.min(0.74, h * 0.62);
    const keybedT = Math.min(0.08, h * 0.08);
    const keybedD = d - bodyD;

    const pianoBodyMat = p.bodyMat;
    const brassMat = new THREE.MeshStandardMaterial({
        color: 0xd4af37,
        roughness: 0.3,
        metalness: 0.8,
        emissive: p.emissive,
    });

    // Main vertical back cabinet (photo mapped on front upper panel if uploaded)
    const upperMats = photoMat
        ? [pianoBodyMat, pianoBodyMat, pianoBodyMat, p.darkMat, photoMat, p.darkMat]
        : pianoBodyMat;
    addPart(group, new THREE.BoxGeometry(w, h, bodyD), upperMats, 0, h / 2, -d / 2 + bodyD / 2, id, sel);

    // Top lid overhang
    addPart(group, new THREE.BoxGeometry(w + 0.02, 0.03, bodyD + 0.04), p.darkMat, 0, h - 0.015, -d / 2 + bodyD / 2 + 0.01, id, sel);

    // Protruding keybed shelf
    const keyZ = -d / 2 + bodyD + keybedD / 2;
    addPart(group, new THREE.BoxGeometry(w, keybedT, keybedD), pianoBodyMat, 0, keybedY, keyZ, id, sel);

    // Left & right cheek blocks + front support legs
    const cheekW = Math.min(0.06, w * 0.05);
    addPart(group, new THREE.BoxGeometry(cheekW, keybedT * 1.4, keybedD), p.darkMat, -w / 2 + cheekW / 2, keybedY + keybedT * 0.25, keyZ, id, sel);
    addPart(group, new THREE.BoxGeometry(cheekW, keybedT * 1.4, keybedD), p.darkMat, w / 2 - cheekW / 2, keybedY + keybedT * 0.25, keyZ, id, sel);
    addPart(group, new THREE.BoxGeometry(cheekW * 0.85, keybedY, cheekW * 0.9), p.darkMat, -w / 2 + cheekW, keybedY / 2, d / 2 - cheekW, id, sel);
    addPart(group, new THREE.BoxGeometry(cheekW * 0.85, keybedY, cheekW * 0.9), p.darkMat, w / 2 - cheekW, keybedY / 2, d / 2 - cheekW, id, sel);

    // White piano keybed surface
    const keysW = w - cheekW * 2.2;
    const keysD = keybedD * 0.84;
    const keysY = keybedY + keybedT / 2 + 0.014;
    addPart(group, new THREE.BoxGeometry(keysW, 0.024, keysD), p.pillowMat, 0, keysY, keyZ + 0.01, id, sel);

    // Black sharp/flat keys pattern across the keyboard
    const totalWhiteSlots = Math.max(14, Math.min(35, Math.round(keysW / 0.032)));
    const slotW = keysW / totalWhiteSlots;
    const bkW = slotW * 0.56;
    const bkD = keysD * 0.58;
    for (let i = 0; i < totalWhiteSlots - 1; i++) {
        const mod = i % 7;
        if (mod === 2 || mod === 6) continue; // Piano octave black key gaps
        const bx = -keysW / 2 + (i + 1) * slotW;
        addPart(group, new THREE.BoxGeometry(bkW, 0.02, bkD), p.screenDarkMat, bx, keysY + 0.018, keyZ - keysD * 0.16, id, sel);
    }

    // Music rest ledge above keyboard
    const restY = keybedY + keybedT + Math.min(0.14, (h - keybedY) * 0.32);
    addPart(group, new THREE.BoxGeometry(w * 0.55, 0.02, 0.05), p.darkMat, 0, restY, -d / 2 + bodyD + 0.025, id, sel);

    // 3 Brass foot pedals at bottom center
    for (const px of [-0.07, 0, 0.07]) {
        addPart(group, new THREE.BoxGeometry(0.024, 0.016, 0.09), brassMat, px, 0.04, -d / 2 + bodyD + 0.04, id, sel);
    }
}

// ============================================================================
// 12. Treadmill — Running belt deck + motor hood + twin upright columns + console
// ============================================================================
function buildTreadmill(group, w, d, h, p, photoMat, id, sel) {
    const deckH = Math.min(0.13, h * 0.10);
    const hoodD = Math.min(0.32, d * 0.22);
    const hoodH = Math.min(0.20, h * 0.16);
    const beltW = w * 0.72;
    const railW = (w - beltW) / 2;

    // Base frame & running deck
    addPart(group, new THREE.BoxGeometry(w, deckH * 0.65, d), p.darkMat, 0, deckH * 0.35, 0, id, sel);
    // Dark running belt surface
    addPart(group, new THREE.BoxGeometry(beltW, 0.025, d - hoodD * 0.6), p.screenDarkMat, 0, deckH * 0.75, hoodD * 0.25, id, sel);
    // Left & right metallic side foot rails
    addPart(group, new THREE.BoxGeometry(railW * 0.85, 0.03, d - hoodD * 0.6), p.metalMat, -w / 2 + railW / 2, deckH * 0.75, hoodD * 0.25, id, sel);
    addPart(group, new THREE.BoxGeometry(railW * 0.85, 0.03, d - hoodD * 0.6), p.metalMat, w / 2 - railW / 2, deckH * 0.75, hoodD * 0.25, id, sel);

    // Front motor hood (-Z is front of treadmill so runner faces -Z, or +Z? Let's place console at -Z rear? Actually +Z is front in 2D, so place console at +Z!)
    const consoleZ = d / 2 - hoodD * 0.55;
    addPart(group, new THREE.BoxGeometry(w * 0.96, hoodH, hoodD), p.bodyMat, 0, hoodH / 2 + 0.02, consoleZ, id, sel);

    // Twin upright support posts rising to console height
    const postH = Math.max(0.4, h - deckH - 0.12);
    const postX = w / 2 - Math.max(0.05, railW * 0.55);
    const postGeo = new THREE.BoxGeometry(0.055, postH, 0.065);
    for (const sx of [-postX, postX]) {
        const post = addPart(group, postGeo, p.darkMat, sx, deckH + postH / 2, consoleZ - 0.02, id, sel);
        post.rotation.x = -0.14;
    }

    // Side safety handrails extending toward runner
    const gripD = Math.min(0.48, d * 0.28);
    const gripY = deckH + postH * 0.78;
    for (const sx of [-postX, postX]) {
        addPart(group, new THREE.BoxGeometry(0.04, 0.04, gripD), p.screenDarkMat, sx, gripY, consoleZ - gripD / 2, id, sel);
    }

    // Top control console & display screen
    const consW = w * 0.94;
    const consH = Math.min(0.24, h * 0.18);
    const consD = Math.min(0.26, d * 0.16);
    const consMats = photoMat
        ? [p.darkMat, p.darkMat, photoMat, p.darkMat, p.bodyMat, photoMat]
        : [p.darkMat, p.darkMat, p.screenDarkMat, p.darkMat, p.bodyMat, p.screenDarkMat];
    const consoleMesh = addPart(group, new THREE.BoxGeometry(consW, consH, consD), consMats, 0, h - consH / 2, consoleZ - 0.06, id, sel);
    consoleMesh.rotation.x = 0.42;

    // Cross handlebar beneath console
    addPart(group, new THREE.CylinderGeometry(0.018, 0.018, w * 0.86, 10), p.metalMat, 0, gripY, consoleZ - 0.12, id, sel).rotation.z = Math.PI / 2;
}

// ============================================================================
// 13. Exercise Bike — Stabilizer bars + flywheel housing + seat + handlebars + console
// ============================================================================
function buildExerciseBike(group, w, d, h, p, photoMat, id, sel) {
    const barH = 0.05;
    // Front (+Z) & Rear (-Z) wide floor stabilizer tubes
    addPart(group, new THREE.CylinderGeometry(barH / 2, barH / 2, w, 12), p.screenDarkMat, 0, barH / 2, d / 2 - 0.08, id, sel).rotation.z = Math.PI / 2;
    addPart(group, new THREE.CylinderGeometry(barH / 2, barH / 2, w, 12), p.screenDarkMat, 0, barH / 2, -d / 2 + 0.08, id, sel).rotation.z = Math.PI / 2;

    // Central spine connecting front and rear bases
    addPart(group, new THREE.BoxGeometry(0.08, 0.06, d * 0.84), p.darkMat, 0, barH, 0, id, sel);

    // Flywheel & crank shroud housing (sculpted cylinder + central body)
    const wheelR = Math.min(0.24, h * 0.22, d * 0.25);
    const bodyW = Math.min(0.24, w * 0.44);
    const fly = addPart(group, new THREE.CylinderGeometry(wheelR, wheelR, bodyW, 20), p.bodyMat, 0, barH + wheelR + 0.04, d * 0.12, id, sel);
    fly.rotation.z = Math.PI / 2;

    // Side crank pedals
    addPart(group, new THREE.BoxGeometry(0.08, 0.025, 0.11), p.metalMat, -bodyW / 2 - 0.05, barH + wheelR * 0.65, 0, id, sel);
    addPart(group, new THREE.BoxGeometry(0.08, 0.025, 0.11), p.metalMat, bodyW / 2 + 0.05, barH + wheelR * 1.15, 0, id, sel);

    // Rear seat post + ergonomic saddle (-Z)
    const seatH = h * 0.68;
    const seatPost = addPart(group, new THREE.BoxGeometry(0.05, seatH * 0.72, 0.06), p.metalMat, 0, seatH * 0.48, -d * 0.24, id, sel);
    seatPost.rotation.x = -0.22;
    addPart(group, new THREE.BoxGeometry(Math.min(0.22, w * 0.42), 0.06, Math.min(0.26, d * 0.24)), p.screenDarkMat, 0, seatH, -d * 0.28, id, sel);

    // Front handlebar stem (+Z)
    const stemH = h * 0.76;
    const stem = addPart(group, new THREE.BoxGeometry(0.055, stemH * 0.75, 0.065), p.darkMat, 0, stemH * 0.52, d * 0.26, id, sel);
    stem.rotation.x = 0.22;

    // Curved / wide handlebars
    const handleY = h * 0.86;
    const handleW = Math.min(w * 0.88, 0.52);
    addPart(group, new THREE.CylinderGeometry(0.018, 0.018, handleW, 10), p.screenDarkMat, 0, handleY, d * 0.30, id, sel).rotation.z = Math.PI / 2;
    for (const sx of [-handleW / 2, handleW / 2]) {
        addPart(group, new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8), p.screenDarkMat, sx, handleY + 0.04, d * 0.24, id, sel).rotation.x = 0.7;
    }

    // Top compact display console
    const consMats = photoMat
        ? [p.darkMat, p.darkMat, photoMat, p.darkMat, p.darkMat, photoMat]
        : p.screenDarkMat;
    const monitor = addPart(group, new THREE.BoxGeometry(Math.min(0.24, w * 0.46), 0.15, 0.04), consMats, 0, h - 0.08, d * 0.30, id, sel);
    monitor.rotation.x = -0.45;
}

// ============================================================================
// 14. Default Architectural Box (with matched sides & photo on top/front/back)
// ============================================================================
function buildBox(group, w, d, h, p, photoMat, id, sel, isSelected) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = photoMat
        ? [p.bodyMat, p.bodyMat, photoMat, p.darkMat, photoMat, photoMat]
        : p.bodyMat;
    addPart(group, geo, mat, 0, h / 2, 0, id, sel);

    const edgeGeo = new THREE.EdgesGeometry(geo);
    const edgeMat = new THREE.LineBasicMaterial({
        color: isSelected ? 0x1f1933 : 0xffffff,
        transparent: true,
        opacity: isSelected ? 0.95 : 0.38,
    });
    const edges = new THREE.LineSegments(edgeGeo, edgeMat);
    edges.position.y = h / 2;
    group.add(edges);

    if (!photoMat) {
        const trimW = w * 0.72;
        const trimH = Math.min(0.09, h * 0.16);
        addPart(group, new THREE.BoxGeometry(trimW, trimH, 0.018), p.metalMat, 0, Math.min(h - trimH, h * 0.76), d / 2 + 0.008, id, sel);
    }
}
