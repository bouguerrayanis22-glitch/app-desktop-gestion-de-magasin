CREATE TABLE "customers" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "balance" DECIMAL NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

ALTER TABLE "sales" ADD COLUMN "customer_id" INTEGER REFERENCES "customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales" ADD COLUMN "due_amount" DECIMAL NOT NULL DEFAULT 0;
ALTER TABLE "sale_payments" ADD COLUMN "user_id" INTEGER REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sale_payments" ADD COLUMN "note" TEXT;

CREATE UNIQUE INDEX "customers_phone_key" ON "customers"("phone");
CREATE INDEX "customers_name_idx" ON "customers"("name");
CREATE INDEX "sales_customer_id_created_at_idx" ON "sales"("customer_id", "created_at");
CREATE INDEX "sales_status_due_amount_idx" ON "sales"("status", "due_amount");
CREATE INDEX "sale_payments_user_id_created_at_idx" ON "sale_payments"("user_id", "created_at");
