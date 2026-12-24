import "@tanstack/react-start/server-only";
import type { Db } from "mongodb";
import type { Borrowing, Debt, Lending, Profile, SavingsGoal } from "@/lib/types";
import { seedUserDefaults } from "./db.server";
import {
  accountCreateSchema,
  accountUpdateSchema,
  assertNoMongoOperators,
  borrowingCreateSchema,
  borrowingUpdateSchema,
  budgetCreateSchema,
  budgetUpdateSchema,
  categoryCreateSchema,
  categoryUpdateSchema,
  contributionCreateSchema,
  contributionUpdateSchema,
  createBorrowingFlowSchema,
  createLendingFlowSchema,
  contributeGoalFlowSchema,
  debtCreateSchema,
  debtPaymentCreateSchema,
  debtPaymentUpdateSchema,
  debtUpdateSchema,
  goalCreateSchema,
  goalUpdateSchema,
  idSchema,
  lendingCreateSchema,
  lendingUpdateSchema,
  personCreateSchema,
  personUpdateSchema,
  profileUpdateSchema,
  recordDebtPaymentFlowSchema,
  recurringCreateSchema,
  recurringUpdateSchema,
  reminderUpdateSchema,
  roundMoney,
  settleFlowSchema,
  transactionCreateSchema,
  transactionUpdateSchema,
  type FinanceTableName,
} from "./validation.server";

type StoredDoc = Record<string, unknown> & { _id: string; userId: string };

export class ForbiddenOrNotFoundError extends Error {
  statusCode = 404;
  constructor(message = "Record not found.") {
    super(message);
    this.name = "ForbiddenOrNotFoundError";
  }
}

export class ValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

function serializeDoc<T>(doc: StoredDoc): T {
  const { _id, userId: _userId, nameLower: _nl, categoryLower: _cl, ...rest } = doc;
  return { id: String(_id), ...rest } as unknown as T;
}

const DEFAULT_SORTS: Record<FinanceTableName, Record<string, 1 | -1>> = {
  profiles: { created_at: 1 },
  accounts: { created_at: 1 },
  categories: { name: 1 },
  people: { name: 1 },
  transactions: { date: -1, created_at: -1 },
  borrowings: { date: -1, created_at: -1 },
  lendings: { date: -1, created_at: -1 },
  debts: { created_at: -1 },
  debt_payments: { date: -1, created_at: -1 },
  recurring_payments: { next_due_date: 1 },
  budgets: { month: -1 },
  savings_goals: { created_at: -1 },
  savings_contributions: { date: -1, created_at: -1 },
  reminders: { type: 1 },
};

export async function getUserProfile(
  db: Db,
  userId: string,
  userMeta?: { email?: string | null; fullName?: string | null },
): Promise<Profile | null> {
  let doc = await db.collection<StoredDoc>("profiles").findOne({ userId });
  if (!doc) {
    await seedUserDefaults(db, {
      userId,
      email: userMeta?.email ?? null,
      fullName: userMeta?.fullName ?? null,
    });
    doc = await db.collection<StoredDoc>("profiles").findOne({ userId });
  }
  return doc ? serializeDoc<Profile>(doc) : null;
}

export async function listUserRows<T>(
  db: Db,
  userId: string,
  table: FinanceTableName,
  options?: { limit?: number | undefined; offset?: number | undefined },
): Promise<T[]> {
  let cursor = db.collection<StoredDoc>(table).find({ userId }).sort(DEFAULT_SORTS[table]);

  if (options?.offset && options.offset > 0) {
    cursor = cursor.skip(options.offset);
  }
  if (options?.limit && options.limit > 0) {
    cursor = cursor.limit(options.limit);
  }
  const docs = await cursor.toArray();
  return docs.map((d) => serializeDoc<T>(d));
}

