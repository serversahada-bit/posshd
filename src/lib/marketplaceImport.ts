import ExcelJS from 'exceljs';

import prisma from '@/lib/db';
import { findMarketplaceWarehouse, loadMarketplaceWarehouses, type MarketplaceWarehouse } from '@/lib/marketplaceWarehouse';
import {
  isCancelledInMarketplace,
  sameSheetName,
  type MarketplaceItem,
  type MarketplacePreviewOrder,
} from '@/lib/marketplaceShared';

// ---------------------------------------------------------------------------
// Membaca sheet pesanan (bawaan: "For Orider MP")
// ---------------------------------------------------------------------------

export type ParsedMarketplaceOrder = {
  row: number;
  order_code: string;
  marketplace: string;
  store_name: string;
  marketplace_warehouse: string;
  warehouse_code: string;
  marketplace_status: string;
  customer_name: string;
  whatsapp_number: string;
  address: string;
  city: string;
  district: string;
  province: string;
  weight: number;
  revenue: number;
  payment_method: string;
  courier_name: string;
  tracking_number: string;
  package_content: string;
  keterangan: string;
  ordered_at: Date | null;
  ordered_at_text: string;
  items: Array<{ product_name: string; qty: number; price: number }>;
  errors: string[];
};

type CellScalar = string | number | Date | null;

const cellScalar = (cell: ExcelJS.Cell): CellScalar => {
  let value: unknown = cell.value;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if ('richText' in value) return (value as ExcelJS.CellRichTextValue).richText.map((part) => part.text).join('').trim();
    if ('formula' in value || 'sharedFormula' in value) value = (value as ExcelJS.CellFormulaValue).result;
    else if ('text' in value) value = (value as ExcelJS.CellHyperlinkValue).text;
  }
  if (value === null || value === undefined) return null;
  // Kolom berformat tanggal yang isinya teks (mis. judul "Timestamp") terbaca sebagai tanggal tidak valid.
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return value;
  if (typeof value === 'object') return null; // #N/A, #REF!, dll.
  const text = String(value).trim();
  return text.startsWith('#') ? null : text;
};

const toText = (value: CellScalar): string => {
  if (value === null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 16).replace('T', ' ');
  return String(value).trim();
};

const toNumber = (value: CellScalar): number | null => {
  if (typeof value === 'number') return value;
  const text = toText(value).replace(/^rp\s*/i, '');
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, mei: 4, may: 4, jun: 5, jul: 6, agu: 7, agt: 7, aug: 7, sep: 8, okt: 9, oct: 9, nov: 10, des: 11, dec: 11,
};
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

// Waktu di sheet adalah WIB tanpa zona waktu; disimpan sebagai UTC seperti tabel pesanan lain.
const fromWib = (year: number, month: number, day: number, hour: number, minute: number): Date | null => {
  const utc = new Date(Date.UTC(year, month, day, hour, minute));
  if (utc.getUTCMonth() !== month || utc.getUTCDate() !== day || hour > 23 || minute > 59) return null;
  return new Date(utc.getTime() - WIB_OFFSET_MS);
};

