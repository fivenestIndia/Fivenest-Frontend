// ─── Orders & Bills Management — Central Data Store ────────────────────────────
// Uses useReducer + localStorage for persistence.
// All types, actions, selectors, and derived calculations live here.
// ─────────────────────────────────────────────────────────────────────────────

import { useReducer, useEffect, useCallback, useRef } from 'react';
import {
  syncProductionBillingToStore,
  saveDesignerBillToProduction,
  deleteDesignerBillFromProduction,
  updateProductionBillingPayment
} from '../lib/designerProductionSync';
import {
  queueCloudOrderSave,
  fetchCloudOrderStore,
  mergeOrderStores
} from '../lib/orderSyncService';

// ─────────────── TYPES ───────────────────────────────────────────────────────

export type BusinessType = 'manufacturer' | 'designer' | 'printing';
export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'overdue';
export type PaymentMode = 'cash' | 'upi' | 'bank' | 'card' | 'cheque' | 'other';

// ── Customer ──────────────────────────────────────────────────────────────────
export interface Customer {
  id: string;
  name: string;
  businessName: string;
  phone: string;
  whatsapp: string;
  email: string;
  gstin: string;
  billingAddress: string;
  shippingAddress: string;
  state: string;
  customerType: 'retailer' | 'wholesaler' | 'direct';
  openingBalance: number; // positive = they owe us
  openingBalanceDate: string;
  creditLimit?: number;
  creditDays?: number;
  notes: string;
  createdAt: string;
}

// ── Order Item ────────────────────────────────────────────────────────────────
export interface OrderItem {
  id: string;
  product: string;
  category: string;
  sku: string;
  sizes: Record<string, number>; // { XS: 10, S: 25, M: 40 }
  totalQty: number;
  rate: number;
  discount: number;
  taxPct: number;
  amount: number;
}

// ── Stage Status for 4 Manufacturing Steps ────────────────────────────────────
export interface StageStatus {
  design: 'done' | 'pending' | 'in_progress';
  fabric: 'done' | 'pending' | 'in_progress';
  print: 'done' | 'pending' | 'in_progress';
  stitch: 'done' | 'pending' | 'in_progress';
}

export interface SizeQuantity {
  half: number;
  full: number;
}

export interface AdvancePaymentEntry {
  id?: string;
  amount: number;
  date?: string;
  mode?: PaymentMode;
  notes?: string;
}

// ── Manufacturer Order ────────────────────────────────────────────────────────
export type MfgOrderStatus = 'draft' | 'confirmed' | 'production' | 'ready' | 'dispatched' | 'completed' | 'cancelled';

export interface ManufacturerOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  orderDate: string;
  deliveryDate: string;
  dueDate: string;
  priority: 'normal' | 'urgent' | 'express';
  status: MfgOrderStatus;
  paymentStatus: PaymentStatus;
  items?: OrderItem[];

  // ── Factory Job Sheet Fields ──
  halfRate?: number;
  fullRate?: number;
  fabric: string; // e.g. "N. Net"
  printDetails?: string; // e.g. "Full Sublimation"
  collarType: string; // e.g. "Ready made"
  collarColor?: string; // e.g. "Black"
  handColor?: string; // e.g. "Printed" (Sleeve color)
  handStripeOrPiping?: string; // e.g. "Black"

  // Stage statuses
  stageStatus?: StageStatus;

  // Sizing details (Sizes 20 to 50 in steps of 2)
  sizeQuantities?: Record<string, SizeQuantity>;
  totalHalfQty?: number;
  totalFullQty?: number;
  totalQty?: number;

  // Advance payments & balance
  advancePayments?: AdvancePaymentEntry[];
  advance1?: number;
  advance2?: number;
  advance3?: number;
  balanceAmount?: number;

  // Custom jersey fields
  teamName?: string;
  tournamentName?: string;
  playerNames?: string;
  playerNumbers?: string;
  sponsor?: string;
  sleeveType?: string;
  jerseyType?: string;
  shortsRequired?: boolean;
  sublimation?: boolean;
  embroidery?: boolean;
  printing?: boolean;
  packaging?: boolean;
  specialInstructions?: string;
  referenceDesign?: string;
  // Shop-floor costing, press recipe & dispatch tracking
  linearMeters?: number;
  pressTempC?: number;
  dwellSec?: number;
  fabricCost?: number;
  stitchingCost?: number;
  directCost?: number;
  karigarId?: string;
  stitchRatePerPc?: number;
  batchDispatchedQty?: number;
  rejectQty?: number;
  creditNoteAmount?: number;
  // Pricing
  itemsTotal: number;
  printingCharges: number;
  packagingCharges: number;
  additionalCharges: number;
  discount: number;
  gstPct: number;
  gstAmount: number;
  shipping: number;
  roundOff: number;
  grandTotal: number;
  // Payment
  totalPaid: number;
  outstanding: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ── Designer Bill ─────────────────────────────────────────────────────────────
export interface DesignerBillItem {
  id: string;
  type: 'design' | 'revision' | 'urgent' | 'mockup' | 'logo' | 'pattern' | 'source_file' | 'other';
  description: string;
  amount: number;
}

export type DesignerBillStatus = 'draft' | 'sent' | 'partial' | 'paid' | 'overdue' | 'cancelled';

export interface DesignerBill {
  id: string;
  billNumber: string;
  customerId: string;
  productionJobId: string;
  date: string;
  dueDate: string;
  status: DesignerBillStatus;
  paymentStatus: PaymentStatus;
  items: DesignerBillItem[];
  discount: number;
  gstPct: number;
  gstAmount: number;
  grandTotal: number;
  totalPaid: number;
  outstanding: number;
  notes: string;
  createdAt: string;
}

// ── Printing Service (Rate Card) ──────────────────────────────────────────────
export interface PriceSlab {
  minQty: number;
  maxQty: number | null;
  rate: number;
}

export interface CustomerRate {
  customerId: string;
  rate: number;
}

export type PricingMethod = 'per_piece' | 'per_meter' | 'per_sqft' | 'per_sqinch' | 'per_design' | 'per_job';

export interface PrintingService {
  id: string;
  name: string;
  pricingMethod: PricingMethod;
  baseRate: number;
  slabs: PriceSlab[];
  minQuantity: number;
  minCharge: number;
  rushCharge: number;
  setupCharge: number;
  gstPct: number;
  active: boolean;
  customerRates: CustomerRate[];
}

// ── Printing Good / Custom Catalog Item (e.g. Front = ₹30, Back = ₹30, F&B = ₹60) ──
export interface PrintingGood {
  id: string;
  name: string;
  price: number;
  unit: string;
  category?: string;
  description?: string;
  customerPrices?: Array<{ customerId: string; price: number }>;
  active: boolean;
  createdAt?: string;
}

export interface PrintingOrderLineItem {
  id: string;
  goodId?: string;
  name: string;
  unit?: string;
  rate: number;
  qty: number;
  amount: number;
}

// ── Printing Order ────────────────────────────────────────────────────────────
export type PrintingOrderStatus = 'quotation' | 'received' | 'artwork_pending' | 'artwork_approved' | 'queue' | 'printing' | 'quality_check' | 'ready' | 'delivered' | 'cancelled';

export interface PrintingOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  serviceId: string;
  date: string;
  requiredDate: string;
  deliveryDate: string;
  status: PrintingOrderStatus;
  paymentStatus: PaymentStatus;
  quantity: number;
  appliedRate: number;
  lineItems?: PrintingOrderLineItem[];
  material: string;
  fabric: string;
  color: string;
  printArea: string;
  artworkFile: string;
  artworkApproved: boolean;
  specialInstructions: string;
  // Sublimation press recipe, costing & batch challan links
  pressTempC?: number;
  dwellSec?: number;
  rollWidthIn?: number;
  linearMeters?: number;
  iccProfile?: string;
  rejectQty?: number;
  fabricCost?: number;
  stitchingCost?: number;
  directCost?: number;
  batchDispatchedQty?: number;
  creditNoteAmount?: number;
  challanIds?: string[];
  subtotal: number;
  additionalCharges: number;
  discount: number;
  gstPct: number;
  gstAmount: number;
  taxMode?: 'auto' | 'intra' | 'inter';
  sacCode?: string;
  grandTotal: number;
  totalPaid: number;
  outstanding: number;
  notes: string;
  createdAt: string;
}

// ── Delivery Challan (Daily Job Lot -> Monthly Consolidated Invoice) ──────────
export interface DeliveryChallanItem {
  id: string;
  goodId?: string;
  name: string;
  unit: string;
  qty: number;
  rate: number;
}

export interface DeliveryChallan {
  id: string;
  challanNumber: string;
  customerId: string;
  date: string;
  lotName: string;
  items: DeliveryChallanItem[];
  totalQty: number;
  estimatedAmount: number;
  status: 'open' | 'invoiced' | 'cancelled';
  convertedOrderId?: string;
  notes: string;
  createdAt: string;
}

// ── Karigar / Stitching & Press Worker Ledger ─────────────────────────────────
export type KarigarRole = 'Stitching' | 'Heat Press' | 'Cutting' | 'Packing';

export interface Karigar {
  id: string;
  name: string;
  phone: string;
  role: KarigarRole;
  rateHalf: number;
  rateFull: number;
  notes?: string;
  active: boolean;
  createdAt: string;
}

export interface KarigarWorkLog {
  id: string;
  karigarId: string;
  orderId?: string;
  orderNumber: string;
  description: string;
  qty: number;
  rate: number;
  totalWage: number;
  paid: boolean;
  date: string;
  notes?: string;
  createdAt: string;
}

// ── Sublimation Raw Material Stock (Paper Rolls, Ink, Polyester Fabric) ───────
export type StockCategory = 'paper' | 'ink' | 'fabric' | 'other';

export interface RawMaterialStock {
  id: string;
  name: string;
  category: StockCategory;
  unit: string;
  currentStock: number;
  minAlert: number;
  unitCost: number;
  rollWidthIn?: number;
  updatedAt: string;
}

// ── Payment ───────────────────────────────────────────────────────────────────
export interface PaymentAllocation {
  orderId: string;
  orderType: BusinessType;
  amount: number;
}

