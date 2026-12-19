// Main Application Orchestrator for Youns House

import {
    initSupabase,
    checkHouseTablesReady,
    isDbReady,
    uploadFloorplanImage,
    uploadFurnitureImage,
    fetchFloorplans,
    createFloorplan,
    updateFloorplan,
    deleteFloorplan,
    fetchFurniture,
    createFurniture,
    createFurnitureBatch,
    updateFurniture,
    deleteFurniture,
    fetchRooms,
    createRoom,
    updateRoom,
    deleteRoom,
    fetchLayouts,
    createLayout,
    updateLayout,
    deleteLayout,
} from './supabaseClient.js';

import { initAuth, openAuthModal } from './auth.js';
import {
    state,
    subscribe,
    notify,
    pushUndoSnapshot,
    undoPlacedItems,
    FURNITURE_COLORS,
    ROOM_COLORS,
    DEFAULT_FURNITURE_PRESETS,
    pxToCm,
    cmToPx,
    snapPx,
    getItemAABB,
    isItemInRoom,
    getItemsInRoom,
    getRoomMetrics,
    findSupportingItemBelow,
    generateInstanceId,
    generateSampleFloorplanDataURL,
} from './state.js';
import { Canvas2DController } from './canvas2d.js';
import { RoomDetailCanvas } from './roomDetailCanvas.js';
import { Viewer3DController } from './viewer3d.js';
import { processFurnitureImage } from './imageProcessor.js';

let canvas2d = null;
let roomDetailCanvas = null;
let viewer3d = null;

// Pending modal contexts
let pendingUploadFile = null;
let pendingUploadImageMeta = null;
let pendingCalMeasurement = null;
let pendingRoomRect = null;
let selectedCatalogFurnitureId = null;
let lastAddedFurnitureId = null;
let pendingFurnitureImageFile = null;
let rawFurnitureImageSource = null;
let currentFurnitureImageUrl = '';

// ============================================================================
// Bootstrap
// ============================================================================

async function bootstrap() {
    initColorSwatches();
    bindGlobalUI();

    canvas2d = new Canvas2DController(document.getElementById('floorplan-canvas'), {
        onCalibrationMeasured: handleCalibrationMeasured,
        onRoomRectDrawn: handleRoomRectDrawn,
        onImageFileDropped: handleFloorplanFileSelected,
    });

    roomDetailCanvas = new RoomDetailCanvas(document.getElementById('room-detail-canvas'));
    viewer3d = new Viewer3DController(document.getElementById('three-container'));

    subscribe((topic) => {
        if (topic === 'placed-live') {
            roomDetailCanvas.render();
            updateRoomClearanceAndInspector();
            updateUnsavedIndicator();
            return;
        }
        canvas2d.render();
        roomDetailCanvas.render();
        if (state.viewMode === '3d') {
            viewer3d.syncScene(false);
        }
        renderRoomsPanel();
        updateSelectionToolbar();
        updateRoomClearanceAndInspector();
        updateUnsavedIndicator();
    });

    try {
        await initSupabase();
        const ready = await checkHouseTablesReady();
        updateSchemaBanner(!ready);
    } catch (err) {
        console.error(err);
        showToast('Supabase 연결 초기화 실패: ' + err.message, 'error');
    }

    const existingUser = initAuth(async (user) => {
        state.user = user;
        await loadUserWorkspace();
        if (user) {
            showToast(`${user.nickname || user.username}님 환영합니다!`, 'success');
        } else {
            showToast('로그아웃되었습니다. 게스트 모드로 전환합니다.');
        }
    });

    state.user = existingUser;
    await loadUserWorkspace();

    if (!existingUser) {
        // Show familiar Youns_PG login modal on first visit (user can click '둘러보기' too)
        openAuthModal('login');
    }
}

async function loadUserWorkspace() {
    const uid = state.user?.id || null;
    const [floorplans, furniture, layouts] = await Promise.all([
        fetchFloorplans(uid),
        fetchFurniture(uid),
        fetchLayouts(uid),
    ]);

    state.floorplans = floorplans;
    state.furnitureCatalog = furniture;
    state.savedLayouts = layouts;
    state.selectedInstanceId = null;
    state.selectedRoomId = null;
    state.undoStack = [];

    renderFurnitureCatalog();
    renderFloorplanSelector();

    if (floorplans.length > 0) {
        await selectFloorplan(floorplans[0]);
    } else {
        clearActiveFloorplan();
    }
}

function updateSchemaBanner(show) {
    const banner = document.getElementById('schema-banner');
    if (banner) banner.style.display = show ? 'flex' : 'none';
}

// ============================================================================
// Floorplan Loading, Upload, Sample & Calibration
// ============================================================================

function clearActiveFloorplan() {
    state.currentFloorplan = null;
    state.floorplanImage = null;
    state.rooms = [];
    state.placedItems = [];
    state.selectedRoomId = null;
    state.selectedInstanceId = null;
    state.currentLayoutId = null;
    state.currentLayoutName = '새 배치';
    state.isDirty = false;

    document.getElementById('canvas-empty-state').style.display = 'flex';
    document.getElementById('scale-status-pill').style.display = 'none';
    document.getElementById('btn-delete-floorplan').style.display = 'none';
    renderFloorplanSelector();
    updateLayoutBadge();
    notify('all');
}

async function selectFloorplan(fp, autoLoadLatestLayout = true) {
    if (!fp) {
        clearActiveFloorplan();
        return;
    }

    state.currentFloorplan = fp;
    state.selectedInstanceId = null;
    state.selectedRoomId = null;
    state.undoStack = [];

    try {
        const img = await loadImageElement(fp.image_url);
        state.floorplanImage = img;
    } catch (err) {
        showToast('도면 이미지를 불러오지 못했습니다.', 'error');
        return;
    }

    const uid = state.user?.id || null;
    state.rooms = await fetchRooms(uid, fp.id);
    if (state.rooms.length > 0) {
        state.selectedRoomId = state.rooms[0].id;
    }

    // Load most recent saved layout for this floorplan if available
    const fpLayouts = state.savedLayouts.filter((l) => String(l.floorplan_id) === String(fp.id));
    if (autoLoadLatestLayout && fpLayouts.length > 0) {
        const latest = fpLayouts[0];
        state.placedItems = Array.isArray(latest.items) ? structuredClone(latest.items) : [];
        state.currentLayoutId = latest.id;
        state.currentLayoutName = latest.name;
        state.isDirty = false;
    } else {
        state.placedItems = [];
        state.currentLayoutId = null;
        state.currentLayoutName = '새 배치';
        state.isDirty = false;
    }

    document.getElementById('canvas-empty-state').style.display = 'none';
    document.getElementById('scale-status-pill').style.display = 'flex';
    document.getElementById('btn-delete-floorplan').style.display = 'inline-flex';

    renderFloorplanSelector();
    updateScaleStatusPill();
    updateLayoutBadge();
    canvas2d.fitToScreen();
    if (state.viewMode === '3d') {
        viewer3d.syncScene(true);
    }
    notify('all');
}

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

function renderFloorplanSelector() {
    const sel = document.getElementById('floorplan-select');
    if (!sel) return;
    if (state.floorplans.length === 0) {
        sel.innerHTML = '<option value="">도면을 업로드하세요</option>';
        return;
    }
    sel.innerHTML = state.floorplans
        .map((fp) => `<option value="${fp.id}" ${String(fp.id) === String(state.currentFloorplan?.id) ? 'selected' : ''}>${escapeHtml(fp.name)}</option>`)
        .join('');
}

function updateScaleStatusPill() {
    const fp = state.currentFloorplan;
    const dot = document.getElementById('scale-status-dot');
    const txt = document.getElementById('scale-status-text');
    const btn = document.getElementById('btn-quick-calibrate');
    if (!fp || !dot || !txt) return;

    if (fp.is_calibrated) {
        dot.className = 'status-dot ok';
        const wM = (pxToCm(fp.image_width) / 100).toFixed(1);
        const hM = (pxToCm(fp.image_height) / 100).toFixed(1);
        txt.textContent = `축척 완료 (${fp.px_per_cm.toFixed(2)} px/cm · 약 ${wM}×${hM}m)`;
        btn.textContent = '다시 설정';
    } else {
        dot.className = 'status-dot warn';
        txt.textContent = '축척 미설정 (기본 비율 적용 중)';
        btn.textContent = '비율 맞추기';
    }
}

