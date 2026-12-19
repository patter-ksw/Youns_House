// Smart Furniture Image Processor
// Automatically trims empty/transparent/solid-color margins around furniture images
// and optionally removes connected outer background via edge flood-fill.

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

function colorDist(r1, g1, b1, r2, g2, b2) {
    const dr = r1 - r2;
    const dg = g1 - g2;
    const db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Detects whether the image has transparent borders or a uniform solid background color
 * by inspecting pixels along the 4 outer corners / edges.
 */
function detectBorderBackground(data, w, h) {
    const sampleCoords = [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
        [Math.floor(w / 2), 0],
        [Math.floor(w / 2), h - 1],
        [0, Math.floor(h / 2)],
        [w - 1, Math.floor(h / 2)],
    ];

    let transparentCount = 0;
    const opaqueSamples = [];

    for (const [x, y] of sampleCoords) {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        if (a < 20) {
            transparentCount++;
        } else {
            opaqueSamples.push([data[i], data[i + 1], data[i + 2]]);
        }
    }

    if (transparentCount >= 4) {
        return { mode: 'transparent' };
    }

    // Find largest cluster of similar border colors (tolerance <= 28)
    let bestCluster = [];
    for (let i = 0; i < opaqueSamples.length; i++) {
        const [r0, g0, b0] = opaqueSamples[i];
        const cluster = opaqueSamples.filter(([r, g, b]) => colorDist(r, g, b, r0, g0, b0) <= 28);
        if (cluster.length > bestCluster.length) {
            bestCluster = cluster;
        }
    }

    if (bestCluster.length >= 3) {
        const avg = bestCluster.reduce(
            (acc, c) => [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2]],
            [0, 0, 0]
        );
        return {
            mode: 'color',
            r: Math.round(avg[0] / bestCluster.length),
            g: Math.round(avg[1] / bestCluster.length),
            b: Math.round(avg[2] / bestCluster.length),
        };
    }

    return { mode: 'none' };
}

/**
 * Removes only the outer background connected to image borders using BFS flood-fill,
 * so interior light-colored details (like a white refrigerator or pillow) stay intact.
 */
function floodRemoveOuterBackground(data, w, h, bg, tolerance = 30) {
    if (bg.mode !== 'color') return;
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const tryEnqueue = (x, y) => {
        if (x < 0 || x >= w || y < 0 || y >= h) return;
        const idx = y * w + x;
        if (visited[idx]) return;
        const p = idx * 4;
        const a = data[p + 3];
        if (a < 20) {
            visited[idx] = 1;
            queue[tail++] = idx;
            return;
        }
        const dist = colorDist(data[p], data[p + 1], data[p + 2], bg.r, bg.g, bg.b);
        if (dist <= tolerance) {
            visited[idx] = 1;
            queue[tail++] = idx;
        } else if (dist <= tolerance + 18) {
            // Soft anti-aliased edge feathering
            const factor = (dist - tolerance) / 18;
            data[p + 3] = Math.round(data[p + 3] * factor);
        }
    };

    for (let x = 0; x < w; x++) {
        tryEnqueue(x, 0);
        tryEnqueue(x, h - 1);
    }
    for (let y = 1; y < h - 1; y++) {
        tryEnqueue(0, y);
        tryEnqueue(w - 1, y);
    }

    while (head < tail) {
        const idx = queue[head++];
        data[idx * 4 + 3] = 0;
        const x = idx % w;
        const y = (idx - x) / w;
        tryEnqueue(x + 1, y);
        tryEnqueue(x - 1, y);
        tryEnqueue(x, y + 1);
        tryEnqueue(x, y - 1);
    }
}

/**
 * Finds the tight bounding box of non-margin pixels.
 */