export interface Payment {
  id: string;
  paymentNumber: string;
  customerId: string;
  date: string;
  amount: number;
  mode: PaymentMode;
  referenceNumber: string;
  notes: string;
  receivedBy: string;
  allocations: PaymentAllocation[];
  createdAt: string;
}

// ── Quotation ─────────────────────────────────────────────────────────────────
export type QuotationStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'converted';

export interface Quotation {
  id: string;
  quotationNumber: string;
  customerId: string;
  date: string;
  validUntil: string;
  businessType: BusinessType;
  items: OrderItem[];
  discount: number;
  gstPct: number;
  gstAmount: number;
  grandTotal: number;
  status: QuotationStatus;
  convertedToOrderId: string;
  notes: string;
  terms: string;
  createdAt: string;
}

// ── Factory Expense ──────────────────────────────────────────────────────────
export type ExpenseCategory =
  | 'electricity'     // Electricity / Light Bill
  | 'rent'            // Factory / Workshop Rent
  | 'salary'          // Staff / Karigar Wages
  | 'raw_material'    // Sublimation Ink, Paper, Fabric, Thread
  | 'maintenance'     // Machine Maintenance & Service
  | 'logistics'       // Transport, Delivery & Courier
  | 'tea_snacks'      // Daily Tea, Refreshments & Misc
  | 'other';          // Custom / Whatever you want

export interface FactoryExpense {
  id: string;
  expenseNumber: string;
  title: string;
  category: ExpenseCategory;
  customCategory?: string;
  amount: number;
  date: string; // YYYY-MM-DD
  paymentMode: PaymentMode;
  paidTo?: string;
  referenceNumber?: string;
  notes?: string;
  createdAt: string;
}

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  electricity: '⚡ Light & Electricity Bill',
  rent: '🏢 Factory / Unit Rent',
  salary: '👥 Staff & Karigar Wages',
  raw_material: '🧵 Raw Material (Ink, Paper, Fabric)',
  maintenance: '🔧 Machine Maintenance & Repair',
  logistics: '🚚 Transport & Logistics',
  tea_snacks: '☕ Daily Tea & Misc',
  other: '➕ Other / Custom Expense',
};

export const EXPENSE_CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  electricity: 'bg-amber-50 text-amber-700 border-amber-200',
  rent: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  salary: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  raw_material: 'bg-orange-50 text-orange-700 border-orange-200',
  maintenance: 'bg-rose-50 text-rose-700 border-rose-200',
  logistics: 'bg-sky-50 text-sky-700 border-sky-200',
  tea_snacks: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  other: 'bg-zinc-100 text-zinc-700 border-zinc-200',
};

// ── Ledger Entry (derived per customer) ───────────────────────────────────────
export interface LedgerEntry {
  id: string;
  date: string;
  customerId: string;
  description: string;
  category: BusinessType | 'payment' | 'opening' | 'adjustment';
  transactionType: 'debit' | 'credit';
  amount: number;
  referenceId: string;
  referenceNumber: string;
  balance: number; // running balance per customer (computed)
}

// ── Consolidated All-Ledger Entry (Income & Expenses All at once) ─────────────
export interface AllLedgerEntry {
  id: string;
  date: string;
  type: 'income' | 'expense';
  source: 'mfg_payment' | 'dsg_payment' | 'prt_payment' | 'general_payment' | 'factory_expense';
  title: string;
  partyOrVendor: string;
  category: string;
  categoryBadgeClass: string;
  paymentMode: PaymentMode;
  referenceNumber: string;
  notes?: string;
  credit: number; // Income (+)
  debit: number;  // Expense (-)
  balance: number; // Running net cash flow
}

// ── Store State ───────────────────────────────────────────────────────────────
export interface OrderStore {
  customers: Customer[];
  manufacturerOrders: ManufacturerOrder[];
  designerBills: DesignerBill[];
  printingOrders: PrintingOrder[];
  printingServices: PrintingService[];
  printingGoods?: PrintingGood[];
  payments: Payment[];
  quotations: Quotation[];
  factoryExpenses: FactoryExpense[];
  deliveryChallans?: DeliveryChallan[];
  karigars?: Karigar[];
  karigarLogs?: KarigarWorkLog[];
  rawMaterials?: RawMaterialStock[];
  // counters for auto-numbering
  counters: {
    mfg: number;
    dsg: number;
    prt: number;
    pay: number;
    quo: number;
    exp: number;
    dc?: number;
  };
}

// ─────────────── ACTIONS ─────────────────────────────────────────────────────

export type Action =
  // Customers
  | { type: 'ADD_CUSTOMER'; payload: Omit<Customer, 'id' | 'createdAt'> }
  | { type: 'UPDATE_CUSTOMER'; payload: Customer }
  | { type: 'DELETE_CUSTOMER'; payload: string }
  // Manufacturer Orders
  | { type: 'ADD_MFG_ORDER'; payload: Omit<ManufacturerOrder, 'id' | 'orderNumber' | 'createdAt' | 'updatedAt'> }
  | { type: 'UPDATE_MFG_ORDER'; payload: ManufacturerOrder }
  | { type: 'DELETE_MFG_ORDER'; payload: string }
  // Designer Bills
  | { type: 'ADD_DESIGNER_BILL'; payload: Omit<DesignerBill, 'id' | 'billNumber' | 'createdAt'> }
  | { type: 'UPDATE_DESIGNER_BILL'; payload: DesignerBill }
  | { type: 'DELETE_DESIGNER_BILL'; payload: string }
  // Printing Services
  | { type: 'ADD_PRINTING_SERVICE'; payload: Omit<PrintingService, 'id'> }
  | { type: 'UPDATE_PRINTING_SERVICE'; payload: PrintingService }
  | { type: 'DELETE_PRINTING_SERVICE'; payload: string }
  // Printing Goods (Custom Print Parts & Price Catalog)
  | { type: 'ADD_PRINTING_GOOD'; payload: Omit<PrintingGood, 'id' | 'createdAt'> }
  | { type: 'UPDATE_PRINTING_GOOD'; payload: PrintingGood }
  | { type: 'DELETE_PRINTING_GOOD'; payload: string }
  | { type: 'SET_PRINTING_GOOD_CUSTOMER_PRICE'; payload: { goodId: string; customerId: string; price: number } }
  // Printing Orders
  | { type: 'ADD_PRINTING_ORDER'; payload: Omit<PrintingOrder, 'id' | 'orderNumber' | 'createdAt'> }
  | { type: 'UPDATE_PRINTING_ORDER'; payload: PrintingOrder }
  | { type: 'DELETE_PRINTING_ORDER'; payload: string }
  // Payments
  | { type: 'ADD_PAYMENT'; payload: Omit<Payment, 'id' | 'paymentNumber' | 'createdAt'> }
  | { type: 'DELETE_PAYMENT'; payload: string }
  | { type: 'QUICK_SETTLE_ORDER'; payload: { orderId: string; orderType: BusinessType; customerId: string; mode: PaymentMode; notes?: string } }
  // Delivery Challans (Monthly Batch Consolidation)
  | { type: 'ADD_DELIVERY_CHALLAN'; payload: Omit<DeliveryChallan, 'id' | 'challanNumber' | 'createdAt'> }
  | { type: 'UPDATE_DELIVERY_CHALLAN'; payload: DeliveryChallan }
  | { type: 'DELETE_DELIVERY_CHALLAN'; payload: string }
  | { type: 'CONVERT_CHALLANS_TO_PRINTING_ORDER'; payload: { challanIds: string[]; gstPct: number; taxMode?: 'auto' | 'intra' | 'inter'; sacCode?: string; serviceId?: string } }
  // Karigars & Piece-Rate Logs
  | { type: 'ADD_KARIGAR'; payload: Omit<Karigar, 'id' | 'createdAt'> }
  | { type: 'UPDATE_KARIGAR'; payload: Karigar }
  | { type: 'DELETE_KARIGAR'; payload: string }
  | { type: 'ADD_KARIGAR_LOG'; payload: Omit<KarigarWorkLog, 'id' | 'createdAt'> }
  | { type: 'TOGGLE_KARIGAR_LOG_PAID'; payload: { logId: string; postExpense?: boolean } }
  | { type: 'DELETE_KARIGAR_LOG'; payload: string }
  // Sublimation Raw Material Stock
  | { type: 'ADD_RAW_MATERIAL'; payload: Omit<RawMaterialStock, 'id' | 'updatedAt'> }
  | { type: 'ADJUST_RAW_MATERIAL'; payload: { id: string; delta: number; unitCost?: number; minAlert?: number } }
  | { type: 'DELETE_RAW_MATERIAL'; payload: string }
  // Factory Expenses
  | { type: 'ADD_EXPENSE'; payload: Omit<FactoryExpense, 'id' | 'expenseNumber' | 'createdAt'> }
  | { type: 'UPDATE_EXPENSE'; payload: FactoryExpense }
  | { type: 'DELETE_EXPENSE'; payload: string }
  // Individual Order Direct Costs (Fabric + Stitching + Paper/Print)
  | { type: 'UPDATE_ORDER_COSTS'; payload: { orderId: string; orderType: 'manufacturer' | 'printing'; fabricCost: number; stitchingCost: number; directCost: number } }
  // Quotations
  | { type: 'ADD_QUOTATION'; payload: Omit<Quotation, 'id' | 'quotationNumber' | 'createdAt'> }
  | { type: 'UPDATE_QUOTATION'; payload: Quotation }
  | { type: 'DELETE_QUOTATION'; payload: string }
  // Reset & Production Sync
  | { type: 'LOAD_STATE'; payload: OrderStore }
  | { type: 'SYNC_PRODUCTION_BILLING' };

// ─────────────── HELPERS ─────────────────────────────────────────────────────

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();
const pad = (n: number, len = 6) => String(n).padStart(len, '0');
const year = () => new Date().getFullYear();

/** Recalculate payment status and outstanding for any order-like record */
function calcPaymentStatus(grandTotal: number, totalPaid: number, dueDate: string): PaymentStatus {
  if (totalPaid >= grandTotal) return 'paid';
  const due = new Date(dueDate);
  if (!isNaN(due.getTime()) && due < new Date() && totalPaid === 0) return 'overdue';
  if (totalPaid > 0) return 'partial';
  return 'unpaid';
}

