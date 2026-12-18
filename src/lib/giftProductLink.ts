import { Prisma } from '@prisma/client';

// gifts.product_id is a new column the generated Prisma client may not know about yet
// (client regeneration is blocked by a locked file while the dev server runs), so it is
// always read and written with raw SQL — same approach as bad_stock.
type DbLike = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>;

export type GiftProductLink = {
  giftId: number;
  productId: number;
  productName: string;
  productSku: string | null;
};

type LinkRow = { gift_id: number; product_id: number; product_name: string; sku: string | null };

const LINK_QUERY = `SELECT g.id AS gift_id, p.id AS product_id, p.product_name, p.sku
  FROM gifts g INNER JOIN products p ON p.id = g.product_id`;

const toLink = (row: LinkRow): GiftProductLink => ({
  giftId: Number(row.gift_id),
  productId: Number(row.product_id),
  productName: row.product_name,
  productSku: row.sku,
});

export async function getGiftProductLinks(db: DbLike): Promise<Map<number, GiftProductLink>> {
  const rows = await db.$queryRawUnsafe<LinkRow[]>(LINK_QUERY);
  return new Map(rows.map((row) => [Number(row.gift_id), toLink(row)]));
}

export async function getGiftProductLink(db: DbLike, giftId: number): Promise<GiftProductLink | null> {
  const rows = await db.$queryRawUnsafe<LinkRow[]>(`${LINK_QUERY} WHERE g.id = ?`, giftId);
  return rows[0] ? toLink(rows[0]) : null;
}
