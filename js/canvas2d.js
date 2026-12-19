// Interactive High-DPI 2D Floorplan Canvas
// Supports: Pan/Zoom, Drag-and-Drop furniture placement, Move/Rotate,
// 2-Point cm Scale Calibration, Named Room Drawing & Selection.

import {
    state,
    notify,
    pushUndoSnapshot,
    cmToPx,
    pxToCm,
    snapPx,
    hitTestItem,
    getOverlappingInstanceIds,
    getSortedItemsForRender,
    generateInstanceId,
    getFurnitureImage,
} from './state.js';

export class Canvas2DController {
    constructor(canvas, callbacks) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.callbacks = callbacks || {};

        // Camera transform: screen = world * zoom + offset
        this.zoom = 1;
        this.offsetX = 0;
        this.offsetY = 0;

        // Interaction state
        this.isPanning = false;
        this.panStartX = 0;
        this.panStartY = 0;
        this.spacePressed = false;

        this.draggingItem = null;
        this.dragItemOffsetX = 0;
        this.dragItemOffsetY = 0;
        this.dragMoved = false;

        // Scale calibration points in world px
        this.calPoints = [];
        this.hoverWorld = null;

        // Room drawing rectangle in world px
        this.drawingRoomStart = null;
        this.drawingRoomCurrent = null;

        // Dragging furniture from left catalog preview
        this.dropPreviewItem = null;
        this.dropPreviewPos = null;