/** Apply payment allocations to orders — updates totalPaid + outstanding + paymentStatus */
function applyAllocations(state: OrderStore): OrderStore {
  // build paid-per-order maps
  const mfgPaid: Record<string, number> = {};
  const dsgPaid: Record<string, number> = {};
  const prtPaid: Record<string, number> = {};

  for (const pay of state.payments) {
    for (const alloc of pay.allocations) {
      if (alloc.orderType === 'manufacturer') mfgPaid[alloc.orderId] = (mfgPaid[alloc.orderId] ?? 0) + alloc.amount;
      if (alloc.orderType === 'designer') dsgPaid[alloc.orderId] = (dsgPaid[alloc.orderId] ?? 0) + alloc.amount;
      if (alloc.orderType === 'printing') prtPaid[alloc.orderId] = (prtPaid[alloc.orderId] ?? 0) + alloc.amount;
    }
  }

  return {
    ...state,
    manufacturerOrders: state.manufacturerOrders.map(o => {
      const advSum = (o.advance1 || 0) + (o.advance2 || 0) + (o.advance3 || 0);
      const paid = (mfgPaid[o.id] ?? 0) + advSum;
      const out = Math.max(0, o.grandTotal - paid);
      return { ...o, totalPaid: paid, outstanding: out, balanceAmount: out, paymentStatus: calcPaymentStatus(o.grandTotal, paid, o.dueDate) };
    }),
    designerBills: state.designerBills.map(b => {
      const paid = dsgPaid[b.id] ?? 0;
      return { ...b, totalPaid: paid, outstanding: Math.max(0, b.grandTotal - paid), paymentStatus: calcPaymentStatus(b.grandTotal, paid, b.dueDate) };
    }),
    printingOrders: state.printingOrders.map(o => {
      const paid = prtPaid[o.id] ?? 0;
      return { ...o, totalPaid: paid, outstanding: Math.max(0, o.grandTotal - paid), paymentStatus: calcPaymentStatus(o.grandTotal, paid, o.deliveryDate) };
    }),
  };
}

// ─────────────── INITIAL SEED DATA ───────────────────────────────────────────

const SEED: OrderStore = {
  counters: { mfg: 0, dsg: 0, prt: 0, pay: 0, quo: 0, exp: 0, dc: 0 },
  printingServices: [
    {
      id: 'svc-1', name: 'Sublimation Printing', pricingMethod: 'per_piece', baseRate: 45,
      slabs: [{ minQty: 1, maxQty: 50, rate: 80 }, { minQty: 51, maxQty: 100, rate: 70 }, { minQty: 101, maxQty: 500, rate: 60 }, { minQty: 501, maxQty: null, rate: 50 }],
      minQuantity: 10, minCharge: 500, rushCharge: 500, setupCharge: 0, gstPct: 12, active: true, customerRates: [],
    },
    {
      id: 'svc-2', name: 'DTF Printing', pricingMethod: 'per_piece', baseRate: 80,
      slabs: [{ minQty: 1, maxQty: 50, rate: 100 }, { minQty: 51, maxQty: 200, rate: 80 }, { minQty: 201, maxQty: null, rate: 65 }],
      minQuantity: 5, minCharge: 300, rushCharge: 300, setupCharge: 200, gstPct: 12, active: true, customerRates: [],
    },
    {
      id: 'svc-3', name: 'Embroidery', pricingMethod: 'per_piece', baseRate: 120,
      slabs: [{ minQty: 1, maxQty: 100, rate: 150 }, { minQty: 101, maxQty: null, rate: 120 }],
      minQuantity: 1, minCharge: 150, rushCharge: 400, setupCharge: 500, gstPct: 12, active: true, customerRates: [],
    },
  ],
  printingGoods: [
    { id: 'good-1', name: 'Front Print', price: 30, unit: 'pc', category: 'Sublimation', description: 'Front chest sublimation print', active: true },
    { id: 'good-2', name: 'Back Print', price: 30, unit: 'pc', category: 'Sublimation', description: 'Back panel print with Name & Number', active: true },
    { id: 'good-3', name: 'Front & Back Set', price: 60, unit: 'set', category: 'Sublimation', description: 'Combined Front + Back print set', active: true },
    { id: 'good-4', name: 'Half Sleeve (Pair)', price: 20, unit: 'pair', category: 'Sublimation', description: 'Left + Right half sleeve sublimation', active: true },
    { id: 'good-5', name: 'Full Sleeve (Pair)', price: 35, unit: 'pair', category: 'Sublimation', description: 'Left + Right full sleeve sublimation', active: true },
    { id: 'good-6', name: 'Chest / Pocket Logo', price: 15, unit: 'pc', category: 'DTF', description: 'Small crest / pocket logo transfer', active: true },
  ],
  customers: [],
  manufacturerOrders: [],
  designerBills: [],
  printingOrders: [],
  payments: [],
  quotations: [],
  factoryExpenses: [],
  deliveryChallans: [],
  karigars: [],
  karigarLogs: [],
  rawMaterials: [
    { id: 'stk-paper-60', name: 'Sublimation Paper Roll 60" (90 GSM)', category: 'paper', unit: 'meters', currentStock: 200, minAlert: 50, unitCost: 22, rollWidthIn: 60, updatedAt: new Date().toISOString() },
    { id: 'stk-ink-cmyk', name: 'Sublimation Ink Set (CMYK)', category: 'ink', unit: 'liters', currentStock: 8, minAlert: 2, unitCost: 1450, updatedAt: new Date().toISOString() },
    { id: 'stk-fabric-nnet', name: 'N. Net Polyester White Fabric', category: 'fabric', unit: 'kg', currentStock: 100, minAlert: 25, unitCost: 310, updatedAt: new Date().toISOString() },
  ],
};

// ─────────────── REDUCER ──────────────────────────────────────────────────────

