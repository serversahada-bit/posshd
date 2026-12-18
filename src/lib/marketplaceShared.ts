// Tipe & label Data Marketplace yang dipakai bersama oleh halaman (browser) dan API.

export const MARKETPLACE_PERMISSION = 'marketplace';
export const MARKETPLACE_SHEET_NAME = 'For Orider MP';

// Nama sheet di file Excel dipotong 31 karakter, jadi cukup dibandingkan sampai situ.
const normSheetName = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 31).trim();
export const sameSheetName = (a: string, b: string) => normSheetName(a) === normSheetName(b);
export const MARKETPLACE_MAX_ORDERS = 5000;

export const MARKETPLACE_STATUSES = ['pending', 'processing', 'ready_to_ship', 'shipped', 'completed', 'rts', 'problem', 'cancelled'] as const;
export type MarketplaceOrderStatus = (typeof MARKETPLACE_STATUSES)[number];

export const MARKETPLACE_STATUS_LABELS: Record<MarketplaceOrderStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  ready_to_ship: 'Ready To Ship',
  shipped: 'Shipped',
  completed: 'Completed',
  rts: 'RTS',
  problem: 'Problem',
  cancelled: 'Cancelled',
};

export const isMarketplaceOrderStatus = (value: unknown): value is MarketplaceOrderStatus =>
  (MARKETPLACE_STATUSES as readonly string[]).includes(String(value));

// Barang masih di gudang: batal dari status ini mengembalikan stok otomatis.
export const BEFORE_SHIPPED_STATUSES: readonly MarketplaceOrderStatus[] = ['pending', 'processing', 'ready_to_ship'];

// none = data saja, deducted = stok sudah dipotong, returned = stok sudah dikembalikan karena batal.
export type MarketplaceStockState = 'none' | 'deducted' | 'returned';

export const MARKETPLACE_PAYMENT_LABELS: Record<string, string> = { cod: 'COD', prepaid: 'Prepaid' };

// Pesanan yang menurut marketplace sudah batal/retur (istilahnya berbeda per marketplace).
const CANCELLED_PATTERN = /batal|cancel|retur|refund|\brts\b|failed|gagal/i;
export const isCancelledInMarketplace = (status: string | null | undefined) => CANCELLED_PATTERN.test(status || '');

export type MarketplaceItem = {
  product_id: number | null;
  product_name: string;
  qty: number;
  price: number;
};

// create = pesanan baru, update = sudah ada & ada data yang diperbarui, same = sudah ada & tidak berubah, error = tidak disimpan.
export type MarketplacePreviewAction = 'create' | 'update' | 'same' | 'error';

export type MarketplacePreviewOrder = {
  row: number;
  order_code: string;
  marketplace: string;
  store_name: string;
  marketplace_warehouse: string;
  warehouse_name: string | null;
  customer_name: string;
  ordered_at: string | null;
  payment_method: string;
  courier_name: string;
  tracking_number: string;
  marketplace_status: string;
  items: MarketplaceItem[];
  total_qty: number;
  total_product_price: number;
  revenue: number;
  action: MarketplacePreviewAction;
  cuts_stock: boolean;
  changes: string[];
  warnings: string[];
  errors: string[];
};

export type MarketplaceOrderRow = {
  id: number;
  order_code: string;
  marketplace: string;
  store_name: string | null;
  warehouse_id: number | null;
  warehouse_name: string | null;
  marketplace_warehouse: string | null;
  order_status: MarketplaceOrderStatus;
  marketplace_status: string | null;
  customer_name: string | null;
  whatsapp_number: string | null;
  address: string | null;
  city: string | null;
  district: string | null;
  province: string | null;
  total_qty: number;
  total_product_price: number;
  revenue: number;
  payment_method: string | null;
  courier_name: string | null;
  tracking_number: string | null;
  stock_state: MarketplaceStockState;
  ordered_at: string;
  processing_at: string;
  last_update: string;
  items: MarketplaceItem[];
};

export type MarketplaceDateColumn = 'ordered_at' | 'processing_at';

export type MarketplaceFilters = {
  q?: string;
  status?: string;
  marketplace?: string;
  warehouseId?: string;
  payment?: string;
  dateBy?: string;
  startDate?: string;
  endDate?: string;
  attention?: string;
};
