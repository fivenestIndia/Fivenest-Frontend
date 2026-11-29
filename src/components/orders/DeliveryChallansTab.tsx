import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus, FileText, CheckSquare, Square, Trash2, Printer, ArrowRight, X, CheckCircle2
} from 'lucide-react';
import {
  useOrderStore, DeliveryChallan, DeliveryChallanItem, PrintingGood, PrintingOrder,
  getEffectiveGoodPrice, fmt
} from '../../hooks/useOrderStore';

const cn = (...c: (string | undefined | boolean)[]) => c.filter(Boolean).join(' ');
const uid = () => Math.random().toString(36).slice(2, 9);
const today = () => new Date().toISOString().slice(0, 10);

interface Props {
  store: ReturnType<typeof useOrderStore>;
  onConverted?: (createdOrder: PrintingOrder) => void;
}

export default function DeliveryChallansTab({ store, onConverted }: Props) {
  const challans = store.state.deliveryChallans || [];
  const activeGoods = (store.state.printingGoods || []).filter(g => g.active);

  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'invoiced'>('open');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [consolidateGst, setConsolidateGst] = useState<number>(12);
  const [consolidateTaxMode, setConsolidateTaxMode] = useState<'auto' | 'intra' | 'inter'>('auto');
  const [showNewDrawer, setShowNewDrawer] = useState(false);

  // New Challan form
  const [dcCustomerId, setDcCustomerId] = useState('');
  const [dcDate, setDcDate] = useState(today());
  const [dcLotName, setDcLotName] = useState('');
  const [dcNotes, setDcNotes] = useState('');
  const [dcItems, setDcItems] = useState<DeliveryChallanItem[]>([]);
  const [dcError, setDcError] = useState('');

  const filtered = useMemo(() => {
    return challans.filter(dc => {
      if (customerFilter !== 'all' && dc.customerId !== customerFilter) return false;
      if (statusFilter !== 'all' && dc.status !== statusFilter) return false;
      return true;
    });
  }, [challans, customerFilter, statusFilter]);

  const selectedChallans = useMemo(
    () => challans.filter(dc => selectedIds.has(dc.id) && dc.status === 'open'),
    [challans, selectedIds]
  );

  const canConsolidate = useMemo(() => {
    if (selectedChallans.length === 0) return false;
    const custIds = new Set(selectedChallans.map(c => c.customerId));
    return custIds.size === 1;
  }, [selectedChallans]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const addGoodToChallan = (g: PrintingGood) => {
    const eff = getEffectiveGoodPrice(g, dcCustomerId);
    setDcItems(prev => {
      const existing = prev.find(i => i.goodId === g.id);
      if (existing) {
        return prev.map(i => i.goodId === g.id ? { ...i, qty: i.qty + 1 } : i);
      }
      return [...prev, { id: `dci-${uid()}`, goodId: g.id, name: g.name, unit: g.unit || 'pc', qty: 1, rate: eff.price }];
    });
  };

  const handleSaveChallan = () => {
    const valid = dcItems.filter(i => i.name.trim() && i.qty > 0);
    if (!dcCustomerId) { setDcError('Select a customer first'); return; }
    if (valid.length === 0) { setDcError('Add at least 1 item with quantity > 0'); return; }
    const totalQty = valid.reduce((s, i) => s + i.qty, 0);
    const estimatedAmount = valid.reduce((s, i) => s + i.qty * i.rate, 0);

    store.dispatch({
      type: 'ADD_DELIVERY_CHALLAN',
      payload: {
        customerId: dcCustomerId,
        date: dcDate,
        lotName: dcLotName.trim() || `Lot ${dcDate}`,
        items: valid,
        totalQty,
        estimatedAmount,
        status: 'open',
        notes: dcNotes.trim(),
      },
    });
    setShowNewDrawer(false);
    setDcItems([]);
    setDcLotName('');
    setDcNotes('');
    setDcError('');
  };

  const handleConsolidate = () => {
    if (!canConsolidate) return;
    const prevCount = store.state.printingOrders.length;
    store.dispatch({
      type: 'CONVERT_CHALLANS_TO_PRINTING_ORDER',
      payload: {
        challanIds: Array.from(selectedIds),
        gstPct: consolidateGst,
        taxMode: consolidateTaxMode,
        sacCode: '998821',
      },
    });
    setSelectedIds(new Set());
    if (onConverted) {
      setTimeout(() => {
        const newest = store.state.printingOrders[prevCount] || store.state.printingOrders[store.state.printingOrders.length - 1];
        if (newest) onConverted(newest);
      }, 60);
    }
  };

  const printChallanSlip = (dc: DeliveryChallan) => {
    const cust = store.state.customers.find(c => c.id === dc.customerId);
    const w = window.open('', '_blank', 'width=420,height=640');
    if (!w) return;
    const rowsHtml = dc.items
      .map(i => `<tr><td style="padding:4px 0;">${i.name}</td><td style="text-align:center;">${i.qty} ${i.unit}</td><td style="text-align:right;">₹${(i.qty * i.rate).toFixed(0)}</td></tr>`)
      .join('');
    w.document.write(`
      <html><head><title>${dc.challanNumber}</title></head>
      <body style="font-family:monospace;padding:16px;max-width:340px;margin:auto;">
        <h3 style="margin:0;">DELIVERY CHALLAN</h3>
        <p style="margin:4px 0;font-size:12px;"><strong>${dc.challanNumber}</strong> • ${dc.date}</p>
        <p style="margin:4px 0;font-size:12px;">Party: <strong>${cust?.businessName || cust?.name || 'Client'}</strong></p>
        <p style="margin:4px 0;font-size:12px;">Lot: ${dc.lotName}</p>
        <hr/>
        <table style="width:100%;font-size:12px;border-collapse:collapse;">
          <thead><tr style="border-bottom:1px dashed #333;"><th style="text-align:left;">Item</th><th>Qty</th><th style="text-align:right;">Est ₹</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <hr/>
        <p style="font-size:12px;display:flex;justify-content:space-between;"><span>Total Qty: <strong>${dc.totalQty}</strong></span><span>Est: <strong>₹${dc.estimatedAmount.toLocaleString('en-IN')}</strong></span></p>
        ${dc.notes ? `<p style="font-size:11px;color:#555;">Notes: ${dc.notes}</p>` : ''}
        <p style="margin-top:28px;font-size:11px;">Receiver Sign: _____________________</p>
        <script>window.print();</script>
      </body></html>
    `);
    w.document.close();
  };

  return (
    <div className="space-y-4">
      {/* Header Controls & Filter */}
      <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={customerFilter}
            onChange={e => { setCustomerFilter(e.target.value); setSelectedIds(new Set()); }}
            className="px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs font-semibold bg-[#FAF8F5]"
          >
            <option value="all">All Customers</option>
            {store.state.customers.map(c => (
              <option key={c.id} value={c.id}>{c.businessName || c.name}</option>
            ))}
          </select>
          <div className="flex bg-[#FAF8F5] border border-[#E8E4DE] rounded-xl p-0.5">
            {(['open', 'invoiced', 'all'] as const).map(st => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={cn(
                  'px-3 py-1 rounded-lg text-xs font-bold capitalize',
                  statusFilter === st ? 'bg-white shadow-2xs text-[#171717]' : 'text-[#71717A]'
                )}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowNewDrawer(true)}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E4572E] text-white text-xs font-bold hover:bg-[#D4431B]"
        >
          <Plus size={14} /> New Delivery Challan
        </button>
      </div>

      {/* Consolidation Bar when challans checked */}
      {selectedChallans.length > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-blue-900">
            <span>{selectedChallans.length} challan(s) selected · </span>
            <span>{selectedChallans.reduce((s, c) => s + c.totalQty, 0)} pcs · </span>
            <span>Est. {fmt(selectedChallans.reduce((s, c) => s + c.estimatedAmount, 0))}</span>
            {!canConsolidate && (
              <span className="ml-2 text-red-600 font-black">
                (Select challans belonging to the SAME customer to merge into 1 GST Invoice)
              </span>
            )}
          </div>
          {canConsolidate && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={consolidateGst}
                onChange={e => setConsolidateGst(Number(e.target.value))}
                className="px-2 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-bold"
              >
                {[0, 5, 12, 18].map(g => <option key={g} value={g}>{g}% GST</option>)}
              </select>
              <select
                value={consolidateTaxMode}
                onChange={e => setConsolidateTaxMode(e.target.value as 'auto' | 'intra' | 'inter')}
                className="px-2 py-1.5 rounded-lg border border-blue-200 bg-white text-xs font-bold"
              >
                <option value="auto">Auto Tax Split</option>
                <option value="intra">CGST + SGST</option>
                <option value="inter">IGST</option>
              </select>
              <button
                type="button"
                onClick={handleConsolidate}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-black hover:bg-blue-700 shadow-sm"
              >
                <CheckCircle2 size={14} /> Convert to 1 Tax Invoice <ArrowRight size={13} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Challans List */}
      {filtered.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-[#E8E4DE] rounded-2xl bg-white">
          <FileText size={38} className="mx-auto text-[#D8D5CF] mb-3" />
          <p className="font-semibold text-[#52525B]">No Delivery Challans Found</p>
          <p className="text-xs text-[#71717A] mt-1">
            Issue quick daily Delivery Challans per printing lot, then merge them into 1 monthly GST invoice.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#FAF8F5] border-b border-[#E8E4DE] text-xs text-[#71717A] uppercase">
                <th className="w-10 px-4 py-3 text-left"></th>
                <th className="px-4 py-3 text-left">Challan #</th>
                <th className="px-4 py-3 text-left">Customer</th>
                <th className="px-4 py-3 text-left">Lot / Particulars</th>
                <th className="px-4 py-3 text-left">Date</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3 text-right">Est. Value</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(dc => {
                const cust = store.state.customers.find(c => c.id === dc.customerId);
                const checked = selectedIds.has(dc.id);
                return (
                  <tr key={dc.id} className={cn('border-t border-[#E8E4DE]', checked ? 'bg-blue-50/50' : 'hover:bg-[#FAF8F5]')}>
                    <td className="px-4 py-3">
                      {dc.status === 'open' && (
                        <button type="button" onClick={() => toggleSelect(dc.id)} className="text-[#71717A] hover:text-blue-600">
                          {checked ? <CheckSquare size={16} className="text-blue-600" /> : <Square size={16} />}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-xs text-[#171717]">{dc.challanNumber}</td>
                    <td className="px-4 py-3 font-semibold">{cust?.businessName || cust?.name || '—'}</td>
                    <td className="px-4 py-3 text-xs text-[#52525B]">
                      <span className="font-bold text-[#171717] block">{dc.lotName}</span>
                      <span>{dc.items.map(i => `${i.name} (${i.qty})`).join(', ')}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#71717A]">{dc.date}</td>
                    <td className="px-4 py-3 text-right font-bold">{dc.totalQty}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold">{fmt(dc.estimatedAmount)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-bold border uppercase',
                        dc.status === 'open'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      )}>
                        {dc.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => printChallanSlip(dc)}
                          title="Print 80mm Delivery Challan Slip"
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-700"
                        >
                          <Printer size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(`Delete ${dc.challanNumber}?`)) {
                              store.dispatch({ type: 'DELETE_DELIVERY_CHALLAN', payload: dc.id });
                            }
                          }}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-500"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* New Delivery Challan Drawer */}
      <AnimatePresence>
        {showNewDrawer && (
          <>
            <div className="fixed inset-0 z-40 bg-black/35 backdrop-blur-sm" onClick={() => setShowNewDrawer(false)} />
            <motion.div
              initial={{ x: 520 }}
              animate={{ x: 0 }}
              exit={{ x: 520 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-[520px] bg-white shadow-2xl z-50 flex flex-col"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8E4DE] bg-[#FAF8F5]">
                <div>
                  <h3 className="text-base font-black text-[#171717]">New Delivery Challan (Lot Dispatch)</h3>
                  <p className="text-xs text-[#71717A]">Track daily printing lots & combine into 1 Tax Invoice later</p>
                </div>
                <button type="button" onClick={() => setShowNewDrawer(false)} className="p-2 rounded-xl hover:bg-[#EFECE6]">
                  <X size={18} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Customer *</label>
                    <select
                      value={dcCustomerId}
                      onChange={e => setDcCustomerId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white"
                    >
                      <option value="">Select party...</option>
                      {store.state.customers.map(c => (
                        <option key={c.id} value={c.id}>{c.businessName || c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Date</label>
                    <input
                      type="date"
                      value={dcDate}
                      onChange={e => setDcDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#52525B] block mb-1">Lot / Batch Name</label>
                  <input
                    value={dcLotName}
                    onChange={e => setDcLotName(e.target.value)}
                    placeholder="e.g. Royal Striker Team Lot-2"
                    className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs"
                  />
                </div>
                <div className="p-3 bg-[#FAF8F5] border border-[#E8E4DE] rounded-xl space-y-2">
                  <p className="text-[11px] font-black uppercase tracking-wider text-[#52525B]">Tap Goods to Add to Challan</p>
                  <div className="flex flex-wrap gap-1.5">
                    {activeGoods.map(g => {
                      const eff = getEffectiveGoodPrice(g, dcCustomerId);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => addGoodToChallan(g)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-[#E8E4DE] hover:border-[#E4572E] text-xs font-bold"
                        >
                          + {g.name} (₹{eff.price})
                        </button>
                      );
                    })}
                  </div>
                </div>
                {dcItems.length > 0 && (
                  <div className="border border-[#E8E4DE] rounded-xl divide-y divide-[#F0EDE8]">
                    {dcItems.map(item => (
                      <div key={item.id} className="p-2.5 grid grid-cols-12 gap-2 items-center text-xs">
                        <input
                          value={item.name}
                          onChange={e => setDcItems(prev => prev.map(x => x.id === item.id ? { ...x, name: e.target.value } : x))}
                          className="col-span-5 px-2 py-1 border border-[#E8E4DE] rounded-lg font-semibold"
                        />
                        <input
                          type="number"
                          min="1"
                          value={item.qty}
                          onChange={e => setDcItems(prev => prev.map(x => x.id === item.id ? { ...x, qty: parseInt(e.target.value) || 0 } : x))}
                          className="col-span-3 px-2 py-1 border border-[#E8E4DE] rounded-lg text-center font-bold"
                        />
                        <input
                          type="number"
                          min="0"
                          value={item.rate}
                          onChange={e => setDcItems(prev => prev.map(x => x.id === item.id ? { ...x, rate: parseFloat(e.target.value) || 0 } : x))}
                          className="col-span-3 px-2 py-1 border border-[#E8E4DE] rounded-lg text-right font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => setDcItems(prev => prev.filter(x => x.id !== item.id))}
                          className="col-span-1 text-red-500 flex justify-center"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <input
                  value={dcNotes}
                  onChange={e => setDcNotes(e.target.value)}
                  placeholder="Vehicle / Receiver notes..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs"
                />
                {dcError && <p className="text-xs font-bold text-red-600">{dcError}</p>}
              </div>
              <div className="px-6 py-4 border-t border-[#E8E4DE] flex justify-end gap-2 bg-white">
                <button type="button" onClick={() => setShowNewDrawer(false)} className="px-4 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold">
                  Cancel
                </button>
                <button type="button" onClick={handleSaveChallan} className="px-5 py-2 rounded-xl bg-[#E4572E] text-white text-xs font-black hover:bg-[#D4431B]">
                  Save Challan
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
