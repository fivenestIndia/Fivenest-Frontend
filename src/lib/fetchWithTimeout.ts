import { supabase } from './supabaseClient';

/**
 * Wraps fetch() with an AbortController timeout so slow or sleeping APIs
 * never hang the client indefinitely.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const existingSignal = init.signal;

  if (existingSignal) {
    if (existingSignal.aborted) {
      controller.abort();
    } else {
      existingSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Upserts a single latest row per (user_id, plugin_type) in plugin_usage_logs
 * instead of appending unbounded duplicate snapshot rows on every save.
 */
export async function upsertClientPluginLog(
  userId: string,
  pluginType: string,
  action: string,
  details: unknown
): Promise<boolean> {
  try {
    const { data: existing, error: selErr } = await supabase
      .from('plugin_usage_logs')
      .select('id')
      .eq('user_id', userId)
      .eq('plugin_type', pluginType)
      .order('created_at', { ascending: false })
      .limit(1);

    if (!selErr && Array.isArray(existing) && existing.length > 0 && existing[0]?.id) {
      const { error: updErr } = await supabase
        .from('plugin_usage_logs')
        .update({
          action,
          details,
          created_at: new Date().toISOString(),
        })
        .eq('id', existing[0].id);

      if (!updErr) return true;
    }

    const { error: insErr } = await supabase
      .from('plugin_usage_logs')
      .insert({
        user_id: userId,
        plugin_type: pluginType,
        action,
        details,
      });

    return !insErr;
  } catch {
    return false;
  }
}
