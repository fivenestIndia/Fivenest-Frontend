// ─── Size Editor Cloud Sync Service (Supabase) ───────────────────────────────
// Stores and synchronizes Size Editor Data (Factory sizing matrix, calibrated
// measurements, collar dimensions, and sizing presets) into the Supabase database.
// Size Editor Data changes infrequently, so persisting it in Supabase guarantees
// the factory sizing matrix is preserved across all devices without losing customizations.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from './supabaseClient';
import { fetchWithTimeout, upsertClientPluginLog } from './fetchWithTimeout';
import { defaultSizes, DEFAULT_SIZE_AGE_MAP, DEFAULT_COLLAR_EXPORT_SIZES, type SizeDatabase, type CollarExportDimensions } from '../components/studio/sizesDb';
import { getActiveUserContext } from './orderSyncService';

async function getAuthToken(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

const BACKEND_BASE = 'https://fivenest-backend.onrender.com';
const LOCAL_UPDATED_AT_KEY = 'fivenest_sizes_updated_at';
const LOCAL_DELETED_PRESETS_KEY = 'fivenest_deleted_size_presets';
let saveTimer: any = null;

export interface SizeEditorData {
  sizeDB: SizeDatabase;
  savedPresets: Record<string, SizeDatabase>;
  activePreset: string;
  ageMap: Record<string, string>;
  collarSizes: CollarExportDimensions;
  centerMarks?: boolean;
  sizeWatermarks?: boolean;
  updatedAt?: string;
  deletedPresets?: Record<string, string>;
}

export function stampLocalSizesUpdatedAt(iso = new Date().toISOString()): string {
  try {
    localStorage.setItem(LOCAL_UPDATED_AT_KEY, iso);
  } catch {}
  return iso;
}

export function recordLocalDeletedSizePreset(name: string): Record<string, string> {
  let map: Record<string, string> = {};
  try {
    map = JSON.parse(localStorage.getItem(LOCAL_DELETED_PRESETS_KEY) || '{}') || {};
  } catch {}
  map[name] = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(map));
  } catch {}
  return map;
}

export function clearLocalDeletedSizePreset(name: string): Record<string, string> {
  let map: Record<string, string> = {};
  try {
    map = JSON.parse(localStorage.getItem(LOCAL_DELETED_PRESETS_KEY) || '{}') || {};
    if (map[name]) {
      delete map[name];
      localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(map));
    }
  } catch {}
  return map;
}

