-- ============================================================================
-- FiveNest Design Studio — Supabase Storage Inspection & Safe Cleanup Script
-- Run this in Supabase Dashboard -> SQL Editor to reclaim space in
-- public.plugin_usage_logs WITHOUT losing active orders, sizes, or settings.
-- ============================================================================

-- 1. DIAGNOSTIC (Optional): See which feature/portal is using the 562 MB
SELECT
  plugin_type,
  COUNT(*) AS total_rows,
  ROUND(SUM(pg_column_size(details)) / 1024.0 / 1024.0, 2) AS payload_mb,
  MAX(created_at) AS newest_row
FROM public.plugin_usage_logs
GROUP BY plugin_type
ORDER BY payload_mb DESC NULLS LAST;

-- 2. SAFE CLEANUP (Run lines below to delete ONLY duplicate snapshots & expired logs)
BEGIN;

-- A. For single-snapshot state tables (orders, sizes, company_profile, presets):
--    Keep strictly the 1 newest row per user_id, delete all older duplicate snapshots.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id, plugin_type
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM public.plugin_usage_logs
  WHERE plugin_type IN ('order_definitions', 'size_editor_data', 'company_profile', 'design_presets')
)
DELETE FROM public.plugin_usage_logs p
USING ranked r
WHERE p.id = r.id
  AND r.rn > 1;

-- B. Remove expired design_presets older than 3 days (3-day preset expiry policy)
DELETE FROM public.plugin_usage_logs
WHERE plugin_type = 'design_presets'
  AND created_at < now() - interval '3 days';

-- C. Keep only the 1 newest trial_claim row per email
WITH ranked_trials AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY LOWER(COALESCE(details->>'userEmail', user_id::text, id::text))
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM public.plugin_usage_logs
  WHERE plugin_type = 'trial_claim'
)
DELETE FROM public.plugin_usage_logs p
USING ranked_trials r
WHERE p.id = r.id
  AND r.rn > 1;

-- D. Remove settled export_hold verification logs older than 7 days
--    (Permanent financial records remain safely in public.credit_transactions)
DELETE FROM public.plugin_usage_logs
WHERE plugin_type = 'export_hold'
  AND action IN ('completed', 'refunded')
  AND created_at < now() - interval '7 days';

-- E. Keep latest 300 export_tracker logs (and purge anything older than 30 days)
WITH ranked_exports AS (
  SELECT
    id,
    created_at,
    ROW_NUMBER() OVER (ORDER BY created_at DESC, id DESC) AS rn
  FROM public.plugin_usage_logs
  WHERE plugin_type = 'export_tracker'
)
DELETE FROM public.plugin_usage_logs p
USING ranked_exports r
WHERE p.id = r.id
  AND r.rn > 300
  AND r.created_at < now() - interval '30 days';

COMMIT;

-- 3. RECLAIM PHYSICAL DISK IMMEDIATELY (Must run outside transaction block!)
--    Select ONLY the line below and click "Run" if SQL Editor complains about VACUUM inside multi-statement.
VACUUM FULL public.plugin_usage_logs;
