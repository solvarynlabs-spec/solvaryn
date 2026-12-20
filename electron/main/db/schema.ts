import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/*
 * Conventions
 *  - ids are UUID strings (sync-friendly)
 *  - money is INTEGER minor units, rates are INTEGER basis points
 *  - timestamps are ISO-8601 UTC text, business dates are YYYY-MM-DD
 *  - business entities are soft-deleted (deleted_at)
 */

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

const audit = {
  createdAt: text("created_at").notNull().default(now),
  updatedAt: text("updated_at").notNull().default(now),
  deletedAt: text("deleted_at"),
  createdBy: text("created_by"),
};

/* ------------------------------- Core -------------------------------- */

export const company = sqliteTable("company", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  legalForm: text("legal_form"),
  capital: integer("capital"),
  address: text("address"),
  city: text("city"),
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  rc: text("rc"),
  nif: text("nif"),
  nis: text("nis"),
  ai: text("ai"),
  bankAccount: text("bank_account"),
  logo: text("logo"),
  updatedAt: text("updated_at").notNull().default(now),
});

export const roles = sqliteTable("roles", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  builtIn: integer("built_in", { mode: "boolean" }).notNull().default(false),
  permissions: text("permissions").notNull().default("[]"),
  ...audit,
});

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    pinHash: text("pin_hash"),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: text("locked_until"),
    lastLoginAt: text("last_login_at"),
    preferences: text("preferences").notNull().default("{}"),
    ...audit,
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(now),
});

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: text("at").notNull().default(now),
    userId: text("user_id"),
    userName: text("user_name"),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    details: text("details"),
  },
  (t) => [index("audit_at_idx").on(t.at), index("audit_entity_idx").on(t.entity, t.entityId)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    dedupeKey: text("dedupe_key"),
    module: text("module").notNull(),
    level: text("level").notNull().default("info"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: text("link"),
    permission: text("permission"),
    readAt: text("read_at"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("notif_dedupe_uq").on(t.dedupeKey), index("notif_created_idx").on(t.createdAt)],
);

export const backups = sqliteTable("backups", {
  id: text("id").primaryKey(),
  fileName: text("file_name").notNull(),
  path: text("path").notNull(),
  size: integer("size").notNull(),
  kind: text("kind").notNull(),
  checksum: text("checksum").notNull(),
  createdAt: text("created_at").notNull().default(now),
});

export const sequences = sqliteTable(
  "sequences",
  {
    key: text("key").notNull(),
    year: integer("year").notNull(),
    next: integer("next").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.key, t.year] })],
);

export const moduleState = sqliteTable("module_state", {
  moduleId: text("module_id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  installedVersion: text("installed_version").notNull(),
  updatedAt: text("updated_at").notNull().default(now),
});

export const licenses = sqliteTable("licenses", {
  id: text("id").primaryKey(),
  raw: text("raw").notNull(),
  activatedAt: text("activated_at").notNull().default(now),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export const syncOutbox = sqliteTable(
  "sync_outbox",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    operation: text("operation").notNull(),
    payload: text("payload"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("sync_status_idx").on(t.status)],
);

export const demoRecords = sqliteTable(
  "demo_records",
  {
    tableName: text("table_name").notNull(),
    recordId: text("record_id").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.tableName, t.recordId] })],
);

/* ------------------------------ Catalog ------------------------------ */

export const taxRates = sqliteTable("tax_rates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  rate: integer("rate").notNull(),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description"),
  ...audit,
});

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    sku: text("sku"),
    barcode: text("barcode"),
    name: text("name").notNull(),
    categoryId: text("category_id").references(() => categories.id),
    unit: text("unit").notNull().default("pcs"),
    price: integer("price").notNull().default(0),
    taxRateId: text("tax_rate_id")
      .notNull()
      .references(() => taxRates.id),
    cost: integer("cost").default(0),
    minStock: real("min_stock").notNull().default(0),
    trackStock: integer("track_stock", { mode: "boolean" }).notNull().default(true),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    description: text("description"),
    ...audit,
  },
  (t) => [
    uniqueIndex("products_sku_uq").on(t.sku).where(sql`deleted_at IS NULL AND sku IS NOT NULL AND sku <> ''`),
    uniqueIndex("products_barcode_uq").on(t.barcode).where(sql`deleted_at IS NULL AND barcode IS NOT NULL AND barcode <> ''`),
    index("products_name_idx").on(t.name),
    index("products_category_idx").on(t.categoryId),
  ],
);