function reducer(state: OrderStore, action: Action): OrderStore {
  let next: OrderStore;

  switch (action.type) {
    // ── Customers ──────────────────────────────────────────────────────────
    case 'ADD_CUSTOMER': {
      const customer: Customer = { ...action.payload, id: `cust-${uid()}`, createdAt: now() };
      next = { ...state, customers: [...state.customers, customer] };
      break;
    }
    case 'UPDATE_CUSTOMER': {
      next = { ...state, customers: state.customers.map(c => c.id === action.payload.id ? action.payload : c) };
      break;
    }
    case 'DELETE_CUSTOMER': {
      next = { ...state, customers: state.customers.filter(c => c.id !== action.payload) };
      break;
    }

    // ── Manufacturer Orders ────────────────────────────────────────────────
    case 'ADD_MFG_ORDER': {
      const n = state.counters.mfg + 1;
      const initialPaid = action.payload.totalPaid || (
        (action.payload.advance1 || 0) + (action.payload.advance2 || 0) + (action.payload.advance3 || 0)
      );
      const outstanding = Math.max(0, action.payload.grandTotal - initialPaid);
      const paymentStatus: PaymentStatus = initialPaid >= action.payload.grandTotal && action.payload.grandTotal > 0
        ? 'paid'
        : initialPaid > 0
        ? 'partial'
        : 'unpaid';

      const order: ManufacturerOrder = {
        ...action.payload,
        id: `mfg-${uid()}`,
        orderNumber: `MFG-${year()}-${pad(n)}`,
        totalPaid: initialPaid,
        outstanding,
        balanceAmount: outstanding,
        paymentStatus,
        createdAt: now(), updatedAt: now(),
      };
      next = { ...state, manufacturerOrders: [...state.manufacturerOrders, order], counters: { ...state.counters, mfg: n } };
      break;
    }
    case 'UPDATE_MFG_ORDER': {
      next = {
        ...state,
        manufacturerOrders: state.manufacturerOrders.map(o => {
          if (o.id !== action.payload.id) return o;
          const initialPaid = action.payload.totalPaid ?? (
            (action.payload.advance1 || 0) + (action.payload.advance2 || 0) + (action.payload.advance3 || 0)
          );
          const outstanding = Math.max(0, action.payload.grandTotal - initialPaid);
          const paymentStatus: PaymentStatus = initialPaid >= action.payload.grandTotal && action.payload.grandTotal > 0
            ? 'paid'
            : initialPaid > 0
            ? 'partial'
            : 'unpaid';
          return {
            ...action.payload,
            totalPaid: initialPaid,
            outstanding,
            balanceAmount: outstanding,
            paymentStatus,
            updatedAt: now(),
          };
        }),
      };
      break;
    }
    case 'DELETE_MFG_ORDER': {
      next = { ...state, manufacturerOrders: state.manufacturerOrders.filter(o => o.id !== action.payload) };
      break;
    }

    // ── Designer Bills ─────────────────────────────────────────────────────
    case 'ADD_DESIGNER_BILL': {
      const n = state.counters.dsg + 1;
      const bill: DesignerBill = {
        ...action.payload,
        id: `dsg-${uid()}`,
        billNumber: action.payload.productionJobId || `DSG-${year()}-${pad(n)}`,
        totalPaid: 0, outstanding: action.payload.grandTotal,
        paymentStatus: 'unpaid',
        createdAt: now(),
      };
      const cust = state.customers.find(c => c.id === bill.customerId);
      saveDesignerBillToProduction(bill, cust);
      next = { ...state, designerBills: [...state.designerBills, bill], counters: { ...state.counters, dsg: n } };
      break;
    }
    case 'UPDATE_DESIGNER_BILL': {
      const cust = state.customers.find(c => c.id === action.payload.customerId);
      saveDesignerBillToProduction(action.payload, cust);
      next = { ...state, designerBills: state.designerBills.map(b => b.id === action.payload.id ? action.payload : b) };
      break;
    }
    case 'DELETE_DESIGNER_BILL': {
      const bill = state.designerBills.find(b => b.id === action.payload);
      if (bill) {
        deleteDesignerBillFromProduction(bill.id);
        if (bill.productionJobId) deleteDesignerBillFromProduction(bill.productionJobId);
        if (bill.billNumber) deleteDesignerBillFromProduction(bill.billNumber);
      }
      next = { ...state, designerBills: state.designerBills.filter(b => b.id !== action.payload) };
      break;
    }

    // ── Printing Services ──────────────────────────────────────────────────
    case 'ADD_PRINTING_SERVICE': {
      const svc: PrintingService = { ...action.payload, id: `svc-${uid()}` };
      next = { ...state, printingServices: [...state.printingServices, svc] };
      break;
    }
    case 'UPDATE_PRINTING_SERVICE': {
      next = { ...state, printingServices: state.printingServices.map(s => s.id === action.payload.id ? action.payload : s) };
      break;
    }
    case 'DELETE_PRINTING_SERVICE': {
      next = { ...state, printingServices: state.printingServices.filter(s => s.id !== action.payload) };
      break;
    }

    // ── Printing Goods (Custom Catalog) ────────────────────────────────────
    case 'ADD_PRINTING_GOOD': {
      const good: PrintingGood = { ...action.payload, id: `good-${uid()}`, createdAt: now() };
      next = { ...state, printingGoods: [...(state.printingGoods || []), good] };
      break;
    }
    case 'UPDATE_PRINTING_GOOD': {
      next = {
        ...state,
        printingGoods: (state.printingGoods || []).map(g => g.id === action.payload.id ? action.payload : g),
      };
      break;
    }
    case 'DELETE_PRINTING_GOOD': {
      next = {
        ...state,
        printingGoods: (state.printingGoods || []).filter(g => g.id !== action.payload),
      };
      break;
    }

    // ── Printing Orders ────────────────────────────────────────────────────
    case 'ADD_PRINTING_ORDER': {
      const n = state.counters.prt + 1;
      const order: PrintingOrder = {
        ...action.payload,
        id: `prt-${uid()}`,
        orderNumber: `PRT-${year()}-${pad(n)}`,
        totalPaid: 0, outstanding: action.payload.grandTotal,
        paymentStatus: 'unpaid',
        createdAt: now(),
      };
      next = { ...state, printingOrders: [...state.printingOrders, order], counters: { ...state.counters, prt: n } };
      break;
    }
    case 'UPDATE_PRINTING_ORDER': {
      const updated = { ...state, printingOrders: state.printingOrders.map(o => o.id === action.payload.id ? action.payload : o) };
      next = applyAllocations(updated);
      break;
    }
    case 'DELETE_PRINTING_ORDER': {
      next = { ...state, printingOrders: state.printingOrders.filter(o => o.id !== action.payload) };
      break;
    }

    // ── Payments ───────────────────────────────────────────────────────────
    case 'ADD_PAYMENT': {
      const n = state.counters.pay + 1;
      const payment: Payment = { ...action.payload, id: `pay-${uid()}`, paymentNumber: `PAY-${pad(n)}`, createdAt: now() };
      const withPay = { ...state, payments: [...state.payments, payment], counters: { ...state.counters, pay: n } };
      next = applyAllocations(withPay);

      // Update production billing records for any designer allocations
      for (const alloc of payment.allocations) {
        if (alloc.orderType === 'designer') {
          const bill = next.designerBills.find(b => b.id === alloc.orderId || b.billNumber === alloc.orderId);
          if (bill) {
            updateProductionBillingPayment(bill.id, bill.totalPaid, bill.paymentStatus === 'paid');
          }
        }
      }
      break;
    }
    case 'DELETE_PAYMENT': {
      const withoutPay = { ...state, payments: state.payments.filter(p => p.id !== action.payload) };
      next = applyAllocations(withoutPay);
      break;
    }

    // ── Quotations ─────────────────────────────────────────────────────────
    case 'ADD_QUOTATION': {
      const n = state.counters.quo + 1;
      const quo: Quotation = { ...action.payload, id: `quo-${uid()}`, quotationNumber: `QUO-${year()}-${pad(n)}`, createdAt: now() };
      next = { ...state, quotations: [...state.quotations, quo], counters: { ...state.counters, quo: n } };
      break;
    }
    case 'UPDATE_QUOTATION': {
      next = { ...state, quotations: state.quotations.map(q => q.id === action.payload.id ? action.payload : q) };
      break;
    }
    case 'DELETE_QUOTATION': {
      next = { ...state, quotations: state.quotations.filter(q => q.id !== action.payload) };
      break;
    }

    // ── Factory Expenses ───────────────────────────────────────────────────
    case 'ADD_EXPENSE': {
      const n = (state.counters.exp || 0) + 1;
      const expense: FactoryExpense = {
        ...action.payload,
        id: `exp-${uid()}`,
        expenseNumber: `EXP-${pad(n, 4)}`,
        createdAt: now(),
      };
      next = {
        ...state,
        factoryExpenses: [expense, ...(state.factoryExpenses || [])],
        counters: { ...state.counters, exp: n },
      };
      break;
    }
    case 'UPDATE_EXPENSE': {
      next = {
        ...state,
        factoryExpenses: (state.factoryExpenses || []).map(e => e.id === action.payload.id ? action.payload : e),
      };
      break;
    }
    case 'DELETE_EXPENSE': {
      next = {
        ...state,
        factoryExpenses: (state.factoryExpenses || []).filter(e => e.id !== action.payload),
      };
      break;
    }

    // ── Individual Order Fabric, Stitching & Direct Costs ────────────────────
    case 'UPDATE_ORDER_COSTS': {
      const { orderId, orderType, fabricCost, stitchingCost, directCost } = action.payload;
      if (orderType === 'manufacturer') {
        next = {
          ...state,
          manufacturerOrders: state.manufacturerOrders.map(o =>
            o.id === orderId
              ? {
                  ...o,
                  fabricCost: Number(fabricCost) || 0,
                  stitchingCost: Number(stitchingCost) || 0,
                  directCost: Number(directCost) || 0,
                  stitchRatePerPc: (o.totalQty || 0) > 0 ? Number(((Number(stitchingCost) || 0) / (o.totalQty || 1)).toFixed(2)) : o.stitchRatePerPc,
                  updatedAt: now(),
                }
              : o
          ),
        };
      } else {
        next = {
          ...state,
          printingOrders: state.printingOrders.map(o =>
            o.id === orderId
              ? {
                  ...o,
                  fabricCost: Number(fabricCost) || 0,
                  stitchingCost: Number(stitchingCost) || 0,
                  directCost: Number(directCost) || 0,
                }
              : o
          ),
        };
      }
      break;
    }

    // ── Per-Customer Good Rate Memory ───────────────────────────────────────
    case 'SET_PRINTING_GOOD_CUSTOMER_PRICE': {
      const { goodId, customerId, price } = action.payload;
      next = {
        ...state,
        printingGoods: (state.printingGoods || []).map(g => {
          if (g.id !== goodId) return g;
          const existing = (g.customerPrices || []).filter(cp => cp.customerId !== customerId);
          return { ...g, customerPrices: [...existing, { customerId, price }] };
        }),
      };
      break;
    }

    // ── 1-Click Quick Settle ("Mark Paid") ─────────────────────────────────
    case 'QUICK_SETTLE_ORDER': {
      const { orderId, orderType, customerId, mode, notes } = action.payload;
      const targetOrder =
        orderType === 'manufacturer'
          ? state.manufacturerOrders.find(o => o.id === orderId)
          : orderType === 'designer'
            ? state.designerBills.find(b => b.id === orderId)
            : state.printingOrders.find(o => o.id === orderId);
      const due = Math.max(0, targetOrder?.outstanding ?? 0);
      if (!targetOrder || due <= 0) return state;

      const n = state.counters.pay + 1;
      const payment: Payment = {
        id: `pay-${uid()}`,
        paymentNumber: `PAY-${pad(n)}`,
        customerId,
        date: now().slice(0, 10),
        amount: due,
        mode,
        referenceNumber: 'QUICK-PAY',
        notes: notes || `Quick settlement for ${(targetOrder as any).orderNumber || (targetOrder as any).billNumber || ''}`,
        receivedBy: 'Admin',
        allocations: [{ orderId, orderType, amount: due }],
        createdAt: now(),
      };
      const withPay = { ...state, payments: [...state.payments, payment], counters: { ...state.counters, pay: n } };
      next = applyAllocations(withPay);
      if (orderType === 'designer') {
        const bill = next.designerBills.find(b => b.id === orderId);
        if (bill) updateProductionBillingPayment(bill.id, bill.totalPaid, bill.paymentStatus === 'paid');
      }
      break;
    }

    // ── Delivery Challans & Batch Invoice Consolidation ────────────────────
    case 'ADD_DELIVERY_CHALLAN': {
      const n = (state.counters.dc || 0) + 1;
      const dc: DeliveryChallan = {
        ...action.payload,
        id: `dc-${uid()}`,
        challanNumber: `DC-${year()}-${pad(n, 4)}`,
        createdAt: now(),
      };
      next = {
        ...state,
        deliveryChallans: [dc, ...(state.deliveryChallans || [])],
        counters: { ...state.counters, dc: n },
      };
      break;
    }
    case 'UPDATE_DELIVERY_CHALLAN': {
      next = {
        ...state,
        deliveryChallans: (state.deliveryChallans || []).map(d => d.id === action.payload.id ? action.payload : d),
      };
      break;
    }
    case 'DELETE_DELIVERY_CHALLAN': {
      next = {
        ...state,
        deliveryChallans: (state.deliveryChallans || []).filter(d => d.id !== action.payload),
      };
      break;
    }
    case 'CONVERT_CHALLANS_TO_PRINTING_ORDER': {
      const { challanIds, gstPct, taxMode, sacCode, serviceId } = action.payload;
      const selected = (state.deliveryChallans || []).filter(d => challanIds.includes(d.id) && d.status === 'open');
      if (selected.length === 0) return state;
      const customerId = selected[0].customerId;
      const prtNum = state.counters.prt + 1;
      const orderId = `prt-${uid()}`;

      const lineItems: PrintingOrderLineItem[] = [];
      for (const dc of selected) {
        for (const item of dc.items) {
          lineItems.push({
            id: `li-${uid()}`,
            goodId: item.goodId,
            name: `${item.name} (${dc.challanNumber})`,
            unit: item.unit || 'pc',
            rate: item.rate,
            qty: item.qty,
            amount: Number((item.qty * item.rate).toFixed(2)),
          });
        }
      }
      const totalQty = lineItems.reduce((s, l) => s + l.qty, 0);
      const subtotal = lineItems.reduce((s, l) => s + l.amount, 0);
      const gstAmount = Number(((subtotal * gstPct) / 100).toFixed(2));
      const grandTotal = Number((subtotal + gstAmount).toFixed(2));
      const avgRate = totalQty > 0 ? Number((subtotal / totalQty).toFixed(2)) : 0;

      const consolidatedOrder: PrintingOrder = {
        id: orderId,
        orderNumber: `PRT-${year()}-${pad(prtNum)}`,
        customerId,
        serviceId: serviceId || state.printingServices[0]?.id || '',
        date: now().slice(0, 10),
        requiredDate: now().slice(0, 10),
        deliveryDate: now().slice(0, 10),
        status: 'delivered',
        paymentStatus: 'unpaid',
        quantity: totalQty,
        appliedRate: avgRate,
        lineItems,
        material: 'Polyester',
        fabric: '',
        color: '',
        printArea: `Consolidated Challans (${selected.map(d => d.challanNumber).join(', ')})`,
        artworkFile: selected.map(d => d.lotName).filter(Boolean).join(', '),
        artworkApproved: true,
        specialInstructions: `Consolidated from ${selected.length} Delivery Challan(s): ${selected.map(d => d.challanNumber).join(', ')}`,
        challanIds: selected.map(d => d.id),
        subtotal,
        additionalCharges: 0,
        discount: 0,
        gstPct,
        gstAmount,
        taxMode: taxMode || 'auto',
        sacCode: sacCode || '998821',
        grandTotal,
        totalPaid: 0,
        outstanding: grandTotal,
        notes: 'Monthly batch consolidated tax invoice',
        createdAt: now(),
      };

      next = {
        ...state,
        printingOrders: [...state.printingOrders, consolidatedOrder],
        deliveryChallans: (state.deliveryChallans || []).map(d =>
          challanIds.includes(d.id) ? { ...d, status: 'invoiced' as const, convertedOrderId: orderId } : d
        ),
        counters: { ...state.counters, prt: prtNum },
      };
      break;
    }

    // ── Karigars & Piece-Rate Logs ─────────────────────────────────────────
    case 'ADD_KARIGAR': {
      const k: Karigar = { ...action.payload, id: `kar-${uid()}`, createdAt: now() };
      next = { ...state, karigars: [...(state.karigars || []), k] };
      break;
    }
    case 'UPDATE_KARIGAR': {
      next = { ...state, karigars: (state.karigars || []).map(k => k.id === action.payload.id ? action.payload : k) };
      break;
    }
    case 'DELETE_KARIGAR': {
      next = { ...state, karigars: (state.karigars || []).filter(k => k.id !== action.payload) };
      break;
    }
    case 'ADD_KARIGAR_LOG': {
      const log: KarigarWorkLog = { ...action.payload, id: `klog-${uid()}`, createdAt: now() };
      next = { ...state, karigarLogs: [log, ...(state.karigarLogs || [])] };
      break;
    }
    case 'TOGGLE_KARIGAR_LOG_PAID': {
      const targetLog = (state.karigarLogs || []).find(l => l.id === action.payload.logId);
      if (!targetLog) return state;
      const nowPaid = !targetLog.paid;
      let nextExpenses = state.factoryExpenses || [];
      let expCounter = state.counters.exp || 0;
      if (nowPaid && action.payload.postExpense) {
        const kar = (state.karigars || []).find(k => k.id === targetLog.karigarId);
        expCounter += 1;
        nextExpenses = [
          {
            id: `exp-${uid()}`,
            expenseNumber: `EXP-${pad(expCounter, 4)}`,
            title: `Karigar Wages — ${kar?.name || 'Worker'} (${targetLog.orderNumber || 'Job'})`,
            category: 'salary',
            amount: targetLog.totalWage,
            date: now().slice(0, 10),
            paymentMode: 'cash',
            paidTo: kar?.name || 'Karigar',
            notes: `${targetLog.qty} pcs × ₹${targetLog.rate}/pc • ${targetLog.description}`,
            createdAt: now(),
          },
          ...nextExpenses,
        ];
      }
      next = {
        ...state,
        karigarLogs: (state.karigarLogs || []).map(l => l.id === action.payload.logId ? { ...l, paid: nowPaid } : l),
        factoryExpenses: nextExpenses,
        counters: { ...state.counters, exp: expCounter },
      };
      break;
    }
    case 'DELETE_KARIGAR_LOG': {
      next = { ...state, karigarLogs: (state.karigarLogs || []).filter(l => l.id !== action.payload) };
      break;
    }

    // ── Sublimation Raw Material Stock ─────────────────────────────────────
    case 'ADD_RAW_MATERIAL': {
      const item: RawMaterialStock = { ...action.payload, id: `stk-${uid()}`, updatedAt: now() };
      next = { ...state, rawMaterials: [...(state.rawMaterials || []), item] };
      break;
    }
    case 'ADJUST_RAW_MATERIAL': {
      next = {
        ...state,
        rawMaterials: (state.rawMaterials || []).map(s => {
          if (s.id !== action.payload.id) return s;
          return {
            ...s,
            currentStock: Math.max(0, Number((s.currentStock + action.payload.delta).toFixed(2))),
            unitCost: action.payload.unitCost ?? s.unitCost,
            minAlert: action.payload.minAlert ?? s.minAlert,
            updatedAt: now(),
          };
        }),
      };
      break;
    }
    case 'DELETE_RAW_MATERIAL': {
      next = { ...state, rawMaterials: (state.rawMaterials || []).filter(s => s.id !== action.payload) };
      break;
    }

    case 'LOAD_STATE':
      next = action.payload;
      break;

    case 'SYNC_PRODUCTION_BILLING': {
      const synced = syncProductionBillingToStore(state);
      next = applyAllocations(synced);
      break;
    }

    default:
      return state;
  }

  // Persist after every action
  try { localStorage.setItem(getOrderStorageKey(), JSON.stringify(next)); } catch { /* quota error ignored */ }
  // Persist order definitions into Supabase database (cloud sync)
  if (action.type !== 'LOAD_STATE') {
    queueCloudOrderSave(next);
  }
  return next;
}