async function handleFloorplanFileSelected(file) {
    if (!file || !file.type.startsWith('image/')) {
        showToast('PNG, JPG, WEBP 등 이미지 파일만 업로드할 수 있습니다.', 'warn');
        return;
    }

    const previewUrl = URL.createObjectURL(file);
    try {
        const img = await loadImageElement(previewUrl);
        pendingUploadFile = file;
        pendingUploadImageMeta = { width: img.naturalWidth, height: img.naturalHeight };

        document.getElementById('upload-preview-img').src = previewUrl;
        document.getElementById('upload-preview-meta').textContent =
            `${file.name} (${img.naturalWidth} × ${img.naturalHeight} px)`;
        document.getElementById('floorplan-name-input').value =
            file.name.replace(/\.[^/.]+$/, '') || '우리집 도면';
        openModal('floorplan-name-modal');
    } catch {
        showToast('이미지 파일을 읽을 수 없습니다.', 'error');
    }
}

async function handleConfirmFloorplanUpload(e) {
    e.preventDefault();
    if (!pendingUploadFile || !pendingUploadImageMeta) return;

    const btn = document.getElementById('btn-confirm-upload');
    btn.disabled = true;
    btn.textContent = '업로드 중...';

    try {
        const name = document.getElementById('floorplan-name-input').value.trim() || '우리집 도면';
        const uid = state.user?.id || null;
        const imageUrl = await uploadFloorplanImage(pendingUploadFile, uid);

        // Reasonable initial default scale (assume floorplan width ≈ 1000cm = 10m until user calibrates)
        const defaultPxPerCm = Math.max(0.4, pendingUploadImageMeta.width / 1000);

        const created = await createFloorplan(uid, {
            name,
            image_url: imageUrl,
            image_width: pendingUploadImageMeta.width,
            image_height: pendingUploadImageMeta.height,
            px_per_cm: defaultPxPerCm,
            is_calibrated: false,
            calibration_data: null,
        });

        state.floorplans.unshift(created);
        closeModal('floorplan-name-modal');
        await selectFloorplan(created, false);
        showToast('도면이 업로드되었습니다! 상단 [축척 설정]으로 실제 cm 비율을 맞춰주세요.', 'success');
    } catch (err) {
        console.error(err);
        showToast('도면 저장 오류: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '도면 올리기';
        pendingUploadFile = null;
        pendingUploadImageMeta = null;
    }
}

async function handleLoadSampleFloorplan() {
    try {
        const sample = generateSampleFloorplanDataURL();
        const uid = state.user?.id || null;

        const created = await createFloorplan(uid, {
            name: '샘플 아파트 평면도 (10m × 7m)',
            image_url: sample.dataUrl,
            image_width: sample.width,
            image_height: sample.height,
            px_per_cm: sample.pxPerCm,
            is_calibrated: true,
            calibration_data: { p1: { x: 100, y: 80 }, p2: { x: 1100, y: 80 }, realCm: 1000 },
        });
        state.floorplans.unshift(created);

        // Create sample named rooms
        for (const r of sample.sampleRooms) {
            await createRoom(uid, { ...r, floorplan_id: created.id });
        }

        // Also seed starter furniture if catalog is empty
        if (state.furnitureCatalog.length === 0) {
            const added = await createFurnitureBatch(uid, DEFAULT_FURNITURE_PRESETS);
            state.furnitureCatalog = [...added, ...state.furnitureCatalog];
            renderFurnitureCatalog();
        }

        await selectFloorplan(created, false);
        showToast('샘플 도면과 공간(거실·주방·안방·서재)이 준비되었습니다! 왼쪽 가구를 드래그해 배치해 보세요.', 'success');
    } catch (err) {
        showToast('샘플 도면 생성 오류: ' + err.message, 'error');
    }
}

function handleCalibrationMeasured(p1, p2, distPx) {
    pendingCalMeasurement = { p1, p2, distPx };
    document.getElementById('cal-px-readout').textContent = `${Math.round(distPx)} px`;
    const input = document.getElementById('cal-real-cm');
    input.value = Math.round(pxToCm(distPx));
    openModal('calibrate-modal');
    setTimeout(() => input.select(), 60);
}

async function handleCalibrationSubmit(e) {
    e.preventDefault();
    if (!pendingCalMeasurement || !state.currentFloorplan) return;
    const realCm = parseFloat(document.getElementById('cal-real-cm').value);
    if (!realCm || realCm <= 0) {
        showToast('올바른 실제 길이(cm)를 입력해 주세요.', 'warn');
        return;
    }

    const newPxPerCm = pendingCalMeasurement.distPx / realCm;
    const calData = {
        p1: pendingCalMeasurement.p1,
        p2: pendingCalMeasurement.p2,
        realCm,
    };

    try {
        const uid = state.user?.id || null;
        const updated = await updateFloorplan(uid, state.currentFloorplan.id, {
            px_per_cm: newPxPerCm,
            is_calibrated: true,
            calibration_data: calData,
        });
        if (updated) {
            Object.assign(state.currentFloorplan, updated);
        } else {
            state.currentFloorplan.px_per_cm = newPxPerCm;
            state.currentFloorplan.is_calibrated = true;
            state.currentFloorplan.calibration_data = calData;
        }

        closeModal('calibrate-modal');
        setActiveTool('select');
        updateScaleStatusPill();
        notify('all');
        showToast(`도면 축척이 설정되었습니다 (${newPxPerCm.toFixed(2)} px/cm).`, 'success');
    } catch (err) {
        showToast('축척 저장 오류: ' + err.message, 'error');
    } finally {
        pendingCalMeasurement = null;
    }
}

// ============================================================================
// Furniture Catalog (Left Sidebar — Scrollable + Drag & Drop)
// ============================================================================

function setCategoryFilter(cat) {
    state.categoryFilter = cat;
    document.querySelectorAll('#category-chips .chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.cat === cat);
    });
}

async function refreshFurnitureCatalog(showFeedback = false) {
    const uid = state.user?.id || null;
    try {
        const fresh = await fetchFurniture(uid);
        state.furnitureCatalog = fresh;
        renderFurnitureCatalog();
        if (showFeedback) {
            showToast(`가구 목록을 새로고침했습니다 (${fresh.length}개).`, 'success');
        }
    } catch (err) {
        if (showFeedback) {
            showToast('가구 목록 새로고침 오류: ' + err.message, 'error');
        }
    }
}

