-- ============================================================================
-- ReadWell - Cloud Sync Completeness & Auth RLS Hardening Migration
-- 1. Adds missing FOR INSERT RLS policy on public.users
-- 2. Auto-provisions public.users row on auth.users signup (prevents FK 23503)
-- 3. Adds full cross-device paragraphs, bookmarks, highlights & pages sync
-- ============================================================================

-- 1. Allow authenticated users to insert their own public.users row
DROP POLICY IF EXISTS "Users can insert own profile" ON public.users;
CREATE POLICY "Users can insert own profile" ON public.users
  FOR INSERT WITH CHECK (auth.uid() = id);

-- 2. Auto-create public.users row whenever a new auth.users account is created
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.users (id, email, display_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, NEW.id::text || '@readwell.app'),
    COALESCE(
      NEW.raw_user_meta_data->>'display_name',
      NEW.raw_user_meta_data->>'full_name',
      NEW.raw_user_meta_data->>'name',
      split_part(COALESCE(NEW.email, 'Reader'), '@', 1)
    )
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- Backfill any existing auth.users rows that lack a public.users record
INSERT INTO public.users (id, email, display_name)
SELECT
  id,
  COALESCE(email, id::text || '@readwell.app'),
  COALESCE(
    raw_user_meta_data->>'display_name',
    raw_user_meta_data->>'full_name',
    raw_user_meta_data->>'name',
    split_part(COALESCE(email, 'Reader'), '@', 1)
  )
FROM auth.users
ON CONFLICT (id) DO NOTHING;

-- 3. Full cross-device paragraphs, bookmarks, highlights & PDF page metadata
ALTER TABLE public.segments
  ADD COLUMN IF NOT EXISTS paragraphs JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.contents
  ADD COLUMN IF NOT EXISTS bookmarks JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS pages JSONB;

ALTER TABLE public.segments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own segments" ON public.segments;
CREATE POLICY "Users can manage own segments" ON public.segments
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.contents c
      WHERE c.id = public.segments.content_id AND c.owner_id = auth.uid()
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.contents c
      WHERE c.id = public.segments.content_id AND c.owner_id = auth.uid()
    )
    OR auth.role() = 'service_role'
  );
