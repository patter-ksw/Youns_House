-- ============================================================================
-- Youns House (윤이네 집 가구 배치 스튜디오) - Supabase PostgreSQL Schema
-- ============================================================================
-- 기존 Youns_PG의 사용자 테이블(tr_users)과 연동하여 동일한 ID/PW 로그인을 사용합니다.
-- Supabase Dashboard > SQL Editor 에서 이 파일 전체를 복사하여 한 번 실행하세요.
-- ============================================================================

-- 0. 기존 tr_users 테이블 보장 (Youns_PG와 공유)
CREATE TABLE IF NOT EXISTS public.tr_users (
    id BIGSERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    nickname TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. 업로드된 도면 (Floorplans)
CREATE TABLE IF NOT EXISTS public.yh_floorplans (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.tr_users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    image_url TEXT NOT NULL,
    image_width INTEGER NOT NULL CHECK (image_width > 0),
    image_height INTEGER NOT NULL CHECK (image_height > 0),
    px_per_cm DOUBLE PRECISION NOT NULL DEFAULT 2.0 CHECK (px_per_cm > 0),
    is_calibrated BOOLEAN NOT NULL DEFAULT FALSE,
    calibration_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 사용자 등록 가구 카탈로그 (단위: cm)
CREATE TABLE IF NOT EXISTS public.yh_furniture (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES public.tr_users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '기타',
    width_cm DOUBLE PRECISION NOT NULL CHECK (width_cm > 0),
    depth_cm DOUBLE PRECISION NOT NULL CHECK (depth_cm > 0),
    height_cm DOUBLE PRECISION NOT NULL CHECK (height_cm > 0),
    color TEXT NOT NULL DEFAULT '#7c4dff',
    image_url TEXT,
    model_type TEXT NOT NULL DEFAULT 'auto',
    elevation_cm DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (elevation_cm >= 0),
    memo TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 기존 테이블 업그레이드용 (이미 생성된 경우 컬럼만 안전하게 추가)
ALTER TABLE public.yh_furniture ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.yh_furniture ADD COLUMN IF NOT EXISTS model_type TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE public.yh_furniture ADD COLUMN IF NOT EXISTS elevation_cm DOUBLE PRECISION NOT NULL DEFAULT 0;

-- 3. 도면 내 공간 영역 (Rooms)
CREATE TABLE IF NOT EXISTS public.yh_rooms (
    id BIGSERIAL PRIMARY KEY,
    floorplan_id BIGINT NOT NULL REFERENCES public.yh_floorplans(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.tr_users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    x_px DOUBLE PRECISION NOT NULL,
    y_px DOUBLE PRECISION NOT NULL,
    width_px DOUBLE PRECISION NOT NULL CHECK (width_px > 0),
    height_px DOUBLE PRECISION NOT NULL CHECK (height_px > 0),
    color TEXT NOT NULL DEFAULT '#7c4dff',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 배치 기록 / 저장된 시안 (Saved Layouts)
CREATE TABLE IF NOT EXISTS public.yh_layouts (
    id BIGSERIAL PRIMARY KEY,
    floorplan_id BIGINT NOT NULL REFERENCES public.yh_floorplans(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES public.tr_users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    rooms_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. 성능 최적화 인덱스 (FK 및 조회 필터 기준)
CREATE INDEX IF NOT EXISTS idx_yh_floorplans_user_updated
    ON public.yh_floorplans (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_yh_furniture_user_created
    ON public.yh_furniture (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_yh_rooms_floorplan
    ON public.yh_rooms (floorplan_id, id ASC);

CREATE INDEX IF NOT EXISTS idx_yh_rooms_user
    ON public.yh_rooms (user_id);

CREATE INDEX IF NOT EXISTS idx_yh_layouts_user_floorplan_updated
    ON public.yh_layouts (user_id, floorplan_id, updated_at DESC);

-- 6. updated_at 자동 갱신 트리거
CREATE OR REPLACE FUNCTION public.yh_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_yh_floorplans_updated_at ON public.yh_floorplans;
CREATE TRIGGER trg_yh_floorplans_updated_at
    BEFORE UPDATE ON public.yh_floorplans
    FOR EACH ROW EXECUTE FUNCTION public.yh_set_updated_at();

DROP TRIGGER IF EXISTS trg_yh_furniture_updated_at ON public.yh_furniture;
CREATE TRIGGER trg_yh_furniture_updated_at
    BEFORE UPDATE ON public.yh_furniture
    FOR EACH ROW EXECUTE FUNCTION public.yh_set_updated_at();

DROP TRIGGER IF EXISTS trg_yh_rooms_updated_at ON public.yh_rooms;
CREATE TRIGGER trg_yh_rooms_updated_at
    BEFORE UPDATE ON public.yh_rooms
    FOR EACH ROW EXECUTE FUNCTION public.yh_set_updated_at();

DROP TRIGGER IF EXISTS trg_yh_layouts_updated_at ON public.yh_layouts;
CREATE TRIGGER trg_yh_layouts_updated_at
    BEFORE UPDATE ON public.yh_layouts
    FOR EACH ROW EXECUTE FUNCTION public.yh_set_updated_at();

-- 7. Data API 접근 권한 및 RLS 설정
--    (Youns_PG의 커스텀 tr_users 테이블 기반 인증 구조와 동일하게 동작)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.yh_floorplans,
    public.yh_furniture,
    public.yh_rooms,
    public.yh_layouts
TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER TABLE public.yh_floorplans DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.yh_furniture DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.yh_rooms DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.yh_layouts DISABLE ROW LEVEL SECURITY;

-- 8. Supabase Storage 버킷 생성 (도면 이미지 저장용)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'yh-floorplans',
    'yh-floorplans',
    TRUE,
    10485760,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO NOTHING;

-- Storage 객체 접근 정책 (도면 이미지 업로드/조회/덮어쓰기/삭제 허용)
DROP POLICY IF EXISTS "yh_floorplans_public_select" ON storage.objects;
CREATE POLICY "yh_floorplans_public_select"
    ON storage.objects FOR SELECT
    TO anon, authenticated
    USING (bucket_id = 'yh-floorplans');

DROP POLICY IF EXISTS "yh_floorplans_public_insert" ON storage.objects;
CREATE POLICY "yh_floorplans_public_insert"
    ON storage.objects FOR INSERT
    TO anon, authenticated
    WITH CHECK (bucket_id = 'yh-floorplans');

DROP POLICY IF EXISTS "yh_floorplans_public_update" ON storage.objects;
CREATE POLICY "yh_floorplans_public_update"
    ON storage.objects FOR UPDATE
    TO anon, authenticated
    USING (bucket_id = 'yh-floorplans')
    WITH CHECK (bucket_id = 'yh-floorplans');

DROP POLICY IF EXISTS "yh_floorplans_public_delete" ON storage.objects;
CREATE POLICY "yh_floorplans_public_delete"
    ON storage.objects FOR DELETE
    TO anon, authenticated
    USING (bucket_id = 'yh-floorplans');
