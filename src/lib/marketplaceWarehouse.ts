// Nama gudang di marketplace (kolom warehouses.marketplace_names, dipisah koma) → gudang POS.
// Kolom dibaca lewat raw SQL supaya tidak bergantung pada Prisma client yang sudah di-generate ulang.

type RawDb = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
};

export type MarketplaceWarehouse = { id: number; warehouse_name: string; names: string[] };

const MAX_LENGTH = 255;

export const normalizeWarehouseName = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export const parseMarketplaceNames = (value: unknown): string[] =>
  [...new Set(String(value ?? '').split(',').map(normalizeWarehouseName).filter(Boolean))];

export async function loadMarketplaceWarehouses(db: RawDb): Promise<MarketplaceWarehouse[]> {
  const rows = await db.$queryRawUnsafe<Array<{ id: number; warehouse_name: string; marketplace_names: string | null }>>(
    'SELECT id, warehouse_name, marketplace_names FROM warehouses ORDER BY id ASC',
  );
  return rows.map((row) => ({ id: Number(row.id), warehouse_name: row.warehouse_name, names: parseMarketplaceNames(row.marketplace_names) }));
}

// "JAKARTA 3" cocok dengan "GM JAKARTA 3" (akhiran per kata), tapi tidak dengan "GM JAKARTA 13".
// Kalau beberapa nama cocok, yang paling panjang (paling spesifik) yang dipakai.
export function findMarketplaceWarehouse(warehouses: MarketplaceWarehouse[], sheetName: string): MarketplaceWarehouse | null {
  const target = normalizeWarehouseName(sheetName);
  if (!target) return null;

  let best: { warehouse: MarketplaceWarehouse; length: number } | null = null;
  for (const warehouse of warehouses) {
    for (const name of warehouse.names) {
      if ((target === name || target.endsWith(` ${name}`)) && (!best || name.length > best.length)) {
        best = { warehouse, length: name.length };
      }
    }
  }
  return best?.warehouse ?? null;
}

// Satu nama hanya boleh dipakai satu gudang, supaya stok tidak terpotong di gudang yang salah.
export async function assertMarketplaceNamesAvailable(db: RawDb, names: string[], currentWarehouseId: number | null) {
  if (names.length === 0) return;
  if (names.join(', ').length > MAX_LENGTH) throw new Error(`Nama Gudang Marketplace terlalu panjang (maksimal ${MAX_LENGTH} karakter).`);

  const warehouses = await loadMarketplaceWarehouses(db);
  for (const name of names) {
    const owner = warehouses.find((warehouse) => warehouse.id !== currentWarehouseId && warehouse.names.includes(name));
    if (owner) throw new Error(`Nama Gudang Marketplace "${name}" sudah dipakai ${owner.warehouse_name}.`);
  }
}
