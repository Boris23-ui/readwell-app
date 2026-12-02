-- ============================================================================
-- ReadWell - Supabase Billing, Subscriptions, Webhooks & Quota Schema
-- ============================================================================

-- 1. User Subscriptions (Authoritative server-side source of truth for Free vs Pro)
CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'paypal' CHECK (provider IN ('paypal')),
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'pro')),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (
    status IN ('inactive', 'approval_pending', 'active', 'cancelled', 'suspended', 'expired', 'past_due')
  ),
  billing_cycle TEXT CHECK (billing_cycle IN ('monthly', 'annual')),
  paypal_plan_id TEXT,
  paypal_subscription_id TEXT UNIQUE,
  paypal_order_id TEXT UNIQUE,
  paypal_payer_id TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Billing Webhook Events (Idempotency & audit log)
CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  user_id TEXT,
  status TEXT NOT NULL DEFAULT 'processed' CHECK (
    status IN ('received', 'processed', 'ignored', 'failed')
  ),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

-- 3. Usage Counters (Daily AI/extract quotas + monthly extension saves)
-- id is formatted as `${userId}:${periodType}:${periodKey}` for deterministic upserts.
CREATE TABLE IF NOT EXISTS public.usage_counters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  period_key TEXT NOT NULL, -- 'YYYY-MM-DD' for daily, 'month:YYYY-MM' for monthly
  period_type TEXT NOT NULL DEFAULT 'daily' CHECK (period_type IN ('daily', 'monthly')),
  quizzes_generated INTEGER NOT NULL DEFAULT 0 CHECK (quizzes_generated >= 0),
  coach_messages INTEGER NOT NULL DEFAULT 0 CHECK (coach_messages >= 0),
  simplifications INTEGER NOT NULL DEFAULT 0 CHECK (simplifications >= 0),
  extracts INTEGER NOT NULL DEFAULT 0 CHECK (extracts >= 0),
  extension_saves INTEGER NOT NULL DEFAULT 0 CHECK (extension_saves >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, period_key)
);

-- 4. Cached tier columns on public.users (kept in sync by trigger; read-only convenience)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS subscription_tier TEXT NOT NULL DEFAULT 'free'
    CHECK (subscription_tier IN ('free', 'pro')),
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'inactive';

-- Indices
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user ON public.user_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_paypal_sub ON public.user_subscriptions(paypal_subscription_id);
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_paypal_order ON public.user_subscriptions(paypal_order_id);
CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_type ON public.billing_webhook_events(event_type, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_user ON public.billing_webhook_events(user_id);
CREATE INDEX IF NOT EXISTS idx_usage_counters_user_period ON public.usage_counters(user_id, period_type, period_key);

-- Updated-at trigger helper
CREATE OR REPLACE FUNCTION public.set_billing_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_user_subscriptions_updated_at ON public.user_subscriptions;
CREATE TRIGGER trg_user_subscriptions_updated_at
  BEFORE UPDATE ON public.user_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_billing_updated_at();

DROP TRIGGER IF EXISTS trg_usage_counters_updated_at ON public.usage_counters;
CREATE TRIGGER trg_usage_counters_updated_at
  BEFORE UPDATE ON public.usage_counters
  FOR EACH ROW
  EXECUTE FUNCTION public.set_billing_updated_at();

-- User tier sync trigger (updates public.users when user_id is a valid UUID matching an existing user row)
CREATE OR REPLACE FUNCTION public.sync_user_subscription_tier()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    UPDATE public.users
    SET
      subscription_tier = NEW.tier,
      subscription_status = NEW.status,
      updated_at = NOW()
    WHERE id = NEW.user_id::uuid;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_sync_user_subscription_tier ON public.user_subscriptions;
CREATE TRIGGER trg_sync_user_subscription_tier
  AFTER INSERT OR UPDATE OF tier, status ON public.user_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_user_subscription_tier();

-- Row Level Security (RLS)
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;

-- End users may read their own subscription/usage, NEVER insert/update/delete directly
DROP POLICY IF EXISTS "Users can read own subscription" ON public.user_subscriptions;
CREATE POLICY "Users can read own subscription" ON public.user_subscriptions
  FOR SELECT USING (auth.uid()::text = user_id OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages subscriptions" ON public.user_subscriptions;
CREATE POLICY "Service role manages subscriptions" ON public.user_subscriptions
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages webhook events" ON public.billing_webhook_events;
CREATE POLICY "Service role manages webhook events" ON public.billing_webhook_events
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Users can read own usage counters" ON public.usage_counters;
CREATE POLICY "Users can read own usage counters" ON public.usage_counters
  FOR SELECT USING (auth.uid()::text = user_id OR auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role manages usage counters" ON public.usage_counters;
CREATE POLICY "Service role manages usage counters" ON public.usage_counters
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