/* ------------------------------- Stock ------------------------------- */

export const warehouses = sqliteTable("warehouses", {
  id: text("id").primaryKey(),
  code: text("code"),
  name: text("name").notNull(),
  city: text("city"),
  address: text("address"),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  ...audit,
});

export const suppliers = sqliteTable("suppliers", {
  id: text("id").primaryKey(),
  code: text("code"),
  name: text("name").notNull(),
  contactName: text("contact_name"),
  phone: text("phone"),
  email: text("email"),
  city: text("city"),
  address: text("address"),
  nif: text("nif"),
  rc: text("rc"),
  notes: text("notes"),
  ...audit,
});

export const stockLevels = sqliteTable(
  "stock_levels",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    warehouseId: text("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    quantity: real("quantity").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.productId, t.warehouseId] })],
);

export const stockMoves = sqliteTable(
  "stock_moves",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull(),
    date: text("date").notNull(),
    kind: text("kind").notNull(), // in | out | transfer | adjustment
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    warehouseId: text("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: text("to_warehouse_id").references(() => warehouses.id),
    quantity: real("quantity").notNull(),
    unitCost: integer("unit_cost"),
    supplierId: text("supplier_id").references(() => suppliers.id),
    source: text("source").notNull().default("manual"), // manual | pos | invoice | inventory
    sourceId: text("source_id"),
    note: text("note"),
    ...audit,
  },
  (t) => [index("moves_product_idx").on(t.productId), index("moves_date_idx").on(t.date), index("moves_source_idx").on(t.source, t.sourceId)],
);

export const inventories = sqliteTable("inventories", {
  id: text("id").primaryKey(),
  reference: text("reference").notNull(),
  date: text("date").notNull(),
  warehouseId: text("warehouse_id")
    .notNull()
    .references(() => warehouses.id),
  status: text("status").notNull().default("draft"), // draft | validated | cancelled
  note: text("note"),
  validatedAt: text("validated_at"),
  validatedBy: text("validated_by"),
  ...audit,
});

export const inventoryLines = sqliteTable(
  "inventory_lines",
  {
    id: text("id").primaryKey(),
    inventoryId: text("inventory_id")
      .notNull()
      .references(() => inventories.id, { onDelete: "cascade" }),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    expected: real("expected").notNull(),
    counted: real("counted"),
  },
  (t) => [uniqueIndex("inv_line_uq").on(t.inventoryId, t.productId)],
);

/* -------------------------------- POS -------------------------------- */

export const cashSessions = sqliteTable("cash_sessions", {
  id: text("id").primaryKey(),
  reference: text("reference").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  warehouseId: text("warehouse_id"),
  openedAt: text("opened_at").notNull().default(now),
  openingFloat: integer("opening_float").notNull().default(0),
  closedAt: text("closed_at"),
  expectedCash: integer("expected_cash"),
  countedCash: integer("counted_cash"),
  status: text("status").notNull().default("open"),
  note: text("note"),
});

export const sales = sqliteTable(
  "sales",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    sessionId: text("session_id")
      .notNull()
      .references(() => cashSessions.id),
    customerId: text("customer_id"),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    subtotal: integer("subtotal").notNull(),
    discount: integer("discount").notNull().default(0),
    tax: integer("tax").notNull(),
    total: integer("total").notNull(),
    paymentMethod: text("payment_method").notNull(), // cash | card | cheque | transfer
    amountPaid: integer("amount_paid").notNull(),
    change: integer("change").notNull().default(0),
    status: text("status").notNull().default("completed"), // completed | refunded
    refundOf: text("refund_of"),
    createdAt: text("created_at").notNull().default(now),
  },
  (t) => [index("sales_date_idx").on(t.date), index("sales_session_idx").on(t.sessionId)],
);

