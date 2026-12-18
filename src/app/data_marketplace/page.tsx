'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Swal from 'sweetalert2';
import { Download, Loader2, Trash2, Upload } from 'lucide-react';

import {
  MARKETPLACE_PAYMENT_LABELS,
  MARKETPLACE_STATUSES,
  MARKETPLACE_STATUS_LABELS,
  isCancelledInMarketplace,
  type MarketplaceFilters,
  type MarketplaceOrderRow,
  type MarketplaceOrderStatus,
  type MarketplaceStockState,
} from '@/lib/marketplaceShared';

type ListData = {
  rows: MarketplaceOrderRow[];
  total: number;
  hasMore: boolean;
  marketplaces: string[];
  warehouses: Array<{ id: number; warehouse_name: string }>;
};

const STATUS_BADGES: Record<MarketplaceOrderStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  processing: 'bg-blue-50 text-blue-700 border-blue-200',
  ready_to_ship: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  shipped: 'bg-purple-50 text-purple-700 border-purple-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rts: 'bg-orange-50 text-orange-700 border-orange-200',
  problem: 'bg-red-50 text-red-600 border-red-200',
  cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
};
const STOCK_LABELS: Record<MarketplaceStockState, string> = { none: 'Stok tidak dipotong', deducted: 'Stok dipotong', returned: 'Stok dikembalikan' };

const EMPTY_FILTERS: Required<MarketplaceFilters> = {
  q: '', status: '', marketplace: '', warehouseId: '', payment: '', dateBy: 'ordered_at', startDate: '', endDate: '', attention: '',
};

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');
const formatNumber = (value: number) => value.toLocaleString('id-ID');
const formatDate = (value: string) =>
  new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));

const fieldClass = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-purple-400';
const labelClass = 'block text-xs font-semibold text-slate-500 mb-1.5';

