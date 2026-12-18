-- Menghubungkan Hadiah ke Produk Utama untuk fitur "Alokasi ke Hadiah".
-- NULL = hadiah berdiri sendiri (toples, mug, dll), stoknya tetap dikelola langsung.
-- Jalankan SEBELUM deploy kode yang memakai kolom ini. Tidak mengubah stok yang sudah ada.
ALTER TABLE gifts
  ADD COLUMN product_id INT NULL AFTER sku,
  ADD KEY fk_gifts_product (product_id),
  ADD CONSTRAINT fk_gifts_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL;