// ─────────────── SELECTORS ────────────────────────────────────────────────────

/** Get all ledger entries for a customer, sorted by date, with running balance */
export function getCustomerLedger(state: OrderStore, customerId: string): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  const cust = state.customers.find(c => c.id === customerId);
  if (!cust) return [];

  // Opening balance
  if (cust.openingBalance !== 0) {
    entries.push({
      id: `ledger-open-${customerId}`, date: cust.openingBalanceDate, customerId,
      description: 'Opening Balance', category: 'opening',
      transactionType: cust.openingBalance > 0 ? 'debit' : 'credit',
      amount: Math.abs(cust.openingBalance), referenceId: '', referenceNumber: 'OPEN-BAL', balance: 0,
    });
  }

  // Manufacturer orders
  for (const o of state.manufacturerOrders.filter(x => x.customerId === customerId)) {
    entries.push({ id: `ledger-mfg-${o.id}`, date: o.orderDate, customerId, description: `Manufacturing Order — ${o.teamName || o.orderNumber}`, category: 'manufacturer', transactionType: 'debit', amount: o.grandTotal, referenceId: o.id, referenceNumber: o.orderNumber, balance: 0 });
  }

  // Designer bills
  for (const b of state.designerBills.filter(x => x.customerId === customerId)) {
    entries.push({ id: `ledger-dsg-${b.id}`, date: b.date, customerId, description: `Designer Bill${b.productionJobId ? ` — ${b.productionJobId}` : ''}`, category: 'designer', transactionType: 'debit', amount: b.grandTotal, referenceId: b.id, referenceNumber: b.billNumber, balance: 0 });
  }

  // Printing orders
  for (const o of state.printingOrders.filter(x => x.customerId === customerId)) {
    const svc = state.printingServices.find(s => s.id === o.serviceId);
    entries.push({ id: `ledger-prt-${o.id}`, date: o.date, customerId, description: `Printing Order — ${svc?.name ?? 'Printing'}`, category: 'printing', transactionType: 'debit', amount: o.grandTotal, referenceId: o.id, referenceNumber: o.orderNumber, balance: 0 });
  }

  // Payments
  for (const p of state.payments.filter(x => x.customerId === customerId)) {
    entries.push({ id: `ledger-pay-${p.id}`, date: p.date, customerId, description: `Payment — ${p.mode.toUpperCase()}${p.referenceNumber ? ` (${p.referenceNumber})` : ''}`, category: 'payment', transactionType: 'credit', amount: p.amount, referenceId: p.id, referenceNumber: p.paymentNumber, balance: 0 });
  }

  // Sort by date
  entries.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Calculate running balance
  let bal = 0;
  for (const e of entries) {
    bal += e.transactionType === 'debit' ? e.amount : -e.amount;
    e.balance = bal;
  }

  return entries;
}