export default function DataMarketplacePage() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [data, setData] = useState<ListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState<MarketplaceOrderStatus | ''>('');
  const [working, setWorking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async (nextFilters: typeof EMPTY_FILTERS, offset: number) => {
    const current = ++requestId.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/marketplace?${new URLSearchParams({ ...nextFilters, offset: String(offset) })}`, { cache: 'no-store' });
      const json = await response.json();
      if (current !== requestId.current) return; // filter sudah berganti lagi
      if (!json.success) throw new Error(json.message);
      const next = json.data as ListData;
      setData((previous) => (offset > 0 && previous ? { ...next, rows: [...previous.rows, ...next.rows.filter((row) => !previous.rows.some((item) => item.id === row.id))] } : next));
    } catch (error: unknown) {
      if (current === requestId.current) Swal.fire('Error', getErrorMessage(error), 'error');
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(filters, 0), 300);
    return () => window.clearTimeout(timer);
  }, [filters, load]);

  // Pilihan dikosongkan saat filter berganti, supaya aksi massal tidak mengenai pesanan yang tidak terlihat.
  const setFilter = (key: keyof MarketplaceFilters, value: string) => {
    setSelected([]);
    setFilters((previous) => ({ ...previous, [key]: value }));
  };

  const rows = data?.rows ?? [];
  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const hasFilter = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);

  const runAction = async (body: Record<string, unknown>) => {
    setWorking(true);
    try {
      const response = await fetch('/api/marketplace/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ids: selected }),
      });
      const json = await response.json();
      if (!json.success) throw new Error(json.message);
      setSelected([]);
      await load(filters, 0);
      await Swal.fire('Berhasil', json.message, 'success');
    } catch (error: unknown) {
      Swal.fire('Gagal', getErrorMessage(error), 'error');
    } finally {
      setWorking(false);
    }
  };

  const applyStatus = async () => {
    if (!bulkStatus) return;
    const confirm = await Swal.fire({
      icon: 'question',
      title: `Ubah ${selected.length} pesanan menjadi ${MARKETPLACE_STATUS_LABELS[bulkStatus]}?`,
      text: bulkStatus === 'cancelled' ? 'Stok pesanan yang belum dikirim dikembalikan otomatis.' : undefined,
      showCancelButton: true,
      confirmButtonText: 'Ya, Ubah',
      cancelButtonText: 'Batal',
    });
    if (confirm.isConfirmed) await runAction({ action: 'status', status: bulkStatus });
  };

  const applyDelete = async () => {
    const confirm = await Swal.fire({
      icon: 'warning',
      title: `Hapus ${selected.length} pesanan?`,
      html: 'Pesanan dihapus permanen dan stok yang sudah dipotong dikembalikan.<br/><br/>Ketik <b>HAPUS</b> untuk konfirmasi.',
      input: 'text',
      inputPlaceholder: 'Ketik HAPUS',
      showCancelButton: true,
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#ef4444',
      preConfirm: (value: string) => {
        if (value === 'HAPUS') return true;
        Swal.showValidationMessage('Ketik "HAPUS" (huruf besar) untuk melanjutkan');
        return false;
      },
    });
    if (confirm.isConfirmed) await runAction({ action: 'delete' });
  };

  const exportExcel = async () => {
    setExporting(true);
    try {
      const response = await fetch('/api/marketplace/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters, ids: selected }),
      });
      if (!response.ok) throw new Error((await response.json()).message);
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || 'Data_Marketplace.xlsx';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: unknown) {
      Swal.fire('Gagal export', getErrorMessage(error), 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-4 md:p-6 max-w-[1600px] mx-auto w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-slate-800">Data Marketplace</h1>
            {data ? (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-purple-50 text-purple-700 text-xs font-bold border border-purple-100">{formatNumber(data.total)} pesanan</span>
            ) : null}
          </div>
          <p className="text-sm text-slate-400 mt-1">Pesanan Shopee, TikTok, dan Lazada. Terpisah dari Data Pesanan.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void exportExcel()} disabled={exporting || rows.length === 0} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50">
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {selected.length > 0 ? `Export ${selected.length} Dipilih` : 'Export Excel'}
          </button>
          <Link href="/import_marketplace" className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-purple-600 hover:bg-purple-700 text-white!">
            <Upload className="w-4 h-4" />
            Import
          </Link>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5 mb-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="col-span-2">
            <label htmlFor="mp-q" className={labelClass}>Pencarian</label>
            <input id="mp-q" type="text" placeholder="No. pesanan, resi, atau nama" value={filters.q} onChange={(event) => setFilter('q', event.target.value)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="mp-status" className={labelClass}>Status</label>
            <select id="mp-status" value={filters.status} onChange={(event) => setFilter('status', event.target.value)} className={fieldClass}>
              <option value="">Semua</option>
              {MARKETPLACE_STATUSES.map((status) => <option key={status} value={status}>{MARKETPLACE_STATUS_LABELS[status]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="mp-marketplace" className={labelClass}>Marketplace</label>
            <select id="mp-marketplace" value={filters.marketplace} onChange={(event) => setFilter('marketplace', event.target.value)} className={fieldClass}>
              <option value="">Semua</option>
              {(data?.marketplaces ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="mp-warehouse" className={labelClass}>Gudang</label>
            <select id="mp-warehouse" value={filters.warehouseId} onChange={(event) => setFilter('warehouseId', event.target.value)} className={fieldClass}>
              <option value="">Semua</option>
              {(data?.warehouses ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.warehouse_name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="mp-date-by" className={labelClass}>Tanggal menurut</label>
            <select id="mp-date-by" value={filters.dateBy} onChange={(event) => setFilter('dateBy', event.target.value)} className={fieldClass}>
              <option value="ordered_at">Tanggal pesanan</option>
              <option value="processing_at">Tanggal proses (import)</option>
            </select>
          </div>
          <div>
            <label htmlFor="mp-start" className={labelClass}>Dari</label>
            <input id="mp-start" type="date" value={filters.startDate} onChange={(event) => setFilter('startDate', event.target.value)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor="mp-end" className={labelClass}>Sampai</label>
            <input id="mp-end" type="date" value={filters.endDate} onChange={(event) => setFilter('endDate', event.target.value)} className={fieldClass} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
          <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
            <input type="checkbox" checked={filters.attention === '1'} onChange={(event) => setFilter('attention', event.target.checked ? '1' : '')} className="w-4 h-4 rounded border-slate-300" />
            Hanya yang batal/retur di marketplace tetapi belum diubah di sini
          </label>
          {hasFilter ? (
            <button type="button" onClick={() => { setSelected([]); setFilters(EMPTY_FILTERS); }} className="text-sm font-semibold text-purple-600 hover:underline">Hapus filter</button>
          ) : null}
        </div>
      </div>

      {selected.length > 0 ? (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 bg-purple-50 border border-purple-200 rounded-xl px-4 py-3 mb-4">
          <span className="text-sm font-bold text-purple-800">{selected.length} dipilih</span>
          <select aria-label="Status baru" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value as MarketplaceOrderStatus | '')} className="border border-purple-200 rounded-lg px-3 py-2 text-sm bg-white">
            <option value="">Pilih status baru</option>
            {MARKETPLACE_STATUSES.map((status) => <option key={status} value={status}>{MARKETPLACE_STATUS_LABELS[status]}</option>)}
          </select>
          <button type="button" onClick={() => void applyStatus()} disabled={!bulkStatus || working} className="px-4 py-2 rounded-lg text-sm font-semibold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50">Ubah Status</button>
          <button type="button" onClick={() => void applyDelete()} disabled={working} className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50">
            <Trash2 className="w-4 h-4" />
            Hapus
          </button>
        </div>
      ) : null}

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="p-3 w-10">
                  <input type="checkbox" aria-label="Pilih semua" checked={allSelected} onChange={() => setSelected(allSelected ? [] : rows.map((row) => row.id))} className="w-4 h-4 rounded border-slate-300" />
                </th>
                <th className="p-3">Pesanan</th>
                <th className="p-3">Pembeli</th>
                <th className="p-3">Isi</th>
                <th className="p-3">Gudang</th>
                <th className="p-3 text-right">Harga</th>
                <th className="p-3">Ekspedisi</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const needsAttention = isCancelledInMarketplace(row.marketplace_status) && !['cancelled', 'rts'].includes(row.order_status);
                return (
                  <tr key={row.id} className={`align-top ${selected.includes(row.id) ? 'bg-purple-50/50' : 'hover:bg-slate-50/50'}`}>
                    <td className="p-3">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${row.order_code}`}
                        checked={selected.includes(row.id)}
                        onChange={() => setSelected((previous) => (previous.includes(row.id) ? previous.filter((id) => id !== row.id) : [...previous, row.id]))}
                        className="w-4 h-4 rounded border-slate-300"
                      />
                    </td>
                    <td className="p-3">
                      <p className="font-semibold text-slate-700">{row.order_code}</p>
                      <p className="text-xs text-slate-500">{row.marketplace} · {row.store_name || '-'}</p>
                      <p className="text-xs text-slate-400">Pesan {formatDate(row.ordered_at)}</p>
                      <p className="text-xs text-slate-400">Proses {formatDate(row.processing_at)}</p>
                    </td>
                    <td className="p-3 max-w-[200px]">
                      <p className="text-slate-700 truncate">{row.customer_name || '-'}</p>
                      <p className="text-xs text-slate-400 truncate">{row.whatsapp_number || '-'}</p>
                      <p className="text-xs text-slate-400">{[row.city, row.province].filter(Boolean).join(', ') || '-'}</p>
                    </td>
                    <td className="p-3">
                      {row.items.map((item, index) => (
                        <p key={index} className={item.product_id ? 'text-slate-700' : 'text-amber-600'} title={item.product_id ? undefined : 'Belum ada di POS, stok tidak dipotong'}>
                          {item.qty}× {item.product_name}{item.price === 0 ? <span className="text-xs text-slate-400"> (gratis)</span> : null}
                        </p>
                      ))}
                      <p className={`text-xs mt-1 ${row.stock_state === 'deducted' ? 'text-slate-400' : 'text-amber-600'}`}>{STOCK_LABELS[row.stock_state]}</p>
                    </td>
                    <td className="p-3">
                      <p className="text-slate-700">{row.warehouse_name || '-'}</p>
                      <p className="text-xs text-slate-400">{row.marketplace_warehouse}</p>
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <p className="text-slate-700">Rp {formatNumber(row.total_product_price)}</p>
                      <p className="text-xs text-slate-400" title="Revenue SLU">Rev. Rp {formatNumber(row.revenue)}</p>
                      <p className="text-xs text-slate-400">{MARKETPLACE_PAYMENT_LABELS[row.payment_method || ''] || row.payment_method || '-'}</p>
                    </td>
                    <td className="p-3">
                      <p className="text-slate-700">{row.courier_name || '-'}</p>
                      <p className="text-xs text-slate-400">{row.tracking_number || 'Belum ada resi'}</p>
                    </td>
                    <td className="p-3">
                      <span className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-bold whitespace-nowrap ${STATUS_BADGES[row.order_status]}`}>{MARKETPLACE_STATUS_LABELS[row.order_status]}</span>
                      <p className={`text-xs mt-1 ${needsAttention ? 'text-red-600 font-semibold' : 'text-slate-400'}`}>Marketplace: {row.marketplace_status || '-'}</p>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-slate-400">
                    {loading ? 'Memuat data...' : hasFilter ? 'Tidak ada pesanan yang cocok dengan filter.' : 'Belum ada pesanan marketplace. Klik Import untuk memasukkan data.'}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {data?.hasMore ? (
          <div className="p-4 border-t border-slate-200 text-center">
            <button type="button" onClick={() => void load(filters, rows.length)} disabled={loading} className="px-4 py-2 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              {loading ? 'Memuat...' : `Muat lagi (${formatNumber(rows.length)} dari ${formatNumber(data.total)})`}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
