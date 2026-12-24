import "@tanstack/react-start/server-only";
import { z } from "zod";
import { ACCOUNT_TYPES, CURRENCIES, DEBT_TYPES, FREQUENCIES, TX_TYPES } from "@/lib/finance";

export const TABLE_NAMES = [
  "profiles",
  "accounts",
  "categories",
  "people",
  "transactions",
  "borrowings",
  "lendings",
  "debts",
  "debt_payments",
  "recurring_payments",
  "budgets",
  "savings_goals",
  "savings_contributions",
  "reminders",
] as const;

export type FinanceTableName = (typeof TABLE_NAMES)[number];

export const tableNameSchema = z.enum(TABLE_NAMES);

const MAX_MONEY = 1_000_000_000_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Rejects MongoDB query/update operators (`$gt`, `$ne`, `$where`, etc.) and
 * dotted path keys anywhere in untrusted nested JSON payloads.
 */
export function assertNoMongoOperators(value: unknown, allowDotsInKeys = false): void {
  if (value === null || value === undefined || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoMongoOperators(item, allowDotsInKeys);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k.startsWith("$") || (!allowDotsInKeys && k.includes("."))) {
      throw new Error("Invalid input key.");
    }
    if (k === "__proto__" || k === "constructor" || k === "prototype") {
      throw new Error("Invalid input key.");
    }
    assertNoMongoOperators(v, allowDotsInKeys);
  }
}

export const idSchema = z.string().trim().regex(SAFE_ID_RE, "Invalid identifier.");
const optionalIdSchema = idSchema.nullable().optional();

const isoDateSchema = z.string().trim().regex(ISO_DATE_RE, "Date must be YYYY-MM-DD.");
const optionalIsoDateSchema = isoDateSchema.nullable().optional();

const positiveMoneySchema = z.coerce
  .number()
  .finite()
  .gt(0, "Amount must be greater than zero.")
  .max(MAX_MONEY, "Amount is too large.")
  .transform(roundMoney);

const nonNegativeMoneySchema = z.coerce
  .number()
  .finite()
  .min(0, "Amount cannot be negative.")
  .max(MAX_MONEY, "Amount is too large.")
  .transform(roundMoney);

const shortText = (max = 120) => z.string().trim().min(1).max(max);
const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : (v ?? null)));

const currencyCodeSchema = z
  .string()
  .trim()
  .refine((v) => v in CURRENCIES, "Unsupported currency.");

export const profileUpdateSchema = z
  .object({
    full_name: optionalText(120),
    currency: currencyCodeSchema.optional(),
    monthly_savings_target: nonNegativeMoneySchema.optional(),
    salary_amount: nonNegativeMoneySchema.optional(),
    salary_day: z.coerce.number().int().min(1).max(31).nullable().optional(),
    salary_account_id: optionalIdSchema,
    daily_limit: positiveMoneySchema.nullable().optional(),
    daily_plan_lookback: z.coerce.number().int().min(7).max(365).optional(),
    payment_methods: z.array(shortText(60)).min(1).max(20).nullable().optional(),
    category_limits: z.record(shortText(60), nonNegativeMoneySchema).nullable().optional(),
  })
  .strict();

export const accountCreateSchema = z
  .object({
    name: shortText(80),
    type: z.enum(ACCOUNT_TYPES).default("bank"),
    opening_balance: z.coerce
      .number()
      .finite()
      .min(-MAX_MONEY)
      .max(MAX_MONEY)
      .transform(roundMoney)
      .default(0),
  })
  .strict();

export const accountUpdateSchema = accountCreateSchema.partial().strict();

export const categoryCreateSchema = z
  .object({
    name: shortText(60),
    kind: z.enum(["expense", "income"]).default("expense"),
    color: optionalText(32),
  })
  .strict();

export const categoryUpdateSchema = categoryCreateSchema.partial().strict();

export const personCreateSchema = z
  .object({
    name: shortText(100),
    phone: optionalText(40),
    notes: optionalText(500),
  })
  .strict();

export const personUpdateSchema = personCreateSchema.partial().strict();

export const transactionCreateSchema = z
  .object({
    type: z.enum(TX_TYPES),
    amount: positiveMoneySchema,
    date: isoDateSchema,
    category: optionalText(80),
    description: optionalText(240),
    notes: optionalText(1000),
    payment_method: optionalText(60),
    account_id: optionalIdSchema,
    to_account_id: optionalIdSchema,
    person_id: optionalIdSchema,
    source: optionalText(80),
    is_recurring: z.boolean().optional().default(false),
    borrowing_id: optionalIdSchema,
    lending_id: optionalIdSchema,
    debt_id: optionalIdSchema,
  })
  .strict();