function renderFurnitureCatalog() {
    const listEl = document.getElementById('furniture-list');
    if (!listEl) return;

    const q = state.searchQuery.toLowerCase();
    const cat = state.categoryFilter;

    const filtered = state.furnitureCatalog.filter((f) => {
        if (!f) return false;
        if (cat !== '전체' && (f.category || '기타') !== cat) return false;
        if (q && !(f.name || '').toLowerCase().includes(q) && !(f.memo || '').toLowerCase().includes(q)) return false;
        return true;
    });

    if (filtered.length === 0) {
        listEl.innerHTML = `
            <div class="empty-list-hint">
                ${state.furnitureCatalog.length === 0
                    ? '등록된 가구가 없습니다.<br>상단 <strong>+ 가구 등록</strong> 또는 하단 예시 버튼으로 가구를 추가해 보세요.'
                    : '검색 조건에 맞는 가구가 없습니다.'}
            </div>
        `;
        return;
    }

    listEl.innerHTML = filtered.map((f) => {
        const isSelected = String(f.id) === String(selectedCatalogFurnitureId);
        const isJustAdded = String(f.id) === String(lastAddedFurnitureId);
        const hasImg = Boolean(f.image_url);
        return `
        <div class="furniture-card ${isSelected ? 'selected' : ''} ${isJustAdded ? 'just-added' : ''}" draggable="true" data-furn-id="${f.id}">
            <div class="furn-swatch ${hasImg ? 'has-image' : ''}" style="background:${escapeHtml(f.color || '#7c4dff')};">
                ${hasImg
                    ? `<img src="${escapeHtml(f.image_url)}" alt="${escapeHtml(f.name)}">`
                    : escapeHtml((f.name || '?').slice(0, 2))}
            </div>
            <div class="furn-info">
                <div class="furn-name-row">
                    <span class="furn-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                    <span class="furn-cat-tag">${escapeHtml(f.category || '기타')}</span>
                </div>
                <div class="furn-dims">${f.width_cm} × ${f.depth_cm} × ${f.height_cm} cm${Number(f.elevation_cm || 0) > 0 ? ` · ↑${f.elevation_cm}cm` : ''}</div>
            </div>
            <div class="furn-card-actions">
                <button type="button" class="furn-mini-btn place" data-action="place" title="도면에 바로 추가">+</button>
                <div style="display:flex; gap:3px;">
                    <button type="button" class="furn-mini-btn" data-action="edit" title="수정">✏️</button>
                    <button type="button" class="furn-mini-btn del" data-action="delete" title="삭제">×</button>
                </div>
            </div>
        </div>
    `;
    }).join('');

    // Bind click, double-click, drag & button events on each card
    listEl.querySelectorAll('.furniture-card').forEach((card) => {
        const furnId = card.dataset.furnId;
        const furn = state.furnitureCatalog.find((x) => String(x.id) === String(furnId));
        if (!furn) return;

        card.addEventListener('click', () => {
            selectedCatalogFurnitureId = furn.id;
            listEl.querySelectorAll('.furniture-card').forEach((c) => {
                c.classList.toggle('selected', c.dataset.furnId === String(furn.id));
            });
        });

        card.addEventListener('dblclick', () => {
            placeFurnitureQuick(furn);
        });

        card.addEventListener('dragstart', (e) => {
            selectedCatalogFurnitureId = furn.id;
            window.__draggingFurniture = furn;
            e.dataTransfer.setData('application/x-youns-furniture', JSON.stringify(furn));
            e.dataTransfer.effectAllowed = 'copy';
            card.classList.add('dragging');
        });

        card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            window.__draggingFurniture = null;
        });

        card.querySelector('[data-action="place"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            placeFurnitureQuick(furn);
        });
        card.querySelector('[data-action="edit"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openFurnitureModal(furn);
        });
        card.querySelector('[data-action="delete"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            handleDeleteFurniture(furn);
        });
    });

    if (lastAddedFurnitureId !== null) {
        listEl.scrollTop = 0;
        const clearId = lastAddedFurnitureId;
        setTimeout(() => {
            if (lastAddedFurnitureId === clearId) lastAddedFurnitureId = null;
        }, 1500);
    }
}

function placeFurnitureQuick(furn) {
    if (!state.floorplanImage) {
        showToast('먼저 도면 이미지를 업로드해 주세요.', 'warn');
        return;
    }

    // Place in center of currently selected room if one exists, otherwise view center
    let targetX, targetY;
    const selectedRoom = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
    if (selectedRoom) {
        targetX = selectedRoom.x_px + selectedRoom.width_px / 2;
        targetY = selectedRoom.y_px + selectedRoom.height_px / 2;
    } else {
        const vc = canvas2d.getViewCenterWorld();
        targetX = Math.max(40, Math.min(state.floorplanImage.width - 40, vc.x));
        targetY = Math.max(40, Math.min(state.floorplanImage.height - 40, vc.y));
    }

    pushUndoSnapshot();
    const newItem = {
        instanceId: generateInstanceId(),
        furnitureId: furn.id,
        name: furn.name,
        category: furn.category || '기타',
        model_type: furn.model_type || 'auto',
        width_cm: Number(furn.width_cm),
        depth_cm: Number(furn.depth_cm),
        height_cm: Number(furn.height_cm),
        elevation_cm: Math.max(0, Number(furn.elevation_cm || 0)),
        color: furn.color || '#7c4dff',
        image_url: furn.image_url || '',
        x_px: snapPx(targetX),
        y_px: snapPx(targetY),
        rotation_deg: 0,
        note: furn.memo || '',
    };
    state.placedItems.push(newItem);
    state.selectedInstanceId = newItem.instanceId;
    state.isDirty = true;
    notify('placed');
    showToast(`'${furn.name}'을(를) 도면에 배치했습니다.`);
}

function updateFurnitureImagePreview(src, metaText = '') {
    const wrap = document.getElementById('furn-image-preview-wrap');
    const img = document.getElementById('furn-image-preview');
    const meta = document.getElementById('furn-image-meta');
    const clearBtn = document.getElementById('btn-furn-image-clear');
    if (!wrap || !img || !clearBtn) return;

    if (src) {
        img.src = src;
        wrap.style.display = 'block';
        clearBtn.style.display = 'inline-flex';
        if (meta) {
            meta.textContent = metaText;
            meta.style.display = metaText ? 'inline-block' : 'none';
        }
    } else {
        img.removeAttribute('src');
        wrap.style.display = 'none';
        clearBtn.style.display = 'none';
        if (meta) {
            meta.textContent = '';
            meta.style.display = 'none';
        }
    }
}

async function reprocessFurnitureImagePreview() {
    if (!rawFurnitureImageSource) return;
    const autoTrim = document.getElementById('chk-furn-autotrim')?.checked ?? true;
    const removeBg = document.getElementById('chk-furn-removebg')?.checked ?? false;

    try {
        const res = await processFurnitureImage(rawFurnitureImageSource, { autoTrim, removeBg });
        pendingFurnitureImageFile = res.file;
        const statusLabel = res.trimmed
            ? `여백 제거됨: ${res.origWidth}×${res.origHeight} → ${res.outWidth}×${res.outHeight} px`
            : `${res.outWidth}×${res.outHeight} px${removeBg ? ' (외곽 배경 투명화)' : ''}`;
        updateFurnitureImagePreview(res.previewUrl, statusLabel);
    } catch (err) {
        console.warn('이미지 여백 처리 실패, 원본 사용:', err);
        if (rawFurnitureImageSource instanceof File) {
            pendingFurnitureImageFile = rawFurnitureImageSource;
            updateFurnitureImagePreview(URL.createObjectURL(rawFurnitureImageSource), '원본 이미지');
        }
    }
}

function openFurnitureModal(furn = null) {
    document.getElementById('furniture-modal-title').textContent = furn ? '가구 정보 수정' : '새 가구 등록';
    document.getElementById('furn-id').value = furn ? furn.id : '';
    document.getElementById('furn-name').value = furn ? furn.name : '';
    const defaultCat = state.categoryFilter && state.categoryFilter !== '전체' ? state.categoryFilter : '거실';
    document.getElementById('furn-category').value = furn ? (furn.category || '기타') : defaultCat;
    const modelSel = document.getElementById('furn-model-type');
    if (modelSel) modelSel.value = furn?.model_type || 'auto';
    document.getElementById('furn-width').value = furn ? furn.width_cm : '';
    document.getElementById('furn-depth').value = furn ? furn.depth_cm : '';
    document.getElementById('furn-height').value = furn ? furn.height_cm : '';
    const elevInput = document.getElementById('furn-elevation');
    if (elevInput) elevInput.value = furn ? Number(furn.elevation_cm || 0) : 0;
    document.getElementById('furn-memo').value = furn ? (furn.memo || '') : '';
    setColorInput('furn-color', 'furn-color-swatches', furn ? furn.color : FURNITURE_COLORS[0]);

    pendingFurnitureImageFile = null;
    currentFurnitureImageUrl = furn?.image_url || '';
    rawFurnitureImageSource = furn?.image_url || null;
    const fileInput = document.getElementById('furn-image-file');
    if (fileInput) fileInput.value = '';
    const trimChk = document.getElementById('chk-furn-autotrim');
    const bgChk = document.getElementById('chk-furn-removebg');
    if (trimChk) trimChk.checked = true;
    if (bgChk) bgChk.checked = false;

    updateFurnitureImagePreview(
        currentFurnitureImageUrl,
        currentFurnitureImageUrl ? '등록된 이미지 (아래 체크 변경 시 여백/배경 재처리 가능)' : ''
    );

    openModal('furniture-modal');
    setTimeout(() => document.getElementById('furn-name')?.focus(), 50);
}

