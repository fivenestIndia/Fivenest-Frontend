import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus, FileText, Trash2, MessageSquare, ArrowRight, X, CheckCircle2, Edit3
} from 'lucide-react';
import {
  useOrderStore, Quotation, BusinessType, OrderItem, STATUS_COLORS, STATUS_LABELS, fmt
} from '../../hooks/useOrderStore';
import { getCompanyProfile } from '../../lib/companyProfile';

const cn = (...c: (string | undefined | boolean)[]) => c.filter(Boolean).join(' ');
const uid = () => Math.random().toString(36).slice(2, 9);
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => {
  const dt = new Date(d);
  dt.setDate(dt.getDate() + n);
  return dt.toISOString().slice(0, 10);
};

interface Props {
  store: ReturnType<typeof useOrderStore>;
  onConvertQuotation: (quo: Quotation) => void;
}

export default function QuotationsView({ store, onConvertQuotation }: Props) {
  const quotations = store.state.quotations || [];
  const [showDrawer, setShowDrawer] = useState(false);
  const [editQuo, setEditQuo] = useState<Quotation | null>(null);

  // Drawer form states
  const [customerId, setCustomerId] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>('printing');
  const [date, setDate] = useState(today());
  const [validUntil, setValidUntil] = useState(addDays(today(), 15));
  const [gstPct, setGstPct] = useState<number>(12);
  const [discount, setDiscount] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<OrderItem[]>([
    { id: uid(), product: 'Sublimation Jersey / Print', category: 'Sublimation', sku: '', sizes: {}, totalQty: 30, rate: 60, discount: 0, taxPct: 12, amount: 1800 },
  ]);
  const [err, setErr] = useState('');

  const openNew = () => {
    setEditQuo(null);
    setCustomerId(store.state.customers[0]?.id || '');
    setBusinessType('printing');
    setDate(today());
    setValidUntil(addDays(today(), 15));
    setGstPct(12);
    setDiscount(0);
    setNotes('');
    setItems([
      { id: uid(), product: 'Front & Back Sublimation Print', category: 'Sublimation', sku: '', sizes: {}, totalQty: 30, rate: 60, discount: 0, taxPct: 12, amount: 1800 },
    ]);
    setErr('');
    setShowDrawer(true);
  };

  const openEdit = (q: Quotation) => {
    setEditQuo(q);
    setCustomerId(q.customerId);
    setBusinessType(q.businessType);
    setDate(q.date);
    setValidUntil(q.validUntil);
    setGstPct(q.gstPct);
    setDiscount(q.discount);
    setNotes(q.notes || '');
    setItems(q.items.length > 0 ? q.items : [{ id: uid(), product: '', category: '', sku: '', sizes: {}, totalQty: 1, rate: 0, discount: 0, taxPct: 0, amount: 0 }]);
    setErr('');
    setShowDrawer(true);
  };

  const subtotal = items.reduce((s, i) => s + (Number(i.totalQty) || 0) * (Number(i.rate) || 0), 0);
  const taxable = Math.max(0, subtotal - discount);
  const gstAmount = Number(((taxable * gstPct) / 100).toFixed(2));
  const grandTotal = Number((taxable + gstAmount).toFixed(2));

  const handleSave = () => {
    if (!customerId) { setErr('Select a customer'); return; }
    const cleanItems = items
      .filter(i => i.product.trim() && i.totalQty > 0)
      .map(i => ({ ...i, amount: (Number(i.totalQty) || 0) * (Number(i.rate) || 0) }));
    if (cleanItems.length === 0) { setErr('Add at least 1 line item'); return; }

    if (editQuo) {
      store.dispatch({
        type: 'UPDATE_QUOTATION',
        payload: {
          ...editQuo,
          customerId,
          businessType,
          date,
          validUntil,
          items: cleanItems,
          discount,
          gstPct,
          gstAmount,
          grandTotal,
          notes,
        },
      });
    } else {
      store.dispatch({
        type: 'ADD_QUOTATION',
        payload: {
          customerId,
          date,
          validUntil,
          businessType,
          items: cleanItems,
          discount,
          gstPct,
          gstAmount,
          grandTotal,
          status: 'sent',
          convertedToOrderId: '',
          notes,
          terms: getCompanyProfile().terms,
        },
      });
    }
    setShowDrawer(false);
  };

  const shareWhatsAppQuote = (q: Quotation) => {
    const cust = store.state.customers.find(c => c.id === q.customerId);
    const company = getCompanyProfile();
    const lines = q.items.map(i => `• ${i.product}: ${i.totalQty} × ₹${i.rate} = ${fmt(i.amount)}`).join('\n');
    const msg =
      `*${company.companyName} — QUOTATION ${q.quotationNumber}*\n` +
      `Party: *${cust?.businessName || cust?.name || 'Client'}*\n` +
      `Valid Until: ${q.validUntil}\n\n` +
      `${lines}\n\n` +
      (q.gstAmount > 0 ? `GST (${q.gstPct}%): ${fmt(q.gstAmount)}\n` : '') +
      `*Estimated Total: ${fmt(q.grandTotal)}*\n\n` +
      `Reply to confirm and start production!`;
    const cleanPhone = (cust?.whatsapp || cust?.phone || '').replace(/[^0-9]/g, '');
    const target = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    window.open(target ? `https://wa.me/${target}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
  };

  const handleConvert = (q: Quotation) => {
    store.dispatch({
      type: 'UPDATE_QUOTATION',
      payload: { ...q, status: 'converted' },
    });
    onConvertQuotation(q);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-[#171717]">Quotations & Estimates</h2>
          <p className="text-xs text-[#71717A] mt-0.5">
            Send WhatsApp estimates and convert approved quotes into Manufacturing or Printing bills in 1 click.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#E4572E] text-white text-sm font-bold hover:bg-[#D4431B] shadow-sm"
        >
          <Plus size={16} /> New Quotation
        </button>
      </div>

      {quotations.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-[#E8E4DE] rounded-2xl bg-white">
          <FileText size={40} className="mx-auto text-[#D8D5CF] mb-3" />
          <p className="font-semibold text-[#52525B]">No Quotations Yet</p>
          <p className="text-xs text-[#71717A] mt-1">Create fast estimates for clubs or wholesale buyers and convert them on approval.</p>
          <button
            type="button"
            onClick={openNew}
            className="mt-4 px-4 py-2 rounded-xl bg-[#E4572E] text-white text-xs font-bold"
          >
            + Create First Quotation
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-[#FAF8F5] border-b border-[#E8E4DE] text-xs uppercase text-[#71717A]">
                <th className="px-4 py-3 text-left">Quote #</th>
                <th className="px-4 py-3 text-left">Customer</th>
                <th className="px-4 py-3 text-left">Department</th>
                <th className="px-4 py-3 text-left">Items Summary</th>
                <th className="px-4 py-3 text-left">Valid Until</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {quotations.map(q => {
                const cust = store.state.customers.find(c => c.id === q.customerId);
                return (
                  <tr key={q.id} className="border-t border-[#E8E4DE] hover:bg-[#FAF8F5]">
                    <td className="px-4 py-3 font-mono font-bold text-xs text-[#E4572E]">{q.quotationNumber}</td>
                    <td className="px-4 py-3 font-bold text-[#171717]">{cust?.businessName || cust?.name || '—'}</td>
                    <td className="px-4 py-3 capitalize text-xs font-semibold text-[#52525B]">{q.businessType}</td>
                    <td className="px-4 py-3 text-xs text-[#52525B]">
                      {q.items.map(i => `${i.product} (${i.totalQty})`).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-xs text-[#71717A]">{q.validUntil}</td>
                    <td className="px-4 py-3 text-right font-mono font-black text-[#171717]">{fmt(q.grandTotal)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-bold border', STATUS_COLORS[q.status])}>
                        {STATUS_LABELS[q.status] || q.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {q.status !== 'converted' && (
                          <button
                            type="button"
                            onClick={() => handleConvert(q)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold hover:bg-emerald-100"
                            title="Convert to Order / Bill"
                          >
                            <CheckCircle2 size={12} /> Convert <ArrowRight size={11} />
                          </button>
                        )}
                        <button type="button" onClick={() => shareWhatsAppQuote(q)} className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-600" title="Share Estimate on WhatsApp">
                          <MessageSquare size={14} />
                        </button>
                        <button type="button" onClick={() => openEdit(q)} className="p-1.5 rounded-lg hover:bg-blue-50 text-blue-600" title="Edit">
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => { if (confirm(`Delete ${q.quotationNumber}?`)) store.dispatch({ type: 'DELETE_QUOTATION', payload: q.id }); }}
                          className="p-1.5 rounded-lg hover:bg-red-50 text-red-500"
                          title="Delete"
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

      <AnimatePresence>
        {showDrawer && (
          <>
            <div className="fixed inset-0 z-40 bg-black/35 backdrop-blur-sm" onClick={() => setShowDrawer(false)} />
            <motion.div
              initial={{ x: 540 }}
              animate={{ x: 0 }}
              exit={{ x: 540 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-[540px] bg-white shadow-2xl z-50 flex flex-col"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-[#E8E4DE] bg-[#FAF8F5]">
                <h3 className="text-base font-black text-[#171717]">
                  {editQuo ? `Edit ${editQuo.quotationNumber}` : 'Create Quotation / Estimate'}
                </h3>
                <button type="button" onClick={() => setShowDrawer(false)} className="p-2 rounded-xl hover:bg-[#EFECE6]">
                  <X size={18} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Customer *</label>
                    <select value={customerId} onChange={e => setCustomerId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white">
                      <option value="">Select customer...</option>
                      {store.state.customers.map(c => (
                        <option key={c.id} value={c.id}>{c.businessName || c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Department</label>
                    <select value={businessType} onChange={e => setBusinessType(e.target.value as BusinessType)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white">
                      <option value="printing">Printing Owner</option>
                      <option value="manufacturer">Manufacturer</option>
                      <option value="designer">Designer</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Date</label>
                    <input type="date" value={date} onChange={e => setDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs" />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-[#52525B] block mb-1">Valid Until</label>
                    <input type="date" value={validUntil} onChange={e => setValidUntil(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs" />
                  </div>
                </div>

                <div className="border border-[#E8E4DE] rounded-xl overflow-hidden">
                  <div className="bg-[#FAF8F5] px-3 py-2 flex items-center justify-between text-xs font-bold border-b border-[#E8E4DE]">
                    <span>Items</span>
                    <button
                      type="button"
                      onClick={() => setItems(prev => [...prev, { id: uid(), product: '', category: 'Sublimation', sku: '', sizes: {}, totalQty: 1, rate: 0, discount: 0, taxPct: gstPct, amount: 0 }])}
                      className="text-[#E4572E] font-bold flex items-center gap-1"
                    >
                      <Plus size={12} /> Add Line
                    </button>
                  </div>
                  <div className="divide-y divide-[#F0EDE8]">
                    {items.map(it => (
                      <div key={it.id} className="p-2.5 grid grid-cols-12 gap-2 items-center text-xs">
                        <input
                          value={it.product}
                          onChange={e => setItems(prev => prev.map(x => x.id === it.id ? { ...x, product: e.target.value } : x))}
                          placeholder="Item / Print spec"
                          className="col-span-5 px-2 py-1.5 border border-[#E8E4DE] rounded-lg font-semibold"
                        />
                        <input
                          type="number"
                          min="1"
                          value={it.totalQty}
                          onChange={e => setItems(prev => prev.map(x => x.id === it.id ? { ...x, totalQty: parseInt(e.target.value) || 0, amount: (parseInt(e.target.value) || 0) * x.rate } : x))}
                          className="col-span-2 px-2 py-1.5 border border-[#E8E4DE] rounded-lg text-center font-bold"
                        />
                        <input
                          type="number"
                          min="0"
                          value={it.rate}
                          onChange={e => setItems(prev => prev.map(x => x.id === it.id ? { ...x, rate: parseFloat(e.target.value) || 0, amount: x.totalQty * (parseFloat(e.target.value) || 0) } : x))}
                          className="col-span-2 px-2 py-1.5 border border-[#E8E4DE] rounded-lg text-right font-bold"
                        />
                        <span className="col-span-2 text-right font-mono font-bold text-[#E4572E]">
                          {fmt(it.totalQty * it.rate)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setItems(prev => prev.filter(x => x.id !== it.id))}
                          className="col-span-1 text-red-500 flex justify-center"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-[#FAF8F5] border border-[#E8E4DE] rounded-xl p-3 space-y-2 text-xs">
                  <div className="flex justify-between"><span>Subtotal</span><strong className="font-mono">{fmt(subtotal)}</strong></div>
                  <div className="flex items-center justify-between">
                    <span>Discount (₹)</span>
                    <input type="number" value={discount || ''} onChange={e => setDiscount(parseFloat(e.target.value) || 0)}
                      className="w-24 px-2 py-1 rounded border border-[#E8E4DE] bg-white text-right font-mono" />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>GST %</span>
                    <select value={gstPct} onChange={e => setGstPct(Number(e.target.value))}
                      className="px-2 py-1 rounded border border-[#E8E4DE] bg-white font-bold">
                      {[0, 5, 12, 18].map(g => <option key={g} value={g}>{g}%</option>)}
                    </select>
                  </div>
                  <div className="border-t border-[#E8E4DE] pt-2 flex justify-between font-black text-sm">
                    <span>Estimated Total</span>
                    <span className="text-[#E4572E] font-mono">{fmt(grandTotal)}</span>
                  </div>
                </div>

                <textarea
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Delivery timeline or terms notes..."
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs resize-none"
                />
                {err && <p className="text-xs font-bold text-red-600">{err}</p>}
              </div>
              <div className="px-6 py-4 border-t border-[#E8E4DE] flex justify-end gap-2 bg-white">
                <button type="button" onClick={() => setShowDrawer(false)} className="px-4 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold">
                  Cancel
                </button>
                <button type="button" onClick={handleSave} className="px-5 py-2 rounded-xl bg-[#E4572E] text-white text-xs font-black hover:bg-[#D4431B]">
                  {editQuo ? 'Update Quote' : 'Save Quotation'}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
