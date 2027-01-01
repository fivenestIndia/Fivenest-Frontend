import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getUserJerseyRate,
  isSubscriptionActive,
  canAccessOrderPortal,
  DEFAULT_SPOT_RATE_WITH_TAG,
  DEFAULT_SPOT_RATE_WITHOUT_TAG,
  type UserSubscriptionState,
} from '../lib/subscriptionPlans';
import { computeOrderProfitBreakdown, type OrderStore } from '../hooks/useOrderStore';

const mockGetSession = vi.fn();
const mockSupabaseFrom = vi.fn();
const mockFetchUserWallet = vi.fn();

vi.mock('../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: (...args: any[]) => mockGetSession(...args),
    },
    from: (...args: any[]) => mockSupabaseFrom(...args),
  },
  fetchUserWallet: (...args: any[]) => mockFetchUserWallet(...args),
}));

import {
  startVerifiedExportSession,
  checkpointVerifiedExportSession,
  completeVerifiedExportSession,
  refundIncompleteExportSession,
  recoverCrashedExportSessions,
} from '../lib/exportHoldService';
import { mergeSizesData, syncToLocalStorage, getLocalSizesDataSnapshot, switchActiveUserSizesCache, type SizeEditorData } from '../lib/sizesSyncService';
import {
  cleanRebuildFont,
  detectFontMimeType,
  arrayBufferToDataUrl,
  resolveCanvasDisplayText,
  shouldPreserveShapedTextRun,
  splitCanvasGraphemes,
} from '../lib/fontLoader';
import { defaultSizes, DEFAULT_SIZE_AGE_MAP, DEFAULT_COLLAR_EXPORT_SIZES } from '../components/studio/sizesDb';

function makeEmptyStore(): OrderStore {
  return {
    customers: [],
    manufacturerOrders: [],
    designerBills: [],
    printingOrders: [],
    printingServices: [],
    printingGoods: [],
    payments: [],
    factoryExpenses: [],
    quotations: [],
    deliveryChallans: [],
    karigars: [],
    karigarLogs: [],
    rawMaterials: [],
    counters: { mfg: 0, dsg: 0, prt: 0, pay: 0, quo: 0, exp: 0, dc: 0 },
  };
}

describe('FiveNest Export Pricing & Subscription Access', () => {
  it('applies spot rates with vs without FiveNest label tag', () => {
    expect(getUserJerseyRate(null, true, false)).toBe(DEFAULT_SPOT_RATE_WITH_TAG);
    expect(getUserJerseyRate(null, false, false)).toBe(DEFAULT_SPOT_RATE_WITHOUT_TAG);
    expect(getUserJerseyRate(null, true, true)).toBe(0);
  });

  it('uses active subscription rates and falls back to spot when expired', () => {
    const activeSub: UserSubscriptionState = {
      planId: 'monthly_pro',
      planName: 'Monthly Pro',
      planAmount: 5000,
      rateWithTag: 2.5,
      rateWithoutTag: 4.0,
      purchasedAt: new Date(Date.now() - 86400_000).toISOString(),
      expiresAt: new Date(Date.now() + 29 * 86400_000).toISOString(),
      hasOrderAccess: true,
    };
    expect(isSubscriptionActive(activeSub)).toBe(true);
    expect(getUserJerseyRate(activeSub, true)).toBe(2.5);
    expect(getUserJerseyRate(activeSub, false)).toBe(4.0);

    const expiredSub: UserSubscriptionState = {
      ...activeSub,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    };
    expect(isSubscriptionActive(expiredSub)).toBe(false);
    expect(getUserJerseyRate(expiredSub, true)).toBe(DEFAULT_SPOT_RATE_WITH_TAG);
  });

  it('unlocks Order Portal only for owner, >=₹5,000 wallet balance, or >=₹5,000 active plan', () => {
    expect(canAccessOrderPortal({ email: 'fivenest.india@gmail.com', balance: 0 }, null)).toBe(true);
    expect(canAccessOrderPortal({ email: 'factory@test.in', balance: 2500 }, null)).toBe(false);
    expect(canAccessOrderPortal({ email: 'factory@test.in', balance: 5000 }, null)).toBe(true);
  });
});

