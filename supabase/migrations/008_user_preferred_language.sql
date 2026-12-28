-- Backward-compatible migration: persist each user's preferred app language.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS preferred_language TEXT DEFAULT 'en';
