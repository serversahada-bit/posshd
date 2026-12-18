'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Swal from 'sweetalert2';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

type Warehouse = { id: number; warehouse_name: string };
type LinkedGift = {
  gift_id: number;
  gift_name: string;
  sku: string | null;
  product_id: number;
  product_name: string;
  product_stocks: Record<string, number>;
  gift_stocks: Record<string, number>;
};
type Direction = 'to_gift' | 'to_product';

const DIRECTIONS: Array<{ value: Direction; label: string; description: string }> = [
  { value: 'to_gift', label: 'Produk ke Hadiah', description: 'Sisihkan stok produk untuk jatah hadiah' },
  { value: 'to_product', label: 'Hadiah ke Produk', description: 'Kembalikan sisa jatah hadiah ke stok produk' },
];

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');
const formatNumber = (value: number) => value.toLocaleString('id-ID');

const toDatetimeLocalValue = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function StockPreview({ label, name, before, after }: { label: string; name: string; before: number; after: number }) {
  return (
    <div className="flex-1 rounded-lg border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-sm font-bold text-slate-700 mb-2">{name}</p>
      <p className="flex items-center gap-2 text-lg font-bold text-slate-500">
        {formatNumber(before)}
        <ArrowRight className="w-4 h-4 text-slate-400" />
        <span className={after < 0 ? 'text-red-500' : 'text-slate-800'}>{formatNumber(after)}</span>
      </p>
    </div>
  );
}

