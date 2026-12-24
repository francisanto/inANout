import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import type { Profile } from "@/lib/types";

export type SerializedValue =
  string | number | boolean | null | undefined | string[] | { [key: string]: number };

export type SerializedRow = {
  id: string;
  [key: string]: SerializedValue;
};

function toPublicError(error: unknown): Error {
  if (error instanceof Error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 400 || statusCode === 401 || statusCode === 404 || statusCode === 429) {
      return error;
    }
    if (error.name === "ZodError") {
      const firstIssue = (error as { issues?: Array<{ message?: string }> }).issues?.[0]?.message;
      return new Error(firstIssue || "Invalid input.");
    }
    if (error.message.includes("E11000")) {
      return new Error("A record with those details already exists.");
    }
    if (
      error.message.startsWith("Unauthorized") ||
      error.message.startsWith("Too many requests") ||
      error.message.startsWith("Invalid ") ||
      error.message.startsWith("Amount ") ||
      error.message.startsWith("Record not found") ||
      error.message.startsWith("Debt not found") ||
      error.message.startsWith("Savings goal not found")
    ) {
      return error;
    }
  }
  console.error(
    "[finance] Operation failed:",
    error instanceof Error ? error.message : "unknown error",
  );
  return new Error("Unable to complete request. Please try again.");
}

export const requireAuthMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const { resolveAuthenticatedUser } = await import("@/server/auth.server");
    const { getDb } = await import("@/server/db.server");
    const { checkRateLimit } = await import("@/server/rate-limit.server");

    const headers = getRequestHeaders();
    const authUser = await resolveAuthenticatedUser(headers);

    const db = await getDb();
    const rate = await checkRateLimit(`api:${authUser.userId}`, 240, 60_000, db);
    if (!rate.allowed) {
      const err = new Error(`Too many requests. Try again in ${rate.retryAfterSeconds}s.`);
      (err as { statusCode?: number }).statusCode = 429;
      throw err;
    }

    return next({
      context: {
        db,
        userId: authUser.userId,
        userEmail: authUser.userEmail,
        userName: authUser.userName,
      },
    });
  },
);

export const listRowsFn = createServerFn({ method: "GET" })
  .middleware([requireAuthMiddleware])
  .validator((data: unknown) => data as { table: string; limit?: number; offset?: number })
  .handler(async ({ context, data }): Promise<SerializedRow[]> => {
    try {
      const { listRowsInputSchema } = await import("@/server/validation.server");
      const { listUserRows } = await import("@/server/finance-repo.server");
      const parsed = listRowsInputSchema.parse(data);
      return await listUserRows<SerializedRow>(context.db, context.userId, parsed.table, {
        limit: parsed.limit,
        offset: parsed.offset,
      });
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const getProfileFn = createServerFn({ method: "GET" })
  .middleware([requireAuthMiddleware])
  .handler(async ({ context }): Promise<Profile | null> => {
    try {
      const { getUserProfile } = await import("@/server/finance-repo.server");
      return await getUserProfile(context.db, context.userId, {
        email: context.userEmail,
        fullName: context.userName,
      });
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const saveRowFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator((data: unknown) => data as { table: string; values: Record<string, unknown> })
  .handler(async ({ context, data }): Promise<string> => {
    try {
      const { saveRowInputSchema } = await import("@/server/validation.server");
      const { saveUserRow } = await import("@/server/finance-repo.server");
      const parsed = saveRowInputSchema.parse(data);
      return await saveUserRow(context.db, context.userId, parsed.table, parsed.values);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const deleteRowFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator((data: unknown) => data as { table: string; id: string })
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    try {
      const { deleteRowInputSchema } = await import("@/server/validation.server");
      const { deleteUserRow } = await import("@/server/finance-repo.server");
      const parsed = deleteRowInputSchema.parse(data);
      await deleteUserRow(context.db, context.userId, parsed.table, parsed.id);
      return { ok: true };
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const createBorrowingFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator(
    (data: unknown) =>
      data as {
        person_name: string;
        amount: number;
        date: string;
        due_date?: string | null;
        notes?: string | null;
      },
  )
  .handler(async ({ context, data }): Promise<string> => {
    try {
      const { createBorrowingWithTx } = await import("@/server/finance-repo.server");
      return await createBorrowingWithTx(context.db, context.userId, data);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const createLendingFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator(
    (data: unknown) =>
      data as {
        person_name: string;
        amount: number;
        date: string;
        expected_return_date?: string | null;
        notes?: string | null;
      },
  )
  .handler(async ({ context, data }): Promise<string> => {
    try {
      const { createLendingWithTx } = await import("@/server/finance-repo.server");
      return await createLendingWithTx(context.db, context.userId, data);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const settleFlowFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator(
    (data: unknown) =>
      data as {
        kind: "borrowing" | "lending";
        recordId: string;
        amount?: number;
        date: string;
        markFull?: boolean;
      },
  )
  .handler(async ({ context, data }): Promise<{ settledAmount: number }> => {
    try {
      const { settleBorrowingOrLending } = await import("@/server/finance-repo.server");
      return await settleBorrowingOrLending(context.db, context.userId, data);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const recordDebtPaymentFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator(
    (data: unknown) =>
      data as {
        debt_id: string;
        amount: number;
        date: string;
        account_id?: string | null;
        notes?: string | null;
      },
  )
  .handler(async ({ context, data }): Promise<string> => {
    try {
      const { recordDebtPaymentFlow } = await import("@/server/finance-repo.server");
      return await recordDebtPaymentFlow(context.db, context.userId, data);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const contributeToGoalFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator(
    (data: unknown) =>
      data as {
        goal_id: string;
        amount?: number;
        date: string;
        markFull?: boolean;
      },
  )
  .handler(async ({ context, data }): Promise<{ completed: boolean; addedAmount: number }> => {
    try {
      const { contributeToGoalFlow } = await import("@/server/finance-repo.server");
      return await contributeToGoalFlow(context.db, context.userId, data);
    } catch (error) {
      throw toPublicError(error);
    }
  });

export const autoPostSalaryFn = createServerFn({ method: "POST" })
  .middleware([requireAuthMiddleware])
  .validator((data: unknown) => data as { dueDate: string })
  .handler(async ({ context, data }): Promise<{ posted: boolean }> => {
    try {
      const { z } = await import("zod");
      const { autoPostSalaryIfDue } = await import("@/server/finance-repo.server");
      const { dueDate } = z
        .object({ dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
        .parse(data);
      return await autoPostSalaryIfDue(context.db, context.userId, dueDate);
    } catch (error) {
      throw toPublicError(error);
    }
  });