/** Get outstanding totals per customer */
export function getCustomerSummary(state: OrderStore, customerId: string) {
  const mfgTotal = state.manufacturerOrders.filter(o => o.customerId === customerId).reduce((s, o) => s + o.grandTotal, 0);
  const dsgTotal = state.designerBills.filter(b => b.customerId === customerId).reduce((s, b) => s + b.grandTotal, 0);
  const prtTotal = state.printingOrders.filter(o => o.customerId === customerId).reduce((s, o) => s + o.grandTotal, 0);
  const cust = state.customers.find(c => c.id === customerId);
  const openingBal = cust?.openingBalance ?? 0;

  const totalBusiness = mfgTotal + dsgTotal + prtTotal + openingBal;

  const mfgPaid = state.manufacturerOrders.filter(o => o.customerId === customerId).reduce((s, o) => s + o.totalPaid, 0);
  const dsgPaid = state.designerBills.filter(b => b.customerId === customerId).reduce((s, b) => s + b.totalPaid, 0);
  const prtPaid = state.printingOrders.filter(o => o.customerId === customerId).reduce((s, o) => s + o.totalPaid, 0);

  const totalPaid = mfgPaid + dsgPaid + prtPaid;
  const outstanding = totalBusiness - totalPaid;

  const services: BusinessType[] = [];
  if (state.manufacturerOrders.some(o => o.customerId === customerId)) services.push('manufacturer');
  if (state.designerBills.some(b => b.customerId === customerId)) services.push('designer');
  if (state.printingOrders.some(o => o.customerId === customerId)) services.push('printing');

  return {
    totalBusiness, totalPaid, outstanding,
    mfgTotal, dsgTotal, prtTotal, mfgPaid, dsgPaid, prtPaid,
    mfgOutstanding: mfgTotal - mfgPaid,
    dsgOutstanding: dsgTotal - dsgPaid,
    prtOutstanding: prtTotal - prtPaid,
    services,
    lastOrder: state.manufacturerOrders.filter(o => o.customerId === customerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.orderDate ?? '—',
  };
}

/** Get KPI stats for a given business mode */
export function getKPIStats(state: OrderStore, mode: 'all' | BusinessType) {
  const thisMonth = new Date().toISOString().slice(0, 7); // YYYY-MM

  const mfgOrders = state.manufacturerOrders;
  const dsgBills = state.designerBills;
  const prtOrders = state.printingOrders;

  const mfgRevenue = mfgOrders.reduce((s, o) => s + o.grandTotal, 0);
  const dsgRevenue = dsgBills.reduce((s, b) => s + b.grandTotal, 0);
  const prtRevenue = prtOrders.reduce((s, o) => s + o.grandTotal, 0);
  const mfgReceived = mfgOrders.reduce((s, o) => s + o.totalPaid, 0);
  const dsgReceived = dsgBills.reduce((s, b) => s + b.totalPaid, 0);
  const prtReceived = prtOrders.reduce((s, o) => s + o.totalPaid, 0);

  const mfgOutstanding = mfgOrders.reduce((s, o) => s + o.outstanding, 0);
  const dsgOutstanding = dsgBills.reduce((s, b) => s + b.outstanding, 0);
  const prtOutstanding = prtOrders.reduce((s, b) => s + b.outstanding, 0);

  const overdue = [...mfgOrders.filter(o => o.paymentStatus === 'overdue'), ...dsgBills.filter(b => b.paymentStatus === 'overdue'), ...prtOrders.filter(o => o.paymentStatus === 'overdue')].reduce((s: number, o: any) => s + o.outstanding, 0);

  const thisMonthRevenue = [
    ...mfgOrders.filter(o => o.orderDate.startsWith(thisMonth)).map(o => o.grandTotal),
    ...dsgBills.filter(b => b.date.startsWith(thisMonth)).map(b => b.grandTotal),
    ...prtOrders.filter(o => o.date.startsWith(thisMonth)).map(o => o.grandTotal),
  ].reduce((s, v) => s + v, 0);

  if (mode === 'all') {
    return { totalOrders: mfgOrders.length + dsgBills.length + prtOrders.length, totalInvoiced: mfgRevenue + dsgRevenue + prtRevenue, received: mfgReceived + dsgReceived + prtReceived, outstanding: mfgOutstanding + dsgOutstanding + prtOutstanding, thisMonth: thisMonthRevenue, overdue, mfgRevenue, dsgRevenue, prtRevenue };
  }
  if (mode === 'manufacturer') return { totalOrders: mfgOrders.length, totalInvoiced: mfgRevenue, received: mfgReceived, outstanding: mfgOutstanding, thisMonth: mfgOrders.filter(o => o.orderDate.startsWith(thisMonth)).reduce((s, o) => s + o.grandTotal, 0), overdue: mfgOrders.filter(o => o.paymentStatus === 'overdue').reduce((s, o) => s + o.outstanding, 0), mfgRevenue, dsgRevenue, prtRevenue };
  if (mode === 'designer') return { totalOrders: dsgBills.length, totalInvoiced: dsgRevenue, received: dsgReceived, outstanding: dsgOutstanding, thisMonth: dsgBills.filter(b => b.date.startsWith(thisMonth)).reduce((s, b) => s + b.grandTotal, 0), overdue: dsgBills.filter(b => b.paymentStatus === 'overdue').reduce((s, b) => s + b.outstanding, 0), mfgRevenue, dsgRevenue, prtRevenue };
  // printing
  return { totalOrders: prtOrders.length, totalInvoiced: prtRevenue, received: prtReceived, outstanding: prtOutstanding, thisMonth: prtOrders.filter(o => o.date.startsWith(thisMonth)).reduce((s, o) => s + o.grandTotal, 0), overdue: prtOrders.filter(o => o.paymentStatus === 'overdue').reduce((s, o) => s + o.outstanding, 0), mfgRevenue, dsgRevenue, prtRevenue };
}

/** Get effective printing rate for a service + customer + quantity */
export function getEffectivePrintingRate(svc: PrintingService, customerId: string, qty: number): number {
  const custRate = svc.customerRates.find(r => r.customerId === customerId);
  if (custRate) return custRate.rate;
  const slab = [...svc.slabs].sort((a, b) => b.minQty - a.minQty).find(s => qty >= s.minQty);
  if (slab) return slab.rate;
  return svc.baseRate;
}

/** Get effective price for a PrintingGood respecting customer-specific negotiated pricing */
export function getEffectiveGoodPrice(good: PrintingGood, customerId?: string): { price: number; isCustom: boolean } {
  if (customerId && good.customerPrices && good.customerPrices.length > 0) {
    const match = good.customerPrices.find(cp => cp.customerId === customerId);
    if (match) return { price: match.price, isCustom: true };
  }
  return { price: good.price, isCustom: false };
}

/** Evaluate customer credit limit & overdue alerts before raising a new order/bill */
export function getCustomerCreditAlert(state: OrderStore, customerId?: string): {
  outstanding: number;
  overdueCount: number;
  creditLimit: number;
  overLimit: boolean;
  message: string | null;
} {
  if (!customerId) return { outstanding: 0, overdueCount: 0, creditLimit: 0, overLimit: false, message: null };
  const cust = state.customers.find(c => c.id === customerId);
  if (!cust) return { outstanding: 0, overdueCount: 0, creditLimit: 0, overLimit: false, message: null };
  const summary = getCustomerSummary(state, customerId);
  const overdueCount =
    state.manufacturerOrders.filter(o => o.customerId === customerId && o.paymentStatus === 'overdue').length +
    state.designerBills.filter(b => b.customerId === customerId && b.paymentStatus === 'overdue').length +
    state.printingOrders.filter(o => o.customerId === customerId && o.paymentStatus === 'overdue').length;

  const creditLimit = Number(cust.creditLimit) || 0;
  const overLimit = creditLimit > 0 && summary.outstanding > creditLimit;

  if (overLimit && overdueCount > 0) {
    return {
      outstanding: summary.outstanding,
      overdueCount,
      creditLimit,
      overLimit,
      message: `Credit limit (${fmt(creditLimit)}) exceeded — Current Due: ${fmt(summary.outstanding)} (${overdueCount} overdue bill${overdueCount > 1 ? 's' : ''})`,
    };
  }
  if (overLimit) {
    return {
      outstanding: summary.outstanding,
      overdueCount,
      creditLimit,
      overLimit,
      message: `Credit limit (${fmt(creditLimit)}) exceeded — Current Due: ${fmt(summary.outstanding)}`,
    };
  }
  if (overdueCount > 0) {
    return {
      outstanding: summary.outstanding,
      overdueCount,
      creditLimit,
      overLimit: false,
      message: `${overdueCount} overdue invoice${overdueCount > 1 ? 's' : ''} (${fmt(summary.outstanding)} total outstanding)`,
    };
  }
  return { outstanding: summary.outstanding, overdueCount: 0, creditLimit, overLimit: false, message: null };
}

/**
 * Consolidated All-in-One Ledger showing all Income & Expenses sorted chronologically with running balance
 */
export function getAllLedgerEntries(state: OrderStore): AllLedgerEntry[] {
  const entries: AllLedgerEntry[] = [];
  const custMap = new Map<string, Customer>();
  (state.customers || []).forEach(c => custMap.set(c.id, c));

  // 1. Income entries from payments
  for (const pay of state.payments || []) {
    const cust = custMap.get(pay.customerId);
    const partyName = cust?.businessName || cust?.name || 'Customer Payment';

    let source: AllLedgerEntry['source'] = 'general_payment';
    let catLabel = 'Payment Received';
    let badgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';

    if (pay.allocations && pay.allocations.length > 0) {
      const types = Array.from(new Set(pay.allocations.map(a => a.orderType)));
      if (types.length === 1) {
        if (types[0] === 'manufacturer') {
          source = 'mfg_payment';
          catLabel = 'MFG Payment';
          badgeClass = 'bg-orange-50 text-orange-700 border-orange-200';
        } else if (types[0] === 'designer') {
          source = 'dsg_payment';
          catLabel = 'Designer Payment';
          badgeClass = 'bg-purple-50 text-purple-700 border-purple-200';
        } else if (types[0] === 'printing') {
          source = 'prt_payment';
          catLabel = 'Printing Payment';
          badgeClass = 'bg-blue-50 text-blue-700 border-blue-200';
        }
      } else {
        catLabel = 'Multi-order Payment';
        badgeClass = 'bg-teal-50 text-teal-700 border-teal-200';
      }
    }

    entries.push({
      id: `all-pay-${pay.id}`,
      date: pay.date || pay.createdAt?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      type: 'income',
      source,
      title: `Payment Received (${(pay.mode || 'UPI').toUpperCase()})`,
      partyOrVendor: partyName,
      category: catLabel,
      categoryBadgeClass: badgeClass,
      paymentMode: pay.mode,
      referenceNumber: pay.paymentNumber || pay.referenceNumber || 'PAY',
      notes: pay.notes || pay.referenceNumber,
      credit: pay.amount,
      debit: 0,
      balance: 0,
    });
  }

  // 2. Factory Expenses (Debits / Outflows)
  for (const exp of state.factoryExpenses || []) {
    const catLabel = exp.category === 'other'
      ? (exp.customCategory || 'Custom Expense')
      : (EXPENSE_CATEGORY_LABELS[exp.category] || 'Factory Expense');
    const badgeClass = EXPENSE_CATEGORY_COLORS[exp.category] || 'bg-zinc-100 text-zinc-700 border-zinc-200';

    entries.push({
      id: `all-exp-${exp.id}`,
      date: exp.date || exp.createdAt?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      type: 'expense',
      source: 'factory_expense',
      title: exp.title,
      partyOrVendor: exp.paidTo || 'Factory Overhead',
      category: catLabel,
      categoryBadgeClass: badgeClass,
      paymentMode: exp.paymentMode || 'cash',
      referenceNumber: exp.expenseNumber || exp.referenceNumber || 'EXP',
      notes: exp.notes,
      credit: 0,
      debit: exp.amount,
      balance: 0,
    });
  }

  // Sort chronologically ascending
  entries.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Compute running balance
  let runningBal = 0;
  for (const item of entries) {
    runningBal += item.credit - item.debit;
    item.balance = runningBal;
  }

  return entries;
}

export interface MonthlyFinancialSummary {
  monthKey: string;
  monthLabel: string;
  totalIncome: number;
  totalExpenses: number;
  netProfit: number;
  profitMargin: number;
  expensesByCategory: Array<{
    category: ExpenseCategory;
    label: string;
    amount: number;
    percentage: number;
    color: string;
  }>;
  monthlyHistory: Array<{
    monthKey: string;
    monthLabel: string;
    income: number;
    expenses: number;
    profit: number;
  }>;
}

export function getMonthlyFinancialSummary(state: OrderStore, selectedMonth?: string): MonthlyFinancialSummary {
  const currentMonthKey = selectedMonth || new Date().toISOString().slice(0, 7);

  // Payments in selected month
  const monthPayments = (state.payments || []).filter(p => (p.date || '').startsWith(currentMonthKey));
  const totalIncome = monthPayments.reduce((s, p) => s + p.amount, 0);

  // Expenses in selected month
  const monthExpenses = (state.factoryExpenses || []).filter(e => (e.date || '').startsWith(currentMonthKey));
  const totalExpenses = monthExpenses.reduce((s, e) => s + e.amount, 0);

  const netProfit = totalIncome - totalExpenses;
  const profitMargin = totalIncome > 0 ? Math.round((netProfit / totalIncome) * 100) : 0;

  // Breakdown by category
  const catTotals: Partial<Record<ExpenseCategory, number>> = {};
  for (const exp of monthExpenses) {
    catTotals[exp.category] = (catTotals[exp.category] || 0) + exp.amount;
  }

  const expensesByCategory = (Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[])
    .map(cat => {
      const amount = catTotals[cat] || 0;
      const percentage = totalExpenses > 0 ? Math.round((amount / totalExpenses) * 100) : 0;
      return {
        category: cat,
        label: EXPENSE_CATEGORY_LABELS[cat],
        amount,
        percentage,
        color: EXPENSE_CATEGORY_COLORS[cat],
      };
    })
    .filter(c => c.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  // 6 months history
  const monthlyHistory: MonthlyFinancialSummary['monthlyHistory'] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });

    const inc = (state.payments || [])
      .filter(p => (p.date || '').startsWith(key))
      .reduce((s, p) => s + p.amount, 0);
    const exp = (state.factoryExpenses || [])
      .filter(e => (e.date || '').startsWith(key))
      .reduce((s, e) => s + e.amount, 0);

    monthlyHistory.push({
      monthKey: key,
      monthLabel: label,
      income: inc,
      expenses: exp,
      profit: inc - exp,
    });
  }

  const d = new Date(`${currentMonthKey}-01T00:00:00`);
  const monthLabel = !isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
    : currentMonthKey;

  return {
    monthKey: currentMonthKey,
    monthLabel,
    totalIncome,
    totalExpenses,
    netProfit,
    profitMargin,
    expensesByCategory,
    monthlyHistory,
  };
}

