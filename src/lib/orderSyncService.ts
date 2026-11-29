// ─── Orders & Order Definitions Cloud Sync Service (Supabase) ─────────────────
// Moves order definitions (~2 KB JSON) into Supabase database so users can
// access their orders from any device without hitting localStorage limits.
// Provides 2-way sync, debounced saves, instant local fallback, and cross-device sync.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from './supabaseClient';
import type { OrderStore } from '../hooks/useOrderStore';

async function getAuthToken(): Promise<string | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

const BACKEND_BASE = 'https://fivenest-backend.onrender.com';
const STORAGE_KEY = 'fn_orders_v1';
let syncTimer: any = null;
let isSaving = false;

export type CloudSyncStatus = 'synced' | 'syncing' | 'offline' | 'error';
type SyncStatusListener = (status: CloudSyncStatus, lastSyncedAt?: Date) => void;
const listeners = new Set<SyncStatusListener>();

let currentStatus: CloudSyncStatus = 'synced';
let lastSyncedTime: Date | undefined = undefined;

export function subscribeSyncStatus(listener: SyncStatusListener): () => void {
  listeners.add(listener);
  listener(currentStatus, lastSyncedTime);
  return () => {
    listeners.delete(listener);
  };
}

function notifyStatus(status: CloudSyncStatus) {
  currentStatus = status;
  if (status === 'synced') {
    lastSyncedTime = new Date();
  }
  listeners.forEach(fn => fn(currentStatus, lastSyncedTime));
}

/**
 * Helper to get active user ID and email from Supabase Auth or active user storage
 */
export async function getActiveUserContext(): Promise<{ userId?: string; email?: string } | null> {
  try {
    const { data: authData } = await supabase.auth.getUser();
    if (authData?.user?.id) {
      return {
        userId: authData.user.id,
        email: authData.user.email
      };
    }
  } catch (e) {
    // Ignore auth fetch failure
  }

  return null;
}

function mergeListById<T extends { id: string; updatedAt?: string }>(
  localList: T[] | undefined,
  remoteList: T[] | undefined,
  preferRemote = false
): T[] {
  const map = new Map<string, T>();
  (remoteList || []).forEach(item => {
    if (item && item.id) map.set(item.id, item);
  });
  (localList || []).forEach(localItem => {
    if (!localItem || !localItem.id) return;
    const remoteItem = map.get(localItem.id);
    if (!remoteItem) {
      map.set(localItem.id, localItem);
      return;
    }
    if (localItem.updatedAt && remoteItem.updatedAt) {
      const lTime = Date.parse(localItem.updatedAt) || 0;
      const rTime = Date.parse(remoteItem.updatedAt) || 0;
      map.set(localItem.id, rTime >= lTime ? remoteItem : localItem);
      return;
    }
    map.set(localItem.id, preferRemote ? remoteItem : localItem);
  });
  return Array.from(map.values());
}

/**
 * Merge local and remote stores without duplicate entries.
 * Respects updatedAt timestamps and preferRemote when loading from live Supabase cloud.
 */
export function mergeOrderStores(local: OrderStore, remote: OrderStore, preferRemote = false): OrderStore {
  if (!remote) return local;
  if (!local) return remote;

  // Counters take max
  const counters = {
    mfg: Math.max(local.counters?.mfg || 0, remote.counters?.mfg || 0),
    dsg: Math.max(local.counters?.dsg || 0, remote.counters?.dsg || 0),
    prt: Math.max(local.counters?.prt || 0, remote.counters?.prt || 0),
    pay: Math.max(local.counters?.pay || 0, remote.counters?.pay || 0),
    quo: Math.max(local.counters?.quo || 0, remote.counters?.quo || 0),
    exp: Math.max(local.counters?.exp || 0, remote.counters?.exp || 0),
    dc: Math.max(local.counters?.dc || 0, remote.counters?.dc || 0),
  };

  const mergedGoods = mergeListById(local.printingGoods, remote.printingGoods, preferRemote);
  const mergedStock = mergeListById(local.rawMaterials, remote.rawMaterials, preferRemote);

  return {
    customers: mergeListById(local.customers, remote.customers, preferRemote),
    manufacturerOrders: mergeListById(local.manufacturerOrders, remote.manufacturerOrders, preferRemote),
    designerBills: mergeListById(local.designerBills, remote.designerBills, preferRemote),
    printingOrders: mergeListById(local.printingOrders, remote.printingOrders, preferRemote),
    printingServices: (preferRemote && remote.printingServices?.length) ? remote.printingServices : (local.printingServices || remote.printingServices),
    printingGoods: mergedGoods.length > 0 ? mergedGoods : (remote.printingGoods || local.printingGoods),
    payments: mergeListById(local.payments, remote.payments, preferRemote),
    factoryExpenses: mergeListById(local.factoryExpenses, remote.factoryExpenses, preferRemote),
    quotations: mergeListById(local.quotations, remote.quotations, preferRemote),
    deliveryChallans: mergeListById(local.deliveryChallans, remote.deliveryChallans, preferRemote),
    karigars: mergeListById(local.karigars, remote.karigars, preferRemote),
    karigarLogs: mergeListById(local.karigarLogs, remote.karigarLogs, preferRemote),
    rawMaterials: mergedStock.length > 0 ? mergedStock : (remote.rawMaterials || local.rawMaterials),
    counters
  };
}

