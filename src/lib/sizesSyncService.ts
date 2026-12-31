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
const LOCAL_OWNER_UID_KEY = 'fivenest_sizes_owner_uid';
const USER_STORE_PREFIX = 'fivenest_sizes_store_';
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
  userId?: string;
}

export function getUserSizesStoreKey(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return `${USER_STORE_PREFIX}${clean || 'guest'}`;
}

function resolveSizesUserId(explicitUserId?: string | null): string {
  if (typeof explicitUserId === 'string' && explicitUserId.trim()) {
    return explicitUserId.trim();
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const owner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
      if (owner && owner.trim()) return owner.trim();
    }
  } catch {}
  return 'guest';
}

function patchUserStoreMeta(
  userId: string,
  patch: Partial<Pick<SizeEditorData, 'updatedAt' | 'deletedPresets'>>
) {
  if (typeof localStorage === 'undefined') return;
  try {
    const key = getUserSizesStoreKey(userId);
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw) || {};
    localStorage.setItem(key, JSON.stringify({ ...parsed, ...patch, userId }));
  } catch {}
}

export function stampLocalSizesUpdatedAt(
  iso = new Date().toISOString(),
  explicitUserId?: string | null
): string {
  const uid = resolveSizesUserId(explicitUserId);
  try {
    if (typeof localStorage !== 'undefined') {
      const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
      if (!explicitUserId || !activeOwner || activeOwner === uid) {
        localStorage.setItem(LOCAL_UPDATED_AT_KEY, iso);
      }
      patchUserStoreMeta(uid, { updatedAt: iso });
    }
  } catch {}
  return iso;
}

export function recordLocalDeletedSizePreset(
  name: string,
  explicitUserId?: string | null
): Record<string, string> {
  const uid = resolveSizesUserId(explicitUserId);
  let map: Record<string, string> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const storeRaw = localStorage.getItem(getUserSizesStoreKey(uid));
      const storeDel = storeRaw ? (JSON.parse(storeRaw)?.deletedPresets || {}) : null;
      const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
      const fallbackRaw = (!explicitUserId || !activeOwner || activeOwner === uid)
        ? localStorage.getItem(LOCAL_DELETED_PRESETS_KEY)
        : null;
      map = { ...(fallbackRaw ? JSON.parse(fallbackRaw) : {}), ...(storeDel || {}) };
    }
  } catch {}
  map[name] = new Date().toISOString();
  try {
    if (typeof localStorage !== 'undefined') {
      const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
      if (!explicitUserId || !activeOwner || activeOwner === uid) {
        localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(map));
      }
      patchUserStoreMeta(uid, { deletedPresets: map });
    }
  } catch {}
  return map;
}

export function clearLocalDeletedSizePreset(
  name: string,
  explicitUserId?: string | null
): Record<string, string> {
  const uid = resolveSizesUserId(explicitUserId);
  let map: Record<string, string> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const storeRaw = localStorage.getItem(getUserSizesStoreKey(uid));
      const storeDel = storeRaw ? (JSON.parse(storeRaw)?.deletedPresets || {}) : null;
      const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
      const fallbackRaw = (!explicitUserId || !activeOwner || activeOwner === uid)
        ? localStorage.getItem(LOCAL_DELETED_PRESETS_KEY)
        : null;
      map = { ...(fallbackRaw ? JSON.parse(fallbackRaw) : {}), ...(storeDel || {}) };
      if (map[name]) {
        delete map[name];
        if (!explicitUserId || !activeOwner || activeOwner === uid) {
          localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(map));
        }
        patchUserStoreMeta(uid, { deletedPresets: map });
      }
    }
  } catch {}
  return map;
}

export function getLocalSizesDataSnapshot(
  explicitUserId?: string | null
): Partial<SizeEditorData> | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const uid = resolveSizesUserId(explicitUserId);
    const userStoreRaw = localStorage.getItem(getUserSizesStoreKey(uid));
    if (userStoreRaw) {
      const parsed = JSON.parse(userStoreRaw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...parsed,
          savedPresets: parsed.savedPresets || {},
          activePreset: parsed.activePreset || 'Default Size',
          userId: uid,
        };
      }
    }

    // If looking up a specific user whose per-user store doesn't exist yet,
    // only read legacy un-scoped keys if no other user currently owns them.
    const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
    if (explicitUserId && activeOwner && activeOwner !== uid) {
      return null;
    }

    const rawDb = localStorage.getItem('teedex_size_database') || localStorage.getItem('fivenest_size_db');
    const rawPresets = localStorage.getItem('fivenest_size_presets');
    const activePreset = localStorage.getItem('fivenest_active_size_preset') || 'Default Size';
    const rawAge = localStorage.getItem('fivenest_size_age_map');
    const rawCollar = localStorage.getItem('fivenest_collar_export_sizes');
    const updatedAt = localStorage.getItem(LOCAL_UPDATED_AT_KEY) || undefined;
    const rawDeleted = localStorage.getItem(LOCAL_DELETED_PRESETS_KEY);

    if (!rawDb && !rawPresets && activePreset === 'Default Size' && !rawAge && !rawCollar) {
      return null;
    }

    return {
      ...(rawDb ? { sizeDB: JSON.parse(rawDb) } : {}),
      savedPresets: rawPresets ? JSON.parse(rawPresets) : {},
      activePreset,
      ...(rawAge ? { ageMap: JSON.parse(rawAge) } : {}),
      ...(rawCollar ? { collarSizes: JSON.parse(rawCollar) } : {}),
      ...(updatedAt ? { updatedAt } : {}),
      ...(rawDeleted ? { deletedPresets: JSON.parse(rawDeleted) } : {}),
      userId: uid,
    };
  } catch {
    return null;
  }
}