export default function GiftAllocationForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const [loadingData, setLoadingData] = useState(true);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [gifts, setGifts] = useState<LinkedGift[]>([]);

  const [direction, setDirection] = useState<Direction>('to_gift');
  const [giftId, setGiftId] = useState<number | ''>(() => Number(searchParams.get('gift')) || '');
  const [warehouseId, setWarehouseId] = useState<number | ''>(() => Number(searchParams.get('gudang')) || '');
  const [jumlah, setJumlah] = useState<number | ''>('');
  const [occurredAt, setOccurredAt] = useState(() => toDatetimeLocalValue(new Date()));
  const [catatan, setCatatan] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetch('/api/inventory/allocate', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (!json.success) throw new Error(json.message);
        setWarehouses(json.data.warehouses);
        setGifts(json.data.gifts);
      })
      .catch((error: unknown) => {
        Swal.fire('Gagal', getErrorMessage(error), 'error');
      })
      .finally(() => setLoadingData(false));
  }, []);

  const selectedGift = gifts.find((gift) => gift.gift_id === giftId);
  const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === warehouseId);
  const productStock = selectedGift?.product_stocks[String(warehouseId)] ?? 0;
  const giftStock = selectedGift?.gift_stocks[String(warehouseId)] ?? 0;
  const available = direction === 'to_gift' ? productStock : giftStock;
  const giftDelta = direction === 'to_gift' ? Number(jumlah || 0) : -Number(jumlah || 0);
  const isOverLimit = Boolean(selectedGift && selectedWarehouse) && Number(jumlah || 0) > available;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedGift || !selectedWarehouse || !jumlah || isOverLimit) return;

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/inventory/allocate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction,
          gift_id: giftId,
          warehouse_id: warehouseId,
          quantity: Number(jumlah),
          reason: catatan.trim() || null,
          occurred_at: occurredAt ? new Date(occurredAt).toISOString() : null,
          user_id: user?.id,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.message);

      Swal.fire('Berhasil', json.message, 'success');
      router.push('/inventori/flow');
    } catch (error) {
      Swal.fire('Gagal', getErrorMessage(error), 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="p-6 max-w-3xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Alokasi Hadiah</h1>
          <p className="text-sm text-slate-400 mt-1">
            <Link href="/inventori/flow" className="text-purple-600 hover:underline">Inventory Flow</Link> / Alokasi Hadiah
          </p>
        </div>
        <Link href="/inventori/flow" className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-colors">
          Cancel
        </Link>
      </div>

      {!loadingData && gifts.length === 0 ? (
        <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Belum ada hadiah yang terhubung ke Produk Utama. Buka menu{' '}
          <Link href="/gifts" className="font-semibold underline">Hadiah</Link>, klik Edit, lalu pilih Produk Utamanya.
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {DIRECTIONS.map((option) => (
            <label
              key={option.value}
              className={`flex items-start gap-3 rounded-lg border p-4 cursor-pointer transition-colors ${direction === option.value ? 'border-purple-400 bg-purple-50' : 'border-slate-200 hover:bg-slate-50'}`}
            >
              <input
                type="radio"
                name="direction"
                value={option.value}
                checked={direction === option.value}
                onChange={() => setDirection(option.value)}
                className="mt-1 accent-purple-600"
              />
              <span>
                <span className="block text-sm font-bold text-slate-700">{option.label}</span>
                <span className="block text-xs text-slate-500 mt-0.5">{option.description}</span>
              </span>
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label htmlFor="alokasi-hadiah" className="block text-xs font-medium text-slate-500 mb-1">Hadiah <span className="text-red-500">*</span></label>
            <select
              id="alokasi-hadiah"
              required
              value={selectedGift ? giftId : ''}
              disabled={loadingData}
              onChange={(event) => setGiftId(Number(event.target.value))}
              className="w-full border border-slate-300 text-slate-800 text-sm rounded-lg outline-none focus:ring-1 focus:ring-purple-300 px-3 py-2.5 bg-white disabled:bg-slate-50"
            >
              <option value="" disabled>{loadingData ? 'Memuat...' : 'Pilih Hadiah'}</option>
              {gifts.map((gift) => (
                <option key={gift.gift_id} value={gift.gift_id}>{gift.gift_name}{gift.sku ? ` (${gift.sku})` : ''}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="alokasi-gudang" className="block text-xs font-medium text-slate-500 mb-1">Gudang <span className="text-red-500">*</span></label>
            <select
              id="alokasi-gudang"
              required
              value={selectedWarehouse ? warehouseId : ''}
              disabled={loadingData}
              onChange={(event) => setWarehouseId(Number(event.target.value))}
              className="w-full border border-slate-300 text-slate-800 text-sm rounded-lg outline-none focus:ring-1 focus:ring-purple-300 px-3 py-2.5 bg-white disabled:bg-slate-50"
            >
              <option value="" disabled>{loadingData ? 'Memuat...' : 'Pilih Gudang'}</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.warehouse_name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="alokasi-jumlah" className="block text-xs font-medium text-slate-500 mb-1">Jumlah <span className="text-red-500">*</span></label>
            <input
              id="alokasi-jumlah"
              type="number"
              required
              min="1"
              step="1"
              value={jumlah}
              onChange={(event) => setJumlah(event.target.value === '' ? '' : Number(event.target.value))}
              placeholder="Contoh: 500"
              className="w-full border border-slate-300 rounded-lg px-4 py-2.5 focus:ring-1 focus:ring-purple-300 outline-none text-sm"
            />
            {isOverLimit ? (
              <p className="text-xs text-red-500 mt-1">Melebihi stok {direction === 'to_gift' ? 'produk' : 'hadiah'} yang tersedia ({formatNumber(available)}).</p>
            ) : null}
          </div>

          <div>
            <label htmlFor="alokasi-waktu" className="block text-xs font-medium text-slate-500 mb-1">Waktu Alokasi <span className="text-red-500">*</span></label>
            <input
              id="alokasi-waktu"
              type="datetime-local"
              required
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
              className="w-full border border-slate-300 rounded-lg px-4 py-2.5 focus:ring-1 focus:ring-purple-300 outline-none text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="alokasi-catatan" className="block text-xs font-medium text-slate-500 mb-1">Catatan Tambahan</label>
            <textarea
              id="alokasi-catatan"
              value={catatan}
              onChange={(event) => setCatatan(event.target.value)}
              rows={3}
              placeholder="Masukan catatan (jika ada)"
              className="w-full border border-slate-300 rounded-lg px-4 py-2.5 focus:ring-1 focus:ring-purple-300 outline-none text-sm"
            />
          </div>
        </div>

        {selectedGift && selectedWarehouse ? (
          <div className="flex flex-col md:flex-row gap-3 rounded-xl bg-slate-50 p-4">
            <StockPreview label="Stok Produk" name={selectedGift.product_name} before={productStock} after={productStock - giftDelta} />
            <StockPreview label="Stok Hadiah" name={selectedGift.gift_name} before={giftStock} after={giftStock + giftDelta} />
          </div>
        ) : null}

        <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
          <Link href="/inventori/flow" className="px-5 py-2.5 rounded-xl border border-slate-300 text-slate-600 font-semibold text-sm hover:bg-slate-50 transition-colors">
            Cancel
          </Link>
          <button type="submit" disabled={loadingData || isSubmitting || isOverLimit} className="px-6 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-sm transition-colors disabled:opacity-60">
            {isSubmitting ? 'Menyimpan...' : direction === 'to_gift' ? 'Alokasikan ke Hadiah' : 'Kembalikan ke Produk'}
          </button>
        </div>
      </form>
    </div>
  );
}
