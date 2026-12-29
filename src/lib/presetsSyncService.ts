// ─── Design Presets Cloud & IndexedDB Sync Service ───────────────────────────
// Provides rock-solid storage for Jersey Design Presets:
// 1. IndexedDB: Handles high-resolution artwork uploads & base64 textures (0 quota errors).
// 2. Cloud Sync: Automatically syncs presets across Windows, Mac, and mobile via Supabase & MongoDB.
// 3. Factory Templates: Pre-loads standard industrial presets so clients always have ready-to-use designs.
// 4. JSON Import/Export: Allows operators to back up or share presets via file.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from './supabaseClient';
import { getActiveUserContext } from './orderSyncService';
import { fetchWithTimeout, upsertClientPluginLog } from './fetchWithTimeout';
import type { ArtDesignConfig } from '../components/studio/defaultDesignConfig';
import { defaultDesignConfig } from '../components/studio/defaultDesignConfig';
import type { PlayerRecord, OrderMetadata } from '../components/studio/orderEntry';

export interface DesignPresetItem {
  id: string;
  name: string;
  category: 'factory' | 'custom' | 'advance';
  description?: string;
  config: ArtDesignConfig;
  records?: PlayerRecord[];        // Job details / CSV roster data
  metadata?: OrderMetadata;        // Job metadata & sizing grid
  totalGarments?: number;          // Total jersey count
  customerName?: string;           // Customer / Team Name
  isFontVariationOnly?: boolean;
  createdAt?: string;
  updatedAt?: string;
  expiresAt?: string; // Auto-vanish after 3 days
}

export const MAX_CLOUD_PRESETS = 10;
export const PRESET_VALIDITY_DAYS = 3;
export const PRESET_VALIDITY_MS = PRESET_VALIDITY_DAYS * 24 * 60 * 60 * 1000; // 3 days (72 hours)

/**
 * Check if a preset is still valid (not expired beyond 3 days)
 */
export function isPresetValid(preset: DesignPresetItem): boolean {
  if (preset.category === 'factory') return true;
  const now = Date.now();
  if (preset.expiresAt) {
    return new Date(preset.expiresAt).getTime() > now;
  }
  if (preset.createdAt) {
    return now - new Date(preset.createdAt).getTime() < PRESET_VALIDITY_MS;
  }
  return true;
}

/**
 * Helper to display human-readable time remaining before 3-day expiration
 */
export function formatTimeRemaining(expiresAt?: string, createdAt?: string): string {
  const now = Date.now();
  let expireTime: number;
  if (expiresAt) {
    expireTime = new Date(expiresAt).getTime();
  } else if (createdAt) {
    expireTime = new Date(createdAt).getTime() + PRESET_VALIDITY_MS;
  } else {
    return '3 days left';
  }

  const diffMs = expireTime - now;
  if (diffMs <= 0) return 'Expired';

  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);
  const remHours = diffHours % 24;

  if (diffDays > 0) {
    return `${diffDays}d ${remHours}h left`;
  }
  if (diffHours > 0) {
    return `${diffHours}h left`;
  }
  const diffMins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
  return `${diffMins}m left`;
}

const BACKEND_BASE = 'https://fivenest-backend.onrender.com';
const IDB_NAME = 'fivenest_studio_db';
const IDB_STORE = 'design_presets';
const IDB_VERSION = 1;

// ─── 1. BUILT-IN FACTORY STARTER PRESETS ─────────────────────────────────────
interface FontVariationPresetSpec {
  id: string;
  name: string;
  category?: 'factory';
  description: string;
  fontFamily: string;
  fontWeight?: 'normal' | 'bold';
  nameColor: string;
  nameStrokeColor: string;
  nameStrokeWidth?: number;
  numberColor: string;
  numberStrokeColor: string;
  numberStrokeWidth?: number;
  frontNumberEnabled?: boolean;
}

/**
 * Builds a pure Name & Number Font Variation preset.
 * Does NOT overwrite or touch uploaded artwork or backgrounds.
 */