async function handleFurnitureSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const submitBtn = form?.querySelector('button[type="submit"]');
    const id = document.getElementById('furn-id').value;
    const payload = {
        name: document.getElementById('furn-name').value.trim(),
        category: document.getElementById('furn-category').value,
        model_type: document.getElementById('furn-model-type')?.value || 'auto',
        width_cm: parseFloat(document.getElementById('furn-width').value),
        depth_cm: parseFloat(document.getElementById('furn-depth').value),
        height_cm: parseFloat(document.getElementById('furn-height').value),
        elevation_cm: Math.max(0, parseFloat(document.getElementById('furn-elevation')?.value) || 0),
        color: document.getElementById('furn-color').value,
        memo: document.getElementById('furn-memo').value.trim(),
    };

    if (!payload.name || payload.width_cm <= 0 || payload.depth_cm <= 0 || payload.height_cm <= 0) {
        showToast('가구 이름과 가로·세로·높이(cm)를 올바르게 입력해 주세요.', 'warn');
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '저장 중...';
    }

    const uid = state.user?.id || null;
    try {
        let finalImageUrl = currentFurnitureImageUrl || null;
        if (pendingFurnitureImageFile) {
            finalImageUrl = await uploadFurnitureImage(pendingFurnitureImageFile, uid);
        }
        payload.image_url = finalImageUrl;

        let savedItem = null;
        if (id) {
            savedItem = await updateFurniture(uid, id, payload);
            // Sync updated image/dimensions to matching already-placed items on current floorplan
            let syncedAny = false;
            for (const placed of state.placedItems) {
                if (String(placed.furnitureId) === String(id)) {
                    placed.name = payload.name;
                    placed.category = payload.category;
                    placed.model_type = payload.model_type;
                    placed.width_cm = payload.width_cm;
                    placed.depth_cm = payload.depth_cm;
                    placed.height_cm = payload.height_cm;
                    placed.elevation_cm = payload.elevation_cm;
                    placed.color = payload.color;
                    placed.image_url = finalImageUrl || '';
                    syncedAny = true;
                }
            }
            if (syncedAny) {
                state.isDirty = true;
                notify('placed');
            }
            showToast(`'${payload.name}' 정보가 수정되었습니다.`, 'success');
        } else {
            savedItem = await createFurniture(uid, payload);
            showToast(`'${payload.name}'이(가) 가구 목록에 등록되었습니다.`, 'success');
        }

        // Always re-fetch latest list from DB so left catalog is 100% in sync immediately
        const freshList = await fetchFurniture(uid);
        if (Array.isArray(freshList) && freshList.length > 0) {
            state.furnitureCatalog = freshList;
        } else if (savedItem) {
            if (id) {
                const idx = state.furnitureCatalog.findIndex((x) => String(x.id) === String(id));
                if (idx >= 0) state.furnitureCatalog[idx] = savedItem;
            } else {
                state.furnitureCatalog.unshift(savedItem);
            }
        }

        // Ensure active category filter or search text does not hide the newly saved furniture
        if (state.categoryFilter !== '전체' && state.categoryFilter !== payload.category) {
            setCategoryFilter('전체');
        }
        if (state.searchQuery) {
            const q = state.searchQuery.toLowerCase();
            if (!payload.name.toLowerCase().includes(q) && !payload.memo.toLowerCase().includes(q)) {
                state.searchQuery = '';
                const searchEl = document.getElementById('furniture-search');
                if (searchEl) searchEl.value = '';
            }
        }

        const targetId = savedItem?.id || freshList?.[0]?.id || id || null;
        selectedCatalogFurnitureId = targetId;
        lastAddedFurnitureId = targetId;
        pendingFurnitureImageFile = null;

        closeModal('furniture-modal');
        renderFurnitureCatalog();
    } catch (err) {
        if (/image_url/i.test(err.message || '')) {
            showToast('Supabase에 image_url 컬럼 추가가 필요합니다. 안내된 ALTER TABLE SQL을 실행해 주세요.', 'warn');
        } else {
            showToast('가구 저장 오류: ' + err.message, 'error');
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = '저장';
        }
    }
}

async function handleDeleteFurniture(furn) {
    if (!confirm(`'${furn.name}'을(를) 가구 목록에서 삭제할까요?\n(이미 도면에 배치된 가구 기록은 유지됩니다.)`)) return;
    try {
        const uid = state.user?.id || null;
        await deleteFurniture(uid, furn.id);
        state.furnitureCatalog = await fetchFurniture(uid);
        if (String(selectedCatalogFurnitureId) === String(furn.id)) {
            selectedCatalogFurnitureId = null;
        }
        renderFurnitureCatalog();
        showToast(`'${furn.name}'을(를) 삭제했습니다.`);
    } catch (err) {
        showToast('가구 삭제 오류: ' + err.message, 'error');
    }
}

async function handleSeedFurniturePresets() {
    const existingNames = new Set(state.furnitureCatalog.map((f) => f.name));
    const toInsert = DEFAULT_FURNITURE_PRESETS.filter((p) => !existingNames.has(p.name));
    if (toInsert.length === 0) {
        showToast('기본 가구 예시가 이미 모두 등록되어 있습니다.');
        return;
    }
    try {
        const uid = state.user?.id || null;
        const created = await createFurnitureBatch(uid, toInsert);
        state.furnitureCatalog = await fetchFurniture(uid);
        setCategoryFilter('전체');
        renderFurnitureCatalog();
        showToast(`기본 가구 ${created.length}종이 추가되었습니다!`, 'success');
    } catch (err) {
        showToast('예시 가구 추가 오류: ' + err.message, 'error');
    }
}

// ============================================================================
// Rooms & Right-Side Zoomed Room Detail Panel
// ============================================================================

function handleRoomRectDrawn(rect) {
    pendingRoomRect = rect;
    document.getElementById('room-modal-title').textContent = '새 공간 이름 작성';
    document.getElementById('room-edit-id').value = '';
    document.getElementById('room-name-input').value = '';
    const nextColor = ROOM_COLORS[state.rooms.length % ROOM_COLORS.length];
    setColorInput('room-color-input', 'room-color-swatches', nextColor);
    openModal('room-modal');
    setTimeout(() => document.getElementById('room-name-input')?.focus(), 50);
}

function openRoomEditModal(room) {
    pendingRoomRect = null;
    document.getElementById('room-modal-title').textContent = '공간 이름 · 색상 수정';
    document.getElementById('room-edit-id').value = room.id;
    document.getElementById('room-name-input').value = room.name;
    setColorInput('room-color-input', 'room-color-swatches', room.color || ROOM_COLORS[0]);
    openModal('room-modal');
    setTimeout(() => document.getElementById('room-name-input')?.focus(), 50);
}

async function handleRoomSubmit(e) {
    e.preventDefault();
    const editId = document.getElementById('room-edit-id').value;
    const name = document.getElementById('room-name-input').value.trim();
    const color = document.getElementById('room-color-input').value;
    if (!name || !state.currentFloorplan) return;

    const uid = state.user?.id || null;
    try {
        if (editId) {
            await updateRoom(uid, editId, { name, color });
            state.rooms = await fetchRooms(uid, state.currentFloorplan.id);
            showToast(`공간 '${name}'이(가) 수정되었습니다.`, 'success');
        } else if (pendingRoomRect) {
            const created = await createRoom(uid, {
                floorplan_id: state.currentFloorplan.id,
                name,
                color,
                ...pendingRoomRect,
            });
            state.rooms = await fetchRooms(uid, state.currentFloorplan.id);
            state.selectedRoomId = created?.id || state.rooms[state.rooms.length - 1]?.id || null;
            setActiveTool('select');
            showToast(`'${name}' 공간이 등록되었습니다. 오른쪽에서 자세히 확인할 수 있어요!`, 'success');
        }
        closeModal('room-modal');
        pendingRoomRect = null;
        notify('rooms');
    } catch (err) {
        showToast('공간 저장 오류: ' + err.message, 'error');
    }
}

