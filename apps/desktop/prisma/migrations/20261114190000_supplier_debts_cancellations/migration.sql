ALTER TABLE "purchases" ADD COLUMN "cancelled_at" DATETIME;
ALTER TABLE "purchases" ADD COLUMN "cancellation_reason" TEXT;
ALTER TABLE "purchase_items" ADD COLUMN "discount_share" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "purchase_items" ADD COLUMN "net_line_total" DECIMAL NOT NULL DEFAULT 0;

UPDATE "purchase_items"
SET "discount_share" = ROUND(
    "line_total" * COALESCE(
        (SELECT "discount" / NULLIF("subtotal", 0)
         FROM "purchases"
         WHERE "purchases"."id" = "purchase_items"."purchase_id"),
        0
    ),
    2
);

UPDATE "purchase_items"
SET "net_line_total" = "line_total" - "discount_share";

UPDATE "purchases"
SET "status" = CASE
    WHEN "due_amount" = 0 THEN 'PAID'
    WHEN "paid_amount" = 0 THEN 'UNPAID'
    ELSE 'PARTIALLY_PAID'
END
WHERE "status" = 'RECEIVED';

CREATE TABLE "supplier_payments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "supplier_id" INTEGER NOT NULL,
    "purchase_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "amount" DECIMAL NOT NULL,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "supplier_payments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "supplier_payments_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "supplier_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "supplier_payments_supplier_id_created_at_idx" ON "supplier_payments"("supplier_id", "created_at");
CREATE INDEX "supplier_payments_purchase_id_created_at_idx" ON "supplier_payments"("purchase_id", "created_at");
CREATE INDEX "supplier_payments_user_id_created_at_idx" ON "supplier_payments"("user_id", "created_at");
