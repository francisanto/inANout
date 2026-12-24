import { useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/kit";
import { BrandMark } from "@/components/app-shell";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search["token"] === "string" ? search["token"] : undefined,
    error: typeof search["error"] === "string" ? search["error"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Reset password — In&out" },
      { name: "description", content: "Choose a new password for your In&out finance account." },
      { property: "og:title", content: "Reset password — In&out" },
      { property: "og:description", content: "Set a new password for your account." },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const { token, error: linkError } = Route.useSearch();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!token) {
      toast.error("Reset link is missing or expired. Request a new password reset.");
      return;
    }
    if (password.length < 6) {
      toast.error("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirm) {
      toast.error("Passwords do not match.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.resetPassword({
      newPassword: password,
      token,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Could not update password.");
      return;
    }
    toast.success("Password updated. Please sign in.");
    navigate({ to: "/auth" });
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <BrandMark className="text-xl" />
        <h1 className="mt-6 text-xl font-bold">Set a new password</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {linkError
            ? "This reset link is invalid or expired."
            : "Open this page from the reset link in your email."}
        </p>
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="New password">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <Field label="Confirm password">
            <Input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </Field>
          <Button type="submit" className="w-full" disabled={busy || !token}>
            Update password
          </Button>
        </form>
      </div>
    </div>
  );
}
