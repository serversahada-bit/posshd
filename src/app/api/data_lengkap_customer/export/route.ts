import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import ExcelJS from 'exceljs';
import { splitRegionParts } from '@/lib/address';
import { calculateShippingMultiplier, normalizeCourierKey } from '@/lib/shippingWeight';
import { buildDateTimeRangeCondition, resolveOrderViewColumn } from '@/lib/dateTimeRangeFilter';
import { buildOrderExportFilterSummary, getDateRangeFromRows, logExportActivity } from '@/lib/exportLog';
import { buildBulkSearchCondition, normalizeBulkSearchCodes } from '@/lib/bulkOrderSearch';

export const dynamic = 'force-dynamic';

async function hasColumn(tableName: string, columnName: string) {
  const rows = await prisma.$queryRaw<Array<{ total: bigint | number }>>`
    SELECT COUNT(*) AS total
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = ${tableName}
      AND COLUMN_NAME = ${columnName}
  `;

  return Number(rows[0]?.total || 0) > 0;
}

const toSafeNumber = (value: unknown): number => {
  if (typeof value === 'bigint') {
    return Number(value);
  }

  return Number(value || 0);
};

const toSafeString = (value: unknown): string => {
  if (value == null) {
    return '';
  }

  return typeof value === 'bigint' ? value.toString() : String(value);
};

const formatContactNumber = (value: unknown): string => toSafeString(value).replace(/^\+/, '');

const toExcelValue = (value: unknown): string | number | Date => {
  if (value instanceof Date) {
    return value;
  }

  if (typeof value === 'bigint') {
    const numeric = Number(value);
    return Number.isSafeInteger(numeric) ? numeric : value.toString();
  }

  if (typeof value === 'number' || typeof value === 'string') {
    return value;
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (value == null) {
    return '';
  }

  return String(value);
};

const EXCEL_TIME_ZONE = 'Asia/Jakarta';

const toDateObject = (value: unknown): Date | null => {
  if (!value) {
    return null;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const formatDateParts = (value: unknown): Record<'day' | 'month' | 'year' | 'hour' | 'minute', string> | null => {
  const date = toDateObject(value);
  if (!date) {
    return null;
  }

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: EXCEL_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));

  return {
    day: map.day || '00',
    month: map.month || '00',
    year: map.year || '0000',
    hour: map.hour || '00',
    minute: map.minute || '00',
  };
};

const formatExcelDate = (value: unknown): string => {
  const parts = formatDateParts(value);
  if (!parts) {
    return '';
  }

  return `${parts.day}/${parts.month}/${parts.year}`;
};

const formatExcelDateTime = (value: unknown): string => {
  const parts = formatDateParts(value);
  if (!parts) {
    return '';
  }

  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
};

const formatNinjaDateTime = (value: unknown): string => {
  const date = toDateObject(value);
  if (!date) {
    return '';
  }

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: EXCEL_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));

  return `${map.year || '00'}${map.month || '00'}${map.day || '00'}/${map.hour || '00'}${map.minute || '00'}${map.second || '00'}`;
};

const formatStatusLabel = (status: string | null | undefined) => {
  const map: Record<string, string> = {
    pending: 'Pending',
    processing: 'Processing',
    ready_to_ship: 'Ready To Ship',
    shipped: 'Shipped',
    completed: 'Selesai',
    rts: 'RTS',
    problem: 'Problem',
    cancelled: 'Cancel',
  };

  return map[status || ''] || status || '';
};

const buildPriceCheck = (expected: number, actual: number) => {
  const diff = expected - actual;
  return diff === 0 ? 'Aman' : `Selisih ${diff}`;
};

