import prisma from '@/lib/db';
import { parseMarketplaceWorkbook, resolveMarketplaceOrders } from '@/lib/marketplaceImport';
import { createMarketplaceOrder, getStockStart, logMarketplaceActivity, parseStockStart, requireMarketplaceAccess, updateMarketplaceOrder } from '@/lib/marketplaceOrders';
import { MARKETPLACE_MAX_ORDERS } from '@/lib/marketplaceShared';
import { getSheetName } from '@/lib/marketplaceSheet';

export const dynamic = 'force-dynamic';

const getErrorMessage = (error: unknown) => {
  const message = error instanceof Error ? error.message : 'Terjadi kesalahan';
  if (message.includes('1062') || message.includes('Duplicate entry')) return 'Nomor pesanan ini baru saja disimpan oleh import lain.';
  return message;
};

// POST /api/marketplace/import — file dibaca & dicocokkan ulang di server, jadi hasilnya mengikuti stok dan data terbaru,
// bukan data dari browser. Tiap pesanan disimpan dalam transaksinya sendiri: yang gagal tidak membatalkan yang lain.
export async function POST(request: Request) {
  try {
    const { userId, denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return Response.json({ success: false, message: 'File Excel wajib diunggah.' }, { status: 400 });
    }
    const dataOnly = formData.get('data_only') === '1';
    const stockStart = parseStockStart(await getStockStart());
    if (!dataOnly && !stockStart) {
      return Response.json({ success: false, message: 'Isi dulu tanggal mulai potong stok, atau centang "Data saja".' }, { status: 400 });
    }

    const parsed = await parseMarketplaceWorkbook(await file.arrayBuffer(), await getSheetName());
    if (parsed.length > MARKETPLACE_MAX_ORDERS) {
      return Response.json({ success: false, message: `Maksimal ${MARKETPLACE_MAX_ORDERS} pesanan per file.` }, { status: 400 });
    }
    const resolved = await resolveMarketplaceOrders(parsed, { dataOnly, stockStart });

    const result = { created: 0, stock_cut: 0, updated: 0, same: 0, failed: [] as Array<{ row: number; order_code: string; message: string }> };
    for (const order of resolved) {
      const { preview } = order;
      try {
        if (preview.action === 'error') {
          result.failed.push({ row: preview.row, order_code: preview.order_code, message: preview.errors.join(' ') });
        } else if (preview.action === 'create') {
          await createMarketplaceOrder(order, userId);
          result.created += 1;
          if (preview.cuts_stock) result.stock_cut += 1;
        } else if (preview.action === 'update') {
          await updateMarketplaceOrder(order);
          result.updated += 1;
        } else {
          result.same += 1;
        }
      } catch (error: unknown) {
        console.error('[API /marketplace/import] pesanan gagal', preview.order_code, error);
        result.failed.push({ row: preview.row, order_code: preview.order_code, message: getErrorMessage(error) });
      }
    }

    if (result.created > 0 || result.updated > 0) {
      await logMarketplaceActivity(
        prisma,
        userId,
        'Import Marketplace',
        `File: ${file.name} | Baru: ${result.created} (potong stok: ${result.stock_cut}) | Diperbarui: ${result.updated} | Tidak berubah: ${result.same} | Gagal: ${result.failed.length}${dataOnly ? ' | Data saja' : ''}`,
      );
    }
    return Response.json({ success: true, data: result });
  } catch (error: unknown) {
    console.error('[API /marketplace/import POST]', error);
    return Response.json({ success: false, message: getErrorMessage(error) }, { status: 400 });
  }
}
