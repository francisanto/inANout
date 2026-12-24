import { describe, expect, it } from "vitest";
import { createInMemoryDb } from "./helpers/in-memory-db";
import { ensureDatabaseIndexes, seedUserDefaults } from "@/server/db.server";
import {
  autoPostSalaryIfDue,
  contributeToGoalFlow,
  createBorrowingWithTx,
  createLendingWithTx,
  deleteUserRow,
  ForbiddenOrNotFoundError,
  getUserProfile,
  listUserRows,
  recordDebtPaymentFlow,
  saveUserRow,
  settleBorrowingOrLending,
  ValidationError,
} from "@/server/finance-repo.server";
import { assertNoMongoOperators, roundMoney } from "@/server/validation.server";

const USER_A = "user_aaaa_1111";
const USER_B = "user_bbbb_2222";

describe("MongoDB repository, isolation, validation & finance calculations", () => {
  it("creates database indexes and seeds user defaults idempotently", async () => {
    const { db, indexes, collections } = createInMemoryDb();
    await ensureDatabaseIndexes(db);

    expect(indexes.get("transactions")?.length).toBe(2);
    expect(indexes.get("profiles")?.length).toBe(1);
    expect(indexes.get("rate_limits")?.length).toBe(2);

    await seedUserDefaults(db, { userId: USER_A, email: "a@example.com", fullName: "Alice" });
    await seedUserDefaults(db, { userId: USER_A, email: "a@example.com", fullName: "Alice" });

    expect(collections.get("profiles")?.length).toBe(1);
    expect(collections.get("accounts")?.length).toBe(1);
    expect(collections.get("categories")?.length).toBe(15);
    expect(collections.get("reminders")?.length).toBe(8);

    const profile = await getUserProfile(db, USER_A);
    expect(profile?.currency).toBe("INR");
    expect(profile?.full_name).toBe("Alice");
  });

  it("performs CRUD and pagination strictly scoped to authenticated user", async () => {
    const { db } = createInMemoryDb();
    await seedUserDefaults(db, { userId: USER_A, email: "a@example.com", fullName: "Alice" });
    await seedUserDefaults(db, { userId: USER_B, email: "b@example.com", fullName: "Bob" });

    const accId = await saveUserRow(db, USER_A, "accounts", {
      name: "HDFC Bank",
      type: "bank",
      opening_balance: 1234.567,
    });
    const accountsA = await listUserRows<{ id: string; opening_balance: number }>(
      db,
      USER_A,
      "accounts",
    );
    const createdAcc = accountsA.find((a) => a.id === accId);
    expect(createdAcc?.opening_balance).toBe(1234.57);

    // User B cannot see, update, or delete User A's account (IDOR prevention)
    const accountsB = await listUserRows<{ id: string }>(db, USER_B, "accounts");
    expect(accountsB.some((a) => a.id === accId)).toBe(false);

    await expect(
      saveUserRow(db, USER_B, "accounts", { id: accId, name: "Hacked" }),
    ).rejects.toBeInstanceOf(ForbiddenOrNotFoundError);

    await expect(deleteUserRow(db, USER_B, "accounts", accId)).rejects.toBeInstanceOf(
      ForbiddenOrNotFoundError,
    );

    // User B cannot update User A's profile by passing User A's id
    await expect(
      saveUserRow(db, USER_B, "profiles", { id: USER_A, full_name: "Pwned" }),
    ).rejects.toBeInstanceOf(ForbiddenOrNotFoundError);

    // Pagination on transactions
    await saveUserRow(db, USER_A, "transactions", {
      type: "expense",
      amount: 100,
      date: "2026-12-01",
      category: "Food",
    });
    await saveUserRow(db, USER_A, "transactions", {
      type: "expense",
      amount: 200,
      date: "2026-12-02",
      category: "Travel",
    });
    await saveUserRow(db, USER_A, "transactions", {
      type: "expense",
      amount: 300,
      date: "2026-12-03",
      category: "Shopping",
    });

    const page1 = await listUserRows<{ amount: number }>(db, USER_A, "transactions", {
      limit: 2,
      offset: 0,
    });
    const page2 = await listUserRows<{ amount: number }>(db, USER_A, "transactions", {
      limit: 2,
      offset: 2,
    });
    expect(page1.map((t) => t.amount)).toEqual([300, 200]);
    expect(page2.map((t) => t.amount)).toEqual([100]);
  });

  it("enforces borrowing, lending, debt payment, and savings goal calculations & ownership", async () => {
    const { db } = createInMemoryDb();
    await seedUserDefaults(db, { userId: USER_A });
    await seedUserDefaults(db, { userId: USER_B });

    const borrowId = await createBorrowingWithTx(db, USER_A, {
      person_name: "Rahul",
      amount: 500,
      date: "2026-12-10",
    });
    await expect(
      settleBorrowingOrLending(db, USER_B, {
        kind: "borrowing",
        recordId: borrowId,
        amount: 100,
        date: "2026-12-11",
      }),
    ).rejects.toBeInstanceOf(ForbiddenOrNotFoundError);

    const partial = await settleBorrowingOrLending(db, USER_A, {
      kind: "borrowing",
      recordId: borrowId,
      amount: 200,
      date: "2026-12-11",
    });
    expect(partial.settledAmount).toBe(200);

    await expect(
      settleBorrowingOrLending(db, USER_A, {
        kind: "borrowing",
        recordId: borrowId,
        amount: 400,
        date: "2026-12-12",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const full = await settleBorrowingOrLending(db, USER_A, {
      kind: "borrowing",
      recordId: borrowId,
      date: "2026-12-12",
      markFull: true,
    });
    expect(full.settledAmount).toBe(300);

    const lendId = await createLendingWithTx(db, USER_A, {
      person_name: "Akhil",
      amount: 1000,
      date: "2026-12-10",
    });
    const lendFull = await settleBorrowingOrLending(db, USER_A, {
      kind: "lending",
      recordId: lendId,
      date: "2026-12-15",
      markFull: true,
    });
    expect(lendFull.settledAmount).toBe(1000);

    // Debt + Debt payment + cascade delete
    const debtId = await saveUserRow(db, USER_A, "debts", {
      name: "Car Loan",
      type: "loan",
      total_amount: 10000,
      emi_amount: 1000,
    });
    await recordDebtPaymentFlow(db, USER_A, {
      debt_id: debtId,
      amount: 1000,
      date: "2026-12-15",
    });
    const debtsAfter = await listUserRows<{ id: string; paid_amount: number }>(db, USER_A, "debts");
    expect(debtsAfter.find((d) => d.id === debtId)?.paid_amount).toBe(1000);

    // Savings goal contribution + completion expense
    const goalId = await saveUserRow(db, USER_A, "savings_goals", {
      name: "Emergency Fund",
      target_amount: 1000,
    });
    const c1 = await contributeToGoalFlow(db, USER_A, {
      goal_id: goalId,
      amount: 400,
      date: "2026-12-16",
    });
    expect(c1).toEqual({ completed: false, addedAmount: 400 });

    const c2 = await contributeToGoalFlow(db, USER_A, {
      goal_id: goalId,
      date: "2026-12-17",
      markFull: true,
    });
    expect(c2).toEqual({ completed: true, addedAmount: 600 });

    const txA = await listUserRows<{ category: string; amount: number }>(
      db,
      USER_A,
      "transactions",
    );
    expect(txA.some((t) => t.category === "Savings" && t.amount === 600)).toBe(true);

    // Cascade delete of goal removes its contributions
    await deleteUserRow(db, USER_A, "savings_goals", goalId);
    const contribs = await listUserRows(db, USER_A, "savings_contributions");
    expect(contribs.length).toBe(0);
  });

  it("auto-posts monthly salary idempotently", async () => {
    const { db } = createInMemoryDb();
    await seedUserDefaults(db, { userId: USER_A });
    await saveUserRow(db, USER_A, "profiles", {
      salary_amount: 50000,
      salary_day: 1,
    });

    const first = await autoPostSalaryIfDue(db, USER_A, "2026-12-01");
    const second = await autoPostSalaryIfDue(db, USER_A, "2026-12-01");
    expect(first.posted).toBe(true);
    expect(second.posted).toBe(false);
  });

  it("rejects invalid inputs, mass assignment, and NoSQL injection operators", async () => {
    const { db } = createInMemoryDb();
    await seedUserDefaults(db, { userId: USER_A });

    // NoSQL operators rejected
    expect(() => assertNoMongoOperators({ amount: { $gt: 0 } })).toThrow();
    expect(() => assertNoMongoOperators({ "nested.key": "x" })).toThrow();
    expect(() => assertNoMongoOperators(JSON.parse('{"__proto__": {"admin": true}}'))).toThrow();

    await expect(
      saveUserRow(db, USER_A, "transactions", {
        type: "expense",
        amount: { $ne: null },
        date: "2026-12-01",
      }),
    ).rejects.toThrow();

    // Negative/zero amount rejected
    await expect(
      saveUserRow(db, USER_A, "transactions", {
        type: "expense",
        amount: -50,
        date: "2026-12-01",
      }),
    ).rejects.toThrow();

    // Invalid date rejected
    await expect(
      saveUserRow(db, USER_A, "transactions", {
        type: "expense",
        amount: 50,
        date: "12/01/2026",
      }),
    ).rejects.toThrow();

    // Mass assignment of unknown fields rejected by .strict()
    await expect(
      saveUserRow(db, USER_A, "accounts", {
        name: "Wallet",
        type: "cash",
        isAdmin: true,
      }),
    ).rejects.toThrow();

    // Client-supplied user_id cannot override authenticated userId
    const txId = await saveUserRow(db, USER_A, "transactions", {
      user_id: USER_B,
      type: "expense",
      amount: 10.129,
      date: "2026-12-20",
    });
    const listB = await listUserRows(db, USER_B, "transactions");
    const listA = await listUserRows<{ id: string; amount: number }>(db, USER_A, "transactions");
    expect(listB.length).toBe(0);
    expect(listA.find((t) => t.id === txId)?.amount).toBe(roundMoney(10.129));
  });
});