// Bentuk yang muncul di sheet: tanggal Excel, "17 Des 2026 08:35", "2026-12-17 08:35", "17/12/2026 08:35".
export const parseSheetDate = (value: CellScalar): Date | null => {
  if (value instanceof Date) {
    return fromWib(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), value.getUTCHours(), value.getUTCMinutes());
  }
  if (typeof value === 'number') {
    // Nomor seri tanggal Excel (hari sejak 1899-12-30), dibulatkan ke menit.
    if (value < 40000 || value > 80000) return null;
    return new Date(Math.round((value - 25569) * 1440) * 60000 - WIB_OFFSET_MS);
  }

  const text = toText(value);
  const time = '(?:[ T]+(\\d{1,2})[:.](\\d{2})(?:[:.]\\d{2})?)?$';
  const named = text.match(new RegExp(`^(\\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*\\.?[ -](\\d{4})${time}`));
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    return month === undefined ? null : fromWib(Number(named[3]), month, Number(named[1]), Number(named[4] || 0), Number(named[5] || 0));
  }
  const iso = text.match(new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${time}`));
  if (iso) return fromWib(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4] || 0), Number(iso[5] || 0));
  const dmy = text.match(new RegExp(`^(\\d{1,2})/(\\d{1,2})/(\\d{4})${time}`));
  if (dmy) return fromWib(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), Number(dmy[4] || 0), Number(dmy[5] || 0));
  return null;
};

const HEADERS = {
  tracking_number: 'No Resi',
  timestamp: 'Timestamp',
  order_code: 'Unique Code',
  customer_name: 'FIRST NAME',
  whatsapp_number: 'CONTACT*',
  address: 'ADDRESS 1*',
  city: 'kota/kabupaten',
  district: 'kecamatan',
  province: 'Provinsi',
  weight: 'BERAT',
  package_content: 'ISI PAKET',
  revenue: 'Revenue SLU',
  keterangan: 'Keterangan',
  courier_name: 'Ekspedisi',
  payment_method: 'Tipe Pembayaran',
  store_name: 'CS',
  marketplace: 'ADV',
  marketplace_status: 'status',
} as const;
type HeaderKey = keyof typeof HEADERS;
const REQUIRED_KEYS: HeaderKey[] = ['order_code', 'tracking_number', 'timestamp', 'store_name', 'marketplace', 'courier_name', 'payment_method', 'marketplace_status', 'revenue'];

const normHeader = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

type SheetLayout = {
  headerRow: number;
  columns: Map<HeaderKey, number>;
  warehouseColumn: number;
  warehouseCodeColumn: number | null;
  items: Array<{ name: number; qty: number; price: number | null }>;
};

function readLayout(sheet: ExcelJS.Worksheet): SheetLayout | null {
  for (let rowNumber = 1; rowNumber <= Math.min(sheet.rowCount, 5); rowNumber += 1) {
    const headers = new Map<string, number[]>();
    sheet.getRow(rowNumber).eachCell((cell, colNumber) => {
      const header = normHeader(toText(cellScalar(cell)));
      if (header) headers.set(header, [...(headers.get(header) || []), colNumber]);
    });
    const orderCodeColumn = headers.get(normHeader(HEADERS.order_code))?.[0];
    if (!orderCodeColumn) continue;

    const columns = new Map<HeaderKey, number>();
    (Object.keys(HEADERS) as HeaderKey[]).forEach((key) => {
      const column = headers.get(normHeader(HEADERS[key]))?.[0];
      if (column) columns.set(key, column);
    });
    // Judul "Timestamp" hilang saat sheet diunduh karena kolomnya berformat tanggal; letaknya selalu tepat sebelum Unique Code.
    if (!columns.has('timestamp') && orderCodeColumn > 1) columns.set('timestamp', orderCodeColumn - 1);

    // Ada dua kolom gudang: "Gudang" (kode J/M) lalu "GUDANG" (nama lengkap, mis. GM JAKARTA 3).
    const warehouseColumns = headers.get('gudang') || [];

    const items: SheetLayout['items'] = [];
    headers.forEach((cols, header) => {
      const match = header.match(/^product_name_(\d)/);
      if (!match) return;
      const sibling = (field: string) => [...headers.entries()].find(([key]) => key.startsWith(`product_${field}_${match[1]}`))?.[1][0] ?? null;
      const qty = sibling('qty');
      if (qty) items.push({ name: cols[0], qty, price: sibling('price') });
    });
    items.sort((a, b) => a.name - b.name);

    const missing: string[] = REQUIRED_KEYS.filter((key) => !columns.has(key)).map((key) => HEADERS[key]);
    if (warehouseColumns.length === 0) missing.push('GUDANG');
    if (items.length === 0) missing.push('product_name_1st / product_qty_1st');
    if (missing.length > 0) {
      throw new Error(`Kolom berikut tidak ditemukan di sheet "${sheet.name}": ${missing.join(', ')}.`);
    }

    return {
      headerRow: rowNumber,
      columns,
      warehouseColumn: warehouseColumns[warehouseColumns.length - 1],
      warehouseCodeColumn: warehouseColumns.length > 1 ? warehouseColumns[0] : null,
      items,
    };
  }
  return null;
}

// Nomor pesanan TikTok 18 digit: kalau sempat menjadi angka di Excel, digit akhirnya sudah berubah dan tidak bisa dipulihkan.
const readOrderCode = (value: CellScalar): { code: string; broken: boolean } => {
  if (typeof value === 'number') return { code: String(value), broken: !Number.isSafeInteger(value) };
  const text = toText(value);
  return { code: text, broken: /^\d+([.,]\d+)?e\+?\d+$/i.test(text) };
};

const clip = (value: string, max: number) => value.slice(0, max);

async function loadWorkbook(buffer: ArrayBuffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new Error('File tidak bisa dibaca. Unduh spreadsheet sebagai Microsoft Excel (.xlsx).');
  }
  return workbook;
}

export async function readSheetNames(buffer: ArrayBuffer): Promise<string[]> {
  return (await loadWorkbook(buffer)).worksheets.map((sheet) => sheet.name);
}

export async function parseMarketplaceWorkbook(buffer: ArrayBuffer, sheetName: string): Promise<ParsedMarketplaceOrder[]> {
  const workbook = await loadWorkbook(buffer);
  const named = workbook.worksheets.find((sheet) => sameSheetName(sheet.name, sheetName));
  // File yang hanya berisi satu sheet (hasil "unduh sheet ini saja") boleh bernama apa pun.
  const sheet = named || (workbook.worksheets.length === 1 ? workbook.worksheets[0] : null);
  if (!sheet) throw new Error(`Sheet "${sheetName}" tidak ditemukan di file ini.`);
  const layout = readLayout(sheet);
  if (!layout) throw new Error(`Baris judul (kolom "${HEADERS.order_code}") tidak ditemukan di sheet "${sheet.name}".`);

  const orders: ParsedMarketplaceOrder[] = [];
  for (let rowNumber = layout.headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const cell = (column: number | null | undefined): CellScalar => (column ? cellScalar(row.getCell(column)) : null);
    const text = (key: HeaderKey) => toText(cell(layout.columns.get(key)));

    const { code, broken } = readOrderCode(cell(layout.columns.get('order_code')));
    if (!code) continue;

    const errors: string[] = [];
    if (broken) errors.push('Nomor pesanan rusak (berubah menjadi angka di Excel). Unduh ulang langsung dari Google Sheets sebagai .xlsx.');
    if (code.length > 50) errors.push('Nomor pesanan terlalu panjang.');

    const items: ParsedMarketplaceOrder['items'] = [];
    layout.items.forEach((slot) => {
      const name = toText(cell(slot.name));
      const rawQty = cell(slot.qty);
      if (!name && !toText(rawQty)) return;
      const qty = toNumber(rawQty);
      if (!name) {
        errors.push('Ada jumlah barang tanpa nama produk.');
      } else if (qty === null || !Number.isInteger(qty) || qty < 1) {
        errors.push(`Jumlah "${name}" tidak valid (${toText(rawQty) || 'kosong'}).`);
      } else {
        items.push({ product_name: clip(name, 150), qty, price: Math.max(0, Math.round(toNumber(cell(slot.price)) ?? 0)) });
      }
    });
    if (items.length === 0 && errors.length === 0) errors.push('Tidak ada barang di pesanan ini.');

    const timestamp = cell(layout.columns.get('timestamp'));
    const orderedAt = parseSheetDate(timestamp);
    if (!orderedAt) errors.push(`Tanggal pesanan tidak terbaca (${toText(timestamp) || 'kosong'}).`);

    const marketplace = text('marketplace');
    if (!marketplace) errors.push('Nama marketplace (kolom ADV) kosong.');

    orders.push({
      row: rowNumber,
      order_code: code,
      marketplace: clip(marketplace, 50),
      store_name: clip(text('store_name'), 150),
      marketplace_warehouse: clip(toText(cell(layout.warehouseColumn)), 150),
      warehouse_code: clip(toText(cell(layout.warehouseCodeColumn)), 20),
      marketplace_status: clip(text('marketplace_status'), 100),
      customer_name: clip(text('customer_name'), 150),
      whatsapp_number: clip(text('whatsapp_number'), 50),
      address: text('address'),
      city: clip(text('city'), 150),
      district: clip(text('district'), 150),
      province: clip(text('province'), 150),
      weight: Math.max(0, Math.round(toNumber(cell(layout.columns.get('weight'))) ?? 0)),
      revenue: Math.round(toNumber(cell(layout.columns.get('revenue'))) ?? 0),
      payment_method: clip(text('payment_method').toLowerCase(), 30),
      // Pesanan ON_HOLD belum punya kurir; rumus sheet menghasilkan " - TIKTOK".
      courier_name: /^-/.test(text('courier_name')) ? '' : clip(text('courier_name'), 150),
      tracking_number: clip(text('tracking_number'), 100),
      package_content: clip(text('package_content'), 255),
      keterangan: clip(text('keterangan'), 255),
      ordered_at: orderedAt,
      ordered_at_text: toText(timestamp),
      items,
      errors,
    });
  }

  const firstRowByCode = new Map<string, number>();
  orders.forEach((order) => {
    const key = order.order_code.toUpperCase();
    const firstRow = firstRowByCode.get(key);
    if (firstRow) order.errors.push(`Nomor pesanan sama dengan baris ${firstRow}.`);
    else firstRowByCode.set(key, order.row);
  });

  return orders;
}

// ---------------------------------------------------------------------------
// Mencocokkan dengan data POS
// ---------------------------------------------------------------------------

// Kolom yang boleh diperbarui saat pesanan yang sama diunggah lagi. Status POS, isi pesanan & stok tidak pernah diubah dari file.
const ALWAYS_UPDATE = { marketplace_status: 'Status marketplace', tracking_number: 'No resi', courier_name: 'Ekspedisi' } as const;
// Data pembeli hanya diisi kalau sebelumnya kosong (pesanan ON_HOLD), karena export berikutnya bisa lebih banyak disensor.
const FILL_IF_EMPTY = { customer_name: 'Nama', whatsapp_number: 'Kontak', address: 'Alamat', city: 'Kota', district: 'Kecamatan', province: 'Provinsi' } as const;
type UpdatableColumn = keyof typeof ALWAYS_UPDATE | keyof typeof FILL_IF_EMPTY;
const UPDATABLE_COLUMNS = [...Object.keys(ALWAYS_UPDATE), ...Object.keys(FILL_IF_EMPTY)] as UpdatableColumn[];

type ExistingOrder = { id: number; order_code: string; items: string } & Record<UpdatableColumn, string | null>;

const itemSignature = (items: Array<{ product_name: string; qty: number }>) =>
  items.map((item) => `${item.product_name.toUpperCase()}x${item.qty}`).sort().join('|');

async function loadExistingOrders(codes: string[]): Promise<Map<string, ExistingOrder>> {
  const result = new Map<string, ExistingOrder>();
  for (let start = 0; start < codes.length; start += 500) {
    const chunk = codes.slice(start, start + 500);
    const marks = chunk.map(() => '?').join(',');
    const [orders, items] = await Promise.all([
      prisma.$queryRawUnsafe<Array<Omit<ExistingOrder, 'items'>>>(
        `SELECT id, order_code, ${UPDATABLE_COLUMNS.join(', ')} FROM marketplace_orders WHERE order_code IN (${marks})`,
        ...chunk,
      ),
      prisma.$queryRawUnsafe<Array<{ order_id: number; product_name: string; qty: number }>>(
        `SELECT i.order_id, i.product_name, i.qty FROM marketplace_order_items i
         INNER JOIN marketplace_orders o ON o.id = i.order_id WHERE o.order_code IN (${marks})`,
        ...chunk,
      ),
    ]);
    orders.forEach((order) => {
      const own = items.filter((item) => Number(item.order_id) === Number(order.id)).map((item) => ({ product_name: item.product_name, qty: Number(item.qty) }));
      result.set(order.order_code.toUpperCase(), { ...order, id: Number(order.id), items: itemSignature(own) });
    });
  }
  return result;
}

const normKey = (value: string | null | undefined) => String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();

export type ResolvedMarketplaceOrder = {
  parsed: ParsedMarketplaceOrder;
  preview: MarketplacePreviewOrder;
  warehouse: MarketplaceWarehouse | null;
  existingId: number | null;
  updates: Partial<Record<UpdatableColumn, string>>;
};

type ResolveOptions = { dataOnly: boolean; stockStart: Date | null };

export async function resolveMarketplaceOrders(parsedOrders: ParsedMarketplaceOrder[], options: ResolveOptions): Promise<ResolvedMarketplaceOrder[]> {
  const [warehouses, products, stocks, existing] = await Promise.all([
    loadMarketplaceWarehouses(prisma),
    prisma.products.findMany({ where: { status: 'active' }, select: { id: true, product_name: true, sku: true } }),
    prisma.warehouse_stock.findMany({ select: { warehouse_id: true, product_id: true, stock: true } }),
    loadExistingOrders(parsedOrders.map((order) => order.order_code)),
  ]);

  const productIds = new Map<string, number>();
  products.forEach((product) => {
    [product.product_name, product.sku].forEach((key) => {
      if (normKey(key) && !productIds.has(normKey(key))) productIds.set(normKey(key), product.id);
    });
  });
  // Sisa stok berjalan selama preview, supaya kekurangan karena banyak pesanan sekaligus ikut ketahuan.
  const remaining = new Map(stocks.map((row) => [`${row.warehouse_id}:${row.product_id}`, row.stock]));

  return parsedOrders.map((parsed) => {
    const items: MarketplaceItem[] = parsed.items.map((item) => ({ ...item, product_id: productIds.get(normKey(item.product_name)) ?? null }));
    const warehouse = findMarketplaceWarehouse(warehouses, parsed.marketplace_warehouse);
    const current = existing.get(parsed.order_code.toUpperCase()) ?? null;
    const updates: ResolvedMarketplaceOrder['updates'] = {};
    const preview: MarketplacePreviewOrder = {
      row: parsed.row,
      order_code: parsed.order_code,
      marketplace: parsed.marketplace,
      store_name: parsed.store_name,
      marketplace_warehouse: parsed.marketplace_warehouse,
      warehouse_name: warehouse?.warehouse_name ?? null,
      customer_name: parsed.customer_name,
      ordered_at: parsed.ordered_at?.toISOString() ?? null,
      payment_method: parsed.payment_method,
      courier_name: parsed.courier_name,
      tracking_number: parsed.tracking_number,
      marketplace_status: parsed.marketplace_status,
      items,
      total_qty: items.reduce((sum, item) => sum + item.qty, 0),
      total_product_price: items.reduce((sum, item) => sum + item.price, 0),
      revenue: parsed.revenue,
      action: 'create',
      cuts_stock: false,
      changes: [],
      warnings: [],
      errors: [...parsed.errors],
    };
    const finish = (): ResolvedMarketplaceOrder => {
      if (preview.errors.length > 0) {
        preview.action = 'error';
        preview.cuts_stock = false;
      }
      return { parsed, preview, warehouse, existingId: current?.id ?? null, updates };
    };

    if (current) {
      (Object.entries(ALWAYS_UPDATE) as Array<[keyof typeof ALWAYS_UPDATE, string]>).forEach(([column, label]) => {
        const next = parsed[column];
        if (next && next !== (current[column] || '')) {
          updates[column] = next;
          preview.changes.push(`${label}: ${current[column] || '-'} → ${next}`);
        }
      });
      (Object.entries(FILL_IF_EMPTY) as Array<[keyof typeof FILL_IF_EMPTY, string]>).forEach(([column, label]) => {
        if (parsed[column] && !current[column]) {
          updates[column] = parsed[column];
          preview.changes.push(`${label} dilengkapi`);
        }
      });
      if (itemSignature(parsed.items) !== current.items) preview.warnings.push('Isi pesanan di file berbeda dengan yang tersimpan (tidak diubah).');
      if (isCancelledInMarketplace(parsed.marketplace_status)) preview.warnings.push('Batal/retur di marketplace. Ubah status pesanannya di Data Marketplace.');
      preview.action = preview.changes.length > 0 ? 'update' : 'same';
      return finish();
    }

    if (isCancelledInMarketplace(parsed.marketplace_status)) {
      preview.errors.push(`Sudah batal/retur di marketplace (${parsed.marketplace_status}), tidak diimport sebagai pesanan baru.`);
    }
    if (!parsed.marketplace_warehouse) {
      preview.errors.push('Nama gudang (kolom GUDANG) kosong.');
    } else if (!warehouse) {
      preview.errors.push(`Gudang "${parsed.marketplace_warehouse}" belum diatur. Isi Nama Gudang Marketplace di Setting Gudang.`);
    }
    const unknown = items.filter((item) => !item.product_id);
    if (unknown.length > 0) {
      preview.warnings.push(`${unknown.map((item) => item.product_name).join(', ')} belum ada di POS: tercatat, stoknya tidak dipotong.`);
    }
    if (preview.errors.length > 0 || !warehouse || !parsed.ordered_at) return finish();

    if (options.dataOnly) return finish();
    if (options.stockStart && parsed.ordered_at < options.stockStart) {
      preview.warnings.push('Sebelum tanggal mulai potong stok: masuk sebagai data saja.');
      return finish();
    }

    const needed = stockNeeds(items);
    preview.cuts_stock = needed.length > 0;
    const short = needed.filter(({ productId, qty }) => (remaining.get(`${warehouse.id}:${productId}`) ?? 0) < qty);
    if (short.length > 0) {
      short.forEach(({ productId, qty }) => {
        const name = items.find((item) => item.product_id === productId)?.product_name;
        preview.errors.push(`Stok ${name} di ${warehouse.warehouse_name} tidak cukup (butuh ${qty}, sisa ${remaining.get(`${warehouse.id}:${productId}`) ?? 0}).`);
      });
    } else {
      needed.forEach(({ productId, qty }) => {
        const key = `${warehouse.id}:${productId}`;
        remaining.set(key, (remaining.get(key) ?? 0) - qty);
      });
    }
    return finish();
  });
}

// Kebutuhan stok per produk, diurutkan supaya transaksi yang berjalan bersamaan mengunci baris dalam urutan yang sama.
export const stockNeeds = (items: Array<{ product_id: number | null; qty: number }>) => {
  const totals = new Map<number, number>();
  items.forEach((item) => {
    if (item.product_id) totals.set(item.product_id, (totals.get(item.product_id) ?? 0) + item.qty);
  });
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([productId, qty]) => ({ productId, qty }));
};