async function handleDeleteSelectedRoom() {
    const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
    if (!room) return;
    if (!confirm(`'${room.name}' 공간 영역을 삭제할까요?\n(배치된 가구는 삭제되지 않습니다.)`)) return;
    try {
        await deleteRoom(state.user?.id || null, room.id);
        state.rooms = state.rooms.filter((r) => String(r.id) !== String(room.id));
        state.selectedRoomId = state.rooms[0]?.id || null;
        notify('rooms');
        showToast(`'${room.name}' 공간을 삭제했습니다.`);
    } catch (err) {
        showToast('공간 삭제 오류: ' + err.message, 'error');
    }
}

function renderRoomsPanel() {
    const chipList = document.getElementById('rooms-chip-list');
    const emptyEl = document.getElementById('room-detail-empty');
    const contentEl = document.getElementById('room-detail-content');
    if (!chipList) return;

    if (state.rooms.length === 0) {
        chipList.innerHTML = '<span class="panel-sub" style="padding:2px;">등록된 공간이 없습니다. [+ 공간 지정]을 눌러 드래그해 보세요.</span>';
    } else {
        chipList.innerHTML = state.rooms.map((r) => {
            const active = String(r.id) === String(state.selectedRoomId);
            return `
                <button type="button" class="room-chip ${active ? 'active' : ''}" data-room-id="${r.id}">
                    <span class="room-color-dot" style="background:${escapeHtml(r.color || '#7c4dff')};"></span>
                    <span>${escapeHtml(r.name)}</span>
                </button>
            `;
        }).join('');

        chipList.querySelectorAll('.room-chip').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.selectedRoomId = btn.dataset.roomId;
                const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
                if (state.viewMode === '3d' && room) {
                    viewer3d.focusOnRoom(room);
                }
                notify('selection');
            });
        });
    }

    const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
    if (!room || !state.floorplanImage) {
        emptyEl.style.display = 'flex';
        contentEl.style.display = 'none';
        return;
    }

    emptyEl.style.display = 'none';
    contentEl.style.display = 'flex';

    const { wCm, hCm, areaM2, pyeong } = getRoomMetrics(room);
    const itemsInRoom = getItemsInRoom(room);

    document.getElementById('detail-room-dot').style.background = room.color || '#7c4dff';
    document.getElementById('detail-room-name').textContent = room.name;
    document.getElementById('detail-room-size').textContent = `${wCm} × ${hCm} cm`;
    document.getElementById('detail-room-area').textContent = `면적: ${areaM2.toFixed(1)} ㎡ (약 ${pyeong.toFixed(1)}평)`;
    document.getElementById('detail-room-count').textContent = `가구 ${itemsInRoom.length}개`;

    // Render furniture list inside this room
    const furnListEl = document.getElementById('room-furniture-list');
    if (itemsInRoom.length === 0) {
        furnListEl.innerHTML = '<div class="panel-sub" style="padding:8px 2px;">이 공간에 배치된 가구가 없습니다. 왼쪽에서 가구를 끌어다 놓아 보세요.</div>';
    } else {
        furnListEl.innerHTML = itemsInRoom.map((it) => `
            <div class="room-furn-item ${it.instanceId === state.selectedInstanceId ? 'selected' : ''}" data-inst-id="${it.instanceId}">
                <div class="room-furn-left">
                    <span class="room-color-dot" style="background:${escapeHtml(it.color || '#7c4dff')};"></span>
                    <span class="name">${escapeHtml(it.name)}</span>
                </div>
                <span class="room-furn-dims">${it.width_cm}×${it.depth_cm}×${it.height_cm}cm${Number(it.elevation_cm || 0) > 0 ? ` ↑${Math.round(it.elevation_cm)}` : ''}</span>
            </div>
        `).join('');

        furnListEl.querySelectorAll('.room-furn-item').forEach((row) => {
            row.addEventListener('click', () => {
                state.selectedInstanceId = row.dataset.instId;
                notify('selection');
            });
        });
    }

    // Ensure detail canvas resizes properly now that container is visible
    requestAnimationFrame(() => roomDetailCanvas.resize());
}

function updateRoomClearanceAndInspector() {
    const selected = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
    const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));

    // Clearance box inside right room detail
    const clrBox = document.getElementById('room-clearance-box');
    if (clrBox) {
        if (selected && room && isItemInRoom(selected, room)) {
            const aabb = getItemAABB(selected);
            const topCm = Math.max(0, Math.round(pxToCm(aabb.minY - room.y_px)));
            const botCm = Math.max(0, Math.round(pxToCm(room.y_px + room.height_px - aabb.maxY)));
            const leftCm = Math.max(0, Math.round(pxToCm(aabb.minX - room.x_px)));
            const rightCm = Math.max(0, Math.round(pxToCm(room.x_px + room.width_px - aabb.maxX)));

            document.getElementById('clr-top').textContent = `${topCm} cm`;
            document.getElementById('clr-bottom').textContent = `${botCm} cm`;
            document.getElementById('clr-left').textContent = `${leftCm} cm`;
            document.getElementById('clr-right').textContent = `${rightCm} cm`;
            clrBox.style.display = 'block';
        } else {
            clrBox.style.display = 'none';
        }
    }

    // Bottom Inspector panel
    const inspSec = document.getElementById('inspector-section');
    if (!inspSec) return;
    if (!selected) {
        inspSec.style.display = 'none';
        return;
    }

    inspSec.style.display = 'block';
    document.getElementById('insp-color-dot').style.background = selected.color || '#7c4dff';
    document.getElementById('insp-name').textContent = selected.name;
    document.getElementById('insp-dims').textContent = `${selected.width_cm}×${selected.depth_cm}×${selected.height_cm} cm`;

    const activeEl = document.activeElement;
    const xEl = document.getElementById('insp-x');
    const yEl = document.getElementById('insp-y');
    const eEl = document.getElementById('insp-elev');
    const rEl = document.getElementById('insp-rot');
    const nEl = document.getElementById('insp-note');

    if (activeEl !== xEl) xEl.value = Math.round(pxToCm(selected.x_px));
    if (activeEl !== yEl) yEl.value = Math.round(pxToCm(selected.y_px));
    if (eEl && activeEl !== eEl) eEl.value = Math.round(Number(selected.elevation_cm || 0) * 10) / 10;
    if (activeEl !== rEl) rEl.value = ((selected.rotation_deg % 360) + 360) % 360;
    if (activeEl !== nEl) nEl.value = selected.note || '';

    // Show one-click stack button if another furniture lies underneath this item
    const support = findSupportingItemBelow(selected);
    const stackBtn = document.getElementById('btn-stack-on-below');
    if (stackBtn) {
        if (support && Math.abs(Number(selected.elevation_cm || 0) - support.topCm) > 0.5) {
            stackBtn.style.display = 'inline-flex';
            stackBtn.textContent = `⬆️ '${support.item.name}' 위 (${support.topCm}cm)에 올리기`;
        } else {
            stackBtn.style.display = 'none';
        }
    }
}

function updateSelectionToolbar() {
    const bar = document.getElementById('selection-toolbar');
    const selected = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
    if (!bar) return;

    if (!selected || state.viewMode !== '2d') {
        bar.style.display = 'none';
        return;
    }
    bar.style.display = 'flex';
    const elev = Math.round(Number(selected.elevation_cm || 0));
    const elevTxt = elev > 0 ? ` · ↑${elev}cm` : '';
    document.getElementById('sel-toolbar-name').textContent = selected.name;
    document.getElementById('sel-toolbar-dims').textContent =
        `${selected.width_cm}×${selected.depth_cm}×${selected.height_cm}cm${elevTxt} · ${((selected.rotation_deg % 360) + 360) % 360}°`;

    const support = findSupportingItemBelow(selected);
    const quickStackBtn = document.getElementById('btn-sel-stack');
    if (quickStackBtn) {
        if (support && Math.abs(Number(selected.elevation_cm || 0) - support.topCm) > 0.5) {
            quickStackBtn.style.display = 'inline-flex';
            quickStackBtn.textContent = `⬆️ ${support.topCm}cm 올리기`;
            quickStackBtn.title = `'${support.item.name}' 상단(${support.topCm}cm)에 올리기`;
        } else {
            quickStackBtn.style.display = 'none';
        }
    }
}

function stackSelectedOnBelow() {
    const item = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
    if (!item) return;
    const support = findSupportingItemBelow(item);
    if (!support) return;
    pushUndoSnapshot();
    item.elevation_cm = support.topCm;
    state.isDirty = true;
    notify('placed');
    showToast(`'${item.name}'을(를) '${support.item.name}' 위(${support.topCm}cm)에 올렸습니다!`, 'success');
}

