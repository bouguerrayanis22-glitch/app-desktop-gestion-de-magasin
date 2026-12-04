ALTER TABLE "sale_items" ADD COLUMN "returned_qty" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "returns" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ticket_no" TEXT NOT NULL,
    "sale_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "refund_amount" DECIMAL NOT NULL,
    "method" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "returns_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "returns_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "return_items" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "return_id" INTEGER NOT NULL,
    "sale_item_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "refund_amount" DECIMAL NOT NULL,
    CONSTRAINT "return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "returns" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "return_items_sale_item_id_fkey" FOREIGN KEY ("sale_item_id") REFERENCES "sale_items" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "returns_ticket_no_key" ON "returns"("ticket_no");
CREATE INDEX "returns_sale_id_created_at_idx" ON "returns"("sale_id", "created_at");
CREATE INDEX "returns_user_id_created_at_idx" ON "returns"("user_id", "created_at");
CREATE INDEX "return_items_return_id_idx" ON "return_items"("return_id");
CREATE INDEX "return_items_sale_item_id_idx" ON "return_items"("sale_item_id");