function findTightBounds(data, w, h, bg, tolerance = 28) {
    const isMarginPixel = (x, y) => {
        const i = (y * w + x) * 4;
        const a = data[i + 3];
        if (a < 20) return true;
        if (bg.mode === 'color') {
            return colorDist(data[i], data[i + 1], data[i + 2], bg.r, bg.g, bg.b) <= tolerance;
        }
        return false;
    };

    let top = 0;
    let bottom = h - 1;
    let left = 0;
    let right = w - 1;

    // Scan top
    while (top < h) {
        let rowEmpty = true;
        for (let x = 0; x < w; x++) {
            if (!isMarginPixel(x, top)) { rowEmpty = false; break; }
        }
        if (!rowEmpty) break;
        top++;
    }
    if (top >= h) return null;

    // Scan bottom
    while (bottom > top) {
        let rowEmpty = true;
        for (let x = 0; x < w; x++) {
            if (!isMarginPixel(x, bottom)) { rowEmpty = false; break; }
        }
        if (!rowEmpty) break;
        bottom--;
    }

    // Scan left
    while (left < w) {
        let colEmpty = true;
        for (let y = top; y <= bottom; y++) {
            if (!isMarginPixel(left, y)) { colEmpty = false; break; }
        }
        if (!colEmpty) break;
        left++;
    }

    // Scan right
    while (right > left) {
        let colEmpty = true;
        for (let y = top; y <= bottom; y++) {
            if (!isMarginPixel(right, y)) { colEmpty = false; break; }
        }
        if (!colEmpty) break;
        right--;
    }

    const cropW = right - left + 1;
    const cropH = bottom - top + 1;
    if (cropW < 4 || cropH < 4) return null;

    return { left, top, width: cropW, height: cropH };
}

/**
 * Processes a furniture image File/Blob or URL:
 * - Resizes safely to max 720px working canvas
 * - Optionally removes connected outer background (removeBg)
 * - Optionally auto-trims surrounding margins (autoTrim)
 * Returns { file, previewUrl, origWidth, origHeight, outWidth, outHeight, trimmed }
 */
export async function processFurnitureImage(fileOrUrl, { autoTrim = true, removeBg = false } = {}) {
    let srcUrl = '';
    let shouldRevoke = false;
    let origName = 'furniture.png';

    if (typeof fileOrUrl === 'string') {
        srcUrl = fileOrUrl;
    } else {
        srcUrl = URL.createObjectURL(fileOrUrl);
        shouldRevoke = true;
        origName = fileOrUrl.name || 'furniture.png';
    }

    try {
        const img = await loadImage(srcUrl);
        const origWidth = img.naturalWidth || img.width;
        const origHeight = img.naturalHeight || img.height;

        // Work at max 720px so pixel scanning is instant (<20ms) and upload size stays crisp & small
        const maxSide = 720;
        let workW = origWidth;
        let workH = origHeight;
        if (workW > maxSide || workH > maxSide) {
            const ratio = Math.min(maxSide / workW, maxSide / workH);
            workW = Math.max(1, Math.round(workW * ratio));
            workH = Math.max(1, Math.round(workH * ratio));
        }

        const workCanvas = document.createElement('canvas');
        workCanvas.width = workW;
        workCanvas.height = workH;
        const wCtx = workCanvas.getContext('2d', { willReadFrequently: true });
        wCtx.drawImage(img, 0, 0, workW, workH);

        const imgData = wCtx.getImageData(0, 0, workW, workH);
        const bg = detectBorderBackground(imgData.data, workW, workH);

        if (removeBg && bg.mode === 'color') {
            floodRemoveOuterBackground(imgData.data, workW, workH, bg, 30);
            wCtx.putImageData(imgData, 0, 0);
        }

        let bounds = { left: 0, top: 0, width: workW, height: workH };
        let trimmed = false;

        if (autoTrim) {
            const effectiveBg = removeBg && bg.mode === 'color' ? { mode: 'transparent' } : bg;
            const tight = findTightBounds(imgData.data, workW, workH, effectiveBg, 28);
            if (tight && (tight.width < workW || tight.height < workH)) {
                bounds = tight;
                trimmed = true;
            }
        }

        const outCanvas = document.createElement('canvas');
        outCanvas.width = bounds.width;
        outCanvas.height = bounds.height;
        const oCtx = outCanvas.getContext('2d');
        oCtx.drawImage(
            workCanvas,
            bounds.left,
            bounds.top,
            bounds.width,
            bounds.height,
            0,
            0,
            bounds.width,
            bounds.height
        );

        const blob = await new Promise((resolve) => outCanvas.toBlob(resolve, 'image/png'));
        const baseName = origName.replace(/\.[^/.]+$/, '') || 'furniture';
        const outFile = new File([blob], `${baseName}.png`, { type: 'image/png' });
        const previewUrl = outCanvas.toDataURL('image/png');

        return {
            file: outFile,
            previewUrl,
            origWidth: workW,
            origHeight: workH,
            outWidth: bounds.width,
            outHeight: bounds.height,
            trimmed,
        };
    } finally {
        if (shouldRevoke) URL.revokeObjectURL(srcUrl);
    }
}