// ─────────────── PER-ORDER MONTHLY EXPENSE ALLOCATION & PROFIT ──────────────────

export interface OrderProfitRow {
  id: string;
  orderNumber: string;
  orderType: BusinessType;
  date: string;
  monthKey: string;
  customerId: string;
  customerName: string;
  summary: string;
  qty: number;
  status: string;
  paymentStatus: PaymentStatus;
  revenue: number;
  fabricCost: number;
  stitchingCost: number;
  stitchRatePerPc?: number;
  directCost: number;
  totalDirectCost: number;
  monthFactoryExpenses: number;
  factorySharePct: number;
  allocatedFactoryExpense: number;
  totalCost: number;
  netProfit: number;
  profitMarginPct: number;
}

export interface MonthExpenseBucket {
  monthKey: string;
  totalExpenses: number;
  totalRevenue: number;
  orderCount: number;
}

/**
 * Automatically divides each month's Total Factory Expenses across every active order
 * of THAT same month only (%-wise by order value), and computes each individual
 * order's true net profit after Fabric, Stitching, Other Direct Costs & Monthly Overhead Share.
 */
export function computeOrderProfitBreakdown(state: OrderStore): {
  rows: OrderProfitRow[];
  monthBuckets: Record<string, MonthExpenseBucket>;
} {
  const customersById = new Map((state.customers || []).map(c => [c.id, c]));

  // 1. Sum Factory Expenses strictly per YYYY-MM month
  const monthExpenseTotals: Record<string, number> = {};
  for (const exp of state.factoryExpenses || []) {
    const mk = (exp.date || exp.createdAt || '').slice(0, 7);
    if (!mk) continue;
    monthExpenseTotals[mk] = (monthExpenseTotals[mk] || 0) + (exp.amount || 0);
  }

  type RawOrder = Omit<OrderProfitRow, 'monthFactoryExpenses' | 'factorySharePct' | 'allocatedFactoryExpense' | 'totalCost' | 'netProfit' | 'profitMarginPct'>;
  const rawOrders: RawOrder[] = [];

  for (const o of state.manufacturerOrders || []) {
    if (o.status === 'cancelled') continue;
    const date = (o.orderDate || o.createdAt || '').slice(0, 10);
    const monthKey = date.slice(0, 7);
    const cust = customersById.get(o.customerId);
    const qty = o.totalQty || (o.items ? o.items.reduce((s, i) => s + (i.totalQty || 0), 0) : 0);
    const fabricCost = o.fabricCost || 0;
    const stitchingCost = o.stitchingCost !== undefined ? o.stitchingCost : Number((qty * (o.stitchRatePerPc || 0)).toFixed(2));
    const directCost = o.directCost || 0;
    const totalDirectCost = Number((fabricCost + stitchingCost + directCost).toFixed(2));
    rawOrders.push({
      id: o.id,
      orderNumber: o.orderNumber,
      orderType: 'manufacturer',
      date,
      monthKey,
      customerId: o.customerId,
      customerName: cust?.businessName || cust?.name || 'Walk-in Party',
      summary: [o.fabric, o.printDetails].filter(Boolean).join(' • ') || 'Manufacturing Job',
      qty,
      status: o.status,
      paymentStatus: o.paymentStatus,
      revenue: o.grandTotal || 0,
      fabricCost,
      stitchingCost,
      stitchRatePerPc: o.stitchRatePerPc,
      directCost,
      totalDirectCost,
    });
  }

  for (const o of state.printingOrders || []) {
    if (o.status === 'cancelled') continue;
    const date = (o.date || o.createdAt || '').slice(0, 10);
    const monthKey = date.slice(0, 7);
    const cust = customersById.get(o.customerId);
    const qty = o.quantity || 0;
    const fabricCost = o.fabricCost || 0;
    const stitchingCost = o.stitchingCost || 0;
    const directCost = o.directCost || 0;
    const totalDirectCost = Number((fabricCost + stitchingCost + directCost).toFixed(2));
    const itemDesc = o.lineItems?.length
      ? o.lineItems.map(li => li.name).slice(0, 2).join(', ')
      : [o.printArea, o.fabric].filter(Boolean).join(' • ');
    rawOrders.push({
      id: o.id,
      orderNumber: o.orderNumber,
      orderType: 'printing',
      date,
      monthKey,
      customerId: o.customerId,
      customerName: cust?.businessName || cust?.name || 'Walk-in Party',
      summary: itemDesc || 'Printing Job',
      qty,
      status: o.status,
      paymentStatus: o.paymentStatus,
      revenue: o.grandTotal || 0,
      fabricCost,
      stitchingCost,
      directCost,
      totalDirectCost,
    });
  }

  for (const b of state.designerBills || []) {
    if (b.status === 'cancelled' || (b.grandTotal || 0) <= 0) continue;
    const date = (b.date || b.createdAt || '').slice(0, 10);
    const monthKey = date.slice(0, 7);
    const cust = customersById.get(b.customerId);
    rawOrders.push({
      id: b.id,
      orderNumber: b.billNumber,
      orderType: 'designer',
      date,
      monthKey,
      customerId: b.customerId,
      customerName: cust?.businessName || cust?.name || 'Design Client',
      summary: b.items?.[0]?.description || b.productionJobId || 'Design Service',
      qty: b.items?.length || 1,
      status: b.status,
      paymentStatus: b.paymentStatus,
      revenue: b.grandTotal || 0,
      fabricCost: 0,
      stitchingCost: 0,
      directCost: 0,
      totalDirectCost: 0,
    });
  }

  // 2. Group active order revenue per month
  const monthBuckets: Record<string, MonthExpenseBucket> = {};
  const factoryCountByMonth: Record<string, number> = {};

  for (const mk of new Set([...Object.keys(monthExpenseTotals), ...rawOrders.map(r => r.monthKey).filter(Boolean)])) {
    monthBuckets[mk] = {
      monthKey: mk,
      totalExpenses: monthExpenseTotals[mk] || 0,
      totalRevenue: 0,
      orderCount: 0,
    };
    factoryCountByMonth[mk] = 0;
  }

  for (const r of rawOrders) {
    if (!r.monthKey) continue;
    monthBuckets[r.monthKey].totalRevenue += r.revenue;
    monthBuckets[r.monthKey].orderCount += 1;
    if (r.orderType !== 'designer') {
      factoryCountByMonth[r.monthKey] = (factoryCountByMonth[r.monthKey] || 0) + 1;
    }
  }

  // 3. Allocate that month's Total Factory Expenses %-wise across orders of that month only
  const rows: OrderProfitRow[] = rawOrders
    .map(r => {
      const bucket = r.monthKey ? monthBuckets[r.monthKey] : undefined;
      const monthFactoryExpenses = bucket?.totalExpenses || 0;
      const monthRev = bucket?.totalRevenue || 0;

      let factorySharePct = 0;
      if (monthRev > 0) {
        factorySharePct = (r.revenue / monthRev) * 100;
      } else if (monthFactoryExpenses > 0 && r.orderType !== 'designer' && (factoryCountByMonth[r.monthKey] || 0) > 0) {
        factorySharePct = 100 / factoryCountByMonth[r.monthKey];
      }

      const allocatedFactoryExpense = Number(((monthFactoryExpenses * factorySharePct) / 100).toFixed(2));
      const totalCost = Number((r.totalDirectCost + allocatedFactoryExpense).toFixed(2));
      const netProfit = Number((r.revenue - totalCost).toFixed(2));
      const profitMarginPct = r.revenue > 0 ? Number(((netProfit / r.revenue) * 100).toFixed(1)) : 0;

      return {
        ...r,
        monthFactoryExpenses,
        factorySharePct: Number(factorySharePct.toFixed(2)),
        allocatedFactoryExpense,
        totalCost,
        netProfit,
        profitMarginPct,
      };
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return { rows, monthBuckets };
}

// ─────────────── HOOK ─────────────────────────────────────────────────────────

export const getOrderStorageKey = (userEmail?: string | null): string => {
  const email = (userEmail || '').trim().toLowerCase();
  if (email) {
    return `fn_orders_${email}`;
  }
  try {
    const activeStr = localStorage.getItem('fivenest_active_user');
    if (activeStr) {
      const active = JSON.parse(activeStr);
      if (active?.email) {
        return `fn_orders_${active.email.trim().toLowerCase()}`;
      }
    }
  } catch (e) {}
  return 'fn_orders_guest';
};

export function useOrderStore(userEmail?: string | null) {
  const storageKey = getOrderStorageKey(userEmail);
  const [state, dispatch] = useReducer(reducer, null, () => {
    try {
      const savedStr = localStorage.getItem(storageKey);
      if (savedStr) {
        const saved = JSON.parse(savedStr) as OrderStore;
        // Purge any sample mock records from all 3 tabs
        saved.manufacturerOrders = (saved.manufacturerOrders || []).filter(
          o => !['mfg-1', 'mfg-2', 'mfg-3'].includes(o.id)
        );
        saved.printingOrders = (saved.printingOrders || []).filter(
          o => !['prt-1', 'prt-2', 'prt-3'].includes(o.id)
        );
        saved.payments = (saved.payments || []).filter(
          p => !['pay-1', 'pay-2', 'pay-3'].includes(p.id)
        );
        saved.quotations = (saved.quotations || []).filter(q => q.id !== 'quo-1');
        saved.customers = (saved.customers || []).filter(
          c => !['cust-1', 'cust-2', 'cust-3'].includes(c.id)
        );
        saved.designerBills = (saved.designerBills || []).filter(
          b => !['dsg-1', 'dsg-2'].includes(b.id)
        );
        saved.factoryExpenses = saved.factoryExpenses || [];
        saved.deliveryChallans = saved.deliveryChallans || [];
        saved.karigars = saved.karigars || [];
        saved.karigarLogs = saved.karigarLogs || [];
        if (saved.rawMaterials === undefined) {
          saved.rawMaterials = SEED.rawMaterials;
        }
        if (saved.printingGoods === undefined) {
          saved.printingGoods = SEED.printingGoods;
        }
        if (!saved.counters) {
          saved.counters = { mfg: 0, dsg: 0, prt: 0, pay: 0, quo: 0, exp: 0, dc: 0 };
        } else {
          if (saved.counters.exp === undefined) saved.counters.exp = saved.factoryExpenses.length;
          if (saved.counters.dc === undefined) saved.counters.dc = saved.deliveryChallans.length;
        }

        // Synchronize real bills and customers for this specific user
        const synced = syncProductionBillingToStore(saved, userEmail || undefined);
        const allocated = applyAllocations(synced);
        localStorage.setItem(storageKey, JSON.stringify(allocated));
        return allocated;
      }
    } catch { /* ignore */ }

    // First time client sees the portal: start 100% clean and fresh!
    const cleanSynced = syncProductionBillingToStore(SEED, userEmail || undefined);
    const allocated = applyAllocations(cleanSynced);
    localStorage.setItem(storageKey, JSON.stringify(allocated));
    return allocated;
  });

  // Listen for live updates from Production Studio (Nesting exports & Invoice/Bill changes)
  useEffect(() => {
    const handleSync = () => {
      dispatch({ type: 'SYNC_PRODUCTION_BILLING' });
    };

    window.addEventListener('fivenest-billing-updated', handleSync);
    window.addEventListener('storage', handleSync);

    return () => {
      window.removeEventListener('fivenest-billing-updated', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const lastLocalActionAtRef = useRef<number>(0);

  const trackedDispatch = useCallback((action: Action) => {
    if (action.type !== 'LOAD_STATE') {
      lastLocalActionAtRef.current = Date.now();
    }
    dispatch(action);
  }, []);

  // Fetch and synchronize latest order definitions from Supabase database
  useEffect(() => {
    let isMounted = true;

    async function loadCloudOrders() {
      try {
        const cloudStore = await fetchCloudOrderStore();
        if (cloudStore && isMounted) {
          const preferRemote = Date.now() - lastLocalActionAtRef.current > 2500;
          const merged = mergeOrderStores(latestStateRef.current, cloudStore, preferRemote);
          const synced = syncProductionBillingToStore(merged, userEmail || undefined);
          const allocated = applyAllocations(synced);
          localStorage.setItem(storageKey, JSON.stringify(allocated));
          dispatch({ type: 'LOAD_STATE', payload: allocated });
        }
      } catch (err) {
        console.warn('Error loading cloud orders from Supabase:', err);
      }
    }

    loadCloudOrders();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadCloudOrders();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('fivenest_user_updated', loadCloudOrders);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('fivenest_user_updated', loadCloudOrders);
    };
  }, []);

  // Selectors
  const getCustomer = useCallback((id: string) => state.customers.find(c => c.id === id), [state]);
  const getPrintingService = useCallback((id: string) => state.printingServices.find(s => s.id === id), [state]);

  return {
    state,
    dispatch: trackedDispatch,
    getCustomer,
    getPrintingService,
    getCustomerLedger: (id: string) => getCustomerLedger(state, id),
    getCustomerSummary: (id: string) => getCustomerSummary(state, id),
    getAllLedgerEntries: () => getAllLedgerEntries(state),
    getMonthlyFinancialSummary: (monthKey?: string) => getMonthlyFinancialSummary(state, monthKey),
    getKPIStats: (mode: 'all' | BusinessType) => getKPIStats(state, mode),
    getEffectivePrintingRate,
  };
}

// ─────────────── UTILS ───────────────────────────────────────────────────────

export const fmt = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const fmtFull = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const STATUS_COLORS: Record<string, string> = {
  draft:            'bg-zinc-100 text-zinc-600 border-zinc-200',
  confirmed:        'bg-blue-50 text-blue-700 border-blue-200',
  production:       'bg-violet-50 text-violet-700 border-violet-200',
  ready:            'bg-teal-50 text-teal-700 border-teal-200',
  dispatched:       'bg-indigo-50 text-indigo-700 border-indigo-200',
  completed:        'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled:        'bg-red-50 text-red-700 border-red-200',
  paid:             'bg-emerald-50 text-emerald-700 border-emerald-200',
  partial:          'bg-amber-50 text-amber-700 border-amber-200',
  unpaid:           'bg-zinc-100 text-zinc-600 border-zinc-200',
  overdue:          'bg-red-50 text-red-700 border-red-200',
  sent:             'bg-blue-50 text-blue-700 border-blue-200',
  accepted:         'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected:         'bg-red-50 text-red-700 border-red-200',
  expired:          'bg-zinc-100 text-zinc-600 border-zinc-200',
  converted:        'bg-violet-50 text-violet-700 border-violet-200',
  quotation:        'bg-blue-50 text-blue-700 border-blue-200',
  received:         'bg-indigo-50 text-indigo-700 border-indigo-200',
  artwork_pending:  'bg-amber-50 text-amber-700 border-amber-200',
  artwork_approved: 'bg-teal-50 text-teal-700 border-teal-200',
  queue:            'bg-violet-50 text-violet-700 border-violet-200',
  printing:         'bg-purple-50 text-purple-700 border-purple-200',
  quality_check:    'bg-sky-50 text-sky-700 border-sky-200',
  delivered:        'bg-emerald-50 text-emerald-700 border-emerald-200',
};

export const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft', confirmed: 'Confirmed', production: 'In Production',
  ready: 'Ready', dispatched: 'Dispatched', completed: 'Completed', cancelled: 'Cancelled',
  paid: 'Paid', partial: 'Partially Paid', unpaid: 'Unpaid', overdue: 'Overdue',
  sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired', converted: 'Converted',
  quotation: 'Quotation', received: 'Received', artwork_pending: 'Artwork Pending',
  artwork_approved: 'Artwork Approved', queue: 'In Queue', printing: 'Printing',
  quality_check: 'Quality Check', delivered: 'Delivered',
};

export const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
export const CHEST_SIZES = ['20', '22', '24', '26', '28', '30', '32', '34', '36', '38', '40', '42', '44', '46', '48', '50'];
export const PAYMENT_MODES: PaymentMode[] = ['cash', 'upi', 'bank', 'card', 'cheque', 'other'];
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank Transfer', card: 'Card', cheque: 'Cheque', other: 'Other' };