/**
 * Fetch latest order definitions (~2 KB JSON) from Supabase database
 */
export async function fetchCloudOrderStore(): Promise<OrderStore | null> {
  const user = await getActiveUserContext();
  if (!user || (!user.userId && !user.email)) {
    return null;
  }

  notifyStatus('syncing');

  // Strategy 1: Direct Supabase query to plugin_usage_logs (client authenticated)
  if (user.userId) {
    try {
      const { data, error } = await supabase
        .from('plugin_usage_logs')
        .select('details, created_at')
        .eq('user_id', user.userId)
        .eq('plugin_type', 'order_definitions')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0]?.details) {
        notifyStatus('synced');
        return data[0].details as OrderStore;
      }
    } catch (err) {
      console.warn('Direct Supabase order fetch warning:', err);
    }
  }

  // Strategy 2: Backend order store API (which queries Supabase via service role admin key)
  try {
    const params = new URLSearchParams();
    if (user.userId) params.set('userId', user.userId);
    if (user.email) params.set('email', user.email);

    const token = await getAuthToken();
    const res = await fetch(`${BACKEND_BASE}/api/orders/store?${params.toString()}`, {
      headers: {
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      }
    });
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.orderStore) {
        notifyStatus('synced');
        return json.orderStore as OrderStore;
      }
    }
  } catch (err) {
    console.warn('Backend order store fetch warning:', err);
  }

  notifyStatus('offline');
  return null;
}

/**
 * Save order definitions (~2 KB JSON) to Supabase database
 */
export async function saveCloudOrderStore(store: OrderStore): Promise<boolean> {
  const user = await getActiveUserContext();
  if (!user || (!user.userId && !user.email)) {
    return false;
  }

  notifyStatus('syncing');

  let saved = false;

  // Strategy 1: Direct Supabase insert to plugin_usage_logs
  if (user.userId) {
    try {
      const { error } = await supabase
        .from('plugin_usage_logs')
        .insert({
          user_id: user.userId,
          plugin_type: 'order_definitions',
          action: 'sync_orders',
          details: store
        });

      if (!error) {
        saved = true;
      }
    } catch (err) {
      console.warn('Direct Supabase order save error:', err);
    }
  }

  // Strategy 2: Backend order store API (ensures persistence via service_role admin and fallback)
  try {
    const token = await getAuthToken();
    const res = await fetch(`${BACKEND_BASE}/api/orders/store`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: JSON.stringify({
        userId: user.userId,
        email: user.email,
        orderStore: store
      })
    });
    if (res.ok) {
      saved = true;
    }
  } catch (err) {
    console.warn('Backend order store save error:', err);
  }

  if (saved) {
    notifyStatus('synced');
  } else {
    notifyStatus('error');
  }

  return saved;
}

/**
 * Schedule a debounced cloud sync save (e.g. 800ms)
 */
export function queueCloudOrderSave(store: OrderStore) {
  if (syncTimer) {
    clearTimeout(syncTimer);
  }
  syncTimer = setTimeout(async () => {
    if (isSaving) return;
    try {
      isSaving = true;
      await saveCloudOrderStore(store);
    } finally {
      isSaving = false;
    }
  }, 800);
}