export const saleLines = sqliteTable("sale_lines", {
  id: text("id").primaryKey(),
  saleId: text("sale_id")
    .notNull()
    .references(() => sales.id, { onDelete: "cascade" }),
  productId: text("product_id").notNull(),
  name: text("name").notNull(),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  discountBp: integer("discount_bp").notNull().default(0),
  taxRate: integer("tax_rate").notNull(),
  net: integer("net").notNull(),
  tax: integer("tax").notNull(),
  total: integer("total").notNull(),
});

/* ------------------------- Customers / Invoice ------------------------ */

export const customers = sqliteTable(
  "customers",
  {
    id: text("id").primaryKey(),
    code: text("code"),
    kind: text("kind").notNull().default("company"),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    phone: text("phone"),
    email: text("email"),
    city: text("city"),
    address: text("address"),
    rc: text("rc"),
    nif: text("nif"),
    nis: text("nis"),
    ai: text("ai"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("customers_name_idx").on(t.name)],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(), // quote | invoice | credit_note
    number: text("number"),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id),
    date: text("date").notNull(),
    dueDate: text("due_date"),
    status: text("status").notNull().default("draft"),
    paymentMethod: text("payment_method").notNull().default("transfer"),
    subtotal: integer("subtotal").notNull().default(0),
    discount: integer("discount").notNull().default(0),
    tax: integer("tax").notNull().default(0),
    stampDuty: integer("stamp_duty").notNull().default(0),
    total: integer("total").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    notes: text("notes"),
    terms: text("terms"),
    sourceId: text("source_id"),
    issuedAt: text("issued_at"),
    ...audit,
  },
  (t) => [
    uniqueIndex("invoices_number_uq").on(t.kind, t.number).where(sql`number IS NOT NULL`),
    index("invoices_customer_idx").on(t.customerId),
    index("invoices_date_idx").on(t.date),
    index("invoices_status_idx").on(t.kind, t.status),
  ],
);

export const invoiceLines = sqliteTable("invoice_lines", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id")
    .notNull()
    .references(() => invoices.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  productId: text("product_id"),
  description: text("description").notNull(),
  quantity: real("quantity").notNull(),
  unitPrice: integer("unit_price").notNull(),
  discountBp: integer("discount_bp").notNull().default(0),
  taxRate: integer("tax_rate").notNull(),
  net: integer("net").notNull(),
  tax: integer("tax").notNull(),
  total: integer("total").notNull(),
});

export const invoicePayments = sqliteTable("invoice_payments", {
  id: text("id").primaryKey(),
  invoiceId: text("invoice_id")
    .notNull()
    .references(() => invoices.id),
  date: text("date").notNull(),
  amount: integer("amount").notNull(),
  method: text("method").notNull(),
  reference: text("reference"),
  accountId: text("account_id"),
  ...audit,
});

/* -------------------------------- CRM -------------------------------- */

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  company: text("company"),
  email: text("email"),
  phone: text("phone"),
  source: text("source"),
  status: text("status").notNull().default("new"),
  estimatedValue: integer("estimated_value"),
  notes: text("notes"),
  convertedCustomerId: text("converted_customer_id"),
  ...audit,
});

export const pipelineStages = sqliteTable("pipeline_stages", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  probability: integer("probability").notNull().default(10),
  ...audit,
});

export const opportunities = sqliteTable(
  "opportunities",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    customerId: text("customer_id").references(() => customers.id),
    stageId: text("stage_id")
      .notNull()
      .references(() => pipelineStages.id),
    amount: integer("amount"),
    expectedClose: text("expected_close"),
    status: text("status").notNull().default("open"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("opp_stage_idx").on(t.stageId)],
);

export const activities = sqliteTable(
  "activities",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    subject: text("subject").notNull(),
    dueDate: text("due_date").notNull(),
    customerId: text("customer_id").references(() => customers.id),
    opportunityId: text("opportunity_id").references(() => opportunities.id),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("activities_due_idx").on(t.dueDate)],
);

/* --------------------------------- HR -------------------------------- */

export const departments = sqliteTable("departments", {
  id: text("id").primaryKey(),
  code: text("code"),
  name: text("name").notNull(),
  description: text("description"),
  ...audit,
});