// ============================================================================
// Placed Furniture Actions (Rotate / Duplicate / Delete)
// ============================================================================

function rotateSelected(deltaDeg) {
    const item = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
    if (!item) return;
    pushUndoSnapshot();
    item.rotation_deg = (((item.rotation_deg || 0) + deltaDeg) % 360 + 360) % 360;
    state.isDirty = true;
    notify('placed');
}

function duplicateSelected() {
    const item = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
    if (!item) return;
    pushUndoSnapshot();
    const copy = {
        ...structuredClone(item),
        instanceId: generateInstanceId(),
        x_px: item.x_px + cmToPx(25),
        y_px: item.y_px + cmToPx(25),
    };
    state.placedItems.push(copy);
    state.selectedInstanceId = copy.instanceId;
    state.isDirty = true;
    notify('placed');
}

function deleteSelected() {
    if (!state.selectedInstanceId) return;
    pushUndoSnapshot();
    state.placedItems = state.placedItems.filter((it) => it.instanceId !== state.selectedInstanceId);
    state.selectedInstanceId = null;
    state.isDirty = true;
    notify('placed');
}

// ============================================================================
// Save & Load Layout History
// ============================================================================

function updateLayoutBadge() {
    const badge = document.getElementById('current-layout-badge');
    if (badge) badge.textContent = state.currentLayoutName || '새 배치';
    updateUnsavedIndicator();
}

function updateUnsavedIndicator() {
    const dot = document.getElementById('unsaved-dot');
    if (dot) dot.style.display = state.isDirty ? 'inline-block' : 'none';
}

function openSaveLayoutModal() {
    if (!state.currentFloorplan) {
        showToast('먼저 도면을 업로드해 주세요.', 'warn');
        return;
    }

    const nameInput = document.getElementById('layout-name-input');
    const descInput = document.getElementById('layout-desc-input');
    const modeOpts = document.getElementById('save-mode-options');
    const existing = state.savedLayouts.find((l) => String(l.id) === String(state.currentLayoutId));

    if (existing) {
        nameInput.value = existing.name;
        descInput.value = existing.description || '';
        document.getElementById('overwrite-target-name').textContent = existing.name;
        modeOpts.style.display = 'flex';
        document.querySelector('input[name="save-mode"][value="overwrite"]').checked = true;
    } else {
        const count = state.savedLayouts.filter((l) => String(l.floorplan_id) === String(state.currentFloorplan.id)).length + 1;
        nameInput.value = `${state.currentFloorplan.name} 배치 ${count}안`;
        descInput.value = '';
        modeOpts.style.display = 'none';
    }

    openModal('save-layout-modal');
    setTimeout(() => nameInput.select(), 60);
}

async function handleSaveLayoutSubmit(e) {
    e.preventDefault();
    if (!state.currentFloorplan) return;

    const name = document.getElementById('layout-name-input').value.trim();
    const description = document.getElementById('layout-desc-input').value.trim();
    if (!name) return;

    const modeRadio = document.querySelector('input[name="save-mode"]:checked');
    const shouldOverwrite = Boolean(state.currentLayoutId && modeRadio && modeRadio.value === 'overwrite');

    const payload = {
        floorplan_id: state.currentFloorplan.id,
        name,
        description,
        items: structuredClone(state.placedItems),
        rooms_snapshot: structuredClone(state.rooms),
    };

    const uid = state.user?.id || null;
    try {
        if (shouldOverwrite) {
            const updated = await updateLayout(uid, state.currentLayoutId, payload);
            const idx = state.savedLayouts.findIndex((l) => String(l.id) === String(state.currentLayoutId));
            if (idx >= 0) {
                state.savedLayouts[idx] = updated || { ...state.savedLayouts[idx], ...payload, updated_at: new Date().toISOString() };
            }
            state.currentLayoutName = name;
            showToast(`배치 기록 '${name}'이(가) 업데이트되었습니다.`, 'success');
        } else {
            const created = await createLayout(uid, payload);
            state.savedLayouts.unshift(created);
            state.currentLayoutId = created.id;
            state.currentLayoutName = created.name;
            showToast(`새 배치 기록 '${name}'이(가) 저장되었습니다!`, 'success');
        }
        state.isDirty = false;
        updateLayoutBadge();
        closeModal('save-layout-modal');
    } catch (err) {
        showToast('배치 저장 오류: ' + err.message, 'error');
    }
}

async function openHistoryModal() {
    const uid = state.user?.id || null;
    state.savedLayouts = await fetchLayouts(uid);
    renderHistoryList();
    openModal('history-modal');
}

function renderHistoryList() {
    const showAll = document.getElementById('chk-history-all-floorplans')?.checked;
    const listEl = document.getElementById('history-list');
    const countEl = document.getElementById('history-count-label');
    if (!listEl) return;

    const filtered = showAll || !state.currentFloorplan
        ? state.savedLayouts
        : state.savedLayouts.filter((l) => String(l.floorplan_id) === String(state.currentFloorplan.id));

    countEl.textContent = `총 ${filtered.length}개의 배치 기록`;

    if (filtered.length === 0) {
        listEl.innerHTML = '<div class="empty-list-hint">저장된 배치 기록이 없습니다.<br>가구를 배치한 뒤 상단 <strong>💾 저장</strong> 버튼을 눌러 기록을 남겨보세요.</div>';
        return;
    }

    listEl.innerHTML = filtered.map((rec) => {
        const fp = state.floorplans.find((f) => String(f.id) === String(rec.floorplan_id));
        const itemCount = Array.isArray(rec.items) ? rec.items.length : 0;
        const isCurrent = String(rec.id) === String(state.currentLayoutId);
        const dt = new Date(rec.updated_at || rec.created_at).toLocaleString('ko-KR');

        return `
            <div class="history-card ${isCurrent ? 'current' : ''}">
                <div class="history-info">
                    <div class="history-title">
                        <span>${escapeHtml(rec.name)}</span>
                        ${isCurrent ? '<span class="furn-cat-tag">현재 열림</span>' : ''}
                    </div>
                    ${rec.description ? `<div class="history-desc">${escapeHtml(rec.description)}</div>` : ''}
                    <div class="history-meta">
                        <span>📐 도면: ${escapeHtml(fp?.name || '삭제된 도면')}</span>
                        <span>🪑 가구 ${itemCount}개</span>
                        <span>🕒 ${dt}</span>
                    </div>
                </div>
                <div class="history-actions">
                    <button type="button" class="btn btn-primary btn-xs" data-load-layout="${rec.id}">불러오기</button>
                    <button type="button" class="btn btn-icon-xs danger" data-del-layout="${rec.id}" title="삭제">🗑️</button>
                </div>
            </div>
        `;
    }).join('');

    listEl.querySelectorAll('[data-load-layout]').forEach((btn) => {
        btn.addEventListener('click', () => handleLoadLayout(btn.dataset.loadLayout));
    });
    listEl.querySelectorAll('[data-del-layout]').forEach((btn) => {
        btn.addEventListener('click', () => handleDeleteLayout(btn.dataset.delLayout));
    });
}

async function handleLoadLayout(layoutId) {
    const rec = state.savedLayouts.find((l) => String(l.id) === String(layoutId));
    if (!rec) return;

    if (state.isDirty && !confirm('현재 작업 중인 변경사항이 저장되지 않았습니다. 선택한 기록을 불러올까요?')) {
        return;
    }

    // Switch floorplan if record belongs to another floorplan
    if (!state.currentFloorplan || String(state.currentFloorplan.id) !== String(rec.floorplan_id)) {
        const targetFp = state.floorplans.find((f) => String(f.id) === String(rec.floorplan_id));
        if (!targetFp) {
            showToast('이 기록의 도면을 찾을 수 없습니다.', 'error');
            return;
        }
        await selectFloorplan(targetFp, false);
    }

    state.placedItems = Array.isArray(rec.items) ? structuredClone(rec.items) : [];
    state.currentLayoutId = rec.id;
    state.currentLayoutName = rec.name;
    state.selectedInstanceId = null;
    state.isDirty = false;
    state.undoStack = [];

    updateLayoutBadge();
    closeModal('history-modal');
    notify('all');
    showToast(`'${rec.name}' 배치 기록을 불러왔습니다.`, 'success');
}