describe('Monthly Factory Expense % Split & Individual Order Profit', () => {
  it('allocates each month factory overhead strictly across orders of that month by revenue share %', () => {
    const store = makeEmptyStore();
    store.customers = [
      {
        id: 'c1',
        name: 'Rahul',
        businessName: 'Apex Sports',
        phone: '9999999999',
        whatsapp: '9999999999',
        email: '',
        gstin: '',
        billingAddress: '',
        shippingAddress: '',
        state: 'Gujarat',
        customerType: 'wholesaler',
        openingBalance: 0,
        openingBalanceDate: '2026-12-01',
        notes: '',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    // Month 2026-12: two orders totaling ₹10,000 revenue (₹7,500 = 75%, ₹2,500 = 25%)
    store.manufacturerOrders = [
      {
        id: 'm1',
        orderNumber: 'MFG-1',
        customerId: 'c1',
        orderDate: '2026-12-05',
        deliveryDate: '2026-12-10',
        dueDate: '2026-12-15',
        priority: 'normal',
        status: 'confirmed',
        paymentStatus: 'unpaid',
        fabric: 'Dot Knit',
        collarType: 'V-Neck',
        totalQty: 25,
        fabricCost: 1500,
        stitchRatePerPc: 40, // 25 * 40 = 1000 stitching
        directCost: 0,
        itemsTotal: 7500,
        printingCharges: 0,
        packagingCharges: 0,
        additionalCharges: 0,
        discount: 0,
        gstPct: 5,
        gstAmount: 357.14,
        shipping: 0,
        roundOff: 0,
        grandTotal: 7500,
        totalPaid: 0,
        outstanding: 7500,
        notes: '',
        createdAt: '2026-12-05T00:00:00Z',
        updatedAt: '2026-12-05T00:00:00Z',
      },
      // Cancelled order in same month must be excluded from overhead split
      {
        id: 'm_cancelled',
        orderNumber: 'MFG-CANC',
        customerId: 'c1',
        orderDate: '2026-12-06',
        deliveryDate: '2026-12-10',
        dueDate: '2026-12-15',
        priority: 'normal',
        status: 'cancelled',
        paymentStatus: 'unpaid',
        fabric: 'Dot Knit',
        collarType: 'Round',
        totalQty: 10,
        fabricCost: 500,
        itemsTotal: 2000,
        printingCharges: 0,
        packagingCharges: 0,
        additionalCharges: 0,
        discount: 0,
        gstPct: 0,
        gstAmount: 0,
        shipping: 0,
        roundOff: 0,
        grandTotal: 2000,
        totalPaid: 0,
        outstanding: 2000,
        notes: '',
        createdAt: '2026-12-06T00:00:00Z',
        updatedAt: '2026-12-06T00:00:00Z',
      },
    ];

    store.printingOrders = [
      {
        id: 'p1',
        orderNumber: 'PRT-1',
        customerId: 'c1',
        serviceId: 'svc-1',
        date: '2026-12-08',
        requiredDate: '2026-12-09',
        deliveryDate: '2026-12-10',
        status: 'received',
        paymentStatus: 'unpaid',
        quantity: 50,
        appliedRate: 50,
        material: 'Paper',
        fabric: 'Polyester',
        color: 'Blue',
        printArea: 'Full',
        artworkFile: '',
        artworkApproved: true,
        specialInstructions: '',
        fabricCost: 400,
        stitchingCost: 100,
        directCost: 0,
        subtotal: 2500,
        additionalCharges: 0,
        discount: 0,
        gstPct: 5,
        gstAmount: 119.05,
        grandTotal: 2500,
        totalPaid: 0,
        outstanding: 2500,
        notes: '',
        createdAt: '2026-12-08T00:00:00Z',
      },
      // Different month (2026-11) order must NOT receive 2026-12 expenses
      {
        id: 'p_nov',
        orderNumber: 'PRT-NOV',
        customerId: 'c1',
        serviceId: 'svc-1',
        date: '2026-11-20',
        requiredDate: '2026-11-21',
        deliveryDate: '2026-11-22',
        status: 'delivered',
        paymentStatus: 'paid',
        quantity: 100,
        appliedRate: 50,
        material: 'Paper',
        fabric: 'Polyester',
        color: 'Red',
        printArea: 'Full',
        artworkFile: '',
        artworkApproved: true,
        specialInstructions: '',
        subtotal: 5000,
        additionalCharges: 0,
        discount: 0,
        gstPct: 0,
        gstAmount: 0,
        grandTotal: 5000,
        totalPaid: 5000,
        outstanding: 0,
        notes: '',
        createdAt: '2026-11-20T00:00:00Z',
      },
    ];

    // Total December Factory Expenses = ₹2,000 (Electricity ₹800 + Rent ₹1,200)
    store.factoryExpenses = [
      {
        id: 'e1',
        expenseNumber: 'EXP-1',
        title: 'Electricity',
        category: 'electricity',
        amount: 800,
        date: '2026-12-02',
        paymentMode: 'upi',
        createdAt: '2026-12-02T00:00:00Z',
      },
      {
        id: 'e2',
        expenseNumber: 'EXP-2',
        title: 'Unit Rent',
        category: 'rent',
        amount: 1200,
        date: '2026-12-10',
        paymentMode: 'bank',
        createdAt: '2026-12-10T00:00:00Z',
      },
    ];

    const { rows, monthBuckets } = computeOrderProfitBreakdown(store);
    expect(rows).toHaveLength(3);
    expect(monthBuckets['2026-12'].totalExpenses).toBe(2000);
    expect(monthBuckets['2026-12'].totalRevenue).toBe(10000);

    const mfg = rows.find((r) => r.id === 'm1')!;
    expect(mfg.factorySharePct).toBe(75);
    expect(mfg.allocatedFactoryExpense).toBe(1500); // 75% of 2000
    expect(mfg.stitchingCost).toBe(1000); // 25 * 40
    expect(mfg.totalDirectCost).toBe(2500); // 1500 fabric + 1000 stitching
    expect(mfg.totalCost).toBe(4000); // 2500 + 1500
    expect(mfg.netProfit).toBe(3500); // 7500 - 4000

    const prt = rows.find((r) => r.id === 'p1')!;
    expect(prt.factorySharePct).toBe(25);
    expect(prt.allocatedFactoryExpense).toBe(500); // 25% of 2000
    expect(prt.netProfit).toBe(1500); // 2500 - (500 direct + 500 allocated)

    const nov = rows.find((r) => r.id === 'p_nov')!;
    expect(nov.allocatedFactoryExpense).toBe(0);
    expect(nov.netProfit).toBe(5000);
  });
});

describe('Verified Export Hold & Automatic Incomplete-Export Refund', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    mockGetSession.mockResolvedValue({ data: { session: { access_token: 'jwt-test-token' } } });
    mockFetchUserWallet.mockResolvedValue({ name: 'Test User', balance: 100 });
    mockSupabaseFrom.mockReturnValue({
      insert: vi.fn().mockResolvedValue({ error: null }),
    });
  });

  it('registers hold on start and removes local hold upon 100% completion', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));

    localStorage.setItem('fivenest_active_user', JSON.stringify({ id: 'u1', email: 'u1@test.in', balance: 65 }));

    const hold = await startVerifiedExportSession({
      userId: 'u1',
      amount: 35,
      description: '10 jerseys',
      mode: 'studio',
      totalJobs: 1,
    });

    expect(hold.amount).toBe(35);
    expect(localStorage.getItem('fn_pending_export_holds_v1')).toContain(hold.exportSessionId);

    await checkpointVerifiedExportSession(hold, 20);
    expect(hold.completedAmount).toBe(20);

    await completeVerifiedExportSession(hold);
    expect(localStorage.getItem('fn_pending_export_holds_v1')).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('immediately refunds uncompleted export and syncs updated wallet balance to localStorage', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/refund')) {
        return new Response(
          JSON.stringify({ success: true, refundedAmount: 35, completedAmount: 0, newBalance: 100 }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    localStorage.setItem('fivenest_active_user', JSON.stringify({ id: 'u1', email: 'u1@test.in', balance: 65 }));

    const hold = await startVerifiedExportSession({
      userId: 'u1',
      amount: 35,
      description: '10 jerseys',
      mode: 'studio',
    });

    const res = await refundIncompleteExportSession(hold, 0, 'Chrome OOM at 60%');
    expect(res.success).toBe(true);
    expect(res.refundedAmount).toBe(35);
    expect(res.newBalance).toBe(100);
    expect(JSON.parse(localStorage.getItem('fivenest_active_user')!).balance).toBe(100);
    expect(localStorage.getItem('fn_pending_export_holds_v1')).toBeNull();
  });

  it('keeps local hold intact when refund request fails offline so crash recovery retries on reload', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 })) // start
      .mockRejectedValue(new Error('Network offline')); // refund attempts

    const hold = await startVerifiedExportSession({
      userId: 'u1',
      amount: 50,
      description: 'Batch job',
      mode: 'batch',
    });

    const res = await refundIncompleteExportSession(hold, 15, 'Disconnected');
    expect(res.success).toBe(false);
    expect(localStorage.getItem('fn_pending_export_holds_v1')).toContain(hold.exportSessionId);
  });

  it('recovers dead-tab holds after Chrome freeze/crash and restores wallet balance', async () => {
    localStorage.setItem('fivenest_active_user', JSON.stringify({ id: 'u1', email: 'u1@test.in', balance: 50 }));
    localStorage.setItem(
      'fn_pending_export_holds_v1',
      JSON.stringify([
        {
          exportSessionId: 'exp_crashed_999',
          userId: 'u1',
          tabInstanceId: 'tab_dead_previous_session',
          amount: 50,
          completedAmount: 0,
          description: 'Crashed 300 DPI TIFF export',
          mode: 'studio',
          totalJobs: 1,
          startedAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ])
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          totalRefunded: 50,
          recoveredRefunds: [{ exportSessionId: 'exp_crashed_999', refundedAmount: 50, description: 'Crashed 300 DPI TIFF export' }],
          newBalance: 100,
        }),
        { status: 200 }
      )
    );

    const rec = await recoverCrashedExportSessions('u1');
    expect(rec.totalRefunded).toBe(50);
    expect(rec.newBalance).toBe(100);
    expect(JSON.parse(localStorage.getItem('fivenest_active_user')!).balance).toBe(100);
    expect(localStorage.getItem('fn_pending_export_holds_v1')).toBeNull();
  });
});

