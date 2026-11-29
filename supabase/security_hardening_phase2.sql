-- ============================================================================
-- FiveNest Design Studio — Phase 2 Supabase Security & Cross-Device Hardening
-- Run this idempotent script in Supabase Dashboard -> SQL Editor
-- Exclusive Owner: fivenest.india@gmail.com
-- ============================================================================

-- 1. Helper function: verify authenticated JWT belongs strictly to owner
CREATE OR REPLACE FUNCTION public.is_fivenest_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))) = 'fivenest.india@gmail.com';
$$;

-- 2. Ensure core & new cross-device tables exist
CREATE TABLE IF NOT EXISTS public.company_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  profile jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text NOT NULL,
  action text NOT NULL,
  target text,
  details jsonb DEFAULT '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);

-- 3. Enable Row Level Security (RLS) on ALL sensitive tables
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.wallet ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.credit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.plugin_usage_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- 4. PROFILES RLS: Users can only read/update their own profile
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_fivenest_owner());

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 5. WALLET RLS: Strictly READ-ONLY for clients (mutated ONLY by service_role or SECURITY DEFINER RPC)
DROP POLICY IF EXISTS "wallet_select_own" ON public.wallet;
DROP POLICY IF EXISTS "wallet_insert_own" ON public.wallet;
DROP POLICY IF EXISTS "wallet_update_own" ON public.wallet;
DROP POLICY IF EXISTS "wallet_upsert_own" ON public.wallet;
DROP POLICY IF EXISTS "Users can view own wallet" ON public.wallet;
DROP POLICY IF EXISTS "Users can update own wallet" ON public.wallet;

CREATE POLICY "wallet_select_own" ON public.wallet
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_fivenest_owner());

REVOKE INSERT, UPDATE, DELETE ON public.wallet FROM anon, authenticated;

-- 6. WALLET_TRANSACTIONS & CREDIT_TRANSACTIONS RLS: Strictly READ-ONLY for clients
DROP POLICY IF EXISTS "wallet_tx_select_own" ON public.wallet_transactions;
DROP POLICY IF EXISTS "wallet_tx_insert_own" ON public.wallet_transactions;
CREATE POLICY "wallet_tx_select_own" ON public.wallet_transactions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_fivenest_owner());
REVOKE INSERT, UPDATE, DELETE ON public.wallet_transactions FROM anon, authenticated;

DROP POLICY IF EXISTS "credit_tx_select_own" ON public.credit_transactions;
DROP POLICY IF EXISTS "credit_tx_insert_own" ON public.credit_transactions;
DROP POLICY IF EXISTS "Users can view own transactions" ON public.credit_transactions;
DROP POLICY IF EXISTS "Users can insert own transactions" ON public.credit_transactions;
CREATE POLICY "credit_tx_select_own" ON public.credit_transactions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_fivenest_owner());
REVOKE INSERT, UPDATE, DELETE ON public.credit_transactions FROM anon, authenticated;

-- 7. PLUGIN_USAGE_LOGS RLS: Strictly scoped to own user_id (except owner read/export stats)
DROP POLICY IF EXISTS "plugin_logs_select_own" ON public.plugin_usage_logs;
DROP POLICY IF EXISTS "plugin_logs_insert_own" ON public.plugin_usage_logs;
DROP POLICY IF EXISTS "plugin_logs_update_own" ON public.plugin_usage_logs;

CREATE POLICY "plugin_logs_select_own" ON public.plugin_usage_logs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_fivenest_owner());

CREATE POLICY "plugin_logs_insert_own" ON public.plugin_usage_logs
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "plugin_logs_update_own" ON public.plugin_usage_logs
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 8. COMPANY_PROFILES RLS: Strictly scoped to authenticated user's own user_id
DROP POLICY IF EXISTS "company_profiles_select_own" ON public.company_profiles;
DROP POLICY IF EXISTS "company_profiles_upsert_own" ON public.company_profiles;
DROP POLICY IF EXISTS "company_profiles_update_own" ON public.company_profiles;

CREATE POLICY "company_profiles_select_own" ON public.company_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "company_profiles_upsert_own" ON public.company_profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "company_profiles_update_own" ON public.company_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 9. ADMIN_AUDIT_LOGS RLS: Readable ONLY by fivenest.india@gmail.com; writable ONLY by service_role
DROP POLICY IF EXISTS "admin_audit_owner_select" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_owner_select" ON public.admin_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_fivenest_owner());

REVOKE INSERT, UPDATE, DELETE ON public.admin_audit_logs FROM anon, authenticated;

-- 10. Atomic Wallet Credit Deduction RPC (prevents race conditions & negative balances)
CREATE OR REPLACE FUNCTION public.deduct_export_credits(
  amount_to_deduct numeric,
  export_desc text DEFAULT 'Web Studio Export'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_current_bal numeric;
  v_new_bal numeric;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF amount_to_deduct IS NULL OR amount_to_deduct <= 0 THEN
    RAISE EXCEPTION 'Deduction amount must be positive';
  END IF;

  -- Lock wallet row to prevent concurrent race-condition double spending
  SELECT balance INTO v_current_bal
  FROM public.wallet
  WHERE user_id = v_user_id
  FOR UPDATE;

  IF v_current_bal IS NULL OR v_current_bal < amount_to_deduct THEN
    RETURN false;
  END IF;

  v_new_bal := ROUND((v_current_bal - amount_to_deduct)::numeric, 2);

  UPDATE public.wallet
  SET balance = v_new_bal,
      updated_at = now()
  WHERE user_id = v_user_id;

  INSERT INTO public.credit_transactions (user_id, amount, transaction_type, description, created_at)
  VALUES (v_user_id, ROUND(amount_to_deduct::numeric, 2), 'export_debit', COALESCE(export_desc, 'Web Studio Export'), now());

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_export_credits(numeric, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.deduct_export_credits(numeric, text) TO authenticated;