function buildFontVariationPreset(spec: FontVariationPresetSpec): DesignPresetItem {
  const fw = spec.fontWeight || 'normal';

  const makePanelTextConfig = (base: any, isFront: boolean, isBack: boolean) => ({
    ...base,
    nameConfig: {
      ...base.nameConfig,
      fontFamily: spec.fontFamily,
      fontWeight: fw,
      color: spec.nameColor,
      strokeColor: spec.nameStrokeColor,
      strokeWidth: spec.nameStrokeWidth ?? 1.5,
      enabled: isBack,
      scaleX: 1.10,
      maxW: 11.0,
      letterSpacing: 0.10,
    },
    numberConfig: {
      ...base.numberConfig,
      fontFamily: spec.fontFamily,
      fontWeight: fw,
      color: spec.numberColor,
      strokeColor: spec.numberStrokeColor,
      strokeWidth: spec.numberStrokeWidth ?? 0.8,
      enabled: isBack ? true : (isFront ? (spec.frontNumberEnabled ?? false) : false),
      fontSize: isBack ? 9.0 : 3.5,
      scaleX: 0.90,
      maxW: 9.0,
      letterSpacing: 0.06,
    }
  });

  return {
    id: spec.id,
    name: spec.name,
    category: 'factory',
    description: spec.description,
    isFontVariationOnly: true,
    config: {
      ...defaultDesignConfig,
      front: makePanelTextConfig(defaultDesignConfig.front, true, false),
      back: makePanelTextConfig(defaultDesignConfig.back, false, true),
      sleeveLeft: makePanelTextConfig(defaultDesignConfig.sleeveLeft, false, false),
      sleeveRight: makePanelTextConfig(defaultDesignConfig.sleeveRight, false, false),
      a4Print: makePanelTextConfig(defaultDesignConfig.a4Print, false, false),
    }
  };
}

export const FACTORY_PRESETS: DesignPresetItem[] = [
  buildFontVariationPreset({
    id: 'factory_jersey_m54',
    name: 'Jersey M54 · Athletic Font Variation',
    description: 'Authentic Jersey M54 sports typography with crisp white player name & athletic gold number with dark outline.',
    fontFamily: 'Jersey M54',
    nameColor: '#FFFFFF',
    nameStrokeColor: '#000000',
    nameStrokeWidth: 1.5,
    numberColor: '#FFD700',
    numberStrokeColor: '#000000',
    numberStrokeWidth: 0.8,
  }),
  buildFontVariationPreset({
    id: 'factory_barcelona_2013_hd',
    name: 'Barcelona 2013 HD · Club Font Variation',
    description: 'Iconic authentic Barcelona 2013 HD lettering with vibrant gold characters and club outline.',
    fontFamily: 'Barcelona_2013_HD',
    nameColor: '#FFED02',
    nameStrokeColor: '#003366',
    nameStrokeWidth: 1.8,
    numberColor: '#FFED02',
    numberStrokeColor: '#8A002E',
    numberStrokeWidth: 1.0,
  }),
  buildFontVariationPreset({
    id: 'factory_impact',
    name: 'Impact · Heavy Athletic Font Variation',
    description: 'Heavy bold athletic condensed typography with high-contrast white lettering and solid black stroke.',
    fontFamily: 'Impact',
    nameColor: '#FFFFFF',
    nameStrokeColor: '#000000',
    nameStrokeWidth: 1.5,
    numberColor: '#FFFFFF',
    numberStrokeColor: '#000000',
    numberStrokeWidth: 1.0,
  }),
  buildFontVariationPreset({
    id: 'factory_arial_bold',
    name: 'Arial Bold · Modern Pro Font Variation',
    description: 'Clean modern sans-serif typography featuring high-visibility electric volt numbers & white name.',
    fontFamily: 'Arial',
    fontWeight: 'bold',
    nameColor: '#FFFFFF',
    nameStrokeColor: '#000000',
    nameStrokeWidth: 1.5,
    numberColor: '#CCFF00',
    numberStrokeColor: '#000000',
    numberStrokeWidth: 0.8,
  }),
  buildFontVariationPreset({
    id: 'factory_eaglore_2',
    name: 'Eaglore 2 · Dynamic Display Font Variation',
    description: 'Distinctive athletic curved display font with vibrant cyan numbers & clean dual outline.',
    fontFamily: 'Eaglore 2',
    nameColor: '#FFFFFF',
    nameStrokeColor: '#0F172A',
    nameStrokeWidth: 1.5,
    numberColor: '#38BDF8',
    numberStrokeColor: '#FFFFFF',
    numberStrokeWidth: 1.0,
  })
];

// ─── 2. INDEXEDDB ENGINE ─────────────────────────────────────────────────────
function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB not supported in this browser.'));
    }
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Retrieve all custom presets saved locally in IndexedDB.
 * Also handles seamless one-time migration from legacy localStorage('fivenest_presets').
 */