describe('Size Grading Preset Persistence & Merge', () => {
  it('preserves newly saved local presets when an older cloud snapshot arrives and respects explicit deletions', () => {
    const oldCloud: SizeEditorData = {
      sizeDB: defaultSizes,
      savedPresets: { OldFit: defaultSizes },
      activePreset: 'Default Size',
      ageMap: DEFAULT_SIZE_AGE_MAP,
      collarSizes: DEFAULT_COLLAR_EXPORT_SIZES,
      updatedAt: '2026-12-30T10:00:00.000Z',
    };

    const newerLocal: Partial<SizeEditorData> = {
      sizeDB: defaultSizes,
      savedPresets: { OldFit: defaultSizes, FootballSlim: defaultSizes },
      activePreset: 'FootballSlim',
      ageMap: DEFAULT_SIZE_AGE_MAP,
      collarSizes: DEFAULT_COLLAR_EXPORT_SIZES,
      updatedAt: '2026-12-31T10:00:00.000Z',
    };

    const merged = mergeSizesData(newerLocal, oldCloud)!;
    expect(Object.keys(merged.savedPresets)).toContain('FootballSlim');
    expect(Object.keys(merged.savedPresets)).toContain('OldFit');
    expect(merged.activePreset).toBe('FootballSlim');

    // Explicit deletion newer than cloud timestamp stays deleted
    const afterDelete: Partial<SizeEditorData> = {
      ...newerLocal,
      savedPresets: { FootballSlim: defaultSizes },
      deletedPresets: { OldFit: '2026-12-31T10:05:00.000Z' },
      updatedAt: '2026-12-31T10:05:00.000Z',
    };
    const mergedAfterDelete = mergeSizesData(afterDelete, oldCloud)!;
    expect(Object.keys(mergedAfterDelete.savedPresets)).toEqual(['FootballSlim']);
  });

  it('isolates last selected size preset default strictly per User ID across account switches', () => {
    localStorage.clear();

    const slimFit = JSON.parse(JSON.stringify(defaultSizes));
    slimFit['40'].front.w = 23.5;

    // Sign in User A and set FootballSlim as User A's active default
    switchActiveUserSizesCache('user-a-111');
    syncToLocalStorage({
      sizeDB: slimFit,
      savedPresets: { FootballSlim: slimFit },
      activePreset: 'FootballSlim',
      ageMap: DEFAULT_SIZE_AGE_MAP,
      collarSizes: DEFAULT_COLLAR_EXPORT_SIZES,
      updatedAt: '2026-12-31T12:00:00.000Z',
    }, 'user-a-111');

    // Switch browser session to User B -> clean Default Size, zero leakage from User A
    const userBInitial = switchActiveUserSizesCache('user-b-222');
    expect(userBInitial.activePreset).toBe('Default Size');
    expect(Object.keys(userBInitial.savedPresets)).toEqual([]);
    expect(userBInitial.sizeDB['40'].front.w).toBe(defaultSizes['40'].front.w);
    expect(localStorage.getItem('fivenest_active_size_preset')).toBe('Default Size');

    // Save a different default preset for User B
    const boxyFit = JSON.parse(JSON.stringify(defaultSizes));
    boxyFit['40'].front.w = 25;
    syncToLocalStorage({
      sizeDB: boxyFit,
      savedPresets: { BoxyCut: boxyFit },
      activePreset: 'BoxyCut',
      ageMap: DEFAULT_SIZE_AGE_MAP,
      collarSizes: DEFAULT_COLLAR_EXPORT_SIZES,
      updatedAt: '2026-12-31T12:05:00.000Z',
    }, 'user-b-222');

    // Switch back to User A -> User A's last selected FootballSlim & 23.5" immediately become default again
    const restoredA = switchActiveUserSizesCache('user-a-111');
    expect(restoredA.activePreset).toBe('FootballSlim');
    expect(restoredA.sizeDB['40'].front.w).toBe(23.5);
    expect(Object.keys(restoredA.savedPresets)).toEqual(['FootballSlim']);
    expect(localStorage.getItem('fivenest_active_size_preset')).toBe('FootballSlim');

    // User B snapshot remains independently intact
    const snapB = getLocalSizesDataSnapshot('user-b-222')!;
    expect(snapB.activePreset).toBe('BoxyCut');
    expect(snapB.sizeDB!['40'].front.w).toBe(25);
  });
});

