// "Cari Banyak Resi / ID Order" di Data Lengkap. Dipakai bersama oleh halaman, /api/olahan (POST),
// /api/data_lengkap_customer/export, dan /api/olahan/template supaya hasil tampilan = hasil ekspor.
//
// Aturan:
//   - Setiap kode dicocokkan SAMA PERSIS ke ID Order (order_code) ATAU Resi (tracking_number).
//     Huruf besar/kecil dianggap sama karena collation MySQL-nya case-insensitive.
//   - Saat mode ini aktif, filter lain (tanggal, status, CS, gudang, ekspedisi, Tampilan) diabaikan.

export const MAX_BULK_SEARCH_CODES = 500;

// Batas baris yang dimuat sekaligus saat mode Cari Banyak (tanpa scroll bertahap), supaya
// "pilih semua" benar-benar mencentang semua hasil. Lebih besar dari batas kode karena satu
// resi bisa cocok ke beberapa pesanan (mis. pesanan resend).
export const MAX_BULK_SEARCH_ROWS = 2000;

const normalizeKey = (value: string) => value.toLowerCase();

// Hapus duplikat (tanpa membedakan huruf besar/kecil) dengan tetap menjaga urutan input.
const dedupe = (codes: string[]) => {
  const seen = new Set<string>();
  return codes.filter((code) => {
    const key = normalizeKey(code);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// Pemisah: baris baru, koma, titik koma, tab, atau spasi. Resi dan ID Order tidak mengandung spasi.
export function parseBulkSearchInput(input: string): string[] {
  return dedupe(input.split(/[\s,;]+/).map((code) => code.trim()).filter(Boolean));
}

// Versi server: terima nilai apa pun dari body JSON, ambil string yang valid saja, lalu batasi jumlahnya.
export function normalizeBulkSearchCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const codes = value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  return dedupe(codes).slice(0, MAX_BULK_SEARCH_CODES);
}

// Potongan " AND (...)" untuk hasil UNION. Nama kolom resi berbeda antar endpoint (`resi` / `tracking_number`).
export function buildBulkSearchCondition(codes: string[], orderCodeColumn: string, resiColumn: string) {
  if (codes.length === 0) {
    return { conditionQuery: '', params: [] as string[] };
  }

  const placeholders = codes.map(() => '?').join(',');
  return {
    conditionQuery: ` AND (${orderCodeColumn} IN (${placeholders}) OR ${resiColumn} IN (${placeholders}))`,
    params: [...codes, ...codes],
  };
}

// Kode mana saja yang tidak cocok ke baris mana pun (dihitung di halaman setelah semua hasil dimuat).
export function findMissingBulkCodes(codes: string[], rows: Array<{ order_code: string; resi: string | null }>) {
  const found = new Set<string>();
  rows.forEach((row) => {
    found.add(normalizeKey(row.order_code.trim()));
    if (row.resi) found.add(normalizeKey(row.resi.trim()));
  });
  return codes.filter((code) => !found.has(normalizeKey(code)));
}
