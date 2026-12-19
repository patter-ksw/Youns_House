// Supabase Client & Data Access Layer for Youns House
// Shares the same Supabase project & tr_users auth table as Youns_PG.

const DEFAULT_SUPABASE_URL = 'https://elfgvesstuizdapwcpxx.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_RBvpOxgHiau8BfxNuwzUGA_uMYROtgS';
const FLOORPLAN_BUCKET = 'yh-floorplans';

let supabaseClient = null;
let dbReady = true;
let lastDbError = null;

export function getSupabase() {
    return supabaseClient;
}

export function isDbReady() {
    return dbReady;
}

export function getLastDbError() {
    return lastDbError;
}

export async function initSupabase() {
    let supabaseUrl = DEFAULT_SUPABASE_URL;
    let supabaseKey = DEFAULT_SUPABASE_KEY;

    try {
        const res = await fetch('/config');
        if (res.ok) {
            const cfg = await res.json();
            if (cfg.SUPABASE_URL) supabaseUrl = cfg.SUPABASE_URL;
            if (cfg.SUPABASE_KEY) supabaseKey = cfg.SUPABASE_KEY;
        }
    } catch {
        // Fallback to default publishable key for static hosting
    }

    if (!window.supabase || !window.supabase.createClient) {
        throw new Error('Supabase JS 라이브러리를 불러오지 못했습니다.');
    }

    supabaseClient = window.supabase.createClient(supabaseUrl, supabaseKey);
    return supabaseClient;
}

/**
 * Checks whether Youns House tables (yh_floorplans etc.) exist in Supabase.
 */
export async function checkHouseTablesReady() {
    if (!supabaseClient) return false;
    try {
        const { error } = await supabaseClient
            .from('yh_floorplans')
            .select('id')
            .limit(1);
        if (error) {
            dbReady = false;
            lastDbError = error.message || String(error);
            return false;
        }
        dbReady = true;
        lastDbError = null;
        return true;
    } catch (err) {
        dbReady = false;
        lastDbError = err.message;
        return false;
    }
}

// ============================================================================
// LocalStorage Fallback Store (used for Guest mode or before schema.sql is run)
// ============================================================================

function lsKey(userId, resource) {
    return `youns_house_${userId || 'guest'}_${resource}`;
}

function readLocal(userId, resource) {
    try {
        const raw = localStorage.getItem(lsKey(userId, resource));
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function writeLocal(userId, resource, data) {
    try {
        localStorage.setItem(lsKey(userId, resource), JSON.stringify(data));
    } catch (err) {
        console.warn('localStorage 저장 공간 부족:', err);
    }
}

function useCloud(userId) {
    return Boolean(supabaseClient && dbReady && userId);
}

// ============================================================================
// Image Upload Helper (Supabase Storage -> Compressed DataURL fallback)
// ============================================================================

export async function uploadFloorplanImage(file, userId) {
    return uploadImageAsset(file, userId, 'floorplans', 2200, 0.88, false);
}

export async function uploadFurnitureImage(file, userId) {
    return uploadImageAsset(file, userId, 'furniture', 640, 0.88, true);
}

async function uploadImageAsset(file, userId, folder, maxSide, quality, preserveTransparency) {
    if (useCloud(userId) && file instanceof Blob) {
        try {
            const ext = (file.name && file.name.split('.').pop()) || 'png';
            const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'png';
            const path = `${folder}/user_${userId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${safeExt}`;

            const { error: uploadErr } = await supabaseClient.storage
                .from(FLOORPLAN_BUCKET)
                .upload(path, file, { upsert: true, contentType: file.type || 'image/png' });

            if (!uploadErr) {
                const { data } = supabaseClient.storage
                    .from(FLOORPLAN_BUCKET)
                    .getPublicUrl(path);
                if (data?.publicUrl) {
                    return data.publicUrl;
                }
            } else {
                console.info('Storage 업로드 대체(DataURL 사용):', uploadErr.message);
            }
        } catch (err) {
            console.info('Storage 예외 발생, 압축 DataURL로 저장합니다:', err.message);
        }
    }

    return compressImageToDataURL(file, maxSide, quality, preserveTransparency);
}

export function compressImageToDataURL(fileOrDataUrl, maxSide = 2200, quality = 0.88, preserveTransparency = false) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            let { width, height } = img;
            if (width > maxSide || height > maxSide) {
                const ratio = Math.min(maxSide / width, maxSide / height);
                width = Math.round(width * ratio);
                height = Math.round(height * ratio);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            const isPngOrWebp = preserveTransparency && (
                (fileOrDataUrl instanceof File && /png|webp/i.test(fileOrDataUrl.type)) ||
                (typeof fileOrDataUrl === 'string' && /^data:image\/(png|webp)/i.test(fileOrDataUrl))
            );
            if (!isPngOrWebp) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', quality));
            } else {
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/png'));
            }
        };
        img.onerror = reject;

        if (typeof fileOrDataUrl === 'string') {
            img.src = fileOrDataUrl;
        } else {
            const reader = new FileReader();
            reader.onload = () => { img.src = reader.result; };
            reader.onerror = reject;
            reader.readAsDataURL(fileOrDataUrl);
        }
    });
}