function parseTablePayload(
  table: FinanceTableName,
  raw: Record<string, unknown>,
  isUpdate: boolean,
): Record<string, unknown> {
  assertNoMongoOperators(raw, table === "profiles");

  switch (table) {
    case "profiles":
      return profileUpdateSchema.parse(raw);
    case "accounts":
      return (isUpdate ? accountUpdateSchema : accountCreateSchema).parse(raw);
    case "categories": {
      const parsed = (isUpdate ? categoryUpdateSchema : categoryCreateSchema).parse(raw);
      return {
        ...parsed,
        ...(parsed.name !== undefined ? { nameLower: parsed.name.toLowerCase() } : {}),
      };
    }
    case "people": {
      const parsed = (isUpdate ? personUpdateSchema : personCreateSchema).parse(raw);
      return {
        ...parsed,
        ...(parsed.name !== undefined ? { nameLower: parsed.name.toLowerCase() } : {}),
      };
    }
    case "transactions":
      return (isUpdate ? transactionUpdateSchema : transactionCreateSchema).parse(raw);
    case "borrowings":
      return (isUpdate ? borrowingUpdateSchema : borrowingCreateSchema).parse(raw);
    case "lendings":
      return (isUpdate ? lendingUpdateSchema : lendingCreateSchema).parse(raw);
    case "debts":
      return (isUpdate ? debtUpdateSchema : debtCreateSchema).parse(raw);
    case "debt_payments":
      return (isUpdate ? debtPaymentUpdateSchema : debtPaymentCreateSchema).parse(raw);
    case "recurring_payments":
      return (isUpdate ? recurringUpdateSchema : recurringCreateSchema).parse(raw);
    case "budgets": {
      const parsed = (isUpdate ? budgetUpdateSchema : budgetCreateSchema).parse(raw);
      return {
        ...parsed,
        ...(parsed.category !== undefined ? { categoryLower: parsed.category.toLowerCase() } : {}),
      };
    }
    case "savings_goals":
      return (isUpdate ? goalUpdateSchema : goalCreateSchema).parse(raw);
    case "savings_contributions":
      return (isUpdate ? contributionUpdateSchema : contributionCreateSchema).parse(raw);
    case "reminders":
      if (!isUpdate) throw new ValidationError("Reminders can only be updated.");
      return reminderUpdateSchema.parse(raw);
  }
}

