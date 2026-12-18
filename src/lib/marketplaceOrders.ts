import { cookies } from 'next/headers';

import { Prisma } from '@prisma/client';

import prisma from '@/lib/db';
import { buildDateTimeRangeCondition } from '@/lib/dateTimeRangeFilter';
import { stockNeeds, type ResolvedMarketplaceOrder } from '@/lib/marketplaceImport';
import {
  BEFORE_SHIPPED_STATUSES,
  MARKETPLACE_PERMISSION,
  isMarketplaceOrderStatus,
  type MarketplaceFilters,
  type MarketplaceOrderRow,
  type MarketplaceOrderStatus,
  type MarketplaceStockState,
} from '@/lib/marketplaceShared';

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Hak akses (sama dengan menu Marketplace di Sidebar)
// ---------------------------------------------------------------------------

const parsePermissions = (value: string | null): string[] => {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

export async function requireMarketplaceAccess(): Promise<{ userId: number; isAdmin: boolean; denied: null } | { userId: null; isAdmin: false; denied: Response }> {
  const deny = (message: string, status: number) => ({ userId: null, isAdmin: false as const, denied: Response.json({ success: false, message }, { status }) });
  const cookieStore = await cookies();
  const userId = Number(cookieStore.get('sahada_user_id')?.value || 0);
  if (!userId) return deny('Silakan login terlebih dahulu.', 401);

  const [user] = await prisma.$queryRawUnsafe<Array<{ role: string | null; permissions: string | null }>>('SELECT role, permissions FROM users WHERE id = ? LIMIT 1', userId);
  if (!user) return deny('Silakan login terlebih dahulu.', 401);
  const isAdmin = user.role === 'admin' || user.role === 'owner';
  if (isAdmin || parsePermissions(user.permissions).includes(MARKETPLACE_PERMISSION)) {
    return { userId, isAdmin, denied: null };
  }
  return deny('Anda tidak memiliki akses Marketplace.', 403);
}

export async function logMarketplaceActivity(db: Pick<Tx, 'activity_logs'>, userId: number, action: string, details: string) {
  await db.activity_logs.create({ data: { user_id: userId, action, target: 'Data Marketplace', details } });
}

// ---------------------------------------------------------------------------
// Tanggal mulai potong stok (global_settings), disimpan sebagai waktu WIB "YYYY-MM-DDTHH:MM"
// ---------------------------------------------------------------------------

const STOCK_START_KEY = 'marketplace_stock_start';
const STOCK_START_PATTERN = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

export const parseStockStart = (value: string | null): Date | null => {
  if (!value || !STOCK_START_PATTERN.test(value)) return null;
  const date = new Date(`${value}:00+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

export async function getStockStart(): Promise<string | null> {
  const row = await prisma.global_settings.findUnique({ where: { key: STOCK_START_KEY } });
  return row && parseStockStart(row.value) ? row.value : null;
}

export async function saveStockStart(value: string) {
  if (!parseStockStart(value)) throw new Error('Tanggal mulai potong stok tidak valid.');
  await prisma.global_settings.upsert({ where: { key: STOCK_START_KEY }, update: { value }, create: { key: STOCK_START_KEY, value } });
}

// ---------------------------------------------------------------------------
// Stok
// ---------------------------------------------------------------------------

type StockItem = { product_id: number | null; product_name: string; qty: number };

async function deductStock(tx: Tx, warehouseId: number, items: StockItem[]) {
  for (const { productId, qty } of stockNeeds(items)) {
    // Syarat stock >= qty di query yang sama: dua import bersamaan tidak bisa membuat stok minus.
    const updated = await tx.$executeRawUnsafe(
      'UPDATE warehouse_stock SET stock = stock - ? WHERE product_id = ? AND warehouse_id = ? AND stock >= ?',
      qty, productId, warehouseId, qty,
    );
    if (!updated) {
      const name = items.find((item) => item.product_id === productId)?.product_name ?? `#${productId}`;
      throw new Error(`Stok ${name} tidak cukup (butuh ${qty}).`);
    }
  }
}

