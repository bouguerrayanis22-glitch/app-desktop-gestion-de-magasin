CREATE TABLE "inventory_sessions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "created_by_id" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" DATETIME,
    CONSTRAINT "inventory_sessions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "inventory_sessions_status_created_at_idx" ON "inventory_sessions"("status", "created_at");
CREATE INDEX "inventory_sessions_created_by_id_created_at_idx" ON "inventory_sessions"("created_by_id", "created_at");
CREATE UNIQUE INDEX "inventory_sessions_one_open_key" ON "inventory_sessions"("status") WHERE "status" = 'OPEN';

CREATE TABLE "inventory_lines" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "session_id" INTEGER NOT NULL,
    "variant_id" INTEGER NOT NULL,
    "expected_qty" INTEGER NOT NULL,
    "counted_qty" INTEGER,
    "last_movement_id" INTEGER,
    "counted_at" DATETIME,
    CONSTRAINT "inventory_lines_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "inventory_sessions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "inventory_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "inventory_lines_session_id_variant_id_key" ON "inventory_lines"("session_id", "variant_id");
CREATE INDEX "inventory_lines_session_id_counted_qty_idx" ON "inventory_lines"("session_id", "counted_qty");
CREATE INDEX "inventory_lines_variant_id_idx" ON "inventory_lines"("variant_id");
