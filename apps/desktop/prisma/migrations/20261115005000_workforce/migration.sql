CREATE TABLE "attendance" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "employee_id" INTEGER NOT NULL,
    "work_date" TEXT NOT NULL,
    "check_in" DATETIME,
    "check_out" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'PRESENT',
    "note" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "attendance_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "attendance_employee_id_work_date_key" ON "attendance"("employee_id", "work_date");
CREATE INDEX "attendance_work_date_status_idx" ON "attendance"("work_date", "status");

CREATE TABLE "employee_advances" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "employee_id" INTEGER NOT NULL,
    "created_by_id" INTEGER NOT NULL,
    "amount" DECIMAL NOT NULL,
    "repaid_amount" DECIMAL NOT NULL DEFAULT 0,
    "method" TEXT NOT NULL,
    "note" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_advances_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "employee_advances_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "employee_advances_employee_id_created_at_idx" ON "employee_advances"("employee_id", "created_at");
CREATE INDEX "employee_advances_created_by_id_created_at_idx" ON "employee_advances"("created_by_id", "created_at");

CREATE TABLE "salary_payments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "employee_id" INTEGER NOT NULL,
    "created_by_id" INTEGER NOT NULL,
    "period_month" TEXT NOT NULL,
    "base" DECIMAL NOT NULL,
    "commission" DECIMAL NOT NULL,
    "bonus" DECIMAL NOT NULL DEFAULT 0,
    "deductions" DECIMAL NOT NULL DEFAULT 0,
    "advances_deducted" DECIMAL NOT NULL DEFAULT 0,
    "net" DECIMAL NOT NULL,
    "method" TEXT NOT NULL,
    "paid_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "salary_payments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_payments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "salary_payments_employee_id_period_month_key" ON "salary_payments"("employee_id", "period_month");
CREATE INDEX "salary_payments_period_month_paid_at_idx" ON "salary_payments"("period_month", "paid_at");
CREATE INDEX "salary_payments_created_by_id_paid_at_idx" ON "salary_payments"("created_by_id", "paid_at");

CREATE TABLE "salary_advance_deductions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "salary_payment_id" INTEGER NOT NULL,
    "advance_id" INTEGER NOT NULL,
    "amount" DECIMAL NOT NULL,
    CONSTRAINT "salary_advance_deductions_salary_payment_id_fkey" FOREIGN KEY ("salary_payment_id") REFERENCES "salary_payments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "salary_advance_deductions_advance_id_fkey" FOREIGN KEY ("advance_id") REFERENCES "employee_advances" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "salary_advance_deductions_salary_payment_id_advance_id_key" ON "salary_advance_deductions"("salary_payment_id", "advance_id");
CREATE INDEX "salary_advance_deductions_advance_id_idx" ON "salary_advance_deductions"("advance_id");
