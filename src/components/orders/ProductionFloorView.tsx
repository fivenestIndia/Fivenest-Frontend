import React, { useState } from 'react';
import {
  Users, Plus, Trash2, CheckCircle2, Package, AlertTriangle, Scissors, ArrowUp, ArrowDown
} from 'lucide-react';
import {
  useOrderStore, KarigarRole, StockCategory, fmt
} from '../../hooks/useOrderStore';

const cn = (...c: (string | undefined | boolean)[]) => c.filter(Boolean).join(' ');
const today = () => new Date().toISOString().slice(0, 10);

interface Props {
  store: ReturnType<typeof useOrderStore>;
}

const ROLES: KarigarRole[] = ['Stitching', 'Heat Press', 'Cutting', 'Packing'];
const STOCK_CATS: Array<{ key: StockCategory; label: string }> = [
  { key: 'paper', label: 'Paper Roll' },
  { key: 'ink', label: 'Sublimation Ink' },
  { key: 'fabric', label: 'Polyester Fabric' },
  { key: 'other', label: 'Consumables' },
];

export default function ProductionFloorView({ store }: Props) {
  const [subTab, setSubTab] = useState<'karigars' | 'stock'>('karigars');
  const karigars = store.state.karigars || [];
  const logs = store.state.karigarLogs || [];
  const materials = store.state.rawMaterials || [];

  // Add Karigar form
  const [kName, setKName] = useState('');
  const [kPhone, setKPhone] = useState('');
  const [kRole, setKRole] = useState<KarigarRole>('Stitching');
  const [kRateHalf, setKRateHalf] = useState(22);
  const [kRateFull, setKRateFull] = useState(28);

  // Add Work Log form
  const [logKarigarId, setLogKarigarId] = useState('');
  const [logOrderNum, setLogOrderNum] = useState('');
  const [logDesc, setLogDesc] = useState('');
  const [logQty, setLogQty] = useState(20);
  const [logRate, setLogRate] = useState(22);
  const [logDate, setLogDate] = useState(today());

  // Add Stock item form
  const [sName, setSName] = useState('');
  const [sCat, setSCat] = useState<StockCategory>('paper');
  const [sUnit, setSUnit] = useState('meters');
  const [sQty, setSQty] = useState(100);
  const [sAlert, setSAlert] = useState(30);
  const [sCost, setSCost] = useState(22);

  const totalUnpaidWages = logs.filter(l => !l.paid).reduce((s, l) => s + l.totalWage, 0);
  const lowStockCount = materials.filter(m => m.currentStock <= m.minAlert).length;
  const stockValuation = materials.reduce((s, m) => s + m.currentStock * m.unitCost, 0);

  const handleAddKarigar = () => {
    if (!kName.trim()) return;
    store.dispatch({
      type: 'ADD_KARIGAR',
      payload: {
        name: kName.trim(),
        phone: kPhone.trim(),
        role: kRole,
        rateHalf: kRateHalf,
        rateFull: kRateFull,
        active: true,
      },
    });
    setKName('');
    setKPhone('');
  };

  const handleAddLog = () => {
    const kid = logKarigarId || karigars[0]?.id;
    if (!kid || logQty <= 0) return;
    store.dispatch({
      type: 'ADD_KARIGAR_LOG',
      payload: {
        karigarId: kid,
        orderNumber: logOrderNum.trim() || 'SHOP-LOT',
        description: logDesc.trim() || 'Batch Output',
        qty: logQty,
        rate: logRate,
        totalWage: Number((logQty * logRate).toFixed(2)),
        paid: false,
        date: logDate,
      },
    });
    setLogOrderNum('');
    setLogDesc('');
  };

  const handleAddStock = () => {
    if (!sName.trim()) return;
    store.dispatch({
      type: 'ADD_RAW_MATERIAL',
      payload: {
        name: sName.trim(),
        category: sCat,
        unit: sUnit.trim() || 'units',
        currentStock: sQty,
        minAlert: sAlert,
        unitCost: sCost,
      },
    });
    setSName('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-[#171717]">Shop-Floor Operations: Karigar & Roll Stock</h2>
          <p className="text-xs text-[#71717A] mt-0.5">
            Track piece-rate worker wages (auto-posted to Expenses) and sublimation paper roll, ink & fabric stock levels.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-[#FAF8F5] border border-[#E8E4DE] rounded-xl p-1">
          <button
            type="button"
            onClick={() => setSubTab('karigars')}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all',
              subTab === 'karigars' ? 'bg-white shadow-sm text-[#171717]' : 'text-[#71717A]'
            )}
          >
            <Scissors size={14} />
            <span>Karigar Wages</span>
            {totalUnpaidWages > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px]">
                Due {fmt(totalUnpaidWages)}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stock')}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all',
              subTab === 'stock' ? 'bg-white shadow-sm text-[#171717]' : 'text-[#71717A]'
            )}
          >
            <Package size={14} />
            <span>Paper, Ink & Fabric Stock</span>
            {lowStockCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px]">
                {lowStockCount} Low
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ── KARIGAR PIECE-RATE LEDGER ── */}
      {subTab === 'karigars' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Karigars Master List (4 cols) */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-black uppercase tracking-wider text-[#171717] flex items-center gap-1.5">
                <Users size={14} className="text-[#E4572E]" /> Add Worker / Karigar
              </h3>
              <div className="space-y-2">
                <input
                  value={kName}
                  onChange={e => setKName(e.target.value)}
                  placeholder="Worker Name (e.g. Ramesh Tailor)"
                  className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs font-semibold"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={kPhone}
                    onChange={e => setKPhone(e.target.value)}
                    placeholder="Phone"
                    className="px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs"
                  />
                  <select
                    value={kRole}
                    onChange={e => setKRole(e.target.value as KarigarRole)}
                    className="px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white font-semibold"
                  >
                    {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-[#71717A] block mb-0.5">Half Rate ₹/pc</label>
                    <input type="number" value={kRateHalf} onChange={e => setKRateHalf(parseFloat(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E8E4DE] text-xs font-bold" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-[#71717A] block mb-0.5">Full Rate ₹/pc</label>
                    <input type="number" value={kRateFull} onChange={e => setKRateFull(parseFloat(e.target.value) || 0)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#E8E4DE] text-xs font-bold" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleAddKarigar}
                  className="w-full py-2 rounded-xl bg-[#171717] text-white text-xs font-bold hover:bg-black"
                >
                  + Add Karigar
                </button>
              </div>
            </div>

            <div className="bg-white border border-[#E8E4DE] rounded-2xl divide-y divide-[#F0EDE8]">
              {karigars.length === 0 ? (
                <p className="p-4 text-xs text-center text-[#71717A]">No workers added yet.</p>
              ) : (
                karigars.map(k => {
                  const unpaid = logs.filter(l => l.karigarId === k.id && !l.paid).reduce((s, l) => s + l.totalWage, 0);
                  return (
                    <div key={k.id} className="p-3.5 flex items-center justify-between">
                      <div>
                        <p className="font-bold text-sm text-[#171717]">{k.name}</p>
                        <p className="text-[11px] text-[#71717A]">
                          {k.role} • ₹{k.rateHalf}/Half · ₹{k.rateFull}/Full
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {unpaid > 0 && (
                          <span className="text-xs font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                            {fmt(unpaid)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => { if (confirm(`Remove ${k.name}?`)) store.dispatch({ type: 'DELETE_KARIGAR', payload: k.id }); }}
                          className="p-1 text-red-400 hover:text-red-600"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Piece-Rate Production Logs (8 cols) */}
          <div className="lg:col-span-8 space-y-4">
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-black uppercase tracking-wider text-[#171717]">Log Completed Piece Work</h3>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
                <div className="col-span-2 sm:col-span-1">
                  <label className="text-[10px] font-bold text-[#71717A] block mb-1">Karigar</label>
                  <select
                    value={logKarigarId || karigars[0]?.id || ''}
                    onChange={e => {
                      const kid = e.target.value;
                      setLogKarigarId(kid);
                      const k = karigars.find(x => x.id === kid);
                      if (k) setLogRate(k.rateHalf);
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white font-semibold"
                  >
                    {karigars.length === 0 ? <option value="">Add worker</option> : karigars.map(k => (
                      <option key={k.id} value={k.id}>{k.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#71717A] block mb-1">Order #</label>
                  <input value={logOrderNum} onChange={e => setLogOrderNum(e.target.value)} placeholder="MFG-..."
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#71717A] block mb-1">Work / Item</label>
                  <input value={logDesc} onChange={e => setLogDesc(e.target.value)} placeholder="Half Stitch"
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#71717A] block mb-1">Qty</label>
                  <input type="number" value={logQty} onChange={e => setLogQty(parseInt(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold text-center" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-[#71717A] block mb-1">Rate ₹</label>
                  <input type="number" value={logRate} onChange={e => setLogRate(parseFloat(e.target.value) || 0)}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold text-right" />
                </div>
                <button
                  type="button"
                  disabled={karigars.length === 0 || logQty <= 0}
                  onClick={handleAddLog}
                  className="py-2 rounded-xl bg-[#E4572E] text-white text-xs font-black hover:bg-[#D4431B] disabled:opacity-40"
                >
                  + Log ({fmt(logQty * logRate)})
                </button>
              </div>
            </div>

            <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#FAF8F5] border-b border-[#E8E4DE] text-xs uppercase text-[#71717A]">
                    <th className="px-4 py-3 text-left">Worker</th>
                    <th className="px-4 py-3 text-left">Order / Task</th>
                    <th className="px-4 py-3 text-center">Qty × Rate</th>
                    <th className="px-4 py-3 text-right">Wage (₹)</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr><td colSpan={6} className="p-8 text-center text-xs text-[#71717A]">No piece-rate logs recorded yet.</td></tr>
                  ) : (
                    logs.map(l => {
                      const k = karigars.find(x => x.id === l.karigarId);
                      return (
                        <tr key={l.id} className="border-t border-[#E8E4DE]">
                          <td className="px-4 py-3 font-bold text-[#171717]">{k?.name || 'Worker'}</td>
                          <td className="px-4 py-3 text-xs text-[#52525B]">
                            <span className="font-mono font-bold text-[#171717]">{l.orderNumber}</span> • {l.description}
                          </td>
                          <td className="px-4 py-3 text-center font-mono text-xs">{l.qty} × ₹{l.rate}</td>
                          <td className="px-4 py-3 text-right font-mono font-black text-[#171717]">{fmt(l.totalWage)}</td>
                          <td className="px-4 py-3 text-center">
                            <span className={cn(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                              l.paid ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
                            )}>
                              {l.paid ? 'Paid' : 'Pending'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              {!l.paid && (
                                <button
                                  type="button"
                                  onClick={() => store.dispatch({ type: 'TOGGLE_KARIGAR_LOG_PAID', payload: { logId: l.id, postExpense: true } })}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold hover:bg-emerald-100"
                                  title="Mark wage paid & automatically post to Factory Expenses"
                                >
                                  <CheckCircle2 size={12} className="inline mr-1" /> Pay + Post Expense
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => store.dispatch({ type: 'DELETE_KARIGAR_LOG', payload: l.id })}
                                className="p-1 text-red-400 hover:text-red-600"
                              >
                                <Trash2 size={13} />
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

      {/* ── RAW MATERIAL ROLL & INK STOCK ── */}
      {subTab === 'stock' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-[#71717A]">Tracked Materials</p>
              <p className="text-2xl font-black text-[#171717] mt-1">{materials.length}</p>
            </div>
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
              <p className="text-[11px] font-bold uppercase text-[#71717A]">Stock Valuation</p>
              <p className="text-2xl font-black text-emerald-600 mt-1">{fmt(stockValuation)}</p>
            </div>
            <div className={cn('border rounded-2xl p-4', lowStockCount > 0 ? 'bg-red-50 border-red-200' : 'bg-white border-[#E8E4DE]')}>
              <p className={cn('text-[11px] font-bold uppercase', lowStockCount > 0 ? 'text-red-700' : 'text-[#71717A]')}>Low Stock Alerts</p>
              <p className={cn('text-2xl font-black mt-1', lowStockCount > 0 ? 'text-red-700' : 'text-[#171717]')}>{lowStockCount}</p>
            </div>
          </div>

          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
            <h3 className="text-xs font-black uppercase tracking-wider text-[#171717] mb-3">+ Add Paper Roll / Ink / Fabric</h3>
            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2.5 items-end">
              <div className="col-span-2">
                <label className="text-[10px] font-bold text-[#71717A] block mb-1">Material Name</label>
                <input value={sName} onChange={e => setSName(e.target.value)} placeholder='e.g. 44" Paper Roll 100GSM'
                  className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] text-xs font-semibold" />
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#71717A] block mb-1">Category</label>
                <select value={sCat} onChange={e => setSCat(e.target.value as StockCategory)}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs bg-white">
                  {STOCK_CATS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#71717A] block mb-1">Unit</label>
                <input value={sUnit} onChange={e => setSUnit(e.target.value)} placeholder="meters/kg/L"
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs" />
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#71717A] block mb-1">Qty</label>
                <input type="number" value={sQty} onChange={e => setSQty(parseFloat(e.target.value) || 0)}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold" />
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#71717A] block mb-1">Unit Cost ₹</label>
                <input type="number" value={sCost} onChange={e => setSCost(parseFloat(e.target.value) || 0)}
                  className="w-full px-2.5 py-2 rounded-xl border border-[#E8E4DE] text-xs font-bold" />
              </div>
              <button
                type="button"
                onClick={handleAddStock}
                className="py-2 rounded-xl bg-[#E4572E] text-white text-xs font-black hover:bg-[#D4431B]"
              >
                <Plus size={13} className="inline mr-1" /> Add Item
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {materials.map(m => {
              const isLow = m.currentStock <= m.minAlert;
              const step = m.category === 'ink' ? 1 : m.category === 'fabric' ? 10 : 25;
              return (
                <div key={m.id} className={cn(
                  'bg-white border rounded-2xl p-4 space-y-3',
                  isLow ? 'border-red-300 bg-red-50/30' : 'border-[#E8E4DE]'
                )}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-[#FAF8F5] border border-[#E8E4DE] text-[#52525B]">
                        {m.category}
                      </span>
                      <h4 className="font-black text-sm text-[#171717] mt-1.5">{m.name}</h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => store.dispatch({ type: 'DELETE_RAW_MATERIAL', payload: m.id })}
                      className="p-1 text-red-400 hover:text-red-600"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="flex items-baseline justify-between">
                    <span className={cn('text-2xl font-black font-mono', isLow ? 'text-red-600' : 'text-[#171717]')}>
                      {m.currentStock} <span className="text-xs font-bold text-[#71717A]">{m.unit}</span>
                    </span>
                    <span className="text-xs text-[#71717A] font-mono">₹{m.unitCost}/{m.unit}</span>
                  </div>

                  {isLow && (
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-red-700 bg-red-100/80 px-2.5 py-1 rounded-lg">
                      <AlertTriangle size={12} /> Reorder Alert (Min {m.minAlert} {m.unit})
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1 border-t border-[#F0EDE8]">
                    <button
                      type="button"
                      onClick={() => store.dispatch({ type: 'ADJUST_RAW_MATERIAL', payload: { id: m.id, delta: -step } })}
                      className="flex-1 py-1.5 rounded-lg bg-[#FAF8F5] border border-[#E8E4DE] hover:border-red-300 text-xs font-bold text-[#171717] flex items-center justify-center gap-1"
                    >
                      <ArrowDown size={12} className="text-red-500" /> -{step} Used
                    </button>
                    <button
                      type="button"
                      onClick={() => store.dispatch({ type: 'ADJUST_RAW_MATERIAL', payload: { id: m.id, delta: step } })}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-xs font-bold text-emerald-800 flex items-center justify-center gap-1"
                    >
                      <ArrowUp size={12} className="text-emerald-600" /> +{step} Restock
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
