-- ============================================================================
-- ReadWell - Complete RLS Coverage Migration (badges, user_badges, quizzes)
-- Closes the remaining UNRESTRICTED tables surfaced in Supabase Table Editor.
-- ============================================================================

-- 1. public.badges (shared catalog: readable by all, writable only by service_role)
ALTER TABLE public.badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read badges catalog" ON public.badges;
CREATE POLICY "Anyone can read badges catalog" ON public.badges
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Service role can manage badges catalog" ON public.badges;
CREATE POLICY "Service role can manage badges catalog" ON public.badges
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 2. public.user_badges (strictly scoped to owning user or service_role)
ALTER TABLE public.user_badges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage own badges" ON public.user_badges;
CREATE POLICY "Users can manage own badges" ON public.user_badges
  FOR ALL
  USING (auth.uid() = user_id OR auth.role() = 'service_role')
  WITH CHECK (auth.uid() = user_id OR auth.role() = 'service_role');

-- 3. public.quizzes (scoped to owners of the parent segment's content or service_role)
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can manage quizzes for own contents" ON public.quizzes;
CREATE POLICY "Users can manage quizzes for own contents" ON public.quizzes
  FOR ALL
  USING (
    EXISTS (
      SELECT 1
      FROM public.segments s
      JOIN public.contents c ON c.id = s.content_id
      WHERE s.id = public.quizzes.segment_id
        AND c.owner_id = auth.uid()
    )
    OR auth.role() = 'service_role'
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.segments s
      JOIN public.contents c ON c.id = s.content_id
      WHERE s.id = public.quizzes.segment_id
        AND c.owner_id = auth.uid()
    )
    OR auth.role() = 'service_role'
  );
