import prisma from '@/lib/db';
import { listMarketplaceOrders, requireMarketplaceAccess } from '@/lib/marketplaceOrders';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

// GET /api/marketplace — daftar pesanan marketplace beserta pilihan filter.
export async function GET(request: Request) {
  try {
    const { denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const offset = Math.max(0, Number(searchParams.get('offset')) || 0);
    const [{ rows, total }, marketplaces, warehouses] = await Promise.all([
      listMarketplaceOrders(Object.fromEntries(searchParams), { limit: PAGE_SIZE, offset }),
      prisma.$queryRawUnsafe<Array<{ marketplace: string }>>('SELECT DISTINCT marketplace FROM marketplace_orders ORDER BY marketplace'),
      prisma.warehouses.findMany({ select: { id: true, warehouse_name: true }, orderBy: { warehouse_name: 'asc' } }),
    ]);

    return Response.json({
      success: true,
      data: { rows, total, hasMore: offset + rows.length < total, marketplaces: marketplaces.map((row) => row.marketplace), warehouses },
    });
  } catch (error: unknown) {
    console.error('[API /marketplace GET]', error);
    return Response.json({ success: false, message: error instanceof Error ? error.message : 'Gagal mengambil data' }, { status: 500 });
  }
}
