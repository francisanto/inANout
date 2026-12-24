import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { PAYMENT_METHODS } from "@/lib/finance";
import { deleteRowFn, getProfileFn, listRowsFn, saveRowFn } from "@/server/finance.functions";

import type {
  Account,
  Borrowing,
  Budget,
  Category,
  Debt,
  DebtPayment,
  Lending,
  Person,
  Profile,
  RecurringPayment,
  Reminder,
  SavingsContribution,
  SavingsGoal,
  Transaction,
} from "@/lib/types";

type AnyRow = Record<string, unknown>;

/** Any collection in the finance schema. */
export type TableName =
  | "profiles"
  | "accounts"
  | "categories"
  | "people"
  | "transactions"
  | "borrowings"
  | "lendings"
  | "debts"
  | "debt_payments"
  | "recurring_payments"
  | "budgets"
  | "savings_goals"
  | "savings_contributions"
  | "reminders";

function useCurrentUserId(): string | null {
  const { data } = authClient.useSession();
  return data?.user?.id ?? null;
}

function useRows<T>(table: TableName, options?: { limit?: number; offset?: number }) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ["data", userId ?? "anon", table, options?.limit ?? "all", options?.offset ?? 0],
    enabled: Boolean(userId),
    queryFn: () =>
      listRowsFn({
        data: {
          table,
          ...(options?.limit !== undefined ? { limit: options.limit } : {}),
          ...(options?.offset !== undefined ? { offset: options.offset } : {}),
        },
      }) as Promise<T[]>,
    staleTime: 60_000,
  });
}

export const useAccounts = () => useRows<Account>("accounts");
export const useCategories = () => useRows<Category>("categories");
export const usePeople = () => useRows<Person>("people");
export const useTransactions = (options?: { limit?: number; offset?: number }) =>
  useRows<Transaction>("transactions", options);
export const useBorrowings = () => useRows<Borrowing>("borrowings");
export const useLendings = () => useRows<Lending>("lendings");
export const useDebts = () => useRows<Debt>("debts");
export const useDebtPayments = () => useRows<DebtPayment>("debt_payments");
export const useRecurring = () => useRows<RecurringPayment>("recurring_payments");
export const useBudgets = () => useRows<Budget>("budgets");
export const useGoals = () => useRows<SavingsGoal>("savings_goals");
export const useContributions = () => useRows<SavingsContribution>("savings_contributions");
export const useReminders = () => useRows<Reminder>("reminders");

export function useProfile() {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ["data", userId ?? "anon", "profiles"],
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    queryFn: (): Promise<Profile | null> => getProfileFn(),
  });
}

export function useCurrency() {
  const { data } = useProfile();
  return data?.currency ?? "INR";
}

/** The user's editable payment-method list, falling back to the defaults. */
export function usePaymentMethods(): string[] {
  const { data } = useProfile();
  const list = (data?.payment_methods ?? []).filter((m) => m && m.trim());
  return list.length ? list : [...PAYMENT_METHODS];
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ["data"] });
}

/** Insert or update a row; ownership is enforced server-side from the session. */
export function useSaveRow(table: TableName, successMessage = "Saved") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (values: AnyRow & { id?: string }) => saveRowFn({ data: { table, values } }),
    onSuccess: () => {
      invalidateAll(qc);
      toast.success(successMessage);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteRow(table: TableName, successMessage = "Deleted") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRowFn({ data: { table, id } }),
    onSuccess: () => {
      invalidateAll(qc);
      toast.success(successMessage);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useInvalidateAll() {
  const qc = useQueryClient();
  return () => invalidateAll(qc);
}
