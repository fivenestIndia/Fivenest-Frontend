import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  TrendingUp, TrendingDown, Search, Download, Scissors, Layers,
  PieChart, Edit3, X, Calculator, CheckCircle2
} from 'lucide-react';
import {
  useOrderStore,
  BusinessType,
  computeOrderProfitBreakdown,
  OrderProfitRow,
  fmt
} from '../../hooks/useOrderStore';

const cn = (...c: (string | undefined | boolean)[]) => c.filter(Boolean).join(' ');

interface Props {
  store: ReturnType<typeof useOrderStore>;
  businessMode?: 'all' | BusinessType;
}

export default function OrderProfitView({ store, businessMode = 'all' }: Props) {
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [deptFilter, setDeptFilter] = useState<'all' | BusinessType>(
    businessMode === 'all' ? 'all' : businessMode
  );
  const [search, setSearch] = useState('');

  // Modal state for editing individual order Fabric & Stitching Expenses
  const [editingRow, setEditingRow] = useState<OrderProfitRow | null>(null);
  const [fabricInput, setFabricInput] = useState<number>(0);
  const [fabricRatePerPc, setFabricRatePerPc] = useState<number>(0);
  const [stitchInput, setStitchInput] = useState<number>(0);
  const [stitchRatePerPc, setStitchRatePerPc] = useState<number>(0);
  const [directInput, setDirectInput] = useState<number>(0);

  const { rows, monthBuckets } = useMemo(
    () => computeOrderProfitBreakdown(store.state),
    [store.state]
  );

  // Sync department filter automatically if parent switcher changes mode
  React.useEffect(() => {
    setDeptFilter(businessMode === 'all' ? 'all' : businessMode);
  }, [businessMode]);

  const availableMonths = useMemo(() => {
    const keys = Object.keys(monthBuckets).sort().reverse();
    return keys;
  }, [monthBuckets]);

  const filtered = useMemo(() => {
    return rows.filter(r => {
      if (selectedMonth !== 'all' && r.monthKey !== selectedMonth) return false;
      if (deptFilter !== 'all' && r.orderType !== deptFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hit =
          r.orderNumber.toLowerCase().includes(q) ||
          r.customerName.toLowerCase().includes(q) ||
          r.summary.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [rows, selectedMonth, deptFilter, search]);

  const totals = useMemo(() => {
    const revenue = filtered.reduce((s, r) => s + r.revenue, 0);
    const fabric = filtered.reduce((s, r) => s + r.fabricCost, 0);
    const stitching = filtered.reduce((s, r) => s + r.stitchingCost, 0);
    const otherDirect = filtered.reduce((s, r) => s + r.directCost, 0);
    const factoryShare = filtered.reduce((s, r) => s + r.allocatedFactoryExpense, 0);
    const totalCost = fabric + stitching + otherDirect + factoryShare;
    const netProfit = revenue - totalCost;
    const marginPct = revenue > 0 ? (netProfit / revenue) * 100 : 0;
    return {
      revenue,
      fabric,
      stitching,
      otherDirect,
      directCombined: fabric + stitching + otherDirect,
      factoryShare,
      totalCost,
      netProfit,
      marginPct,
    };
  }, [filtered]);

  const openCostEditor = (row: OrderProfitRow) => {
    setEditingRow(row);
    setFabricInput(row.fabricCost);
    setFabricRatePerPc(row.qty > 0 && row.fabricCost > 0 ? Number((row.fabricCost / row.qty).toFixed(2)) : 0);
    setStitchInput(row.stitchingCost);
    setStitchRatePerPc(row.qty > 0 && row.stitchingCost > 0 ? Number((row.stitchingCost / row.qty).toFixed(2)) : (row.stitchRatePerPc || 0));
    setDirectInput(row.directCost);
  };

  const saveCosts = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow || editingRow.orderType === 'designer') return;
    store.dispatch({
      type: 'UPDATE_ORDER_COSTS',
      payload: {
        orderId: editingRow.id,
        orderType: editingRow.orderType,
        fabricCost: Number(fabricInput) || 0,
        stitchingCost: Number(stitchInput) || 0,
        directCost: Number(directInput) || 0,
      },
    });
    setEditingRow(null);
  };

  const exportCSV = () => {
    const headers = [
      'Order #', 'Department', 'Date', 'Month', 'Party / Customer', 'Qty',
      'Order Total (INR)', 'Fabric Expense (INR)', 'Stitching Expense (INR)',
      'Other Direct / Paper / Ink (INR)', 'Month Factory Expense Pool (INR)',
      'Factory Share %', 'Allocated Factory Expense (INR)', 'Total Cost (INR)',
      'Net Profit (INR)', 'Margin %'
    ];
    const lines = [
      headers,
      ...filtered.map(r => [
        r.orderNumber,
        r.orderType.toUpperCase(),
        r.date,
        r.monthKey,
        r.customerName,
        String(r.qty),
        r.revenue.toFixed(2),
        r.fabricCost.toFixed(2),
        r.stitchingCost.toFixed(2),
        r.directCost.toFixed(2),
        r.monthFactoryExpenses.toFixed(2),
        `${r.factorySharePct.toFixed(2)}%`,
        r.allocatedFactoryExpense.toFixed(2),
        r.totalCost.toFixed(2),
        r.netProfit.toFixed(2),
        `${r.profitMarginPct.toFixed(1)}%`,
      ]),
    ];
    const csv = lines.map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `individual-order-profit-${selectedMonth === 'all' ? 'all-months' : selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Preview numbers inside edit drawer
  const editPreviewTotalCost =
    (Number(fabricInput) || 0) +
    (Number(stitchInput) || 0) +
    (Number(directInput) || 0) +
    (editingRow?.allocatedFactoryExpense || 0);
  const editPreviewProfit = (editingRow?.revenue || 0) - editPreviewTotalCost;
  const editPreviewMargin = editingRow && editingRow.revenue > 0 ? (editPreviewProfit / editingRow.revenue) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-[#171717]">Individual Order Profit &amp; Costing</h2>
          <p className="text-xs text-[#71717A]">
            Per-order Fabric &amp; Stitching expenses + automatic % share of that exact month&apos;s Factory Expenses.
          </p>
        </div>

        {filtered.length > 0 && (
          <button
            type="button"
            onClick={exportCSV}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-bold text-[#171717] hover:bg-[#FAF8F5] transition-all cursor-pointer"
          >
            <Download size={14} />
            <span>Export Profit CSV</span>
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#71717A]">Order Revenue</span>
            <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <TrendingUp size={15} />
            </span>
          </div>
          <p className="text-xl font-black text-[#171717]">{fmt(totals.revenue)}</p>
          <p className="text-[11px] text-[#71717A] mt-0.5">{filtered.length} active orders</p>
        </div>

        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#71717A]">Fabric + Stitching</span>
            <span className="w-7 h-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
              <Scissors size={15} />
            </span>
          </div>
          <p className="text-xl font-black text-[#171717]">{fmt(totals.fabric + totals.stitching)}</p>
          <p className="text-[11px] text-[#71717A] mt-0.5">
            Fab: {fmt(totals.fabric)} • Stitch: {fmt(totals.stitching)}
          </p>
        </div>

        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#71717A]">Factory Exp Share</span>
            <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <PieChart size={15} />
            </span>
          </div>
          <p className="text-xl font-black text-amber-700">{fmt(totals.factoryShare)}</p>
          <p className="text-[11px] text-[#71717A] mt-0.5">
            + {fmt(totals.otherDirect)} paper / ink / print direct
          </p>
        </div>

        <div
          className={cn(
            'rounded-2xl p-4 shadow-md text-white',
            totals.netProfit >= 0
              ? 'bg-gradient-to-br from-emerald-600 to-teal-700 shadow-emerald-600/20'
              : 'bg-gradient-to-br from-rose-600 to-red-700 shadow-rose-600/20'
          )}
        >
          <div className="flex items-center justify-between mb-1.5 text-white/85">
            <span className="text-[11px] font-bold uppercase tracking-wider">Net Order Profit</span>
            {totals.netProfit >= 0 ? <TrendingUp size={15} /> : <TrendingDown size={15} />}
          </div>
          <p className="text-2xl font-black">{fmt(totals.netProfit)}</p>
          <p className="text-[11px] text-white/90 mt-0.5">
            Avg Margin: <strong>{totals.marginPct.toFixed(1)}%</strong>
          </p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white p-3.5 rounded-2xl border border-[#E8E4DE] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'manufacturer', 'printing'] as const).map(d => (
            <button
              key={d}
              type="button"
              onClick={() => setDeptFilter(d)}
              className={cn(
                'px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer capitalize',
                deptFilter === d
                  ? 'bg-[#171717] text-white border-[#171717]'
                  : 'bg-[#FAF8F5] text-[#52525B] border-[#E8E4DE] hover:border-zinc-400'
              )}
            >
              {d === 'all' ? 'All Orders' : d === 'manufacturer' ? 'Manufacturer' : 'Printing'}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#71717A]" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search order # or party..."
              className="pl-8 pr-3 py-1.5 rounded-xl border border-[#E8E4DE] bg-[#FAF8F5] text-xs font-semibold outline-none focus:border-[#E4572E] w-48"
            />
          </div>

          <select
            value={selectedMonth}
            onChange={e => setSelectedMonth(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-[#E8E4DE] bg-[#FAF8F5] text-xs font-bold text-[#171717] outline-none"
          >
            <option value="all">All Months (Each Uses Own Month %)</option>
            {availableMonths.map(m => {
              const d = new Date(`${m}-01T00:00:00`);
              const label = !isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : m;
              return <option key={m} value={m}>{label}</option>;
            })}
          </select>
        </div>
      </div>

      {/* Individual Order Profit Table */}
      <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E8E4DE] bg-[#FAF8F5] text-[10px] font-black uppercase tracking-wider text-[#71717A]">
                <th className="px-4 py-3.5">Order # / Date</th>
                <th className="px-4 py-3.5">Party &amp; Qty</th>
                <th className="px-4 py-3.5 text-right">Order Value</th>
                <th className="px-4 py-3.5 text-right">Fabric Exp</th>
                <th className="px-4 py-3.5 text-right">Stitching Exp</th>
                <th className="px-4 py-3.5 text-right">Paper / Direct</th>
                <th className="px-4 py-3.5 text-right">Month Factory %</th>
                <th className="px-4 py-3.5 text-right">Net Profit</th>
                <th className="px-4 py-3.5 text-center">Costs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F5F3EF]">
              {filtered.map(r => {
                const isProfitable = r.netProfit >= 0;
                return (
                  <tr key={r.id} className="hover:bg-[#FAF8F5]/80 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'text-[9px] font-black uppercase px-1.5 py-0.5 rounded',
                            r.orderType === 'manufacturer'
                              ? 'bg-orange-100 text-orange-700'
                              : r.orderType === 'printing'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-purple-100 text-purple-700'
                          )}
                        >
                          {r.orderType === 'manufacturer' ? 'MFG' : r.orderType === 'printing' ? 'PRT' : 'DSG'}
                        </span>
                        <span className="font-mono text-xs font-black text-[#171717]">{r.orderNumber}</span>
                      </div>
                      <span className="text-[11px] text-[#71717A] block mt-0.5">{r.date}</span>
                    </td>

                    <td className="px-4 py-3">
                      <p className="text-xs font-bold text-[#171717]">{r.customerName}</p>
                      <p className="text-[11px] text-[#71717A] truncate max-w-[180px]" title={r.summary}>
                        {r.qty} pcs • {r.summary}
                      </p>
                    </td>

                    <td className="px-4 py-3 text-right font-mono text-xs font-black text-[#171717]">
                      {fmt(r.revenue)}
                    </td>

                    <td className="px-4 py-3 text-right font-mono text-xs">
                      <span className={r.fabricCost > 0 ? 'font-bold text-[#171717]' : 'text-[#A1A1AA]'}>
                        {fmt(r.fabricCost)}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right font-mono text-xs">
                      <span className={r.stitchingCost > 0 ? 'font-bold text-[#171717] block' : 'text-[#A1A1AA] block'}>
                        {fmt(r.stitchingCost)}
                      </span>
                      {r.qty > 0 && r.stitchingCost > 0 && (
                        <span className="text-[10px] text-[#71717A]">
                          ₹{(r.stitchingCost / r.qty).toFixed(1)}/pc
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right font-mono text-xs">
                      <span className={r.directCost > 0 ? 'font-semibold text-[#52525B]' : 'text-[#A1A1AA]'}>
                        {fmt(r.directCost)}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right">
                      <span className="font-mono text-xs font-bold text-amber-700 block">
                        -{fmt(r.allocatedFactoryExpense)}
                      </span>
                      <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200/80">
                        {r.factorySharePct.toFixed(1)}% of {r.monthKey}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-right">
                      <span
                        className={cn(
                          'font-mono text-xs font-black block',
                          isProfitable ? 'text-emerald-600' : 'text-rose-600'
                        )}
                      >
                        {isProfitable ? '+' : ''}{fmt(r.netProfit)}
                      </span>
                      <span
                        className={cn(
                          'inline-block text-[10px] font-black px-1.5 py-0.5 rounded-full mt-0.5',
                          r.profitMarginPct >= 25
                            ? 'bg-emerald-50 text-emerald-700'
                            : r.profitMarginPct >= 0
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-rose-50 text-rose-700'
                        )}
                      >
                        {r.profitMarginPct.toFixed(1)}% margin
                      </span>
                    </td>

                    <td className="px-4 py-3 text-center">
                      {r.orderType !== 'designer' ? (
                        <button
                          type="button"
                          onClick={() => openCostEditor(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FAF8F5] hover:bg-[#171717] text-[#171717] hover:text-white border border-[#E8E4DE] text-[11px] font-bold transition-colors cursor-pointer"
                          title="Edit Fabric, Stitching & Direct Expenses for this order"
                        >
                          <Edit3 size={12} />
                          <span>Fab / Stitch</span>
                        </button>
                      ) : (
                        <span className="text-[10px] text-[#A1A1AA]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-6 py-14 text-center text-xs text-[#71717A]">
                    No active orders match this filter. Create orders or switch months above to view per-order profits.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Individual Order Fabric & Stitching Expense Drawer/Modal */}
      <AnimatePresence>
        {editingRow && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onSubmit={saveCosts}
              className="w-full max-w-lg bg-white rounded-3xl border border-[#E8E4DE] shadow-2xl overflow-hidden"
            >
              <div className="px-6 py-4 bg-[#FAF8F5] border-b border-[#E8E4DE] flex items-center justify-between">
                <div>
                  <h3 className="font-black text-base text-[#171717] flex items-center gap-2">
                    <Calculator size={17} className="text-[#E4572E]" />
                    Fabric &amp; Stitching Expenses — {editingRow.orderNumber}
                  </h3>
                  <p className="text-xs text-[#71717A]">
                    {editingRow.customerName} • {editingRow.qty} pcs • Order Value {fmt(editingRow.revenue)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="p-1.5 rounded-lg hover:bg-white text-[#71717A]"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {/* Fabric Expense */}
                <div className="bg-[#FAF8F5] border border-[#E8E4DE] rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-[#171717] flex items-center gap-1.5">
                      <Layers size={14} className="text-[#E4572E]" /> Fabric Expense
                    </span>
                    <span className="text-[11px] text-[#71717A]">Order Qty: {editingRow.qty} pcs</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] font-bold text-[#71717A] block mb-1">Per Piece Rate (₹/pc)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={fabricRatePerPc || ''}
                        onChange={e => {
                          const rate = parseFloat(e.target.value) || 0;
                          setFabricRatePerPc(rate);
                          if (editingRow.qty > 0) setFabricInput(Number((rate * editingRow.qty).toFixed(2)));
                        }}
                        placeholder="e.g. 95"
                        className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#71717A] block mb-1">Total Fabric Expense (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={fabricInput || ''}
                        onChange={e => {
                          const tot = parseFloat(e.target.value) || 0;
                          setFabricInput(tot);
                          if (editingRow.qty > 0) setFabricRatePerPc(Number((tot / editingRow.qty).toFixed(2)));
                        }}
                        placeholder="Total ₹"
                        className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-black text-[#171717]"
                      />
                    </div>
                  </div>
                </div>

                {/* Stitching Expense */}
                <div className="bg-[#FAF8F5] border border-[#E8E4DE] rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-[#171717] flex items-center gap-1.5">
                      <Scissors size={14} className="text-purple-600" /> Stitching Expense
                    </span>
                    <span className="text-[11px] text-[#71717A]">Order Qty: {editingRow.qty} pcs</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] font-bold text-[#71717A] block mb-1">Stitch Rate (₹/pc)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={stitchRatePerPc || ''}
                        onChange={e => {
                          const rate = parseFloat(e.target.value) || 0;
                          setStitchRatePerPc(rate);
                          if (editingRow.qty > 0) setStitchInput(Number((rate * editingRow.qty).toFixed(2)));
                        }}
                        placeholder="e.g. 40"
                        className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-[#71717A] block mb-1">Total Stitching Expense (₹)</label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={stitchInput || ''}
                        onChange={e => {
                          const tot = parseFloat(e.target.value) || 0;
                          setStitchInput(tot);
                          if (editingRow.qty > 0) setStitchRatePerPc(Number((tot / editingRow.qty).toFixed(2)));
                        }}
                        placeholder="Total ₹"
                        className="w-full px-3 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-black text-[#171717]"
                      />
                    </div>
                  </div>
                </div>

                {/* Paper / Ink / Print Direct Expense */}
                <div>
                  <label className="text-[11px] font-bold text-[#52525B] block mb-1">
                    Other Direct Cost — Paper / Ink / Print / Packaging (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={directInput || ''}
                    onChange={e => setDirectInput(parseFloat(e.target.value) || 0)}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8E4DE] bg-white text-sm font-bold text-[#171717]"
                  />
                </div>

                {/* Live Profit Preview including Monthly % Overhead */}
                <div className="rounded-2xl border border-[#E8E4DE] bg-white p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between text-[#71717A]">
                    <span>Auto-allocated {editingRow.monthKey} Factory Expense ({editingRow.factorySharePct.toFixed(1)}%):</span>
                    <span className="font-mono font-bold text-amber-700">-{fmt(editingRow.allocatedFactoryExpense)}</span>
                  </div>
                  <div className="flex justify-between items-center pt-1.5 border-t border-[#F0EDE8]">
                    <span className="font-black text-[#171717]">Resulting Individual Order Profit:</span>
                    <span className={cn('font-mono text-base font-black', editPreviewProfit >= 0 ? 'text-emerald-600' : 'text-rose-600')}>
                      {fmt(editPreviewProfit)} ({editPreviewMargin.toFixed(1)}%)
                    </span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 bg-[#FAF8F5] border-t border-[#E8E4DE] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-bold text-[#52525B] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#171717] hover:bg-[#E4572E] text-white text-xs font-black transition-colors cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>Save Order Costs</span>
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