export function getLocalSizesDataSnapshot(): Partial<SizeEditorData> | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const rawDb = localStorage.getItem('teedex_size_database') || localStorage.getItem('fivenest_size_db');
    const rawPresets = localStorage.getItem('fivenest_size_presets');
    const activePreset = localStorage.getItem('fivenest_active_size_preset') || 'Default Size';
    const rawAge = localStorage.getItem('fivenest_size_age_map');
    const rawCollar = localStorage.getItem('fivenest_collar_export_sizes');
    const updatedAt = localStorage.getItem(LOCAL_UPDATED_AT_KEY) || undefined;
    const rawDeleted = localStorage.getItem(LOCAL_DELETED_PRESETS_KEY);

    return {
      ...(rawDb ? { sizeDB: JSON.parse(rawDb) } : {}),
      savedPresets: rawPresets ? JSON.parse(rawPresets) : {},
      activePreset,
      ...(rawAge ? { ageMap: JSON.parse(rawAge) } : {}),
      ...(rawCollar ? { collarSizes: JSON.parse(rawCollar) } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      ...(rawDeleted ? { deletedPresets: JSON.parse(rawDeleted) } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Merges local and remote SizeEditorData safely so locally saved presets
 * are never overwritten by an older cloud snapshot.
 */
export function mergeSizesData(
  local: Partial<SizeEditorData> | null | undefined,
  remote: SizeEditorData | null | undefined
): SizeEditorData | null {
  if (!remote && !local) return null;
  if (!remote) return local as SizeEditorData;
  if (!local) return remote;

  const localTs = Date.parse(local.updatedAt || '') || 0;
  const remoteTs = Date.parse(remote.updatedAt || '') || 0;
  const preferLocal = localTs > remoteTs;

  const mergedDeleted: Record<string, string> = {
    ...(remote.deletedPresets || {}),
    ...(local.deletedPresets || {}),
  };

  // Merge savedPresets from both sides, respecting explicit newer deletions
  const mergedPresets: Record<string, SizeDatabase> = {};
  const remotePresets = remote.savedPresets || {};
  const localPresets = local.savedPresets || {};

  for (const [k, v] of Object.entries(remotePresets)) {
    const delTs = Date.parse(mergedDeleted[k] || '') || 0;
    if (delTs > remoteTs) continue;
    mergedPresets[k] = v;
  }
  for (const [k, v] of Object.entries(localPresets)) {
    const delTs = Date.parse(mergedDeleted[k] || '') || 0;
    if (delTs > localTs) continue;
    if (preferLocal || !mergedPresets[k]) {
      mergedPresets[k] = v;
    }
  }

  return {
    sizeDB: (preferLocal && local.sizeDB) ? local.sizeDB : (remote.sizeDB || local.sizeDB || defaultSizes),
    savedPresets: mergedPresets,
    activePreset: (preferLocal && local.activePreset) ? local.activePreset : (remote.activePreset || local.activePreset || 'Default Size'),
    ageMap: (preferLocal && local.ageMap) ? local.ageMap : (remote.ageMap || local.ageMap || DEFAULT_SIZE_AGE_MAP),
    collarSizes: (preferLocal && local.collarSizes) ? local.collarSizes : (remote.collarSizes || local.collarSizes || DEFAULT_COLLAR_EXPORT_SIZES),
    centerMarks: preferLocal && local.centerMarks !== undefined ? local.centerMarks : (remote.centerMarks ?? local.centerMarks),
    sizeWatermarks: preferLocal && local.sizeWatermarks !== undefined ? local.sizeWatermarks : (remote.sizeWatermarks ?? local.sizeWatermarks),
    updatedAt: new Date(Math.max(localTs, remoteTs) || Date.now()).toISOString(),
    deletedPresets: mergedDeleted,
  };
}

/**
 * Fetch latest Size Editor Data from Supabase database
 */
export async function fetchCloudSizesData(): Promise<SizeEditorData | null> {
  const user = await getActiveUserContext();
  if (!user || (!user.userId && !user.email)) {
    return null;
  }

  const localSnap = getLocalSizesDataSnapshot();
  const reconcile = (cloudData: SizeEditorData): SizeEditorData => {
    const merged = mergeSizesData(localSnap, cloudData) || cloudData;
    syncToLocalStorage(merged);

    // If local had newer edits or extra presets not yet in cloud, push back to cloud cleanly
    const localCount = Object.keys(localSnap?.savedPresets || {}).length;
    const cloudCount = Object.keys(cloudData.savedPresets || {}).length;
    const mergedCount = Object.keys(merged.savedPresets || {}).length;
    const localTs = Date.parse(localSnap?.updatedAt || '') || 0;
    const cloudTs = Date.parse(cloudData.updatedAt || '') || 0;
    if (mergedCount > cloudCount || (localTs > cloudTs && localCount > 0)) {
      queueCloudSizesSave(merged);
    }
    return merged;
  };

  // Strategy 1: Direct Supabase query to plugin_usage_logs
  if (user.userId) {
    try {
      const { data, error } = await supabase
        .from('plugin_usage_logs')
        .select('details, created_at')
        .eq('user_id', user.userId)
        .eq('plugin_type', 'size_editor_data')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0]?.details) {
        const cloudData = data[0].details as SizeEditorData;
        if (!cloudData.updatedAt && data[0].created_at) {
          cloudData.updatedAt = data[0].created_at;
        }
        return reconcile(cloudData);
      }
    } catch (err) {
      console.warn('Direct Supabase sizes fetch warning:', err);
    }
  }

  // Strategy 2: Backend sizes API (queries Supabase via service role admin key)
  try {
    const params = new URLSearchParams();
    if (user.userId) params.set('userId', user.userId);
    if (user.email) params.set('email', user.email);

    const token = await getAuthToken();
    const res = await fetchWithTimeout(`${BACKEND_BASE}/api/sizes/store?${params.toString()}`, {
      headers: {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }
    }, 12000);
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.sizesData) {
        return reconcile(json.sizesData as SizeEditorData);
      }
    }
  } catch (err) {
    console.warn('Backend sizes fetch warning:', err);
  }

  return null;
}

