import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';

import prisma from '@/lib/db';
import { buildDateTimeRangeCondition, resolveOrderViewColumn, type OrderViewColumn } from '@/lib/dateTimeRangeFilter';
import { buildOrderExportFilterSummary, getDateRangeFromRows, logExportActivity } from '@/lib/exportLog';
import { buildOrderItemFilterCondition, parseItemMatchMode } from '@/lib/olahanItemFilter';
import { getOrderTimestampCapabilities } from '@/lib/orderTimestamps';
import { buildBulkSearchCondition, normalizeBulkSearchCodes } from '@/lib/bulkOrderSearch';

export const dynamic = 'force-dynamic';

type TemplateRow = {
  order_id: number;
  order_code: string;
  order_status: string;
  created_at: Date;
  source_table: string;
};

type FilterValue = string | string[] | undefined;

const toList = (value: FilterValue): string[] => {
  if (Array.isArray(value)) {
    return value.filter(Boolean);
  }

  return value ? [value] : [];
};

type FilterPayload = { sort?: string; startDate?: string; startTime?: string; endDate?: string; endTime?: string; status?: FilterValue; creatorName?: FilterValue; warehouseId?: FilterValue; paymentMethod?: FilterValue; courierName?: FilterValue; productId?: FilterValue; giftName?: FilterValue; itemMatch?: string; selectedIds?: string; bulkCodes?: unknown };

// Kolom waktu hasil query template yang sesuai dengan tiap "Tampilan" di /olahan.
const viewFilterColumns: Record<OrderViewColumn, string> = {
  created_at: 'view_created_at',
  processing_at: 'view_processing_at',
  last_update: 'view_last_update',
};

// Rumus kolom Create Order / Processing At / Last Update, disamakan dengan /api/olahan
// supaya filter tanggal template sama persis dengan daftar yang tampil di halaman.
const buildViewTimestampSelects = async (tableName: string) => {
  const capabilities = await getOrderTimestampCapabilities(prisma, tableName);
  const pendingFallback = `CASE WHEN o.order_status = 'pending' THEN COALESCE(o.updated_at, o.created_at) ELSE o.created_at END`;
  const processingFallback = `CASE WHEN o.order_status IN ('processing', 'ready_to_ship', 'shipped', 'completed', 'rts', 'problem') THEN COALESCE(o.updated_at, o.created_at) ELSE NULL END`;
  const pendingAt = capabilities.pendingAt ? 'COALESCE(o.pending_at, o.created_at)' : pendingFallback;

  return {
    createdAt: `CASE WHEN p.payment_method = 'bank_transfer' AND p.paid_at IS NOT NULL THEN p.paid_at ELSE ${pendingAt} END`,
    processingAt: capabilities.processingAt ? 'o.processing_at' : processingFallback,
    lastUpdate: capabilities.lastUpdate ? 'COALESCE(o.last_update, o.updated_at, o.created_at)' : 'COALESCE(o.updated_at, o.created_at)',
  };
};

