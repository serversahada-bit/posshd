'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Swal from 'sweetalert2';
import { AlertTriangle, CloudDownload, FileSpreadsheet, Loader2, Save, Settings2, Upload } from 'lucide-react';

import { MARKETPLACE_PAYMENT_LABELS, MARKETPLACE_SHEET_NAME, type MarketplacePreviewAction, type MarketplacePreviewOrder } from '@/lib/marketplaceShared';

type ImportResult = {
  created: number;
  stock_cut: number;
  updated: number;
  same: number;
  failed: Array<{ row: number; order_code: string; message: string }>;
};
type SheetInfo = { sheet_ready: boolean; sheet_name: string; sheet_url: string | null; can_edit_sheet: boolean };
type FilterTab = 'all' | MarketplacePreviewAction | 'warning';

const ACTION_LABELS: Record<MarketplacePreviewAction, string> = { create: 'Baru', update: 'Diperbarui', same: 'Tidak berubah', error: 'Tidak disimpan' };
const ACTION_BADGES: Record<MarketplacePreviewAction, string> = {
  create: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  update: 'bg-blue-50 text-blue-700 border-blue-200',
  same: 'bg-slate-50 text-slate-500 border-slate-200',
  error: 'bg-red-50 text-red-600 border-red-200',
};

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');
const formatNumber = (value: number) => value.toLocaleString('id-ID');
const formatDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
    : '-';

async function fetchSheet(sheetName: string): Promise<File> {
  const response = await fetch('/api/marketplace/sheet', { method: 'POST' });
  if (!response.ok) throw new Error((await response.json()).message || 'Gagal mengambil data');
  return new File([await response.blob()], `Google Sheets - ${sheetName}.xlsx`);
}

async function postForm<T>(url: string, file: File, dataOnly: boolean): Promise<T> {
  const form = new FormData();
  form.append('file', file);
  form.append('data_only', dataOnly ? '1' : '0');
  const response = await fetch(url, { method: 'POST', body: form });
  const json = await response.json();
  if (!json.success) throw new Error(json.message || 'Gagal memproses file');
  return json.data as T;
}