export async function saveUserRow(
  db: Db,
  userId: string,
  table: FinanceTableName,
  rawValues: Record<string, unknown>,
): Promise<string> {
  assertNoMongoOperators(rawValues, true);
  const { id: rawId, user_id: _ignored1, userId: _ignored2, _id: _ignored3, ...rest } = rawValues;
  const isUpdate = rawId !== undefined && rawId !== null && rawId !== "";

  if (table === "profiles") {
    if (isUpdate) {
      const targetId = idSchema.parse(rawId);
      if (targetId !== userId) throw new ForbiddenOrNotFoundError("Profile not found.");
    }
    const patch = parseTablePayload("profiles", rest, true);
    const res = await db
      .collection<StoredDoc>("profiles")
      .updateOne({ userId }, { $set: { ...patch, updated_at: new Date().toISOString() } });
    if (res.matchedCount === 0) throw new ForbiddenOrNotFoundError("Profile not found.");
    return userId;
  }

  if (isUpdate) {
    const id = idSchema.parse(rawId);
    const patch = parseTablePayload(table, rest, true);
    if (Object.keys(patch).length === 0) return id;
    const res = await db
      .collection<StoredDoc>(table)
      .updateOne({ _id: id, userId }, { $set: { ...patch, updated_at: new Date().toISOString() } });
    if (res.matchedCount === 0) throw new ForbiddenOrNotFoundError();
    return id;
  }

  const docData = parseTablePayload(table, rest, false);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.collection<StoredDoc>(table).insertOne({
    _id: id,
    userId,
    ...docData,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return id;
}

export async function deleteUserRow(
  db: Db,
  userId: string,
  table: FinanceTableName,
  rawId: string,
): Promise<void> {
  if (table === "profiles") {
    throw new ValidationError("Profile cannot be deleted via this endpoint.");
  }
  const id = idSchema.parse(rawId);
  const res = await db.collection<StoredDoc>(table).deleteOne({ _id: id, userId });
  if (res.deletedCount === 0) {
    throw new ForbiddenOrNotFoundError();
  }

  if (table === "savings_goals") {
    await db.collection<StoredDoc>("savings_contributions").deleteMany({ userId, goal_id: id });
  } else if (table === "debts") {
    await db.collection<StoredDoc>("debt_payments").deleteMany({ userId, debt_id: id });
  }
}

export async function ensureUserPerson(
  db: Db,
  userId: string,
  rawName: string,
): Promise<string | null> {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  const nameLower = trimmed.toLowerCase();
  const existing = await db.collection<StoredDoc>("people").findOne({ userId, nameLower });
  if (existing) return String(existing._id);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.collection<StoredDoc>("people").insertOne({
    _id: id,
    userId,
    name: trimmed,
    nameLower,
    phone: null,
    notes: null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);
  return id;
}

export async function createBorrowingWithTx(
  db: Db,
  userId: string,
  rawInput: unknown,
): Promise<string> {
  assertNoMongoOperators(rawInput);
  const input = createBorrowingFlowSchema.parse(rawInput);
  const personId = await ensureUserPerson(db, userId, input.person_name);
  const borrowingId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.collection<StoredDoc>("borrowings").insertOne({
    _id: borrowingId,
    userId,
    person_id: personId,
    person_name: input.person_name,
    amount: input.amount,
    amount_repaid: 0,
    date: input.date,
    due_date: input.due_date ?? null,
    notes: input.notes ?? null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  await db.collection<StoredDoc>("transactions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    type: "borrowed",
    amount: input.amount,
    date: input.date,
    category: "Borrowed",
    description: `Borrowed from ${input.person_name}`,
    notes: null,
    payment_method: null,
    account_id: null,
    to_account_id: null,
    person_id: personId,
    source: null,
    is_recurring: false,
    borrowing_id: borrowingId,
    lending_id: null,
    debt_id: null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return borrowingId;
}

export async function createLendingWithTx(
  db: Db,
  userId: string,
  rawInput: unknown,
): Promise<string> {
  assertNoMongoOperators(rawInput);
  const input = createLendingFlowSchema.parse(rawInput);
  const personId = await ensureUserPerson(db, userId, input.person_name);
  const lendingId = crypto.randomUUID();
  const now = new Date().toISOString();

  await db.collection<StoredDoc>("lendings").insertOne({
    _id: lendingId,
    userId,
    person_id: personId,
    person_name: input.person_name,
    amount: input.amount,
    amount_received: 0,
    date: input.date,
    expected_return_date: input.expected_return_date ?? null,
    notes: input.notes ?? null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  await db.collection<StoredDoc>("transactions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    type: "lending",
    amount: input.amount,
    date: input.date,
    category: "Lent",
    description: `Lent to ${input.person_name}`,
    notes: null,
    payment_method: null,
    account_id: null,
    to_account_id: null,
    person_id: personId,
    source: null,
    is_recurring: false,
    borrowing_id: null,
    lending_id: lendingId,
    debt_id: null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return lendingId;
}

export async function settleBorrowingOrLending(
  db: Db,
  userId: string,
  rawInput: unknown,
): Promise<{ settledAmount: number }> {
  assertNoMongoOperators(rawInput);
  const input = settleFlowSchema.parse(rawInput);
  const table = input.kind === "borrowing" ? "borrowings" : "lendings";
  const settledCol = input.kind === "borrowing" ? "amount_repaid" : "amount_received";

  const doc = await db.collection<StoredDoc>(table).findOne({ _id: input.recordId, userId });
  if (!doc) throw new ForbiddenOrNotFoundError("Record not found.");

  const row = serializeDoc<Borrowing & Lending>(doc);
  const currentSettled = Number(
    input.kind === "borrowing" ? row.amount_repaid : row.amount_received,
  );
  const totalAmount = Number(row.amount);
  const remaining = roundMoney(Math.max(totalAmount - currentSettled, 0));

  if (remaining <= 0) {
    throw new ValidationError("This record is already fully settled.");
  }

  const paymentAmount = input.markFull ? remaining : roundMoney(input.amount ?? 0);
  if (paymentAmount <= 0) {
    throw new ValidationError("Enter an amount greater than zero.");
  }
  if (paymentAmount > remaining + 0.001) {
    throw new ValidationError("Amount is more than what remains.");
  }

  const nextSettled = input.markFull
    ? roundMoney(totalAmount)
    : roundMoney(Math.min(totalAmount, currentSettled + paymentAmount));

  const now = new Date().toISOString();
  await db
    .collection<StoredDoc>(table)
    .updateOne(
      { _id: input.recordId, userId },
      { $set: { [settledCol]: nextSettled, updated_at: now } },
    );

  await db.collection<StoredDoc>("transactions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    type: "repayment",
    amount: paymentAmount,
    date: input.date,
    category: input.kind === "borrowing" ? "Borrowing repaid" : "Lending received",
    description:
      input.kind === "borrowing"
        ? input.markFull
          ? `Repaid ${row.person_name} in full`
          : `Repaid ${row.person_name}`
        : input.markFull
          ? `${row.person_name} paid back in full`
          : `Received back from ${row.person_name}`,
    notes: null,
    payment_method: null,
    account_id: null,
    to_account_id: null,
    person_id: row.person_id ?? null,
    source: null,
    is_recurring: false,
    borrowing_id: input.kind === "borrowing" ? input.recordId : null,
    lending_id: input.kind === "lending" ? input.recordId : null,
    debt_id: null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return { settledAmount: paymentAmount };
}

export async function recordDebtPaymentFlow(
  db: Db,
  userId: string,
  rawInput: unknown,
): Promise<string> {
  assertNoMongoOperators(rawInput);
  const input = recordDebtPaymentFlowSchema.parse(rawInput);

  const debtDoc = await db.collection<StoredDoc>("debts").findOne({ _id: input.debt_id, userId });
  if (!debtDoc) throw new ForbiddenOrNotFoundError("Debt not found.");

  const debt = serializeDoc<Debt>(debtDoc);
  const remaining = roundMoney(Math.max(Number(debt.total_amount) - Number(debt.paid_amount), 0));
  if (input.amount > remaining + 0.001) {
    throw new ValidationError("Amount is more than the remaining debt.");
  }

  if (input.account_id) {
    const accountDoc = await db
      .collection<StoredDoc>("accounts")
      .findOne({ _id: input.account_id, userId });
    if (!accountDoc) throw new ForbiddenOrNotFoundError("Account not found.");
  }

  const now = new Date().toISOString();
  const paymentId = crypto.randomUUID();
  await db.collection<StoredDoc>("debt_payments").insertOne({
    _id: paymentId,
    userId,
    debt_id: input.debt_id,
    amount: input.amount,
    date: input.date,
    notes: input.notes ?? null,
    created_at: now,
  } as StoredDoc);

  await db.collection<StoredDoc>("debts").updateOne(
    { _id: input.debt_id, userId },
    {
      $set: {
        paid_amount: roundMoney(Number(debt.paid_amount) + input.amount),
        updated_at: now,
      },
    },
  );

  await db.collection<StoredDoc>("transactions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    type: "debt_payment",
    amount: input.amount,
    date: input.date,
    category: "Debt payment",
    description: `Payment for ${debt.name}`,
    notes: input.notes ?? null,
    payment_method: null,
    account_id: input.account_id ?? null,
    to_account_id: null,
    person_id: null,
    source: null,
    is_recurring: false,
    borrowing_id: null,
    lending_id: null,
    debt_id: input.debt_id,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return paymentId;
}

export async function contributeToGoalFlow(
  db: Db,
  userId: string,
  rawInput: unknown,
): Promise<{ completed: boolean; addedAmount: number }> {
  assertNoMongoOperators(rawInput);
  const input = contributeGoalFlowSchema.parse(rawInput);

  const goalDoc = await db
    .collection<StoredDoc>("savings_goals")
    .findOne({ _id: input.goal_id, userId });
  if (!goalDoc) throw new ForbiddenOrNotFoundError("Savings goal not found.");

  const goal = serializeDoc<SavingsGoal>(goalDoc);
  const saved = Number(goal.saved_amount || 0);
  const target = Number(goal.target_amount || 0);
  const remaining = roundMoney(Math.max(target - saved, 0));

  if (input.markFull && remaining <= 0) {
    throw new ValidationError(`Goal '${goal.name}' is already fully complete.`);
  }

  const value = input.markFull ? remaining : roundMoney(input.amount ?? 0);
  if (value <= 0) {
    throw new ValidationError("Enter an amount greater than zero.");
  }

  const nextSaved = input.markFull ? roundMoney(target) : roundMoney(saved + value);
  const completed = target > 0 && nextSaved >= target && saved < target;
  const now = new Date().toISOString();

  await db.collection<StoredDoc>("savings_contributions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    goal_id: input.goal_id,
    amount: value,
    date: input.date,
    notes: null,
    created_at: now,
  } as StoredDoc);

  await db
    .collection<StoredDoc>("savings_goals")
    .updateOne(
      { _id: input.goal_id, userId },
      { $set: { saved_amount: nextSaved, updated_at: now } },
    );

  if (completed) {
    await db.collection<StoredDoc>("transactions").insertOne({
      _id: crypto.randomUUID(),
      userId,
      type: "expense",
      amount: value,
      date: input.date,
      category: "Savings",
      description: `Completed savings goal: ${goal.name}`,
      notes: null,
      payment_method: null,
      account_id: null,
      to_account_id: null,
      person_id: null,
      source: null,
      is_recurring: false,
      borrowing_id: null,
      lending_id: null,
      debt_id: null,
      created_at: now,
      updated_at: now,
    } as StoredDoc);
  }

  return { completed, addedAmount: value };
}

export async function autoPostSalaryIfDue(
  db: Db,
  userId: string,
  dueDateISO: string,
): Promise<{ posted: boolean }> {
  const profileDoc = await db.collection<StoredDoc>("profiles").findOne({ userId });
  if (!profileDoc) return { posted: false };
  const profile = serializeDoc<Profile>(profileDoc);

  const amount = Number(profile.salary_amount ?? 0);
  const day = profile.salary_day ?? null;
  if (!amount || amount <= 0 || !day) return { posted: false };
  if (profile.salary_last_posted === dueDateISO) return { posted: false };

  const now = new Date().toISOString();
  const updated = await db
    .collection<StoredDoc>("profiles")
    .updateOne(
      { userId, salary_last_posted: { $ne: dueDateISO } },
      { $set: { salary_last_posted: dueDateISO, updated_at: now } },
    );
  if (updated.modifiedCount === 0) return { posted: false };

  await db.collection<StoredDoc>("transactions").insertOne({
    _id: crypto.randomUUID(),
    userId,
    type: "income",
    amount: roundMoney(amount),
    date: dueDateISO,
    category: "Salary",
    source: "Salary",
    account_id: profile.salary_account_id ?? null,
    to_account_id: null,
    person_id: null,
    description: "Monthly salary",
    notes: null,
    payment_method: null,
    is_recurring: true,
    borrowing_id: null,
    lending_id: null,
    debt_id: null,
    created_at: now,
    updated_at: now,
  } as StoredDoc);

  return { posted: true };
}