const buildCondition = (payload: FilterPayload, bulkCodes: string[]) => {
  const { sort, startDate, startTime, endDate, endTime, status, creatorName, warehouseId, paymentMethod, courierName, productId, giftName, itemMatch, selectedIds } = payload;
  const statusList = toList(status);
  const creatorNameList = toList(creatorName);
  const warehouseIdList = toList(warehouseId);
  const paymentMethodList = toList(paymentMethod);
  const courierNameList = toList(courierName);
  let conditionQuery = '';
  const params: Array<string | number> = [];

  if (selectedIds && selectedIds.trim() !== '') {
    const tokens = selectedIds.split(',').map((item) => item.trim()).filter(Boolean);
    const pairConditions: string[] = [];

    for (const token of tokens) {
      if (!token.includes(':')) {
        continue;
      }

      const [sourceTable, orderIdStr] = token.split(':').map((item) => item.trim());
      const source = sourceTable.toUpperCase();
      const orderId = Number(orderIdStr);

      if (['CSO', 'CSO_AUTO', 'CRM'].includes(source) && orderId > 0) {
        pairConditions.push('(source_table = ? AND order_id = ?)');
        params.push(source, orderId);
      }
    }

    conditionQuery += pairConditions.length > 0 ? ` AND (${pairConditions.join(' OR ')})` : ' AND 1=0';
    return { conditionQuery, params };
  }

  // Mode "Cari Banyak" di Data Lengkap: hanya hasil pencarian itu, filter lain diabaikan.
  if (bulkCodes.length > 0) {
    const bulkSearch = buildBulkSearchCondition(bulkCodes, 'order_code', 'resi');
    return { conditionQuery: bulkSearch.conditionQuery, params: bulkSearch.params };
  }

  const dateRange = buildDateTimeRangeCondition(viewFilterColumns[resolveOrderViewColumn(sort)], { startDate, startTime, endDate, endTime });
  conditionQuery += dateRange.conditionQuery;
  params.push(...dateRange.params);
  // Tampilan "Processing At" di /olahan hanya menampilkan pesanan yang sudah pernah diproses.
  if (resolveOrderViewColumn(sort) === 'processing_at') {
    conditionQuery += ' AND view_processing_at IS NOT NULL';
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

  if (paymentMethodList.length > 0) {
    conditionQuery += ` AND payment_method IN (${paymentMethodList.map(() => '?').join(',')})`;
    params.push(...paymentMethodList);
  }

  const itemFilter = buildOrderItemFilterCondition({ productIds: toList(productId).map(String), giftNames: toList(giftName), matchMode: parseItemMatchMode(itemMatch) },'combined_orders.order_id');
  conditionQuery += itemFilter.conditionQuery;
  params.push(...itemFilter.params);

  return { conditionQuery, params };
};

export async function POST(request: Request) {
  try {
    const body = await request.json() as FilterPayload;
    const bulkCodes = normalizeBulkSearchCodes(body.bulkCodes);
    const { conditionQuery, params } = buildCondition(body, bulkCodes);
    const viewColumn = viewFilterColumns[resolveOrderViewColumn(body.sort)];
    const [ordersView, ordersCsoView, ordersCrmView] = await Promise.all([
      buildViewTimestampSelects('orders'),
      buildViewTimestampSelects('orders_cso'),
      buildViewTimestampSelects('orders_crm'),
    ]);

    const query = `
      SELECT * FROM (
        SELECT o.id as order_id, o.order_code, o.order_status, o.created_at, o.warehouse_id, p.payment_method,
          ${ordersView.createdAt} as view_created_at, ${ordersView.processingAt} as view_processing_at, ${ordersView.lastUpdate} as view_last_update,
          CASE WHEN cu.role = 'admin' THEN NULL ELSE COALESCE(NULLIF(cu.name, ''), NULLIF(cu.email, '')) END as creator_name,
          s.tracking_number as resi,
          'CSO' as source_table
        FROM orders o
        LEFT JOIN payments p ON o.id = p.order_id
        LEFT JOIN shipments s ON o.id = s.order_id
        LEFT JOIN users cu ON cu.id = o.created_by_user_id
        WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status = 'paid')

        UNION ALL

        SELECT o.id as order_id, o.order_code, o.order_status, o.created_at, o.warehouse_id, p.payment_method,
          ${ordersCsoView.createdAt} as view_created_at, ${ordersCsoView.processingAt} as view_processing_at, ${ordersCsoView.lastUpdate} as view_last_update,
          CASE WHEN cu.role = 'admin' THEN NULL ELSE COALESCE(NULLIF(cu.name, ''), NULLIF(cu.email, '')) END as creator_name,
          s.tracking_number as resi,
          'CSO_AUTO' as source_table
        FROM orders_cso o
        LEFT JOIN payments_cso p ON o.id = p.order_id
        LEFT JOIN shipments_cso s ON o.id = s.order_id
        LEFT JOIN users cu ON cu.id = o.created_by_user_id
        WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status = 'paid')

        UNION ALL

        SELECT o.id as order_id, o.order_code, o.order_status, o.created_at, o.warehouse_id, p.payment_method,
          ${ordersCrmView.createdAt} as view_created_at, ${ordersCrmView.processingAt} as view_processing_at, ${ordersCrmView.lastUpdate} as view_last_update,
          CASE WHEN cu.role = 'admin' THEN NULL ELSE COALESCE(NULLIF(cu.name, ''), NULLIF(cu.email, '')) END as creator_name,
          s.tracking_number as resi,
          'CRM' as source_table
        FROM orders_crm o
        LEFT JOIN payments_crm p ON o.id = p.order_id
        LEFT JOIN shipments_crm s ON o.id = s.order_id
        LEFT JOIN users cu ON cu.id = o.created_by_user_id
        WHERE (p.payment_method IS NULL OR p.payment_method NOT IN ('bank_transfer', 'free') OR p.payment_status = 'paid')
      ) as combined_orders
      WHERE 1=1 ${conditionQuery}
      ORDER BY ${viewColumn} DESC, created_at DESC
    `;

    const orders = await prisma.$queryRawUnsafe<TemplateRow[]>(query, ...params);

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Template Status');

    // Setup Column Widths and Keys
    worksheet.columns = [
      { header: 'order_id', key: 'order_id', width: 25 },
      { header: 'status', key: 'status', width: 20 },
      { header: 'timestamp', key: 'timestamp', width: 25 },
      { header: 'shipment_receipt', key: 'shipment_receipt', width: 35 },
    ];

    // Style Header Row
    const headerRow = worksheet.getRow(1);
    headerRow.height = 25;
    headerRow.eachCell((cell) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF6366F1' }, // Tailwind Indigo 500
      };
      cell.font = {
        bold: true,
        color: { argb: 'FFFFFFFF' }, // White
        size: 12,
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: 'center',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF4F46E5' } }, // Tailwind Indigo 600
        bottom: { style: 'thin', color: { argb: 'FF4F46E5' } },
        left: { style: 'thin', color: { argb: 'FF4F46E5' } },
        right: { style: 'thin', color: { argb: 'FF4F46E5' } },
      };
    });

    // Freeze header row
    worksheet.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];

    // Populate Data and Style Data Rows
    orders.forEach((order, index) => {
      const row = worksheet.addRow({
        order_id: order.order_code,
        status: order.order_status,
        timestamp: order.created_at,
        shipment_receipt: '',
      });

      const isEven = index % 2 === 0;

      row.eachCell((cell, colNumber) => {
        // Alternating background colors
        if (isEven) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF9FAFB' }, // Tailwind Gray 50
          };
        }

        cell.alignment = {
          vertical: 'middle',
          horizontal: colNumber === 3 ? 'center' : 'left',
          indent: colNumber === 3 ? 0 : 1, // Add little padding for left aligned text
        };

        // Format Date for timestamp
        if (colNumber === 3) {
          cell.numFmt = 'dd/mm/yyyy hh:mm:ss';
        }

        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE5E7EB' } }, // Tailwind Gray 200
          bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } },
          left: { style: 'thin', color: { argb: 'FFE5E7EB' } },
          right: { style: 'thin', color: { argb: 'FFE5E7EB' } },
        };
      });
    });

    const buffer = await workbook.xlsx.writeBuffer();

    const fallbackDateRange = getDateRangeFromRows(orders, (order) => order.created_at);
    const filterSummary = await buildOrderExportFilterSummary({ ...body, bulkCodes, sort: resolveOrderViewColumn(body.sort) }, fallbackDateRange);
    await logExportActivity({
      request,
      target: 'Template Update Status',
      details: `Mengunduh template status untuk ${orders.length} pesanan | ${filterSummary}`,
    });

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Template_Update_Status.xlsx"`,
      },
    });
  } catch (error: unknown) {
    console.error('[API /olahan/template POST]', error);
    return NextResponse.json({ status: 'error', message: error instanceof Error ? error.message : 'Gagal membuat template status' }, { status: 500 });
  }
}
