import { parseMarketplaceWorkbook, resolveMarketplaceOrders } from '@/lib/marketplaceImport';
import { getStockStart, parseStockStart, requireMarketplaceAccess } from '@/lib/marketplaceOrders';
import { MARKETPLACE_MAX_ORDERS } from '@/lib/marketplaceShared';
import { getSheetName } from '@/lib/marketplaceSheet';

export const dynamic = 'force-dynamic';

// POST /api/marketplace/preview — membaca sheet pesanan dan mencocokkannya dengan POS. Tidak menyimpan apa pun.
export async function POST(request: Request) {
  try {
    const { denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return Response.json({ success: false, message: 'File Excel wajib diunggah.' }, { status: 400 });
    }

    const parsed = await parseMarketplaceWorkbook(await file.arrayBuffer(), await getSheetName());
    if (parsed.length === 0) return Response.json({ success: false, message: 'Tidak ada pesanan di file ini.' }, { status: 400 });
    if (parsed.length > MARKETPLACE_MAX_ORDERS) {
      return Response.json({ success: false, message: `Maksimal ${MARKETPLACE_MAX_ORDERS} pesanan per file (file ini berisi ${parsed.length}).` }, { status: 400 });
    }

    const stockStart = await getStockStart();
    const resolved = await resolveMarketplaceOrders(parsed, { dataOnly: formData.get('data_only') === '1', stockStart: parseStockStart(stockStart) });
    return Response.json({ success: true, data: { stock_start: stockStart, orders: resolved.map((order) => order.preview) } });
  } catch (error: unknown) {
    console.error('[API /marketplace/preview POST]', error);
    return Response.json({ success: false, message: error instanceof Error ? error.message : 'Gagal membaca file' }, { status: 400 });
  }
}
