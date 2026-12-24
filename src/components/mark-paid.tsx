import { useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useInvalidateAll } from "@/hooks/use-data";
import { toISO } from "@/lib/finance";
import { settleFlowFn } from "@/server/finance.functions";

/** Marks a borrowing/lending fully settled in one tap. */
export function MarkPaidButton({
  kind,
  recordId,
  label = "Mark paid",
}: {
  kind: "borrowing" | "lending";
  recordId: string;
  personName?: string;
  remaining?: number;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateAll();

  const run = async () => {
    setBusy(true);
    try {
      await settleFlowFn({
        data: {
          kind,
          recordId,
          date: toISO(new Date()),
          markFull: true,
        },
      });
      invalidate();
      toast.success(kind === "borrowing" ? "Marked as repaid" : "Marked as paid back");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
      <Check className="h-4 w-4" /> {label}
    </Button>
  );
}
