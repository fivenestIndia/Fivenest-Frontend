import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus, Search, Filter, Download, Settings, Factory, Palette, Printer,
  LayoutDashboard, Users, ShoppingBag, FileText, CreditCard, AlertTriangle,
  BookOpen, BarChart3, X, CheckCircle, ChevronDown, ChevronRight, Cloud, RefreshCw,
  Shirt, Zap, FileSpreadsheet, ArrowLeft, Building2, Scissors, TrendingUp
} from 'lucide-react';
import { Link } from 'react-router-dom';

import { useOrderStore, BusinessType, fmt, STATUS_COLORS, STATUS_LABELS } from '../hooks/useOrderStore';
import { subscribeSyncStatus, type CloudSyncStatus } from '../lib/orderSyncService';
import KPICards from '../components/orders/KPICards';
import CustomerPanel from '../components/orders/CustomerPanel';
import TransactionTable, { Column } from '../components/orders/TransactionTable';
import OrderForm, { type StudioOrderPrefill } from '../components/orders/OrderForm';
import DesignerBillForm from '../components/orders/DesignerBillForm';
import PrintingModule from '../components/orders/PrintingModule';
import PaymentDrawer from '../components/orders/PaymentDrawer';
import LedgerView from '../components/orders/LedgerView';
import ReportsView from '../components/orders/ReportsView';
import JobSheetModal from '../components/orders/JobSheetModal';
import DesignerBillModal from '../components/orders/DesignerBillModal';
import CompanyProfileModal from '../components/orders/CompanyProfileModal';
import PaymentsHub from '../components/orders/PaymentsHub';
import ExpensesView from '../components/orders/ExpensesView';
import ExpenseModal from '../components/orders/ExpenseModal';
import MonthlyAllLedgerView from '../components/orders/MonthlyAllLedgerView';
import AnimatedFinancialDashboard from '../components/orders/AnimatedFinancialDashboard';
import QuotationsView from '../components/orders/QuotationsView';
import ProductionFloorView from '../components/orders/ProductionFloorView';
import OrderProfitView from '../components/orders/OrderProfitView';
import { ManufacturerOrder, DesignerBill, FactoryExpense } from '../hooks/useOrderStore';
import { supabase, fetchUserWallet } from '../lib/supabaseClient';
import {
  fetchCloudCompanyProfile, getCompanyProfile, saveCompanyProfile, type CompanyProfile
} from '../lib/companyProfile';
import { canAccessOrderPortal, getSavedSubscription, isSubscriptionActive, type UserSubscriptionState } from '../lib/subscriptionPlans';
import { SubscriptionModal } from '../components/studio/SubscriptionModal';
import AccountMenu from '../components/auth/AccountMenu';

const cn = (...c: (string|undefined|boolean)[]) => c.filter(Boolean).join(' ');

// ─── Business Mode ────────────────────────────────────────────────────────────
type BusinessMode = 'all' | BusinessType;

// ─── Sub-navigation items per mode ───────────────────────────────────────────
type SubView = 'overview' | 'expenses' | 'order_profit' | 'monthly_ledger' | 'orders' | 'quotations' | 'shop_floor' | 'customers' | 'payments' | 'outstanding' | 'ledger' | 'reports';

interface NavItem { key: SubView; label: string; icon: React.FC<{size?: number; className?: string}> }

const NAV_ALL: NavItem[] = [
  { key: 'overview',       label: 'Overview',          icon: LayoutDashboard },
  { key: 'quotations',     label: 'Quotations',        icon: FileText        },
  { key: 'shop_floor',     label: 'Karigar & Stock',   icon: Scissors        },
  { key: 'expenses',       label: 'Factory Expenses',  icon: Zap             },
  { key: 'order_profit',   label: 'Order Profit',      icon: TrendingUp      },
  { key: 'monthly_ledger', label: 'All Ledger (P&L)',  icon: FileSpreadsheet },
  { key: 'customers',      label: 'Customers',         icon: Users           },
  { key: 'payments',       label: 'Payments & Due',    icon: CreditCard      },
  { key: 'ledger',         label: 'Party Ledger',      icon: BookOpen        },
  { key: 'reports',        label: 'Reports & GSTR-1',  icon: BarChart3       },
];
const NAV_MFG: NavItem[] = [
  { key: 'orders',         label: 'Orders',            icon: ShoppingBag     },
  { key: 'quotations',     label: 'Quotations',        icon: FileText        },
  { key: 'shop_floor',     label: 'Karigar & Stock',   icon: Scissors        },
  { key: 'expenses',       label: 'Factory Expenses',  icon: Zap             },
  { key: 'order_profit',   label: 'Order Profit',      icon: TrendingUp      },
  { key: 'payments',       label: 'Payments & Due',    icon: CreditCard      },
  { key: 'customers',      label: 'Customers',         icon: Users           },
  { key: 'monthly_ledger', label: 'All Ledger',        icon: FileSpreadsheet },
  { key: 'ledger',         label: 'Party Ledger',      icon: BookOpen        },
  { key: 'reports',        label: 'Reports & GSTR-1',  icon: BarChart3       },
];
const NAV_DSG: NavItem[] = [
  { key: 'orders',         label: 'Bills',             icon: FileText        },
  { key: 'quotations',     label: 'Quotations',        icon: FileText        },
  { key: 'expenses',       label: 'Factory Expenses',  icon: Zap             },
  { key: 'order_profit',   label: 'Order Profit',      icon: TrendingUp      },
  { key: 'payments',       label: 'Payments & Due',    icon: CreditCard      },
  { key: 'customers',      label: 'Customers',         icon: Users           },
  { key: 'monthly_ledger', label: 'All Ledger',        icon: FileSpreadsheet },
  { key: 'ledger',         label: 'Party Ledger',      icon: BookOpen        },
  { key: 'reports',        label: 'Reports & GSTR-1',  icon: BarChart3       },
];
const NAV_PRT: NavItem[] = [
  { key: 'orders',         label: 'Orders & Challans', icon: ShoppingBag     },
  { key: 'quotations',     label: 'Quotations',        icon: FileText        },
  { key: 'shop_floor',     label: 'Roll & Ink Stock',  icon: Scissors        },
  { key: 'expenses',       label: 'Factory Expenses',  icon: Zap             },
  { key: 'order_profit',   label: 'Order Profit',      icon: TrendingUp      },
  { key: 'payments',       label: 'Payments & Due',    icon: CreditCard      },
  { key: 'customers',      label: 'Customers',         icon: Users           },
  { key: 'monthly_ledger', label: 'All Ledger',        icon: FileSpreadsheet },
  { key: 'ledger',         label: 'Party Ledger',      icon: BookOpen        },
  { key: 'reports',        label: 'Reports & GSTR-1',  icon: BarChart3       },
];

function getNav(mode: BusinessMode): NavItem[] {
  if (mode === 'all') return NAV_ALL;
  if (mode === 'manufacturer') return NAV_MFG;
  if (mode === 'designer') return NAV_DSG;
  return NAV_PRT;
}

// ─── Toast notification ───────────────────────────────────────────────────────
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  React.useEffect(() => { const t = setTimeout(onClose, 3000); return () => clearTimeout(t); }, [onClose]);
  return (
    <motion.div
      initial={{ opacity: 0, y: 50, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 50 }}
      className="fixed bottom-6 right-6 z-[100] flex items-center gap-3 bg-[#171717] text-white px-5 py-3 rounded-2xl shadow-2xl"
    >
      <CheckCircle size={18} className="text-emerald-400 shrink-0" />
      <span className="text-sm font-semibold">{message}</span>
      <button onClick={onClose} className="ml-2 opacity-60 hover:opacity-100"><X size={14}/></button>
    </motion.div>
  );
}