// ============================================================================
// Floorplans CRUD
// ============================================================================

export async function fetchFloorplans(userId) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_floorplans')
            .select('*')
            .eq('user_id', userId)
            .order('updated_at', { ascending: false });
        if (!error) return data || [];
        console.error('fetchFloorplans error:', error);
    }
    return readLocal(userId, 'floorplans');
}

export async function createFloorplan(userId, payload) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_floorplans')
            .insert([{ ...payload, user_id: userId }])
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'floorplans');
    const item = {
        ...payload,
        id: Date.now(),
        user_id: userId || 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    list.unshift(item);
    writeLocal(userId, 'floorplans', list);
    return item;
}

export async function updateFloorplan(userId, id, patch) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_floorplans')
            .update(patch)
            .eq('id', id)
            .eq('user_id', userId)
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'floorplans');
    const idx = list.findIndex((f) => String(f.id) === String(id));
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...patch, updated_at: new Date().toISOString() };
        writeLocal(userId, 'floorplans', list);
        return list[idx];
    }
    return null;
}

export async function deleteFloorplan(userId, id) {
    if (useCloud(userId)) {
        const { error } = await supabaseClient
            .from('yh_floorplans')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
        if (error) throw error;
        return;
    }
    writeLocal(userId, 'floorplans', readLocal(userId, 'floorplans').filter((f) => String(f.id) !== String(id)));
    writeLocal(userId, 'rooms', readLocal(userId, 'rooms').filter((r) => String(r.floorplan_id) !== String(id)));
    writeLocal(userId, 'layouts', readLocal(userId, 'layouts').filter((l) => String(l.floorplan_id) !== String(id)));
}

// ============================================================================
// Furniture Catalog CRUD
// ============================================================================

export async function fetchFurniture(userId) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_furniture')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });
        if (!error) return data || [];
        console.error('fetchFurniture error:', error);
    }
    return readLocal(userId, 'furniture');
}

function stripOptionalFurnitureCols(obj, errMsg) {
    const copy = { ...obj };
    if (/model_type/i.test(errMsg)) delete copy.model_type;
    if (/elevation_cm/i.test(errMsg)) delete copy.elevation_cm;
    return copy;
}

export async function createFurniture(userId, payload) {
    if (useCloud(userId)) {
        let currentPayload = { ...payload, user_id: userId };
        for (let attempt = 0; attempt < 3; attempt++) {
            const { data, error } = await supabaseClient
                .from('yh_furniture')
                .insert([currentPayload])
                .select()
                .maybeSingle();
            if (!error) {
                return data ? { ...payload, ...data } : null;
            }
            if (/model_type|elevation_cm/i.test(error.message || '')) {
                currentPayload = stripOptionalFurnitureCols(currentPayload, error.message);
                continue;
            }
            throw error;
        }
    }
    const list = readLocal(userId, 'furniture');
    const item = {
        ...payload,
        id: Date.now() + Math.floor(Math.random() * 1000),
        user_id: userId || 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    list.unshift(item);
    writeLocal(userId, 'furniture', list);
    return item;
}

export async function createFurnitureBatch(userId, items) {
    if (useCloud(userId)) {
        let rows = items.map((it) => ({ ...it, user_id: userId }));
        for (let attempt = 0; attempt < 3; attempt++) {
            const { data, error } = await supabaseClient
                .from('yh_furniture')
                .insert(rows)
                .select();
            if (!error) return data || [];
            if (/model_type|elevation_cm/i.test(error.message || '')) {
                rows = rows.map((r) => stripOptionalFurnitureCols(r, error.message));
                continue;
            }
            throw error;
        }
    }
    const list = readLocal(userId, 'furniture');
    const now = Date.now();
    const created = items.map((it, idx) => ({
        ...it,
        id: now + idx,
        user_id: userId || 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    }));
    writeLocal(userId, 'furniture', [...created, ...list]);
    return created;
}

export async function updateFurniture(userId, id, patch) {
    if (useCloud(userId)) {
        let currentPatch = { ...patch };
        for (let attempt = 0; attempt < 3; attempt++) {
            const { data, error } = await supabaseClient
                .from('yh_furniture')
                .update(currentPatch)
                .eq('id', id)
                .eq('user_id', userId)
                .select()
                .maybeSingle();
            if (!error) {
                return data ? { ...patch, ...data } : null;
            }
            if (/model_type|elevation_cm/i.test(error.message || '')) {
                currentPatch = stripOptionalFurnitureCols(currentPatch, error.message);
                continue;
            }
            throw error;
        }
    }
    const list = readLocal(userId, 'furniture');
    const idx = list.findIndex((f) => String(f.id) === String(id));
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...patch, updated_at: new Date().toISOString() };
        writeLocal(userId, 'furniture', list);
        return list[idx];
    }
    return null;
}

