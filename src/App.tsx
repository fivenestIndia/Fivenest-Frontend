import React, { useEffect, Component, ErrorInfo, ReactNode, Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import Home from './pages/Home';
import CookieConsentBanner from './components/layout/CookieConsentBanner';
import GlassTooltip from './components/common/GlassTooltip';

const OrderManagement = lazy(() => import('./pages/OrderManagement'));
const WebStudio = lazy(() => import('./pages/WebStudio'));
const Contact = lazy(() => import('./pages/Contact'));
const DesignDashboard = lazy(() => import('./pages/DesignDashboard'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const RefundPolicy = lazy(() => import('./pages/RefundPolicy'));
const DataRequest = lazy(() => import('./pages/DataRequest'));

function RouteLoadingFallback() {
  return (
    <div className="min-h-screen bg-[#FAF8F5] flex flex-col items-center justify-center gap-3">
      <div className="w-9 h-9 rounded-full border-3 border-[#E4572E]/25 border-t-[#E4572E] animate-spin" />
      <p className="text-xs font-bold tracking-wider uppercase text-[#71717A]">Loading workspace…</p>
    </div>
  );
}

// Helper to detect if accessed from an admin / design dashboard subdomain
function isSubdomainAdmin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host.startsWith('admin.') ||
    host.startsWith('dashboard.') ||
    host.startsWith('design.') ||
    host.startsWith('finance.') ||
    host.startsWith('command.')
  );
}

// Scroll to top on route change (for non-studio pages)
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!pathname.startsWith('/production') && !pathname.startsWith('/studio')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [pathname]);
  return null;
}

// Global Error Boundary to prevent blank white screens
interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('FiveNest caught application error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F3EF] flex items-center justify-center p-6 text-center font-sans">
          <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md border border-[#E8E4DE]">
            <div className="w-12 h-12 rounded-xl bg-red-50 text-red-500 mx-auto flex items-center justify-center font-black text-xl mb-3">
              !
            </div>
            <h2 className="text-xl font-black text-[#171717] mb-2">Something went wrong</h2>
            <p className="text-sm text-[#71717A] mb-4">An error occurred while loading this page.</p>
            <p className="text-xs text-red-600 bg-red-50 p-3 rounded-lg mb-6 font-mono text-left overflow-auto max-h-32">
              {this.state.error?.message || 'Unknown error'}
            </p>
            <button
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="px-5 py-2.5 bg-[#E4572E] text-white rounded-xl font-bold hover:bg-[#D4431B] transition-colors cursor-pointer"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const onAdminSubdomain = isSubdomainAdmin();

  return (
    <ErrorBoundary>
      <Router>
        <ScrollToTop />
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            {/* If accessed on an admin subdomain (e.g. admin.fivenest.in, dashboard.fivenest.in) */}
            {onAdminSubdomain && (
              <>
                <Route path="/" element={<DesignDashboard />} />
                <Route path="*" element={<DesignDashboard />} />
              </>
            )}

            {/* Dedicated Admin Design & Financial Dashboard Routes */}
            <Route path="/admin" element={<DesignDashboard />} />
            <Route path="/admin/*" element={<DesignDashboard />} />
            <Route path="/dashboard" element={<DesignDashboard />} />
            <Route path="/dashboard/*" element={<DesignDashboard />} />
            <Route path="/design-dashboard" element={<DesignDashboard />} />
            <Route path="/design-dashboard/*" element={<DesignDashboard />} />

            {/* Studio routes — standalone full viewport */}
            <Route path="/production" element={<WebStudio />} />
            <Route path="/production/*" element={<WebStudio />} />
            <Route path="/studio" element={<WebStudio />} />
            <Route path="/studio/*" element={<WebStudio />} />

            {/* Orders & Bills Management */}
            <Route path="/order-management" element={<OrderManagement />} />
            <Route path="/order-management/*" element={<OrderManagement />} />
            <Route path="/orders" element={<OrderManagement />} />
            <Route path="/orders/*" element={<OrderManagement />} />

            {/* Contact */}
            <Route path="/contact" element={<Contact />} />

            {/* Legal & Compliance Routes */}
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/refund" element={<RefundPolicy />} />
            <Route path="/cancellation-refund" element={<RefundPolicy />} />
            <Route path="/data-request" element={<DataRequest />} />
            <Route path="/privacy-request" element={<DataRequest />} />

            {/* Home */}
            <Route path="/" element={<Home />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </Suspense>
        <CookieConsentBanner />
        <GlassTooltip />
      </Router>
    </ErrorBoundary>
  );
}