export async function getLocalPresets(userEmail?: string | null): Promise<DesignPresetItem[]> {
  const emailKey = (userEmail || '').trim().toLowerCase();
  try {
    const db = await openIndexedDB();
    const transaction = db.transaction(IDB_STORE, 'readonly');
    const store = transaction.objectStore(IDB_STORE);
    const getAllReq = store.getAll();

    const items: DesignPresetItem[] = await new Promise((resolve, reject) => {
      getAllReq.onsuccess = () => resolve(getAllReq.result || []);
      getAllReq.onerror = () => reject(getAllReq.error);
    });

    // If IndexedDB has items, purge expired (> 3 days) and enforce max 3
    if (items.length > 0) {
      const valid = items.filter(p => isPresetValid(p));
      const expired = items.filter(p => !isPresetValid(p));
      if (expired.length > 0) {
        try {
          const delTx = db.transaction(IDB_STORE, 'readwrite');
          const delStore = delTx.objectStore(IDB_STORE);
          expired.forEach(exp => delStore.delete(exp.id));
        } catch (e) {}
      }
      return valid.slice(-MAX_CLOUD_PRESETS);
    }
  } catch (err) {
    console.warn('IndexedDB read warning:', err);
  }

  // Fallback / Legacy migration: read from localStorage('fivenest_presets')
  try {
    const legacyStr = localStorage.getItem('fivenest_presets');
    if (legacyStr) {
      const parsed = JSON.parse(legacyStr);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const now = Date.now();
        const migrated: DesignPresetItem[] = parsed.map((p, idx) => ({
          id: `custom_${now}_${idx}`,
          name: p.name || `Preset ${idx + 1}`,
          category: 'custom',
          config: p.config,
          createdAt: new Date(now).toISOString(),
          expiresAt: new Date(now + PRESET_VALIDITY_MS).toISOString(),
          updatedAt: new Date(now).toISOString()
        })).slice(-MAX_CLOUD_PRESETS);

        // Asynchronously persist into IndexedDB
        saveMultipleToIndexedDB(migrated).catch(() => {});
        return migrated;
      }
    }
  } catch (e) {}

  return [];
}

/**
 * Save a single preset item to IndexedDB (with 3-day validity)
 */
export async function savePresetToIndexedDB(preset: DesignPresetItem): Promise<boolean> {
  try {
    const now = new Date();
    if (!preset.createdAt) preset.createdAt = now.toISOString();
    if (!preset.expiresAt) {
      preset.expiresAt = new Date(now.getTime() + PRESET_VALIDITY_MS).toISOString();
    }
    const db = await openIndexedDB();
    const transaction = db.transaction(IDB_STORE, 'readwrite');
    const store = transaction.objectStore(IDB_STORE);
    store.put(preset);

    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    // Safe lightweight backup in localStorage (names and metadata only to avoid quota)
    try {
      const lightweight = { id: preset.id, name: preset.name, updatedAt: preset.updatedAt };
      const currentListStr = localStorage.getItem('fivenest_preset_names') || '[]';
      const currentList = JSON.parse(currentListStr).filter((i: any) => i.id !== preset.id);
      currentList.push(lightweight);
      localStorage.setItem('fivenest_preset_names', JSON.stringify(currentList));
    } catch (e) {}

    return true;
  } catch (err) {
    console.error('Failed to save preset to IndexedDB:', err);
    return false;
  }
}

/**
 * Delete a preset by ID or Name from IndexedDB
 */
export async function deletePresetFromIndexedDB(presetIdOrName: string): Promise<boolean> {
  try {
    const db = await openIndexedDB();
    const transaction = db.transaction(IDB_STORE, 'readwrite');
    const store = transaction.objectStore(IDB_STORE);

    // If matching id, delete directly
    store.delete(presetIdOrName);

    // Also scan in case passed by name
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      const all = getAllReq.result || [];
      all.forEach((item: DesignPresetItem) => {
        if (item.name === presetIdOrName) {
          store.delete(item.id);
        }
      });
    };

    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    return true;
  } catch (err) {
    console.error('Failed to delete preset from IndexedDB:', err);
    return false;
  }
}

/**
 * Batch save presets into IndexedDB
 */
async function saveMultipleToIndexedDB(presets: DesignPresetItem[]): Promise<void> {
  try {
    const db = await openIndexedDB();
    const transaction = db.transaction(IDB_STORE, 'readwrite');
    const store = transaction.objectStore(IDB_STORE);
    presets.forEach(p => store.put(p));
  } catch (e) {}
}

