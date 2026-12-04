CREATE TABLE "cash_closings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" TEXT NOT NULL,
    "opening" DECIMAL NOT NULL,
    "expected" DECIMAL NOT NULL,
    "counted" DECIMAL NOT NULL,
    "difference" DECIMAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cash_closings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "cash_closings_date_key" ON "cash_closings"("date");
CREATE INDEX "cash_closings_user_id_created_at_idx" ON "cash_closings"("user_id", "created_at");