/**
 * Switch the active browser runtime size-cache keys to the specified User ID.
 * If this user already has a per-user store (with their last selected default preset),
 * loads it immediately; otherwise resets runtime keys cleanly to defaults so no
 * previous account's presets leak into the new User ID.
 */
export function switchActiveUserSizesCache(explicitUserId?: string | null): SizeEditorData {
  const uid = (typeof explicitUserId === 'string' && explicitUserId.trim()) ? explicitUserId.trim() : 'guest';
  const existing = getLocalSizesDataSnapshot(uid);

  const normalized: SizeEditorData = existing ? {
    sizeDB: existing.sizeDB || (
      existing.activePreset && existing.activePreset !== 'Default Size' && existing.savedPresets?.[existing.activePreset]
        ? existing.savedPresets[existing.activePreset]
        : defaultSizes
    ),
    savedPresets: existing.savedPresets || {},
    activePreset: existing.activePreset || 'Default Size',
    ageMap: existing.ageMap || DEFAULT_SIZE_AGE_MAP,
    collarSizes: existing.collarSizes || DEFAULT_COLLAR_EXPORT_SIZES,
    ...(existing.centerMarks !== undefined ? { centerMarks: existing.centerMarks } : {}),
    ...(existing.sizeWatermarks !== undefined ? { sizeWatermarks: existing.sizeWatermarks } : {}),
    ...(existing.updatedAt ? { updatedAt: existing.updatedAt } : {}),
    deletedPresets: existing.deletedPresets || {},
    userId: uid,
  } : {
    sizeDB: defaultSizes,
    savedPresets: {},
    activePreset: 'Default Size',
    ageMap: DEFAULT_SIZE_AGE_MAP,
    collarSizes: DEFAULT_COLLAR_EXPORT_SIZES,
    deletedPresets: {},
    userId: uid,
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_OWNER_UID_KEY, uid);
      localStorage.setItem('teedex_size_database', JSON.stringify(normalized.sizeDB));
      localStorage.setItem('fivenest_size_db', JSON.stringify(normalized.sizeDB));
      localStorage.setItem('fivenest_size_presets', JSON.stringify(normalized.savedPresets));
      localStorage.setItem('fivenest_active_size_preset', normalized.activePreset);
      localStorage.setItem('fivenest_size_age_map', JSON.stringify(normalized.ageMap));
      localStorage.setItem('fivenest_collar_export_sizes', JSON.stringify(normalized.collarSizes));
      if (normalized.updatedAt) {
        localStorage.setItem(LOCAL_UPDATED_AT_KEY, normalized.updatedAt);
      } else {
        localStorage.removeItem(LOCAL_UPDATED_AT_KEY);
      }
      if (normalized.deletedPresets && Object.keys(normalized.deletedPresets).length > 0) {
        localStorage.setItem(LOCAL_DELETED_PRESETS_KEY, JSON.stringify(normalized.deletedPresets));
      } else {
        localStorage.removeItem(LOCAL_DELETED_PRESETS_KEY);
      }
      if (existing) {
        localStorage.setItem(getUserSizesStoreKey(uid), JSON.stringify(normalized));
      }
    } catch {}
  }

  return normalized;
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
 * Fetch latest Size Editor Data from Supabase database for a specific User ID
 */