async function handleDeleteLayout(layoutId) {
    const rec = state.savedLayouts.find((l) => String(l.id) === String(layoutId));
    if (!rec) return;
    if (!confirm(`'${rec.name}' 배치 기록을 삭제할까요?`)) return;

    try {
        await deleteLayout(state.user?.id || null, rec.id);
        state.savedLayouts = state.savedLayouts.filter((l) => String(l.id) !== String(rec.id));
        if (String(state.currentLayoutId) === String(rec.id)) {
            state.currentLayoutId = null;
            state.currentLayoutName = '새 배치';
            updateLayoutBadge();
        }
        renderHistoryList();
        showToast('배치 기록을 삭제했습니다.');
    } catch (err) {
        showToast('기록 삭제 오류: ' + err.message, 'error');
    }
}

// ============================================================================
// Mode & Tool Switching (2D / 3D, Select / Calibrate / Room)
// ============================================================================

function setViewMode(mode) {
    state.viewMode = mode;
    const is3d = mode === '3d';

    document.getElementById('btn-mode-2d').classList.toggle('active', !is3d);
    document.getElementById('btn-mode-3d').classList.toggle('active', is3d);
    document.getElementById('tools-2d').style.display = is3d ? 'none' : 'inline-flex';
    document.getElementById('viewport-2d').style.display = is3d ? 'none' : 'block';
    document.getElementById('viewport-3d').style.display = is3d ? 'block' : 'none';

    if (is3d) {
        setActiveTool('select');
        viewer3d.setActive(true);
        viewer3d.syncScene(true);
    } else {
        viewer3d.setActive(false);
        canvas2d.resize();
    }
    updateSelectionToolbar();
}

function setActiveTool(tool) {
    if (tool !== 'select' && !state.floorplanImage) {
        showToast('먼저 도면 이미지를 업로드해 주세요.', 'warn');
        return;
    }

    state.activeTool = tool;
    canvas2d?.resetToolProgress();

    document.getElementById('tool-select').classList.toggle('active', tool === 'select');
    document.getElementById('tool-calibrate').classList.toggle('active', tool === 'calibrate');
    document.getElementById('tool-room').classList.toggle('active', tool === 'room');

    const guide = document.getElementById('tool-guide-banner');
    const guideText = document.getElementById('tool-guide-text');
    if (tool === 'calibrate') {
        guide.style.display = 'flex';
        guideText.textContent = '📏 축척 설정: 도면에서 실제 길이를 아는 두 지점을 차례대로 클릭하세요 (예: 방문 폭 90cm, 벽 길이 등)';
    } else if (tool === 'room') {
        guide.style.display = 'flex';
        guideText.textContent = '🗺️ 공간 지정: 도면 위에서 마우스를 드래그해 방/공간 영역(거실, 주방 등)을 그려주세요.';
    } else {
        guide.style.display = 'none';
    }
}

// ============================================================================
// UI Event Binding & Helpers
// ============================================================================