export default function ImportMarketplacePage() {
  const [stockStart, setStockStart] = useState<string | null>(null);
  const [stockStartInput, setStockStartInput] = useState('');
  const [settingLoaded, setSettingLoaded] = useState(false);
  const [savingSetting, setSavingSetting] = useState(false);

  const [sheet, setSheet] = useState<SheetInfo | null>(null);
  const [sheetForm, setSheetForm] = useState<{ url: string; name: string } | null>(null);
  const [savingSheet, setSavingSheet] = useState(false);
  const [fetching, setFetching] = useState(false);

  const [file, setFile] = useState<File | null>(null);
  const [readAt, setReadAt] = useState<string | null>(null);
  const [dataOnly, setDataOnly] = useState(false);
  const [orders, setOrders] = useState<MarketplacePreviewOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/marketplace/settings', { cache: 'no-store' });
        const json = await response.json();
        if (!active) return;
        if (!json.success) throw new Error(json.message);
        setStockStart(json.data.stock_start);
        setStockStartInput(json.data.stock_start || '');
        setSheet(json.data);
        setSettingLoaded(true);
      } catch (error: unknown) {
        if (active) Swal.fire('Error', getErrorMessage(error), 'error');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const runPreview = useCallback(async (nextFile: File, nextDataOnly: boolean) => {
    setLoading(true);
    try {
      const data = await postForm<{ orders: MarketplacePreviewOrder[] }>('/api/marketplace/preview', nextFile, nextDataOnly);
      setFile(nextFile);
      setOrders(data.orders);
      setFilter('all');
    } catch (error: unknown) {
      setFile(null);
      setOrders([]);
      Swal.fire('Gagal membaca file', getErrorMessage(error), 'error');
    } finally {
      setLoading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }, []);

  const handleFile = (nextFile: File | undefined) => {
    if (!nextFile || fetching || loading || saving) return;
    if (!nextFile.name.toLowerCase().endsWith('.xlsx')) {
      Swal.fire('Format tidak didukung', 'Di Google Sheets pilih File → Download → Microsoft Excel (.xlsx).', 'warning');
      return;
    }
    setReadAt(null);
    void runPreview(nextFile, dataOnly);
  };

  const takeFromSheet = async () => {
    if (!sheet?.sheet_ready || fetching || loading || saving) return;
    setFetching(true);
    try {
      const nextFile = await fetchSheet(sheet.sheet_name);
      setReadAt(new Date().toISOString());
      await runPreview(nextFile, dataOnly);
    } catch (error: unknown) {
      Swal.fire('Gagal mengambil data', getErrorMessage(error), 'error');
    } finally {
      setFetching(false);
    }
  };

  const saveSheet = async () => {
    if (!sheetForm) return;
    setSavingSheet(true);
    try {
      const response = await fetch('/api/marketplace/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheet_url: sheetForm.url, sheet_name: sheetForm.name }),
      });
      const json = await response.json();
      if (!json.success) throw new Error(json.message);
      setSheet(json.data);
      setSheetForm(null);
      Swal.fire({ icon: 'success', title: 'Tersimpan', text: json.message, timer: 2000, showConfirmButton: false });
    } catch (error: unknown) {
      Swal.fire('Belum tersimpan', getErrorMessage(error), 'error');
    } finally {
      setSavingSheet(false);
    }
  };

  const handleDataOnly = (checked: boolean) => {
    setDataOnly(checked);
    if (file) void runPreview(file, checked);
  };

  const saveStockStart = async () => {
    setSavingSetting(true);
    try {
      const response = await fetch('/api/marketplace/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock_start: stockStartInput }),
      });
      const json = await response.json();
      if (!json.success) throw new Error(json.message);
      setStockStart(json.data.stock_start);
      Swal.fire({ icon: 'success', title: 'Tersimpan', text: json.message, timer: 1500, showConfirmButton: false });
      if (file) await runPreview(file, dataOnly);
    } catch (error: unknown) {
      Swal.fire('Error', getErrorMessage(error), 'error');
    } finally {
      setSavingSetting(false);
    }
  };

  const counts = useMemo(() => {
    const byAction = (action: MarketplacePreviewAction) => orders.filter((order) => order.action === action).length;
    return {
      all: orders.length,
      create: byAction('create'),
      update: byAction('update'),
      same: byAction('same'),
      error: byAction('error'),
      warning: orders.filter((order) => order.warnings.length > 0).length,
      cuts: orders.filter((order) => order.action === 'create' && order.cuts_stock).length,
    };
  }, [orders]);

  // Rekap potong stok per gudang, supaya bisa dicek sebelum disimpan.
  const stockSummary = useMemo(() => {
    const totals = new Map<string, Map<string, number>>();
    orders.filter((order) => order.action === 'create' && order.cuts_stock && order.warehouse_name).forEach((order) => {
      const products = totals.get(order.warehouse_name!) ?? new Map<string, number>();
      order.items.filter((item) => item.product_id).forEach((item) => products.set(item.product_name, (products.get(item.product_name) ?? 0) + item.qty));
      totals.set(order.warehouse_name!, products);
    });
    return [...totals.entries()].map(([warehouse, products]) => ({ warehouse, products: [...products.entries()] }));
  }, [orders]);

  const visibleOrders = orders.filter((order) => filter === 'all' || (filter === 'warning' ? order.warnings.length > 0 : order.action === filter));
  const needsStockStart = settingLoaded && !stockStart && !dataOnly;
  const savable = counts.create + counts.update;
  const busy = fetching || loading || saving;

  const save = async () => {
    if (!file || savable === 0) return;
    const confirm = await Swal.fire({
      icon: 'question',
      title: `Simpan ${savable} pesanan?`,
      html: [
        `${counts.create} pesanan baru masuk dengan status <b>Processing</b>.`,
        `${counts.cuts} di antaranya <b>memotong stok</b>.`,
        counts.update > 0 ? `${counts.update} pesanan lama diperbarui datanya (stok tidak berubah).` : '',
        counts.error > 0 ? `<b>${counts.error} pesanan tidak disimpan</b> karena ada masalah.` : '',
      ].filter(Boolean).join('<br>'),
      showCancelButton: true,
      confirmButtonText: 'Ya, Simpan',
      cancelButtonText: 'Batal',
    });
    if (!confirm.isConfirmed) return;

    setSaving(true);
    try {
      const result = await postForm<ImportResult>('/api/marketplace/import', file, dataOnly);
      await runPreview(file, dataOnly);
      await Swal.fire({
        icon: result.failed.length > 0 ? 'warning' : 'success',
        title: 'Import selesai',
        text: `${result.created} pesanan baru (${result.stock_cut} memotong stok), ${result.updated} diperbarui, ${result.same} tidak berubah, ${result.failed.length} tidak disimpan.`,
      });
    } catch (error: unknown) {
      Swal.fire('Gagal menyimpan', getErrorMessage(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ key: FilterTab; label: string; count: number }> = [
    { key: 'all', label: 'Semua', count: counts.all },
    { key: 'create', label: ACTION_LABELS.create, count: counts.create },
    { key: 'update', label: ACTION_LABELS.update, count: counts.update },
    { key: 'same', label: ACTION_LABELS.same, count: counts.same },
    { key: 'error', label: ACTION_LABELS.error, count: counts.error },
    { key: 'warning', label: 'Ada catatan', count: counts.warning },
  ];

  return (
    <div className="h-full flex flex-col p-4 md:p-6 max-w-[1600px] mx-auto w-full">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-800">Import Marketplace</h1>
        <p className="text-sm text-slate-400 mt-1">Masukkan pesanan Shopee, TikTok, dan Lazada dari sheet &quot;{sheet?.sheet_name || MARKETPLACE_SHEET_NAME}&quot;.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-5">
          <label htmlFor="stock-start" className="block text-sm font-bold text-slate-700">Mulai potong stok</label>
          <p className="text-xs text-slate-400 mt-1 mb-3">Isi waktu hitung stok fisik. Pesanan sebelum waktu ini masuk sebagai data saja.</p>
          <div className="flex gap-2">
            <input
              id="stock-start"
              type="datetime-local"
              value={stockStartInput}
              onChange={(event) => setStockStartInput(event.target.value)}
              className="flex-1 min-w-0 text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-purple-400"
            />
            <button
              type="button"
              onClick={() => void saveStockStart()}
              disabled={savingSetting || !stockStartInput || stockStartInput === stockStart}
              className="px-4 py-2 rounded-lg text-sm font-semibold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
            >
              Simpan
            </button>
          </div>
          <label className="flex items-start gap-2 mt-4 text-sm text-slate-600 cursor-pointer">
            <input type="checkbox" checked={dataOnly} disabled={busy} onChange={(event) => handleDataOnly(event.target.checked)} className="w-4 h-4 mt-0.5 rounded border-slate-300" />
            <span><b>Data saja</b>: semua pesanan yang diambil tidak memotong stok</span>
          </label>
        </div>

        <div
          className={`lg:col-span-2 rounded-xl border-2 border-dashed p-6 flex flex-col items-center justify-center text-center transition-colors ${dragOver ? 'border-purple-400 bg-purple-50' : 'border-slate-300 bg-white'}`}
          onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => { event.preventDefault(); setDragOver(false); handleFile(event.dataTransfer.files[0]); }}
        >
          <FileSpreadsheet className="w-9 h-9 text-purple-400 mb-2" />
          {sheetForm ? (
            <form onSubmit={(event) => { event.preventDefault(); void saveSheet(); }} className="w-full max-w-xl text-left space-y-3">
              <div>
                <label htmlFor="sheet-url" className="block text-xs font-semibold text-slate-600 mb-1">Link Spreadsheet</label>
                <input
                  id="sheet-url"
                  type="url"
                  required
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  value={sheetForm.url}
                  onChange={(event) => setSheetForm({ ...sheetForm, url: event.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-purple-400"
                />
                <p className="text-xs text-slate-400 mt-1">Buka dulu sheet-nya, lalu salin link dari browser. Akses: Share → Anyone with the link → Viewer.</p>
              </div>
              <div>
                <label htmlFor="sheet-name" className="block text-xs font-semibold text-slate-600 mb-1">Nama Sheet</label>
                <input
                  id="sheet-name"
                  type="text"
                  required
                  maxLength={100}
                  value={sheetForm.name}
                  onChange={(event) => setSheetForm({ ...sheetForm, name: event.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-purple-400"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setSheetForm(null)} disabled={savingSheet} className="px-4 py-2 rounded-lg text-sm font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50">Batal</button>
                <button type="submit" disabled={savingSheet} className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50">
                  {savingSheet ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {savingSheet ? 'Mencoba membaca...' : 'Simpan Spreadsheet'}
                </button>
              </div>
            </form>
          ) : (
            <>
              <p className="text-sm font-semibold text-slate-700 break-all">
                {file ? file.name : sheet?.sheet_ready ? `Sheet "${sheet.sheet_name}" siap diambil` : 'Spreadsheet belum diatur'}
              </p>
              <p className="text-xs text-slate-400 mt-1 mb-3">
                {file && readAt
                  ? `Diambil ${formatDate(readAt)}. Klik Ambil Data lagi kalau sheet-nya berubah.`
                  : sheet?.sheet_ready
                    ? 'Klik Ambil Data, atau tarik file .xlsx ke sini.'
                    : sheet?.can_edit_sheet
                      ? 'Isi link spreadsheet sekali saja, atau tarik file .xlsx ke sini.'
                      : 'Minta admin mengisi link spreadsheet, atau tarik file .xlsx ke sini.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void takeFromSheet()}
                  disabled={busy || !sheet?.sheet_ready}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
                >
                  {fetching || loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
                  {fetching || loading ? 'Membaca...' : 'Ambil Data'}
                </button>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={busy}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  Upload File
                </button>
                {sheet?.can_edit_sheet ? (
                  <button
                    type="button"
                    onClick={() => setSheetForm({ url: sheet.sheet_url || '', name: sheet.sheet_name })}
                    disabled={busy}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Settings2 className="w-4 h-4" />
                    Atur Spreadsheet
                  </button>
                ) : null}
              </div>
            </>
          )}
          <input ref={inputRef} type="file" accept=".xlsx" className="hidden" onChange={(event) => handleFile(event.target.files?.[0])} />
        </div>
      </div>

      {needsStockStart ? (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-xl px-4 py-3 mb-6">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <p>Tanggal mulai potong stok belum diisi. Isi dulu setelah stok fisik dihitung, atau centang &quot;Data saja&quot;.</p>
        </div>
      ) : null}

      {orders.length > 0 ? (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 border-b border-slate-200">
            <div className="flex flex-wrap gap-2">
              {tabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${filter === tab.key ? 'bg-purple-600 border-purple-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-purple-300'}`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || savable === 0 || needsStockStart}
              className="flex items-center justify-center gap-2 px-5 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 shrink-0"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {saving ? 'Menyimpan...' : `Simpan ${savable} Pesanan`}
            </button>
          </div>

          {stockSummary.length > 0 ? (
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs text-slate-600 space-y-1">
              <p className="font-bold text-slate-700">Stok yang akan dipotong</p>
              {stockSummary.map(({ warehouse, products }) => (
                <p key={warehouse}><b>{warehouse}</b>: {products.map(([name, qty]) => `${name} ${formatNumber(qty)}`).join(', ')}</p>
              ))}
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  <th className="p-3">Baris</th>
                  <th className="p-3">Pesanan</th>
                  <th className="p-3">Isi</th>
                  <th className="p-3">Gudang</th>
                  <th className="p-3 text-right">Harga</th>
                  <th className="p-3">Ekspedisi</th>
                  <th className="p-3">Hasil</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleOrders.map((order) => (
                  <tr key={order.row} className="align-top">
                    <td className="p-3 text-slate-400">{order.row}</td>
                    <td className="p-3">
                      <p className="font-semibold text-slate-700">{order.order_code}</p>
                      <p className="text-xs text-slate-500">{order.marketplace} · {order.store_name || '-'}</p>
                      <p className="text-xs text-slate-400">{formatDate(order.ordered_at)}</p>
                    </td>
                    <td className="p-3">
                      {order.items.map((item, index) => (
                        <p key={index} className={item.product_id ? 'text-slate-700' : 'text-amber-600'}>
                          {item.qty}× {item.product_name}{item.price === 0 ? <span className="text-xs text-slate-400"> (gratis)</span> : null}
                        </p>
                      ))}
                    </td>
                    <td className="p-3">
                      <p className="text-slate-700">{order.warehouse_name || '-'}</p>
                      <p className="text-xs text-slate-400">{order.marketplace_warehouse}</p>
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <p className="text-slate-700">Rp {formatNumber(order.total_product_price)}</p>
                      <p className="text-xs text-slate-400">{MARKETPLACE_PAYMENT_LABELS[order.payment_method] || order.payment_method}</p>
                    </td>
                    <td className="p-3">
                      <p className="text-slate-700">{order.courier_name || '-'}</p>
                      <p className="text-xs text-slate-400">{order.tracking_number || 'Belum ada resi'}</p>
                    </td>
                    <td className="p-3 max-w-sm">
                      <span className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-bold ${ACTION_BADGES[order.action]}`}>{ACTION_LABELS[order.action]}</span>
                      {order.action === 'create' ? (
                        <span className="ml-1.5 text-xs text-slate-500">{order.cuts_stock ? 'potong stok' : 'tidak potong stok'}</span>
                      ) : null}
                      {order.errors.map((text) => <p key={text} className="text-xs text-red-600 mt-1">{text}</p>)}
                      {order.changes.map((text) => <p key={text} className="text-xs text-blue-600 mt-1">{text}</p>)}
                      {order.warnings.map((text) => <p key={text} className="text-xs text-amber-600 mt-1">{text}</p>)}
                    </td>
                  </tr>
                ))}
                {visibleOrders.length === 0 ? (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-400">Tidak ada pesanan di kelompok ini.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-400 text-center py-8">
          Pesanan akan tampil di sini untuk dicek sebelum disimpan. Yang sudah disimpan ada di <Link href="/data_marketplace" className="text-purple-600 font-semibold hover:underline">Data Marketplace</Link>.
        </p>
      )}
    </div>
  );
}