        this._bindEvents();
        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(this.canvas.parentElement);
        this.resize();
    }

    resize() {
        const parent = this.canvas.parentElement;
        if (!parent) return;
        const rect = parent.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = Math.round(rect.width * dpr);
        this.canvas.height = Math.round(rect.height * dpr);
        this.canvas.style.width = `${rect.width}px`;
        this.canvas.style.height = `${rect.height}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.render();
    }

    fitToScreen() {
        const img = state.floorplanImage;
        const parent = this.canvas.parentElement;
        if (!img || !parent) return;
        const rect = parent.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;

        const padding = 56;
        const availW = Math.max(100, rect.width - padding * 2);
        const availH = Math.max(100, rect.height - padding * 2);
        this.zoom = Math.min(availW / img.width, availH / img.height, 2.0);
        this.offsetX = (rect.width - img.width * this.zoom) / 2;
        this.offsetY = (rect.height - img.height * this.zoom) / 2;
        this._updateZoomUI();
        this.render();
    }

    zoomBy(factor, anchorScreenX = null, anchorScreenY = null) {
        const rect = this.canvas.getBoundingClientRect();
        const ax = anchorScreenX ?? rect.width / 2;
        const ay = anchorScreenY ?? rect.height / 2;

        const worldBefore = this.screenToWorld(ax, ay);
        this.zoom = Math.max(0.15, Math.min(8, this.zoom * factor));
        this.offsetX = ax - worldBefore.x * this.zoom;
        this.offsetY = ay - worldBefore.y * this.zoom;
        this._updateZoomUI();
        this.render();
    }

    focusOnRoom(room) {
        if (!room) return;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width < 10) return;
        const pad = 70;
        const z = Math.min(
            (rect.width - pad * 2) / Math.max(room.width_px, 40),
            (rect.height - pad * 2) / Math.max(room.height_px, 40),
            4.0
        );
        this.zoom = Math.max(0.4, z);
        const cx = room.x_px + room.width_px / 2;
        const cy = room.y_px + room.height_px / 2;
        this.offsetX = rect.width / 2 - cx * this.zoom;
        this.offsetY = rect.height / 2 - cy * this.zoom;
        this._updateZoomUI();
        this.render();
    }

    screenToWorld(sx, sy) {
        return {
            x: (sx - this.offsetX) / this.zoom,
            y: (sy - this.offsetY) / this.zoom,
        };
    }

    worldToScreen(wx, wy) {
        return {
            x: wx * this.zoom + this.offsetX,
            y: wy * this.zoom + this.offsetY,
        };
    }

    resetToolProgress() {
        this.calPoints = [];
        this.drawingRoomStart = null;
        this.drawingRoomCurrent = null;
        this.render();
    }

    getViewCenterWorld() {
        const rect = this.canvas.getBoundingClientRect();
        return this.screenToWorld(rect.width / 2, rect.height / 2);
    }

    _updateZoomUI() {
        const el = document.getElementById('zoom-readout');
        if (el) el.textContent = `${Math.round(this.zoom * 100)}%`;
    }

    _bindEvents() {
        const c = this.canvas;

        // Wheel zoom toward mouse cursor
        c.addEventListener('wheel', (e) => {
            if (!state.floorplanImage) return;
            e.preventDefault();
            const rect = c.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
            this.zoomBy(factor, sx, sy);
        }, { passive: false });

        // Pointer Down
        c.addEventListener('mousedown', (e) => {
            if (!state.floorplanImage) return;
            const rect = c.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const world = this.screenToWorld(sx, sy);

            // Middle button or Space+left -> pan
            if (e.button === 1 || (e.button === 0 && this.spacePressed)) {
                this.isPanning = true;
                this.panStartX = sx - this.offsetX;
                this.panStartY = sy - this.offsetY;
                c.style.cursor = 'grabbing';
                return;
            }
            if (e.button !== 0) return;

            // Mode 1: Scale Calibration
            if (state.activeTool === 'calibrate') {
                this.calPoints.push(world);
                if (this.calPoints.length === 2) {
                    const [p1, p2] = this.calPoints;
                    const distPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                    if (distPx < 5) {
                        this.calPoints = [];
                        this.render();
                        return;
                    }
                    if (this.callbacks.onCalibrationMeasured) {
                        this.callbacks.onCalibrationMeasured(p1, p2, distPx);
                    }
                }
                this.render();
                return;
            }

            // Mode 2: Room Zone Drawing
            if (state.activeTool === 'room') {
                this.drawingRoomStart = world;
                this.drawingRoomCurrent = world;
                this.render();
                return;
            }

            // Mode 3: Select / Move Furniture or Click Room
            // 3a. Hit test placed furniture (highest elevation / topmost first)
            const hitOrder = getSortedItemsForRender(state.placedItems);
            for (let i = hitOrder.length - 1; i >= 0; i--) {
                const item = hitOrder[i];
                if (hitTestItem(item, world.x, world.y)) {
                    state.selectedInstanceId = item.instanceId;
                    this.draggingItem = item;
                    this.dragItemOffsetX = world.x - item.x_px;
                    this.dragItemOffsetY = world.y - item.y_px;
                    this.dragMoved = false;
                    c.style.cursor = 'grabbing';
                    // Bring selected item to front within its elevation layer
                    const origIdx = state.placedItems.indexOf(item);
                    if (origIdx >= 0) {
                        state.placedItems.splice(origIdx, 1);
                        state.placedItems.push(item);
                    }

                    // Also auto-highlight the room containing this furniture if any
                    const containingRoom = this._findRoomAt(world.x, world.y);
                    if (containingRoom) {
                        state.selectedRoomId = containingRoom.id;
                    }
                    notify('selection');
                    this.render();
                    return;
                }
            }

            // 3b. Hit test room zone
            if (state.showRooms) {
                const hitRoom = this._findRoomAt(world.x, world.y);
                if (hitRoom) {
                    state.selectedInstanceId = null;
                    state.selectedRoomId = hitRoom.id;
                    notify('selection');
                    this.render();
                    // Allow panning if user drags after clicking room
                    this.isPanning = true;
                    this.panStartX = sx - this.offsetX;
                    this.panStartY = sy - this.offsetY;
                    return;
                }
            }

            // 3c. Clicked empty space -> deselect furniture & start pan
            state.selectedInstanceId = null;
            notify('selection');
            this.isPanning = true;
            this.panStartX = sx - this.offsetX;
            this.panStartY = sy - this.offsetY;
            c.style.cursor = 'grabbing';
            this.render();
        });

        // Pointer Move
        window.addEventListener('mousemove', (e) => {
            if (!state.floorplanImage) return;
            const rect = c.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const world = this.screenToWorld(sx, sy);
            this.hoverWorld = world;

            if (this.isPanning) {
                this.offsetX = sx - this.panStartX;
                this.offsetY = sy - this.panStartY;
                this.render();
                return;
            }

            if (this.draggingItem) {
                if (!this.dragMoved) {
                    pushUndoSnapshot();
                    this.dragMoved = true;
                }
                const targetX = world.x - this.dragItemOffsetX;
                const targetY = world.y - this.dragItemOffsetY;
                this.draggingItem.x_px = snapPx(targetX);
                this.draggingItem.y_px = snapPx(targetY);
                state.isDirty = true;
                notify('placed-live');
                this.render();
                return;
            }

            if (this.drawingRoomStart) {
                this.drawingRoomCurrent = world;
                this.render();
                return;
            }

            if (state.activeTool === 'calibrate' && this.calPoints.length === 1) {
                this.render();
                return;
            }

            // Cursor feedback
            if (state.activeTool === 'calibrate' || state.activeTool === 'room') {
                c.style.cursor = 'crosshair';
            } else if (this.spacePressed) {
                c.style.cursor = 'grab';
            } else {
                const overItem = state.placedItems.some((it) => hitTestItem(it, world.x, world.y));
                const overRoom = state.showRooms && Boolean(this._findRoomAt(world.x, world.y));
                c.style.cursor = overItem ? 'move' : overRoom ? 'pointer' : 'grab';
            }
        });

        // Pointer Up
        window.addEventListener('mouseup', () => {
            if (this.isPanning) {
                this.isPanning = false;
                c.style.cursor = 'default';
            }
            if (this.draggingItem) {
                const moved = this.dragMoved;
                this.draggingItem = null;
                this.dragMoved = false;
                c.style.cursor = 'default';
                if (moved) {
                    notify('placed');
                }
            }
            if (this.drawingRoomStart && this.drawingRoomCurrent) {
                const x1 = Math.min(this.drawingRoomStart.x, this.drawingRoomCurrent.x);
                const y1 = Math.min(this.drawingRoomStart.y, this.drawingRoomCurrent.y);
                const w = Math.abs(this.drawingRoomCurrent.x - this.drawingRoomStart.x);
                const h = Math.abs(this.drawingRoomCurrent.y - this.drawingRoomStart.y);
                this.drawingRoomStart = null;
                this.drawingRoomCurrent = null;
                this.render();
                if (w > 18 && h > 18 && this.callbacks.onRoomRectDrawn) {
                    this.callbacks.onRoomRectDrawn({ x_px: x1, y_px: y1, width_px: w, height_px: h });
                }
            }
        });

        // Spacebar pan helper
        window.addEventListener('keydown', (e) => {
            if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
                this.spacePressed = true;
            }
        });
        window.addEventListener('keyup', (e) => {
            if (e.code === 'Space') this.spacePressed = false;
        });

        // HTML5 Drag & Drop from Left Furniture Catalog (or local floorplan image file)
        const stage = c.parentElement;
        stage.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';

            if (window.__draggingFurniture && state.floorplanImage) {
                const rect = c.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;
                const world = this.screenToWorld(sx, sy);
                this.dropPreviewItem = window.__draggingFurniture;
                this.dropPreviewPos = { x: snapPx(world.x), y: snapPx(world.y) };
                this.render();
            }
        });

        stage.addEventListener('dragleave', () => {
            this.dropPreviewItem = null;
            this.dropPreviewPos = null;
            this.render();
        });

        stage.addEventListener('drop', (e) => {
            e.preventDefault();
            this.dropPreviewItem = null;
            this.dropPreviewPos = null;

            // Check if user dropped an image file directly onto canvas
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                const file = e.dataTransfer.files[0];
                if (file.type.startsWith('image/') && this.callbacks.onImageFileDropped) {
                    this.callbacks.onImageFileDropped(file);
                    return;
                }
            }

            // Furniture drop from left sidebar
            const raw = e.dataTransfer.getData('application/x-youns-furniture');
            const furn = raw ? JSON.parse(raw) : window.__draggingFurniture;
            window.__draggingFurniture = null;

            if (!furn || !state.floorplanImage) {
                this.render();
                return;
            }

            const rect = c.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const world = this.screenToWorld(sx, sy);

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
                x_px: snapPx(world.x),
                y_px: snapPx(world.y),
                rotation_deg: 0,
                note: furn.memo || '',
            };
            state.placedItems.push(newItem);
            state.selectedInstanceId = newItem.instanceId;
            state.isDirty = true;

            const containingRoom = this._findRoomAt(newItem.x_px, newItem.y_px);
            if (containingRoom) {
                state.selectedRoomId = containingRoom.id;
            }

            notify('placed');
            this.render();
        });
    }

    _findRoomAt(wx, wy) {
        // Choose smallest matching room if nested
        let best = null;
        let bestArea = Infinity;
        for (const r of state.rooms) {
            if (
                wx >= r.x_px &&
                wx <= r.x_px + r.width_px &&
                wy >= r.y_px &&
                wy <= r.y_px + r.height_px
            ) {
                const area = r.width_px * r.height_px;
                if (area < bestArea) {
                    best = r;
                    bestArea = area;
                }
            }
        }
        return best;
    }

    render() {
        const ctx = this.ctx;
        const rect = this.canvas.getBoundingClientRect();
        ctx.clearRect(0, 0, rect.width, rect.height);

        const img = state.floorplanImage;
        if (!img) return;

        ctx.save();
        ctx.translate(this.offsetX, this.offsetY);
        ctx.scale(this.zoom, this.zoom);

        // Soft drop shadow behind floorplan sheet
        ctx.save();
        ctx.shadowColor = 'rgba(31, 25, 51, 0.16)';
        ctx.shadowBlur = 24 / this.zoom;
        ctx.shadowOffsetY = 6 / this.zoom;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, img.width, img.height);
        ctx.restore();

        // Draw floorplan image
        ctx.drawImage(img, 0, 0);

        // Draw room zones
        if (state.showRooms) {
            for (const room of state.rooms) {
                this._drawRoom(ctx, room, String(room.id) === String(state.selectedRoomId));
            }
        }

        // Draw in-progress room rectangle
        if (this.drawingRoomStart && this.drawingRoomCurrent) {
            const x = Math.min(this.drawingRoomStart.x, this.drawingRoomCurrent.x);
            const y = Math.min(this.drawingRoomStart.y, this.drawingRoomCurrent.y);
            const w = Math.abs(this.drawingRoomCurrent.x - this.drawingRoomStart.x);
            const h = Math.abs(this.drawingRoomCurrent.y - this.drawingRoomStart.y);
            ctx.save();
            ctx.fillStyle = 'rgba(109, 74, 255, 0.14)';
            ctx.strokeStyle = '#6d4aff';
            ctx.lineWidth = 2 / this.zoom;
            ctx.setLineDash([6 / this.zoom, 4 / this.zoom]);
            ctx.fillRect(x, y, w, h);
            ctx.strokeRect(x, y, w, h);

            const label = `${Math.round(pxToCm(w))} × ${Math.round(pxToCm(h))} cm`;
            this._drawBadge(ctx, x + w / 2, y + h / 2, label, '#6d4aff');
            ctx.restore();
        }

        // Draw placed furniture items (sorted by elevation_cm so stacked items draw on top!)
        const overlappingIds = getOverlappingInstanceIds(state.placedItems);
        const renderOrder = getSortedItemsForRender(state.placedItems);
        for (const item of renderOrder) {
            const isSelected = item.instanceId === state.selectedInstanceId;
            const isOverlap = overlappingIds.has(item.instanceId);
            this._drawFurnitureItem(ctx, item, isSelected, isOverlap, false);
        }

        // Draw drag-and-drop ghost preview
        if (this.dropPreviewItem && this.dropPreviewPos) {
            const ghost = {
                ...this.dropPreviewItem,
                x_px: this.dropPreviewPos.x,
                y_px: this.dropPreviewPos.y,
                rotation_deg: 0,
            };
            this._drawFurnitureItem(ctx, ghost, true, false, true);
        }

        // Draw scale calibration line
        if (state.activeTool === 'calibrate' && this.calPoints.length > 0) {
            const p1 = this.calPoints[0];
            const p2 = this.calPoints[1] || this.hoverWorld;
            if (p2) {
                ctx.save();
                ctx.strokeStyle = '#e11d48';
                ctx.lineWidth = 2.5 / this.zoom;
                ctx.setLineDash([6 / this.zoom, 4 / this.zoom]);
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();
                ctx.setLineDash([]);

                const r = 5.5 / this.zoom;
                for (const pt of [p1, p2]) {
                    ctx.beginPath();
                    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
                    ctx.fillStyle = '#e11d48';
                    ctx.fill();
                    ctx.strokeStyle = '#fff';
                    ctx.lineWidth = 2 / this.zoom;
                    ctx.stroke();
                }

                const distPx = Math.hypot(p2.x - p1.x, p2.y - p1.y);
                this._drawBadge(ctx, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 14 / this.zoom, `${Math.round(distPx)} px`, '#e11d48');
                ctx.restore();
            }
        }

        ctx.restore();
    }

    _drawRoom(ctx, room, isSelected) {
        const color = room.color || '#7c4dff';
        ctx.save();
        ctx.fillStyle = hexToRgba(color, isSelected ? 0.16 : 0.08);
        ctx.fillRect(room.x_px, room.y_px, room.width_px, room.height_px);

        ctx.strokeStyle = color;
        ctx.lineWidth = (isSelected ? 3 : 1.75) / this.zoom;
        if (!isSelected) {
            ctx.setLineDash([7 / this.zoom, 5 / this.zoom]);
        }
        ctx.strokeRect(room.x_px, room.y_px, room.width_px, room.height_px);
        ctx.setLineDash([]);

        // Floating room tag at top-left corner of room
        const wCm = Math.round(pxToCm(room.width_px));
        const hCm = Math.round(pxToCm(room.height_px));
        const label = `${room.name} (${wCm}×${hCm}cm)`;
        const fontSize = Math.max(10, Math.min(13, 12)) / this.zoom;
        ctx.font = `700 ${fontSize}px "Noto Sans KR", sans-serif`;
        const padX = 8 / this.zoom;
        const padY = 4 / this.zoom;
        const tw = ctx.measureText(label).width;
        const bx = room.x_px + 6 / this.zoom;
        const by = room.y_px + 6 / this.zoom;
        const bh = fontSize + padY * 2;

        ctx.fillStyle = isSelected ? color : 'rgba(255,255,255,0.92)';
        roundRect(ctx, bx, by, tw + padX * 2, bh, 5 / this.zoom);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1 / this.zoom;
        ctx.stroke();

        ctx.fillStyle = isSelected ? '#ffffff' : color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + padX, by + bh / 2);
        ctx.restore();
    }

    _drawFurnitureItem(ctx, item, isSelected, isOverlap, isGhost) {
        const w = cmToPx(item.width_cm);
        const h = cmToPx(item.depth_cm);
        const color = item.color || '#7c4dff';
        const rad = ((item.rotation_deg || 0) * Math.PI) / 180;

        ctx.save();
        ctx.translate(item.x_px, item.y_px);
        ctx.rotate(rad);
        if (isGhost) ctx.globalAlpha = 0.6;

        // Body (uploaded image fitted to exact width_cm × depth_cm, or colored rectangle)
        const radius = Math.min(6 / this.zoom, w * 0.15, h * 0.15);
        const furnImg = item.image_url ? getFurnitureImage(item.image_url, () => this.render()) : null;

        if (furnImg) {
            ctx.save();
            roundRect(ctx, -w / 2, -h / 2, w, h, radius);
            ctx.clip();
            ctx.drawImage(furnImg, -w / 2, -h / 2, w, h);
            ctx.restore();
        } else {
            roundRect(ctx, -w / 2, -h / 2, w, h, radius);
            ctx.fillStyle = hexToRgba(color, isSelected ? 0.84 : 0.72);
            ctx.fill();
        }

        // Front-side orientation bar (bottom edge in local coords = front of furniture)
        const barH = Math.max(3 / this.zoom, Math.min(7 / this.zoom, h * 0.14));
        ctx.fillStyle = furnImg ? hexToRgba(color, 0.85) : 'rgba(255, 255, 255, 0.72)';
        ctx.fillRect(-w * 0.35, h / 2 - barH - 2 / this.zoom, w * 0.7, barH);

        // Outline
        ctx.lineWidth = (isSelected ? 2.8 : 1.5) / this.zoom;
        ctx.strokeStyle = isOverlap ? '#ef4444' : isSelected ? '#1f1933' : color;
        if (isOverlap) ctx.setLineDash([5 / this.zoom, 3 / this.zoom]);
        roundRect(ctx, -w / 2, -h / 2, w, h, radius);
        ctx.stroke();
        ctx.setLineDash([]);

        // Selection outer halo
        if (isSelected && !isGhost) {
            ctx.strokeStyle = '#6d4aff';
            ctx.lineWidth = 1.5 / this.zoom;
            const pad = 4 / this.zoom;
            ctx.strokeRect(-w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2);
        }

        // Readable label inside furniture
        const screenW = w * this.zoom;
        const screenH = h * this.zoom;
        const elevCm = Math.round(Number(item.elevation_cm || 0));
        const elevTag = elevCm > 0 ? ` ↑${elevCm}` : '';
        if (screenW >= 26 && screenH >= 18) {
            const titleSize = Math.max(9, Math.min(13, screenW / 6.5)) / this.zoom;
            const subSize = Math.max(8, titleSize * 0.76);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            if (furnImg) {
                // High-contrast compact pill so image stays clearly visible
                const labelText = screenH >= 42 ? `${item.name} (${item.width_cm}×${item.depth_cm}${elevTag})` : `${item.name}${elevTag}`;
                ctx.font = `700 ${Math.max(8.5 / this.zoom, titleSize * 0.85)}px "Noto Sans KR", sans-serif`;
                const tw = Math.min(ctx.measureText(labelText).width, w * 0.88);
                const padX = 5 / this.zoom;
                const padY = 2.5 / this.zoom;
                const bh = titleSize * 0.95 + padY * 2;
                ctx.fillStyle = 'rgba(31, 25, 51, 0.74)';
                roundRect(ctx, -(tw / 2 + padX), -bh / 2, tw + padX * 2, bh, 4 / this.zoom);
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.fillText(labelText, 0, 0, w * 0.88);
            } else {
                ctx.fillStyle = '#ffffff';
                ctx.font = `700 ${titleSize}px "Noto Sans KR", sans-serif`;

                if (screenH >= 38) {
                    ctx.fillText(item.name, 0, -titleSize * 0.55, w * 0.9);
                    ctx.font = `500 ${subSize}px "Inter", sans-serif`;
                    ctx.fillStyle = 'rgba(255,255,255,0.9)';
                    ctx.fillText(`${item.width_cm}×${item.depth_cm}${elevTag}`, 0, titleSize * 0.65, w * 0.92);
                } else {
                    ctx.fillText(`${item.name}${elevTag}`, 0, 0, w * 0.9);
                }
            }
        }

        ctx.restore();
    }

    _drawBadge(ctx, x, y, text, bgColor) {
        const fontSize = 12 / this.zoom;
        ctx.font = `700 ${fontSize}px "Inter", "Noto Sans KR", sans-serif`;
        const padX = 8 / this.zoom;
        const padY = 4 / this.zoom;
        const tw = ctx.measureText(text).width;
        const bw = tw + padX * 2;
        const bh = fontSize + padY * 2;

        ctx.fillStyle = bgColor;
        roundRect(ctx, x - bw / 2, y - bh / 2, bw, bh, 999 / this.zoom);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x, y);
    }
}

export function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
}

export function hexToRgba(hex, alpha) {
    const clean = (hex || '#7c4dff').replace('#', '');
    const full = clean.length === 3
        ? clean.split('').map((ch) => ch + ch).join('')
        : clean.padEnd(6, '0');
    const num = parseInt(full, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
