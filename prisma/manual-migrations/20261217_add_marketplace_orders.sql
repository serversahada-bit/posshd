-- Data Marketplace: pesanan Shopee/TikTok/Lazada dari sheet "For Orider MP" (export BigSeller).
-- Disimpan terpisah dari orders/orders_cso/orders_crm supaya Data Pesanan, CRM, Dashboard & Rekap Harian
-- tidak ikut berubah. Jalankan SEBELUM deploy kode yang memakai tabel ini. Tidak mengubah stok yang sudah ada.

-- Nama gudang di marketplace, dipisah koma (mis. "JAKARTA 3"). Dicocokkan dengan akhir nama gudang di sheet.
ALTER TABLE warehouses
  ADD COLUMN marketplace_names VARCHAR(255) NULL AFTER shipping_origin;

UPDATE warehouses SET marketplace_names = 'JAKARTA 3' WHERE warehouse_name = 'HERBIYON BEKASI' AND marketplace_names IS NULL;
UPDATE warehouses SET marketplace_names = 'JAKARTA 4' WHERE warehouse_name = 'HERBIYON JAKARTA 4' AND marketplace_names IS NULL;
UPDATE warehouses SET marketplace_names = 'MADIUN' WHERE warehouse_name = 'HERBIYON MADIUN' AND marketplace_names IS NULL;

-- stock_state: none = data saja (stok tidak dipotong), deducted = stok sudah dipotong, returned = stok sudah dikembalikan.
CREATE TABLE marketplace_orders (
  id INT NOT NULL AUTO_INCREMENT,
  order_code VARCHAR(50) NOT NULL,
  marketplace VARCHAR(50) NOT NULL,
  store_name VARCHAR(150) NULL,
  warehouse_id INT NULL,
  marketplace_warehouse VARCHAR(150) NULL,
  warehouse_code VARCHAR(20) NULL,
  order_status ENUM('pending','processing','ready_to_ship','shipped','completed','rts','problem','cancelled') NOT NULL DEFAULT 'processing',
  marketplace_status VARCHAR(100) NULL,
  customer_name VARCHAR(150) NULL,
  whatsapp_number VARCHAR(50) NULL,
  address TEXT NULL,
  city VARCHAR(150) NULL,
  district VARCHAR(150) NULL,
  province VARCHAR(150) NULL,
  weight INT NOT NULL DEFAULT 0,
  total_qty INT NOT NULL DEFAULT 0,
  total_product_price BIGINT NOT NULL DEFAULT 0,
  revenue BIGINT NOT NULL DEFAULT 0,
  payment_method VARCHAR(30) NULL,
  courier_name VARCHAR(150) NULL,
  tracking_number VARCHAR(100) NULL,
  package_content VARCHAR(255) NULL,
  keterangan VARCHAR(255) NULL,
  stock_state ENUM('none','deducted','returned') NOT NULL DEFAULT 'none',
  created_by_user_id INT NULL,
  ordered_at DATETIME NOT NULL,
  processing_at DATETIME NOT NULL,
  last_update DATETIME NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_marketplace_orders_code (order_code),
  KEY idx_marketplace_orders_status (order_status),
  KEY idx_marketplace_orders_ordered_at (ordered_at),
  KEY idx_marketplace_orders_processing_at (processing_at),
  KEY fk_marketplace_orders_warehouse (warehouse_id),
  KEY fk_marketplace_orders_user (created_by_user_id),
  CONSTRAINT fk_marketplace_orders_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses (id) ON DELETE SET NULL,
  CONSTRAINT fk_marketplace_orders_user FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- product_id NULL = produk belum ada di POS: barangnya tercatat, stoknya tidak dipotong.
CREATE TABLE marketplace_order_items (
  id INT NOT NULL AUTO_INCREMENT,
  order_id INT NOT NULL,
  product_id INT NULL,
  product_name VARCHAR(150) NOT NULL,
  qty INT NOT NULL,
  price BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY fk_marketplace_order_items_order (order_id),
  KEY fk_marketplace_order_items_product (product_id),
  CONSTRAINT fk_marketplace_order_items_order FOREIGN KEY (order_id) REFERENCES marketplace_orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_marketplace_order_items_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
