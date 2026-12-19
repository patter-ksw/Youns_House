// Dedicated Right-Panel Zoomed Room Detail Canvas
// Crops & enlarges the selected room with centimeter rulers, clearance guide lines,
// and direct furniture drag-and-move / drop support synced with main 2D & 3D views.

import {
    state,
    notify,
    pushUndoSnapshot,
    cmToPx,
    pxToCm,
    snapPx,
    hitTestItem,
    getItemAABB,
    isItemInRoom,
    getSortedItemsForRender,
    generateInstanceId,
    getFurnitureImage,
} from './state.js';
import { roundRect, hexToRgba } from './canvas2d.js';

export class RoomDetailCanvas {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');

        // Mapping from world floorplan px -> detail canvas screen px
        this.scale = 1;
        this.originX = 0; // screen x of room.x_px
        this.originY = 0; // screen y of room.y_px
        this.room = null;

        this.draggingItem = null;
        this.dragOffsetX = 0;
        this.dragOffsetY = 0;
        this.dragMoved = false;

        this._bindEvents();
        this._ro = new ResizeObserver(() => this.resize());
        if (this.canvas.parentElement) {
            this._ro.observe(this.canvas.parentElement);
        }
        this.resize();
    }

    resize() {
        const parent = this.canvas.parentElement;
        if (!parent) return;
        const rect = parent.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;

        const dpr = window.devicePixelRatio || 1;
        this.canvas.width = Math.round(rect.width * dpr);
        this.canvas.height = Math.round(rect.height * dpr);
        this.canvas.style.width = `${rect.width}px`;
        this.canvas.style.height = `${rect.height}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.render();
    }

    screenToWorld(sx, sy) {
        if (!this.room) return { x: 0, y: 0 };
        return {
            x: this.room.x_px + (sx - this.originX) / this.scale,
            y: this.room.y_px + (sy - this.originY) / this.scale,
        };
    }

    worldToScreen(wx, wy) {
        if (!this.room) return { x: 0, y: 0 };
        return {
            x: this.originX + (wx - this.room.x_px) * this.scale,
            y: this.originY + (wy - this.room.y_px) * this.scale,
        };
    }

    _bindEvents() {
        const c = this.canvas;

        c.addEventListener('mousedown', (e) => {
            if (!this.room || !state.floorplanImage || e.button !== 0) return;
            const rect = c.getBoundingClientRect();
            const world = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);

            const hitOrder = getSortedItemsForRender(state.placedItems);
            for (let i = hitOrder.length - 1; i >= 0; i--) {
                const item = hitOrder[i];
                if (hitTestItem(item, world.x, world.y)) {
                    state.selectedInstanceId = item.instanceId;
                    this.draggingItem = item;
                    this.dragOffsetX = world.x - item.x_px;
                    this.dragOffsetY = world.y - item.y_px;
                    this.dragMoved = false;
                    c.style.cursor = 'grabbing';
                    notify('selection');
                    this.render();
                    return;
                }
            }
            state.selectedInstanceId = null;
            notify('selection');
            this.render();
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.draggingItem || !this.room) return;
            const rect = c.getBoundingClientRect();
            const world = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
            if (!this.dragMoved) {
                pushUndoSnapshot();
                this.dragMoved = true;
            }
            this.draggingItem.x_px = snapPx(world.x - this.dragOffsetX);
            this.draggingItem.y_px = snapPx(world.y - this.dragOffsetY);
            state.isDirty = true;
            notify('placed-live');
            this.render();
        });

        window.addEventListener('mouseup', () => {
            if (!this.draggingItem) return;
            const moved = this.dragMoved;
            this.draggingItem = null;
            this.dragMoved = false;
            c.style.cursor = 'default';
            if (moved) notify('placed');
        });

        // Allow dropping furniture from left catalog directly into the zoomed room detail view too!
        c.addEventListener('dragover', (e) => {
            if (this.room && window.__draggingFurniture) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        });

        c.addEventListener('drop', (e) => {
            if (!this.room) return;
            e.preventDefault();
            const raw = e.dataTransfer.getData('application/x-youns-furniture');
            const furn = raw ? JSON.parse(raw) : window.__draggingFurniture;
            window.__draggingFurniture = null;
            if (!furn) return;

            const rect = c.getBoundingClientRect();
            const world = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);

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
            notify('placed');
        });
    }

    render() {
        const ctx = this.ctx;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;
        ctx.clearRect(0, 0, rect.width, rect.height);

        const room = state.rooms.find((r) => String(r.id) === String(state.selectedRoomId));
        const img = state.floorplanImage;
        this.room = room || null;
        if (!room || !img) return;

        // Reserve space for top & left centimeter rulers
        const rulerTop = 22;
        const rulerLeft = 32;
        const padRight = 14;
        const padBottom = 24;

        const availW = Math.max(40, rect.width - rulerLeft - padRight);
        const availH = Math.max(40, rect.height - rulerTop - padBottom);

        this.scale = Math.min(availW / room.width_px, availH / room.height_px);
        const drawW = room.width_px * this.scale;
        const drawH = room.height_px * this.scale;

        this.originX = rulerLeft + (availW - drawW) / 2;
        this.originY = rulerTop + (availH - drawH) / 2;

        // Draw cropped floorplan region (with slight surrounding context clipped neatly)
        ctx.save();
        ctx.beginPath();
        ctx.rect(this.originX, this.originY, drawW, drawH);
        ctx.clip();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(this.originX, this.originY, drawW, drawH);

        ctx.drawImage(
            img,
            room.x_px,
            room.y_px,
            room.width_px,
            room.height_px,
            this.originX,
            this.originY,
            drawW,
            drawH
        );

        // Subtle room tint
        ctx.fillStyle = hexToRgba(room.color || '#7c4dff', 0.05);
        ctx.fillRect(this.originX, this.originY, drawW, drawH);

        // Draw furniture items visible in this room (stacked items on top)
        for (const item of getSortedItemsForRender(state.placedItems)) {
            const aabb = getItemAABB(item);
            const overlapsRoom =
                aabb.maxX >= room.x_px &&
                aabb.minX <= room.x_px + room.width_px &&
                aabb.maxY >= room.y_px &&
                aabb.minY <= room.y_px + room.height_px;
            if (!overlapsRoom) continue;

            const isSelected = item.instanceId === state.selectedInstanceId;
            this._drawDetailFurniture(ctx, item, isSelected);
        }

        // Draw clearance guide lines for selected item inside room
        const selected = state.placedItems.find((it) => it.instanceId === state.selectedInstanceId);
        if (selected && isItemInRoom(selected, room)) {
            this._drawClearanceLines(ctx, selected, room);
        }

        ctx.restore();

        // Crisp room frame border
        ctx.strokeStyle = room.color || '#7c4dff';
        ctx.lineWidth = 2;
        ctx.strokeRect(this.originX, this.originY, drawW, drawH);

        // Draw Centimeter Rulers (Top X-axis & Left Y-axis)
        this._drawRulers(ctx, room, drawW, drawH);
    }

    _drawDetailFurniture(ctx, item, isSelected) {
        const pos = this.worldToScreen(item.x_px, item.y_px);
        const w = cmToPx(item.width_cm) * this.scale;
        const h = cmToPx(item.depth_cm) * this.scale;
        const rad = ((item.rotation_deg || 0) * Math.PI) / 180;
        const color = item.color || '#7c4dff';

        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(rad);

        const radCorner = Math.min(5, w * 0.15, h * 0.15);
        const furnImg = item.image_url ? getFurnitureImage(item.image_url, () => this.render()) : null;

        if (furnImg) {
            ctx.save();
            roundRect(ctx, -w / 2, -h / 2, w, h, radCorner);
            ctx.clip();
            ctx.drawImage(furnImg, -w / 2, -h / 2, w, h);
            ctx.restore();
        } else {
            roundRect(ctx, -w / 2, -h / 2, w, h, radCorner);
            ctx.fillStyle = hexToRgba(color, isSelected ? 0.88 : 0.74);
            ctx.fill();
        }

        // Front indicator bar
        const barH = Math.max(3, Math.min(6, h * 0.15));
        ctx.fillStyle = furnImg ? hexToRgba(color, 0.85) : 'rgba(255,255,255,0.78)';
        ctx.fillRect(-w * 0.35, h / 2 - barH - 2, w * 0.7, barH);

        ctx.lineWidth = isSelected ? 2.5 : 1.3;
        ctx.strokeStyle = isSelected ? '#1f1933' : color;
        roundRect(ctx, -w / 2, -h / 2, w, h, radCorner);
        ctx.stroke();

        // Label
        if (w > 22 && h > 14) {
            const fs = Math.max(9, Math.min(12, w / 6));
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (furnImg) {
                const labelText = h > 36 ? `${item.name} (${item.width_cm}×${item.depth_cm})` : item.name;
                ctx.font = `700 ${Math.max(8.5, fs * 0.88)}px "Noto Sans KR", sans-serif`;
                const tw = Math.min(ctx.measureText(labelText).width, w * 0.9);
                const bh = fs + 5;
                ctx.fillStyle = 'rgba(31, 25, 51, 0.74)';
                roundRect(ctx, -(tw / 2 + 4), -bh / 2, tw + 8, bh, 4);
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.fillText(labelText, 0, 0, w * 0.9);
            } else {
                ctx.fillStyle = '#ffffff';
                ctx.font = `700 ${fs}px "Noto Sans KR", sans-serif`;
                if (h > 30) {
                    ctx.fillText(item.name, 0, -fs * 0.52, w * 0.92);
                    ctx.font = `500 ${Math.max(8, fs - 2)}px "Inter", sans-serif`;
                    ctx.fillText(`${item.width_cm}×${item.depth_cm}`, 0, fs * 0.62, w * 0.92);
                } else {
                    ctx.fillText(item.name, 0, 0, w * 0.92);
                }
            }
        }
        ctx.restore();
    }

    _drawClearanceLines(ctx, item, room) {
        const aabb = getItemAABB(item);
        const topLeft = this.worldToScreen(aabb.minX, aabb.minY);
        const botRight = this.worldToScreen(aabb.maxX, aabb.maxY);
        const midX = (topLeft.x + botRight.x) / 2;
        const midY = (topLeft.y + botRight.y) / 2;

        const rRight = this.originX + room.width_px * this.scale;
        const rBottom = this.originY + room.height_px * this.scale;

        ctx.save();
        ctx.strokeStyle = '#e11d48';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);

        const drawSeg = (x1, y1, x2, y2) => {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
        };

        if (topLeft.y > this.originY + 4) drawSeg(midX, this.originY, midX, topLeft.y);
        if (botRight.y < rBottom - 4) drawSeg(midX, botRight.y, midX, rBottom);
        if (topLeft.x > this.originX + 4) drawSeg(this.originX, midY, topLeft.x, midY);
        if (botRight.x < rRight - 4) drawSeg(botRight.x, midY, rRight, midY);

        ctx.setLineDash([]);
        ctx.restore();
    }

    _drawRulers(ctx, room, drawW, drawH) {
        const wCm = pxToCm(room.width_px);
        const hCm = pxToCm(room.height_px);
        const stepCm = pickNiceStepCm(Math.max(wCm, hCm));

        ctx.save();
        ctx.fillStyle = '#564c72';
        ctx.strokeStyle = 'rgba(109, 74, 255, 0.35)';
        ctx.lineWidth = 1;
        ctx.font = '600 9px "Inter", sans-serif';

        // Top X ruler
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (let cm = 0; cm <= wCm + 0.1; cm += stepCm) {
            const x = this.originX + cmToPx(cm) * this.scale;
            if (x > this.originX + drawW + 2) break;
            ctx.beginPath();
            ctx.moveTo(x, this.originY - 5);
            ctx.lineTo(x, this.originY);
            ctx.stroke();
            ctx.fillText(`${Math.round(cm)}`, x, this.originY - 7);
        }

        // Left Y ruler
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let cm = 0; cm <= hCm + 0.1; cm += stepCm) {
            const y = this.originY + cmToPx(cm) * this.scale;
            if (y > this.originY + drawH + 2) break;
            ctx.beginPath();
            ctx.moveTo(this.originX - 5, y);
            ctx.lineTo(this.originX, y);
            ctx.stroke();
            ctx.fillText(`${Math.round(cm)}`, this.originX - 7, y);
        }
        ctx.restore();
    }
}

function pickNiceStepCm(maxCm) {
    if (maxCm <= 150) return 50;
    if (maxCm <= 450) return 100;
    if (maxCm <= 900) return 200;
    return 300;
}