// ─── Quick New Menu ───────────────────────────────────────────────────────────
function QuickNewMenu({ onMfgOrder, onDesignerBill, onPrintingOrder, onPayment, onCustomer, onExpense }: {
  onMfgOrder: () => void; onDesignerBill: () => void; onPrintingOrder: () => void;
  onPayment: () => void; onCustomer: () => void; onExpense: () => void;
}) {
  const [open, setOpen] = useState(false);
  const items = [
    { label: 'Manufacturing Order', icon: Factory, color: 'text-[#E4572E]', desc: 'Fabric to sizing order', action: onMfgOrder },
    { label: 'Designer Bill', icon: Palette, color: 'text-purple-600', desc: 'Syncs with Production Studio', action: onDesignerBill },
    { label: 'Printing Order', icon: Printer, color: 'text-blue-600', desc: 'Sublimation & DTF order', action: onPrintingOrder },
    { label: 'Factory Expense', icon: Zap, color: 'text-amber-600', desc: 'Light bills, rent, worker wages, etc.', action: onExpense },
    { label: 'Receive Payment', icon: CreditCard, color: 'text-emerald-600', desc: 'Record incoming payment', action: onPayment },
    { label: 'New Customer', icon: Users, color: 'text-zinc-600', desc: 'Add party to directory', action: onCustomer },
  ];

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#FF6B35] via-[#E4572E] to-[#D4431B] text-white text-sm font-black shadow-lg shadow-[#E4572E]/25 hover:shadow-xl hover:shadow-[#E4572E]/35 ring-2 ring-[#E4572E]/40 hover:ring-[#E4572E]/70 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
      >
        <span className="w-5 h-5 rounded-lg bg-white/20 flex items-center justify-center">
          <Plus size={14} className="stroke-[3]"/>
        </span>
        <span>+ New</span>
        <ChevronDown size={14} className={cn('transition-transform duration-200 opacity-90', open && 'rotate-180')}/>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            className="absolute right-0 top-full mt-2 w-64 bg-white border border-[#E8E4DE] rounded-2xl shadow-2xl z-30 overflow-hidden py-1 divide-y divide-[#F5F3EF]"
            onMouseLeave={() => setOpen(false)}
          >
            {items.map(item => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  onClick={() => { item.action(); setOpen(false); }}
                  className="flex items-center gap-3 w-full px-4 py-2.5 hover:bg-[#FAF8F5] text-left transition-colors group"
                >
                  <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-gray-50 group-hover:scale-110 transition-transform", item.color)}>
                    <Icon size={16}/>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-[#171717] leading-tight">{item.label}</p>
                    <p className="text-[11px] text-[#71717A] leading-tight truncate">{item.desc}</p>
                  </div>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Business Mode Switcher Config ───────────────────────────────────────────
interface ModeTabConfig {
  label: string;
  icon: React.FC<{size?: number; className?: string}>;
  badge?: string;
  activeClass: string;
  inactiveClass: string;
  iconColor: string;
  activeIconColor: string;
  badgeBg: string;
}

const MODE_CONFIG: Record<BusinessMode, ModeTabConfig> = {
  all: {
    label: 'All Business',
    icon: LayoutDashboard,
    activeClass: 'bg-[#18181B] text-white shadow-sm border-[#18181B]',
    inactiveClass: 'bg-white text-[#71717A] border-[#E8E4DE] hover:border-[#18181B]/40 hover:text-[#171717]',
    iconColor: 'text-[#71717A]',
    activeIconColor: 'text-white',
    badgeBg: 'bg-zinc-800 text-zinc-200',
  },
  manufacturer: {
    label: 'Manufacturer',
    icon: Factory,
    badge: 'MFG',
    activeClass: 'bg-gradient-to-r from-[#FF6B35] to-[#E4572E] text-white shadow-md shadow-[#E4572E]/25 border-transparent ring-2 ring-[#E4572E]/40 font-extrabold',
    inactiveClass: 'bg-orange-50/70 text-orange-950 border-orange-200 hover:bg-orange-100 hover:border-orange-300 font-bold',
    iconColor: 'text-[#E4572E]',
    activeIconColor: 'text-white',
    badgeBg: 'bg-[#E4572E] text-white',
  },
  designer: {
    label: 'Designer',
    icon: Palette,
    badge: 'DSG',
    activeClass: 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md shadow-purple-600/25 border-transparent ring-2 ring-purple-500/40 font-extrabold',
    inactiveClass: 'bg-purple-50/70 text-purple-950 border-purple-200 hover:bg-purple-100 hover:border-purple-300 font-bold',
    iconColor: 'text-purple-600',
    activeIconColor: 'text-white',
    badgeBg: 'bg-purple-600 text-white',
  },
  printing: {
    label: 'Printing Owner',
    icon: Printer,
    badge: 'PRINT',
    activeClass: 'bg-gradient-to-r from-blue-600 to-cyan-600 text-white shadow-md shadow-blue-600/25 border-transparent ring-2 ring-blue-500/40 font-extrabold',
    inactiveClass: 'bg-blue-50/70 text-blue-950 border-blue-200 hover:bg-blue-100 hover:border-blue-300 font-bold',
    iconColor: 'text-blue-600',
    activeIconColor: 'text-white',
    badgeBg: 'bg-blue-600 text-white',
  },
};

// ─── Manufacturer Orders Section ──────────────────────────────────────────────
function MfgOrdersView({ store, onEdit, onDuplicate, onView, onReceivePayment, onViewLedger, onNewOrder }: {
  store: ReturnType<typeof useOrderStore>;
  onEdit: (order: ManufacturerOrder) => void;
  onDuplicate?: (order: ManufacturerOrder) => void;
  onView: (order: ManufacturerOrder) => void;
  onReceivePayment: (customerId: string) => void;
  onViewLedger?: (customerId: string) => void;
  onNewOrder?: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'due' | 'production' | 'completed'>('all');

  const orders = store.state.manufacturerOrders;
  const dueCount = orders.filter(o => (o.balanceAmount !== undefined ? o.balanceAmount : o.outstanding) > 0).length;
  const prodCount = orders.filter(o => o.status === 'production').length;
  const compCount = orders.filter(o => o.status === 'completed' || o.status === 'dispatched' || o.status === 'ready').length;

  const filteredOrders = orders.filter(o => {
    const bal = o.balanceAmount !== undefined ? o.balanceAmount : o.outstanding;
    if (filter === 'due') return bal > 0;
    if (filter === 'production') return o.status === 'production';
    if (filter === 'completed') return o.status === 'completed' || o.status === 'dispatched' || o.status === 'ready';
    return true;
  });

  const columns: Column<ManufacturerOrder>[] = [
    { key: 'orderNumber', label: 'Invoice / Order #', sortable: true, render: row => (
      <button onClick={() => onView(row)} className="font-bold font-mono text-sm text-[#E4572E] hover:underline text-left flex items-center gap-1.5">
        <span>{row.orderNumber}</span>
      </button>
    )},
    { key: 'customerId', label: 'Customer / Party', render: row => {
      const c = store.state.customers.find(x => x.id === row.customerId);
      return (
        <div>
          {onViewLedger ? (
            <button
              type="button"
              onClick={() => onViewLedger(row.customerId)}
              className="font-bold text-sm text-[#171717] hover:text-[#E4572E] hover:underline text-left block"
              title="Click to view Customer Ledger"
            >
              {c?.businessName || '—'}
            </button>
          ) : (
            <p className="font-bold text-sm text-[#171717]">{c?.businessName || '—'}</p>
          )}
          <p className="text-xs text-[#71717A]">{row.teamName || c?.name}</p>
        </div>
      );
    }},
    { key: 'fabric', label: 'Fabric & Print', render: row => (
      <div>
        <span className="font-bold text-xs text-[#171717]">{row.fabric || '—'}</span>
        {row.printDetails && <p className="text-[10px] text-[#71717A]">{row.printDetails}</p>}
      </div>
    )},
    { key: 'totalQty', label: 'Qty', sortable: true, render: row => {
      const total = row.totalQty || row.items?.reduce((s, i) => s + (i.totalQty || 0), 0) || 0;
      return (
        <div>
          <span className="font-black text-sm text-[#171717]">{total} pcs</span>
          {(row.totalHalfQty !== undefined || row.totalFullQty !== undefined) && (
            <p className="text-[10px] text-[#71717A]">H: {row.totalHalfQty || 0} · F: {row.totalFullQty || 0}</p>
          )}
        </div>
      );
    }},
    { key: 'grandTotal', label: 'Order Total', sortable: true, render: row => <span className="font-bold text-sm text-[#171717]">{fmt(row.grandTotal)}</span> },
    { key: 'totalPaid', label: 'Advance Paid', render: row => <span className="text-emerald-600 font-bold text-sm">{fmt(row.totalPaid)}</span> },
    { key: 'outstanding', label: 'Balance Due', sortable: true, render: row => {
      const bal = row.balanceAmount !== undefined ? row.balanceAmount : row.outstanding;
      return (
        <span className={cn('font-black text-sm', bal > 0 ? 'text-red-600' : 'text-emerald-700')}>
          {fmt(bal)}
        </span>
      );
    }},
    { key: 'status', label: 'Stages & Status', render: row => {
      const st = row.stageStatus;
      return (
        <div className="space-y-1">
          <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border', STATUS_COLORS[row.status])}>
            {STATUS_LABELS[row.status]}
          </span>
          {st && (
            <div className="flex gap-1 text-[9px] font-mono">
              <span title={`Design: ${st.design}`} className={cn('px-1 rounded', st.design==='done'?'bg-emerald-100 text-emerald-800':st.design==='in_progress'?'bg-blue-100 text-blue-800':'bg-gray-100 text-gray-500')}>D</span>
              <span title={`Fabric: ${st.fabric}`} className={cn('px-1 rounded', st.fabric==='done'?'bg-emerald-100 text-emerald-800':st.fabric==='in_progress'?'bg-blue-100 text-blue-800':'bg-gray-100 text-gray-500')}>F</span>
              <span title={`Print: ${st.print}`} className={cn('px-1 rounded', st.print==='done'?'bg-emerald-100 text-emerald-800':st.print==='in_progress'?'bg-blue-100 text-blue-800':'bg-gray-100 text-gray-500')}>P</span>
              <span title={`Stitch: ${st.stitch}`} className={cn('px-1 rounded', st.stitch==='done'?'bg-emerald-100 text-emerald-800':st.stitch==='in_progress'?'bg-blue-100 text-blue-800':'bg-gray-100 text-gray-500')}>S</span>
            </div>
          )}
        </div>
      );
    }},
  ];

  return (
    <div className="space-y-3">
      {/* Quick Filter Bar & Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-[#E8E4DE]">
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
          {[
            { key: 'all', label: 'All Orders', count: orders.length },
            { key: 'due', label: 'Payment Due', count: dueCount, badgeColor: 'bg-red-100 text-red-700' },
            { key: 'production', label: 'In Factory', count: prodCount, badgeColor: 'bg-blue-100 text-blue-700' },
            { key: 'completed', label: 'Ready / Done', count: compCount, badgeColor: 'bg-emerald-100 text-emerald-700' },
          ].map(f => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key as typeof filter)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap',
                filter === f.key
                  ? 'bg-[#18181B] text-white border-[#18181B] shadow-2xs'
                  : 'bg-[#FAF8F5] text-slate-600 border-[#E8E4DE] hover:border-slate-300 hover:bg-white'
              )}
            >
              <span>{f.label}</span>
              <span className={cn('px-1.5 py-0.2 rounded-full text-[10px] font-black', filter === f.key ? 'bg-white/20 text-white' : f.badgeColor || 'bg-slate-200 text-slate-700')}>
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {onNewOrder && (
          <button
            onClick={onNewOrder}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#FF6B35] to-[#E4572E] text-white text-xs sm:text-sm font-bold hover:shadow-md transition-all shadow-xs cursor-pointer ml-auto"
          >
            <Plus size={15} /> New Manufacturing Order
          </button>
        )}
      </div>

      <TransactionTable<ManufacturerOrder>
        columns={columns}
        rows={filteredOrders}
        actions={['view', 'quickPay', 'edit', 'duplicate', 'payment', 'delete']}
        onAction={(action, row) => {
          if (action === 'view') onView(row);
          if (action === 'quickPay') {
            if (confirm(`Mark ${row.orderNumber} (${fmt(row.outstanding)}) PAID in full via UPI?`)) {
              store.dispatch({
                type: 'QUICK_SETTLE_ORDER',
                payload: { orderId: row.id, orderType: 'manufacturer', customerId: row.customerId, mode: 'upi' },
              });
            }
          }
          if (action === 'edit') onEdit(row);
          if (action === 'duplicate') onDuplicate?.(row);
          if (action === 'payment') onReceivePayment(row.customerId);
          if (action === 'delete') { if(confirm(`Delete ${row.orderNumber}?`)) store.dispatch({ type: 'DELETE_MFG_ORDER', payload: row.id }); }
        }}
        emptyTitle="No Manufacturing Orders Found"
        emptyDesc={filter !== 'all' ? `No orders matching filter "${filter}".` : 'Start creating orders and factory job sheets for your jersey manufacturing business.'}
        addLabel="+ New Manufacturing Order"
        onAdd={onNewOrder}
      />
    </div>
  );
}

// ─── Designer Bills Section ───────────────────────────────────────────────────
function DesignerBillsView({ store, onReceivePayment, onView, onViewLedger, onNewBill }: {
  store: ReturnType<typeof useOrderStore>;
  onReceivePayment: (customerId: string) => void;
  onView?: (bill: DesignerBill) => void;
  onViewLedger?: (customerId: string) => void;
  onNewBill?: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'due' | 'paid'>('all');

  const bills = store.state.designerBills;
  const dueCount = bills.filter(b => b.outstanding > 0).length;
  const paidCount = bills.filter(b => b.outstanding <= 0).length;

  const filteredBills = bills.filter(b => {
    if (filter === 'due') return b.outstanding > 0;
    if (filter === 'paid') return b.outstanding <= 0;
    return true;
  });

  const columns: Column<DesignerBill>[] = [
    {
      key: 'billNumber',
      label: 'Invoice / Bill #',
      sortable: true,
      render: row => (
        <button
          type="button"
          onClick={() => onView?.(row)}
          className="font-mono text-xs font-bold text-purple-600 hover:text-purple-800 hover:underline text-left flex items-center gap-1"
          title="Click to view Designer Tax Invoice"
        >
          <span>{row.billNumber}</span>
        </button>
      ),
    },
    { key: 'customerId', label: 'Customer / Party', render: row => {
      const c = store.state.customers.find(x => x.id === row.customerId);
      return onViewLedger ? (
        <button
          type="button"
          onClick={() => onViewLedger(row.customerId)}
          className="font-bold text-sm text-[#171717] hover:text-[#E4572E] hover:underline text-left block"
          title="Click to view Customer Ledger"
        >
          {c?.businessName || '—'}
        </button>
      ) : (
        <span className="font-semibold">{c?.businessName||'—'}</span>
      );
    }},
    { key: 'productionJobId', label: 'Job Ref', hideOnMobile: true, render: row => (
      <span className="text-xs font-mono text-[#52525B]">{row.productionJobId || '—'}</span>
    )},
    { key: 'date', label: 'Date', sortable: true, render: row => {
      const d = new Date(row.date);
      const dateText = !isNaN(d.getTime())
        ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })
        : row.date || '—';
      return <span className="text-xs">{dateText}</span>;
    }},
    { key: 'grandTotal', label: 'Amount', sortable: true, render: row => <span className="font-semibold">{fmt(row.grandTotal)}</span> },
    { key: 'totalPaid', label: 'Paid', render: row => <span className="text-emerald-600 font-semibold">{fmt(row.totalPaid)}</span> },
    { key: 'outstanding', label: 'Balance Due', sortable: true, render: row => (
      <span className={cn('font-bold', row.outstanding > 0 ? 'text-red-600' : 'text-emerald-600')}>{fmt(row.outstanding)}</span>
    )},
    { key: 'paymentStatus', label: 'Status', render: row => (
      <span className={cn('inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border', STATUS_COLORS[row.paymentStatus])}>{STATUS_LABELS[row.paymentStatus]}</span>
    )},
  ];

  return (
    <div className="space-y-3">
      {/* Live sync banner with Production Studio */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-2.5 bg-purple-50/80 border border-purple-200/80 rounded-2xl text-xs">
        <div className="flex items-center gap-2 text-purple-900">
          <span className="w-2 h-2 rounded-full bg-purple-600 animate-pulse shrink-0" />
          <span className="font-bold">Live Synced with Production Studio:</span>
          <span className="text-purple-700 hidden md:inline">Invoices & bills from exports and billing records appear here automatically.</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/production"
            className="font-bold text-purple-700 hover:text-purple-900 hover:underline flex items-center gap-1"
          >
            Open Production Studio →
          </Link>
        </div>
      </div>

      {/* Filter Chips & Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-[#E8E4DE]">
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
          {[
            { key: 'all', label: 'All Bills', count: bills.length },
            { key: 'due', label: 'Payment Due', count: dueCount, badgeColor: 'bg-red-100 text-red-700' },
            { key: 'paid', label: 'Paid / Cleared', count: paidCount, badgeColor: 'bg-emerald-100 text-emerald-700' },
          ].map(f => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key as typeof filter)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap',
                filter === f.key
                  ? 'bg-purple-900 text-white border-purple-900 shadow-2xs'
                  : 'bg-[#FAF8F5] text-slate-600 border-[#E8E4DE] hover:border-slate-300 hover:bg-white'
              )}
            >
              <span>{f.label}</span>
              <span className={cn('px-1.5 py-0.2 rounded-full text-[10px] font-black', filter === f.key ? 'bg-white/20 text-white' : f.badgeColor || 'bg-slate-200 text-slate-700')}>
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {onNewBill && (
          <button
            onClick={onNewBill}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 text-white text-xs sm:text-sm font-bold hover:bg-purple-700 shadow-xs cursor-pointer ml-auto"
          >
            <Plus size={15} /> New Designer Bill
          </button>
        )}
      </div>

      <TransactionTable<DesignerBill>
        columns={columns}
        rows={filteredBills}
        actions={['view', 'quickPay', 'payment', 'delete']}
        onAction={(action, row) => {
          if (action === 'view') onView?.(row);
          if (action === 'quickPay') {
            if (confirm(`Mark ${row.billNumber} (${fmt(row.outstanding)}) PAID in full via UPI?`)) {
              store.dispatch({
                type: 'QUICK_SETTLE_ORDER',
                payload: { orderId: row.id, orderType: 'designer', customerId: row.customerId, mode: 'upi' },
              });
            }
          }
          if (action === 'payment') onReceivePayment(row.customerId);
          if (action === 'delete') { if(confirm(`Delete ${row.billNumber}?`)) store.dispatch({ type: 'DELETE_DESIGNER_BILL', payload: row.id }); }
        }}
        emptyTitle="No Designer Bills"
        emptyDesc={filter !== 'all' ? `No bills matching filter "${filter}".` : "Invoices & bills created or exported in Production Studio (https://www.fivenest.in/production) will automatically appear here."}
        addLabel="Go to Production Studio"
        onAdd={() => window.open('/production', '_self')}
      />
    </div>
  );
}

// ─── Payments History View ────────────────────────────────────────────────────

// ─── MAIN PAGE ────────────────────────────────────────────────────────────────
export default function OrderManagement() {
  // User & Subscription access gate
  const [currentUser, setCurrentUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem('fivenest_active_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const store = useOrderStore(currentUser?.email);
  const [businessMode, setBusinessMode] = useState<BusinessMode>('all');
  const [subView, setSubView] = useState<SubView>('overview');
  const [globalSearch, setGlobalSearch] = useState('');

  // Modal states
  const [showMfgForm, setShowMfgForm] = useState(false);
  const [editOrder, setEditOrder] = useState<ManufacturerOrder | null>(null);
  const [duplicateOrder, setDuplicateOrder] = useState<ManufacturerOrder | null>(null);
  const [jobSheetOrder, setJobSheetOrder] = useState<ManufacturerOrder | null>(null);
  const [viewingDesignerBill, setViewingDesignerBill] = useState<DesignerBill | null>(null);
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useState<string | undefined>();
  const [mfgPrefillCustomerId, setMfgPrefillCustomerId] = useState<string | undefined>();
  const [showDesignerForm, setShowDesignerForm] = useState(false);
  const [dsgPrefillCustomerId, setDsgPrefillCustomerId] = useState<string | undefined>();
  const [showPaymentDrawer, setShowPaymentDrawer] = useState(false);
  const [paymentCustomerId, setPaymentCustomerId] = useState<string | undefined>();
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseToEdit, setExpenseToEdit] = useState<FactoryExpense | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('synced');

  const [subscription, setSubscription] = useState<UserSubscriptionState | null>(() => getSavedSubscription());
  const [showSubscriptionModal, setShowSubscriptionModal] = useState<boolean>(false);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile>(getCompanyProfile);
  const [showCompanyProfileModal, setShowCompanyProfileModal] = useState(false);
  const [studioHandoff, setStudioHandoff] = useState<StudioOrderPrefill | null>(null);
  const [orderStudioPrefill, setOrderStudioPrefill] = useState<StudioOrderPrefill | null>(null);
  const [printingStudioPrefill, setPrintingStudioPrefill] = useState<StudioOrderPrefill | null>(null);

  React.useEffect(() => {
    const syncCompany = () => setCompanyProfile(getCompanyProfile());
    window.addEventListener('fn_company_profile_updated', syncCompany);
    return () => window.removeEventListener('fn_company_profile_updated', syncCompany);
  }, []);

  React.useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('fromStudio') !== '1') return;
      const raw = localStorage.getItem('fn_portal_prefill_job');
      if (!raw) return;
      const parsed = JSON.parse(raw) as StudioOrderPrefill;
      localStorage.removeItem('fn_portal_prefill_job');
      setStudioHandoff(parsed);
      if (window.history?.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch {}
  }, []);

  React.useEffect(() => {
    async function verifyUser() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          const wallet = await fetchUserWallet(session.user.id);
          const verifiedUser = {
            id: session.user.id,
            email: session.user.email || '',
            name: session.user.user_metadata?.full_name || session.user.user_metadata?.name || wallet?.name || 'User',
            balance: typeof wallet?.balance === 'number' ? wallet.balance : 0
          };
          setCurrentUser(verifiedUser);
          try {
            localStorage.setItem('fivenest_active_user', JSON.stringify(verifiedUser));
          } catch {}
          fetchCloudCompanyProfile().catch(() => {});
        } else {
          setCurrentUser(null);
          try {
            localStorage.removeItem('fivenest_active_user');
          } catch {}
        }
      } catch (e) {
        setCurrentUser(null);
      }
      setCheckingAuth(false);
    }
    verifyUser();

    const handleSubUpdate = (e: any) => {
      setSubscription(e.detail);
    };
    const handleUserUpdate = (e: any) => {
      setCurrentUser(e.detail);
      setSubscription(getSavedSubscription());
    };
    window.addEventListener('fivenest_subscription_updated', handleSubUpdate);
    window.addEventListener('fivenest_user_updated', handleUserUpdate);
    return () => {
      window.removeEventListener('fivenest_subscription_updated', handleSubUpdate);
      window.removeEventListener('fivenest_user_updated', handleUserUpdate);
    };
  }, []);

  const hasAccess = canAccessOrderPortal(currentUser, subscription);

  React.useEffect(() => {
    return subscribeSyncStatus((st) => setSyncStatus(st));
  }, []);

  const nav = getNav(businessMode);
  const stats = store.getKPIStats(businessMode);

  const showToast = (msg: string) => { setToast(msg); };

  const openCustomerLedger = (customerId?: string) => {
    if (customerId) setSelectedLedgerCustomerId(customerId);
    setSubView('ledger');
  };

  const openExpenseModal = (expense?: FactoryExpense) => {
    setExpenseToEdit(expense || null);
    setShowExpenseModal(true);
  };

  const openMfgOrder = (customerId?: string, prefill?: StudioOrderPrefill | null) => {
    setMfgPrefillCustomerId(customerId);
    setOrderStudioPrefill(prefill || null);
    setEditOrder(null);
    setDuplicateOrder(null);
    setShowMfgForm(true);
    if (businessMode !== 'manufacturer') { setBusinessMode('manufacturer'); setSubView('orders'); }
  };

  const openDesignerBill = (customerId?: string) => {
    setDsgPrefillCustomerId(customerId);
    setShowDesignerForm(true);
    if (businessMode !== 'designer') { setBusinessMode('designer'); setSubView('orders'); }
  };

  const openPayment = (customerId?: string) => {
    setPaymentCustomerId(customerId);
    setShowPaymentDrawer(true);
  };

  const openPrintingOrder = (prefill?: StudioOrderPrefill | null) => {
    if (prefill) setPrintingStudioPrefill(prefill);
    setBusinessMode('printing');
    setSubView('orders');
  };

  // Access control gate: Only plans >= ₹5,000, wallet balance >= ₹5,000, or admins can access Order Portal
  if (!checkingAuth && !hasAccess) {
    return (
      <div className="min-h-screen bg-[#090D16] text-[#F8FAFC] flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full bg-[#0F172A] border border-white/10 rounded-2xl p-8 text-center shadow-2xl relative">
          <div className="w-16 h-16 rounded-full bg-orange-500/10 border border-orange-500/30 text-[#E4572E] flex items-center justify-center mx-auto mb-5 shadow-lg">
            <ShoppingBag size={30} />
          </div>

          <h2 className="text-xl font-black text-white mb-2">
            Order Portal Access Restricted
          </h2>
          
          <p className="text-sm text-[#94A3B8] leading-relaxed mb-6">
            Manufacturing orders, job sheets, client billing, and factory ledgers are exclusively available on plans <strong>₹5,000 and above</strong> (Monthly Pro, Factory &amp; Quarterly Growth/Pro) or whenever your wallet balance crosses <strong>₹5,000</strong>.
          </p>

          <div className="bg-white/5 border border-white/10 rounded-xl p-4 mb-6 text-left text-xs text-[#CBD5E1] flex flex-col gap-2">
            <div className="flex items-center gap-2 text-emerald-400 font-bold">
              <CheckCircle size={15} /> Included with ₹5,000+ Plans or Balance:
            </div>
            <div>• Complete Manufacturing Order creation with sizing breakdown</div>
            <div>• Sublimation &amp; DTF Job Sheets with PDF print downloads</div>
            <div>• Factory Expenses, Profit &amp; Loss reports &amp; Party Ledgers</div>
            <div>• 100% of upfront plan amount is credited directly to your export wallet!</div>
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              onClick={() => setShowSubscriptionModal(true)}
              className="w-full py-3.5 px-4 rounded-xl border-none bg-gradient-to-r from-[#E4572E] to-[#EA580C] text-white text-sm font-black flex items-center justify-center gap-2 shadow-lg shadow-orange-500/30 hover:brightness-110 transition-all cursor-pointer"
            >
              <Zap size={16} />
              <span>Unlock Order Portal — Choose Plan (₹5,000+)</span>
            </button>

            <Link to="/studio" className="no-underline">
              <button
                className="w-full py-2.5 px-4 rounded-xl border border-white/10 bg-white/5 text-[#94A3B8] hover:text-white text-xs font-semibold cursor-pointer transition-all"
              >
                Back to Web Studio
              </button>
            </Link>

            {currentUser && (
              <div className="pt-2 flex justify-center">
                <AccountMenu
                  user={currentUser}
                  compact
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
            )}
          </div>

          <SubscriptionModal
            isOpen={showSubscriptionModal}
            onClose={() => setShowSubscriptionModal(false)}
            currentUser={currentUser}
            onUserUpdate={(u) => {
              setCurrentUser(u);
              setSubscription(getSavedSubscription());
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F3EF] flex flex-col">
      {/* ── Top Header ──────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E8E4DE] shadow-sm">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex items-center gap-3 sm:gap-4">
          {/* Back to home */}
          <Link to="/" className="flex items-center gap-2 mr-1 shrink-0" title="Go to FiveNest Home">
            <span className="w-8 h-8 rounded-xl bg-[#E4572E] flex items-center justify-center text-white font-black text-sm shadow-xs">F</span>
            <span className="text-sm font-bold text-[#171717] hidden sm:block">FiveNest</span>
          </Link>

          {/* Prominent Back to Production Studio Button */}
          <Link
            to="/production"
            className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#E4572E] border border-orange-200/90 text-xs sm:text-sm font-black transition-all hover:scale-[1.02] shadow-xs shrink-0 group"
            title="Return to Sublimation Production Studio & Canvas"
          >
            <Shirt size={16} className="text-[#E4572E] group-hover:rotate-6 transition-transform" />
            <span className="hidden sm:inline">Production Studio</span>
            <span className="sm:hidden">Studio</span>
          </Link>

          <div className="h-6 w-px bg-[#E8E4DE] hidden md:block"/>
          <h1 className="text-sm font-black text-[#171717] hidden md:block whitespace-nowrap">Orders & Factory Ledger</h1>

          {/* Global search */}
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#71717A]"/>
            <input
              value={globalSearch} onChange={e => setGlobalSearch(e.target.value)}
              placeholder="Search customer, order, invoice..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E8E4DE] text-sm focus:outline-none focus:border-[#E4572E] focus:ring-1 focus:ring-[#E4572E]/20 bg-[#FAF8F5]"
            />
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {((subscription && isSubscriptionActive(subscription)) || (currentUser && currentUser.balance > 0)) ? (
              <button
                onClick={() => setShowSubscriptionModal(true)}
                className="hidden sm:flex items-center justify-center w-8 h-8 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#E4572E] border border-orange-200 transition-all cursor-pointer shadow-sm"
                title={`Subscription Plans & Wallet Recharge (${subscription?.planName || `Balance: ₹${currentUser?.balance?.toFixed(2)}`})`}
              >
                <Zap size={15} />
              </button>
            ) : (
              <button
                onClick={() => setShowSubscriptionModal(true)}
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#E4572E] border border-orange-200 text-xs font-bold transition-all cursor-pointer"
                title="View Subscription & Recharge Plans"
              >
                <Zap size={13} />
                <span>Plans / Recharge</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCompanyProfileModal(true)}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E8E4DE] bg-white hover:bg-[#FAF8F5] text-xs font-bold text-[#171717] transition-all cursor-pointer"
              title="Edit Company GSTIN, Bank Details & UPI QR ID"
            >
              <Building2 size={13} className="text-[#E4572E]" />
              <span>Business & UPI</span>
            </button>
            {businessMode === 'all' && (
              <QuickNewMenu
                onMfgOrder={() => openMfgOrder()}
                onDesignerBill={() => openDesignerBill()}
                onPrintingOrder={() => openPrintingOrder()}
                onExpense={() => openExpenseModal()}
                onPayment={() => openPayment()}
                onCustomer={() => { setSubView('customers'); }}
              />
            )}
            <AccountMenu
              user={currentUser}
              compact
              onOpenPlans={() => setShowSubscriptionModal(true)}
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
        </div>
      </header>

      {studioHandoff && (
        <div className="bg-gradient-to-r from-orange-50 via-amber-50 to-blue-50 border-b border-orange-200 px-6 py-3">
          <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold text-[#171717]">
              <span className="px-2 py-0.5 rounded-full bg-[#E4572E] text-white text-[10px] font-black uppercase tracking-wider">Studio Job</span>
              <span>
                {studioHandoff.customerName || 'Walk-in Client'}
                {studioHandoff.orderNum ? ` • #${studioHandoff.orderNum}` : ''}
                {studioHandoff.totalJerseys ? ` • ${studioHandoff.totalJerseys} pcs` : ''}
                {studioHandoff.artworkSummary ? ` (${studioHandoff.artworkSummary})` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const job = studioHandoff;
                  setStudioHandoff(null);
                  openMfgOrder(undefined, job);
                }}
                className="px-3 py-1.5 rounded-xl bg-[#E4572E] text-white text-xs font-bold hover:bg-[#D4431B] shadow-xs cursor-pointer"
              >
                + Manufacturing Order
              </button>
              <button
                type="button"
                onClick={() => {
                  const job = studioHandoff;
                  setStudioHandoff(null);
                  openPrintingOrder(job);
                }}
                className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 shadow-xs cursor-pointer"
              >
                + Printing Invoice
              </button>
              <button
                type="button"
                onClick={() => setStudioHandoff(null)}
                className="p-1.5 rounded-lg text-[#52525B] hover:bg-white/70"
                title="Dismiss"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Business Mode Switcher ───────────────────────────────────────────── */}
      <div className="bg-white border-b border-[#E8E4DE]">
        <div className="max-w-[1600px] mx-auto px-6 py-2.5 flex items-center gap-2 overflow-x-auto">
          {/* All Business Mode */}
          {(() => {
            const mode: BusinessMode = 'all';
            const cfg = MODE_CONFIG[mode];
            const Icon = cfg.icon;
            const isActive = businessMode === mode;
            return (
              <button
                key={mode}
                onClick={() => {
                  setBusinessMode('all');
                  setSubView('overview');
                }}
                className={cn(
                  'flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold border transition-all whitespace-nowrap',
                  isActive ? cfg.activeClass : cfg.inactiveClass
                )}
              >
                <Icon size={15} className={isActive ? cfg.activeIconColor : cfg.iconColor} />
                <span>{cfg.label}</span>
              </button>
            );
          })()}

          {/* Visual Separator before Core Business Tabs */}
          <div className="h-6 w-px bg-[#E8E4DE] mx-1 shrink-0 hidden sm:block" />

          {/* 3 Main Core Business Tabs: Manufacture, Designer, Printing Owner */}
          {(['manufacturer', 'designer', 'printing'] as BusinessMode[]).map(mode => {
            const cfg = MODE_CONFIG[mode];
            const Icon = cfg.icon;
            const isActive = businessMode === mode;
            const count =
              mode === 'manufacturer'
                ? (store.state?.manufacturerOrders?.length || 0)
                : mode === 'designer'
                ? (store.state?.designerBills?.length || 0)
                : mode === 'printing'
                ? (store.state?.printingOrders?.length || 0)
                : 0;

            return (
              <button
                key={mode}
                onClick={() => {
                  setBusinessMode(mode);
                  if (subView === 'overview') {
                    setSubView('orders');
                  }
                }}
                className={cn(
                  'flex items-center gap-2 px-4 py-2 rounded-xl text-sm border transition-all whitespace-nowrap shadow-xs',
                  isActive
                    ? cfg.activeClass
                    : cn(cfg.inactiveClass, 'border')
                )}
              >
                <div className={cn(
                  'w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors',
                  isActive ? 'bg-white/20 text-white' : 'bg-white shadow-xs'
                )}>
                  <Icon size={13} className={isActive ? cfg.activeIconColor : cfg.iconColor} />
                </div>
                <span className="font-extrabold">{cfg.label}</span>
                {count > 0 && (
                  <span className={cn(
                    'text-[10px] font-black px-1.5 py-0.5 rounded-full',
                    isActive ? 'bg-white/25 text-white' : cfg.badgeBg + ' text-white'
                  )}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}

          {/* Consolidated stats in switcher bar */}
          <div className="ml-auto flex items-center gap-3 sm:gap-4 text-xs sm:text-sm shrink-0">
            {/* Cloud Sync Status Indicator */}
            <div 
              title={syncStatus === 'synced' ? 'Order definitions (~2 KB JSON) backed up in Supabase database' : (syncStatus === 'syncing' ? 'Syncing orders with Supabase...' : 'Saved in local storage')}
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors',
                syncStatus === 'synced' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                syncStatus === 'syncing' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                'bg-zinc-100 text-zinc-600 border-zinc-200'
              )}
            >
              {syncStatus === 'syncing' ? (
                <RefreshCw size={11} className="animate-spin text-blue-600" />
              ) : (
                <Cloud size={12} className={syncStatus === 'synced' ? 'text-emerald-600' : 'text-zinc-500'} />
              )}
              <span className="hidden sm:inline">
                {syncStatus === 'synced' ? 'Supabase Synced' : syncStatus === 'syncing' ? 'Syncing...' : 'Local Cache'}
              </span>
            </div>

            <span className="text-[#71717A]">
              Outstanding: <span className="font-black text-red-600">{fmt(stats.outstanding)}</span>
            </span>
            <span className="text-[#71717A] hidden sm:inline">
              This Month: <span className="font-black text-[#E4572E]">{fmt(stats.thisMonth)}</span>
            </span>
          </div>
        </div>
      </div>

      {/* ── Sub Navigation Pill Bar (Responsive: Mobile, Tablet, Desktop) ──────── */}
      <div className="bg-[#FAF8F5] border-b border-[#E8E4DE] sticky top-[57px] z-20 shadow-2xs">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-2 flex items-center justify-between gap-4 overflow-x-auto">
          {/* Sub Navigation Tabs */}
          <div className="flex items-center gap-1.5 shrink-0 py-0.5">
            {nav.map(item => {
              const Icon = item.icon;
              const active = subView === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setSubView(item.key)}
                  className={cn(
                    'flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap cursor-pointer',
                    active
                      ? 'bg-white text-[#171717] shadow-xs border border-[#E8E4DE]'
                      : 'text-[#71717A] hover:text-[#171717] hover:bg-white/60'
                  )}
                >
                  <Icon size={14} className={active ? 'text-[#E4572E]' : 'text-[#71717A]'} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Main content (Full Width & Spacious) ──────────────────────────────── */}
      <div className="flex-1 w-full max-w-[1600px] mx-auto p-4 sm:p-6 overflow-y-auto min-w-0">
        <main className="w-full min-w-0">
          <AnimatePresence mode="wait">
            <motion.div key={`${businessMode}-${subView}`}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
            >
              {/* Overview / Dashboard (Consolidated Cockpit for All Business) */}
              {subView === 'overview' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-black text-[#171717]">
                      Business Command Center
                    </h2>
                    <p className="text-sm text-[#71717A] mt-0.5">
                      Consolidated operations & financial control for Manufacturing, Design Studio, and Printing
                    </p>
                  </div>

                  {/* ── Animated Monthly Income vs. Factory Expenses Dashboard ── */}
                  <AnimatedFinancialDashboard
                    store={store}
                    onOpenLedger={() => setSubView('monthly_ledger')}
                    onNewExpense={() => openExpenseModal()}
                    onReceivePayment={() => openPayment()}
                  />

                  <KPICards stats={stats} mode="all" />

                  {/* ── Smart Business Hub (Manufacturer, Designer, Printing Owner Cards) ── */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {/* Manufacturer Card */}
                    <div className="bg-white border border-[#E8E4DE] hover:border-orange-300 rounded-2xl p-5 shadow-sm transition-all flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-9 h-9 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center font-bold">
                              <Factory size={18} />
                            </span>
                            <div>
                              <h4 className="font-black text-sm text-[#171717]">Manufacturer</h4>
                              <p className="text-[10px] text-[#71717A] uppercase font-bold tracking-wider">Sportswear Production</p>
                            </div>
                          </div>
                          <span className="text-xs font-black text-orange-700 bg-orange-50 px-2.5 py-0.5 rounded-full border border-orange-200">
                            {store.state.manufacturerOrders.length} Orders
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 my-3 p-3 bg-[#FAF8F5] rounded-xl border border-[#E8E4DE] text-xs">
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Invoiced</span>
                            <span className="font-black text-[#171717]">{fmt(stats.mfgRevenue)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Balance Due</span>
                            <span className="font-black text-red-600">{fmt(store.state.manufacturerOrders.reduce((s,o)=>s+o.outstanding,0))}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#71717A] px-1 mb-2">
                          <span>In Production: <strong className="text-[#171717]">{store.state.manufacturerOrders.filter(o=>o.status==='production').length}</strong></span>
                          <span>Ready/Sent: <strong className="text-[#171717]">{store.state.manufacturerOrders.filter(o=>o.status==='ready'||o.status==='dispatched').length}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-3 border-t border-[#E8E4DE]">
                        <button
                          onClick={() => { setBusinessMode('manufacturer'); setSubView('orders'); }}
                          className="flex-1 py-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-bold transition-colors text-center flex items-center justify-center gap-1"
                        >
                          Open Orders <ChevronRight size={14} />
                        </button>
                        <button
                          onClick={() => openMfgOrder()}
                          className="px-3 py-2 rounded-xl bg-[#E4572E] hover:bg-[#D4431B] text-white text-xs font-bold transition-colors"
                          title="New Manufacturer Order"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Designer Studio Card */}
                    <div className="bg-white border border-[#E8E4DE] hover:border-purple-300 rounded-2xl p-5 shadow-sm transition-all flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-bold">
                              <Palette size={18} />
                            </span>
                            <div>
                              <h4 className="font-black text-sm text-[#171717]">Designer Studio</h4>
                              <p className="text-[10px] text-[#71717A] uppercase font-bold tracking-wider">Artwork & Digitizing</p>
                            </div>
                          </div>
                          <span className="text-xs font-black text-purple-700 bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200">
                            {store.state.designerBills.length} Bills
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 my-3 p-3 bg-[#FAF8F5] rounded-xl border border-[#E8E4DE] text-xs">
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Invoiced</span>
                            <span className="font-black text-[#171717]">{fmt(stats.dsgRevenue)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Balance Due</span>
                            <span className="font-black text-red-600">{fmt(store.state.designerBills.reduce((s,b)=>s+b.outstanding,0))}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#71717A] px-1 mb-2">
                          <span>Paid Bills: <strong className="text-emerald-700">{store.state.designerBills.filter(b=>b.paymentStatus==='paid').length}</strong></span>
                          <span>Pending: <strong className="text-red-600">{store.state.designerBills.filter(b=>b.outstanding>0).length}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-3 border-t border-[#E8E4DE]">
                        <button
                          onClick={() => { setBusinessMode('designer'); setSubView('orders'); }}
                          className="flex-1 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-bold transition-colors text-center flex items-center justify-center gap-1"
                        >
                          Open Bills <ChevronRight size={14} />
                        </button>
                        <button
                          onClick={() => openDesignerBill()}
                          className="px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-colors"
                          title="New Designer Bill"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Printing Owner Card */}
                    <div className="bg-white border border-[#E8E4DE] hover:border-blue-300 rounded-2xl p-5 shadow-sm transition-all flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2.5">
                            <span className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                              <Printer size={18} />
                            </span>
                            <div>
                              <h4 className="font-black text-sm text-[#171717]">Printing Owner</h4>
                              <p className="text-[10px] text-[#71717A] uppercase font-bold tracking-wider">Sublimation & Print Jobs</p>
                            </div>
                          </div>
                          <span className="text-xs font-black text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                            {store.state.printingOrders.length} Jobs
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 my-3 p-3 bg-[#FAF8F5] rounded-xl border border-[#E8E4DE] text-xs">
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Invoiced</span>
                            <span className="font-black text-[#171717]">{fmt(stats.prtRevenue)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase text-[#71717A] font-bold block">Balance Due</span>
                            <span className="font-black text-red-600">{fmt(store.state.printingOrders.reduce((s,o)=>s+o.outstanding,0))}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#71717A] px-1 mb-2">
                          <span>In Printing: <strong className="text-[#171717]">{store.state.printingOrders.filter(o=>o.status==='printing').length}</strong></span>
                          <span>Delivered: <strong className="text-emerald-700">{store.state.printingOrders.filter(o=>o.status==='delivered').length}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-3 border-t border-[#E8E4DE]">
                        <button
                          onClick={() => { setBusinessMode('printing'); setSubView('orders'); }}
                          className="flex-1 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold transition-colors text-center flex items-center justify-center gap-1"
                        >
                          Open Printing <ChevronRight size={14} />
                        </button>
                        <button
                          onClick={() => openPrintingOrder()}
                          className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors"
                          title="New Printing Order"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Activity feed & Outstanding preview */}
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    {/* Recent transactions */}
                    <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                      <div className="px-5 py-4 border-b border-[#E8E4DE] flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#171717]">Recent Activity</h3>
                        <button onClick={() => setSubView('orders')} className="text-xs text-[#E4572E] font-semibold hover:underline">View All</button>
                      </div>
                      <div className="divide-y divide-[#F0EDE8]">
                        {[
                          ...store.state.manufacturerOrders.slice(-3).map(o => ({ type: 'manufacturer' as const, number: o.orderNumber, desc: store.state.customers.find(c=>c.id===o.customerId)?.businessName||'—', amount: o.grandTotal, date: o.orderDate, status: o.paymentStatus })),
                          ...store.state.designerBills.slice(-2).map(b => ({ type: 'designer' as const, number: b.billNumber, desc: store.state.customers.find(c=>c.id===b.customerId)?.businessName||'—', amount: b.grandTotal, date: b.date, status: b.paymentStatus })),
                          ...store.state.printingOrders.slice(-2).map(o => ({ type: 'printing' as const, number: o.orderNumber, desc: store.state.customers.find(c=>c.id===o.customerId)?.businessName||'—', amount: o.grandTotal, date: o.date, status: o.paymentStatus })),
                        ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map((item, i) => {
                          const TYPE_INFO = { manufacturer: { label: 'MFG', cls: 'bg-orange-100 text-orange-700' }, designer: { label: 'DSG', cls: 'bg-purple-100 text-purple-700' }, printing: { label: 'PRT', cls: 'bg-blue-100 text-blue-700' } };
                          const info = TYPE_INFO[item.type];
                          return (
                            <div key={i} className="flex items-center gap-3 px-5 py-3 hover:bg-[#FAF8F5]">
                              <span className={cn('w-8 h-8 rounded-lg flex items-center justify-center text-[10px] font-black shrink-0', info.cls)}>{info.label}</span>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-mono text-[#71717A]">{item.number}</p>
                                <p className="text-sm font-semibold text-[#171717] truncate">{item.desc}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-sm font-black text-[#171717]">{fmt(item.amount)}</p>
                                <span className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded-full', STATUS_COLORS[item.status])}>{STATUS_LABELS[item.status]}</span>
                              </div>
                            </div>
                          );
                        })}
                        {store.state.manufacturerOrders.length + store.state.designerBills.length + store.state.printingOrders.length === 0 && (
                          <div className="text-center py-10 text-[#71717A] text-sm">No transactions yet. Start by creating an order.</div>
                        )}
                      </div>
                    </div>

                    {/* Outstanding summary */}
                    <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                      <div className="px-5 py-4 border-b border-[#E8E4DE] flex items-center justify-between">
                        <h3 className="text-sm font-bold text-[#171717]">Outstanding Summary</h3>
                        <button onClick={() => setSubView('payments')} className="text-xs text-[#E4572E] font-semibold hover:underline">View in Payments →</button>
                      </div>
                      <div className="p-5 space-y-4">
                        {[
                          { label: 'Manufacturer Outstanding', val: store.state.manufacturerOrders.reduce((s,o) => s+o.outstanding, 0), color: 'bg-orange-500' },
                          { label: 'Designer Outstanding', val: store.state.designerBills.reduce((s,b) => s+b.outstanding, 0), color: 'bg-purple-500' },
                          { label: 'Printing Outstanding', val: store.state.printingOrders.reduce((s,o) => s+o.outstanding, 0), color: 'bg-blue-500' },
                        ].map(item => {
                          const total = stats.outstanding || 1;
                          const pct = Math.round((item.val / total) * 100);
                          return (
                            <div key={item.label}>
                              <div className="flex justify-between text-xs font-semibold mb-1.5">
                                <span className="text-[#52525B]">{item.label}</span>
                                <span className="text-[#171717]">{fmt(item.val)}</span>
                              </div>
                              <div className="h-2 bg-[#F0EDE8] rounded-full overflow-hidden">
                                <div className={`h-full ${item.color} rounded-full transition-all duration-500`} style={{width:`${Math.min(pct,100)}%`}}/>
                              </div>
                            </div>
                          );
                        })}
                        <div className="pt-2 border-t border-[#E8E4DE] flex justify-between">
                          <span className="text-sm font-bold text-[#171717]">Total Outstanding</span>
                          <span className="text-lg font-black text-red-600">{fmt(stats.outstanding)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Orders sub-view */}
              {subView === 'orders' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-black text-[#171717]">
                      {businessMode === 'manufacturer' ? 'Manufacturing Orders' :
                       businessMode === 'designer' ? 'Designer Bills' :
                       businessMode === 'printing' ? 'Printing Orders' : 'All Orders'}
                    </h2>
                    {businessMode === 'manufacturer' && (
                      <button onClick={() => openMfgOrder()}
                        className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#FF6B35] to-[#E4572E] text-white text-sm font-bold hover:shadow-md transition-all shadow-sm cursor-pointer">
                        <Plus size={16}/> New Manufacturing Order
                      </button>
                    )}
                    {businessMode === 'designer' && (
                      <button onClick={() => openDesignerBill()}
                        className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-600 text-white text-sm font-bold hover:bg-purple-700 transition-all shadow-sm cursor-pointer">
                        <Plus size={16}/> New Designer Bill
                      </button>
                    )}
                  </div>
                  {(businessMode === 'manufacturer' || businessMode === 'all') && (
                    <MfgOrdersView
                      store={store}
                      onEdit={order => { setDuplicateOrder(null); setEditOrder(order); setShowMfgForm(true); }}
                      onDuplicate={order => { setEditOrder(null); setDuplicateOrder(order); setShowMfgForm(true); }}
                      onView={order => setJobSheetOrder(order)}
                      onReceivePayment={openPayment}
                      onViewLedger={openCustomerLedger}
                      onNewOrder={businessMode === 'all' ? () => openMfgOrder() : undefined}
                    />
                  )}
                  {(businessMode === 'designer' || businessMode === 'all') && (
                    <DesignerBillsView
                      store={store}
                      onReceivePayment={openPayment}
                      onView={bill => setViewingDesignerBill(bill)}
                      onViewLedger={openCustomerLedger}
                      onNewBill={businessMode === 'all' ? () => openDesignerBill() : undefined}
                    />
                  )}
                  {businessMode === 'printing' && (
                    <PrintingModule
                      store={store}
                      onReceivePayment={openPayment}
                      onViewCustomerLedger={openCustomerLedger}
                      studioPrefill={printingStudioPrefill}
                      onClearStudioPrefill={() => setPrintingStudioPrefill(null)}
                    />
                  )}
                </div>
              )}

              {/* Factory Expenses sub-view */}
              {subView === 'expenses' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-black text-[#171717]">
                        Factory Expenses & Operational Costs
                      </h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        Track light bills, factory unit rent, worker & karigar wages, sublimation ink, and custom expenses
                      </p>
                    </div>
                    <button
                      onClick={() => openExpenseModal()}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-[#E4572E] text-white text-xs sm:text-sm font-black shadow-md shadow-amber-500/25 hover:shadow-lg transition-all cursor-pointer"
                    >
                      <Plus size={16} className="stroke-[3]" />
                      <span>+ Add Factory Expense</span>
                    </button>
                  </div>
                  <ExpensesView
                    store={store}
                    onNewExpense={() => openExpenseModal()}
                    onEditExpense={(exp) => openExpenseModal(exp)}
                    onOpenOrderProfit={() => setSubView('order_profit')}
                  />
                </div>
              )}

              {/* Monthly All-Ledger (Consolidated Income & Expenses) */}
              {subView === 'monthly_ledger' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-black text-[#171717]">
                        Monthly Consolidated Ledger (Income & Expenses)
                      </h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        All cash inflow (customer payments received) and outflow (factory expenses paid) in one single running statement
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => openExpenseModal()}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100"
                      >
                        <Zap size={14} className="text-amber-600" />
                        <span>+ Expense</span>
                      </button>
                      <button
                        onClick={() => openPayment()}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
                      >
                        <CreditCard size={14} className="text-emerald-600" />
                        <span>+ Income / Payment</span>
                      </button>
                    </div>
                  </div>
                  <MonthlyAllLedgerView
                    store={store}
                    onReceivePayment={() => openPayment()}
                    onNewExpense={() => openExpenseModal()}
                  />
                </div>
              )}

              {/* Customers sub-view */}
              {subView === 'customers' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-black text-[#171717]">Customers</h2>
                  <CustomerPanel
                    store={store}
                    onNewMfgOrder={openMfgOrder}
                    onNewDesignerBill={openDesignerBill}
                    onNewPrintingOrder={openPrintingOrder}
                    onReceivePayment={openPayment}
                    onViewLedger={openCustomerLedger}
                  />
                </div>
              )}

              {/* Payments & Due sub-view (with smart Outstanding Receivables integration) */}
              {subView === 'payments' && (
                <PaymentsHub
                  store={store}
                  mode={businessMode}
                  onReceivePayment={openPayment}
                  onViewLedger={openCustomerLedger}
                />
              )}

              {/* Ledger sub-view */}
              {subView === 'ledger' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-black text-[#171717]">Customer Ledger</h2>
                  <LedgerView
                    store={store}
                    mode={businessMode}
                    customerId={selectedLedgerCustomerId}
                    onSelectCustomer={id => setSelectedLedgerCustomerId(id)}
                    onReceivePayment={openPayment}
                  />
                </div>
              )}

              {/* Reports sub-view */}
              {subView === 'reports' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-black text-[#171717]">Reports & Analytics</h2>
                  <ReportsView store={store}/>
                </div>
              )}

              {/* Quotations & Estimates sub-view */}
              {subView === 'quotations' && (
                <QuotationsView
                  store={store}
                  onConvertQuotation={(quo) => {
                    const cust = store.state.customers.find(c => c.id === quo.customerId);
                    const totalQty = quo.items.reduce((s, i) => s + i.totalQty, 0);
                    const summary = quo.items.map(i => `${i.product} (${i.totalQty})`).join(', ');
                    if (quo.businessType === 'manufacturer') {
                      setDuplicateOrder(null);
                      openMfgOrder(quo.customerId, {
                        customerName: cust?.businessName || cust?.name,
                        whatsapp: cust?.whatsapp || cust?.phone,
                        totalJerseys: totalQty,
                        artworkSummary: summary,
                      });
                    } else {
                      openPrintingOrder({
                        customerName: cust?.businessName || cust?.name,
                        whatsapp: cust?.whatsapp || cust?.phone,
                        totalJerseys: totalQty,
                        artworkSummary: summary,
                      });
                    }
                    showToast(`Converted ${quo.quotationNumber} — review details & save!`);
                  }}
                />
              )}

              {/* Shop Floor sub-view (Karigar Piece-Rate Ledger & Raw Stock) */}
              {subView === 'shop_floor' && (
                <ProductionFloorView store={store} />
              )}

              {/* Individual Order Profit sub-view (Monthly % Expenses + Fabric & Stitching Costing) */}
              {subView === 'order_profit' && (
                <OrderProfitView store={store} businessMode={businessMode} />
              )}

              {/* Mobile nav (bottom) */}
              <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-[#E8E4DE] flex items-center overflow-x-auto z-20 px-2 py-1.5 shadow-lg">
                <Link
                  to="/production"
                  className="flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[10px] font-black text-[#E4572E] bg-orange-50 border border-orange-200/90 shrink-0 mr-1"
                  title="Back to Production Studio"
                >
                  <Shirt size={16} />
                  <span>Studio</span>
                </Link>
                <div className="h-5 w-px bg-[#E8E4DE] mx-1 shrink-0" />
                {nav.map(item => {
                  const Icon = item.icon;
                  const active = subView === item.key;
                  return (
                    <button key={item.key} onClick={() => setSubView(item.key)}
                      className={cn('flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[10px] font-bold transition-all whitespace-nowrap', active ? 'text-[#E4572E] font-black bg-orange-50/50' : 'text-[#71717A]')}>
                      <Icon size={16}/>{item.label}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* ── Global drawers / modals ──────────────────────────────────────────── */}
      <AnimatePresence>
        {showMfgForm && (
          <OrderForm
            store={store}
            editOrder={editOrder}
            duplicateOrder={duplicateOrder}
            prefillCustomerId={mfgPrefillCustomerId}
            studioPrefill={orderStudioPrefill}
            onClose={() => { setShowMfgForm(false); setEditOrder(null); setDuplicateOrder(null); setMfgPrefillCustomerId(undefined); setOrderStudioPrefill(null); }}
            onSaved={() => { setShowMfgForm(false); setEditOrder(null); setDuplicateOrder(null); setMfgPrefillCustomerId(undefined); setOrderStudioPrefill(null); showToast('Manufacturing order saved!'); }}
          />
        )}
        {showDesignerForm && (
          <DesignerBillForm
            store={store}
            prefillCustomerId={dsgPrefillCustomerId}
            onClose={() => { setShowDesignerForm(false); setDsgPrefillCustomerId(undefined); }}
            onSaved={() => { setShowDesignerForm(false); setDsgPrefillCustomerId(undefined); showToast('Designer bill created!'); }}
          />
        )}
        {showPaymentDrawer && (
          <PaymentDrawer
            store={store}
            customerId={paymentCustomerId}
            onClose={() => { setShowPaymentDrawer(false); setPaymentCustomerId(undefined); }}
            onSaved={() => { setShowPaymentDrawer(false); setPaymentCustomerId(undefined); showToast('Payment recorded!'); }}
          />
        )}
        {jobSheetOrder && (
          <JobSheetModal
            order={jobSheetOrder}
            customer={store.state.customers.find(c => c.id === jobSheetOrder.customerId)}
            onClose={() => setJobSheetOrder(null)}
            onEdit={() => {
              const ord = jobSheetOrder;
              setJobSheetOrder(null);
              setEditOrder(ord);
              setShowMfgForm(true);
            }}
            onReceivePayment={openPayment}
          />
        )}
        {viewingDesignerBill && (
          <DesignerBillModal
            bill={viewingDesignerBill}
            customer={store.state.customers.find(c => c.id === viewingDesignerBill.customerId)}
            onClose={() => setViewingDesignerBill(null)}
            onReceivePayment={openPayment}
            onViewCustomerLedger={openCustomerLedger}
          />
        )}
        {showExpenseModal && (
          <ExpenseModal
            store={store}
            expenseToEdit={expenseToEdit}
            onClose={() => { setShowExpenseModal(false); setExpenseToEdit(null); }}
            onSaved={() => {
              setShowExpenseModal(false);
              setExpenseToEdit(null);
              showToast(expenseToEdit ? 'Expense updated successfully!' : 'Factory expense saved!');
            }}
          />
        )}
        {toast && <Toast message={toast} onClose={() => setToast(null)}/>}
      </AnimatePresence>

      <CompanyProfileModal
        isOpen={showCompanyProfileModal}
        onClose={() => setShowCompanyProfileModal(false)}
        profile={companyProfile}
        onSave={(updated) => {
          saveCompanyProfile(updated);
          setCompanyProfile(updated);
          showToast('Business, GST & UPI details synced across invoices!');
        }}
      />

      <SubscriptionModal
        isOpen={showSubscriptionModal}
        onClose={() => setShowSubscriptionModal(false)}
        currentUser={currentUser}
        onUserUpdate={(u) => {
          setCurrentUser(u);
          setSubscription(getSavedSubscription());
        }}
      />
    </div>
  );
}
