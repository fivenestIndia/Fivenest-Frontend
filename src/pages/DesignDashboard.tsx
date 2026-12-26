import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabaseClient';
import { 
  ShieldCheck, 
  Wallet, 
  CreditCard, 
  ArrowUpRight, 
  ArrowDownLeft, 
  Users, 
  RefreshCw, 
  Search, 
  Download, 
  Edit3, 
  Trash2, 
  CheckCircle2, 
  AlertTriangle, 
  ExternalLink, 
  Lock, 
  LogOut, 
  Sparkles,
  Layers,
  FileSpreadsheet,
  Coins,
  ChevronRight,
  TrendingUp,
  Receipt,
  Clock,
  Phone,
  Building2,
  MessageSquare,
  Check,
  X,
  Filter
} from 'lucide-react';
import { toast } from 'sonner';
import { 
  calculateAdminExportCounts, 
  getCachedExportStats, 
  type ExportTrackerStats 
} from '../lib/exportTrackerService';
import { 
  fetchAllTrialClaimsAdmin, 
  submitAdminDecision, 
  TrialClaimRecord 
} from '../lib/trialManager';

// Exclusive authorized owner account
export const AUTHORIZED_ADMIN_EMAILS = [
  'fivenest.india@gmail.com'
];

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="shrink-0">
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      fill="#EA4335"
    />
  </svg>
);

export const isAuthorizedAdmin = (email?: string | null): boolean => {
  if (!email) return false;
  const clean = email.toLowerCase().trim();
  return clean === 'fivenest.india@gmail.com';
};

interface RazorpayPayment {
  id: string;
  amount: number;
  currency: string;
  status: string;
  method: string;
  email: string;
  contact: string;
  orderId: string;
  description: string;
  fee: number;
  tax: number;
  createdAt: string;
}

interface UserAccount {
  id: string;
  email: string;
  name: string;
  balance: number;
  createdAt?: string;
}

interface CreditTransaction {
  id?: string;
  user_id: string;
  email?: string;
  amount: number;
  transaction_type: string;
  description: string;
  created_at: string;
}

