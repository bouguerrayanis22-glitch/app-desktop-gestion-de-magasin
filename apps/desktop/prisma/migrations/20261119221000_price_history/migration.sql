CREATE TABLE "price_histories" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "variant_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "old_cost" DECIMAL(12,2) NOT NULL,
    "new_cost" DECIMAL(12,2) NOT NULL,
    "old_sale" DECIMAL(12,2) NOT NULL,
    "new_sale" DECIMAL(12,2) NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "price_histories_variant_id_fkey"
      FOREIGN KEY ("variant_id") REFERENCES "product_variants" ("id")
      ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "price_histories_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users" ("id")
      ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "price_histories_variant_id_created_at_idx"
  ON "price_histories"("variant_id", "created_at");
