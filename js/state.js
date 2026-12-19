// Central Application State & Geometry Utilities (cm <-> px, OBB, Rooms)

export const FURNITURE_COLORS = [
    '#7c4dff', '#3b82f6', '#0ea5e9', '#10b981',
    '#f59e0b', '#f97316', '#ec4899', '#8b5cf6',
    '#64748b', '#92400e',
];

export const ROOM_COLORS = [
    '#7c4dff', '#0ea5e9', '#10b981', '#f59e0b',
    '#ec4899', '#6366f1', '#14b8a6', '#f43f5e',
];

export const DEFAULT_FURNITURE_PRESETS = [
    { name: '양문형 냉장고', category: '주방', model_type: 'fridge', width_cm: 91, depth_cm: 74, height_cm: 178, color: '#64748b', memo: '앞문 열림 공간 고려' },
    { name: '김치냉장고', category: '주방', model_type: 'fridge', width_cm: 70, depth_cm: 70, height_cm: 180, color: '#0ea5e9', memo: '스탠드형' },
    { name: '4인 식탁', category: '주방', model_type: 'table', width_cm: 140, depth_cm: 80, height_cm: 75, color: '#92400e', memo: '의자 포함 시 앞뒤 여유' },
    { name: '3인 소파', category: '거실', model_type: 'sofa', width_cm: 210, depth_cm: 92, height_cm: 85, color: '#7c4dff', memo: '거실 메인 소파' },
    { name: 'TV 거실장', category: '거실', model_type: 'cabinet', width_cm: 180, depth_cm: 45, height_cm: 50, color: '#f59e0b', memo: '65인치 TV 거치' },
    { name: '퀸 침대', category: '침실', model_type: 'bed', width_cm: 160, depth_cm: 210, height_cm: 100, color: '#ec4899', memo: '프레임 포함' },
    { name: '컴퓨터 책상', category: '서재', model_type: 'desk', width_cm: 140, depth_cm: 70, height_cm: 74, color: '#3b82f6', memo: '모니터/키보드' },
    { name: '2도어 옷장', category: '수납', model_type: 'wardrobe', width_cm: 120, depth_cm: 60, height_cm: 210, color: '#10b981', memo: '여닫이/슬라이딩' },
];

/**
 * Resolves the 3D sculptural preset for a furniture item.
 * If model_type is 'auto' or unset, smartly infers from the item's Korean/English name.
 */
export function resolveModelType(item) {
    const explicit = item?.model_type;
    if (explicit && explicit !== 'auto') return explicit;
    const name = (item?.name || '').toLowerCase();

    if (/원형|라운드|둥근|round/.test(name)) return 'round_table';
    if (/거실장|티비장|tv장|tv\s*거실장|콘솔|협탁|장식장/.test(name)) return 'cabinet';
    if (/tv|티비|텔레비전|모니터|스크린|oled|qled/.test(name)) return 'tv';
    if (/소파|쇼파|카우치|sofa|couch/.test(name)) return 'sofa';
    if (/식탁|테이블|탁자|table|dining/.test(name)) return 'table';
    if (/책상|데스크|desk/.test(name)) return 'desk';
    if (/침대|베드|매트리스|bed/.test(name)) return 'bed';
    if (/냉장고|김치|냉동고|fridge|refrigerator/.test(name)) return 'fridge';
    if (/옷장|장롱|붙박이|서랍장|행거|수납장|책장|신발장|wardrobe|closet|dresser/.test(name)) return 'wardrobe';
    if (/의자|체어|스툴|chair|stool/.test(name)) return 'chair';
    if (/피아노|건반|오르간|piano|organ/.test(name)) return 'piano';
    if (/런닝|러닝|트레드밀|워킹패드|treadmill|running/.test(name)) return 'treadmill';
    if (/자전거|싸이클|사이클|바이크|스피닝|bike|cycle|spinning/.test(name)) return 'exercise_bike';
    return 'box';
}

