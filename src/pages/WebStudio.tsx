import React, { useState, useEffect, useRef } from 'react';
import { Palette, Users, Ruler, Sliders, Sparkles, Sun, Moon, Menu, X, Award, ExternalLink, Package, ReceiptText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { supabase, fetchUserWallet } from '../lib/supabaseClient';
import { Designer, defaultDesignConfig } from '../components/studio/designer';
import type { ArtDesignConfig } from '../components/studio/designer';
import { OrderEntry } from '../components/studio/orderEntry';
import type { PlayerRecord, OrderMetadata } from '../components/studio/orderEntry';
import { SizesDb, defaultSizes } from '../components/studio/sizesDb';
import type { SizeDatabase } from '../components/studio/sizesDb';
import { fetchCloudSizesData, switchActiveUserSizesCache } from '../lib/sizesSyncService';
import { NestingView, type NestingViewHandle } from '../components/studio/nestingView';
import { MobileStudioView } from '../components/studio/MobileStudioView';
import { HelpCenter } from '../components/studio/helpCenter';
import { BillingSystem } from '../components/studio/billingSystem';
import { LoginModal } from '../components/studio/loginModal';
import { SubscriptionModal } from '../components/studio/SubscriptionModal';
import AccountMenu from '../components/auth/AccountMenu';
import { canAccessOrderPortal, getSavedSubscription, isSubscriptionActive, type UserSubscriptionState } from '../lib/subscriptionPlans';
import TrialOfferModal from '../components/studio/TrialOfferModal';
import { getSavedTrialClaim, getTrialStatus, type TrialClaimRecord } from '../lib/trialManager';
import { recoverCrashedExportSessions } from '../lib/exportHoldService';


export default function WebStudio() {
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('fivenest_studio_theme');
    return (saved === 'dark') ? 'dark' : 'light';
  });

  useEffect(() => {
    localStorage.setItem('fivenest_studio_theme', themeMode);
  }, [themeMode]);

  // Production Studio tabs for designers & printers ONLY
  const [activeTab, setActiveTab] = useState<'designer' | 'order' | 'sizes' | 'nesting' | 'help' | 'billing'>('designer');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [sizeEditorOpen, setSizeEditorOpen] = useState<boolean>(false);

  // Roster records state
  const [records, setRecords] = useState<PlayerRecord[]>([]);

  // Job metadata details
  const [metadata, setMetadata] = useState<OrderMetadata>({
    customerName: "",
    orderNum: "01",
    blankKit: false,
    a4BackPrint: false,
    raglanStyle: false,
    halfSleeveMerge: true,
    individualExportFB: false,
    manualMode: false,
    whatsapp: "",
    fileName: "",
    frontWithoutLogoUrl: null,
    frontWithoutLogoFileName: null
  });

  const [sizeDB, setSizeDB] = useState<SizeDatabase>(defaultSizes);

  const PRODUCTION_AUTH_CUTOVER_VERSION = '20261030_v5_live_reset';

  const isMainOwnerAccount = (email?: string | null): boolean => {
    if (!email) return false;
    return email.toLowerCase().trim() === 'fivenest.india@gmail.com';
  };

  const isSpareTestAccount = (email?: string | null): boolean => {
    if (!email) return false;
    const clean = email.toLowerCase().trim();
    return (
      clean === 'demo@fivenest.in' ||
      clean === 'newuser@fivenest.in'
    );
  };

  // Authentication & billing states (verified against live Supabase session on mount)
  const [currentUser, setCurrentUser] = useState<{ email: string; name: string; balance: number; id?: string } | null>(() => {
    try {
      const cutoverDone = localStorage.getItem('fivenest_auth_cutover') === PRODUCTION_AUTH_CUTOVER_VERSION;
      const saved = localStorage.getItem('fivenest_active_user');

      if (!cutoverDone) {
        localStorage.setItem('fivenest_auth_cutover', PRODUCTION_AUTH_CUTOVER_VERSION);
        localStorage.removeItem('fivenest_active_user');
        localStorage.removeItem('teedex_active_user');
        Object.keys(localStorage).forEach(key => {
          if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
            localStorage.removeItem(key);
          }
        });
        return null;
      }

      if (saved) {
        const parsed = JSON.parse(saved);
        if (isSpareTestAccount(parsed?.email) || isMainOwnerAccount(parsed?.email)) {
          // Owner and test accounts must be verified by live Supabase session
          return null;
        }
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [testMode, setTestMode] = useState<boolean>(false);
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false);
  const [subscriptionModalOpen, setSubscriptionModalOpen] = useState<boolean>(false);
  const [subscription, setSubscription] = useState<UserSubscriptionState | null>(() => getSavedSubscription());
  const [trialModalOpen, setTrialModalOpen] = useState<boolean>(false);
  const [trialClaim, setTrialClaim] = useState<TrialClaimRecord | null>(() => getSavedTrialClaim(currentUser?.email));

  // Sync trial claim status whenever user changes or logs in
  useEffect(() => {
    if (currentUser?.email) {
      getTrialStatus(currentUser.email, currentUser.id).then((res) => {
        if (res.claim) {
          setTrialClaim(res.claim);
        }
      }).catch(() => {});
    } else {
      setTrialClaim(getSavedTrialClaim());
    }
  }, [currentUser?.email, currentUser?.id]);

  // Recover & refund any interrupted export holds if Chrome froze/reloaded/crashed mid-export
  useEffect(() => {
    if (!currentUser?.id) return;
    let cancelled = false;
    recoverCrashedExportSessions(currentUser.id).then((res) => {
      if (cancelled || !res || res.totalRefunded <= 0) return;
      setCurrentUser((prev) => {
        if (!prev) return prev;
        const nextBal = typeof res.newBalance === 'number'
          ? res.newBalance
          : Math.round(((prev.balance || 0) + res.totalRefunded) * 100) / 100;
        const nextUser = { ...prev, balance: nextBal };
        try { localStorage.setItem('fivenest_active_user', JSON.stringify(nextUser)); } catch {}
        return nextUser;
      });
      setAutoRefundNotice(
        `Previous export stopped before 100% completion. ₹${res.totalRefunded.toFixed(2)} has been automatically refunded to your wallet.`
      );
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    const handleSubUpdate = (e: any) => {
      setSubscription(e.detail);
    };
    window.addEventListener('fivenest_subscription_updated', handleSubUpdate);
    return () => {
      window.removeEventListener('fivenest_subscription_updated', handleSubUpdate);
    };
  }, []);

  useEffect(() => {
    const handleTrialUpdate = (e: any) => {
      setTrialClaim(e.detail);
    };
    window.addEventListener('fivenest_trial_updated', handleTrialUpdate);
    return () => {
      window.removeEventListener('fivenest_trial_updated', handleTrialUpdate);
    };
  }, []);

  // Determine if user has already availed/applied for the ₹500 free trial offer
  const hasAvailedTrial = Boolean(
    (trialClaim && trialClaim.stage && trialClaim.stage !== 'not_applied') ||
    (currentUser && (currentUser as any).trial_claimed)
  );

  // Determine if user has recharged wallet with any plan / has active subscription / wallet balance
  const hasRechargedPlan = Boolean(
    (subscription && isSubscriptionActive(subscription)) ||
    (currentUser && ((currentUser as any).planId || (currentUser as any).is_subscribed || (currentUser.balance && currentUser.balance > 0)))
  );

  useEffect(() => {
    const saved = localStorage.getItem('teedex_size_database');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setSizeDB(parsed);
      } catch (e) {
        console.error("Failed to parse saved size database", e);
      }
    }

    const savedTestMode = localStorage.getItem('fivenest_test_mode');
    if (savedTestMode) {
      try {
        setTestMode(JSON.parse(savedTestMode));
      } catch (e) {}
    }

    const checkSession = async () => {
      try {
        const isOAuthReturn = typeof window !== 'undefined' && (
          window.location.hash.includes('access_token=') || 
          window.location.search.includes('code=')
        );

        const cutoverDone = localStorage.getItem('fivenest_auth_cutover') === PRODUCTION_AUTH_CUTOVER_VERSION;
        if (!cutoverDone) {
          localStorage.setItem('fivenest_auth_cutover', PRODUCTION_AUTH_CUTOVER_VERSION);
          if (!isOAuthReturn) {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user && !isMainOwnerAccount(session.user.email)) {
              await supabase.auth.signOut().catch(() => {});
              localStorage.removeItem('fivenest_active_user');
              localStorage.removeItem('teedex_active_user');
              Object.keys(localStorage).forEach(key => {
                if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
                  localStorage.removeItem(key);
                }
              });
              setCurrentUser(null);
              return;
            }
          }
        }

        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          if (isSpareTestAccount(session.user.email)) {
            await supabase.auth.signOut().catch(() => {});
            localStorage.removeItem('fivenest_active_user');
            setCurrentUser(null);
            return;
          }
          const details = await fetchUserWallet(session.user.id);
          const metaName = session.user.user_metadata?.full_name || session.user.user_metadata?.name;
          const resolvedName = (details.name && details.name !== 'User') 
            ? details.name 
            : (metaName || (session.user.email ? session.user.email.split('@')[0] : 'User'));

          // Sync Google profile name to profiles table if missing
          if (metaName && (!details.name || details.name === 'User')) {
            supabase.from('profiles').upsert({
              id: session.user.id,
              email: session.user.email,
              name: metaName
            }, { onConflict: 'id' }).catch(() => {});
          }

          const updated = {
            id: session.user.id,
            email: session.user.email || '',
            name: resolvedName,
            balance: isMainOwnerAccount(session.user.email) ? details.balance : Math.max(0, details.balance)
          };
          setCurrentUser(updated);
          localStorage.setItem('fivenest_active_user', JSON.stringify(updated));

          if (isOAuthReturn && window.history?.replaceState) {
            window.history.replaceState(null, '', window.location.pathname);
          }
        } else {
          // No active Supabase session: never trust cached localStorage identity
          localStorage.removeItem('fivenest_active_user');
          setCurrentUser(null);
        }
      } catch (e) {
        console.warn("Session check fallback to cached user", e);
      }
    };
    checkSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (session?.user) {
        if (isSpareTestAccount(session.user.email)) {
          await supabase.auth.signOut();
          localStorage.removeItem('fivenest_active_user');
          setCurrentUser(null);
          return;
        }
        try {
          const details = await fetchUserWallet(session.user.id);
          const metaName = session.user.user_metadata?.full_name || session.user.user_metadata?.name;
          const resolvedName = (details.name && details.name !== 'User') 
            ? details.name 
            : (metaName || (session.user.email ? session.user.email.split('@')[0] : 'User'));

          if (metaName && (!details.name || details.name === 'User')) {
            supabase.from('profiles').upsert({
              id: session.user.id,
              email: session.user.email,
              name: metaName
            }, { onConflict: 'id' }).catch(() => {});
          }

          const updated = {
            id: session.user.id,
            email: session.user.email || '',
            name: resolvedName,
            balance: isMainOwnerAccount(session.user.email) ? details.balance : Math.max(0, details.balance)
          };
          setCurrentUser(updated);
          localStorage.setItem('fivenest_active_user', JSON.stringify(updated));

          if ((window.location.hash.includes('access_token=') || window.location.search.includes('code=')) && window.history?.replaceState) {
            window.history.replaceState(null, '', window.location.pathname);
          }
        } catch (e) {}
      } else if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        localStorage.removeItem('fivenest_active_user');
      }
    });

    const handleUserUpdated = (e: any) => {
      setCurrentUser(e.detail || null);
    };
    window.addEventListener('fivenest_user_updated', handleUserUpdated);

    // Client-side anti-piracy protections
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'CANVAS' || target.closest('.canvas-container'))) {
        e.preventDefault();
      }
    };

    const handleKeyDownGuard = (e: KeyboardEvent) => {
      if (
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'I' || e.key === 'i' || e.key === 'C' || e.key === 'c' || e.key === 'J' || e.key === 'j'))
      ) {
        if (import.meta.env.PROD) {
          e.preventDefault();
        }
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDownGuard);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('fivenest_user_updated', handleUserUpdated);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDownGuard);
    };
  }, []);

  const [designConfig, setDesignConfig] = useState<ArtDesignConfig>(defaultDesignConfig);
  const totalQty = records.reduce((acc, r) => acc + r.qty, 0);

  const [portalImportBanner, setPortalImportBanner] = useState<string | null>(null);
  const [autoRefundNotice, setAutoRefundNotice] = useState<string | null>(null);

  // Import Manufacturing Order prefill when opened via JobSheetModal -> "Open in Studio"
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('prefill') !== 'order') return;
      const raw = localStorage.getItem('fn_studio_prefill_order');
      if (!raw) return;
      const prefill = JSON.parse(raw);
      localStorage.removeItem('fn_studio_prefill_order');

      setMetadata((prev) => ({
        ...prev,
        customerName: prefill.customerName || prev.customerName,
        orderNum: prefill.orderNumber || prev.orderNum,
        whatsapp: prefill.phone || prev.whatsapp,
        fileName: prefill.fileName || prefill.orderNumber || prev.fileName,
      }));

      if (prefill.sizeQuantities && typeof prefill.sizeQuantities === 'object') {
        const importedRows: PlayerRecord[] = [];
        let seq = 1;
        Object.entries(prefill.sizeQuantities as Record<string, { half?: number; full?: number }>).forEach(([sz, counts]) => {
          const half = Number(counts?.half) || 0;
          const full = Number(counts?.full) || 0;
          for (let i = 0; i < half; i++) {
            importedRows.push({
              id: `portal-${seq}-${sz}-h-${i}`,
              name: '',
              number: '',
              size: sz,
              qty: 1,
              sleeve: 'half',
            });
            seq++;
          }
          for (let i = 0; i < full; i++) {
            importedRows.push({
              id: `portal-${seq}-${sz}-f-${i}`,
              name: '',
              number: '',
              size: sz,
              qty: 1,
              sleeve: 'full',
            });
            seq++;
          }
        });
        if (importedRows.length > 0) {
          setRecords(importedRows);
        }
      }

      setActiveTab('order');
      setPortalImportBanner(
        `Loaded Order #${prefill.orderNumber || ''} (${prefill.customerName || 'Client'}) into Production Studio`
      );
      if (window.history?.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (err) {
      console.warn('Failed to import Order Portal prefill:', err);
    }
  }, []);

  // Sync per-User-ID size preset default whenever user logs in, switches accounts, or logs out
  useEffect(() => {
    let isMounted = true;
    const uid = currentUser?.id || null;
    if (uid || !currentUser) {
      const localCache = switchActiveUserSizesCache(uid);
      if (localCache?.sizeDB) {
        setSizeDB(localCache.sizeDB);
      }
    }
    if (uid || currentUser?.email) {
      fetchCloudSizesData(uid).then((cloudData) => {
        if (isMounted && cloudData?.sizeDB) {
          setSizeDB(cloudData.sizeDB);
        }
      }).catch(() => {});
    }
    return () => {
      isMounted = false;
    };
  }, [currentUser?.id, currentUser?.email]);

  const handleSizeDatabaseChange = (newDb: SizeDatabase) => {
    setSizeDB(newDb);
  };

  const handleRosterImport = (imported: PlayerRecord[]) => {
    setRecords(imported);
    setActiveTab('order');
  };

  const handleTestModeChange = (val: boolean) => {
    setTestMode(val);
    localStorage.setItem('fivenest_test_mode', JSON.stringify(val));
    window.dispatchEvent(new Event('storage-preference-changed'));
  };

  const productionTabs = [
    { id: 'designer', step: 1, label: 'Step 1: Artwork', icon: Palette },
    { id: 'order', step: 2, label: 'Step 2: Job Details', icon: Users },
    { id: 'nesting', step: 3, label: 'Step 3: Export', icon: Sliders },
    { id: 'help', step: null, label: 'AI Data Refiner', icon: Sparkles },
    { id: 'billing', step: null, label: 'Invoice & Bill', icon: ReceiptText },
  ];

  const mobileNestingRef = useRef<NestingViewHandle>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    return typeof window !== 'undefined' ? window.innerWidth < 768 : false;
  });

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isMobile) {
    return (
      <>
        <MobileStudioView
          records={records}
          onRecordsChange={setRecords}
          metadata={metadata}
          onMetadataChange={setMetadata}
          designConfig={designConfig}
          onDesignConfigChange={setDesignConfig}
          sizeDB={sizeDB}
          onSizeDBChange={handleSizeDatabaseChange}
          currentUser={currentUser}
          onUserChange={setCurrentUser}
          testMode={testMode}
          onTestModeChange={handleTestModeChange}
          onOpenLogin={() => setLoginModalOpen(true)}
          onOpenSizeEditor={() => setSizeEditorOpen(true)}
          nestingRef={mobileNestingRef}
        />
        {/* Hidden NestingView instance to provide full high-res PDF/ZIP rendering and billing execution */}
        <div style={{ display: 'none' }} aria-hidden="true">
          <NestingView
            ref={mobileNestingRef}
            records={records}
            onRecordsChange={setRecords}
            metadata={metadata}
            onMetadataChange={setMetadata}
            sizeDB={sizeDB}
            designConfig={designConfig}
            onDesignConfigChange={setDesignConfig}
            currentUser={currentUser}
            testMode={testMode}
            onUserChange={setCurrentUser}
            onOpenLogin={() => setLoginModalOpen(true)}
            onGoToArtwork={() => {}}
          />
        </div>
        {sizeEditorOpen && (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(23,23,23,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
            onClick={(e) => { if (e.target === e.currentTarget) setSizeEditorOpen(false); }}
          >
            <div style={{ background: '#FFFFFF', border: '1px solid #DDD9D2', borderRadius: '14px', width: '100%', maxWidth: '980px', maxHeight: '88vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px', borderBottom: '1px solid #E8E4DE', background: '#F5F3EF' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '15px', fontWeight: '800', color: '#171717' }}>📐 Size Grading & Sizing Presets</span>
                  <span style={{ fontSize: '10px', background: '#FFF0EB', color: '#C2410C', border: '1px solid #FCD7C8', padding: '2px 8px', borderRadius: '6px', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Master 18–60
                  </span>
                </div>
                <button 
                  onClick={() => setSizeEditorOpen(false)} 
                  style={{ background: '#FFFFFF', border: '1px solid #D0CCC5', borderRadius: '6px', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#242321', fontSize: '14px', fontWeight: '700', transition: 'all 0.15s ease' }}
                  title="Close Size Grading Editor"
                >
                  ✕
                </button>
              </div>
              <div style={{ overflow: 'auto', flex: 1, padding: '16px' }}>
                <SizesDb userId={currentUser?.id} onDatabaseChange={handleSizeDatabaseChange} />
              </div>
            </div>
          </div>
        )}
        {loginModalOpen && (
          <LoginModal 
            onClose={() => setLoginModalOpen(false)} 
            onLoginStateChange={setCurrentUser}
            currentUser={currentUser}
          />
        )}
      </>
    );
  }

  return (
    <div className={`app-layout ${themeMode}`}>

      <div className="md:hidden flex items-center justify-between p-3 bg-white border-b border-[#E2DED7] sticky top-0 z-40 backdrop-blur-md">
        <Link to="/" className="flex items-center gap-2">
          <img src="/logo.svg" alt="FiveNest Logo" className="w-6 h-6 object-contain" />
          <span className="font-extrabold text-[#171717] text-base">FiveNest Production</span>
        </Link>
        
        <div className="flex items-center gap-2">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-2 rounded-xl bg-white/5 border border-[#E2DED7] text-[#171717]"
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {/* Mobile Horizontal Scrollable Tab Bar */}
      <div className="md:hidden flex items-center gap-2 p-2 bg-white border-b border-[#E2DED7] overflow-x-auto no-scrollbar scroll-smooth sticky top-[53px] z-30">
        {productionTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-[#E4572E] text-white shadow-sm'
                  : 'bg-[#F5F3EF] text-[#686661] border border-[#D8D5CF]'
              }`}
            >
              <Icon size={14} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sidebar Navigation Panel (Responsive Drawer) */}
      <aside 
        className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}
        style={{ background: '#FFFFFF', borderRight: '1px solid #E2DED7', position: 'relative', zIndex: 10 }}
      >
        <div>
          <div className="flex items-center justify-between p-4 border-b border-[#E8E4DE]">
            <Link to="/" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="sidebar-brand" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', cursor: 'pointer', padding: 0 }}>
                <div className="sidebar-logo" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    background: 'linear-gradient(135deg, #FF6B3D 0%, #E4572E 100%)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#FFFFFF',
                    fontWeight: '900',
                    fontSize: '15px',
                    boxShadow: '0 2px 8px rgba(228,87,46,0.25)',
                    flexShrink: 0
                  }}>
                    F
                  </div>
                  <span style={{ fontSize: '16px', fontWeight: '800', color: '#171717', letterSpacing: '-0.02em' }}>FiveNest Studio</span>
                </div>
                <span className="sidebar-version" style={{ color: '#E4572E', fontSize: '10px', fontWeight: '700', letterSpacing: '0.04em', textTransform: 'uppercase' }}>Production Engine</span>
              </div>
            </Link>

            <button
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden p-1.5 rounded-lg bg-black/5 text-[#171717]"
            >
              <X size={18} />
            </button>
          </div>

          <nav className="sidebar-menu" style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '16px 12px' }}>
            {productionTabs.map((t) => {
              const Icon = t.icon;
              const isActive = activeTab === t.id;
              const isStep = t.step !== null;

              return (
                <div
                  key={t.id}
                  className={`menu-item ${isActive ? (isStep ? 'active step-shimmer-active' : 'active') : ''}`}
                  onClick={() => {
                    setActiveTab(t.id as any);
                    setMobileMenuOpen(false);
                  }}
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    fontSize: '13px',
                    fontWeight: isActive ? 700 : 500,
                    color: isActive ? '#171717' : '#686661',
                    background: isActive ? (isStep ? '#FFF0EB' : '#F1EFEB') : 'transparent',
                    border: isActive && isStep ? '1px solid #FCD7C8' : '1px solid transparent',
                    cursor: 'pointer',
                    transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                    userSelect: 'none'
                  }}
                >
                  {isActive && (
                    <motion.div 
                      layoutId="activeSidebarIndicator"
                      style={{
                        position: 'absolute',
                        left: 0,
                        top: '15%',
                        bottom: '15%',
                        width: '4px',
                        borderRadius: '0 4px 4px 0',
                        background: '#E4572E',
                        boxShadow: isStep ? '0 0 8px rgba(228,87,46,0.45)' : 'none'
                      }}
                      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    />
                  )}
                  <Icon 
                    size={18} 
                    style={{ 
                      color: isActive ? '#E4572E' : '#92908A',
                      transition: 'all 0.2s ease',
                      flexShrink: 0
                    }} 
                  />
                  <span>{t.label}</span>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer info */}
        <div className="sidebar-footer">
          <div style={{ padding: '12px', background: '#F5F3EF', border: '1px solid #E8E4DE', borderRadius: '10px', textAlign: 'left', marginTop: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
              <Award size={14} style={{ color: '#E4572E' }} />
              <span style={{ fontSize: '11px', fontWeight: 'bold', color: '#E4572E' }}>PRODUCTION STUDIO</span>
            </div>
            <p style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Sublimation Plotter RIP Active.</p>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', fontSize: '10px', color: 'var(--text-primary)' }}>
              <span>Total Panels Qty:</span>
              <span style={{ fontWeight: 'bold' }}>{totalQty}</span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="main-content" style={{ position: 'relative', zIndex: 10, background: 'transparent' }}>
        <header 
          className="top-navbar"
          style={{ background: '#FFFFFF', borderBottom: '1px solid #E2DED7' }}
        >
          <h1 className="navbar-title text-sm md:text-base font-black">
            {activeTab === 'designer' && "Artwork & Overlays"}
            {activeTab === 'order' && "Job Details"}
            {activeTab === 'sizes' && "Size Grading"}
            {activeTab === 'nesting' && "Nesting & Export"}
            {activeTab === 'help' && "AI Data Refiner"}
            {activeTab === 'billing' && "Invoice & Bill"}
          </h1>
          
          <div className="navbar-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Direct Switch to Order Management Portal (Only for plans >= ₹2,500 or admins) */}
            {canAccessOrderPortal(currentUser, subscription) && (
              <Link to="/orders" style={{ textDecoration: 'none' }}>
                <button 
                  className="btn btn-secondary"
                  style={{ padding: '5px 12px', borderRadius: '7px', fontSize: '12px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '5px', background: '#FFFFFF', border: '1px solid #D0CCC5', color: '#242321' }}
                >
                  <Package size={13} /> Orders
                </button>
              </Link>
            )}

            {/* Test Mode Toggle */}
            <label className="test-mode-toggle" style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', background: testMode ? '#FBF2DC' : '#F5F3EF', padding: '5px 11px', borderRadius: '7px', border: testMode ? '1px solid #D4B76A' : '1px solid #D8D5CF', userSelect: 'none', transition: 'all 0.15s ease' }}>
              <input 
                type="checkbox" 
                checked={testMode} 
                onChange={(e) => handleTestModeChange(e.target.checked)} 
                style={{ display: 'none' }} 
              />
              <span style={{ color: testMode ? '#A87519' : '#686661', fontWeight: '800' }}>
                {testMode ? "🧪 Test" : "⚡ Live"}
              </span>
            </label>

            {/* Profile / Wallet Control Button */}
            {currentUser ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {currentUser.email?.toLowerCase().trim() === 'fivenest.india@gmail.com' && (
                  <a
                    href="/admin"
                    title="Open FiveNest Design & Financial Command Center"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: 'linear-gradient(135deg, #E4572E 0%, #EA580C 100%)',
                      color: '#FFFFFF',
                      padding: '5px 9px',
                      borderRadius: '7px',
                      fontSize: '11px',
                      fontWeight: '800',
                      textDecoration: 'none',
                      boxShadow: '0 2px 6px rgba(228, 87, 46, 0.3)'
                    }}
                  >
                    <span>⚡ Admin</span>
                  </a>
                )}

                {/* Free ₹500 Trial Claim Button - hidden once user has availed/applied for offer */}
                {!hasAvailedTrial && (
                  <button
                    type="button"
                    onClick={() => setTrialModalOpen(true)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'linear-gradient(135deg, rgba(16,185,129,0.12) 0%, rgba(5,150,105,0.18) 100%)',
                      border: '1px solid rgba(16,185,129,0.35)',
                      color: '#059669',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      fontSize: '11px',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}
                    title="Claim up to ₹500 in Free Production Credits"
                  >
                    <Sparkles size={13} />
                    <span>🎁 ₹500 Free Trial</span>
                  </button>
                )}

                {/* Subscription & Recharge Plans Button - full button or compact icon once wallet recharged / plan active */}
                {hasRechargedPlan ? (
                  <button
                    type="button"
                    onClick={() => setSubscriptionModalOpen(true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '32px',
                      height: '32px',
                      background: 'linear-gradient(135deg, rgba(228,87,46,0.12) 0%, rgba(245,158,11,0.15) 100%)',
                      border: '1px solid rgba(228,87,46,0.35)',
                      color: '#E4572E',
                      borderRadius: '7px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                      padding: 0
                    }}
                    title={`Subscription Plans & Wallet Recharge (${subscription?.planName || `Balance: ₹${currentUser.balance.toFixed(2)}`})`}
                  >
                    <Award size={16} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSubscriptionModalOpen(true)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'linear-gradient(135deg, rgba(228,87,46,0.1) 0%, rgba(245,158,11,0.1) 100%)',
                      border: '1px solid rgba(228,87,46,0.3)',
                      color: '#E4572E',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      fontSize: '11px',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}
                    title="View Subscription & Recharge Plans"
                  >
                    <Award size={13} />
                    <span>Plans / Recharge</span>
                  </button>
                )}

                <AccountMenu
                  user={currentUser}
                  showBalance
                  compact
                  onOpenPlans={() => setSubscriptionModalOpen(true)}
                  onLoggedOut={() => {
                    setCurrentUser(null);
                    setSubscription(null);
                  }}
                  onAccountDeleted={() => {
                    setCurrentUser(null);
                    setSubscription(null);
                  }}
                />
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {!hasAvailedTrial && (
                  <button
                    type="button"
                    onClick={() => setTrialModalOpen(true)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      background: 'linear-gradient(135deg, rgba(16,185,129,0.12) 0%, rgba(5,150,105,0.18) 100%)',
                      border: '1px solid rgba(16,185,129,0.35)',
                      color: '#059669',
                      padding: '5px 10px',
                      borderRadius: '7px',
                      fontSize: '11px',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}
                    title="Claim up to ₹500 in Free Production Credits"
                  >
                    <Sparkles size={13} />
                    <span>🎁 Free ₹500 Trial</span>
                  </button>
                )}
                <button 
                  className="btn btn-primary" 
                  onClick={() => setLoginModalOpen(true)}
                  style={{ padding: '5px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: '700', background: '#E4572E', color: '#FFFFFF', border: '1px solid #E4572E', cursor: 'pointer' }}
                >
                  Sign In
                </button>
              </div>
            )}
          </div>
        </header>

        <section className="content-body" style={activeTab === 'designer' ? { padding: 0, height: 'calc(100vh - 53px)', overflow: 'hidden' } : undefined}>
          {autoRefundNotice && (
            <div style={{
              margin: activeTab === 'designer' ? '8px 12px' : '0 0 12px 0',
              padding: '10px 14px',
              borderRadius: '10px',
              background: '#ECFDF5',
              border: '1px solid #6EE7B7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#065F46'
            }}>
              <span>✅ {autoRefundNotice}</span>
              <button
                type="button"
                onClick={() => setAutoRefundNotice(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#065F46', fontWeight: 900, fontSize: '14px' }}
              >
                ✕
              </button>
            </div>
          )}
          {portalImportBanner && activeTab !== 'designer' && (
            <div style={{
              margin: '0 0 12px 0',
              padding: '10px 14px',
              borderRadius: '10px',
              background: '#FFF7ED',
              border: '1px solid #FDBA74',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#9A3412'
            }}>
              <span>✅ {portalImportBanner} — review roster/sizes below and adjust artwork in Step 1 if needed.</span>
              <button
                type="button"
                onClick={() => setPortalImportBanner(null)}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: '#9A3412', fontWeight: 900, fontSize: '14px' }}
              >
                ✕
              </button>
            </div>
          )}
          {activeTab === 'designer' && (
            <Designer 
              designConfig={designConfig} 
              onDesignConfigChange={setDesignConfig} 
              metadata={metadata}
              currentUser={currentUser}
            />
          )}

          {activeTab === 'order' && (
            <OrderEntry 
              records={records} 
              onRecordsChange={setRecords}
              metadata={metadata}
              onMetadataChange={setMetadata}
              availableSizes={Object.keys(sizeDB)}
              onOpenSizeEditor={() => setSizeEditorOpen(true)}
            />
          )}


          {activeTab === 'nesting' && (
            <NestingView 
              records={records}
              onRecordsChange={setRecords}
              metadata={metadata}
              onMetadataChange={setMetadata}
              sizeDB={sizeDB}
              designConfig={designConfig}
              onDesignConfigChange={setDesignConfig}
              currentUser={currentUser}
              testMode={testMode}
              onUserChange={setCurrentUser}
              onOpenLogin={() => setLoginModalOpen(true)}
              onGoToArtwork={() => setActiveTab('designer')}
            />
          )}

          {activeTab === 'help' && (
            <HelpCenter 
              onImportRecords={handleRosterImport}
            />
          )}

          {activeTab === 'billing' && (
            <BillingSystem 
              records={records}
              metadata={metadata}
              currentUser={currentUser}
            />
          )}
        </section>
      </main>

      {/* Size Editor Popup Modal */}
      {sizeEditorOpen && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(23,23,23,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}
          onClick={(e) => { if (e.target === e.currentTarget) setSizeEditorOpen(false); }}
        >
          <div style={{ background: '#FFFFFF', border: '1px solid #DDD9D2', borderRadius: '14px', width: '100%', maxWidth: '980px', maxHeight: '88vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px', borderBottom: '1px solid #E8E4DE', background: '#F5F3EF' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span style={{ fontSize: '15px', fontWeight: '800', color: '#171717' }}>📐 Size Grading & Sizing Presets</span>
                <span style={{ fontSize: '10px', background: '#FFF0EB', color: '#C2410C', border: '1px solid #FCD7C8', padding: '2px 8px', borderRadius: '6px', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Master 18–60
                </span>
              </div>
              <button 
                onClick={() => setSizeEditorOpen(false)} 
                style={{ background: '#FFFFFF', border: '1px solid #D0CCC5', borderRadius: '6px', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#242321', fontSize: '14px', fontWeight: '700', transition: 'all 0.15s ease' }}
                title="Close Size Grading Editor"
              >
                ✕
              </button>
            </div>
            <div style={{ overflow: 'auto', flex: 1, padding: '20px' }}>
              <SizesDb userId={currentUser?.id} onDatabaseChange={handleSizeDatabaseChange} />
            </div>
          </div>
        </div>
      )}

      {/* Login Modal Overlay */}
      {loginModalOpen && (
        <LoginModal 
          onClose={() => setLoginModalOpen(false)} 
          onLoginStateChange={setCurrentUser}
          currentUser={currentUser}
          onOpenSubscription={() => {
            setLoginModalOpen(false);
            setSubscriptionModalOpen(true);
          }}
        />
      )}

      {/* Subscription & Recharge Plans Modal */}
      <SubscriptionModal
        isOpen={subscriptionModalOpen}
        onClose={() => setSubscriptionModalOpen(false)}
        currentUser={currentUser}
        onUserUpdate={setCurrentUser}
        onOpenLogin={() => setLoginModalOpen(true)}
      />

      {/* 🎁 ₹500 Free Trial Offer Modal */}
      <TrialOfferModal
        isOpen={trialModalOpen}
        onClose={() => setTrialModalOpen(false)}
        currentUser={currentUser}
        onOpenLogin={() => {
          setTrialModalOpen(false);
          setLoginModalOpen(true);
        }}
        onClaimSuccess={() => {
          if (currentUser?.email) {
            getTrialStatus(currentUser.email, currentUser.id).then((res) => {
              if (res.claim) {
                setTrialClaim(res.claim);
              }
            }).catch(() => {});
            fetchUserWallet(currentUser.email).then((w) => {
              if (w) {
                setCurrentUser((prev: any) => prev ? { ...prev, balance: w.balance } : null);
              }
            });
          }
        }}
      />
    </div>
  );
}
