import { supabase, fetchUserWallet } from './supabaseClient';
import { fetchWithTimeout } from './fetchWithTimeout';

const BACKEND_BASE =
  import.meta.env.VITE_API_URL && import.meta.env.VITE_API_URL.startsWith('http')
    ? import.meta.env.VITE_API_URL
    : 'https://fivenest-backend.onrender.com';

const LOCAL_HOLDS_KEY = 'fn_pending_export_holds_v1';

// Unique per tab load: any browser refresh, tab close, or crash recovery generates a new ID
export const TAB_INSTANCE_ID = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// Tracks exports currently alive in this tab's memory so recovery never touches an active job
const activeInFlightSessions = new Set<string>();

export interface PendingExportHold {
  exportSessionId: string;
  userId: string;
  tabInstanceId: string;
  amount: number;
  completedAmount: number;
  description: string;
  mode: 'studio' | 'preset' | 'batch';
  totalJobs: number;
  startedAt: string;
}

export interface RefundResult {
  success: boolean;
  refundedAmount: number;
  completedAmount?: number;
  newBalance?: number;
  alreadySettled?: boolean;
  error?: string;
}

export interface RecoveryResult {
  totalRefunded: number;
  recoveredRefunds: { exportSessionId: string; refundedAmount: number; description: string }[];
  newBalance?: number;
}

async function getAccessToken(): Promise<string | null> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token || null;
  } catch {
    return null;
  }
}

function readLocalHolds(): PendingExportHold[] {
  try {
    const raw = localStorage.getItem(LOCAL_HOLDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalHolds(list: PendingExportHold[]) {
  try {
    if (list.length === 0) {
      localStorage.removeItem(LOCAL_HOLDS_KEY);
    } else {
      localStorage.setItem(LOCAL_HOLDS_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore localStorage quota issues
  }
}

function upsertLocalHold(hold: PendingExportHold) {
  const list = readLocalHolds().filter((h) => h.exportSessionId !== hold.exportSessionId);
  list.push(hold);
  writeLocalHolds(list);
}

function removeLocalHold(exportSessionId: string) {
  const list = readLocalHolds().filter((h) => h.exportSessionId !== exportSessionId);
  writeLocalHolds(list);
}

export function syncWalletBalanceToUI(newBalance?: number): void {
  if (typeof newBalance !== 'number' || isNaN(newBalance)) return;
  try {
    const raw = localStorage.getItem('fivenest_active_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      const updated = { ...parsed, balance: Math.max(0, Number(newBalance.toFixed(2))) };
      localStorage.setItem('fivenest_active_user', JSON.stringify(updated));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('fivenest_user_updated', { detail: updated }));
      }
    }
  } catch {
    // Ignore cache sync failure
  }
}

/**
 * Registers an active export hold in localStorage + backend immediately after wallet debit
 * and BEFORE high-resolution canvas rendering begins.
 */
export async function startVerifiedExportSession(params: {
  userId: string;
  amount: number;
  description: string;
  mode: 'studio' | 'preset' | 'batch';
  totalJobs?: number;
}): Promise<PendingExportHold> {
  const exportSessionId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const hold: PendingExportHold = {
    exportSessionId,
    userId: params.userId,
    tabInstanceId: TAB_INSTANCE_ID,
    amount: Math.round(params.amount * 100) / 100,
    completedAmount: 0,
    description: params.description,
    mode: params.mode,
    totalJobs: params.totalJobs || 1,
    startedAt: new Date().toISOString(),
  };

  activeInFlightSessions.add(exportSessionId);
  upsertLocalHold(hold);

  const token = await getAccessToken();
  let serverRegistered = false;

  if (token) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(`${BACKEND_BASE}/api/payment/export-session/start`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            exportSessionId: hold.exportSessionId,
            amount: hold.amount,
            description: hold.description,
            mode: hold.mode,
            totalJobs: hold.totalJobs,
          }),
        }, 12000);
        if (res.ok) {
          serverRegistered = true;
          break;
        }
      } catch {
        // Retry once after brief pause
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }
  }

  // Fallback: record hold in Supabase plugin_usage_logs directly if backend cold-start/offline
  if (!serverRegistered) {
    try {
      await supabase.from('plugin_usage_logs').insert({
        user_id: params.userId,
        plugin_type: 'export_hold',
        action: 'in_progress',
        details: {
          exportSessionId: hold.exportSessionId,
          amount: hold.amount,
          completedAmount: 0,
          refundedAmount: 0,
          status: 'in_progress',
          mode: hold.mode,
          totalJobs: hold.totalJobs,
          description: hold.description,
          startedAt: hold.startedAt,
          lastHeartbeatAt: hold.startedAt,
          updatedAt: hold.startedAt,
        },
      });
    } catch {
      // LocalStorage hold still protects recovery on reload
    }
  }

  return hold;
}

/**
 * Updates progress/partial batch completion checkpoint in localStorage + server.
 */
export async function checkpointVerifiedExportSession(
  hold: PendingExportHold | null | undefined,
  completedAmount?: number
): Promise<void> {
  if (!hold) return;

  const list = readLocalHolds();
  const existing = list.find((h) => h.exportSessionId === hold.exportSessionId);
  const nextCompleted =
    completedAmount !== undefined
      ? Math.max(existing?.completedAmount || 0, Math.min(hold.amount, Math.max(0, completedAmount)))
      : existing?.completedAmount || hold.completedAmount || 0;

  const updatedHold: PendingExportHold = {
    ...hold,
    completedAmount: Math.round(nextCompleted * 100) / 100,
  };
  upsertLocalHold(updatedHold);
  hold.completedAmount = updatedHold.completedAmount;

  try {
    const token = await getAccessToken();
    if (!token) return;
    await fetchWithTimeout(`${BACKEND_BASE}/api/payment/export-session/checkpoint`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        exportSessionId: hold.exportSessionId,
        completedAmount: updatedHold.completedAmount,
      }),
    }, 10000);
  } catch {
    // Non-blocking heartbeat/checkpoint
  }
}

