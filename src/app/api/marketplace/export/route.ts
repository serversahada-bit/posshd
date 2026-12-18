import ExcelJS from 'exceljs';

import { logExportActivity } from '@/lib/exportLog';
import { listMarketplaceOrders, requireMarketplaceAccess, type MarketplaceExportRow } from '@/lib/marketplaceOrders';
import { MARKETPLACE_PAYMENT_LABELS, MARKETPLACE_STATUS_LABELS } from '@/lib/marketplaceShared';

export const dynamic = 'force-dynamic';

const ITEM_SLOTS = ['1st', '2nd', '3rd', '4rd', '5rd'];

// 39 kolom pertama sama urutannya dengan Export Data Pesanan dan sheet "For Orider MP".
const HEADERS = [
  'Tanggal Proses', 'No Resi', 'Timestamp', 'Unique Code', 'Data Lengkap Pesanan Pembeli', 'FIRST NAME', 'CONTACT*', 'ADDRESS 1*',
  'kota/kabupaten', 'kecamatan', 'Provinsi', 'BERAT', 'JUMLAH BARANG', 'Harga Barang', 'HADIAH / BONUS', 'ISI PAKET', 'Revenue SLU',
  'Keterangan', 'Ekspedisi', 'Tipe Pembayaran', 'Bukti Transfer Paket Non COD', 'Usia Customer', 'Keluhan / Penyakit Customer', 'Keterangan Ninja',
  ...ITEM_SLOTS.flatMap((slot) => [`product_name_${slot}`, `product_qty_${slot}`, `product_price_${slot}`]),
  'Marketplace', 'Toko', 'Gudang Marketplace', 'Gudang POS', 'Status Marketplace', 'Status POS',
];
const WIDTHS = [16, 18, 16, 21, 50, 18, 18, 50, 22, 18, 18, 8, 10, 13, 12, 26, 13, 36, 24, 14, 14, 10, 14, 50, ...ITEM_SLOTS.flatMap(() => [22, 10, 14]), 12, 24, 18, 24, 18, 14];

const formatDateTime = (value: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date(value))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
};

const toExportRow = (order: MarketplaceExportRow): Array<string | number> => {
  const payment = MARKETPLACE_PAYMENT_LABELS[order.payment_method || ''] || order.payment_method || '';
  const lines = [
    `"${order.customer_name || ''}"`, `"${order.whatsapp_number || ''}"`, `"${order.address || ''}"`, `"${order.package_content || ''}"`,
    `"${payment}: ${order.courier_name || ''}`, '"##"', `"${order.total_product_price}"`, `"${order.keterangan || ''}"`,
  ];
  return [
    formatDateTime(order.processing_at), order.tracking_number || '', formatDateTime(order.ordered_at), order.order_code, lines.join('\n'),
    order.customer_name || '', order.whatsapp_number || '', order.address || '', order.city || '', order.district || '', order.province || '',
    order.weight, order.total_qty, order.total_product_price, '', order.package_content || '', order.revenue,
    order.keterangan || '', order.courier_name || '', payment, order.payment_method === 'cod' ? 'COD' : 'NON-COD', '', '', `${order.order_code}$${order.keterangan || ''}`,
    ...ITEM_SLOTS.flatMap((_, index) => {
      const item = order.items[index];
      return item ? [item.product_name, item.qty, item.price] : ['', '', ''];
    }),
    order.marketplace, order.store_name || '', order.marketplace_warehouse || '', order.warehouse_name || '', order.marketplace_status || '', MARKETPLACE_STATUS_LABELS[order.order_status],
  ];
};

// POST /api/marketplace/export — { filters, ids? } → Excel. Kalau ids diisi, filter diabaikan.
export async function POST(request: Request) {
  try {
    const { denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const body = await request.json();
    const rawIds: unknown[] = Array.isArray(body?.ids) ? body.ids : [];
    const ids = rawIds.map(Number).filter((id) => Number.isInteger(id) && id > 0);
    const { rows } = await listMarketplaceOrders(body?.filters || {}, { ids });
    if (rows.length === 0) return Response.json({ success: false, message: 'Tidak ada pesanan untuk diexport.' }, { status: 400 });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Data Marketplace', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.addRow(HEADERS).font = { bold: true };
    rows.forEach((order) => sheet.addRow(toExportRow(order)));
    WIDTHS.forEach((width, index) => {
      sheet.getColumn(index + 1).width = width;
    });

    const buffer = await workbook.xlsx.writeBuffer();
    await logExportActivity({ request, target: 'Data Marketplace', details: `Mengekspor ${rows.length} pesanan marketplace${ids.length > 0 ? ' (pilihan manual)' : ''}` });

    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()).replace(/-/g, '');
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Data_Marketplace_${date}.xlsx"`,
      },
    });
  } catch (error: unknown) {
    console.error('[API /marketplace/export POST]', error);
    return Response.json({ success: false, message: error instanceof Error ? error.message : 'Gagal export' }, { status: 500 });
  }
}
