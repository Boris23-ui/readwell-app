-- ============================================================================
-- ReadWell - Family Hub Schema (Parent <-> Kid Reading, Tokens, Messages, Rewards)
-- Backward-compatible migration: safe to run multiple times.
-- ============================================================================

-- 1. Backward-compatible role & family linkage columns on public.users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS account_role TEXT NOT NULL DEFAULT 'individual'
    CHECK (account_role IN ('individual', 'parent', 'kid'));

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS family_id TEXT;

-- 2. Reusable updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. Family Groups
CREATE TABLE IF NOT EXISTS public.family_groups (
  id TEXT PRIMARY KEY,
  parent_user_id TEXT NOT NULL,
  parent_name TEXT,
  invite_code TEXT UNIQUE NOT NULL,
  token_balance INT NOT NULL DEFAULT 25 CHECK (token_balance >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Family Kids (Kid Profiles)
CREATE TABLE IF NOT EXISTS public.family_kids (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  parent_user_id TEXT NOT NULL,
  kid_user_id TEXT,
  name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#CF6D4D',
  age_band TEXT NOT NULL DEFAULT 'kid',
  reading_level TEXT NOT NULL DEFAULT 'beginner',
  invite_code TEXT UNIQUE NOT NULL,
  token_balance INT NOT NULL DEFAULT 5 CHECK (token_balance >= 0),
  reward_stars INT NOT NULL DEFAULT 0,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  is_reading BOOLEAN NOT NULL DEFAULT FALSE,
  current_book_id TEXT,
  current_book_title TEXT,
  current_page INT,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Family Shared Books
CREATE TABLE IF NOT EXISTS public.family_shared_books (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  parent_user_id TEXT NOT NULL,
  kid_id TEXT NOT NULL REFERENCES public.family_kids(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  book_snapshot JSONB NOT NULL,
  tokens_allocated INT NOT NULL DEFAULT 1,
  reward_goal TEXT,
  reward_stars INT NOT NULL DEFAULT 10,
  progress_pct INT NOT NULL DEFAULT 0,
  last_quiz_score INT,
  completed_at TIMESTAMPTZ,
  reward_claimed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Family Messages
CREATE TABLE IF NOT EXISTS public.family_messages (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  kid_id TEXT NOT NULL REFERENCES public.family_kids(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('parent', 'kid')),
  sender_name TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text'
    CHECK (message_type IN ('text', 'reward', 'book_share', 'quiz_update')),
  body TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_by_parent BOOLEAN NOT NULL DEFAULT FALSE,
  read_by_kid BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Family Token Transactions
CREATE TABLE IF NOT EXISTS public.family_token_transactions (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  parent_user_id TEXT NOT NULL,
  kid_id TEXT,
  delta INT NOT NULL,
  tx_type TEXT NOT NULL
    CHECK (tx_type IN ('purchase', 'allocate_to_kid', 'book_unlock', 'quiz_spend', 'reward_bonus')),
  description TEXT,
  paypal_order_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Family Rewards
CREATE TABLE IF NOT EXISTS public.family_rewards (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  kid_id TEXT NOT NULL REFERENCES public.family_kids(id) ON DELETE CASCADE,
  parent_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  stars INT NOT NULL DEFAULT 10,
  bonus_tokens INT NOT NULL DEFAULT 0,
  book_title TEXT,
  quiz_score INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_users_family_id ON public.users(family_id);
CREATE INDEX IF NOT EXISTS idx_family_groups_parent ON public.family_groups(parent_user_id);
CREATE INDEX IF NOT EXISTS idx_family_groups_invite_code ON public.family_groups(invite_code);

CREATE INDEX IF NOT EXISTS idx_family_kids_family ON public.family_kids(family_id);
CREATE INDEX IF NOT EXISTS idx_family_kids_parent ON public.family_kids(parent_user_id);
CREATE INDEX IF NOT EXISTS idx_family_kids_kid_user ON public.family_kids(kid_user_id);
CREATE INDEX IF NOT EXISTS idx_family_kids_invite_code ON public.family_kids(invite_code);

CREATE INDEX IF NOT EXISTS idx_family_shared_books_family ON public.family_shared_books(family_id);
CREATE INDEX IF NOT EXISTS idx_family_shared_books_kid ON public.family_shared_books(kid_id);
CREATE INDEX IF NOT EXISTS idx_family_shared_books_parent ON public.family_shared_books(parent_user_id);
CREATE INDEX IF NOT EXISTS idx_family_shared_books_book ON public.family_shared_books(book_id);

CREATE INDEX IF NOT EXISTS idx_family_messages_family_created ON public.family_messages(family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_family_messages_kid_created ON public.family_messages(kid_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_family_token_tx_family_created ON public.family_token_transactions(family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_family_token_tx_parent ON public.family_token_transactions(parent_user_id);
CREATE INDEX IF NOT EXISTS idx_family_token_tx_paypal_order ON public.family_token_transactions(paypal_order_id);

CREATE INDEX IF NOT EXISTS idx_family_rewards_family_created ON public.family_rewards(family_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_family_rewards_kid ON public.family_rewards(kid_id);

-- ============================================================================
-- updated_at Triggers
-- ============================================================================
DROP TRIGGER IF EXISTS trg_family_groups_updated_at ON public.family_groups;
CREATE TRIGGER trg_family_groups_updated_at
  BEFORE UPDATE ON public.family_groups
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_family_kids_updated_at ON public.family_kids;
CREATE TRIGGER trg_family_kids_updated_at
  BEFORE UPDATE ON public.family_kids
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_family_shared_books_updated_at ON public.family_shared_books;
CREATE TRIGGER trg_family_shared_books_updated_at
  BEFORE UPDATE ON public.family_shared_books
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- Row Level Security (RLS)
-- Note: family_kids policies do NOT reference family_groups to avoid recursion.
-- ============================================================================
ALTER TABLE public.family_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_kids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_shared_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_token_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_rewards ENABLE ROW LEVEL SECURITY;

-- family_groups
DROP POLICY IF EXISTS "Service role manages family_groups" ON public.family_groups;
CREATE POLICY "Service role manages family_groups" ON public.family_groups
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents manage own family_groups" ON public.family_groups;
CREATE POLICY "Parents manage own family_groups" ON public.family_groups
  FOR ALL USING (parent_user_id = auth.uid()::text)
  WITH CHECK (parent_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids read own family_group" ON public.family_groups;
CREATE POLICY "Kids read own family_group" ON public.family_groups
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.family_id = public.family_groups.id
        AND k.kid_user_id = auth.uid()::text
    )
  );

-- family_kids
DROP POLICY IF EXISTS "Service role manages family_kids" ON public.family_kids;
CREATE POLICY "Service role manages family_kids" ON public.family_kids
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents manage own family_kids" ON public.family_kids;
CREATE POLICY "Parents manage own family_kids" ON public.family_kids
  FOR ALL USING (parent_user_id = auth.uid()::text)
  WITH CHECK (parent_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids read and update own profile" ON public.family_kids;
CREATE POLICY "Kids read and update own profile" ON public.family_kids
  FOR SELECT USING (kid_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids update own presence" ON public.family_kids;
CREATE POLICY "Kids update own presence" ON public.family_kids
  FOR UPDATE USING (kid_user_id = auth.uid()::text)
  WITH CHECK (kid_user_id = auth.uid()::text);

-- family_shared_books
DROP POLICY IF EXISTS "Service role manages family_shared_books" ON public.family_shared_books;
CREATE POLICY "Service role manages family_shared_books" ON public.family_shared_books
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents manage own family_shared_books" ON public.family_shared_books;
CREATE POLICY "Parents manage own family_shared_books" ON public.family_shared_books
  FOR ALL USING (parent_user_id = auth.uid()::text)
  WITH CHECK (parent_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids read own shared books" ON public.family_shared_books;
CREATE POLICY "Kids read own shared books" ON public.family_shared_books
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_shared_books.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "Kids update own shared book progress" ON public.family_shared_books;
CREATE POLICY "Kids update own shared book progress" ON public.family_shared_books
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_shared_books.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_shared_books.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  );

-- family_messages
DROP POLICY IF EXISTS "Service role manages family_messages" ON public.family_messages;
CREATE POLICY "Service role manages family_messages" ON public.family_messages
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents manage own family_messages" ON public.family_messages;
CREATE POLICY "Parents manage own family_messages" ON public.family_messages
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.family_groups g
      WHERE g.id = public.family_messages.family_id
        AND g.parent_user_id = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.family_groups g
      WHERE g.id = public.family_messages.family_id
        AND g.parent_user_id = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "Kids access own family_messages" ON public.family_messages;
CREATE POLICY "Kids access own family_messages" ON public.family_messages
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_messages.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_messages.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  );

-- family_token_transactions
DROP POLICY IF EXISTS "Service role manages family_token_transactions" ON public.family_token_transactions;
CREATE POLICY "Service role manages family_token_transactions" ON public.family_token_transactions
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents read own family_token_transactions" ON public.family_token_transactions;
CREATE POLICY "Parents read own family_token_transactions" ON public.family_token_transactions
  FOR SELECT USING (parent_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids read own family_token_transactions" ON public.family_token_transactions;
CREATE POLICY "Kids read own family_token_transactions" ON public.family_token_transactions
  FOR SELECT USING (
    kid_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_token_transactions.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  );

-- family_rewards
DROP POLICY IF EXISTS "Service role manages family_rewards" ON public.family_rewards;
CREATE POLICY "Service role manages family_rewards" ON public.family_rewards
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Parents manage own family_rewards" ON public.family_rewards;
CREATE POLICY "Parents manage own family_rewards" ON public.family_rewards
  FOR ALL USING (parent_user_id = auth.uid()::text)
  WITH CHECK (parent_user_id = auth.uid()::text);

DROP POLICY IF EXISTS "Kids read own family_rewards" ON public.family_rewards;
CREATE POLICY "Kids read own family_rewards" ON public.family_rewards
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.family_kids k
      WHERE k.id = public.family_rewards.kid_id
        AND k.kid_user_id = auth.uid()::text
    )
  );

-- ============================================================================
-- Realtime publication (safe if publication is absent or already added)
-- ============================================================================
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_groups;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_kids;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_shared_books;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_messages;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_token_transactions;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_rewards;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;
