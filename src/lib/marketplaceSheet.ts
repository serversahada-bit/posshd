import prisma from '@/lib/db';
import { parseMarketplaceWorkbook, readSheetNames } from '@/lib/marketplaceImport';
import { MARKETPLACE_SHEET_NAME, sameSheetName } from '@/lib/marketplaceShared';

// Mengambil sheet pesanan langsung dari Google Sheets lewat link (spreadsheet dibuka untuk "Siapa saja yang memiliki link").

const SHEET_URL_KEY = 'marketplace_sheet_url';
const SHEET_NAME_KEY = 'marketplace_sheet_name';
const DOWNLOAD_TIMEOUT_MS = 60_000;

type SheetLink = { id: string; gid: string | null };
export type SheetSetting = { url: string | null; name: string };

// Hanya ID yang diambil dari link; alamat unduhan selalu disusun sendiri, jadi server tidak bisa diarahkan ke alamat lain.
export function parseSheetLink(value: string): SheetLink {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Link spreadsheet tidak valid.');
  }
  const id = url.hostname === 'docs.google.com' ? url.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})(?:\/|$)/)?.[1] : null;
  if (!id) throw new Error('Link harus dari Google Sheets, contoh: https://docs.google.com/spreadsheets/d/.../edit');
  const gid = `${url.hash}&${url.search}`.match(/[#?&]gid=(\d+)/)?.[1] ?? null;
  return { id, gid };
}

const readSetting = async (key: string) => (await prisma.global_settings.findUnique({ where: { key } }))?.value || null;
const writeSetting = (key: string, value: string) => prisma.global_settings.upsert({ where: { key }, update: { value }, create: { key, value } });

export async function getSheetName(): Promise<string> {
  return (await readSetting(SHEET_NAME_KEY)) || MARKETPLACE_SHEET_NAME;
}

export async function getSheetSetting(): Promise<SheetSetting> {
  const [url, name] = await Promise.all([readSetting(SHEET_URL_KEY), getSheetName()]);
  return { url, name };
}

async function requestWorkbook({ id, gid }: SheetLink): Promise<{ status: number; buffer: ArrayBuffer | null }> {
  const address = `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx${gid ? `&gid=${gid}` : ''}`;
  try {
    const response = await fetch(address, { cache: 'no-store', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    // Spreadsheet yang tertutup dialihkan ke halaman login Google (status 200, tetapi berupa halaman web).
    const isWorkbook = response.ok && (response.headers.get('content-type') || '').includes('spreadsheetml');
    return { status: response.status, buffer: isWorkbook ? await response.arrayBuffer() : null };
  } catch (error: unknown) {
    console.error('[marketplaceSheet] gagal menghubungi Google', error);
    throw new Error('Google Sheets tidak bisa dihubungi. Cek koneksi internet server, atau upload file .xlsx.');
  }
}

export async function downloadMarketplaceSheet(url: string, sheetName: string): Promise<ArrayBuffer> {
  const link = parseSheetLink(url);

  // Link yang disalin saat sheet-nya terbuka berisi gid: cukup unduh sheet itu. Namanya tetap dicek, karena link bisa menunjuk ke sheet lain.
  if (link.gid) {
    const { buffer } = await requestWorkbook(link);
    if (buffer && (await readSheetNames(buffer)).some((name) => sameSheetName(name, sheetName))) return buffer;
  }

  const { status, buffer } = await requestWorkbook({ id: link.id, gid: null });
  if (buffer) {
    if (!(await readSheetNames(buffer)).some((name) => sameSheetName(name, sheetName))) {
      throw new Error(`Sheet "${sheetName}" tidak ditemukan di spreadsheet. Cek lagi nama sheet-nya.`);
    }
    return buffer;
  }
  if (status === 404 || status === 410) throw new Error('Spreadsheet tidak ditemukan. Cek lagi link-nya.');
  if (status === 429) throw new Error('Google membatasi permintaan karena terlalu sering. Coba lagi beberapa menit lagi.');
  if (status >= 500) throw new Error('Google Sheets sedang bermasalah. Coba lagi, atau upload file .xlsx.');
  throw new Error('Spreadsheet tidak bisa dibuka. Di Google Sheets pilih Share → Anyone with the link → Viewer.');
}

// Dicoba dibaca dulu sebelum disimpan, supaya salah link/nama sheet langsung ketahuan.
export async function saveSheetSetting(url: string, sheetName: string): Promise<{ setting: SheetSetting; orderCount: number }> {
  const name = sheetName.trim();
  if (!name) throw new Error('Nama sheet wajib diisi.');
  if (name.length > 100) throw new Error('Nama sheet terlalu panjang.');
  const { id, gid } = parseSheetLink(url);
  const cleanUrl = `https://docs.google.com/spreadsheets/d/${id}/edit${gid ? `?gid=${gid}#gid=${gid}` : ''}`;

  const orders = await parseMarketplaceWorkbook(await downloadMarketplaceSheet(cleanUrl, name), name);
  await prisma.$transaction([writeSetting(SHEET_URL_KEY, cleanUrl), writeSetting(SHEET_NAME_KEY, name)]);
  return { setting: { url: cleanUrl, name }, orderCount: orders.length };
}
