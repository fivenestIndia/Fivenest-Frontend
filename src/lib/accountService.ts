import { supabase } from './supabaseClient';

const BACKEND_BASE = import.meta.env.VITE_BACKEND_URL || 'https://fivenest-backend.onrender.com';

export function clearSessionStorage(purgeAllAppData = false, email?: string) {
  try {
    localStorage.removeItem('fivenest_active_user');
    localStorage.removeItem('fivenest_subscription');
    localStorage.removeItem('fivenest_company_profile');

    const normalizedEmail = (email || '').trim().toLowerCase();
    if (normalizedEmail) {
      localStorage.removeItem(`fn_orders_${normalizedEmail}`);
    }

    if (purgeAllAppData) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith('fivenest_') ||
            k.startsWith('fn_orders_') ||
            k.startsWith('fn_portal_') ||
            k.startsWith('teedex_'))
        ) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    }
  } catch {
    // Ignore storage errors
  }

  try {
    window.dispatchEvent(new CustomEvent('fivenest_user_updated', { detail: null }));
    window.dispatchEvent(new CustomEvent('fivenest_subscription_updated', { detail: null }));
  } catch {
    // Ignore event dispatch errors
  }
}

export async function logoutUser(scope: 'local' | 'global' = 'local'): Promise<void> {
  let email = '';
  try {
    const activeRaw = localStorage.getItem('fivenest_active_user');
    if (activeRaw) email = JSON.parse(activeRaw)?.email || '';
  } catch {}

  try {
    await supabase.auth.signOut({ scope });
  } catch (err) {
    console.warn('Supabase signOut warning:', err);
  }

  clearSessionStorage(false, email);
}

export async function deleteMyAccount(confirmEmail?: string): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;
    const sessionEmail = session?.user?.email || confirmEmail || '';

    if (!token) {
      return {
        success: false,
        error: 'Please sign in first to verify your identity before deleting your account.',
      };
    }

    const res = await fetch(`${BACKEND_BASE}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        confirmText: 'DELETE',
        confirmEmail: sessionEmail,
      }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      return {
        success: false,
        error: json.error || `Account deletion failed (${res.status}).`,
      };
    }

    clearSessionStorage(true, sessionEmail);
    try {
      await supabase.auth.signOut({ scope: 'global' });
    } catch {
      // Auth user already deleted on server
    }

    return {
      success: true,
      message: json.message || 'Your FiveNest account and all associated data have been permanently deleted.',
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Network error while deleting account.',
    };
  }
}
