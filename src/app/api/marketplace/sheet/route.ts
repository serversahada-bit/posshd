import { requireMarketplaceAccess } from '@/lib/marketplaceOrders';
import { downloadMarketplaceSheet, getSheetSetting } from '@/lib/marketplaceSheet';

export const dynamic = 'force-dynamic';

// POST /api/marketplace/sheet — mengambil sheet dari Google dan mengirimnya sebagai file .xlsx ke halaman import.
// File yang sama dipakai untuk preview lalu import, jadi yang disimpan persis yang sudah dicek walaupun sheet-nya berubah di antaranya.
export async function POST() {
  try {
    const { denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const { url, name } = await getSheetSetting();
    if (!url) return Response.json({ success: false, message: 'Link spreadsheet belum diatur oleh admin.' }, { status: 400 });

    return new Response(await downloadMarketplaceSheet(url, name), {
      headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store' },
    });
  } catch (error: unknown) {
    console.error('[API /marketplace/sheet POST]', error);
    return Response.json({ success: false, message: error instanceof Error ? error.message : 'Gagal mengambil data' }, { status: 400 });
  }
}
