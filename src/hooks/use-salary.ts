import { useEffect, useRef } from "react";
import { useInvalidateAll, useProfile } from "@/hooks/use-data";
import { toISO } from "@/lib/finance";
import { autoPostSalaryFn } from "@/server/finance.functions";

function lastSalaryDate(day: number, now = new Date()): string {
  const clamp = (y: number, m: number) => {
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(day, daysInMonth));
  };
  const thisMonth = clamp(now.getFullYear(), now.getMonth());
  if (now >= thisMonth) return toISO(thisMonth);
  return toISO(clamp(now.getFullYear(), now.getMonth() - 1));
}

/**
 * Posts the monthly salary as an income entry once its day of month arrives.
 * Runs once per session and is idempotent via profiles.salary_last_posted.
 */
export function useSalaryAutoPost() {
  const { data: profile } = useProfile();
  const invalidate = useInvalidateAll();
  const done = useRef(false);

  useEffect(() => {
    if (done.current || !profile) return;
    const amount = Number(profile.salary_amount ?? 0);
    const day = profile.salary_day ?? null;
    if (!amount || !day) return;
    const due = lastSalaryDate(day);
    if (profile.salary_last_posted === due) return;
    done.current = true;
    void autoPostSalaryFn({ data: { dueDate: due } })
      .then((res) => {
        if (res.posted) invalidate();
      })
      .catch(() => {
        done.current = false;
      });
  }, [profile, invalidate]);
}

export { lastSalaryDate };
