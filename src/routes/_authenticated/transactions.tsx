import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ListOrdered, Pencil, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ConfirmDelete,
  EmptyState,
  LoadingBlock,
  PageHeader,
  RangeFilter,
  StatCard,
  useRangeState,
} from "@/components/kit";
import { TxRow } from "@/components/tx-list";
import { EntryDialog } from "@/components/quick-actions";
import { useCurrency, useDeleteRow, useTransactions } from "@/hooks/use-data";
import { inRange } from "@/hooks/use-summary";
import type { Transaction } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/transactions")({
  head: () => ({
    meta: [
      { title: "Transactions — In&out" },
      {
        name: "description",
        content: "Search and filter every money movement recorded in In&out.",
      },
      { property: "og:title", content: "Transactions — In&out" },
      { property: "og:description", content: "Full transaction history with search and filters." },
    ],
  }),
  component: TransactionsPage,
});

function TransactionsPage() {
  const currency = useCurrency();
  const tx = useTransactions();
  const del = useDeleteRow("transactions", "Transaction deleted");
  const { state, setState, range } = useRangeState("month");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (tx.data ?? []).filter((t) => {
      if (!inRange(t.date, range)) return false;
      if (!term) return true;
      return [t.description, t.category, t.notes, t.source, t.payment_method]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term));
    });
  }, [tx.data, range, q]);

  const visibleRows = rows.slice(0, visibleCount);

  const inflow = rows
    .filter((t) => t.type === "income" || t.type === "borrowed")
    .reduce((t, r) => t + Number(r.amount), 0);
  const outflow = rows
    .filter((t) => t.type === "expense" || t.type === "lending" || t.type === "debt_payment")
    .reduce((t, r) => t + Number(r.amount), 0);

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title="Transactions"
        description="Everything in and out."
        actions={<RangeFilter state={state} onChange={setState} />}
      />

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-9 h-9 sm:h-10 text-sm"
          placeholder="Search description, category, notes"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      <section className="grid grid-cols-3 gap-3">
        <StatCard label="In" value={inflow} currency={currency} tone="positive" />
        <StatCard label="Out" value={outflow} currency={currency} tone="negative" />
        <StatCard label="Entries" value={rows.length} raw={String(rows.length)} />
      </section>

      {tx.isLoading ? (
        <LoadingBlock />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No matching transactions"
          description="Try a wider date range or clear the search."
          icon={ListOrdered}
        />
      ) : (
        <div className="space-y-3">
          <ul className="card-surface divide-y divide-border">
            {visibleRows.map((t) => (
              <TxRow
                key={t.id}
                tx={t}
                currency={currency}
                actions={
                  <>
                    {t.type === "expense" || t.type === "income" ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8"
                        onClick={() => setEditing(t)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                    <ConfirmDelete
                      onConfirm={() => del.mutate(t.id)}
                      trigger={
                        <Button size="icon" variant="ghost" className="h-8 w-8">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      }
                    />
                  </>
                }
              />
            ))}
          </ul>
          {rows.length > visibleCount ? (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setVisibleCount((c) => c + 50)}>
                Show more ({rows.length - visibleCount} remaining)
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {editing ? (
        <EntryDialog
          key={editing.id}
          kind={editing.type === "income" ? "income" : "expense"}
          existing={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}