/**
 * Marks the export as 100% completed so the deducted amount is permanently settled.
 */
export async function completeVerifiedExportSession(hold: PendingExportHold | null | undefined): Promise<void> {
  if (!hold) return;
  activeInFlightSessions.delete(hold.exportSessionId);
  removeLocalHold(hold.exportSessionId);

  try {
    const token = await getAccessToken();
    if (!token) return;
    await fetch(`${BACKEND_BASE}/api/payment/export-session/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      keepalive: true,
      body: JSON.stringify({ exportSessionId: hold.exportSessionId }),
    });
  } catch {
    // Best-effort settlement
  }
}

/**
 * Immediately refunds the uncompleted amount when an export fails or stops before 100%.
 */
export async function refundIncompleteExportSession(
  hold: PendingExportHold | null | undefined,
  completedAmount = 0,
  reason = 'Export stopped before 100% completion'
): Promise<RefundResult> {
  if (!hold) {
    return { success: false, refundedAmount: 0, error: 'Missing export session.' };
  }

  activeInFlightSessions.delete(hold.exportSessionId);
  const finalCompleted = Math.max(hold.completedAmount || 0, completedAmount || 0);

  const token = await getAccessToken();
  if (!token) {
    return { success: false, refundedAmount: 0, error: 'Session expired. Reload page while signed in for automatic refund.' };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(`${BACKEND_BASE}/api/payment/export-session/refund`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          exportSessionId: hold.exportSessionId,
          completedAmount: finalCompleted,
          reason,
        }),
      }, 15000);
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        removeLocalHold(hold.exportSessionId);
        let newBalance = json.newBalance;
        if (typeof newBalance !== 'number') {
          const w = await fetchUserWallet(hold.userId).catch(() => null);
          if (w && typeof w.balance === 'number') newBalance = w.balance;
        }
        syncWalletBalanceToUI(newBalance);
        return {
          success: true,
          refundedAmount: Number(json.refundedAmount || 0),
          completedAmount: Number(json.completedAmount || 0),
          newBalance,
          alreadySettled: Boolean(json.alreadySettled),
        };
      }
      if (res.status >= 400 && res.status < 500) {
        if (res.status === 404) {
          // Hold was never persisted; keep local only if network failed, else clear stale 404
          removeLocalHold(hold.exportSessionId);
        }
        return { success: false, refundedAmount: 0, error: json.error || 'Refund rejected.' };
      }
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }

  // Keep local hold intact so recoverCrashedExportSessions retries automatically when connection returns
  return {
    success: false,
    refundedAmount: 0,
    error: 'Network interrupted during refund; automatic recovery will refund on reload.',
  };
}

/**
 * Keepalive beacon fired on pagehide/beforeunload if user closes/reloads a frozen export tab.
 */
export function triggerKeepaliveRefundOnExit(hold: PendingExportHold | null | undefined, token: string | null): void {
  if (!hold || !token || !activeInFlightSessions.has(hold.exportSessionId)) return;
  try {
    fetch(`${BACKEND_BASE}/api/payment/export-session/refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      keepalive: true,
      body: JSON.stringify({
        exportSessionId: hold.exportSessionId,
        completedAmount: hold.completedAmount || 0,
        reason: 'Browser tab closed or refreshed mid-export before 100%',
      }),
    }).catch(() => {});
  } catch {
    // Ignore unload errors
  }
}

let isRecovering = false;

/**
 * Runs on Studio mount/login: detects any interrupted export sessions from crashed/closed tabs
 * or stale server holds and refunds them automatically.
 */
export async function recoverCrashedExportSessions(userId?: string | null): Promise<RecoveryResult> {
  if (!userId || isRecovering) {
    return { totalRefunded: 0, recoveredRefunds: [] };
  }

  isRecovering = true;
  try {
    const token = await getAccessToken();
    if (!token) return { totalRefunded: 0, recoveredRefunds: [] };

    const allLocal = readLocalHolds();
    const deadLocal = allLocal.filter(
      (h) =>
        h.userId === userId &&
        h.tabInstanceId !== TAB_INSTANCE_ID &&
        !activeInFlightSessions.has(h.exportSessionId)
    );

    const res = await fetchWithTimeout(`${BACKEND_BASE}/api/payment/export-session/recover`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        deadSessions: deadLocal.map((d) => ({
          exportSessionId: d.exportSessionId,
          completedAmount: d.completedAmount || 0,
        })),
      }),
    }, 12000);

    if (!res.ok) {
      return { totalRefunded: 0, recoveredRefunds: [] };
    }

    const json = await res.json().catch(() => ({}));
    if (deadLocal.length > 0) {
      const deadIds = new Set(deadLocal.map((d) => d.exportSessionId));
      writeLocalHolds(readLocalHolds().filter((h) => !deadIds.has(h.exportSessionId)));
    }

    const totalRefunded = Number(json.totalRefunded || 0);
    let newBalance = json.newBalance;
    if (totalRefunded > 0) {
      if (typeof newBalance !== 'number') {
        const w = await fetchUserWallet(userId).catch(() => null);
        if (w && typeof w.balance === 'number') newBalance = w.balance;
      }
      syncWalletBalanceToUI(newBalance);
    }

    return {
      totalRefunded,
      recoveredRefunds: Array.isArray(json.recoveredRefunds) ? json.recoveredRefunds : [],
      newBalance,
    };
  } catch {
    return { totalRefunded: 0, recoveredRefunds: [] };
  } finally {
    isRecovering = false;
  }
}
