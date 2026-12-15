-- ============================================================================
-- ReadWell - Seed Badges Catalog
-- Populates public.badges with the 8 client-defined ReadWell achievements so
-- public.user_badges foreign-key inserts succeed cleanly across all devices.
-- ============================================================================

INSERT INTO public.badges (id, key, name, description, criteria)
VALUES
  ('first-book', 'first-book', 'First Chapter', 'Finished your first book', '{"booksFinished": 1}'::jsonb),
  ('streak-7', 'streak-7', '7-Day Flame', '7 days reading in a row', '{"streakDays": 7}'::jsonb),
  ('streak-30', 'streak-30', 'Month Strong', '30 days reading in a row', '{"streakDays": 30}'::jsonb),
  ('perfect-quiz', 'perfect-quiz', 'Perfect Score', 'Scored 5/5 on a quiz', '{"perfectQuiz": true}'::jsonb),
  ('night-owl', 'night-owl', 'Night Owl', 'Read after 10pm', '{"hourGte": 22}'::jsonb),
  ('early-bird', 'early-bird', 'Early Bird', 'Read before 7am', '{"hourLt": 7}'::jsonb),
  ('comeback', 'comeback', 'Comeback', 'Returned after 7+ days away', '{"daysAwayGte": 7}'::jsonb),
  ('bookworm', 'bookworm', 'Bookworm', 'Read 100+ minutes total', '{"totalMinutesGte": 100}'::jsonb)
ON CONFLICT (id) DO UPDATE SET
  key = EXCLUDED.key,
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  criteria = EXCLUDED.criteria;