export default function DesignDashboard() {
  const [sessionUser, setSessionUser] = useState<{ email: string; id?: string; name?: string } | null>(null);
  const [loadingAuth, setLoadingAuth] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<'payments' | 'trials' | 'users' | 'exports' | 'security'>('trials');

  // Owner 2FA (Supabase TOTP MFA) & Audit Log States
  const [mfaChallengeRequired, setMfaChallengeRequired] = useState<boolean>(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaFactors, setMfaFactors] = useState<any[]>([]);
  const [mfaCode, setMfaCode] = useState<string>('');
  const [mfaBusy, setMfaBusy] = useState<boolean>(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [enrollData, setEnrollData] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingAuditLogs, setLoadingAuditLogs] = useState<boolean>(false);

  // Trial Claims state
  const [trialClaims, setTrialClaims] = useState<TrialClaimRecord[]>([]);
  const [loadingTrials, setLoadingTrials] = useState(false);
  const [trialFilter, setTrialFilter] = useState<'all' | 'pending' | 'stage1' | 'full' | 'clarification' | 'rejected'>('all');
  const [trialSearch, setTrialSearch] = useState('');
  const [trialStats, setTrialStats] = useState({
    total: 0,
    pending: 0,
    stage1Approved: 0,
    fullTrialActive: 0,
    clarification: 0,
    rejected: 0,
    flaggedDuplicates: 0,
    totalCreditDispatched: 0,
    totalCreditUsed: 0
  });
  const [actingClaim, setActingClaim] = useState<TrialClaimRecord | null>(null);
  const [clarificationModalOpen, setClarificationModalOpen] = useState(false);
  const [clarificationText, setClarificationText] = useState('');
  const [historyModalClaim, setHistoryModalClaim] = useState<TrialClaimRecord | null>(null);

  // Login form state (if not authenticated as admin)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Financial & Data states
  const [payments, setPayments] = useState<RazorpayPayment[]>([]);
  const [totalCollected, setTotalCollected] = useState<number>(0);
  const [netRevenue, setNetRevenue] = useState<number>(0);
  const [isLiveKey, setIsLiveKey] = useState<boolean>(false);
  const [keyIdPreview, setKeyIdPreview] = useState<string>('');
  const [loadingPayments, setLoadingPayments] = useState<boolean>(false);

  // Users & Wallets state
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [loadingUsers, setLoadingUsers] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState('');

  // Wallet Edit Modal
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editBalanceValue, setEditBalanceValue] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [isSavingWallet, setIsSavingWallet] = useState(false);

  // Transactions & Export Stats state
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [loadingTransactions, setLoadingTransactions] = useState(false);
  const [exportStats, setExportStats] = useState<ExportTrackerStats>(() => getCachedExportStats());

  // Keep Export Stats synchronized with transactions & live events
  useEffect(() => {
    calculateAdminExportCounts(transactions).then(stats => {
      setExportStats(stats);
    });
  }, [transactions]);

  useEffect(() => {
    const handleUpdate = (e: any) => {
      if (e?.detail) setExportStats(e.detail);
    };
    window.addEventListener('fivenest_export_count_updated', handleUpdate);
    return () => window.removeEventListener('fivenest_export_count_updated', handleUpdate);
  }, []);

  const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://fivenest-backend.onrender.com';

  // 1. Check active Supabase session on load
  useEffect(() => {
    const initAuth = async () => {
      setLoadingAuth(true);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user && session.user.email) {
          const userEmail = session.user.email.toLowerCase().trim();
          if (isAuthorizedAdmin(userEmail)) {
            setSessionUser({
              email: userEmail,
              id: session.user.id,
              name: session.user.user_metadata?.name || userEmail.split('@')[0]
            });
          } else {
            setSessionUser({ email: userEmail, id: session.user.id });
          }
        }
      } catch (e) {
        console.error("Auth check failed:", e);
      } finally {
        setLoadingAuth(false);
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_, session) => {
      if (session?.user?.email) {
        setSessionUser({
          email: session.user.email.toLowerCase().trim(),
          id: session.user.id,
          name: session.user.user_metadata?.name || session.user.email.split('@')[0]
        });
      } else {
        setSessionUser(null);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const getAdminAuthHeaders = async (): Promise<Record<string, string> | null> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return null;
    return { 'Authorization': `Bearer ${session.access_token}` };
  };

  // 2. Fetch Razorpay live payments from backend
  const fetchLivePayments = async () => {
    if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) return;
    setLoadingPayments(true);
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers) return;
      const res = await fetch(`${API_BASE_URL}/api/admin/live-payments`, { headers });
      if (res.ok) {
        const data = await res.json();
        setPayments(data.payments || []);
        setTotalCollected(data.totalCollected || 0);
        setNetRevenue(data.netRevenue || 0);
        setIsLiveKey(data.isLiveKey || false);
        setKeyIdPreview(data.keyIdPreview || '');
      } else {
        console.warn("Failed to fetch Razorpay payments:", await res.text());
      }
    } catch (e) {
      console.error("Error fetching live payments:", e);
    } finally {
      setLoadingPayments(false);
    }
  };

  // 3. Fetch User Accounts & Wallets via Verified Owner Backend Endpoint
  const fetchUsersAndWallets = async () => {
    if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) return;
    setLoadingUsers(true);
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers) return;
      const res = await fetch(`${API_BASE_URL}/api/admin/users-wallets`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.users)) {
          setUsers(data.users);
          return;
        }
      } else {
        console.warn("Failed to fetch users-wallets:", await res.text());
      }
    } catch (e) {
      console.error("Error fetching users:", e);
    } finally {
      setLoadingUsers(false);
    }
  };

  // 4. Fetch Credit & Export Transactions via Verified Owner Backend Endpoint
  const fetchTransactions = async () => {
    if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) return;
    setLoadingTransactions(true);
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers) return;
      const res = await fetch(`${API_BASE_URL}/api/admin/ledger`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.transactions)) {
          setTransactions(data.transactions);
          return;
        }
      } else {
        console.warn("Failed to fetch admin ledger:", await res.text());
      }
    } catch (e) {
      console.error("Error fetching transactions:", e);
    } finally {
      setLoadingTransactions(false);
    }
  };

  // 5. Fetch Trial Claims for Approval
  const fetchTrials = async () => {
    if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) return;
    setLoadingTrials(true);
    try {
      const res = await fetchAllTrialClaimsAdmin(sessionUser.email);
      if (res.success) {
        setTrialClaims(res.claims);
        setTrialStats(res.stats);
      }
    } catch (e) {
      console.error("Error fetching trials:", e);
    } finally {
      setLoadingTrials(false);
    }
  };

  // 6. Fetch Owner Audit Logs
  const fetchAuditLogs = async () => {
    if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) return;
    setLoadingAuditLogs(true);
    try {
      const headers = await getAdminAuthHeaders();
      if (!headers) return;
      const res = await fetch(`${API_BASE_URL}/api/admin/audit-logs`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.logs)) {
          setAuditLogs(data.logs);
        }
      }
    } catch (e) {
      console.warn('Error fetching audit logs:', e);
    } finally {
      setLoadingAuditLogs(false);
    }
  };

  // 7. Check & Manage Owner 2FA (Supabase TOTP MFA)
  const refreshMfaStatus = async (): Promise<boolean> => {
    try {
      const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      const { data: factorData } = await supabase.auth.mfa.listFactors();
      const verifiedFactors = (factorData?.totp || []).filter((f: any) => f.status === 'verified');
      setMfaFactors(verifiedFactors);

      if (aalData && aalData.nextLevel === 'aal2' && aalData.currentLevel !== 'aal2' && verifiedFactors.length > 0) {
        setMfaFactorId(verifiedFactors[0].id);
        setMfaChallengeRequired(true);
        return true; // MFA challenge required before showing dashboard
      }
      setMfaChallengeRequired(false);
      setMfaFactorId(verifiedFactors[0]?.id || null);
      return false;
    } catch {
      setMfaChallengeRequired(false);
      return false;
    }
  };

  const handleVerifyMfaChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaFactorId || !mfaCode.trim()) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { data: challengeData, error: cErr } = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
      if (cErr) throw cErr;

      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challengeData.id,
        code: mfaCode.trim()
      });
      if (vErr) throw vErr;

      setMfaCode('');
      setMfaChallengeRequired(false);
      toast.success('2FA verified! Welcome back, Primary Owner.');
      fetchLivePayments();
      fetchUsersAndWallets();
      fetchTransactions();
      fetchTrials();
      fetchAuditLogs();
    } catch (err: any) {
      setMfaError(err?.message || 'Invalid 6-digit authenticator code.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleStartMfaEnroll = async () => {
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `FiveNest Owner (${new Date().toISOString().slice(0, 10)})`
      });
      if (error) throw error;
      setEnrollData({
        id: data.id,
        qr: data.totp.qr_code,
        secret: data.totp.secret
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to start 2FA setup.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmMfaEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollData || !mfaCode.trim()) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { data: chData, error: cErr } = await supabase.auth.mfa.challenge({ factorId: enrollData.id });
      if (cErr) throw cErr;

      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId: enrollData.id,
        challengeId: chData.id,
        code: mfaCode.trim()
      });
      if (vErr) throw vErr;

      setEnrollData(null);
      setMfaCode('');
      await refreshMfaStatus();
      toast.success('Authenticator App 2FA is now active on fivenest.india@gmail.com!');
    } catch (err: any) {
      setMfaError(err?.message || 'Verification code invalid. Please try again.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (factorId: string) => {
    if (!confirm('Disable Authenticator App 2FA on fivenest.india@gmail.com?')) return;
    setMfaBusy(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      await refreshMfaStatus();
      toast.info('2FA factor removed.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to disable 2FA.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleSignOutOtherDevices = async () => {
    setMfaBusy(true);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' });
      if (error) throw error;
      toast.success('All other logged-in devices have been signed out immediately.');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to revoke other device sessions.');
    } finally {
      setMfaBusy(false);
    }
  };

  useEffect(() => {
    if (sessionUser && isAuthorizedAdmin(sessionUser.email)) {
      refreshMfaStatus().then((needsChallenge) => {
        if (!needsChallenge) {
          fetchLivePayments();
          fetchUsersAndWallets();
          fetchTransactions();
          fetchTrials();
          fetchAuditLogs();
        }
      });
    }
  }, [sessionUser]);

  // Handle Trial Decisions
  const handleApproveStage1 = async (claim: TrialClaimRecord) => {
    if (!sessionUser) return;
    const ok = window.confirm(`Approve Stage 1 for ${claim.businessName}?\n\nThis will credit ₹100 promotional balance to their workspace with 14-day validity.`);
    if (!ok) return;

    toast.loading(`Approving Stage 1 for ${claim.businessName}...`);
    const res = await submitAdminDecision({
      adminEmail: sessionUser.email,
      claimId: claim.id,
      action: 'approve_stage1',
      customAmount: 100
    });
    toast.dismiss();

    if (res.success) {
      toast.success(res.message || `Stage 1 approved: ₹100 credited!`);
      fetchTrials();
      fetchUsersAndWallets();
    } else {
      toast.error(res.error || 'Failed to approve Stage 1.');
    }
  };

  const handleApproveStage2 = async (claim: TrialClaimRecord) => {
    if (!sessionUser) return;
    const ok = window.confirm(`Confirm Onboarding & Release Stage 2 for ${claim.businessName}?\n\nThis will add an additional ₹400 promotional balance (total ₹500 trial).`);
    if (!ok) return;

    toast.loading(`Releasing Stage 2 bonus (+₹400) for ${claim.businessName}...`);
    const res = await submitAdminDecision({
      adminEmail: sessionUser.email,
      claimId: claim.id,
      action: 'approve_stage2_onboarding',
      customAmount: 400
    });
    toast.dismiss();

    if (res.success) {
      toast.success(res.message || `Onboarding verified: +₹400 credited!`);
      fetchTrials();
      fetchUsersAndWallets();
    } else {
      toast.error(res.error || 'Failed to release Stage 2.');
    }
  };

  const handleFastTrackFull = async (claim: TrialClaimRecord) => {
    if (!sessionUser) return;
    const ok = window.confirm(`Fast-track full ₹500 trial for ${claim.businessName}?\n\nThis will immediately grant the full ₹500 promotional credits with 14-day validity.`);
    if (!ok) return;

    toast.loading(`Fast-tracking full ₹500 trial for ${claim.businessName}...`);
    const res = await submitAdminDecision({
      adminEmail: sessionUser.email,
      claimId: claim.id,
      action: 'fast_track_full',
      customAmount: 500
    });
    toast.dismiss();

    if (res.success) {
      toast.success(res.message || `Fast-track approved: Full ₹500 credited!`);
      fetchTrials();
      fetchUsersAndWallets();
    } else {
      toast.error(res.error || 'Failed to fast-track trial.');
    }
  };

  const handleOpenClarificationModal = (claim: TrialClaimRecord) => {
    setActingClaim(claim);
    setClarificationText(claim.clarificationMessage || 'Please verify your mobile number or provide basic business proof.');
    setClarificationModalOpen(true);
  };

  const handleSubmitClarification = async () => {
    if (!sessionUser || !actingClaim) return;
    toast.loading('Sending clarification request...');
    const res = await submitAdminDecision({
      adminEmail: sessionUser.email,
      claimId: actingClaim.id,
      action: 'request_clarification',
      note: clarificationText
    });
    toast.dismiss();
    if (res.success) {
      toast.success('Clarification request recorded.');
      setClarificationModalOpen(false);
      setActingClaim(null);
      fetchTrials();
    } else {
      toast.error(res.error || 'Failed to request clarification.');
    }
  };

  const handleRejectClaim = async (claim: TrialClaimRecord) => {
    if (!sessionUser) return;
    const reason = window.prompt(`Enter rejection reason for ${claim.businessName}:`, 'Ineligible for trial offer (e.g. duplicate account or unverified business).');
    if (!reason) return;

    toast.loading(`Rejecting claim for ${claim.businessName}...`);
    const res = await submitAdminDecision({
      adminEmail: sessionUser.email,
      claimId: claim.id,
      action: 'reject',
      note: reason
    });
    toast.dismiss();

    if (res.success) {
      toast.success(`Claim rejected.`);
      fetchTrials();
    } else {
      toast.error(res.error || 'Failed to reject claim.');
    }
  };

  // Handle Admin Login
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setAuthError(null);

    const cleanEmail = loginEmail.toLowerCase().trim();
    if (!isAuthorizedAdmin(cleanEmail)) {
      setAuthError('Access restricted: Only authorized FiveNest owners have access.');
      setIsLoggingIn(false);
      return;
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: loginPassword
      });

      if (error) {
        setAuthError(error.message);
      } else if (data?.user) {
        setSessionUser({
          email: cleanEmail,
          id: data.user.id,
          name: data.user.user_metadata?.full_name || data.user.user_metadata?.name || cleanEmail.split('@')[0]
        });
        toast.success(`Welcome back, ${cleanEmail}`);
      }
    } catch (err: any) {
      setAuthError(err.message || 'Login failed');
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Handle Google Admin Login
  const handleGoogleAdminLogin = async () => {
    setAuthError(null);
    setIsLoggingIn(true);
    try {
      const returnUrl = window.location.origin + '/admin';
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: returnUrl,
          queryParams: {
            access_type: 'offline',
            prompt: 'select_account',
          }
        }
      });
      if (error) {
        const msg = error.message.toLowerCase();
        if (msg.includes('provider is not enabled') || msg.includes('disabled') || msg.includes('unsupported provider')) {
          setAuthError('Google Sign-In is not yet enabled in Supabase (Authentication → Providers → Google). Please use email & password or enable the provider.');
        } else {
          setAuthError(error.message);
        }
        setIsLoggingIn(false);
      }
    } catch (err: any) {
      setAuthError(err.message || 'Failed to start Google sign-in');
      setIsLoggingIn(false);
    }
  };

  // Handle Wallet Update via Backend (bypasses browser RLS restrictions)
  const handleSaveWalletAdjustment = async () => {
    if (!editingUser || !sessionUser) return;
    const newBal = parseFloat(editBalanceValue);
    if (isNaN(newBal) || newBal < 0) {
      toast.error('Please enter a valid positive balance.');
      return;
    }

    setIsSavingWallet(true);
    try {
      const authHeaders = await getAdminAuthHeaders();
      if (!authHeaders) {
        throw new Error('Owner authentication session expired. Please sign in again.');
      }

      // 1. Call Verified Backend Owner Endpoint with service-role permissions
      const res = await fetch(`${API_BASE_URL}/api/admin/adjust-wallet`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify({
          targetUserId: editingUser.id,
          targetEmail: editingUser.email,
          newBalance: newBal,
          note: editNote.trim() || `Manual adjustment by ${sessionUser.email} (Set to ₹${newBal.toFixed(2)})`
        })
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.error || 'Server failed to update wallet in database.');
      }

      toast.success(`Updated ${editingUser.name}'s wallet to ₹${newBal.toFixed(2)}`);
      setEditingUser(null);
      await fetchUsersAndWallets();
      await fetchTransactions();
    } catch (err: any) {
      console.error("Wallet adjustment failed:", err);
      toast.error(err.message || 'Failed to update wallet balance');
    } finally {
      setIsSavingWallet(false);
    }
  };

  // Wipe Test Wallets (Main Account Exclusive)
  const handleWipeTestWallets = async () => {
    if (!sessionUser || sessionUser.email !== 'fivenest.india@gmail.com') {
      toast.error('Only the main owner account (fivenest.india@gmail.com) can wipe test balances.');
      return;
    }

    if (!confirm("Are you sure you want to reset all test accounts' wallet balances to ₹0.00?\n\nYour main account fivenest.india@gmail.com will be completely preserved.")) {
      return;
    }

    try {
      const authHeaders = await getAdminAuthHeaders();
      if (!authHeaders) {
        toast.error('Owner authentication session expired. Please sign in again.');
        return;
      }

      const res = await fetch(`${API_BASE_URL}/api/admin/wipe-test-wallets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify({})
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success('All non-admin test balances reset to ₹0.00!');
      } else {
        toast.error(data.error || 'Failed to wipe balances.');
      }
      await fetchUsersAndWallets();
      await fetchTransactions();
    } catch (e) {
      toast.error('Error executing test wipe.');
    }
  };

  // Sign out
  const handleSignOut = async () => {
    await supabase.auth.signOut();
    localStorage.removeItem('fivenest_active_user');
    setSessionUser(null);
    toast.info('Signed out of admin dashboard');
  };

  // Filtered Users
  const filteredUsers = users.filter(u => 
    u.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
    u.id.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Total active wallet liability
  const totalWalletCredits = users.reduce((acc, u) => acc + (u.balance || 0), 0);

  // If loading session
  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-[#090D16] text-white flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <RefreshCw size={28} className="animate-spin text-[#E4572E]" />
          <span className="text-sm font-bold text-gray-400">Authenticating FiveNest Command Center...</span>
        </div>
      </div>
    );
  }

  // If not logged in OR not an authorized admin
  if (!sessionUser || !isAuthorizedAdmin(sessionUser.email)) {
    return (
      <div className="min-h-screen bg-[#070A12] text-white flex items-center justify-center p-4 font-sans relative overflow-hidden">
        {/* Glow ambient background */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-[#E4572E]/10 rounded-full blur-[120px] pointer-events-none" />

        <div className="w-full max-w-md bg-[#0F1422] border border-white/10 rounded-2xl p-8 relative z-10 shadow-2xl">
          <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-[#E4572E]/15 border border-[#E4572E]/30 text-[#E4572E] mx-auto mb-5 shadow-lg shadow-[#E4572E]/10">
            <ShieldCheck size={30} />
          </div>

          <div className="text-center mb-6">
            <h1 className="text-2xl font-black tracking-tight text-white mb-1">
              Design & Financial Dashboard
            </h1>
            <p className="text-xs text-gray-400">
              Restricted Access • Authorized FiveNest Owners Only
            </p>
          </div>

          {sessionUser && !isAuthorizedAdmin(sessionUser.email) ? (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-center mb-6">
              <p className="text-sm text-red-400 font-semibold mb-2">
                Access Denied for <span className="font-mono text-white">{sessionUser.email}</span>
              </p>
              <p className="text-xs text-gray-400 mb-4">
                This account does not have permission to view live transactions or control user wallets.
              </p>
              <button
                onClick={handleSignOut}
                className="w-full py-2.5 px-4 bg-white/10 hover:bg-white/15 text-white rounded-lg text-xs font-bold transition-all"
              >
                Sign In With Different Account
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* One-click Google Admin Login */}
              <button
                type="button"
                onClick={handleGoogleAdminLogin}
                disabled={isLoggingIn}
                className="w-full py-3 px-4 bg-white hover:bg-gray-100 text-gray-900 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2.5 shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isLoggingIn ? <RefreshCw size={15} className="animate-spin text-gray-700" /> : <GoogleIcon />}
                <span>Sign in with Google (Authorized Owners)</span>
              </button>

              <div className="flex items-center my-3 gap-3">
                <div className="flex-1 h-px bg-white/10" />
                <span className="text-[10px] text-gray-400 uppercase tracking-widest font-semibold">or email & password</span>
                <div className="flex-1 h-px bg-white/10" />
              </div>

              <form onSubmit={handleAdminLogin} className="space-y-4">
                {authError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-xs font-medium">
                    {authError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-300 uppercase tracking-wider mb-1.5">
                    Admin Email
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="fivenest.india@gmail.com"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/40 border border-white/15 rounded-xl text-white text-sm focus:outline-none focus:border-[#E4572E] transition-all"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-300 uppercase tracking-wider mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="••••••••••••"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/40 border border-white/15 rounded-xl text-white text-sm focus:outline-none focus:border-[#E4572E] transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoggingIn}
                  className="w-full py-3 bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white font-extrabold rounded-xl shadow-lg shadow-[#E4572E]/25 hover:opacity-95 transition-all text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isLoggingIn ? <RefreshCw size={16} className="animate-spin" /> : <Lock size={16} />}
                  {isLoggingIn ? 'Verifying Credentials...' : 'Authenticate & Open Dashboard'}
                </button>

                <div className="pt-2 text-center">
                  <span className="text-[11px] text-gray-500">
                    Authorized Owner Only: fivenest.india@gmail.com
                  </span>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mfaChallengeRequired) {
    return (
      <div className="min-h-screen bg-[#070A12] text-white flex items-center justify-center p-4 font-sans relative overflow-hidden">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[500px] h-[500px] bg-emerald-500/10 rounded-full blur-[120px] pointer-events-none" />
        <div className="w-full max-w-md bg-[#0F1422] border border-white/10 rounded-2xl p-8 relative z-10 shadow-2xl">
          <div className="flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 mx-auto mb-5">
            <ShieldCheck size={30} />
          </div>
          <div className="text-center mb-6">
            <h1 className="text-xl font-black text-white mb-1">2FA Verification Required</h1>
            <p className="text-xs text-gray-400">
              Enter the 6-digit code from your Authenticator App for <span className="text-white font-mono">{sessionUser.email}</span>
            </p>
          </div>
          <form onSubmit={handleVerifyMfaChallenge} className="space-y-4">
            {mfaError && (
              <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-xs font-medium">
                {mfaError}
              </div>
            )}
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              required
              placeholder="000000"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="w-full px-4 py-3 bg-black/40 border border-white/15 rounded-xl text-white font-mono text-center text-2xl tracking-[0.4em] focus:outline-none focus:border-emerald-400 transition-all"
            />
            <button
              type="submit"
              disabled={mfaBusy || mfaCode.length !== 6}
              className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-500 text-black font-extrabold rounded-xl shadow-lg hover:opacity-95 transition-all text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {mfaBusy ? <RefreshCw size={16} className="animate-spin" /> : <Lock size={16} />}
              <span>{mfaBusy ? 'Verifying Code...' : 'Verify & Unlock Command Center'}</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full py-2 text-xs text-gray-400 hover:text-white transition-colors"
            >
              Sign Out
            </button>
          </form>
        </div>
      </div>
    );
  }

  const isMainOwner = sessionUser.email === 'fivenest.india@gmail.com';

  return (
    <div className="min-h-screen bg-[#070A12] text-white font-sans antialiased">
      {/* ── TOP HEADER / IDENTITY ── */}
      <header className="border-b border-white/10 bg-[#0B0F1A]/80 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#E4572E] to-[#EA580C] flex items-center justify-center font-black text-white text-base shadow-lg shadow-[#E4572E]/30">
              FN
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-base tracking-tight text-white">FiveNest Command</span>
                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-[#E4572E]/20 text-[#E4572E] border border-[#E4572E]/30 tracking-wider">
                  Live Master
                </span>
              </div>
              <span className="text-[11px] text-gray-400">Design Studio & Payment Operations</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Live Key Status Pill */}
            <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
              isLiveKey 
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' 
                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
            }`}>
              <span className={`w-2 h-2 rounded-full ${isLiveKey ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
              <span>{isLiveKey ? 'Razorpay Live' : 'Razorpay Test'}</span>
            </div>

            {/* User Badge */}
            <div className="flex items-center gap-2 bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl">
              <div className="w-6 h-6 rounded-full bg-[#E4572E] flex items-center justify-center text-[11px] font-black text-white">
                {sessionUser.email[0].toUpperCase()}
              </div>
              <div className="text-left hidden md:block">
                <div className="text-xs font-bold text-gray-200 leading-none">
                  {sessionUser.email}
                </div>
                <div className="text-[10px] font-semibold text-[#E4572E] mt-0.5">
                  {isMainOwner ? '⭐ Primary Owner' : 'Authorized Admin'}
                </div>
              </div>
            </div>

            {/* Link to Studio */}
            <a
              href="/production"
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold transition-all flex items-center gap-1.5"
            >
              <Layers size={14} />
              <span className="hidden sm:inline">Studio</span>
            </a>

            {/* Sign Out */}
            <button
              onClick={handleSignOut}
              title="Sign Out"
              className="p-2 text-gray-400 hover:text-white rounded-xl hover:bg-white/10 transition-colors"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* ── MAIN DASHBOARD CONTENT ── */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* ── TOP KPI METRIC CARDS ── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {/* Card 1: Live Net Revenue */}
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-5 relative overflow-hidden shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Total Live Net Revenue</span>
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
                <TrendingUp size={18} />
              </div>
            </div>
            <div className="text-3xl font-black text-white tracking-tight">
              ₹{netRevenue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
            <div className="flex items-center gap-2 mt-2 text-xs text-gray-400">
              <span className="text-emerald-400 font-bold">{payments.filter(p => p.status === 'captured').length} captured</span>
              <span>via Razorpay</span>
            </div>
          </div>

          {/* Card 2: Active Client Wallet Pool */}
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-5 relative overflow-hidden shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Client Wallets Total</span>
              <div className="w-8 h-8 rounded-lg bg-cyan-500/10 text-cyan-400 flex items-center justify-center">
                <Wallet size={18} />
              </div>
            </div>
            <div className="text-3xl font-black text-white tracking-tight">
              ₹{totalWalletCredits.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
            <div className="flex items-center gap-2 mt-2 text-xs text-gray-400">
              <span>Circulating studio credit balance</span>
            </div>
          </div>

          {/* Card 3: Registered Clients */}
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-5 relative overflow-hidden shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Client Accounts</span>
              <div className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center">
                <Users size={18} />
              </div>
            </div>
            <div className="text-3xl font-black text-white tracking-tight">
              {users.length}
            </div>
            <div className="flex items-center gap-2 mt-2 text-xs text-gray-400">
              <span>Full control over every balance</span>
            </div>
          </div>

          {/* Card 4: Exports & Ledger Jobs */}
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-5 relative overflow-hidden shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-gray-400">Total Export Jerseys</span>
              <div className="w-8 h-8 rounded-lg bg-[#E4572E]/10 text-[#E4572E] flex items-center justify-center">
                <Download size={18} />
              </div>
            </div>
            <div className="text-3xl font-black text-white tracking-tight flex items-baseline gap-2">
              <span>{(exportStats.totalExportJerseys ?? exportStats.totalExportFiles).toLocaleString()}</span>
              {(exportStats.todayExportJerseys ?? exportStats.todayExportFiles) > 0 && (
                <span className="text-[11px] font-black text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/25">
                  +{(exportStats.todayExportJerseys ?? exportStats.todayExportFiles)} today
                </span>
              )}
            </div>
            <div className="flex items-center justify-between mt-2 text-xs text-gray-400">
              <span>{transactions.length} total ledger jobs</span>
              <span className="text-orange-400 font-semibold text-[11px] flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                Live on fivenest.in
              </span>
            </div>
          </div>
        </div>

        {/* ── TABS NAVIGATION BAR ── */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-white/10 pb-4 mb-6">
          <div className="flex flex-wrap bg-[#0F1422] p-1 rounded-xl border border-white/10 gap-1">
            <button
              onClick={() => setActiveTab('trials')}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                activeTab === 'trials' 
                  ? 'bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white shadow-md' 
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Sparkles size={15} />
              <span>Trial Approvals (₹500 Offer)</span>
              {trialStats.pending > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-black">
                  {trialStats.pending}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('payments')}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                activeTab === 'payments' 
                  ? 'bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white shadow-md' 
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <CreditCard size={15} />
              Live Razorpay Payments ({payments.length})
            </button>
            <button
              onClick={() => setActiveTab('users')}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                activeTab === 'users' 
                  ? 'bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white shadow-md' 
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Users size={15} />
              User Wallets & Accounts ({users.length})
            </button>
            <button
              onClick={() => setActiveTab('exports')}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                activeTab === 'exports' 
                  ? 'bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white shadow-md' 
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <Receipt size={15} />
              Studio Ledger ({transactions.length})
            </button>
            <button
              onClick={() => {
                setActiveTab('security');
                fetchAuditLogs();
              }}
              className={`px-4 py-2 rounded-lg text-xs font-extrabold transition-all flex items-center gap-2 ${
                activeTab === 'security' 
                  ? 'bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white shadow-md' 
                  : 'text-gray-400 hover:text-white'
              }`}
            >
              <ShieldCheck size={15} />
              <span>Security & Audit</span>
              {mfaFactors.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-black">
                  2FA
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            {isMainOwner && (
              <button
                onClick={handleWipeTestWallets}
                className="px-3.5 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                title="Wipe all non-admin test balances to ₹0.00"
              >
                <Trash2 size={14} />
                <span>Wipe Test Credits</span>
              </button>
            )}

            <button
              onClick={() => {
                fetchLivePayments();
                fetchUsersAndWallets();
                fetchTransactions();
                fetchTrials();
                fetchAuditLogs();
                toast.info("Refreshed live transaction and account data");
              }}
              className="px-3.5 py-2 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} className={loadingPayments || loadingUsers || loadingTrials ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* ── TAB 1: LIVE RAZORPAY PAYMENTS ── */}
        {activeTab === 'payments' && (
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <CreditCard size={20} className="text-[#E4572E]" />
                  Real-Time Razorpay Collections
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Connected directly to your Live Razorpay Key ({keyIdPreview})
                </p>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-gray-400">Total Captured:</span>
                <span className="font-extrabold text-emerald-400 text-sm">
                  ₹{totalCollected.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/30 border-b border-white/10 text-gray-400 font-bold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Payment ID</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Date & Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-medium">
                  {loadingPayments ? (
                    <tr>
                      <td colSpan={7} className="text-center py-12 text-gray-400">
                        <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-[#E4572E]" />
                        Fetching live Razorpay payments...
                      </td>
                    </tr>
                  ) : payments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="text-center py-12 text-gray-400">
                        No payments found yet on your configured Razorpay account.
                      </td>
                    </tr>
                  ) : (
                    payments.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-4 font-mono font-bold text-white">
                          {p.id}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-white font-semibold">{p.email}</div>
                          <div className="text-[10px] text-gray-400 truncate max-w-[200px]">{p.description}</div>
                        </td>
                        <td className="py-3 px-4 text-gray-300 font-mono">
                          {p.contact}
                        </td>
                        <td className="py-3 px-4">
                          <span className="capitalize px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300 text-[11px] font-bold">
                            {p.method}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-extrabold text-white text-sm">
                          ₹{p.amount.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                            p.status === 'captured' 
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' 
                              : p.status === 'failed' 
                              ? 'bg-red-500/15 text-red-400 border border-red-500/30' 
                              : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          }`}>
                            {p.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right text-gray-400 whitespace-nowrap">
                          {new Date(p.createdAt).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short'
                          })}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── TAB: TRIAL APPROVALS (₹500 FREE OFFER) ── */}
        {activeTab === 'trials' && (
          <div className="space-y-6">
            {/* Top Metric Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-[#0F1422] border border-amber-500/25 p-4 rounded-2xl relative overflow-hidden">
                <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block mb-1">
                  ⏳ Pending Review
                </span>
                <span className="text-3xl font-black text-white">{trialStats.pending}</span>
                <span className="text-[11px] text-gray-400 block mt-1">Awaiting mobile/business check</span>
              </div>
              <div className="bg-[#0F1422] border border-orange-500/25 p-4 rounded-2xl relative overflow-hidden">
                <span className="text-xs font-bold text-orange-400 uppercase tracking-wider block mb-1">
                  🎯 Stage 1 Active (₹100)
                </span>
                <span className="text-3xl font-black text-white">{trialStats.stage1Approved}</span>
                <span className="text-[11px] text-gray-400 block mt-1">Ready for Stage 2 onboarding</span>
              </div>
              <div className="bg-[#0F1422] border border-emerald-500/25 p-4 rounded-2xl relative overflow-hidden">
                <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider block mb-1">
                  🌟 Full Trial (₹500)
                </span>
                <span className="text-3xl font-black text-white">{trialStats.fullTrialActive}</span>
                <span className="text-[11px] text-gray-400 block mt-1">Fully onboarded businesses</span>
              </div>
              <div className="bg-[#0F1422] border border-red-500/25 p-4 rounded-2xl relative overflow-hidden">
                <span className="text-xs font-bold text-red-400 uppercase tracking-wider block mb-1">
                  ⚠️ Flagged Duplicates
                </span>
                <span className="text-3xl font-black text-white">{trialStats.flaggedDuplicates}</span>
                <span className="text-[11px] text-gray-400 block mt-1">Same phone / business / IP</span>
              </div>
            </div>

            {/* Trial Table Card */}
            <div className="bg-[#0F1422] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
              <div className="p-5 border-b border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Sparkles size={20} className="text-[#E4572E]" />
                    Business Trial Approvals (₹500 Offer)
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Release ₹100 on business approval (14-day validity) + ₹400 after onboarding call
                  </p>
                </div>

                {/* Search bar */}
                <div className="relative w-full sm:w-72">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    placeholder="Search business, phone, email..."
                    value={trialSearch}
                    onChange={(e) => setTrialSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-black/40 border border-white/10 rounded-xl text-xs text-white focus:outline-none focus:border-[#E4572E]"
                  />
                </div>
              </div>

              {/* Filter pills */}
              <div className="px-5 py-3 bg-black/20 border-b border-white/5 flex flex-wrap gap-2 text-xs">
                {(['all', 'pending', 'stage1', 'full', 'clarification', 'rejected'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setTrialFilter(f)}
                    className={`px-3 py-1.5 rounded-lg font-bold capitalize transition-all cursor-pointer ${
                      trialFilter === f
                        ? 'bg-[#E4572E] text-white shadow-sm'
                        : 'bg-white/5 text-gray-400 hover:text-white'
                    }`}
                  >
                    {f === 'stage1' ? `Stage 1 (₹100) (${trialStats.stage1Approved})` : f === 'full' ? `Full Trial (₹500) (${trialStats.fullTrialActive})` : f === 'pending' ? `Pending (${trialStats.pending})` : f}
                  </button>
                ))}
              </div>

              {/* Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-black/30 border-b border-white/10 text-gray-400 font-bold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="py-3 px-4">Business & Owner</th>
                      <th className="py-3 px-4">Verified Mobile</th>
                      <th className="py-3 px-4">Location / GST</th>
                      <th className="py-3 px-4">Risk & Duplicate Check</th>
                      <th className="py-3 px-4 text-center">Status & Balance</th>
                      <th className="py-3 px-4 text-center">Validity</th>
                      <th className="py-3 px-4 text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-medium">
                    {loadingTrials ? (
                      <tr>
                        <td colSpan={7} className="text-center py-12 text-gray-400">
                          <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-[#E4572E]" />
                          Loading trial claims...
                        </td>
                      </tr>
                    ) : trialClaims.filter((c) => {
                      if (trialFilter === 'pending' && c.stage !== 'pending_review') return false;
                      if (trialFilter === 'stage1' && c.stage !== 'approved_stage1') return false;
                      if (trialFilter === 'full' && c.stage !== 'active_full_trial') return false;
                      if (trialFilter === 'clarification' && c.stage !== 'clarification_requested') return false;
                      if (trialFilter === 'rejected' && c.stage !== 'rejected') return false;
                      if (trialSearch.trim()) {
                        const q = trialSearch.toLowerCase().trim();
                        const matchBiz = (c.businessName || '').toLowerCase().includes(q);
                        const matchOwner = (c.ownerName || '').toLowerCase().includes(q);
                        const matchPhone = (c.mobile || '').includes(q);
                        const matchEmail = (c.userEmail || '').toLowerCase().includes(q);
                        return matchBiz || matchOwner || matchPhone || matchEmail;
                      }
                      return true;
                    }).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center py-12 text-gray-400">
                          No trial claims found in this view.
                        </td>
                      </tr>
                    ) : (
                      trialClaims.filter((c) => {
                        if (trialFilter === 'pending' && c.stage !== 'pending_review') return false;
                        if (trialFilter === 'stage1' && c.stage !== 'approved_stage1') return false;
                        if (trialFilter === 'full' && c.stage !== 'active_full_trial') return false;
                        if (trialFilter === 'clarification' && c.stage !== 'clarification_requested') return false;
                        if (trialFilter === 'rejected' && c.stage !== 'rejected') return false;
                        if (trialSearch.trim()) {
                          const q = trialSearch.toLowerCase().trim();
                          const matchBiz = (c.businessName || '').toLowerCase().includes(q);
                          const matchOwner = (c.ownerName || '').toLowerCase().includes(q);
                          const matchPhone = (c.mobile || '').includes(q);
                          const matchEmail = (c.userEmail || '').toLowerCase().includes(q);
                          return matchBiz || matchOwner || matchPhone || matchEmail;
                        }
                        return true;
                      }).map((c) => {
                        const cleanDigits = (c.mobile || '').replace(/\D/g, '');
                        const waNumber = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
                        
                        let daysRemaining = 0;
                        if (c.expiresAt) {
                          const diff = new Date(c.expiresAt).getTime() - Date.now();
                          daysRemaining = Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
                        }

                        return (
                          <tr key={c.id} className="hover:bg-white/[0.02] transition-colors">
                            {/* Business & Owner */}
                            <td className="py-3.5 px-4">
                              <div className="text-white font-bold text-sm flex items-center gap-1.5">
                                <Building2 size={14} className="text-[#E4572E]" />
                                <span>{c.businessName}</span>
                              </div>
                              <div className="text-gray-300 text-[11px] mt-0.5">Contact: {c.ownerName}</div>
                              <div className="text-gray-500 font-mono text-[10px]">{c.userEmail}</div>
                            </td>

                            {/* Mobile with WhatsApp */}
                            <td className="py-3.5 px-4">
                              <div className="font-mono text-gray-200 font-bold">{c.mobile}</div>
                              <a
                                href={`https://wa.me/${waNumber}?text=${encodeURIComponent(`Hi ${c.ownerName}, thank you for registering ${c.businessName} on FiveNest! I am following up on your ₹500 production credit trial.`)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold mt-1"
                              >
                                <MessageSquare size={12} />
                                <span>WhatsApp Call/Chat</span>
                              </a>
                            </td>

                            {/* Location & GST */}
                            <td className="py-3.5 px-4 text-gray-300">
                              <div>{c.city || 'N/A'}{c.state ? `, ${c.state}` : ''}</div>
                              {c.gstin && (
                                <div className="text-[10px] font-mono text-gray-500 mt-0.5">GST: {c.gstin}</div>
                              )}
                            </td>

                            {/* Duplicate & Risk Check */}
                            <td className="py-3.5 px-4">
                              <div className="space-y-1">
                                {c.flags?.phoneMatch && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-red-500/20 text-red-400 border border-red-500/30 text-[10px] font-bold">
                                    ⚠️ Duplicate Phone
                                  </span>
                                )}
                                {c.flags?.businessMatch && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] font-bold">
                                    ⚠️ Business Match
                                  </span>
                                )}
                                {c.flags?.ipMatch && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                    ⚠️ IP Match
                                  </span>
                                )}
                                {!c.flags?.phoneMatch && !c.flags?.businessMatch && !c.flags?.ipMatch && (
                                  <span className="inline-block px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-bold">
                                    ✓ Verified Clean
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Status & Balance */}
                            <td className="py-3.5 px-4 text-center">
                              <div className="mb-1">
                                {c.stage === 'pending_review' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[10px] font-black uppercase">
                                    Pending Review
                                  </span>
                                )}
                                {c.stage === 'approved_stage1' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-orange-500/15 text-orange-400 border border-orange-500/30 text-[10px] font-black uppercase">
                                    Stage 1 (₹100)
                                  </span>
                                )}
                                {c.stage === 'active_full_trial' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase">
                                    Full Trial (₹500)
                                  </span>
                                )}
                                {c.stage === 'clarification_requested' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30 text-[10px] font-black uppercase">
                                    Clarification
                                  </span>
                                )}
                                {c.stage === 'rejected' && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-400 border border-red-500/30 text-[10px] font-black uppercase">
                                    Rejected
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-gray-300">
                                Bal: <strong className="text-white">₹{(c.promoBalance || 0).toFixed(2)}</strong> / ₹{c.creditGranted || 0}
                              </div>
                            </td>

                            {/* Validity */}
                            <td className="py-3.5 px-4 text-center text-xs">
                              {c.expiresAt ? (
                                <div>
                                  <span className="font-bold text-white">{daysRemaining} days left</span>
                                  <div className="text-[10px] text-gray-500">
                                    Exp: {new Date(c.expiresAt).toLocaleDateString()}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-gray-500 text-[11px]">14d on approval</span>
                              )}
                            </td>

                            {/* Actions */}
                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                {/* Actions for pending review or clarification */}
                                {(c.stage === 'pending_review' || c.stage === 'clarification_requested') && (
                                  <>
                                    <button
                                      onClick={() => handleApproveStage1(c)}
                                      className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold shadow-sm transition-colors cursor-pointer"
                                      title="Approve business details and release ₹100 trial credit"
                                    >
                                      ✓ Approve ₹100
                                    </button>
                                    <button
                                      onClick={() => handleFastTrackFull(c)}
                                      className="px-2 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                                      title="Grant full ₹500 immediately without 2-stage split"
                                    >
                                      ⚡ Full ₹500
                                    </button>
                                    <button
                                      onClick={() => handleOpenClarificationModal(c)}
                                      className="px-2 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-lg text-[11px] font-bold cursor-pointer"
                                      title="Request more business details from user"
                                    >
                                      💬 Details
                                    </button>
                                    <button
                                      onClick={() => handleRejectClaim(c)}
                                      className="px-2 py-1.5 bg-red-500/20 hover:bg-red-500/30 text-red-400 border border-red-500/40 rounded-lg text-[11px] font-bold cursor-pointer"
                                      title="Reject claim as duplicate or ineligible"
                                    >
                                      ✕
                                    </button>
                                  </>
                                )}

                                {/* Actions for Stage 1: Release Stage 2 Onboarding */}
                                {c.stage === 'approved_stage1' && (
                                  <>
                                    <button
                                      onClick={() => handleApproveStage2(c)}
                                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[11px] font-bold shadow-sm transition-colors cursor-pointer"
                                      title="Confirm onboarding and release remaining ₹400 bonus"
                                    >
                                      🚀 Release ₹400
                                    </button>
                                    <a
                                      href={`https://wa.me/${waNumber}?text=${encodeURIComponent(`Hi ${c.ownerName}, I noticed you've been using your Stage 1 credits on FiveNest! Let's do a quick 3-minute onboarding call so I can release your final ₹400 credit.`)}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="px-2 py-1.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-lg text-[11px] font-bold"
                                    >
                                      WhatsApp
                                    </a>
                                  </>
                                )}

                                {/* View History button */}
                                <button
                                  onClick={() => setHistoryModalClaim(c)}
                                  className="px-2 py-1.5 bg-white/5 hover:bg-white/10 text-gray-300 rounded-lg text-[11px] font-semibold"
                                  title="View audit trail and decision history"
                                >
                                  History
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 2: USER ACCOUNTS & WALLET CONTROL ── */}
        {activeTab === 'users' && (
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Users size={20} className="text-[#E4572E]" />
                  User Logins & Wallet Control
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Direct management: Edit, add, deduct, or reset any user's balance whenever you want
                </p>
              </div>

              {/* Search bar */}
              <div className="relative w-full sm:w-72">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search user name or ID..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-black/40 border border-white/10 rounded-xl text-xs text-white focus:outline-none focus:border-[#E4572E] transition-all"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/30 border-b border-white/10 text-gray-400 font-bold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">User UUID</th>
                    <th className="py-3 px-4 text-right">Current Balance</th>
                    <th className="py-3 px-4 text-center">Account Role</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-medium">
                  {loadingUsers ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-gray-400">
                        <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-[#E4572E]" />
                        Loading user accounts...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-gray-400">
                        No accounts match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isOwner = u.id === sessionUser.id || u.email === 'fivenest.india@gmail.com';
                      return (
                        <tr key={u.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-gray-700 to-gray-600 flex items-center justify-center font-bold text-white text-xs">
                                {u.name[0]?.toUpperCase() || 'U'}
                              </div>
                              <div>
                                <div className="font-bold text-white text-sm">{u.name}</div>
                                <div className="text-[11px] text-gray-400 font-mono">{u.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-gray-400 text-[11px]">
                            {u.id}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <span className="font-extrabold text-base text-emerald-400">
                              ₹{u.balance.toFixed(2)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-center">
                            {isOwner ? (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#E4572E]/15 text-[#E4572E] border border-[#E4572E]/30">
                                Primary Owner
                              </span>
                            ) : (
                              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-white/5 text-gray-300 border border-white/10">
                                Client
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <button
                              onClick={() => {
                                setEditingUser(u);
                                setEditBalanceValue(u.balance.toString());
                                setEditNote('');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#E4572E]/15 hover:bg-[#E4572E]/25 text-[#E4572E] border border-[#E4572E]/30 text-xs font-bold transition-all flex items-center gap-1.5 ml-auto cursor-pointer"
                            >
                              <Edit3 size={13} />
                              <span>Edit Wallet</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── TAB 3: STUDIO EXPORT & TRANSACTION LEDGER ── */}
        {activeTab === 'exports' && (
          <div className="bg-[#0F1422] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Receipt size={20} className="text-[#E4572E]" />
                  Production Export & Credit Ledger
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Complete audit history of wallet charges, topups, and sublimation print jobs
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="px-3 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  Live Counting Active
                </span>
              </div>
            </div>

            {/* Quick Export Metrics Banner */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-black/40 border-b border-white/10 text-xs">
              <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                <span className="text-gray-400 block text-[10px] font-bold uppercase tracking-wider">Total Jerseys Exported</span>
                <span className="text-lg font-black text-white">{(exportStats.totalExportJerseys ?? exportStats.totalExportFiles).toLocaleString()}</span>
              </div>
              <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                <span className="text-gray-400 block text-[10px] font-bold uppercase tracking-wider">Jerseys Exported Today</span>
                <span className="text-lg font-black text-emerald-400">+{(exportStats.todayExportJerseys ?? exportStats.todayExportFiles).toLocaleString()}</span>
              </div>
              <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                <span className="text-gray-400 block text-[10px] font-bold uppercase tracking-wider">Today's Batches</span>
                <span className="text-lg font-black text-amber-400">{exportStats.todayExportJobs}</span>
              </div>
              <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                <span className="text-gray-400 block text-[10px] font-bold uppercase tracking-wider">Total Ledger Activity</span>
                <span className="text-lg font-black text-purple-400">{transactions.length}</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-black/30 border-b border-white/10 text-gray-400 font-bold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Transaction Type</th>
                    <th className="py-3 px-4">User ID</th>
                    <th className="py-3 px-4">Description</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Date & Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-medium">
                  {loadingTransactions ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-gray-400">
                        <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-[#E4572E]" />
                        Loading ledger activity...
                      </td>
                    </tr>
                  ) : transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-12 text-gray-400">
                        No ledger transactions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    transactions.map((t, idx) => {
                      const isCredit =
                        t.transaction_type === 'topup' ||
                        t.transaction_type === 'admin_credit' ||
                        t.transaction_type === 'refund_credit' ||
                        t.transaction_type === 'promo_trial_credit' ||
                        String(t.transaction_type || '').toLowerCase().includes('refund');
                      return (
                        <tr key={t.id || idx} className="hover:bg-white/[0.02] transition-colors">
                          <td className="py-3.5 px-4">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                              isCredit 
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' 
                                : 'bg-red-500/15 text-red-400 border border-red-500/30'
                            }`}>
                              {isCredit ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
                              {t.transaction_type}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-gray-400 text-[11px]">
                            {t.user_id}
                          </td>
                          <td className="py-3.5 px-4 text-white font-medium">
                            {t.description}
                          </td>
                          <td className={`py-3.5 px-4 text-right font-extrabold text-sm ${
                            isCredit ? 'text-emerald-400' : 'text-red-400'
                          }`}>
                            {isCredit ? '+' : '-'}₹{t.amount.toFixed(2)}
                          </td>
                          <td className="py-3.5 px-4 text-right text-gray-400 whitespace-nowrap">
                            {new Date(t.created_at).toLocaleString('en-IN', {
                              dateStyle: 'medium',
                              timeStyle: 'short'
                            })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── TAB 5: SECURITY, 2FA & OWNER AUDIT TRAIL ── */}
        {activeTab === 'security' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* 2FA Authenticator Card */}
              <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-6 shadow-2xl">
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                      <ShieldCheck size={20} className="text-emerald-400" />
                      Owner 2-Factor Authentication (2FA)
                    </h2>
                    <p className="text-xs text-gray-400 mt-1">
                      Require a 6-digit Authenticator App code whenever <span className="text-white font-mono">fivenest.india@gmail.com</span> accesses the Command Center from any device.
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                    mfaFactors.length > 0
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                  }`}>
                    {mfaFactors.length > 0 ? '2FA Active' : 'Not Configured'}
                  </span>
                </div>

                {mfaFactors.length > 0 ? (
                  <div className="space-y-3">
                    {mfaFactors.map((factor: any) => (
                      <div key={factor.id} className="flex items-center justify-between p-3.5 bg-black/40 border border-emerald-500/20 rounded-xl">
                        <div>
                          <div className="text-sm font-bold text-white">{factor.friendly_name || 'Authenticator App (TOTP)'}</div>
                          <div className="text-[11px] text-emerald-400 font-mono mt-0.5">Status: Verified • Cross-Device Protected</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDisableMfa(factor.id)}
                          disabled={mfaBusy}
                          className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                ) : enrollData ? (
                  <form onSubmit={handleConfirmMfaEnroll} className="space-y-4 bg-black/40 border border-white/10 rounded-xl p-4">
                    <p className="text-xs text-gray-300 font-semibold">
                      1. Scan this QR code in Google Authenticator, Authy, or 1Password:
                    </p>
                    <div className="flex flex-col sm:flex-row items-center gap-4">
                      <div className="bg-white p-2.5 rounded-xl shrink-0">
                        <img src={enrollData.qr} alt="2FA QR Code" className="w-36 h-36" />
                      </div>
                      <div className="text-xs text-gray-400 space-y-2 min-w-0">
                        <div>Or enter setup key manually:</div>
                        <div className="font-mono text-white bg-black/60 px-2.5 py-1.5 rounded-lg border border-white/10 break-all select-all">
                          {enrollData.secret}
                        </div>
                      </div>
                    </div>
                    {mfaError && (
                      <div className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-xs">{mfaError}</div>
                    )}
                    <div>
                      <label className="block text-[11px] font-bold text-gray-300 uppercase tracking-wider mb-1.5">
                        2. Enter 6-Digit Verification Code
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={6}
                          required
                          placeholder="123456"
                          value={mfaCode}
                          onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          className="flex-1 px-3.5 py-2 bg-black/50 border border-white/15 rounded-xl text-white font-mono text-base tracking-[0.25em] focus:outline-none focus:border-[#E4572E]"
                        />
                        <button
                          type="submit"
                          disabled={mfaBusy || mfaCode.length !== 6}
                          className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold rounded-xl text-xs disabled:opacity-50"
                        >
                          {mfaBusy ? 'Verifying...' : 'Activate 2FA'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEnrollData(null); setMfaCode(''); setMfaError(null); }}
                          className="px-3 py-2 bg-white/10 hover:bg-white/15 text-gray-300 font-bold rounded-xl text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartMfaEnroll}
                    disabled={mfaBusy}
                    className="w-full py-3 bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white font-extrabold rounded-xl text-xs shadow-lg shadow-[#E4572E]/20 hover:opacity-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Lock size={15} />
                    <span>{mfaBusy ? 'Preparing Setup...' : 'Enable Authenticator App 2FA Now'}</span>
                  </button>
                )}
              </div>

              {/* Device Session Control Card */}
              <div className="bg-[#0F1422] border border-white/10 rounded-2xl p-6 shadow-2xl flex flex-col justify-between">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Lock size={20} className="text-[#E4572E]" />
                    Multi-Device Session Control
                  </h2>
                  <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                    Access works seamlessly from any authorized laptop, phone, or browser where <span className="text-white font-mono">fivenest.india@gmail.com</span> signs in. If you ever leave a session open on another computer, revoke it immediately below.
                  </p>
                  <div className="mt-4 p-3.5 bg-black/40 border border-white/10 rounded-xl text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-gray-400">Exclusive Owner:</span>
                      <span className="text-white font-mono font-bold">fivenest.india@gmail.com</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">Company & UPI Sync:</span>
                      <span className="text-emerald-400 font-bold">Cloud Synced Across Devices</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-400">2FA Status:</span>
                      <span className={mfaFactors.length > 0 ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                        {mfaFactors.length > 0 ? 'TOTP Enforced' : 'Recommended (Click Left)'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    onClick={handleSignOutOtherDevices}
                    disabled={mfaBusy}
                    className="flex-1 py-2.5 px-4 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-extrabold transition-all disabled:opacity-50"
                  >
                    Sign Out All Other Devices
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await supabase.auth.signOut({ scope: 'global' });
                      localStorage.removeItem('fivenest_active_user');
                      setSessionUser(null);
                      toast.info('Signed out from ALL devices.');
                    }}
                    className="py-2.5 px-4 bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 rounded-xl text-xs font-extrabold transition-all"
                  >
                    Sign Out Everywhere
                  </button>
                </div>
              </div>
            </div>

            {/* Owner Audit Log Table */}
            <div className="bg-[#0F1422] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
              <div className="p-5 border-b border-white/10 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-black text-white flex items-center gap-2">
                    <Clock size={18} className="text-[#E4572E]" />
                    Owner Modification Audit Log
                  </h2>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Every wallet adjustment, test wipe, and trial approval recorded with IP address, browser, and timestamp
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchAuditLogs}
                  className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-bold text-white flex items-center gap-1.5"
                >
                  <RefreshCw size={13} className={loadingAuditLogs ? 'animate-spin' : ''} />
                  <span>Reload Logs</span>
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-black/40 border-b border-white/10 text-[11px] font-bold uppercase tracking-wider text-gray-400">
                      <th className="py-3 px-4">Time</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Target</th>
                      <th className="py-3 px-4">IP Address</th>
                      <th className="py-3 px-4">Device / Browser</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {loadingAuditLogs ? (
                      <tr>
                        <td colSpan={5} className="text-center py-10 text-gray-400">Loading audit logs...</td>
                      </tr>
                    ) : auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="text-center py-10 text-gray-400">
                          No owner actions logged yet. Wallet edits, wipes, and trial decisions will appear here automatically.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log: any, idx: number) => (
                        <tr key={log.id || idx} className="hover:bg-white/[0.02]">
                          <td className="py-3 px-4 text-gray-300 whitespace-nowrap">
                            {new Date(log.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-[#E4572E]/15 text-[#E4572E] border border-[#E4572E]/30">
                              {log.action}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-white">{log.target || '—'}</td>
                          <td className="py-3 px-4 font-mono text-gray-400">{log.ip_address || 'Unknown'}</td>
                          <td className="py-3 px-4 text-gray-400 max-w-xs truncate" title={log.user_agent || ''}>
                            {log.user_agent || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ── WALLET EDIT MODAL ── */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0F1422] border border-white/15 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <Coins size={18} className="text-[#E4572E]" />
                Modify Client Wallet Balance
              </h3>
              <button
                onClick={() => setEditingUser(null)}
                className="text-gray-400 hover:text-white p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="bg-black/30 border border-white/10 rounded-xl p-3.5 mb-5 flex items-center justify-between">
              <div>
                <div className="text-xs text-gray-400">Target Client:</div>
                <div className="text-sm font-bold text-white">{editingUser.name}</div>
                <div className="text-[11px] font-mono text-gray-400">{editingUser.email}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-gray-400">Current Balance:</div>
                <div className="text-base font-extrabold text-emerald-400">₹{editingUser.balance.toFixed(2)}</div>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-300 uppercase tracking-wider mb-1.5">
                  Set Exact New Balance (₹ INR)
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-sm">₹</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editBalanceValue}
                    onChange={(e) => setEditBalanceValue(e.target.value)}
                    className="w-full pl-8 pr-3.5 py-2.5 bg-black/40 border border-white/15 rounded-xl text-white font-mono font-bold text-base focus:outline-none focus:border-[#E4572E] transition-all"
                  />
                </div>
              </div>

              {/* Quick preset buttons */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditBalanceValue('0')}
                  className="flex-1 py-1.5 px-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-xs font-bold"
                >
                  Reset to ₹0
                </button>
                <button
                  type="button"
                  onClick={() => setEditBalanceValue((editingUser.balance + 100).toString())}
                  className="flex-1 py-1.5 px-2 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-lg text-xs font-bold"
                >
                  +₹100
                </button>
                <button
                  type="button"
                  onClick={() => setEditBalanceValue((editingUser.balance + 500).toString())}
                  className="flex-1 py-1.5 px-2 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-lg text-xs font-bold"
                >
                  +₹500
                </button>
                <button
                  type="button"
                  onClick={() => setEditBalanceValue((editingUser.balance + 1000).toString())}
                  className="flex-1 py-1.5 px-2 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-lg text-xs font-bold"
                >
                  +₹1000
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-300 uppercase tracking-wider mb-1.5">
                  Audit Reason / Ledger Note
                </label>
                <input
                  type="text"
                  placeholder="e.g. Customer promo credit, Refund, Manual calibration"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-black/40 border border-white/15 rounded-xl text-white text-xs focus:outline-none focus:border-[#E4572E] transition-all"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingWallet}
                  onClick={handleSaveWalletAdjustment}
                  className="flex-1 py-2.5 bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white font-extrabold rounded-xl text-xs shadow-lg shadow-[#E4572E]/25 hover:opacity-95 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingWallet ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>Save Balance</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clarification Request Modal */}
      {clarificationModalOpen && actingClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#121829] border border-amber-500/30 rounded-2xl p-6 max-w-md w-full shadow-2xl relative">
            <button
              onClick={() => {
                setClarificationModalOpen(false);
                setActingClaim(null);
              }}
              className="absolute top-4 right-4 text-gray-400 hover:text-white p-1"
            >
              <X size={18} />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <MessageSquare size={20} />
              </div>
              <div>
                <h3 className="text-white font-bold text-base">Request Clarification</h3>
                <p className="text-gray-400 text-xs">For {actingClaim.businessName} ({actingClaim.mobile})</p>
              </div>
            </div>

            <p className="text-gray-300 text-xs mb-3">
              This message will appear in the user&apos;s trial status dialog requesting them to update their details or contact support.
            </p>

            <textarea
              rows={4}
              value={clarificationText}
              onChange={(e) => setClarificationText(e.target.value)}
              placeholder="e.g. Please send a photo of your business card or GST certificate via WhatsApp to verify your account."
              className="w-full px-3.5 py-2.5 bg-black/40 border border-white/15 rounded-xl text-white text-xs focus:outline-none focus:border-amber-500 transition-all mb-4"
            />

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  setClarificationModalOpen(false);
                  setActingClaim(null);
                }}
                className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 text-gray-300 font-bold rounded-xl text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitClarification}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 text-black font-extrabold rounded-xl text-xs shadow-lg shadow-amber-500/20 transition-all"
              >
                Send Request
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decision History Audit Drawer Modal */}
      {historyModalClaim && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#121829] border border-white/15 rounded-2xl p-6 max-w-lg w-full shadow-2xl relative max-h-[85vh] flex flex-col">
            <button
              onClick={() => setHistoryModalClaim(null)}
              className="absolute top-4 right-4 text-gray-400 hover:text-white p-1"
            >
              <X size={18} />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <Clock size={20} />
              </div>
              <div>
                <h3 className="text-white font-bold text-base">Audit History & Logs</h3>
                <p className="text-gray-400 text-xs">{historyModalClaim.businessName} • {historyModalClaim.userEmail}</p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
              <div className="p-3 bg-white/5 rounded-xl border border-white/5">
                <span className="text-gray-400 block text-[10px] uppercase font-bold">Account Info</span>
                <div className="text-gray-200 mt-1 grid grid-cols-2 gap-2">
                  <div><strong>Mobile:</strong> {historyModalClaim.mobile}</div>
                  <div><strong>City:</strong> {historyModalClaim.city || 'N/A'}, {historyModalClaim.state || ''}</div>
                  <div><strong>GSTIN:</strong> {historyModalClaim.gstin || 'Unregistered'}</div>
                  <div><strong>Registered IP:</strong> {historyModalClaim.signupIp || 'Unknown'}</div>
                  <div><strong>Current Stage:</strong> <span className="font-bold text-emerald-400">{historyModalClaim.stage}</span></div>
                  <div><strong>Credits Granted:</strong> ₹{historyModalClaim.creditGranted}</div>
                </div>
              </div>

              <div>
                <span className="text-gray-400 block text-[10px] uppercase font-bold mb-2">Decision Trail</span>
                {(!historyModalClaim.decisionHistory || historyModalClaim.decisionHistory.length === 0) ? (
                  <p className="text-gray-500 italic">No admin actions recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {historyModalClaim.decisionHistory.map((h, i) => (
                      <div key={i} className="p-2.5 bg-black/40 border border-white/10 rounded-lg">
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-bold text-white capitalize">{h.action.replace(/_/g, ' ')}</span>
                          <span className="text-[10px] text-gray-400">
                            {new Date(h.timestamp).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                          </span>
                        </div>
                        <div className="text-gray-400 text-[11px]">
                          By: <strong className="text-gray-300">{h.adminEmail}</strong>
                          {h.amount ? ` • Amount: ₹${h.amount}` : ''}
                        </div>
                        {h.note && (
                          <div className="mt-1 text-gray-300 bg-white/5 p-1.5 rounded text-[11px] italic">
                            &ldquo;{h.note}&rdquo;
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryModalClaim(null)}
                className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white font-bold rounded-xl text-xs transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