/**
 * Save Size Editor Data to Supabase database
 */
export async function saveCloudSizesData(data: SizeEditorData): Promise<boolean> {
  const payload: SizeEditorData = {
    ...data,
    updatedAt: data.updatedAt || new Date().toISOString(),
  };

  const user = await getActiveUserContext();
  if (!user || (!user.userId && !user.email)) {
    return false;
  }

  let saved = false;

  // Strategy 1: Update single latest row in-place in Supabase plugin_usage_logs
  if (user.userId) {
    saved = await upsertClientPluginLog(user.userId, 'size_editor_data', 'save_factory_sizes', payload);
  }

  // Strategy 2: Backend sizes API (MongoDB backup + Supabase fallback if client write failed)
  try {
    const token = await getAuthToken();
    const res = await fetchWithTimeout(`${BACKEND_BASE}/api/sizes/store`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        userId: user.userId,
        email: user.email,
        sizesData: payload,
        supabaseAlreadySaved: saved
      })
    }, 12000);
    if (res.ok) saved = true;
  } catch (err) {
    console.warn('Backend sizes save warning:', err);
  }

  return saved;
}

/**
 * Flush cloud sizes save immediately (cancels pending debounce) — used when saving/deleting presets
 */
export async function flushCloudSizesSave(data: SizeEditorData): Promise<boolean> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const stamped: SizeEditorData = {
    ...data,
    updatedAt: stampLocalSizesUpdatedAt(data.updatedAt),
  };
  return saveCloudSizesData(stamped);
}

/**
 * Schedule a debounced cloud sizes save (e.g. 1000ms)
 */
export function queueCloudSizesSave(data: SizeEditorData) {
  if (saveTimer) clearTimeout(saveTimer);
  const stamped: SizeEditorData = {
    ...data,
    updatedAt: stampLocalSizesUpdatedAt(data.updatedAt),
  };
  saveTimer = setTimeout(async () => {
    try {
      await saveCloudSizesData(stamped);
    } catch (e) {
      console.warn('Queued cloud sizes save error:', e);
    }
  }, 1000);
}

/**
 * Helper to cache cloud sizes data into localStorage for instant zero-latency loading
 */
export function syncToLocalStorage(data: SizeEditorData) {
  try {
    if (data.sizeDB) {
      localStorage.setItem('teedex_size_database', JSON.stringify(data.sizeDB));
      localStorage.setItem('fivenest_size_db', JSON.stringify(data.sizeDB));
    }
    if (data.savedPresets) {
      localStorage.setItem('fivenest_size_presets', JSON.stringify(data.savedPresets));
    }
    if (data.activePreset) {
      localStorage.setItem('fivenest_active_size_preset', data.activePreset);
    }
    if (data.ageMap) {
      localStorage.setItem('fivenest_size_age_map', JSON.stringify(data.ageMap));
    }
    if (data.collarSizes) {
      localStorage.setItem('fivenest_collar_export_sizes', JSON.stringify(data.collarSizes));
    }
    if (data.centerMarks !== undefined) {
      localStorage.setItem('fivenest_pref_center_marks', JSON.stringify(data.centerMarks));
    }
    if (data.sizeWatermarks !== undefined) {
      localStorage.setItem('fivenest_pref_size_watermarks', JSON.stringify(data.sizeWatermarks));
    }
    if (data.updatedAt) {
      localStorage.setItem(LOCAL_UPDATED_AT_KEY, data.updatedAt);
    }
    if (data.deletedPresets) {
      localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(data.deletedPresets));
    }
  } catch (e) {
    console.warn('Error syncing sizes to localStorage:', e);
  }
}