/**
 * Save an Advance Design Preset (contains complete job: artwork config, CSV roster records, and metadata)
 * Valid for 3 days, online cloud & IndexedDB capacity up to 10 presets.
 */
export async function saveAdvancePreset(item: {
  name: string;
  config: ArtDesignConfig;
  records: PlayerRecord[];
  metadata: OrderMetadata;
  userEmail?: string | null;
  userId?: string | null;
}): Promise<{ success: boolean; preset?: DesignPresetItem; error?: string }> {
  try {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PRESET_VALIDITY_MS).toISOString();
    const totalGarments = item.records.filter(r => r.name?.toUpperCase() !== 'SLEEVE').reduce((acc, r) => acc + (Number(r.qty) || 1), 0)
      || (item.metadata.manualGrid ? Object.values(item.metadata.manualGrid).reduce((acc: number, v: any) => acc + (Number(v?.fb) || 0) + (Number(v?.full) || 0), 0) : 0)
      || item.records.reduce((acc, r) => acc + (Number(r.qty) || 1), 0);

    const newPreset: DesignPresetItem = {
      id: `advance_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      name: item.name.trim() || `${item.metadata.customerName || 'Job'} - Order #${item.metadata.orderNum || '01'}`,
      category: 'advance',
      description: `Advance Job Preset with ${item.records.length} roster items (${totalGarments} jerseys)`,
      config: JSON.parse(JSON.stringify(item.config)),
      records: JSON.parse(JSON.stringify(item.records)),
      metadata: JSON.parse(JSON.stringify(item.metadata)),
      totalGarments,
      customerName: item.metadata.customerName || '',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt
    };

    // 1. Get existing custom/advance presets from IndexedDB
    const existing = await getLocalPresets(item.userEmail);
    const valid = existing.filter(p => isPresetValid(p));

    // If at capacity (10), drop oldest custom/advance preset
    let updated: DesignPresetItem[];
    if (valid.length >= MAX_CLOUD_PRESETS) {
      updated = [...valid.slice(-(MAX_CLOUD_PRESETS - 1)), newPreset];
    } else {
      updated = [...valid, newPreset];
    }

    // 2. Persist to IndexedDB
    await savePresetToIndexedDB(newPreset);

    // 3. Sync to Cloud
    savePresetsToCloud(updated, item.userEmail, item.userId).catch(() => {});

    return { success: true, preset: newPreset };
  } catch (err: any) {
    console.error('Failed to save advance preset:', err);
    return { success: false, error: err?.message || 'Failed to save preset' };
  }
}

/**
 * Rename/edit job name of a preset in IndexedDB & Cloud
 */
export async function updatePresetName(
  presetId: string, 
  newName: string, 
  userEmail?: string | null, 
  userId?: string | null
): Promise<boolean> {
  try {
    const db = await openIndexedDB();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const getReq = store.get(presetId);

    const item: DesignPresetItem = await new Promise((resolve, reject) => {
      getReq.onsuccess = () => resolve(getReq.result);
      getReq.onerror = () => reject(getReq.error);
    });

    if (!item) return false;

    item.name = newName.trim();
    item.updatedAt = new Date().toISOString();
    store.put(item);

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Also update cloud sync
    const all = await getLocalPresets(userEmail);
    savePresetsToCloud(all, userEmail, userId).catch(() => {});

    return true;
  } catch (e) {
    console.error('Failed to update preset name:', e);
    return false;
  }
}