export const state = {
    user: null,
    viewMode: '2d',           // '2d' | '3d'
    activeTool: 'select',     // 'select' | 'calibrate' | 'room'

    floorplans: [],
    currentFloorplan: null,
    floorplanImage: null,     // Loaded HTMLImageElement

    furnitureCatalog: [],
    categoryFilter: '전체',
    searchQuery: '',

    rooms: [],
    selectedRoomId: null,

    placedItems: [],          // [{ instanceId, furnitureId, name, category, width_cm, depth_cm, height_cm, color, x_px, y_px, rotation_deg, note }]
    selectedInstanceId: null,

    savedLayouts: [],
    currentLayoutId: null,
    currentLayoutName: '새 배치',
    isDirty: false,

    snapEnabled: true,
    showRooms: true,
    show3DLabels: true,
    show3DRooms: true,

    undoStack: [],
};

const listeners = new Set();

export function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export function notify(topic = 'all') {
    listeners.forEach((fn) => fn(topic, state));
}

export function pushUndoSnapshot() {
    const snapshot = JSON.stringify(state.placedItems);
    if (state.undoStack[state.undoStack.length - 1] === snapshot) return;
    state.undoStack.push(snapshot);
    if (state.undoStack.length > 40) state.undoStack.shift();
}

export function undoPlacedItems() {
    if (state.undoStack.length === 0) return false;
    const prev = state.undoStack.pop();
    state.placedItems = JSON.parse(prev);
    if (
        state.selectedInstanceId &&
        !state.placedItems.some((it) => it.instanceId === state.selectedInstanceId)
    ) {
        state.selectedInstanceId = null;
    }
    state.isDirty = true;
    notify('placed');
    return true;
}

export function getPxPerCm() {
    return state.currentFloorplan?.px_per_cm || 2.0;
}

export function cmToPx(cm) {
    return cm * getPxPerCm();
}

export function pxToCm(px) {
    return px / getPxPerCm();
}

export function snapPx(px, stepCm = 5) {
    if (!state.snapEnabled) return px;
    const cm = pxToCm(px);
    const snappedCm = Math.round(cm / stepCm) * stepCm;
    return cmToPx(snappedCm);
}

export function generateInstanceId() {
    return 'inst_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

// Shared Furniture Image Cache (used by 2D main canvas & right room detail canvas)
const furnitureImageCache = new Map();

export function getFurnitureImage(url, onLoadCallback) {
    if (!url) return null;
    let entry = furnitureImageCache.get(url);
    if (!entry) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        entry = { img, loaded: false, failed: false, callbacks: new Set() };
        furnitureImageCache.set(url, entry);
        img.onload = () => {
            entry.loaded = true;
            entry.callbacks.forEach((cb) => {
                try { cb(); } catch { /* ignore */ }
            });
            entry.callbacks.clear();
        };
        img.onerror = () => {
            entry.failed = true;
            entry.callbacks.clear();
        };
        img.src = url;
    }
    if (entry.loaded) return entry.img;
    if (!entry.failed && onLoadCallback) {
        entry.callbacks.add(onLoadCallback);
    }
    return null;
}

/**
 * Returns the 4 world-space corners (px) of a placed furniture item.
 */
