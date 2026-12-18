import prisma from '@/lib/db';
import { getStockStart, logMarketplaceActivity, requireMarketplaceAccess, saveStockStart } from '@/lib/marketplaceOrders';
import { getSheetSetting, saveSheetSetting, type SheetSetting } from '@/lib/marketplaceSheet';

export const dynamic = 'force-dynamic';

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');

// Link hanya dikirim ke admin/owner: siapa pun yang memegang link bisa membuka data pembeli di spreadsheet.
const sheetData = ({ url, name }: SheetSetting, isAdmin: boolean) => ({
  sheet_ready: Boolean(url),
  sheet_name: name,
  sheet_url: isAdmin ? url : null,
  can_edit_sheet: isAdmin,
});

export async function GET() {
  try {
    const { isAdmin, denied } = await requireMarketplaceAccess();
    if (denied) return denied;
    const [stockStart, sheet] = await Promise.all([getStockStart(), getSheetSetting()]);
    return Response.json({ success: true, data: { stock_start: stockStart, ...sheetData(sheet, isAdmin) } });
  } catch (error: unknown) {
    console.error('[API /marketplace/settings GET]', error);
    return Response.json({ success: false, message: getErrorMessage(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { userId, isAdmin, denied } = await requireMarketplaceAccess();
    if (denied) return denied;

    const body = await request.json();
    if (body?.sheet_url !== undefined) {
      if (!isAdmin) return Response.json({ success: false, message: 'Hanya admin/owner yang bisa mengubah spreadsheet.' }, { status: 403 });
      const { setting, orderCount } = await saveSheetSetting(String(body.sheet_url || ''), String(body.sheet_name || ''));
      await logMarketplaceActivity(prisma, userId, 'Ubah Pengaturan Marketplace', `Spreadsheet diubah, sheet: ${setting.name}`);
      return Response.json({ success: true, message: `Spreadsheet tersambung, ${orderCount} pesanan terbaca.`, data: sheetData(setting, isAdmin) });
    }

    const value = String(body?.stock_start || '');
    const previous = await getStockStart();
    await saveStockStart(value);
    await logMarketplaceActivity(prisma, userId, 'Ubah Pengaturan Marketplace', `Mulai potong stok: ${previous || '-'} -> ${value} WIB`);
    return Response.json({ success: true, message: 'Tanggal mulai potong stok disimpan.', data: { stock_start: value } });
  } catch (error: unknown) {
    console.error('[API /marketplace/settings POST]', error);
    return Response.json({ success: false, message: getErrorMessage(error) }, { status: 400 });
  }
}