const buildCodCheck = (paymentMethod: string, codValue: number, totalProductPrice: number, shippingCost: number, fee: number, discount: number) => {
  if (paymentMethod !== 'cod') {
    return '';
  }

  const expected = totalProductPrice + shippingCost + fee - discount;
  const diff = codValue - expected;
  return diff === 0 ? 'Aman' : `Selisih ${diff}`;
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { sort, startDate, startTime, endDate, endTime, status, creatorName, warehouseId, courierName, selectedIds } = body;
    const bulkCodes = normalizeBulkSearchCodes(body.bulkCodes);
    const statusList: string[] = Array.isArray(status) ? status.filter(Boolean) : (status ? [status] : []);
    const creatorNameList: string[] = Array.isArray(creatorName) ? creatorName.filter(Boolean) : (creatorName ? [creatorName] : []);
    const warehouseIdList: string[] = Array.isArray(warehouseId) ? warehouseId.filter(Boolean) : (warehouseId ? [warehouseId] : []);
    const courierNameList: string[] = Array.isArray(courierName) ? courierName.filter(Boolean) : (courierName ? [courierName] : []);

    const [
      ordersHasPendingAt,
      ordersHasProcessingAt,
      ordersHasLastUpdate,
      ordersCsoHasAdvertiser,
      ordersCsoHasAdSource,
      ordersCsoHasPendingAt,
      ordersCsoHasProcessingAt,
      ordersCsoHasLastUpdate,
      ordersCrmHasAdvertiser,
      ordersCrmHasAdSource,
      ordersCrmHasPendingAt,
      ordersCrmHasProcessingAt,
      ordersCrmHasLastUpdate,
    ] = await Promise.all([
      hasColumn('orders', 'pending_at'),
      hasColumn('orders', 'processing_at'),
      hasColumn('orders', 'last_update'),
      hasColumn('orders_cso', 'advertiser_name'),
      hasColumn('orders_cso', 'ad_source'),
      hasColumn('orders_cso', 'pending_at'),
      hasColumn('orders_cso', 'processing_at'),
      hasColumn('orders_cso', 'last_update'),
      hasColumn('orders_crm', 'advertiser_name'),
      hasColumn('orders_crm', 'ad_source'),
      hasColumn('orders_crm', 'pending_at'),
      hasColumn('orders_crm', 'processing_at'),
      hasColumn('orders_crm', 'last_update'),
    ]);

    const pendingFallback = `CASE
              WHEN o.order_status = 'pending'
              THEN COALESCE(o.updated_at, o.created_at)
              ELSE o.created_at
          END`;

    const processingFallback = `CASE
              WHEN o.order_status IN ('processing', 'ready_to_ship', 'shipped', 'completed', 'rts', 'problem')
              THEN COALESCE(o.updated_at, o.created_at)
              ELSE NULL
          END`;

    // For bank-transfer/free orders that have cleared Validasi Pembayaran, "Order Masuk" should
    // reflect the moment payment was validated (p.paid_at) rather than when the order was
    // first submitted — matches the same rule applied in /api/olahan. Both methods go through
    // the same FAT approval step, so both get the same paid_at preference.
    const withPaidAtPreference = (expr: string) =>
      `CASE WHEN p.payment_method IN ('bank_transfer', 'free') AND p.paid_at IS NOT NULL THEN p.paid_at ELSE ${expr} END`;

    // Base "entered pending" expression, before the paid_at preference below is layered on top.
    const ordersRawPendingAtSelect = ordersHasPendingAt ? 'COALESCE(o.pending_at, o.created_at)' : pendingFallback;
    const ordersCsoRawPendingAtSelect = ordersCsoHasPendingAt ? 'COALESCE(o.pending_at, o.created_at)' : pendingFallback;
    const ordersCrmRawPendingAtSelect = ordersCrmHasPendingAt ? 'COALESCE(o.pending_at, o.created_at)' : pendingFallback;

    const ordersPendingAtSelect = withPaidAtPreference(ordersRawPendingAtSelect);
    const ordersProcessingAtSelect = ordersHasProcessingAt ? 'o.processing_at' : processingFallback;
    const ordersCsoAdvertiserSelect = ordersCsoHasAdvertiser ? 'o.advertiser_name' : 'NULL';
    const ordersCsoAdSourceSelect = ordersCsoHasAdSource ? 'o.ad_source' : 'NULL';
    const ordersCsoPendingAtSelect = withPaidAtPreference(ordersCsoRawPendingAtSelect);
    const ordersCsoProcessingAtSelect = ordersCsoHasProcessingAt ? 'o.processing_at' : processingFallback;
    const ordersCrmAdvertiserSelect = ordersCrmHasAdvertiser ? 'o.advertiser_name' : 'NULL';
    const ordersCrmAdSourceSelect = ordersCrmHasAdSource ? 'o.ad_source' : 'NULL';
    const ordersCrmPendingAtSelect = withPaidAtPreference(ordersCrmRawPendingAtSelect);
    const ordersCrmProcessingAtSelect = ordersCrmHasProcessingAt ? 'o.processing_at' : processingFallback;
    // Sama dengan kolom "Last Update" di /api/olahan, dipakai saat filter tanggal mengikuti Tampilan Last Update.
    const lastUpdateSelect = (hasLastUpdate: boolean) => hasLastUpdate ? 'COALESCE(o.last_update, o.updated_at, o.created_at)' : 'COALESCE(o.updated_at, o.created_at)';
    // Filter tanggal & urutan mengikuti "Tampilan" yang aktif, sama seperti daftar di halaman.
    const viewColumn = resolveOrderViewColumn(sort);

    let conditionQuery = '';
    const params: any[] = [];

    // Parse Selected IDs
    if (selectedIds && selectedIds.trim() !== '') {
      const tokens = selectedIds.split(',').map((t: string) => t.trim()).filter(Boolean);
      const pairConditions: string[] = [];

      for (const token of tokens) {
        if (token.includes(':')) {
          const [sourceTable, orderIdStr] = token.split(':').map((s: string) => s.trim());
          const sTable = sourceTable.toUpperCase();
          const orderId = parseInt(orderIdStr, 10);
          if (['CSO', 'CSO_AUTO', 'CRM'].includes(sTable) && orderId > 0) {
            pairConditions.push(`(source_table = ? AND id = ?)`);
            params.push(sTable, orderId);
          }
        } else {
          const orderId = parseInt(token, 10);
          if (orderId > 0) {
            pairConditions.push(`id = ?`);
            params.push(orderId);
          }
        }
      }

      if (pairConditions.length > 0) {
        conditionQuery += ` AND (${pairConditions.join(' OR ')})`;
      } else {
        conditionQuery += ` AND 1=0`;
      }
    } else if (bulkCodes.length > 0) {
      // Mode "Cari Banyak" di halaman: ekspor hanya hasil pencarian itu, filter lain diabaikan.
      const bulkSearch = buildBulkSearchCondition(bulkCodes, 'order_code', 'tracking_number');
      conditionQuery += bulkSearch.conditionQuery;
      params.push(...bulkSearch.params);
    } else {
      const dateRange = buildDateTimeRangeCondition(viewColumn, { startDate, startTime, endDate, endTime });
      conditionQuery += dateRange.conditionQuery;
      params.push(...dateRange.params);
      // Tampilan "Processing At" di /olahan hanya menampilkan pesanan yang sudah pernah diproses.
      if (viewColumn === 'processing_at') {
        conditionQuery += ` AND processing_at IS NOT NULL`;
      }
      if (statusList.length > 0) {
        conditionQuery += ` AND order_status IN (${statusList.map(() => '?').join(',')})`;
        params.push(...statusList);
      }
      if (creatorNameList.length > 0) {
        conditionQuery += ` AND creator_name IN (${creatorNameList.map(() => '?').join(',')})`;
        params.push(...creatorNameList);
      }
      if (warehouseIdList.length > 0) {
        conditionQuery += ` AND warehouse_id IN (${warehouseIdList.map(() => '?').join(',')})`;
        params.push(...warehouseIdList);
      }
      if (courierNameList.length > 0) {
        conditionQuery += ` AND courier_name IN (${courierNameList.map(() => '?').join(',')})`;
        params.push(...courierNameList);
      }
    }

    const rawQuery = `
      SELECT * FROM (
          SELECT 
              o.id, o.order_code, o.customer_id, ${ordersPendingAtSelect} as created_at, ${ordersRawPendingAtSelect} as latest_pending_at, o.updated_at,
              ${ordersProcessingAtSelect} as processing_at,
              ${lastUpdateSelect(ordersHasLastUpdate)} as last_update,
              o.total_product_price, o.shipping_cost, o.total_payment, o.product_discount, o.other_fee,
              o.additional_shipping_cost,
              o.order_status, o.notes, o.promo_id, o.warehouse_id,
              o.advertiser_name, o.ad_source,
              COALESCE(ca.receiver_name, c.name) as customer_name, COALESCE(ca.whatsapp_number, c.whatsapp_number) as whatsapp_number, c.email, COALESCE(ca.address, c.address) as address, c.subdistrict, ca.district as ca_district, ca.city as ca_city, ca.province as ca_province, c.age, c.complaint,
              p.payment_method, p.payment_status, p.fat_proof_url as id_reff, p.bank_name as payment_bank_name, p.paid_at as validated_at,
              rec.reported_amount as reconsil_cod_amount,
              rec.uploaded_at as reconsil_uploaded_at,
              rec.disbursed_at as reconsil_disbursed_at,
              s.courier_name, s.courier_service, s.tracking_number, s.total_weight_gram, s.weight_multiplier,
              w.warehouse_name,
              w.code as warehouse_code,
              0 as is_ro, 0 as ro_count,
              'CSO' as source_table,
              COALESCE(NULLIF(cu.email, ''), NULLIF(cu.name, ''), (SELECT COALESCE(NULLIF(u.email, ''), NULLIF(u.name, '')) FROM activity_logs a JOIN users u ON a.user_id = u.id WHERE a.action = 'Create Pesanan' AND a.details LIKE CONCAT('Order: ', o.order_code, ' | Source:%') ORDER BY a.id ASC LIMIT 1), 'User') as creator_name
          FROM orders o
          LEFT JOIN customers c ON o.customer_id = c.id
          LEFT JOIN customer_addresses ca ON ca.id = o.customer_address_id
          LEFT JOIN payments p ON o.id = p.order_id
          LEFT JOIN shipments s ON o.id = s.order_id
          LEFT JOIN warehouses w ON COALESCE(s.warehouse_id, o.warehouse_id) = w.id
          LEFT JOIN users cu ON cu.id = o.created_by_user_id
          LEFT JOIN (
            SELECT ci.tracking_number, ci.reported_amount, ci.created_at as uploaded_at, ci.disbursed_at
            FROM cod_reconciliation_items ci
            INNER JOIN (
              SELECT tracking_number, MAX(id) AS max_id
              FROM cod_reconciliation_items
              GROUP BY tracking_number
            ) latest ON latest.tracking_number = ci.tracking_number AND latest.max_id = ci.id
          ) rec ON rec.tracking_number COLLATE utf8mb4_unicode_ci = s.tracking_number COLLATE utf8mb4_unicode_ci
          WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status IN ('paid', 'rejected'))

          UNION ALL
          
          SELECT 
              o.id, o.order_code, o.customer_id, ${ordersCsoPendingAtSelect} as created_at, ${ordersCsoRawPendingAtSelect} as latest_pending_at, o.updated_at,
              ${ordersCsoProcessingAtSelect} as processing_at,
              ${lastUpdateSelect(ordersCsoHasLastUpdate)} as last_update,
              o.total_product_price, o.shipping_cost, o.total_payment, o.product_discount, o.other_fee,
              o.additional_shipping_cost,
              o.order_status, o.notes, o.promo_id, o.warehouse_id,
              ${ordersCsoAdvertiserSelect} as advertiser_name, ${ordersCsoAdSourceSelect} as ad_source,
              COALESCE(ca.receiver_name, c.name) as customer_name, COALESCE(ca.whatsapp_number, c.whatsapp_number) as whatsapp_number, c.email, COALESCE(ca.address, c.address) as address, c.subdistrict, ca.district as ca_district, ca.city as ca_city, ca.province as ca_province, c.age, c.complaint,
              p.payment_method, p.payment_status, p.fat_proof_url as id_reff, p.bank_name as payment_bank_name, p.paid_at as validated_at,
              rec.reported_amount as reconsil_cod_amount,
              rec.uploaded_at as reconsil_uploaded_at,
              rec.disbursed_at as reconsil_disbursed_at,
              s.courier_name, s.courier_service, s.tracking_number, s.total_weight_gram, s.weight_multiplier,
              w.warehouse_name,
              w.code as warehouse_code,
              COALESCE(o.is_ro, 0) as is_ro, COALESCE(o.ro_count, 0) as ro_count,
              'CSO_AUTO' as source_table,
              COALESCE(NULLIF(cu.email, ''), NULLIF(cu.name, ''), (SELECT COALESCE(NULLIF(u.email, ''), NULLIF(u.name, '')) FROM activity_logs a JOIN users u ON a.user_id = u.id WHERE a.action = 'Create Pesanan' AND a.details LIKE CONCAT('Order: ', o.order_code, ' | Source:%') ORDER BY a.id ASC LIMIT 1), 'User') as creator_name
          FROM orders_cso o
          LEFT JOIN customers c ON o.customer_id = c.id
          LEFT JOIN customer_addresses ca ON ca.id = o.customer_address_id
          LEFT JOIN payments_cso p ON o.id = p.order_id
          LEFT JOIN shipments_cso s ON o.id = s.order_id
          LEFT JOIN warehouses w ON COALESCE(s.warehouse_id, o.warehouse_id) = w.id
          LEFT JOIN users cu ON cu.id = o.created_by_user_id
          LEFT JOIN (
            SELECT ci.tracking_number, ci.reported_amount, ci.created_at as uploaded_at, ci.disbursed_at
            FROM cod_reconciliation_items ci
            INNER JOIN (
              SELECT tracking_number, MAX(id) AS max_id
              FROM cod_reconciliation_items
              GROUP BY tracking_number
            ) latest ON latest.tracking_number = ci.tracking_number AND latest.max_id = ci.id
          ) rec ON rec.tracking_number COLLATE utf8mb4_unicode_ci = s.tracking_number COLLATE utf8mb4_unicode_ci
          WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status IN ('paid', 'rejected'))

          UNION ALL
          
          SELECT 
              o.id, o.order_code, o.customer_id, ${ordersCrmPendingAtSelect} as created_at, ${ordersCrmRawPendingAtSelect} as latest_pending_at, o.updated_at,
              ${ordersCrmProcessingAtSelect} as processing_at,
              ${lastUpdateSelect(ordersCrmHasLastUpdate)} as last_update,
              o.total_product_price, o.shipping_cost, o.total_payment, o.product_discount, o.other_fee,
              o.additional_shipping_cost,
              o.order_status, o.notes, o.promo_id, o.warehouse_id,
              ${ordersCrmAdvertiserSelect} as advertiser_name, ${ordersCrmAdSourceSelect} as ad_source,
              COALESCE(ca.receiver_name, c.name) as customer_name, COALESCE(ca.whatsapp_number, c.whatsapp_number) as whatsapp_number, c.email, COALESCE(ca.address, c.address) as address, c.subdistrict, ca.district as ca_district, ca.city as ca_city, ca.province as ca_province, c.age, c.complaint,
              p.payment_method, p.payment_status, p.fat_proof_url as id_reff, p.bank_name as payment_bank_name, p.paid_at as validated_at,
              rec.reported_amount as reconsil_cod_amount,
              rec.uploaded_at as reconsil_uploaded_at,
              rec.disbursed_at as reconsil_disbursed_at,
              s.courier_name, s.courier_service, s.tracking_number, s.total_weight_gram, s.weight_multiplier,
              w.warehouse_name,
              w.code as warehouse_code,
              COALESCE(o.is_ro, 0) as is_ro, COALESCE(o.ro_count, 0) as ro_count,
              'CRM' as source_table,
              COALESCE(NULLIF(cu.email, ''), NULLIF(cu.name, ''), (SELECT COALESCE(NULLIF(u.email, ''), NULLIF(u.name, '')) FROM activity_logs a JOIN users u ON a.user_id = u.id WHERE a.action = 'Create Pesanan' AND a.details LIKE CONCAT('Order: ', o.order_code, ' | Source:%') ORDER BY a.id ASC LIMIT 1), 'User') as creator_name
          FROM orders_crm o
          LEFT JOIN customers c ON o.customer_id = c.id
          LEFT JOIN customer_addresses ca ON ca.id = o.customer_address_id
          LEFT JOIN payments_crm p ON o.id = p.order_id
          LEFT JOIN shipments_crm s ON o.id = s.order_id
          LEFT JOIN warehouses w ON COALESCE(s.warehouse_id, o.warehouse_id) = w.id
          LEFT JOIN users cu ON cu.id = o.created_by_user_id
          LEFT JOIN (
            SELECT ci.tracking_number, ci.reported_amount, ci.created_at as uploaded_at, ci.disbursed_at
            FROM cod_reconciliation_items ci
            INNER JOIN (
              SELECT tracking_number, MAX(id) AS max_id
              FROM cod_reconciliation_items
              GROUP BY tracking_number
            ) latest ON latest.tracking_number = ci.tracking_number AND latest.max_id = ci.id
          ) rec ON rec.tracking_number COLLATE utf8mb4_unicode_ci = s.tracking_number COLLATE utf8mb4_unicode_ci
          WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status IN ('paid', 'rejected'))
      ) as combined_orders
      WHERE 1=1 ${conditionQuery}
      ORDER BY ${viewColumn} DESC, created_at DESC
    `;

    const orders: any[] = await prisma.$queryRawUnsafe(rawQuery, ...params);

    const [shippingWeightSettings, courierRules] = await Promise.all([
      prisma.shipping_weight_settings.findFirst({
        select: {
          base_weight_gram: true,
          extra_weight_step_gram: true,
          rounding_tolerance_gram: true,
        },
      }),
      prisma.couriers.findMany({
        select: {
          courier_name: true,
          code: true,
          base_weight_gram: true,
          extra_weight_step_gram: true,
          rounding_tolerance_gram: true,
        },
      }),
    ]);

    const courierWeightRules: Record<string, { base_weight_gram?: number | null; extra_weight_step_gram?: number | null; rounding_tolerance_gram?: number | null }> = {};
    courierRules.forEach((courier) => {
      if (courier.code) {
        courierWeightRules[normalizeCourierKey(courier.code)] = courier;
      }
      if (courier.courier_name) {
        courierWeightRules[normalizeCourierKey(courier.courier_name)] = courier;
      }
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = '';
    const worksheet = workbook.addWorksheet('Sheet1');

    const headers = [
      'Tanggal Proses', 'No Resi', 'Timestamp', 'Unique Code', 'Data Lengkap Pesanan Pembeli', 
      'FIRST NAME', 'CONTACT*', 'Alamat', 'kota/kabupaten', 'kecamatan', 'Provinsi', 'BERAT', 
      'JUMLAH BARANG', 'Harga Barang', 'HADIAH / BONUS', 'ISI PAKET', 'COD VALUE', 'Keterangan', 
      'Ekspedisi', 'Tipe Pembayaran', 'Bukti Transfer Paket Non COD', 'Usia Customer', 
      'Keluhan / Penyakit Customer', 'Keterangan Ninja', 
      'product_name_1st', 'product_qty_1st', 'product_price_1st', 
      'product_name_2nd', 'product_qty_2nd', 'product_price_2nd', 
      'product_name_3rd', 'product_qty_3rd', 'product_price_3rd', 
      'product_name_4rd', 'product_qty_4rd', 'product_price_4rd', 
      'product_name_5rd', 'product_qty_5rd', 'product_price_5rd',
      'Cek Cod Value', 'Cek Harga Barang', 'Gudang', 'CS', 'ADV', 'Ongkir', 'Fee', 'Diskon', 'RO', 'Promo',
      'Tanggal Order', 'Tanggal Inbound', 'Tanggal Pickup', 'Tanggal Pengiriman Pertama', 'status', 'Tanggal Tiba',
      'Alasan RTS', 'CS/CRM', 'Reseller', 'SLA FF', 'Cek Resi', 'SLA NINJA', 'GUDANG', 'CUSTOMER PURCHASE', 'ID Order Lama', 'Tanggal Validasi Pembayaran', 'Nominal Reconsil COD', 'Tanggal Cair'
    ];

    const headerRow = worksheet.addRow(headers);
    headerRow.eachCell((cell) => {
      cell.font = {
        name: 'Calibri',
        family: 2,
        size: 10,
        bold: true,
      };
    });

    const promoCache: Record<string, string> = {};

    for (const order of orders) {
      let itemsTable = 'order_items';
      if (order.source_table === 'CRM') itemsTable = 'order_items_crm';
      else if (order.source_table === 'CSO_AUTO') itemsTable = 'order_items_cso';

      const itemsQuery = order.source_table === 'CSO'
        ? `
        SELECT oi.product_name, oi.qty, oi.price, oi.discount, oi.is_gift, oi.is_bundle, p.product_code 
        FROM (
          SELECT product_id, product_name, qty, price, discount, is_gift, is_bundle, order_id FROM order_items
          UNION ALL
          SELECT product_id, product_name, qty, price, discount, is_gift, is_bundle, order_id FROM order_items_resend
        ) oi
        LEFT JOIN products p ON oi.product_id = p.id AND (oi.is_gift IS NULL OR oi.is_gift = 0) AND (oi.is_bundle IS NULL OR oi.is_bundle = 0)
        WHERE oi.order_id = ?
      `
        : `
        SELECT oi.product_name, oi.qty, oi.price, oi.discount, oi.is_gift, oi.is_bundle, p.product_code 
        FROM ${itemsTable} oi
        LEFT JOIN products p ON oi.product_id = p.id AND (oi.is_gift IS NULL OR oi.is_gift = 0) AND (oi.is_bundle IS NULL OR oi.is_bundle = 0)
        WHERE oi.order_id = ?
      `;

      const items: any[] = await prisma.$queryRawUnsafe(itemsQuery, order.id);

      const productItems = [];
      const giftItems = [];
      let totalQty = 0;
      let productItemsTotal = 0;

      for (const item of items) {
        if (item.is_gift) {
          giftItems.push(item);
        } else {
          productItems.push(item);
          totalQty += Number(item.qty);
          productItemsTotal += (toSafeNumber(item.price) - toSafeNumber(item.discount || 0)) * toSafeNumber(item.qty);
        }
      }

      // --- ISI PAKET ---
      const paketParts = productItems.map(pi => `${pi.qty}_${pi.product_code || pi.product_name}`);
      let productString = paketParts.join('_');

      if (order.source_table === 'CRM' && productString) {
        productString = 'R-' + productString;
      } else if ((order.source_table === 'CSO' || order.source_table === 'CSO_AUTO') && productString) {
        productString = 'S-' + productString;
      }

      const hadiahParts = giftItems.map(gi => `${gi.qty}_${gi.product_name}`);
      const hadiahStr = hadiahParts.length > 0 ? hadiahParts.join('; ') + ';' : '';

      let isiPaketStr = productString;
      if (hadiahStr) {
        isiPaketStr += ' dan ' + hadiahStr;
      }
      isiPaketStr += ' | Kurir Hubungi Dulu Sebelum Antar Lewat Whatsapp | Ketuk Pintu/Gerbang';

      let notesStr = (order.notes || '').trim();
      if (notesStr) {
        notesStr = notesStr.replace(/[\r\n]+/g, ' ');
        isiPaketStr += ' | ' + notesStr;
      }

      // --- Address Parsing ---
      const subdistrictStr = (order.subdistrict || '').trim();
      let kecamatan = '', kotaKab = '', provinsi = '';

      if (order.ca_district || order.ca_city || order.ca_province) {
        kecamatan = order.ca_district || '';
        kotaKab = order.ca_city || '';
        provinsi = order.ca_province || '';
      } else {
        const region = splitRegionParts(subdistrictStr);
        kecamatan = region.district || '';
        kotaKab = region.city || (order.city || '');
        provinsi = region.province || (order.province || '');
      }

      let ekspedisi = order.courier_name || '';
      if (ekspedisi && order.courier_service) {
        ekspedisi += ' ' + order.courier_service;
      }

      const freePaymentReason = toSafeString(order.payment_bank_name).trim();
      const freePaymentReasonKey = freePaymentReason.toLowerCase();
      const isInternalOrOfflineFree = order.payment_method === 'free' && ['ekpedisi internal', 'ekspedisi internal', 'offline'].includes(freePaymentReasonKey);
      if (isInternalOrOfflineFree) {
        ekspedisi = '-';
      }

      const weightGram = Number(order.total_weight_gram || 0);
      // Prefer the multiplier frozen on the shipment at create/edit time — falls back to a live
      // recompute only for older rows saved before weight_multiplier existed, since those never
      // had a stored value to begin with.
      const berat = order.weight_multiplier != null
        ? Number(order.weight_multiplier)
        : calculateShippingMultiplier(weightGram, order.courier_name || '', shippingWeightSettings, courierWeightRules);

      let codValue: string | number = '';
      if (order.payment_method === 'cod' || order.payment_method === 'no_payment') {
        codValue = toSafeNumber(order.total_payment);
      }

      const processedAt = order.processing_at || order.created_at || null;
      const orderMasukAt = order.created_at || null;
      const tanggalProses = formatExcelDateTime(processedAt);
      // Timestamp follows the order's latest "entered pending" moment (pending_at, or created_at
      // for an order that's never left pending) — same signal as "Tanggal Proses", but without the
      // paid_at preference: it's meant to move the moment the order re-enters pending (e.g. edited
      // while still processing/ready_to_ship/problem), ahead of Keterangan Ninja/Tanggal Validasi
      // Pembayaran, which only move once FAT actually re-approves the payment.
      const timestamp = formatExcelDateTime(order.latest_pending_at || order.created_at || null);
      const noResiStr = order.tracking_number ? toSafeString(order.tracking_number) : '';

      const usia = order.age != null ? toExcelValue(order.age) : '-';
      const keluhan = order.complaint || '-';

      let addressUpper = (order.address || '').toUpperCase();
      addressUpper = addressUpper.replace(/[:\.]/g, '');

      // Promo
      let promoName = '-';
      if (order.promo_id) {
        const promoIds = order.promo_id.split(',').map((pid: string) => pid.trim()).filter(Boolean);
        const promoNames = [];
        for (const pid of promoIds) {
          if (!promoCache[pid]) {
            const result: any[] = await prisma.$queryRawUnsafe(`SELECT promo_name FROM promos WHERE id = ?`, parseInt(pid, 10));
            promoCache[pid] = result[0]?.promo_name || '-';
          }
          promoNames.push(promoCache[pid]);
        }
        if (promoNames.length > 0) {
          promoName = promoNames.join(', ');
        }
      }

      const csCrm = order.source_table;
      let adv = order.advertiser_name || '';
      if (csCrm === 'CRM') adv = '';
      
      const fee = Number(order.other_fee || 0);
      const ro = (order.is_ro == 1) ? (order.ro_count || '') : '';

      let keteranganNinja = '';
      if (order.order_code && order.created_at) {
        const ninjaDateTime = formatNinjaDateTime(order.created_at);
        if (ninjaDateTime) {
          keteranganNinja = `${order.order_code}#${ninjaDateTime}`;
        }
      }
      const payLabel = order.payment_method === 'cod' ? 'COD' : (order.payment_method === 'bank_transfer' ? 'transfer' : order.payment_method);
      
      const creatorName = order.creator_name || 'User';
      const sessionUserName = creatorName.replace(/ /g, '.');
      let advName = (order.advertiser_name || '')
        .replace(/\s*-\s*(?=\()/g, '')
        .replace(/\s+/g, '.');
      let advSource = order.ad_source || '';

      const isResendNoAdvertiser = csCrm === 'CSO' && notesStr.includes('[RESEND]') && !(order.advertiser_name || '').trim();

      if (csCrm === 'CRM' || isResendNoAdvertiser) {
        advName = 'CRM';
        if (notesStr.toLowerCase().includes('meta ads')) {
          advSource = 'Meta Ads';
        } else {
          advSource = '';
        }
      }

      let csAdvStr = `${sessionUserName}.${advName}`.replace(/^\.+|\.+$/g, '');
      if (!csAdvStr) csAdvStr = '-';

      const ongkirVal = Number(order.shipping_cost || 0);
      const additionalShippingCost = Number(order.additional_shipping_cost || 0);
      const diskonVal = additionalShippingCost > 0
        ? Number(order.product_discount || 0) - additionalShippingCost
        : Number(order.product_discount || 0);

      const roVal = ro ? `RO${ro}` : '-';
      const promoVal = promoName !== '-' ? promoName : '-';

      let advSourcePart = advSource ? ':' + advSource : ':-';
      if (csCrm === 'CRM' && !advSource) {
        advSourcePart = ':-';
      }

      const warehouseCode = (order.warehouse_code || 'J').toString().trim() || 'J';
      const keteranganStr = `${warehouseCode}.${csAdvStr}${advSourcePart}.${ongkirVal}.${fee}.${diskonVal}.${roVal}.${promoVal}`;

      let isiPaketShort = productString;
      if (giftItems.length > 0) {
        const hShort = giftItems.map(gi => `${gi.qty}_${gi.product_name}`);
        isiPaketShort += ` #${hShort.join('; ')}; #`;
      } else {
        isiPaketShort += ' ##';
      }

      const dataLengkap = `"${order.customer_name || ''}" "${order.whatsapp_number || ''}" "${order.address || ''}" "${isiPaketShort}" ${payLabel} : ${ekspedisi} "${order.total_product_price || 0}" "${keteranganStr}" `;

      if (keteranganNinja) {
        keteranganNinja += '$' + keteranganStr;
      }

      let buktiTransfer = '';
      const idReff = toSafeString(order.id_reff);
      if (isInternalOrOfflineFree && freePaymentReason) {
        buktiTransfer = freePaymentReason;
      } else if (order.payment_method === 'bank_transfer' && idReff) {
        buktiTransfer = idReff;
      } else if (order.payment_status === 'rejected') {
        buktiTransfer = 'rejected';
      } else if (order.payment_method === 'bank_transfer' && ['processing', 'ready_to_ship', 'shipped'].includes(order.order_status)) {
        buktiTransfer = 'Process';
      }

      let customerNameMod = order.customer_name || '';

      const tanggalOrder = formatExcelDate(order.created_at);
      const tanggalInbound = formatExcelDate(order.created_at);
      const tanggalPickup = formatExcelDate(order.processing_at);
      const tanggalPengirimanPertama = ['shipped', 'completed', 'rts', 'problem'].includes(order.order_status) ? formatExcelDate(order.updated_at) : '';
      const tanggalTiba = order.order_status === 'completed' ? formatExcelDate(order.updated_at) : '';
      const alasanRts = order.order_status === 'rts' ? (notesStr || '') : '';
      const reseller = order.order_type === 'reseller' ? 'Reseller' : '';
      const customerPurchase = Number(order.total_product_price || 0) + ongkirVal + fee - diskonVal;
      // COD orders never go through Validasi Pembayaran (no paid_at) — for those, use the
      // Reconsil COD upload date as the proxy "validation" moment instead.
      const tanggalValidasiPembayaran = order.payment_method === 'cod'
        ? formatExcelDateTime(order.reconsil_uploaded_at)
        : formatExcelDateTime(order.validated_at);
      // Bank transfer / Free orders never go through the COD courier settlement, so they'll
      // never get a reconciliation match under normal circumstances — fall back to the order's
      // own total_payment for those. A match (rare: reused/typo'd tracking number) still wins.
      const hasReconsilMatch = order.reconsil_cod_amount !== null && order.reconsil_cod_amount !== undefined;
      const isBankTransferOrFree = order.payment_method === 'bank_transfer' || order.payment_method === 'free';
      const reconsilCodNominal = hasReconsilMatch
        ? Number(order.reconsil_cod_amount)
        : (isBankTransferOrFree ? toSafeNumber(order.total_payment) : '');
      // From the courier report's own "Tanggal Cair" column (per-tracking-number disbursement
      // date, picked by the admin at upload time on /reconsil_cod) — blank when that courier's
      // report didn't have the column, or this tracking number has no reconciliation match yet.
      const tanggalCair = formatExcelDate(order.reconsil_disbursed_at);
      let oldOrderIdExport = '';
      if (notesStr.includes('[RESEND]')) {
        const match = notesStr.match(/\[OLD:(.*?)\]/);
        if (match && match[1]) {
          oldOrderIdExport = match[1].trim();
        }
      }

      const rowData: any[] = [
        tanggalProses,
        noResiStr, // treated as string by exceljs if string
        timestamp,
        order.order_code,
        dataLengkap,
        customerNameMod,
        order.whatsapp_number ? formatContactNumber(order.whatsapp_number) : '',
        addressUpper,
        kotaKab,
        kecamatan,
        provinsi,
        berat,
        totalQty,
        Number(order.total_product_price),
        hadiahStr,
        isiPaketStr,
        codValue,
        keteranganStr,
        ekspedisi,
        order.payment_method,
        buktiTransfer,
        usia,
        keluhan,
        keteranganNinja
      ];

      const exportItems = [...productItems, ...giftItems];
      for (let i = 0; i < 5; i++) {
        if (exportItems[i]) {
          rowData.push(
            (exportItems[i].product_name || '').toUpperCase(),
            toSafeNumber(exportItems[i].qty),
            (toSafeNumber(exportItems[i].price) - toSafeNumber(exportItems[i].discount || 0)) * toSafeNumber(exportItems[i].qty)
          );
        } else {
          rowData.push('', '', '');
        }
      }

      const advLabel = (csCrm === 'CRM' || isResendNoAdvertiser) ? 'CRM' : [order.advertiser_name, order.ad_source].filter(Boolean).join(':');
      const roExport = order.order_type === 'reseller' ? 'RESELLER' : (ro ? `RO${ro}` : '-');
      const promoExport = promoName && promoName !== '-' ? promoName : '-';
      const sourceLabel = (csCrm === 'CRM' || isResendNoAdvertiser) ? 'CRM' : 'CSO';
      const firstProductName = ((productItems[0]?.product_name || '') as string).toUpperCase();
      const cekHargaBarang = buildPriceCheck(Number(order.total_product_price || 0), productItemsTotal);
      const cekCodValue = buildCodCheck(order.payment_method, Number(codValue || 0), Number(order.total_product_price || 0), ongkirVal, fee, diskonVal);

      rowData.push(
        cekCodValue,
        cekHargaBarang,
        warehouseCode,
        creatorName,
        advLabel,
        ongkirVal,
        fee,
        diskonVal,
        roExport,
        promoExport,
        tanggalOrder,
        tanggalInbound,
        tanggalPickup,
        tanggalPengirimanPertama,
        formatStatusLabel(order.order_status),
        tanggalTiba,
        alasanRts,
        sourceLabel,
        reseller,
        '',
        noResiStr,
        '',
        firstProductName,
        customerPurchase,
        oldOrderIdExport,
        tanggalValidasiPembayaran,
        reconsilCodNominal,
        tanggalCair
      );

      const outputRow = worksheet.addRow(rowData.map(toExcelValue));
      outputRow.getCell(2).value = noResiStr;
      outputRow.getCell(7).value = order.whatsapp_number ? formatContactNumber(order.whatsapp_number) : '';
    }

    const referenceWidths = [
      15, 15, 20, 14, 60, 11, 14, 60, 20, 10, 11, 6, 14,
      13, 18, 60, 10, 28, 10, 16, 29, 14, 28, 56, 17, 16,
      18, 17, 16, 18, 17, 16, 18, 17, 16, 18, 17, 16, 18,
    ];
    referenceWidths.forEach((width, index) => {
      worksheet.getColumn(index + 1).width = width;
    });

    const buffer = await workbook.xlsx.writeBuffer();

    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    const timestampName = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

    const fallbackDateRange = getDateRangeFromRows(orders, (order) => order.created_at);
    const filterSummary = await buildOrderExportFilterSummary({ sort: viewColumn, startDate, startTime, endDate, endTime, status, creatorName, warehouseId, courierName, selectedIds, bulkCodes }, fallbackDateRange);
    await logExportActivity({
      request,
      target: 'Data Lengkap Customer',
      details: `Mengekspor ${orders.length} data lengkap customer | ${filterSummary}`,
    });

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Data_Lengkap_Customer_${timestampName}.xlsx"`
      }
    });

  } catch (error: any) {
    console.error('Error generating export:', error);
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}