async function returnStock(tx: Tx, warehouseId: number, items: StockItem[]) {
  for (const { productId, qty } of stockNeeds(items)) {
    await tx.$executeRawUnsafe(
      'INSERT INTO warehouse_stock (product_id, warehouse_id, stock) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE stock = stock + VALUES(stock)',
      productId, warehouseId, qty,
    );
  }
}

// ---------------------------------------------------------------------------
// Simpan hasil import
// ---------------------------------------------------------------------------

const TX_OPTIONS = { maxWait: 15000, timeout: 60000 };

export async function createMarketplaceOrder({ parsed, preview, warehouse }: ResolvedMarketplaceOrder, userId: number) {
  if (!warehouse || !parsed.ordered_at) throw new Error('Data pesanan belum lengkap.');
  const now = new Date();
  const columns: Record<string, unknown> = {
    order_code: parsed.order_code,
    marketplace: parsed.marketplace,
    store_name: parsed.store_name || null,
    warehouse_id: warehouse.id,
    marketplace_warehouse: parsed.marketplace_warehouse || null,
    warehouse_code: parsed.warehouse_code || null,
    order_status: 'processing',
    marketplace_status: parsed.marketplace_status || null,
    customer_name: parsed.customer_name || null,
    whatsapp_number: parsed.whatsapp_number || null,
    address: parsed.address || null,
    city: parsed.city || null,
    district: parsed.district || null,
    province: parsed.province || null,
    weight: parsed.weight,
    total_qty: preview.total_qty,
    total_product_price: preview.total_product_price,
    revenue: parsed.revenue,
    payment_method: parsed.payment_method || null,
    courier_name: parsed.courier_name || null,
    tracking_number: parsed.tracking_number || null,
    package_content: parsed.package_content || null,
    keterangan: parsed.keterangan || null,
    stock_state: preview.cuts_stock ? 'deducted' : 'none',
    created_by_user_id: userId,
    ordered_at: parsed.ordered_at,
    processing_at: now,
    last_update: now,
    created_at: now,
  };
  const names = Object.keys(columns);

  await prisma.$transaction(async (tx) => {
    // Pesanan disimpan lebih dulu: kalau nomornya ternyata sudah ada, transaksi batal sebelum stok tersentuh.
    await tx.$executeRawUnsafe(`INSERT INTO marketplace_orders (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(columns));
    const [created] = await tx.$queryRawUnsafe<Array<{ id: number }>>('SELECT id FROM marketplace_orders WHERE order_code = ?', parsed.order_code);
    for (const item of preview.items) {
      await tx.$executeRawUnsafe(
        'INSERT INTO marketplace_order_items (order_id, product_id, product_name, qty, price) VALUES (?, ?, ?, ?, ?)',
        Number(created.id), item.product_id, item.product_name, item.qty, item.price,
      );
    }
    if (preview.cuts_stock) await deductStock(tx, warehouse.id, preview.items);
  }, TX_OPTIONS);
}

export async function updateMarketplaceOrder({ existingId, updates }: ResolvedMarketplaceOrder) {
  const columns = Object.keys(updates);
  if (!existingId || columns.length === 0) return;
  await prisma.$executeRawUnsafe(
    `UPDATE marketplace_orders SET ${columns.map((column) => `${column} = ?`).join(', ')}, last_update = ? WHERE id = ?`,
    ...Object.values(updates), new Date(), existingId,
  );
}

// ---------------------------------------------------------------------------
// Ubah status & hapus
// ---------------------------------------------------------------------------

type LockedOrder = { id: number; order_code: string; order_status: MarketplaceOrderStatus; stock_state: MarketplaceStockState; warehouse_id: number | null };

async function lockOrders(tx: Tx, ids: number[]) {
  const marks = ids.map(() => '?').join(',');
  const orders = await tx.$queryRawUnsafe<LockedOrder[]>(
    `SELECT id, order_code, order_status, stock_state, warehouse_id FROM marketplace_orders WHERE id IN (${marks}) ORDER BY id FOR UPDATE`, ...ids,
  );
  const items = await tx.$queryRawUnsafe<Array<StockItem & { order_id: number }>>(
    `SELECT order_id, product_id, product_name, qty FROM marketplace_order_items WHERE order_id IN (${marks})`, ...ids,
  );
  return orders.map((order) => ({
    ...order,
    id: Number(order.id),
    warehouse_id: order.warehouse_id === null ? null : Number(order.warehouse_id),
    items: items
      .filter((item) => Number(item.order_id) === Number(order.id))
      .map((item) => ({ product_id: item.product_id === null ? null : Number(item.product_id), product_name: item.product_name, qty: Number(item.qty) })),
  }));
}

const requireWarehouse = (order: { order_code: string; warehouse_id: number | null }) => {
  if (!order.warehouse_id) throw new Error(`Pesanan ${order.order_code}: gudangnya sudah dihapus, stok tidak bisa disesuaikan.`);
  return order.warehouse_id;
};

const listCodes = (codes: string[]) => (codes.length > 100 ? `${codes.slice(0, 100).join(', ')}, ...` : codes.join(', '));

export async function changeMarketplaceStatus(ids: number[], status: MarketplaceOrderStatus, userId: number) {
  return prisma.$transaction(async (tx) => {
    const orders = (await lockOrders(tx, ids)).filter((order) => order.order_status !== status);
    const now = new Date();
    let returned = 0;
    let deducted = 0;

    for (const order of orders) {
      let stockState = order.stock_state;
      if (status === 'cancelled' && stockState === 'deducted' && BEFORE_SHIPPED_STATUSES.includes(order.order_status)) {
        await returnStock(tx, requireWarehouse(order), order.items);
        stockState = 'returned';
        returned += 1;
      } else if (status !== 'cancelled' && stockState === 'returned') {
        // Pembatalan dibatalkan: stok dipotong lagi.
        try {
          await deductStock(tx, requireWarehouse(order), order.items);
        } catch (error) {
          throw new Error(`Pesanan ${order.order_code} tidak bisa diaktifkan lagi. ${error instanceof Error ? error.message : ''}`.trim());
        }
        stockState = 'deducted';
        deducted += 1;
      }
      await tx.$executeRawUnsafe('UPDATE marketplace_orders SET order_status = ?, stock_state = ?, last_update = ? WHERE id = ?', status, stockState, now, order.id);
    }

    if (orders.length > 0) {
      await logMarketplaceActivity(tx, userId, 'Update Status Marketplace', `${orders.length} pesanan menjadi ${status}: ${listCodes(orders.map((order) => `${order.order_code} (${order.order_status})`))}`);
    }
    return { changed: orders.length, returned, deducted };
  }, TX_OPTIONS);
}

export async function deleteMarketplaceOrders(ids: number[], userId: number) {
  return prisma.$transaction(async (tx) => {
    const orders = await lockOrders(tx, ids);
    let returned = 0;
    for (const order of orders) {
      if (order.stock_state === 'deducted' && order.warehouse_id) {
        await returnStock(tx, order.warehouse_id, order.items);
        returned += 1;
      }
    }
    if (orders.length > 0) {
      await tx.$executeRawUnsafe(`DELETE FROM marketplace_orders WHERE id IN (${orders.map(() => '?').join(',')})`, ...orders.map((order) => order.id));
      await logMarketplaceActivity(tx, userId, 'Hapus Pesanan Marketplace', `${orders.length} pesanan: ${listCodes(orders.map((order) => order.order_code))}`);
    }
    return { deleted: orders.length, returned };
  }, TX_OPTIONS);
}

// ---------------------------------------------------------------------------
// Daftar & export
// ---------------------------------------------------------------------------

const splitList = (value: string | undefined) => (value || '').split(',').map((part) => part.trim()).filter(Boolean);

function buildWhere(filters: MarketplaceFilters, ids?: number[]) {
  if (ids && ids.length > 0) return { where: `o.id IN (${ids.map(() => '?').join(',')})`, params: ids as unknown[] };

  const conditions: string[] = ['1 = 1'];
  const params: unknown[] = [];
  const addIn = (column: string, values: Array<string | number>) => {
    if (values.length === 0) return;
    conditions.push(`${column} IN (${values.map(() => '?').join(',')})`);
    params.push(...values);
  };

  const q = (filters.q || '').trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push('(o.order_code LIKE ? OR o.tracking_number LIKE ? OR o.customer_name LIKE ?)');
    params.push(like, like, like);
  }
  addIn('o.order_status', splitList(filters.status).filter(isMarketplaceOrderStatus));
  addIn('o.marketplace', splitList(filters.marketplace));
  addIn('o.warehouse_id', splitList(filters.warehouseId).map(Number).filter((id) => Number.isInteger(id) && id > 0));
  addIn('o.payment_method', splitList(filters.payment));
  if (filters.attention === '1') {
    // Sudah batal/retur di marketplace tetapi status di POS belum disesuaikan (pola sama dengan isCancelledInMarketplace).
    conditions.push("o.marketplace_status REGEXP 'batal|cancel|retur|refund|failed|gagal|^rts$' AND o.order_status NOT IN ('cancelled', 'rts')");
  }
  const range = buildDateTimeRangeCondition(filters.dateBy === 'processing_at' ? 'o.processing_at' : 'o.ordered_at', filters);
  return { where: conditions.join(' AND ') + range.conditionQuery, params: [...params, ...range.params] };
}

type RawOrder = Omit<MarketplaceOrderRow, 'items' | 'total_product_price' | 'revenue' | 'ordered_at' | 'processing_at' | 'last_update'> & {
  total_product_price: bigint;
  revenue: bigint;
  ordered_at: Date;
  processing_at: Date;
  last_update: Date;
  weight: number;
  warehouse_code: string | null;
  package_content: string | null;
  keterangan: string | null;
};

export type MarketplaceExportRow = MarketplaceOrderRow & Pick<RawOrder, 'weight' | 'warehouse_code' | 'package_content' | 'keterangan'>;

export async function listMarketplaceOrders(
  filters: MarketplaceFilters,
  page: { limit?: number; offset?: number; ids?: number[] } = {},
): Promise<{ rows: MarketplaceExportRow[]; total: number }> {
  const { where, params } = buildWhere(filters, page.ids);
  const orderColumn = filters.dateBy === 'processing_at' ? 'o.processing_at' : 'o.ordered_at';
  const limit = page.limit ? ` LIMIT ${Math.trunc(page.limit)} OFFSET ${Math.trunc(page.offset || 0)}` : '';

  const [orders, [count]] = await Promise.all([
    prisma.$queryRawUnsafe<RawOrder[]>(
      `SELECT o.*, w.warehouse_name FROM marketplace_orders o LEFT JOIN warehouses w ON w.id = o.warehouse_id
       WHERE ${where} ORDER BY ${orderColumn} DESC, o.id DESC${limit}`,
      ...params,
    ),
    prisma.$queryRawUnsafe<Array<{ total: bigint }>>(`SELECT COUNT(*) AS total FROM marketplace_orders o WHERE ${where}`, ...params),
  ]);

  const itemsByOrder = new Map<number, MarketplaceOrderRow['items']>();
  for (let start = 0; start < orders.length; start += 1000) {
    const ids = orders.slice(start, start + 1000).map((order) => Number(order.id));
    const items = await prisma.$queryRawUnsafe<Array<{ order_id: number; product_id: number | null; product_name: string; qty: number; price: bigint }>>(
      `SELECT order_id, product_id, product_name, qty, price FROM marketplace_order_items WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ...ids,
    );
    items.forEach((item) => {
      const orderId = Number(item.order_id);
      itemsByOrder.set(orderId, [
        ...(itemsByOrder.get(orderId) || []),
        { product_id: item.product_id === null ? null : Number(item.product_id), product_name: item.product_name, qty: Number(item.qty), price: Number(item.price) },
      ]);
    });
  }

  return {
    total: Number(count.total),
    rows: orders.map((order) => ({
      ...order,
      id: Number(order.id),
      total_product_price: Number(order.total_product_price),
      revenue: Number(order.revenue),
      ordered_at: order.ordered_at.toISOString(),
      processing_at: order.processing_at.toISOString(),
      last_update: order.last_update.toISOString(),
      items: itemsByOrder.get(Number(order.id)) || [],
    })),
  };
}
