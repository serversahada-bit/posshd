import { changeMarketplaceStatus, deleteMarketplaceOrders, requireMarketplaceAccess } from '@/lib/marketplaceOrders';
import { MARKETPLACE_STATUS_LABELS, isMarketplaceOrderStatus, type MarketplaceOrderStatus } from '@/lib/marketplaceShared';

export const dynamic = 'force-dynamic';

const MAX_IDS = 2000;

// POST /api/marketplace/action — { action: 'status', ids, status } atau { action: 'delete', ids }
export async function POST(request: Request) {
  try {
    const { userId, denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const body = await request.json();
    const rawIds: unknown[] = Array.isArray(body?.ids) ? body.ids : [];
    const ids = [...new Set(rawIds.map(Number))].filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length === 0) return Response.json({ success: false, message: 'Pilih minimal satu pesanan.' }, { status: 400 });
    if (ids.length > MAX_IDS) return Response.json({ success: false, message: `Maksimal ${MAX_IDS} pesanan sekaligus.` }, { status: 400 });

    if (body.action === 'status') {
      if (!isMarketplaceOrderStatus(body.status)) return Response.json({ success: false, message: 'Status tidak valid.' }, { status: 400 });
      const status: MarketplaceOrderStatus = body.status;
      const { changed, returned, deducted } = await changeMarketplaceStatus(ids, status, userId);
      const notes = [
        returned > 0 ? `Stok ${returned} pesanan dikembalikan.` : '',
        deducted > 0 ? `Stok ${deducted} pesanan dipotong lagi.` : '',
      ].filter(Boolean).join(' ');
      return Response.json({ success: true, message: `${changed} pesanan diubah menjadi ${MARKETPLACE_STATUS_LABELS[status]}. ${notes}`.trim() });
    }

    if (body.action === 'delete') {
      const { deleted, returned } = await deleteMarketplaceOrders(ids, userId);
      return Response.json({ success: true, message: `${deleted} pesanan dihapus.${returned > 0 ? ` Stok ${returned} pesanan dikembalikan.` : ''}` });
    }

    return Response.json({ success: false, message: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch (error: unknown) {
    console.error('[API /marketplace/action POST]', error);
    return Response.json({ success: false, message: error instanceof Error ? error.message : 'Terjadi kesalahan' }, { status: 400 });
  }
}
