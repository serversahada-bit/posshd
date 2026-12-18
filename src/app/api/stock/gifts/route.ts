import { NextRequest, NextResponse } from 'next/server';

import prisma from '@/lib/db';
import { getGiftProductLink, getGiftProductLinks } from '@/lib/giftProductLink';

export const dynamic = 'force-dynamic';

const getErrorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Terjadi kesalahan');

export async function GET() {
  try {
    const [warehouses, gifts, stockRows, links, productStockRows] = await Promise.all([
      prisma.warehouses.findMany({
        select: {
          id: true,
          warehouse_name: true,
        },
        orderBy: { warehouse_name: 'asc' },
      }),
      prisma.gifts.findMany({
        where: { status: 'active' },
        select: {
          id: true,
          gift_name: true,
          sku: true,
          price: true,
          image_url: true,
        },
        orderBy: { gift_name: 'asc' },
      }),
      // bad_stock is a new column the generated Prisma client doesn't know about yet
      // (client regeneration is blocked by a locked file on this machine), so read it raw.
      prisma.$queryRawUnsafe<Array<{ gift_id: number; warehouse_id: number; stock: number; bad_stock: number }>>(
        'SELECT gift_id, warehouse_id, stock, bad_stock FROM warehouse_gift_stock',
      ),
      getGiftProductLinks(prisma),
      prisma.warehouse_stock.findMany({ select: { product_id: true, warehouse_id: true, stock: true } }),
    ]);

    const stockMap: Record<number, Record<number, number>> = {};
    const badStockMap: Record<number, Record<number, number>> = {};
    stockRows.forEach((row) => {
      if (!stockMap[row.gift_id]) stockMap[row.gift_id] = {};
      if (!badStockMap[row.gift_id]) badStockMap[row.gift_id] = {};
      stockMap[row.gift_id][row.warehouse_id] = row.stock;
      badStockMap[row.gift_id][row.warehouse_id] = row.bad_stock;
    });

    const data = gifts.map((gift) => {
      const warehouse_stocks = stockMap[gift.id] || {};
      const warehouse_bad_stocks = badStockMap[gift.id] || {};
      const link = links.get(gift.id);
      const total_stock = Object.values(warehouse_stocks).reduce((sum, value) => sum + value, 0);
      const total_bad_stock = Object.values(warehouse_bad_stocks).reduce((sum, value) => sum + value, 0);

      return {
        id: gift.id,
        gift_name: gift.gift_name,
        sku: gift.sku,
        price: Number(gift.price || 0),
        image_url: gift.image_url,
        product_id: link?.productId ?? null,
        product_name: link?.productName ?? null,
        product_stocks: link
          ? Object.fromEntries(
              productStockRows.filter((row) => row.product_id === link.productId).map((row) => [String(row.warehouse_id), row.stock])
            )
          : {},
        total_stock,
        total_bad_stock,
        warehouse_stocks: Object.fromEntries(
          Object.entries(warehouse_stocks).map(([warehouseId, stock]) => [String(warehouseId), stock])
        ),
        warehouse_bad_stocks: Object.fromEntries(
          Object.entries(warehouse_bad_stocks).map(([warehouseId, stock]) => [String(warehouseId), stock])
        ),
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        warehouses,
        gifts: data,
      },
    });
  } catch (error: unknown) {
    console.error('[API /stock/gifts GET]', error);
    return NextResponse.json({ success: false, message: getErrorMessage(error) || 'Gagal mengambil data stok hadiah' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = String(body?.action || '');

    if (action !== 'update_stock') {
      return NextResponse.json({ success: false, message: 'Action tidak valid' }, { status: 400 });
    }

    const giftId = Number(body?.id || 0);
    const stocks = body?.warehouse_stocks && typeof body.warehouse_stocks === 'object' ? body.warehouse_stocks : {};
    const badStocks = body?.warehouse_bad_stocks && typeof body.warehouse_bad_stocks === 'object' ? body.warehouse_bad_stocks : {};

    if (!giftId) {
      return NextResponse.json({ success: false, message: 'ID hadiah wajib diisi.' }, { status: 400 });
    }

    // Stok baik hadiah yang terhubung hanya boleh bertambah lewat alokasi, supaya stok produk
    // selalu ikut berkurang. Stok rusak tetap boleh diubah di sini.
    const link = await getGiftProductLink(prisma, giftId);
    if (link && Object.keys(stocks).length > 0) {
      return NextResponse.json({
        success: false,
        message: `Stok hadiah ini diambil dari produk "${link.productName}". Ubah lewat menu Alokasi Hadiah.`,
      }, { status: 400 });
    }

    const warehouseIds = new Set<number>([
      ...Object.keys(stocks).map(Number),
      ...Object.keys(badStocks).map(Number),
    ]);

    await prisma.$transaction(
      Array.from(warehouseIds)
        .filter((warehouseId) => warehouseId > 0)
        .map((warehouseId) => {
          const stock = Math.max(0, Number(stocks[warehouseId]) || 0);
          const badStock = Math.max(0, Number(badStocks[warehouseId]) || 0);
          if (link) {
            return prisma.$executeRawUnsafe(
              `INSERT INTO warehouse_gift_stock (gift_id, warehouse_id, bad_stock)
               VALUES (?, ?, ?)
               ON DUPLICATE KEY UPDATE bad_stock = VALUES(bad_stock)`,
              giftId,
              warehouseId,
              badStock,
            );
          }
          return prisma.$executeRawUnsafe(
            `INSERT INTO warehouse_gift_stock (gift_id, warehouse_id, stock, bad_stock)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE stock = VALUES(stock), bad_stock = VALUES(bad_stock)`,
            giftId,
            warehouseId,
            stock,
            badStock,
          );
        })
    );

    return NextResponse.json({ success: true, message: 'Stok hadiah di semua gudang berhasil diperbarui.' });
  } catch (error: unknown) {
    console.error('[API /stock/gifts POST]', error);
    return NextResponse.json({ success: false, message: getErrorMessage(error) || 'Gagal memperbarui stok hadiah' }, { status: 500 });
  }
}
