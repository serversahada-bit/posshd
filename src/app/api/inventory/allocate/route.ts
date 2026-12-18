import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';

import prisma from '@/lib/db';
import { getGiftProductLink, getGiftProductLinks } from '@/lib/giftProductLink';

export const dynamic = 'force-dynamic';

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');

const REASON_MAX_LENGTH = 255;

type ItemType = 'product' | 'gift';

const STOCK_TABLES: Record<ItemType, { table: string; idColumn: string }> = {
  product: { table: 'warehouse_stock', idColumn: 'product_id' },
  gift: { table: 'warehouse_gift_stock', idColumn: 'gift_id' },
};

async function lockStock(tx: Prisma.TransactionClient, itemType: ItemType, itemId: number, warehouseId: number) {
  const { table, idColumn } = STOCK_TABLES[itemType];
  const rows = await tx.$queryRawUnsafe<Array<{ stock: number }>>(
    `SELECT stock FROM ${table} WHERE ${idColumn} = ? AND warehouse_id = ? FOR UPDATE`,
    itemId,
    warehouseId,
  );
  return Number(rows[0]?.stock ?? 0);
}

async function moveStock(
  tx: Prisma.TransactionClient,
  params: {
    itemType: ItemType;
    itemId: number;
    warehouseId: number;
    before: number;
    delta: number;
    reason: string;
    userId: number | null;
    occurredAt: Date;
  },
) {
  const { itemType, itemId, warehouseId, before, delta, reason, userId, occurredAt } = params;
  const { table, idColumn } = STOCK_TABLES[itemType];

  await tx.$executeRawUnsafe(
    `INSERT INTO ${table} (${idColumn}, warehouse_id, stock) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE stock = stock + VALUES(stock)`,
    itemId,
    warehouseId,
    delta,
  );
  await tx.$executeRawUnsafe(
    `INSERT INTO inventory_adjustments (item_type, item_id, warehouse_id, quantity_before, quantity_change, quantity_after, reason, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    itemType,
    itemId,
    warehouseId,
    before,
    delta,
    before + delta,
    reason.slice(0, REASON_MAX_LENGTH),
    userId,
    occurredAt,
  );
}

// Daftar hadiah yang terhubung ke Produk Utama beserta stok kedua sisi per gudang.
export async function GET() {
  try {
    const [warehouses, gifts, links, productStocks, giftStocks] = await Promise.all([
      prisma.warehouses.findMany({ select: { id: true, warehouse_name: true }, orderBy: { warehouse_name: 'asc' } }),
      prisma.gifts.findMany({ select: { id: true, gift_name: true, sku: true }, orderBy: { gift_name: 'asc' } }),
      getGiftProductLinks(prisma),
      prisma.warehouse_stock.findMany({ select: { product_id: true, warehouse_id: true, stock: true } }),
      prisma.warehouse_gift_stock.findMany({ select: { gift_id: true, warehouse_id: true, stock: true } }),
    ]);

    const data = gifts.flatMap((gift) => {
      const link = links.get(gift.id);
      if (!link) return [];
      return [{
        gift_id: gift.id,
        gift_name: gift.gift_name,
        sku: gift.sku,
        product_id: link.productId,
        product_name: link.productName,
        product_stocks: Object.fromEntries(
          productStocks.filter((row) => row.product_id === link.productId).map((row) => [String(row.warehouse_id), row.stock]),
        ),
        gift_stocks: Object.fromEntries(
          giftStocks.filter((row) => row.gift_id === gift.id).map((row) => [String(row.warehouse_id), row.stock]),
        ),
      }];
    });

    return NextResponse.json({ success: true, data: { warehouses, gifts: data } });
  } catch (error: unknown) {
    console.error('[API /inventory/allocate GET]', error);
    return NextResponse.json({ success: false, message: getErrorMessage(error) || 'Gagal mengambil data alokasi' }, { status: 500 });
  }
}

// Memindahkan stok baik antara Produk Utama dan Hadiah yang terhubung, di gudang yang sama.
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const direction = body?.direction === 'to_gift' ? 'to_gift' : body?.direction === 'to_product' ? 'to_product' : null;
    const giftId = Number(body?.gift_id || 0);
    const warehouseId = Number(body?.warehouse_id || 0);
    const quantity = Number(body?.quantity || 0);
    const note = String(body?.reason || '').trim();
    const userId = Number(body?.user_id) || null;
    const occurredAtInput = body?.occurred_at ? new Date(body.occurred_at) : null;
    const occurredAt = occurredAtInput && !Number.isNaN(occurredAtInput.getTime()) ? occurredAtInput : new Date();

    if (!direction || !giftId || !warehouseId) {
      return NextResponse.json({ success: false, message: 'Arah alokasi, hadiah, dan gudang wajib diisi.' }, { status: 400 });
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return NextResponse.json({ success: false, message: 'Jumlah harus angka bulat minimal 1.' }, { status: 400 });
    }

    const message = await prisma.$transaction(async (tx) => {
      const [gift, warehouse, link] = await Promise.all([
        tx.gifts.findUnique({ where: { id: giftId }, select: { gift_name: true } }),
        tx.warehouses.findUnique({ where: { id: warehouseId }, select: { warehouse_name: true } }),
        getGiftProductLink(tx, giftId),
      ]);
      if (!gift) throw new Error('Hadiah tidak ditemukan.');
      if (!warehouse) throw new Error('Gudang tidak ditemukan.');
      if (!link) throw new Error(`Hadiah "${gift.gift_name}" belum dihubungkan ke Produk Utama. Atur dulu di menu Hadiah.`);

      const productBefore = await lockStock(tx, 'product', link.productId, warehouseId);
      const giftBefore = await lockStock(tx, 'gift', giftId, warehouseId);

      const toGift = direction === 'to_gift';
      const available = toGift ? productBefore : giftBefore;
      if (available < quantity) {
        throw new Error(`Stok ${toGift ? `produk "${link.productName}"` : `hadiah "${gift.gift_name}"`} di ${warehouse.warehouse_name} tidak mencukupi (tersedia ${available}).`);
      }

      const giftDelta = toGift ? quantity : -quantity;
      const withNote = (text: string) => [text, note].filter(Boolean).join(' - ');
      const shared = { warehouseId, userId, occurredAt };

      await moveStock(tx, {
        ...shared,
        itemType: 'product',
        itemId: link.productId,
        before: productBefore,
        delta: -giftDelta,
        reason: withNote(toGift ? `Alokasi ke hadiah ${gift.gift_name}` : `Dikembalikan dari hadiah ${gift.gift_name}`),
      });
      await moveStock(tx, {
        ...shared,
        itemType: 'gift',
        itemId: giftId,
        before: giftBefore,
        delta: giftDelta,
        reason: withNote(toGift ? `Alokasi dari produk ${link.productName}` : `Dikembalikan ke produk ${link.productName}`),
      });

      return `Stok produk: ${productBefore} -> ${productBefore - giftDelta}. Stok hadiah: ${giftBefore} -> ${giftBefore + giftDelta}.`;
    });

    return NextResponse.json({ success: true, message });
  } catch (error: unknown) {
    console.error('[API /inventory/allocate POST]', error);
    return NextResponse.json({ success: false, message: getErrorMessage(error) || 'Gagal mengalokasikan stok' }, { status: 400 });
  }
}