export function getItemCorners(item) {
    const hw = cmToPx(item.width_cm) / 2;
    const hd = cmToPx(item.depth_cm) / 2;
    const rad = ((item.rotation_deg || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const cx = item.x_px;
    const cy = item.y_px;

    const local = [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
    ];
    return local.map(([lx, ly]) => ({
        x: cx + lx * cos - ly * sin,
        y: cy + lx * sin + ly * cos,
    }));
}

/**
 * Axis-aligned bounding box (px) of a rotated furniture item.
 */
export function getItemAABB(item) {
    const corners = getItemCorners(item);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
    }
    return { minX, maxX, minY, maxY };
}

/**
 * Hit test a world-space point (wx, wy) against a rotated furniture item.
 */
export function hitTestItem(item, wx, wy) {
    const dx = wx - item.x_px;
    const dy = wy - item.y_px;
    const rad = -((item.rotation_deg || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;

    const hw = cmToPx(item.width_cm) / 2;
    const hd = cmToPx(item.depth_cm) / 2;
    return Math.abs(lx) <= hw && Math.abs(ly) <= hd;
}

/**
 * Separating Axis Theorem (SAT) 2D footprint overlap test for two oriented rectangles (px).
 */
export function itemsOverlap2D(a, b) {
    const ca = getItemCorners(a);
    const cb = getItemCorners(b);
    const axes = [];

    for (const poly of [ca, cb]) {
        for (let i = 0; i < 2; i++) {
            const p1 = poly[i];
            const p2 = poly[i + 1];
            const edgeX = p2.x - p1.x;
            const edgeY = p2.y - p1.y;
            const len = Math.hypot(edgeX, edgeY) || 1;
            axes.push({ x: -edgeY / len, y: edgeX / len });
        }
    }

    const eps = 1.5;
    for (const axis of axes) {
        let minA = Infinity, maxA = -Infinity;
        for (const p of ca) {
            const proj = p.x * axis.x + p.y * axis.y;
            if (proj < minA) minA = proj;
            if (proj > maxA) maxA = proj;
        }
        let minB = Infinity, maxB = -Infinity;
        for (const p of cb) {
            const proj = p.x * axis.x + p.y * axis.y;
            if (proj < minB) minB = proj;
            if (proj > maxB) maxB = proj;
        }
        if (maxA - eps <= minB || maxB - eps <= minA) {
            return false;
        }
    }
    return true;
}

/**
 * 3D-aware collision check: two items overlap only if BOTH their 2D footprints
 * AND their vertical [elevation_cm, elevation_cm + height_cm] ranges intersect.
 * Placing a TV at elevation=50cm atop a 50cm TV stand does NOT count as a collision.
 */
export function itemsOverlap(a, b) {
    if (!itemsOverlap2D(a, b)) return false;
    const aBot = Number(a.elevation_cm || 0);
    const aTop = aBot + Number(a.height_cm || 0);
    const bBot = Number(b.elevation_cm || 0);
    const bTop = bBot + Number(b.height_cm || 0);
    const vEps = 0.5;
    if (aTop <= bBot + vEps || bTop <= aBot + vEps) return false;
    return true;
}

/**
 * Finds the highest-top furniture whose 2D footprint overlaps `item`,
 * so we can offer one-click stacking (e.g. "TV 거실장 위 50cm에 올리기").
 */
export function findSupportingItemBelow(item, items = state.placedItems) {
    if (!item) return null;
    let best = null;
    let bestTop = -1;
    for (const other of items) {
        if (other.instanceId === item.instanceId) continue;
        if (!itemsOverlap2D(item, other)) continue;
        const otherTop = Number(other.elevation_cm || 0) + Number(other.height_cm || 0);
        if (otherTop > bestTop) {
            bestTop = otherTop;
            best = other;
        }
    }
    return best ? { item: best, topCm: Math.round(bestTop * 10) / 10 } : null;
}

/**
 * Returns items ordered ascending by elevation_cm so higher items draw on top in 2D.
 */
export function getSortedItemsForRender(items = state.placedItems) {
    return items
        .map((it, idx) => ({ it, idx }))
        .sort((a, b) => {
            const diff = Number(a.it.elevation_cm || 0) - Number(b.it.elevation_cm || 0);
            return diff !== 0 ? diff : a.idx - b.idx;
        })
        .map((x) => x.it);
}

export function getOverlappingInstanceIds(items) {
    const ids = new Set();
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            if (itemsOverlap(items[i], items[j])) {
                ids.add(items[i].instanceId);
                ids.add(items[j].instanceId);
            }
        }
    }
    return ids;
}

/**
 * Check if a placed furniture item's center (or bounding box overlap) is inside a room.
 */
export function isItemInRoom(item, room) {
    if (!room) return false;
    return (
        item.x_px >= room.x_px &&
        item.x_px <= room.x_px + room.width_px &&
        item.y_px >= room.y_px &&
        item.y_px <= room.y_px + room.height_px
    );
}

export function getItemsInRoom(room) {
    if (!room) return [];
    return state.placedItems.filter((it) => isItemInRoom(it, room));
}

export function getRoomMetrics(room) {
    const wCm = Math.round(pxToCm(room.width_px));
    const hCm = Math.round(pxToCm(room.height_px));
    const areaM2 = (wCm * hCm) / 10000;
    const pyeong = areaM2 / 3.305785;
    return { wCm, hCm, areaM2, pyeong };
}

/**
 * Generates a crisp sample apartment floorplan PNG DataURL (1200x860, exact 1 px/cm = 12m x 8.6m)
 * so users can explore immediately even before uploading their own image.
 */
export function generateSampleFloorplanDataURL() {
    const W = 1200;
    const H = 860;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    // Background paper
    ctx.fillStyle = '#fcfcff';
    ctx.fillRect(0, 0, W, H);

    // Subtle 50cm architectural grid (50px)
    ctx.strokeStyle = '#efeefa';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 50) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y <= H; y += 50) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Room floor fills (outer apartment box: x=100..1100 (1000cm=10m), y=80..780 (700cm=7m))
    const rooms = [
        { x: 100, y: 80, w: 380, h: 360, fill: '#f9f6f0', label: '안방 (3.8m × 3.6m)' },
        { x: 480, y: 80, w: 420, h: 380, fill: '#fdfbf7', label: '거실 (4.2m × 3.8m)' },
        { x: 900, y: 80, w: 200, h: 380, fill: '#f3f7fa', label: '베란다' },
        { x: 100, y: 440, w: 380, h: 340, fill: '#f7f5fc', label: '서재 / 작은방 (3.8m × 3.4m)' },
        { x: 480, y: 460, w: 420, h: 320, fill: '#f4f8f5', label: '주방 / 다이닝 (4.2m × 3.2m)' },
        { x: 900, y: 460, w: 200, h: 320, fill: '#f6f6f8', label: '현관 / 다용도실' },
    ];

    for (const r of rooms) {
        ctx.fillStyle = r.fill;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.fillStyle = '#9b94b4';
        ctx.font = '600 17px "Noto Sans KR", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(r.label, r.x + r.w / 2, r.y + r.h / 2);
    }

    // Outer thick structural walls
    ctx.strokeStyle = '#2d2645';
    ctx.lineWidth = 14;
    ctx.strokeRect(100, 80, 1000, 700);

    // Interior walls
    ctx.lineWidth = 8;
    const drawWall = (x1, y1, x2, y2) => {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    drawWall(480, 80, 480, 320);
    drawWall(480, 410, 480, 560);
    drawWall(480, 650, 480, 780);
    drawWall(100, 440, 480, 440);
    drawWall(480, 460, 620, 460);
    drawWall(790, 460, 1100, 460);
    drawWall(900, 80, 900, 190);
    drawWall(900, 350, 900, 560);
    drawWall(900, 650, 900, 780);

    // Windows (cyan accent lines)
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 6;
    drawWall(200, 80, 380, 80);
    drawWall(560, 80, 820, 80);
    drawWall(1100, 140, 1100, 400);
    drawWall(200, 780, 380, 780);

    // Door arcs
    ctx.strokeStyle = '#8b83a8';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    const drawDoorArc = (cx, cy, r, start, end) => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, start, end);
        ctx.stroke();
    };
    drawDoorArc(480, 320, 90, 0, Math.PI / 2);
    drawDoorArc(480, 560, 90, 0, Math.PI / 2);
    drawDoorArc(900, 560, 90, 0, Math.PI / 2);
    ctx.setLineDash([]);

    // Dimension guide at top (1000cm = 10m)
    ctx.strokeStyle = '#6d4aff';
    ctx.fillStyle = '#6d4aff';
    ctx.lineWidth = 2;
    drawWall(100, 42, 1100, 42);
    drawWall(100, 34, 100, 50);
    drawWall(1100, 34, 1100, 50);
    ctx.font = '700 15px "Inter", sans-serif';
    ctx.fillText('기준 길이: 1000 cm (10.0 m)  |  축척 자동 설정됨 (1 px = 1 cm)', 600, 25);

    return {
        dataUrl: c.toDataURL('image/png'),
        width: W,
        height: H,
        pxPerCm: 1.0,
        sampleRooms: [
            { name: '거실', x_px: 480, y_px: 80, width_px: 420, height_px: 380, color: '#7c4dff' },
            { name: '주방', x_px: 480, y_px: 460, width_px: 420, height_px: 320, color: '#10b981' },
            { name: '안방', x_px: 100, y_px: 80, width_px: 380, height_px: 360, color: '#ec4899' },
            { name: '서재', x_px: 100, y_px: 440, width_px: 380, height_px: 340, color: '#0ea5e9' },
        ],
    };
}
