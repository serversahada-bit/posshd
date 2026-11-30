'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Select, { components, type MultiValueProps } from 'react-select';
import { useAuth } from '@/contexts/AuthContext';
import Swal from 'sweetalert2';
import { ExternalLink, Check, X, Search, SlidersHorizontal } from 'lucide-react';
import type { ItemMatchMode } from '@/lib/olahanItemFilter';

const getProofUrl = (value?: string | null) => {
  if (!value) {
    return '';
  }

  if (value.startsWith('http://') || value.startsWith('https://')) {
    return value;
  }

  return `/${value.replace(/^\/+/, '')}`;
};

// Harus sama dengan NO_COURIER di /api/validasi_pembayaran.
const NO_COURIER = '__none__';
const SEARCH_DEBOUNCE_MS = 500;

type FilterOption = { value: string; label: string };
type UserFilterOption = { id: number; name: string | null; email: string; role: string };
type WarehouseFilterOption = { id: number; warehouse_name: string };
type ProductFilterOption = { id: number; product_name: string };
type GiftFilterOption = { id: number; gift_name: string };

// Semua filter disimpan di URL supaya tetap ada saat refresh dan bisa dibagikan lewat link.
type FatFilters = {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  creatorIds: string[];
  warehouseIds: string[];
  couriers: string[];
  productIds: string[];
  giftNames: string[];
  itemMatch: ItemMatchMode;
};

type MultiFilterKey = 'creatorIds' | 'warehouseIds' | 'couriers' | 'productIds' | 'giftNames';

const EMPTY_FILTERS: FatFilters = {
  startDate: '',
  startTime: '',
  endDate: '',
  endTime: '',
  creatorIds: [],
  warehouseIds: [],
  couriers: [],
  productIds: [],
  giftNames: [],
  itemMatch: 'all',
};

const readFilters = (params: URLSearchParams): FatFilters => {
  const startDate = params.get('start_date') || '';
  const endDate = params.get('end_date') || '';
  return {
    startDate,
    startTime: startDate ? params.get('start_time') || '' : '',
    endDate,
    endTime: endDate ? params.get('end_time') || '' : '',
    creatorIds: params.getAll('creator_id'),
    warehouseIds: params.getAll('warehouse_id'),
    couriers: params.getAll('courier_name'),
    productIds: params.getAll('product_id'),
    giftNames: params.getAll('gift_name'),
    itemMatch: params.get('item_match') === 'any' ? 'any' : 'all',
  };
};

// Dipakai untuk URL halaman sekaligus query ke API, jadi nama parameternya sama.
const buildQuery = (filters: FatFilters, search: string) => {
  const query = new URLSearchParams();
  if (search) query.set('search', search);
  if (filters.startDate) query.set('start_date', filters.startDate);
  if (filters.startDate && filters.startTime) query.set('start_time', filters.startTime);
  if (filters.endDate) query.set('end_date', filters.endDate);
  if (filters.endDate && filters.endTime) query.set('end_time', filters.endTime);
  filters.creatorIds.forEach((value) => query.append('creator_id', value));
  filters.warehouseIds.forEach((value) => query.append('warehouse_id', value));
  filters.couriers.forEach((value) => query.append('courier_name', value));
  filters.productIds.forEach((value) => query.append('product_id', value));
  filters.giftNames.forEach((value) => query.append('gift_name', value));
  if ((filters.productIds.length > 0 || filters.giftNames.length > 0) && filters.itemMatch === 'any') {
    query.set('item_match', 'any');
  }
  return query.toString();
};

const countActiveFilters = (filters: FatFilters) =>
  [
    filters.startDate || filters.endDate,
    filters.creatorIds.length,
    filters.warehouseIds.length,
    filters.couriers.length,
    filters.productIds.length,
    filters.giftNames.length,
  ].filter(Boolean).length;

const filterSelectStyles = {
  control: (base: Record<string, unknown>) => ({
    ...base,
    borderRadius: '0.5rem',
    borderColor: '#cbd5e1',
    minHeight: '2.375rem',
    boxShadow: 'none',
    flexWrap: 'nowrap' as const,
    '&:hover': { borderColor: '#94a3b8' },
  }),
  valueContainer: (base: Record<string, unknown>) => ({ ...base, flexWrap: 'nowrap' as const }),
  menuPortal: (base: Record<string, unknown>) => ({ ...base, zIndex: 200 }),
};