export const employees = sqliteTable(
  "employees",
  {
    id: text("id").primaryKey(),
    matricule: text("matricule"),
    lastName: text("last_name").notNull(),
    firstName: text("first_name").notNull(),
    gender: text("gender"),
    birthDate: text("birth_date"),
    nin: text("nin"),
    nss: text("nss"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    departmentId: text("department_id").references(() => departments.id),
    position: text("position"),
    contractType: text("contract_type").notNull().default("cdi"),
    hireDate: text("hire_date").notNull(),
    endDate: text("end_date"),
    baseSalary: integer("base_salary").notNull().default(0),
    cotisableBonus: integer("cotisable_bonus").notNull().default(0),
    nonCotisableAllowance: integer("non_cotisable_allowance").notNull().default(0),
    bankAccount: text("bank_account"),
    status: text("status").notNull().default("active"),
    ...audit,
  },
  (t) => [uniqueIndex("employees_matricule_uq").on(t.matricule).where(sql`deleted_at IS NULL AND matricule IS NOT NULL`)],
);

export const leaveTypes = sqliteTable("leave_types", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  daysPerYear: real("days_per_year").notNull().default(30),
  paid: integer("paid", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const leaveRequests = sqliteTable(
  "leave_requests",
  {
    id: text("id").primaryKey(),
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id),
    leaveTypeId: text("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    days: real("days").notNull(),
    status: text("status").notNull().default("pending"),
    reason: text("reason"),
    decidedBy: text("decided_by"),
    decidedAt: text("decided_at"),
    ...audit,
  },
  (t) => [index("leave_emp_idx").on(t.employeeId), index("leave_dates_idx").on(t.startDate, t.endDate)],
);

/* ------------------------------ Finance ------------------------------ */

export const financeAccounts = sqliteTable("finance_accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("bank"),
  bankName: text("bank_name"),
  accountNumber: text("account_number"),
  openingBalance: integer("opening_balance").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const financeCategories = sqliteTable("finance_categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  ...audit,
});

export const financeTransactions = sqliteTable(
  "finance_transactions",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    kind: text("kind").notNull(), // income | expense
    accountId: text("account_id")
      .notNull()
      .references(() => financeAccounts.id),
    categoryId: text("category_id").references(() => financeCategories.id),
    label: text("label").notNull(),
    amount: integer("amount").notNull(),
    reference: text("reference"),
    source: text("source").notNull().default("manual"),
    sourceId: text("source_id"),
    transferId: text("transfer_id"),
    ...audit,
  },
  (t) => [index("fin_tx_date_idx").on(t.date), index("fin_tx_account_idx").on(t.accountId), index("fin_tx_source_idx").on(t.source, t.sourceId)],
);

/* ------------------------------ Payroll ------------------------------ */

export const payRuns = sqliteTable(
  "pay_runs",
  {
    id: text("id").primaryKey(),
    period: text("period").notNull(), // YYYY-MM
    status: text("status").notNull().default("draft"), // draft | validated | paid
    rules: text("rules").notNull(),
    totalGross: integer("total_gross").notNull().default(0),
    totalNet: integer("total_net").notNull().default(0),
    totalEmployerCost: integer("total_employer_cost").notNull().default(0),
    validatedAt: text("validated_at"),
    paidAt: text("paid_at"),
    ...audit,
  },
  (t) => [uniqueIndex("pay_runs_period_uq").on(t.period).where(sql`deleted_at IS NULL`)],
);

export const payslips = sqliteTable(
  "payslips",
  {
    id: text("id").primaryKey(),
    payRunId: text("pay_run_id")
      .notNull()
      .references(() => payRuns.id, { onDelete: "cascade" }),
    employeeId: text("employee_id")
      .notNull()
      .references(() => employees.id),
    baseSalary: integer("base_salary").notNull(),
    absenceDays: real("absence_days").notNull().default(0),
    cotisableBonus: integer("cotisable_bonus").notNull().default(0),
    nonCotisableAllowance: integer("non_cotisable_allowance").notNull().default(0),
    baseEarned: integer("base_earned").notNull(),
    gross: integer("gross").notNull(),
    employeeSocial: integer("employee_social").notNull(),
    taxable: integer("taxable").notNull(),
    incomeTax: integer("income_tax").notNull(),
    net: integer("net").notNull(),
    employerSocial: integer("employer_social").notNull(),
  },
  (t) => [uniqueIndex("payslip_run_emp_uq").on(t.payRunId, t.employeeId)],
);

/* ------------------------------- Santé ------------------------------- */

export const patients = sqliteTable(
  "patients",
  {
    id: text("id").primaryKey(),
    fileNumber: text("file_number"),
    lastName: text("last_name").notNull(),
    firstName: text("first_name").notNull(),
    gender: text("gender").notNull().default("m"),
    birthDate: text("birth_date"),
    phone: text("phone"),
    email: text("email"),
    city: text("city"),
    address: text("address"),
    insurer: text("insurer").default("none"),
    insuranceNumber: text("insurance_number"),
    bloodGroup: text("blood_group"),
    allergies: text("allergies"),
    history: text("history"),
    currentTreatment: text("current_treatment"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("patients_name_idx").on(t.lastName, t.firstName), index("patients_phone_idx").on(t.phone)],
);

export const practitioners = sqliteTable("practitioners", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  specialty: text("specialty"),
  orderNumber: text("order_number"),
  phone: text("phone"),
  email: text("email"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const appointments = sqliteTable(
  "appointments",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    time: text("time").notNull(),
    duration: integer("duration").notNull().default(20),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    reason: text("reason"),
    status: text("status").notNull().default("scheduled"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("appt_date_idx").on(t.date, t.time), index("appt_patient_idx").on(t.patientId)],
);

export const visits = sqliteTable(
  "visits",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    reason: text("reason"),
    weight: real("weight"),
    height: real("height"),
    temperature: real("temperature"),
    bloodPressure: text("blood_pressure"),
    pulse: integer("pulse"),
    examination: text("examination"),
    diagnosis: text("diagnosis"),
    treatment: text("treatment"),
    fee: integer("fee").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    paymentMethod: text("payment_method").default("cash"),
    ...audit,
  },
  (t) => [index("visits_date_idx").on(t.date), index("visits_patient_idx").on(t.patientId)],
);

export const prescriptions = sqliteTable(
  "prescriptions",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    items: text("items").notNull(),
    advice: text("advice"),
    ...audit,
  },
  (t) => [index("rx_patient_idx").on(t.patientId)],
);

export const certificates = sqliteTable("certificates", {
  id: text("id").primaryKey(),
  date: text("date").notNull(),
  patientId: text("patient_id")
    .notNull()
    .references(() => patients.id),
  practitionerId: text("practitioner_id").references(() => practitioners.id),
  kind: text("kind").notNull().default("rest"),
  startDate: text("start_date"),
  restDays: integer("rest_days"),
  details: text("details"),
  ...audit,
});

export const dentalActs = sqliteTable("dental_acts", {
  id: text("id").primaryKey(),
  code: text("code"),
  name: text("name").notNull(),
  price: integer("price").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const dentalTreatments = sqliteTable(
  "dental_treatments",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    tooth: integer("tooth"),
    actId: text("act_id")
      .notNull()
      .references(() => dentalActs.id),
    surface: text("surface"),
    status: text("status").notNull().default("planned"),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    fee: integer("fee").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("dental_patient_idx").on(t.patientId, t.tooth)],
);

export const medicineLots = sqliteTable(
  "medicine_lots",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    lotNumber: text("lot_number").notNull(),
    expiryDate: text("expiry_date").notNull(),
    quantity: real("quantity").notNull().default(0),
    supplierId: text("supplier_id").references(() => suppliers.id),
    receivedDate: text("received_date"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("lots_expiry_idx").on(t.expiryDate), index("lots_product_idx").on(t.productId)],
);

export const pharmacyPrescriptions = sqliteTable("pharmacy_prescriptions", {
  id: text("id").primaryKey(),
  date: text("date").notNull(),
  patientName: text("patient_name").notNull(),
  doctorName: text("doctor_name"),
  insurer: text("insurer").default("none"),
  insuranceNumber: text("insurance_number"),
  amount: integer("amount").notNull().default(0),
  insuredPart: integer("insured_part").notNull().default(0),
  status: text("status").notNull().default("pending"),
  items: text("items"),
  ...audit,
});

export const animals = sqliteTable(
  "animals",
  {
    id: text("id").primaryKey(),
    code: text("code"),
    name: text("name").notNull(),
    species: text("species").notNull().default("dog"),
    breed: text("breed"),
    sex: text("sex").default("m"),
    birthDate: text("birth_date"),
    color: text("color"),
    microchip: text("microchip"),
    weight: real("weight"),
    ownerName: text("owner_name").notNull(),
    ownerPhone: text("owner_phone"),
    ownerAddress: text("owner_address"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("animals_owner_idx").on(t.ownerName)],
);

export const vetVisits = sqliteTable(
  "vet_visits",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    animalId: text("animal_id")
      .notNull()
      .references(() => animals.id),
    reason: text("reason"),
    weight: real("weight"),
    temperature: real("temperature"),
    examination: text("examination"),
    diagnosis: text("diagnosis"),
    treatment: text("treatment"),
    fee: integer("fee").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    paymentMethod: text("payment_method").default("cash"),
    ...audit,
  },
  (t) => [index("vet_visits_animal_idx").on(t.animalId, t.date)],
);

export const vaccinations = sqliteTable(
  "vaccinations",
  {
    id: text("id").primaryKey(),
    animalId: text("animal_id")
      .notNull()
      .references(() => animals.id),
    vaccine: text("vaccine").notNull(),
    date: text("date").notNull(),
    batch: text("batch"),
    nextDue: text("next_due"),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("vacc_due_idx").on(t.nextDue)],
);

export const labTests = sqliteTable("lab_tests", {
  id: text("id").primaryKey(),
  code: text("code"),
  name: text("name").notNull(),
  section: text("section").notNull().default("biochemistry"),
  sampleType: text("sample_type").default("blood"),
  unit: text("unit"),
  refLow: real("ref_low"),
  refHigh: real("ref_high"),
  refText: text("ref_text"),
  price: integer("price").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  ...audit,
});

export const labRequests = sqliteTable(
  "lab_requests",
  {
    id: text("id").primaryKey(),
    reference: text("reference"),
    date: text("date").notNull(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    prescriber: text("prescriber"),
    urgent: integer("urgent", { mode: "boolean" }).notNull().default(false),
    status: text("status").notNull().default("received"),
    total: integer("total").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    notes: text("notes"),
    validatedBy: text("validated_by"),
    validatedAt: text("validated_at"),
    ...audit,
  },
  (t) => [index("lab_req_date_idx").on(t.date), index("lab_req_patient_idx").on(t.patientId)],
);

export const labResults = sqliteTable(
  "lab_results",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => labRequests.id),
    testId: text("test_id")
      .notNull()
      .references(() => labTests.id),
    value: text("value"),
    flag: text("flag"),
    comment: text("comment"),
    ...audit,
  },
  (t) => [index("lab_res_request_idx").on(t.requestId)],
);

export const physioPlans = sqliteTable(
  "physio_plans",
  {
    id: text("id").primaryKey(),
    patientId: text("patient_id")
      .notNull()
      .references(() => patients.id),
    diagnosis: text("diagnosis").notNull(),
    prescriber: text("prescriber"),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    startDate: text("start_date").notNull(),
    sessionsPrescribed: integer("sessions_prescribed").notNull().default(10),
    sessionFee: integer("session_fee").notNull().default(0),
    status: text("status").notNull().default("active"),
    goals: text("goals"),
    ...audit,
  },
  (t) => [index("physio_plan_patient_idx").on(t.patientId)],
);

export const physioSessions = sqliteTable(
  "physio_sessions",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => physioPlans.id),
    date: text("date").notNull(),
    practitionerId: text("practitioner_id").references(() => practitioners.id),
    painBefore: integer("pain_before"),
    painAfter: integer("pain_after"),
    techniques: text("techniques"),
    fee: integer("fee").notNull().default(0),
    paid: integer("paid").notNull().default(0),
    notes: text("notes"),
    ...audit,
  },
  (t) => [index("physio_session_plan_idx").on(t.planId, t.date)],
);