describe('PC Font Sanitizer (OS/2 ASCII order, cmap rangeShift, post 3.0)', () => {
  it('sorts OS/2 before cmap in strict ASCII order, repairs cmap Format 4 rangeShift, and fixes head checkSumAdjustment', () => {
    // Build a minimal SFNT buffer with 'cmap' (bad rangeShift=0), 'head' (54 bytes), 'OS/2' (4 bytes), 'post' (36 bytes format 2.0) + 12 trailing garbage bytes
    const cmap = new Uint8Array(28);
    const cv = new DataView(cmap.buffer);
    cv.setUint16(0, 0); // version
    cv.setUint16(2, 1); // numTables
    cv.setUint16(4, 3); // platformID
    cv.setUint16(6, 1); // encodingID
    cv.setUint32(8, 12); // offset to format 4 subtable
    cv.setUint16(12, 4); // format 4
    cv.setUint16(14, 16); // length
    cv.setUint16(16, 0); // language
    cv.setUint16(18, 44); // segCountX2 (22 segments)
    cv.setUint16(20, 32); // searchRange
    cv.setUint16(22, 4); // entrySelector
    cv.setUint16(24, 0); // malformed rangeShift=0 (should become 12)

    const head = new Uint8Array(54);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x00010000);
    hv.setUint32(12, 0x5f0f3cf5); // magicNumber
    hv.setUint16(18, 1000); // unitsPerEm

    const os2 = new Uint8Array([0x00, 0x01, 0x01, 0x90]);
    const post = new Uint8Array(36);
    new DataView(post.buffer).setUint32(0, 0x00020000);

    const inputTables = [
      { tag: 'cmap', data: cmap },
      { tag: 'head', data: head },
      { tag: 'OS/2', data: os2 },
      { tag: 'post', data: post },
    ];
    let offset = 12 + inputTables.length * 16;
    const raw = new Uint8Array(offset + 28 + 56 + 4 + 36 + 12); // includes +12 trailing garbage
    const rv = new DataView(raw.buffer);
    rv.setUint32(0, 0x00010000);
    rv.setUint16(4, inputTables.length);
    inputTables.forEach((t, i) => {
      const d = 12 + i * 16;
      for (let c = 0; c < 4; c++) raw[d + c] = t.tag.charCodeAt(c);
      rv.setUint32(d + 8, offset);
      rv.setUint32(d + 12, t.data.length);
      raw.set(t.data, offset);
      offset = (offset + t.data.length + 3) & ~3;
    });

    const rebuilt = cleanRebuildFont(raw.buffer, { postFormat3: true, dropKern: true });
    const out = new Uint8Array(rebuilt);
    const ov = new DataView(rebuilt);

    // Must trim trailing garbage and align cleanly
    expect(rebuilt.byteLength).toBe(12 + 4 * 16 + 28 + 56 + 4 + 32);

    // Strict ASCII binary directory order: OS/2 MUST come before cmap!
    const outTags: string[] = [];
    const tableOffsets: Record<string, { offset: number; length: number; checkSum: number }> = {};
    for (let i = 0; i < 4; i++) {
      const d = 12 + i * 16;
      const tag = String.fromCharCode(out[d], out[d + 1], out[d + 2], out[d + 3]);
      outTags.push(tag);
      tableOffsets[tag] = {
        checkSum: ov.getUint32(d + 4),
        offset: ov.getUint32(d + 8),
        length: ov.getUint32(d + 12),
      };
    }
    expect(outTags).toEqual(['OS/2', 'cmap', 'head', 'post']);

    // Repaired cmap format 4 rangeShift MUST be segCountX2 - searchRange = 12
    expect(ov.getUint16(tableOffsets['cmap'].offset + 12 + 12)).toBe(12);
    // Repaired post MUST be format 3.0 (32 bytes)
    expect(ov.getUint32(tableOffsets['post'].offset)).toBe(0x00030000);
    expect(tableOffsets['post'].length).toBe(32);

    // Whole-font checksum MUST equal 0xB1B0AFBA
    let totalSum = 0;
    for (let i = 0; i < out.length; i += 4) {
      totalSum = (totalSum + ov.getUint32(i)) >>> 0;
    }
    expect(totalSum).toBe(0xb1b0afba);

    // MIME & DataURL format
    expect(detectFontMimeType(out)).toBe('font/ttf');
    expect(arrayBufferToDataUrl(out).startsWith('data:font/ttf;base64,')).toBe(true);
  });

  it('preserves Shree-Lipi case & Khand Devanagari shaping without uppercase corruption or letter-spacing splits', () => {
    // 1. Legacy Shree-Lipi text 'öX\\' must never be uppercased ('ö' -> 'Ö' corrupts 'ह' into 'द्र')
    expect(resolveCanvasDisplayText('öX\\', 'uppercase', 'SHREE-DEV7-2317')).toBe('öX\\');
    expect(resolveCanvasDisplayText('amO', 'uppercase', 'SHREE-DEV7-4677')).toBe('amO');
    expect(resolveCanvasDisplayText('öX\\', 'uppercase', 'CustomUserFont')).toBe('öX\\');

    // 2. Unicode Devanagari preserves shaping; English Latin still uppercases cleanly
    expect(resolveCanvasDisplayText('हृदय', 'uppercase', 'Khand-Bold')).toBe('हृदय');
    expect(resolveCanvasDisplayText('Virat', 'uppercase', 'OldSport02AthleticNcv-E0gj')).toBe('VIRAT');
    expect(resolveCanvasDisplayText('Virat', 'uppercase', 'Khand-Bold')).toBe('VIRAT');

    // 3. Single shaped run guard prevents letter-spacing from splitting Devanagari/Shree-Lipi glyphs
    expect(shouldPreserveShapedTextRun('öX\\', 'SHREE-DEV7-2317')).toBe(true);
    expect(shouldPreserveShapedTextRun('amO', 'SHREE-DEV7-2317')).toBe(true);
    expect(shouldPreserveShapedTextRun('हृदय', 'Khand-Bold')).toBe(true);
    expect(shouldPreserveShapedTextRun('VIRAT', 'OldSport02AthleticNcv-E0gj')).toBe(false);
    expect(shouldPreserveShapedTextRun('VIRAT', 'Khand-Bold')).toBe(false);

    // 4. Grapheme clustering keeps combining vowel signs (matras) attached to base consonant
    expect(splitCanvasGraphemes('हृदय')).toEqual(['हृ', 'द', 'य']);
  });
});