function bindGlobalUI() {
    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.classList.remove('open');
        });
    });

    // Floorplan Upload & Selection
    const fileInput = document.getElementById('floorplan-file-input');
    document.getElementById('btn-upload-floorplan')?.addEventListener('click', () => fileInput.click());
    document.getElementById('btn-empty-upload')?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', (e) => {
        if (e.target.files?.[0]) handleFloorplanFileSelected(e.target.files[0]);
        e.target.value = '';
    });
    document.getElementById('floorplan-name-form')?.addEventListener('submit', handleConfirmFloorplanUpload);
    document.getElementById('btn-load-sample-floorplan')?.addEventListener('click', handleLoadSampleFloorplan);

    document.getElementById('floorplan-select')?.addEventListener('change', async (e) => {
        const fp = state.floorplans.find((f) => String(f.id) === String(e.target.value));
        if (fp) await selectFloorplan(fp);
    });

    document.getElementById('btn-delete-floorplan')?.addEventListener('click', async () => {
        if (!state.currentFloorplan) return;
        if (!confirm(`'${state.currentFloorplan.name}' 도면과 연결된 공간/배치 기록을 모두 삭제할까요?`)) return;
        try {
            const delId = state.currentFloorplan.id;
            await deleteFloorplan(state.user?.id || null, delId);
            state.floorplans = state.floorplans.filter((f) => String(f.id) !== String(delId));
            state.savedLayouts = state.savedLayouts.filter((l) => String(l.floorplan_id) !== String(delId));
            if (state.floorplans.length > 0) {
                await selectFloorplan(state.floorplans[0]);
            } else {
                clearActiveFloorplan();
            }
            showToast('도면을 삭제했습니다.');
        } catch (err) {
            showToast('도면 삭제 오류: ' + err.message, 'error');
        }
    });

    // Mode 2D / 3D
    document.getElementById('btn-mode-2d')?.addEventListener('click', () => setViewMode('2d'));
    document.getElementById('btn-mode-3d')?.addEventListener('click', () => setViewMode('3d'));

    // 2D Tools
    document.getElementById('tool-select')?.addEventListener('click', () => setActiveTool('select'));
    document.getElementById('tool-calibrate')?.addEventListener('click', () => setActiveTool('calibrate'));
    document.getElementById('btn-quick-calibrate')?.addEventListener('click', () => setActiveTool('calibrate'));
    document.getElementById('tool-room')?.addEventListener('click', () => setActiveTool('room'));
    document.getElementById('btn-add-room-shortcut')?.addEventListener('click', () => {
        if (state.viewMode === '3d') setViewMode('2d');
        setActiveTool('room');
    });
    document.getElementById('btn-cancel-tool')?.addEventListener('click', () => setActiveTool('select'));

    // Calibration modal presets & submit
    document.getElementById('calibrate-form')?.addEventListener('submit', handleCalibrationSubmit);
    document.querySelectorAll('[data-cal-cm]').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.getElementById('cal-real-cm').value = btn.dataset.calCm;
        });
    });

    // Room modal presets & submit
    document.getElementById('room-form')?.addEventListener('submit', handleRoomSubmit);
    document.querySelectorAll('[data-room-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
            document.getElementById('room-name-input').value = btn.dataset.roomPreset;
        });
    });

    document.getElementById('btn-room-rename')?.addEventListener('click', () => {
        const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
        if (room) openRoomEditModal(room);
    });
    document.getElementById('btn-room-delete')?.addEventListener('click', handleDeleteSelectedRoom);
    document.getElementById('btn-room-focus-3d')?.addEventListener('click', () => {
        const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
        if (!room) return;
        if (state.viewMode !== '3d') setViewMode('3d');
        setTimeout(() => viewer3d.focusOnRoom(room), 60);
    });

    // Furniture catalog controls
    document.getElementById('btn-refresh-furniture')?.addEventListener('click', () => refreshFurnitureCatalog(true));
    document.getElementById('btn-add-furniture')?.addEventListener('click', () => openFurnitureModal(null));
    document.getElementById('furniture-form')?.addEventListener('submit', handleFurnitureSubmit);
    document.getElementById('furn-image-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('이미지 파일(PNG, JPG, WEBP 등)만 업로드할 수 있습니다.', 'warn');
            e.target.value = '';
            return;
        }
        rawFurnitureImageSource = file;
        await reprocessFurnitureImagePreview();
    });
    document.getElementById('chk-furn-autotrim')?.addEventListener('change', () => {
        if (rawFurnitureImageSource) reprocessFurnitureImagePreview();
    });
    document.getElementById('chk-furn-removebg')?.addEventListener('change', () => {
        if (rawFurnitureImageSource) reprocessFurnitureImagePreview();
    });
    document.getElementById('btn-furn-image-clear')?.addEventListener('click', () => {
        pendingFurnitureImageFile = null;
        rawFurnitureImageSource = null;
        currentFurnitureImageUrl = '';
        const input = document.getElementById('furn-image-file');
        if (input) input.value = '';
        updateFurnitureImagePreview('');
    });
    document.getElementById('btn-seed-furniture')?.addEventListener('click', handleSeedFurniturePresets);

    document.getElementById('furniture-search')?.addEventListener('input', (e) => {
        state.searchQuery = e.target.value.trim();
        renderFurnitureCatalog();
    });

    document.querySelectorAll('#category-chips .chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            setCategoryFilter(chip.dataset.cat);
            renderFurnitureCatalog();
        });
    });

    // 2D Viewport floating controls
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => canvas2d.zoomBy(1.2));
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => canvas2d.zoomBy(1 / 1.2));
    document.getElementById('btn-zoom-fit')?.addEventListener('click', () => canvas2d.fitToScreen());
    document.getElementById('chk-snap')?.addEventListener('change', (e) => { state.snapEnabled = e.target.checked; });
    document.getElementById('chk-show-rooms')?.addEventListener('change', (e) => {
        state.showRooms = e.target.checked;
        canvas2d.render();
    });
    document.getElementById('btn-undo')?.addEventListener('click', () => {
        if (!undoPlacedItems()) showToast('되돌릴 작업이 없습니다.');
    });

    // Selection quick bar
    document.getElementById('btn-sel-stack')?.addEventListener('click', stackSelectedOnBelow);
    document.getElementById('btn-stack-on-below')?.addEventListener('click', stackSelectedOnBelow);
    document.getElementById('btn-rot-ccw90')?.addEventListener('click', () => rotateSelected(-90));
    document.getElementById('btn-rot-cw90')?.addEventListener('click', () => rotateSelected(90));
    document.getElementById('btn-rot-cw15')?.addEventListener('click', () => rotateSelected(15));
    document.getElementById('btn-dup-item')?.addEventListener('click', duplicateSelected);
    document.getElementById('btn-del-item')?.addEventListener('click', deleteSelected);

    // Inspector inputs
    document.getElementById('btn-inspector-close')?.addEventListener('click', () => {
        state.selectedInstanceId = null;
        notify('selection');
    });
    const bindInsp = (id, fn) => {
        document.getElementById(id)?.addEventListener('change', (e) => {
            const item = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
            if (!item) return;
            pushUndoSnapshot();
            fn(item, e.target.value);
            state.isDirty = true;
            notify('placed');
        });
    };
    bindInsp('insp-x', (it, v) => { const n = parseFloat(v); if (!isNaN(n)) it.x_px = cmToPx(n); });
    bindInsp('insp-y', (it, v) => { const n = parseFloat(v); if (!isNaN(n)) it.y_px = cmToPx(n); });
    bindInsp('insp-elev', (it, v) => { const n = parseFloat(v); if (!isNaN(n)) it.elevation_cm = Math.max(0, n); });
    bindInsp('insp-rot', (it, v) => { const n = parseFloat(v); if (!isNaN(n)) it.rotation_deg = ((n % 360) + 360) % 360; });
    bindInsp('insp-note', (it, v) => { it.note = v.trim(); });

    // 3D Controls
    document.getElementById('btn-3d-iso')?.addEventListener('click', () => viewer3d.setCameraPreset('iso'));
    document.getElementById('btn-3d-top')?.addEventListener('click', () => viewer3d.setCameraPreset('top'));
    document.getElementById('btn-3d-low')?.addEventListener('click', () => viewer3d.setCameraPreset('low'));
    document.getElementById('btn-3d-reset')?.addEventListener('click', () => viewer3d.setCameraPreset('reset'));
    document.getElementById('chk-3d-labels')?.addEventListener('change', (e) => {
        state.show3DLabels = e.target.checked;
        viewer3d.syncScene(false);
    });
    document.getElementById('chk-3d-rooms')?.addEventListener('change', (e) => {
        state.show3DRooms = e.target.checked;
        viewer3d.syncScene(false);
    });

    // Save & History Modals
    document.getElementById('btn-save-layout')?.addEventListener('click', openSaveLayoutModal);
    document.getElementById('save-layout-form')?.addEventListener('submit', handleSaveLayoutSubmit);
    document.getElementById('btn-history-modal')?.addEventListener('click', openHistoryModal);
    document.getElementById('chk-history-all-floorplans')?.addEventListener('change', renderHistoryList);

    // Schema Notice Banner Actions
    document.getElementById('btn-copy-schema')?.addEventListener('click', async () => {
        try {
            const res = await fetch('schema.sql');
            const sql = await res.text();
            await navigator.clipboard.writeText(sql);
            showToast('schema.sql 내용이 클립보드에 복사되었습니다! Supabase SQL Editor에 붙여넣어 실행하세요.', 'success');
        } catch {
            showToast('프로젝트 폴더의 schema.sql 파일을 열어 복사해 주세요.', 'warn');
        }
    });
    document.getElementById('btn-retry-db')?.addEventListener('click', async () => {
        const ready = await checkHouseTablesReady();
        updateSchemaBanner(!ready);
        if (ready) {
            showToast('Supabase 테이블 연결이 확인되었습니다!', 'success');
            await loadUserWorkspace();
        } else {
            showToast('아직 yh_floorplans 테이블이 확인되지 않았습니다. schema.sql을 실행해 주세요.', 'warn');
        }
    });
    document.getElementById('btn-dismiss-banner')?.addEventListener('click', () => updateSchemaBanner(false));

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
        if (e.key === 'Escape') {
            document.querySelectorAll('.modal-overlay.open').forEach((m) => m.classList.remove('open'));
            if (state.activeTool !== 'select') setActiveTool('select');
            return;
        }
        if (inField) return;

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            openSaveLayoutModal();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            undoPlacedItems();
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
            if (state.selectedInstanceId) {
                e.preventDefault();
                deleteSelected();
            }
        } else if (e.key.toLowerCase() === 'r' && state.selectedInstanceId) {
            e.preventDefault();
            rotateSelected(e.shiftKey ? -90 : 90);
        } else if (e.key.toLowerCase() === 'v') {
            setActiveTool('select');
        } else if (e.key.toLowerCase() === 'c') {
            setActiveTool('calibrate');
        } else if (e.key.toLowerCase() === 'z') {
            setActiveTool('room');
        }
    });

    // Global drag-drop highlight for dropping image onto empty state
    const stage = document.querySelector('.canvas-stage');
    stage.addEventListener('dragover', (e) => {
        e.preventDefault();
        stage.classList.add('drag-over');
    });
    stage.addEventListener('dragleave', () => stage.classList.remove('drag-over'));
    stage.addEventListener('drop', (e) => {
        stage.classList.remove('drag-over');
        if (!state.floorplanImage && e.dataTransfer.files?.[0]) {
            e.preventDefault();
            handleFloorplanFileSelected(e.dataTransfer.files[0]);
        }
    });
}

function initColorSwatches() {
    buildSwatches('furn-color-swatches', 'furn-color', FURNITURE_COLORS);
    buildSwatches('room-color-swatches', 'room-color-input', ROOM_COLORS);
}

function buildSwatches(containerId, inputId, colors) {
    const el = document.getElementById(containerId);
    const input = document.getElementById(inputId);
    if (!el || !input) return;

    el.innerHTML = colors.map((c) => `
        <button type="button" class="swatch-btn" data-color="${c}" style="background:${c};" title="${c}"></button>
    `).join('');

    el.querySelectorAll('.swatch-btn').forEach((btn) => {
        btn.addEventListener('click', () => setColorInput(inputId, containerId, btn.dataset.color));
    });
    input.addEventListener('input', () => setColorInput(inputId, containerId, input.value));
}

function setColorInput(inputId, containerId, color) {
    const input = document.getElementById(inputId);
    const el = document.getElementById(containerId);
    if (input) input.value = color;
    if (el) {
        el.querySelectorAll('.swatch-btn').forEach((b) => {
            b.classList.toggle('active', b.dataset.color.toLowerCase() === (color || '').toLowerCase());
        });
    }
}

function openModal(id) {
    document.getElementById(id)?.classList.add('open');
}

function closeModal(id) {
    document.getElementById(id)?.classList.remove('open');
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.25s';
        setTimeout(() => toast.remove(), 260);
    }, 3200);
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>'"]/g, (tag) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;',
    }[tag] || tag));
}

document.addEventListener('DOMContentLoaded', bootstrap);