export const transactionUpdateSchema = transactionCreateSchema.partial().strict();

export const borrowingCreateSchema = z
  .object({
    person_id: optionalIdSchema,
    person_name: shortText(100),
    amount: positiveMoneySchema,
    amount_repaid: nonNegativeMoneySchema.optional().default(0),
    date: isoDateSchema,
    due_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const borrowingUpdateSchema = borrowingCreateSchema.partial().strict();

export const lendingCreateSchema = z
  .object({
    person_id: optionalIdSchema,
    person_name: shortText(100),
    amount: positiveMoneySchema,
    amount_received: nonNegativeMoneySchema.optional().default(0),
    date: isoDateSchema,
    expected_return_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const lendingUpdateSchema = lendingCreateSchema.partial().strict();

export const debtCreateSchema = z
  .object({
    name: shortText(100),
    provider: optionalText(100),
    type: z.enum(DEBT_TYPES).default("loan"),
    total_amount: positiveMoneySchema,
    paid_amount: nonNegativeMoneySchema.optional().default(0),
    interest_rate: z.coerce
      .number()
      .finite()
      .min(0)
      .max(500)
      .transform(roundMoney)
      .optional()
      .default(0),
    emi_amount: nonNegativeMoneySchema.optional().default(0),
    due_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const debtUpdateSchema = debtCreateSchema.partial().strict();

export const debtPaymentCreateSchema = z
  .object({
    debt_id: idSchema,
    amount: positiveMoneySchema,
    date: isoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const debtPaymentUpdateSchema = debtPaymentCreateSchema.partial().strict();

export const recurringCreateSchema = z
  .object({
    name: shortText(100),
    amount: positiveMoneySchema,
    category: optionalText(80),
    frequency: z.enum(FREQUENCIES).default("monthly"),
    start_date: isoDateSchema,
    next_due_date: isoDateSchema,
    payment_method: optionalText(60),
    account_id: optionalIdSchema,
    active: z.boolean().optional().default(true),
  })
  .strict();

export const recurringUpdateSchema = recurringCreateSchema.partial().strict();

export const budgetCreateSchema = z
  .object({
    category: shortText(80),
    amount: positiveMoneySchema,
    month: isoDateSchema,
  })
  .strict();

export const budgetUpdateSchema = budgetCreateSchema.partial().strict();

export const goalCreateSchema = z
  .object({
    name: shortText(100),
    target_amount: positiveMoneySchema,
    saved_amount: nonNegativeMoneySchema.optional().default(0),
    target_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const goalUpdateSchema = goalCreateSchema.partial().strict();

export const contributionCreateSchema = z
  .object({
    goal_id: idSchema,
    amount: positiveMoneySchema,
    date: isoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const contributionUpdateSchema = contributionCreateSchema.partial().strict();

export const reminderUpdateSchema = z
  .object({
    type: shortText(60).optional(),
    enabled: z.boolean(),
  })
  .strict();

export const createBorrowingFlowSchema = z
  .object({
    person_name: shortText(100),
    amount: positiveMoneySchema,
    date: isoDateSchema,
    due_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const createLendingFlowSchema = z
  .object({
    person_name: shortText(100),
    amount: positiveMoneySchema,
    date: isoDateSchema,
    expected_return_date: optionalIsoDateSchema,
    notes: optionalText(500),
  })
  .strict();

export const settleFlowSchema = z
  .object({
    kind: z.enum(["borrowing", "lending"]),
    recordId: idSchema,
    amount: positiveMoneySchema.optional(),
    date: isoDateSchema,
    markFull: z.boolean().optional().default(false),
  })
  .strict();

export const recordDebtPaymentFlowSchema = z
  .object({
    debt_id: idSchema,
    amount: positiveMoneySchema,
    date: isoDateSchema,
    account_id: optionalIdSchema,
    notes: optionalText(500),
  })
  .strict();

export const contributeGoalFlowSchema = z
  .object({
    goal_id: idSchema,
    amount: positiveMoneySchema.optional(),
    date: isoDateSchema,
    markFull: z.boolean().optional().default(false),
  })
  .strict();

export const listRowsInputSchema = z
  .object({
    table: tableNameSchema,
    limit: z.coerce.number().int().min(1).max(1000).optional(),
    offset: z.coerce.number().int().min(0).max(100_000).optional(),
  })
  .strict();

export const saveRowInputSchema = z
  .object({
    table: tableNameSchema,
    values: z.record(z.string(), z.unknown()),
  })
  .strict();

export const deleteRowInputSchema = z
  .object({
    table: tableNameSchema,
    id: idSchema,
  })
  .strict();