// Merangkum chip yang dipilih menjadi "N dipilih" supaya tinggi kontrol tetap satu baris (sama seperti Data Pesanan).
const CompactMultiValue = (props: MultiValueProps<FilterOption, true>) => {
  if (props.index > 0) {
    return null;
  }

  const selected = props.getValue();
  if (selected.length > 1) {
    return <components.MultiValue {...props}>{`${selected.length} dipilih`}</components.MultiValue>;
  }

  return <components.MultiValue {...props} />;
};

// useSearchParams perlu dibungkus Suspense supaya build production tidak gagal saat prerender.
export default function ValidasiPembayaranPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-400">Memuat data...</div>}>
      <ValidasiPembayaranContent />
    </Suspense>
  );
}

function ValidasiPembayaranContent() {
  const { user } = useAuth();
  const canValidate = user?.role !== 'cs' && user?.role !== 'cs_crm';
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();

  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter aktif dibaca langsung dari URL; draft hanya dipakai selama modal Filter terbuka.
  const filters = useMemo(() => readFilters(new URLSearchParams(searchParamsString)), [searchParamsString]);
  const urlSearch = useMemo(() => (new URLSearchParams(searchParamsString).get('search') || '').trim(), [searchParamsString]);
  const activeFilterCount = countActiveFilters(filters);
  const hasAnyFilter = activeFilterCount > 0 || Boolean(urlSearch);

  const [searchInput, setSearchInput] = useState(urlSearch);
  const lastPushedSearch = useRef(urlSearch);
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [draft, setDraft] = useState<FatFilters>(EMPTY_FILTERS);

  const [users, setUsers] = useState<UserFilterOption[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseFilterOption[]>([]);
  const [couriers, setCouriers] = useState<string[]>([]);
  const [products, setProducts] = useState<ProductFilterOption[]>([]);
  const [gifts, setGifts] = useState<GiftFilterOption[]>([]);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<any>(null);
  const [idReff, setIdReff] = useState('');
  const [idReffWarning, setIdReffWarning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const debounceTimer = useRef<NodeJS.Timeout | null>(null);
  const requiresIdReff = selectedPayment?.payment_method === 'bank_transfer';

  // Items modal state
  const [isItemsModalOpen, setIsItemsModalOpen] = useState(false);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [selectedItems, setSelectedItems] = useState<any[]>([]);
  const [selectedTotals, setSelectedTotals] = useState<any>(null);
  const [selectedOrderCode, setSelectedOrderCode] = useState('');
  const [selectedProofUrl, setSelectedProofUrl] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);

  const formatCurrency = (value: number) => `Rp ${Number(value || 0).toLocaleString('id-ID')}`;

  const replaceUrl = useCallback((nextFilters: FatFilters, nextSearch: string) => {
    lastPushedSearch.current = nextSearch;
    const query = buildQuery(nextFilters, nextSearch);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [router, pathname]);

  // Respons lama diabaikan kalau filter sudah berubah lagi sebelum request sebelumnya selesai.
  // Dipanggil ulang setelah Approve/Reject, jadi filter yang sedang aktif tetap terpakai.
  const requestIdRef = useRef(0);
  const fetchOrders = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const query = buildQuery(filters, urlSearch);
      const res = await fetch('/api/validasi_pembayaran' + (query ? `?${query}` : ''), { cache: 'no-store' });
      const json = await res.json();
      if (requestId !== requestIdRef.current) return;
      if (json.status === 'success') {
        setOrders(json.data || []);
      } else {
        setOrders([]);
        Swal.fire('Error', json.message || 'Gagal mengambil data pembayaran', 'error');
      }
    } catch (error) {
      if (requestId === requestIdRef.current) console.error('Failed to fetch orders:', error);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [filters, urlSearch]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  // Kalau URL berubah dari luar (back/forward, link dibuka), samakan isi kotak search.
  useEffect(() => {
    if (urlSearch !== lastPushedSearch.current) {
      lastPushedSearch.current = urlSearch;
      setSearchInput(urlSearch);
    }
  }, [urlSearch]);

  // Search ID Order otomatis jalan setelah berhenti mengetik.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === lastPushedSearch.current) return;
    const timer = window.setTimeout(() => replaceUrl(filters, trimmed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, filters, replaceUrl]);

  // Opsi dropdown filter, sumbernya sama dengan filter di Data Pesanan.
  useEffect(() => {
    let isMounted = true;

    const load = async <T,>(url: string, label: string, onData: (data: T) => void) => {
      try {
        const response = await fetch(url, { cache: 'no-store' });
        const json: { success: boolean; data?: T; message?: string } = await response.json();
        if (!isMounted) return;
        if (!json.success || !json.data) throw new Error(json.message || `Gagal mengambil data ${label}`);
        onData(json.data);
      } catch (error: unknown) {
        if (isMounted) console.error(`Failed to load ${label} filter options:`, error);
      }
    };

    void load<UserFilterOption[]>('/api/users', 'user', (data) => setUsers(data.filter((item) => item.role !== 'admin')));
    void load<WarehouseFilterOption[]>('/api/warehouses', 'gudang', setWarehouses);
    void load<string[]>('/api/olahan/couriers', 'ekspedisi', setCouriers);
    // status=all supaya produk/hadiah nonaktif tetap bisa dipakai memfilter pesanan lama.
    void load<ProductFilterOption[]>('/api/products?status=all', 'produk', setProducts);
    void load<GiftFilterOption[]>('/api/gifts?status=all', 'hadiah', setGifts);

    return () => {
      isMounted = false;
    };
  }, []);

  const filterOptions: Record<MultiFilterKey, FilterOption[]> = {
    creatorIds: users.map((item) => ({ value: String(item.id), label: item.name || item.email })),
    warehouseIds: warehouses.map((item) => ({ value: String(item.id), label: item.warehouse_name })),
    couriers: [
      ...couriers.map((name) => ({ value: name, label: name })),
      { value: NO_COURIER, label: 'Tanpa Ekspedisi' },
    ],
    productIds: products.map((item) => ({ value: String(item.id), label: item.product_name })),
    giftNames: [...new Set(gifts.map((item) => item.gift_name))].map((name) => ({ value: name, label: name })),
  };

  const openFilterModal = () => {
    setDraft(filters);
    setIsFilterModalOpen(true);
  };

  const applyFilterModal = () => {
    replaceUrl(draft, searchInput.trim());
    setIsFilterModalOpen(false);
  };

  const updateDraft = (patch: Partial<FatFilters>) => setDraft((prev) => ({ ...prev, ...patch }));

  const renderMultiSelect = (label: string, key: MultiFilterKey, placeholder: string) => (
    <div className="w-full">
      <label className="block text-xs font-semibold text-slate-500 mb-1.5">{label}</label>
      <Select
        isMulti
        value={filterOptions[key].filter((option) => draft[key].includes(option.value))}
        onChange={(selected) => updateDraft({ [key]: selected.map((item) => item.value) })}
        options={filterOptions[key]}
        placeholder={placeholder}
        closeMenuOnSelect={false}
        components={{ MultiValue: CompactMultiValue }}
        menuPortalTarget={typeof document !== 'undefined' ? document.body : undefined}
        className="text-sm text-slate-800"
        styles={filterSelectStyles}
      />
    </div>
  );

  // Handle ID Reff check
  useEffect(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);

    if (!requiresIdReff) {
      setIdReffWarning(false);
      return;
    }

    if (idReff.trim().length > 0) {
      debounceTimer.current = setTimeout(async () => {
        try {
          const res = await fetch('/api/validasi_pembayaran/check?check_id_reff=' + encodeURIComponent(idReff.trim()));
          const json = await res.json();
          setIdReffWarning(json.exists === true);
        } catch (e) {
          console.error(e);
        }
      }, 500);
    } else {
      setIdReffWarning(false);
    }

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [idReff, requiresIdReff]);

  const handleViewItems = async (order: any) => {
    setSelectedOrderCode(order.order_code);
    setSelectedItems([]);
    setSelectedTotals(null);
    setSelectedProofUrl(order.payment_proof_url || '');
    setSelectedCustomer(null);
    setIsItemsModalOpen(true);
    setItemsLoading(true);
    try {
      const res = await fetch(`/api/validasi_pembayaran/items?order_id=${order.order_id}&source_table=${order.source_table}`);
      const json = await res.json();
      if (json.status === 'success') {
        setSelectedItems(json.data?.items || []);
        setSelectedTotals(json.data?.totals || null);
        setSelectedCustomer(json.data?.customer || null);
      } else {
        Swal.fire('Error', json.message || 'Gagal mengambil data produk', 'error');
      }
    } catch (e: any) {
      Swal.fire('Error', e.message || 'Gagal mengambil data produk', 'error');
    } finally {
      setItemsLoading(false);
    }
  };

  const handleApproveClick = (order: any) => {
    setSelectedPayment(order);
    setIdReff('');
    setIdReffWarning(false);
    setIsModalOpen(true);
  };

  const handleRejectClick = async (order: any) => {
    const { value: reason, isConfirmed } = await Swal.fire({
      title: 'Tolak Pembayaran',
      input: 'textarea',
      inputLabel: 'Alasan Penolakan',
      inputPlaceholder: 'Masukkan alasan kenapa pembayaran ditolak...',
      showCancelButton: true,
      confirmButtonText: 'Tolak Pembayaran',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#ef4444',
      inputValidator: (value) => {
        if (!value || value.trim() === '') {
          return 'Alasan penolakan wajib diisi!';
        }
      }
    });

    if (!isConfirmed) return;

    try {
      const res = await fetch('/api/validasi_pembayaran', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reject',
          payment_id: order.payment_id,
          source_table: order.source_table,
          reject_reason: reason.trim()
        })
      });
      const json = await res.json();
      if (json.status === 'success') {
        Swal.fire('Berhasil', json.message, 'success');
        fetchOrders();
      } else {
        Swal.fire('Error', json.message, 'error');
      }
    } catch (e: any) {
      Swal.fire('Error', e.message || 'Gagal menolak pembayaran', 'error');
    }
  };

  const submitApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requiresIdReff && !idReff.trim()) {
      Swal.fire('Error', 'ID Reff wajib diisi', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/validasi_pembayaran', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          payment_id: selectedPayment.payment_id,
          source_table: selectedPayment.source_table,
          id_reff: idReff.trim()
        })
      });
      const json = await res.json();
      if (json.status === 'success') {
        Swal.fire('Berhasil', json.message, 'success');
        setIsModalOpen(false);
        fetchOrders();
      } else {
        Swal.fire('Error', json.message, 'error');
      }
    } catch (e: any) {
      Swal.fire('Error', e.message || 'Gagal memvalidasi pembayaran', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-full flex flex-col p-4 md:p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between md:items-center mb-6 gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Validasi FAT</h1>
          <p className="text-sm text-slate-400 mt-1">Halaman untuk memvalidasi pembayaran transfer bank dan approval metode free.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64 md:flex-none">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari ID Order..."
              aria-label="Cari ID Order"
              className="w-full text-sm border border-slate-300 rounded-lg pl-9 pr-8 py-2 bg-white focus:outline-none focus:ring-1 focus:ring-purple-400 focus:border-purple-400"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={openFilterModal}
            className={`shrink-0 inline-flex items-center gap-2 text-sm font-semibold rounded-lg px-3 py-2 border transition-colors ${
              activeFilterCount > 0
                ? 'bg-purple-50 border-purple-300 text-purple-700 hover:bg-purple-100'
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
        </div>
      </div>

      {!loading && hasAnyFilter && (
        <p className="text-xs text-slate-500 mb-2">
          Menampilkan <strong>{orders.length}</strong> pembayaran yang cocok dengan filter.
        </p>
      )}

      {/* Table Section */}
      <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/50">
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Tanggal & Waktu</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">ID Pesanan</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Pelanggan</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Bayar</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Rekening Tujuan</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Bukti Pembayaran / Approval</th>
                <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Status</th>
                {canValidate && (
                  <th className="p-4 text-xs font-semibold text-slate-500 uppercase tracking-wider text-right">Aksi</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={canValidate ? 8 : 7} className="text-center py-12 text-slate-400 text-sm">Memuat data...</td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={canValidate ? 8 : 7} className="text-center py-12 text-slate-400">
                    <div className="flex flex-col items-center justify-center">
                      <Check className="w-10 h-10 text-slate-300 mb-2" />
                      <p className="text-sm">
                        {hasAnyFilter ? 'Tidak ada pembayaran yang cocok dengan filter.' : 'Tidak ada pembayaran yang perlu divalidasi.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                orders.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                    <td className="p-4 text-slate-400 text-xs">
                      {new Date(row.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                    </td>
                    <td className="p-4 text-sm">
                      <button
                        type="button"
                        onClick={() => handleViewItems(row)}
                        className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                      >
                        {row.order_code}
                      </button>
                      <p className="text-[11px] text-slate-500 font-medium mt-0.5">{row.courier_name || '-'}</p>
                    </td>
                    <td className="p-4 font-semibold text-slate-700 text-sm">
                      {row.customer_name}
                    </td>
                    <td className="p-4 font-bold text-emerald-600 text-sm">
                      Rp {Number(row.total_payment).toLocaleString('id-ID')}
                    </td>
                    <td className="p-4">
                      <p className="text-sm font-semibold text-slate-700">{row.bank_name || '-'}</p>
                      <p className="text-[11px] text-slate-500 font-medium">{row.payment_method === 'free' ? 'Free / Tanpa Pembayaran' : 'Bank Transfer'}</p>
                      <p className="text-xs text-slate-500">{row.account_number || ''} - {row.account_name || ''}</p>
                    </td>
                    <td className="p-4">
                      {row.payment_proof_url ? (
                        <a href={getProofUrl(row.payment_proof_url)} target="_blank" rel="noreferrer" className="text-purple-600 hover:text-purple-700 hover:underline text-sm font-medium flex items-center gap-1 w-max">
                          <ExternalLink className="w-4 h-4" />
                          Lihat Bukti
                        </a>
                      ) : (
                        <span className="text-slate-400 text-sm">Tidak ada</span>
                      )}
                    </td>
                    <td className="p-4">
                      {row.payment_status === 'rejected' ? (
                        <div className="flex flex-col gap-1 items-start">
                          <span className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border bg-red-50 text-red-600 border-red-200">Ditolak</span>
                          {row.validated_by_name && (
                            <span className="text-[10px] text-slate-500 font-medium">
                              Oleh: {row.validated_by_name}
                            </span>
                          )}
                          {row.reject_reason && (
                            <span className="text-[10px] text-red-500 font-medium break-words max-w-[150px] leading-tight">
                              Alasan: {row.reject_reason}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border bg-amber-50 text-amber-600 border-amber-200">Menunggu</span>
                      )}
                    </td>
                    {canValidate && (
                      <td className="p-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => handleApproveClick(row)} className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-[11px] font-bold transition-colors shadow-sm">
                            Approve
                          </button>
                          <button onClick={() => handleRejectClick(row)} className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white rounded-lg text-[11px] font-bold transition-colors shadow-sm">
                            Reject
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Filter */}
      {isFilterModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-xl border border-slate-200 overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 shrink-0">
              <h3 className="text-lg font-bold text-slate-800">Filter Validasi FAT</h3>
              <button type="button" onClick={() => setIsFilterModalOpen(false)} className="text-slate-400 hover:text-slate-600 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
              <div className="w-full md:col-span-2 -mb-1">
                <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Rentang tanggal memfilter berdasarkan kolom <strong>Tanggal &amp; Waktu</strong> (waktu pesanan dibuat). Jam bersifat opsional: jika dikosongkan, dihitung dari pukul 00:00 sampai 23:59.
                </p>
              </div>
              <div className="w-full">
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">Tanggal Mulai</label>
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={draft.startDate}
                    onChange={(e) => updateDraft(e.target.value ? { startDate: e.target.value } : { startDate: '', startTime: '' })}
                    className="min-w-0 flex-1 border border-slate-300 rounded-lg px-4 py-2 focus:ring-1 focus:ring-purple-400 outline-none text-sm"
                  />
                  <input
                    type="time"
                    aria-label="Jam Mulai"
                    title={draft.startDate ? 'Jam Mulai (opsional)' : 'Isi tanggal terlebih dahulu'}
                    value={draft.startTime}
                    disabled={!draft.startDate}
                    onChange={(e) => updateDraft({ startTime: e.target.value })}
                    className="w-32 shrink-0 border border-slate-300 rounded-lg px-3 py-2 focus:ring-1 focus:ring-purple-400 outline-none text-sm disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
              <div className="w-full">
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">Tanggal Akhir</label>
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={draft.endDate}
                    onChange={(e) => updateDraft(e.target.value ? { endDate: e.target.value } : { endDate: '', endTime: '' })}
                    className="min-w-0 flex-1 border border-slate-300 rounded-lg px-4 py-2 focus:ring-1 focus:ring-purple-400 outline-none text-sm"
                  />
                  <input
                    type="time"
                    aria-label="Jam Akhir"
                    title={draft.endDate ? 'Jam Akhir (opsional)' : 'Isi tanggal terlebih dahulu'}
                    value={draft.endTime}
                    disabled={!draft.endDate}
                    onChange={(e) => updateDraft({ endTime: e.target.value })}
                    className="w-32 shrink-0 border border-slate-300 rounded-lg px-3 py-2 focus:ring-1 focus:ring-purple-400 outline-none text-sm disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed"
                  />
                </div>
              </div>
              {renderMultiSelect('Nama CS', 'creatorIds', 'Semua CS')}
              {renderMultiSelect('Gudang', 'warehouseIds', 'Semua Gudang')}
              {renderMultiSelect('Ekspedisi', 'couriers', 'Semua Ekspedisi')}
              <div className="hidden md:block" />
              {renderMultiSelect('Produk Utama', 'productIds', 'Semua Produk')}
              {renderMultiSelect('Hadiah', 'giftNames', 'Semua Hadiah')}
              <div className="w-full md:col-span-2 -mt-1">
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">Cara Mencocokkan Produk &amp; Hadiah</label>
                <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-sm font-semibold" role="radiogroup" aria-label="Cara mencocokkan produk dan hadiah">
                  {([
                    { value: 'all', label: 'Harus semua' },
                    { value: 'any', label: 'Salah satu' },
                  ] as const).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={draft.itemMatch === option.value}
                      onClick={() => updateDraft({ itemMatch: option.value })}
                      className={`px-4 py-2 transition-colors ${draft.itemMatch === option.value ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  {draft.itemMatch === 'all'
                    ? 'Pesanan harus memuat semua produk (dan semua hadiah) yang dipilih.'
                    : 'Pesanan cukup memuat salah satu produk (atau salah satu hadiah) yang dipilih.'}
                </p>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex justify-between items-center bg-slate-50/50 shrink-0">
              <button type="button" onClick={() => setDraft(EMPTY_FILTERS)} className="text-red-500 hover:text-red-600 font-semibold text-sm transition-colors">
                Reset Filter
              </button>
              <div className="flex gap-3">
                <button type="button" onClick={() => setIsFilterModalOpen(false)} className="px-5 py-2.5 rounded-xl font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors">Batal</button>
                <button type="button" onClick={applyFilterModal} className="px-5 py-2.5 rounded-xl font-semibold text-white bg-slate-800 hover:bg-slate-900 transition-colors">Terapkan</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Approve */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div className="flex justify-between items-center p-6 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-800">Approve Pembayaran</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={submitApprove} className="p-6 space-y-4 bg-slate-50/50">
              {requiresIdReff ? (
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">ID Reff <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={idReff}
                    onChange={(e) => setIdReff(e.target.value)}
                    required
                    placeholder="Masukkan ID Referensi"
                    className="w-full text-sm border border-slate-300 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-1 focus:ring-purple-400 focus:border-purple-400"
                  />
                  {idReffWarning && (
                    <p className="text-red-500 text-[11px] mt-1.5 font-medium flex items-center gap-1">
                      <X className="w-3 h-3" /> Peringatan: ID Reff ini sudah pernah digunakan!
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                  Metode pembayaran free tidak memerlukan ID Reff. Approval akan langsung menandai bukti approval ini sebagai valid.
                </div>
              )}
              <div className="pt-4 flex justify-end gap-3">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg text-sm transition-colors shadow-sm">
                  Batal
                </button>
                <button type="submit" disabled={isSubmitting} className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white font-semibold rounded-lg text-sm transition-colors shadow-sm flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed">
                  <Check className="w-4 h-4" />
                  {isSubmitting ? 'Memproses...' : 'Konfirmasi Approve'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Detail Produk */}
      {isItemsModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
            <div className="flex justify-between items-center p-6 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-800">Detail Produk</h3>
                <p className="text-xs text-slate-400 mt-0.5">{selectedOrderCode}</p>
              </div>
              <button onClick={() => setIsItemsModalOpen(false)} className="text-slate-400 hover:text-slate-600 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_280px]">
            <div className="p-6 max-h-[70vh] overflow-y-auto">
              {selectedCustomer && (
                <div className="mb-4 pb-4 border-b border-slate-200">
                  <p className="text-sm font-bold text-slate-800">{selectedCustomer.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{selectedCustomer.whatsapp_number}</p>
                  <p className="text-xs text-slate-500 mt-1">{selectedCustomer.address}</p>
                </div>
              )}
              {itemsLoading ? (
                <p className="text-center text-sm text-slate-400 py-8">Memuat data...</p>
              ) : selectedItems.length === 0 ? (
                <p className="text-center text-sm text-slate-400 py-8">Tidak ada produk ditemukan.</p>
              ) : (
                <>
                  <div className="divide-y divide-slate-100">
                    {selectedItems.map((item, idx) => (
                      <div key={idx} className="flex items-start justify-between py-2.5 gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-slate-700">{item.product_name}</span>
                            {item.is_bundle ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold border bg-indigo-50 text-indigo-600 border-indigo-200">Bundle</span>
                            ) : item.is_gift ? (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold border bg-emerald-50 text-emerald-600 border-emerald-200">Hadiah</span>
                            ) : null}
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">{item.qty} x {formatCurrency(item.price)}</p>
                        </div>
                        <span className="text-sm font-bold text-slate-800 shrink-0">
                          {formatCurrency(Number(item.price || 0) * Number(item.qty || 0) - Number(item.discount || 0))}
                        </span>
                      </div>
                    ))}
                  </div>

                  {selectedTotals && (
                    <div className="mt-4 pt-4 border-t border-slate-200 space-y-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-500">Harga Produk</span>
                        <span className="font-medium text-slate-700">{formatCurrency(selectedTotals.product_price)}</span>
                      </div>
                      {selectedTotals.product_discount > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Diskon Produk</span>
                          <span className="font-medium text-rose-600">- {formatCurrency(selectedTotals.product_discount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-500">Ongkir</span>
                        <span className="font-medium text-slate-700">{formatCurrency(selectedTotals.shipping_cost)}</span>
                      </div>
                      {selectedTotals.shipping_discount > 0 && (
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-500">Diskon Ongkir</span>
                          <span className="font-medium text-rose-600">- {formatCurrency(selectedTotals.shipping_discount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-500">Fee COD</span>
                        <span className="font-medium text-slate-700">{formatCurrency(selectedTotals.cod_fee)}</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-slate-500">Biaya Lainnya</span>
                        <span className="font-medium text-slate-700">{formatCurrency(selectedTotals.other_fee)}</span>
                      </div>
                      <div className="flex justify-between text-sm pt-2 mt-1 border-t border-dashed border-slate-200">
                        <span className="font-bold text-slate-800">Total Pembayaran</span>
                        <span className="font-black text-purple-600">{formatCurrency(selectedTotals.total_payment)}</span>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="p-6 border-t md:border-t-0 md:border-l border-slate-100 bg-slate-50/50 flex flex-col">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Bukti Transfer</p>
              {selectedProofUrl ? (
                <a href={getProofUrl(selectedProofUrl)} target="_blank" rel="noreferrer" className="block group">
                  <img
                    src={getProofUrl(selectedProofUrl)}
                    alt="Bukti Transfer"
                    className="w-full rounded-xl border border-slate-200 object-contain max-h-64 bg-white group-hover:opacity-90 transition-opacity"
                  />
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-purple-600 group-hover:underline">
                    <ExternalLink className="w-3.5 h-3.5" /> Lihat ukuran penuh
                  </span>
                </a>
              ) : (
                <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white py-10">
                  <p className="text-sm text-slate-400">Tidak ada bukti transfer</p>
                </div>
              )}
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