export async function deleteFurniture(userId, id) {
    if (useCloud(userId)) {
        const { error } = await supabaseClient
            .from('yh_furniture')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
        if (error) throw error;
        return;
    }
    writeLocal(userId, 'furniture', readLocal(userId, 'furniture').filter((f) => String(f.id) !== String(id)));
}

// ============================================================================
// Rooms CRUD
// ============================================================================

export async function fetchRooms(userId, floorplanId) {
    if (!floorplanId) return [];
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_rooms')
            .select('*')
            .eq('floorplan_id', floorplanId)
            .order('id', { ascending: true });
        if (!error) return data || [];
        console.error('fetchRooms error:', error);
    }
    return readLocal(userId, 'rooms').filter((r) => String(r.floorplan_id) === String(floorplanId));
}

export async function createRoom(userId, payload) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_rooms')
            .insert([{ ...payload, user_id: userId }])
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'rooms');
    const item = {
        ...payload,
        id: Date.now() + Math.floor(Math.random() * 1000),
        user_id: userId || 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    list.push(item);
    writeLocal(userId, 'rooms', list);
    return item;
}

export async function updateRoom(userId, id, patch) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_rooms')
            .update(patch)
            .eq('id', id)
            .eq('user_id', userId)
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'rooms');
    const idx = list.findIndex((r) => String(r.id) === String(id));
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...patch, updated_at: new Date().toISOString() };
        writeLocal(userId, 'rooms', list);
        return list[idx];
    }
    return null;
}

export async function deleteRoom(userId, id) {
    if (useCloud(userId)) {
        const { error } = await supabaseClient
            .from('yh_rooms')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
        if (error) throw error;
        return;
    }
    writeLocal(userId, 'rooms', readLocal(userId, 'rooms').filter((r) => String(r.id) !== String(id)));
}

// ============================================================================
// Saved Layouts (History) CRUD
// ============================================================================

export async function fetchLayouts(userId, floorplanId = null) {
    if (useCloud(userId)) {
        let query = supabaseClient
            .from('yh_layouts')
            .select('*')
            .eq('user_id', userId)
            .order('updated_at', { ascending: false });
        if (floorplanId) {
            query = query.eq('floorplan_id', floorplanId);
        }
        const { data, error } = await query;
        if (!error) return data || [];
        console.error('fetchLayouts error:', error);
    }
    const all = readLocal(userId, 'layouts');
    return floorplanId
        ? all.filter((l) => String(l.floorplan_id) === String(floorplanId))
        : all;
}

export async function createLayout(userId, payload) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_layouts')
            .insert([{ ...payload, user_id: userId }])
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'layouts');
    const item = {
        ...payload,
        id: Date.now() + Math.floor(Math.random() * 1000),
        user_id: userId || 0,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    list.unshift(item);
    writeLocal(userId, 'layouts', list);
    return item;
}

export async function updateLayout(userId, id, patch) {
    if (useCloud(userId)) {
        const { data, error } = await supabaseClient
            .from('yh_layouts')
            .update(patch)
            .eq('id', id)
            .eq('user_id', userId)
            .select()
            .maybeSingle();
        if (error) throw error;
        return data;
    }
    const list = readLocal(userId, 'layouts');
    const idx = list.findIndex((l) => String(l.id) === String(id));
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...patch, updated_at: new Date().toISOString() };
        writeLocal(userId, 'layouts', list);
        return list[idx];
    }
    return null;
}

export async function deleteLayout(userId, id) {
    if (useCloud(userId)) {
        const { error } = await supabaseClient
            .from('yh_layouts')
            .delete()
            .eq('id', id)
            .eq('user_id', userId);
        if (error) throw error;
        return;
    }
    writeLocal(userId, 'layouts', readLocal(userId, 'layouts').filter((l) => String(l.id) !== String(id)));
}