export async function fetchCloudSizesData(explicitUserId?: string | null): Promise<SizeEditorData | null> {
  const user = await getActiveUserContext();
  const effectiveUserId = (typeof explicitUserId === 'string' && explicitUserId.trim())
    ? explicitUserId.trim()
    : (user?.userId || null);
  const effectiveEmail = user?.email || null;
  if (!effectiveUserId && !effectiveEmail) {
    return null;
  }

  const localSnap = getLocalSizesDataSnapshot(effectiveUserId);
  const reconcile = (cloudData: SizeEditorData): SizeEditorData => {
    const merged = mergeSizesData(localSnap, cloudData) || cloudData;
    if (effectiveUserId) merged.userId = effectiveUserId;
    syncToLocalStorage(merged, effectiveUserId);

    // If local had newer edits or extra presets not yet in cloud, push back to cloud cleanly
    const localCount = Object.keys(localSnap?.savedPresets || {}).length;
    const cloudCount = Object.keys(cloudData.savedPresets || {}).length;
    const mergedCount = Object.keys(merged.savedPresets || {}).length;
    const localTs = Date.parse(localSnap?.updatedAt || '') || 0;
    const cloudTs = Date.parse(cloudData.updatedAt || '') || 0;
    if (mergedCount > cloudCount || (localTs > cloudTs && localCount > 0)) {
      queueCloudSizesSave(merged, effectiveUserId);
    }
    return merged;
  };

  // Strategy 1: Direct Supabase query to plugin_usage_logs
  if (effectiveUserId) {
    try {
      const { data, error } = await supabase
        .from('plugin_usage_logs')
        .select('details, created_at')
        .eq('user_id', effectiveUserId)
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
    if (effectiveUserId) params.set('userId', effectiveUserId);
    if (effectiveEmail) params.set('email', effectiveEmail);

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
 * Save Size Editor Data to Supabase database for a specific User ID
 */
export async function saveCloudSizesData(
  data: SizeEditorData,
  explicitUserId?: string | null
): Promise<boolean> {
  const user = await getActiveUserContext();
  const effectiveUserId = (typeof explicitUserId === 'string' && explicitUserId.trim())
    ? explicitUserId.trim()
    : (user?.userId || null);
  const effectiveEmail = user?.email || null;

  const payload: SizeEditorData = {
    ...data,
    ...(effectiveUserId ? { userId: effectiveUserId } : {}),
    updatedAt: data.updatedAt || new Date().toISOString(),
  };

  if (!effectiveUserId && !effectiveEmail) {
    return false;
  }

  let saved = false;

  // Strategy 1: Update single latest row in-place in Supabase plugin_usage_logs
  if (effectiveUserId) {
    saved = await upsertClientPluginLog(effectiveUserId, 'size_editor_data', 'save_factory_sizes', payload);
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
        userId: effectiveUserId,
        email: effectiveEmail,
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
 * Flush cloud sizes save immediately (cancels pending debounce) — used when saving/deleting/switching presets
 */
export async function flushCloudSizesSave(
  data: SizeEditorData,
  explicitUserId?: string | null
): Promise<boolean> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const stamped: SizeEditorData = {
    ...data,
    updatedAt: stampLocalSizesUpdatedAt(data.updatedAt, explicitUserId),
  };
  syncToLocalStorage(stamped, explicitUserId);
  return saveCloudSizesData(stamped, explicitUserId);
}

/**
 * Schedule a debounced cloud sizes save (e.g. 1000ms)
 */
export function queueCloudSizesSave(
  data: SizeEditorData,
  explicitUserId?: string | null
) {
  if (saveTimer) clearTimeout(saveTimer);
  const stamped: SizeEditorData = {
    ...data,
    updatedAt: stampLocalSizesUpdatedAt(data.updatedAt, explicitUserId),
  };
  syncToLocalStorage(stamped, explicitUserId);
  saveTimer = setTimeout(async () => {
    try {
      await saveCloudSizesData(stamped, explicitUserId);
    } catch (e) {
      console.warn('Queued cloud sizes save error:', e);
    }
  }, 1000);
}

/**
 * Helper to cache cloud sizes data into per-user + active localStorage keys for zero-latency loading
 */
export function syncToLocalStorage(
  data: SizeEditorData,
  explicitUserId?: string | null
) {
  try {
    const uid = resolveSizesUserId(explicitUserId || data.userId);
    const prevSnap = getLocalSizesDataSnapshot(uid);
    const mergedForStore: SizeEditorData = {
      sizeDB: data.sizeDB || prevSnap?.sizeDB || defaultSizes,
      savedPresets: data.savedPresets ?? prevSnap?.savedPresets ?? {},
      activePreset: data.activePreset || prevSnap?.activePreset || 'Default Size',
      ageMap: data.ageMap || prevSnap?.ageMap || DEFAULT_SIZE_AGE_MAP,
      collarSizes: data.collarSizes || prevSnap?.collarSizes || DEFAULT_COLLAR_EXPORT_SIZES,
      ...(data.centerMarks !== undefined ? { centerMarks: data.centerMarks } : prevSnap?.centerMarks !== undefined ? { centerMarks: prevSnap.centerMarks } : {}),
      ...(data.sizeWatermarks !== undefined ? { sizeWatermarks: data.sizeWatermarks } : prevSnap?.sizeWatermarks !== undefined ? { sizeWatermarks: prevSnap.sizeWatermarks } : {}),
      ...(data.updatedAt ? { updatedAt: data.updatedAt } : prevSnap?.updatedAt ? { updatedAt: prevSnap.updatedAt } : {}),
      ...(data.deletedPresets ? { deletedPresets: data.deletedPresets } : prevSnap?.deletedPresets ? { deletedPresets: prevSnap.deletedPresets } : {}),
      userId: uid,
    };

    localStorage.setItem(getUserSizesStoreKey(uid), JSON.stringify(mergedForStore));

    const activeOwner = localStorage.getItem(LOCAL_OWNER_UID_KEY);
    if (!explicitUserId || !activeOwner || activeOwner === uid) {
      if (!activeOwner) {
        localStorage.setItem(LOCAL_OWNER_UID_KEY, uid);
      }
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
    }
  } catch (e) {
    console.warn('Error syncing sizes to localStorage:', e);
  }
}