// ─── 3. CLOUD SYNC ENGINE (Supabase & MongoDB) ───────────────────────────────
async function getAuthToken(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Fetch presets from cloud (Supabase & backend MongoDB)
 */
export async function fetchCloudPresets(userEmail?: string | null, userId?: string | null): Promise<DesignPresetItem[]> {
  const context = await getActiveUserContext();
  const effectiveUserId = userId || context?.userId;
  const effectiveEmail = userEmail || context?.email;

  if (!effectiveUserId && !effectiveEmail) {
    return [];
  }

  // Strategy 1: Backend API query (resolves Supabase Storage signed URLs + fetches latest single row)
  try {
    const params = new URLSearchParams();
    if (effectiveUserId) params.set('userId', effectiveUserId);
    if (effectiveEmail) params.set('email', effectiveEmail);

    const token = await getAuthToken();
    const res = await fetchWithTimeout(`${BACKEND_BASE}/api/presets/store?${params.toString()}`, {
      headers: {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }
    }, 12000);

    if (res.ok) {
      const json = await res.json();
      if (json.success && Array.isArray(json.presets)) {
        const validPresets = json.presets.filter((p: DesignPresetItem) => isPresetValid(p)).slice(-MAX_CLOUD_PRESETS);
        if (validPresets.length > 0) {
          saveMultipleToIndexedDB(validPresets).catch(() => {});
          return validPresets;
        }
      }
    }
  } catch (err) {
    console.warn('Backend presets fetch warning:', err);
  }

  // Strategy 2: Direct Supabase fallback when no unresolved Storage refs are present
  if (effectiveUserId) {
    try {
      const { data, error } = await supabase
        .from('plugin_usage_logs')
        .select('details, created_at')
        .eq('user_id', effectiveUserId)
        .eq('plugin_type', 'design_presets')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0]?.details) {
        const raw = data[0].details;
        const serialized = JSON.stringify(raw);
        if (!serialized.includes('sb-storage://')) {
          const cloudPresets: DesignPresetItem[] = Array.isArray(raw) ? raw : (raw.presets || []);
          const validPresets = cloudPresets.filter(p => isPresetValid(p)).slice(-MAX_CLOUD_PRESETS);
          if (validPresets.length > 0) {
            saveMultipleToIndexedDB(validPresets).catch(() => {});
            return validPresets;
          }
        }
      }
    } catch (err) {
      console.warn('Direct Supabase presets fetch warning:', err);
    }
  }

  return [];
}

/**
 * Save custom presets to cloud (Supabase Storage for artwork + compact Supabase/MongoDB metadata)
 * Enforces maximum presets, auto-expires after 3 days.
 */
export async function savePresetsToCloud(
  presets: DesignPresetItem[], 
  userEmail?: string | null, 
  userId?: string | null
): Promise<boolean> {
  const context = await getActiveUserContext();
  const effectiveUserId = userId || context?.userId;
  const effectiveEmail = userEmail || context?.email;

  if (!effectiveUserId && !effectiveEmail) {
    return false;
  }

  let saved = false;

  // Filter only valid non-factory presets, ensure expiration date (3 days), and cap at MAX_CLOUD_PRESETS
  const now = Date.now();
  const customOnly = presets
    .filter(p => p.category !== 'factory' && isPresetValid(p))
    .slice(-MAX_CLOUD_PRESETS);

  customOnly.forEach(p => {
    if (!p.createdAt) p.createdAt = new Date(now).toISOString();
    if (!p.expiresAt) {
      p.expiresAt = new Date(new Date(p.createdAt).getTime() + PRESET_VALIDITY_MS).toISOString();
    }
  });

  // Strategy 1: Backend API save (offloads artwork base64 binaries to Supabase Storage & updates 1 row)
  try {
    const token = await getAuthToken();
    const res = await fetchWithTimeout(`${BACKEND_BASE}/api/presets/store`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        userId: effectiveUserId,
        email: effectiveEmail,
        presets: customOnly
      })
    }, 25000);
    if (res.ok) {
      const json = await res.json();
      if (json.success) saved = true;
    }
  } catch (err) {
    console.warn('Backend presets save error:', err);
  }

  // Strategy 2: Direct Supabase fallback (updates single row in-place if backend was unreachable)
  if (!saved && effectiveUserId) {
    saved = await upsertClientPluginLog(effectiveUserId, 'design_presets', 'save_design_presets', {
      presets: customOnly,
      updatedAt: new Date().toISOString(),
      maxLimit: MAX_CLOUD_PRESETS,
      validityDays: PRESET_VALIDITY_DAYS
    });
  }

  return saved;
}

// ─── 4. JSON EXPORT & IMPORT UTILITIES ─────────────────────────────────────────
export function downloadPresetsFile(presets: DesignPresetItem[], filename = 'fivenest-jersey-presets.json') {
  const jsonStr = JSON.stringify(presets, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parsePresetsJSON(jsonStr: string): DesignPresetItem[] | null {
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(item => item && item.name && item.config);
    return valid.map((item, idx) => ({
      id: item.id || `imported_${Date.now()}_${idx}`,
      name: item.name,
      category: 'custom',
      description: item.description || 'Imported preset',
      config: item.config,
      updatedAt: new Date().toISOString()
    }));
  } catch {
    return null;
  }
}
