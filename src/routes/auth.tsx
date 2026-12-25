import { useEffect, useState } from "react";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { Loader2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { getAuthCapabilitiesFn, getSessionFn } from "@/server/auth.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Field } from "@/components/kit";
import { BrandMark } from "@/components/app-shell";

export const Route = createFileRoute("/auth")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { error?: string; error_description?: string } => ({
    ...(typeof search["error"] === "string" ? { error: search["error"] } : {}),
    ...(typeof search["error_description"] === "string"
      ? { error_description: search["error_description"] }
      : {}),
  }),
  beforeLoad: async () => {
    const session = await getSessionFn();
    if (session?.user) throw redirect({ to: "/dashboard" });
  },
  loader: async () => {
    return await getAuthCapabilitiesFn();
  },
  head: () => ({
    meta: [
      { title: "Sign in — In&out finance" },
      {
        name: "description",
        content:
          "Sign in or create your In&out account to track income, expenses, budgets and debts.",
      },
      { property: "og:title", content: "Sign in — In&out finance" },
      { property: "og:description", content: "Your private personal finance dashboard." },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { googleEnabled } = Route.useLoaderData();
  const { error: oauthError, error_description: oauthErrorDescription } = Route.useSearch();
  const [mode, setMode] = useState("signin");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", fullName: "" });
  const [bannerError, setBannerError] = useState<string | null>(null);

  useEffect(() => {
    if (!oauthError) return;
    const messages: Record<string, string> = {
      state_mismatch:
        "Google sign-in session expired or domain mismatch occurred. Please try again.",
      account_not_linked:
        "An account with this email already exists. Sign in with your email and password, then link Google in Settings.",
      access_denied: "Google sign-in was cancelled.",
      unable_to_create_user: "Could not finish creating your account. Please try again.",
    };
    const msg = messages[oauthError] ?? oauthErrorDescription ?? "Google sign-in failed.";
    setBannerError(msg);
    toast.error(msg);
    window.history.replaceState({}, "", "/auth");
  }, [oauthError, oauthErrorDescription]);

  const signIn = async () => {
    setBusy(true);
    const { error } = await authClient.signIn.email({
      email: form.email.trim(),
      password: form.password,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Invalid email or password.");
      return;
    }
    navigate({ to: "/dashboard" });
  };

  const signUp = async () => {
    if (form.password.length < 6) {
      toast.error("Password must be at least 6 characters.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.signUp.email({
      email: form.email.trim(),
      password: form.password,
      name: form.fullName.trim() || form.email.trim().split("@")[0] || "User",
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Could not create account.");
      return;
    }
    navigate({ to: "/dashboard" });
  };

  const google = async () => {
    if (!googleEnabled) {
      toast.error("Google sign-in is not configured on this deployment yet.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: "/dashboard",
      errorCallbackURL: "/auth",
    });
    if (error) {
      setBusy(false);
      toast.error(error.message || "Google sign-in failed. Please try again.");
    }
  };

  const forgot = async () => {
    if (!form.email.trim()) {
      toast.error("Enter your email first.");
      return;
    }
    setBusy(true);
    const { error } = await authClient.requestPasswordReset({
      email: form.email.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setBusy(false);
    if (error) {
      toast.error(error.message || "Unable to request password reset.");
      return;
    }
    toast.success("If an account exists for that email, a reset link has been sent.");
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <BrandMark className="text-2xl text-sidebar-foreground" />
        <div>
          <h1 className="max-w-sm font-display text-3xl font-bold leading-tight">
            Every rupee in, every rupee out — accounted for.
          </h1>
          <p className="mt-4 max-w-sm text-sm text-sidebar-foreground/70">
            Budgets, borrowings, lending, EMIs and savings goals, calculated live from your own
            records.
          </p>
        </div>
        <p className="text-xs text-sidebar-foreground/50">
          Your financial data is private to your account.
        </p>
      </div>

      <div className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Wallet className="h-4 w-4" />
            </span>
            <BrandMark />
          </div>
          {bannerError ? (
            <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {bannerError}
            </div>
          ) : null}
          <Tabs value={mode} onValueChange={setMode}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="signin">Sign in</TabsTrigger>
              <TabsTrigger value="signup">Sign up</TabsTrigger>
            </TabsList>

            <TabsContent value="signin" className="mt-6 space-y-4">
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void signIn();
                }}
              >
                <Field label="Email">
                  <Input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </Field>
                <Field label="Password">
                  <Input
                    type="password"
                    required
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </Field>
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Sign in
                </Button>
              </form>
              <button
                type="button"
                onClick={() => void forgot()}
                disabled={busy}
                className="text-xs font-medium text-primary hover:underline"
              >
                Forgot your password?
              </button>
            </TabsContent>

            <TabsContent value="signup" className="mt-6 space-y-4">
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void signUp();
                }}
              >
                <Field label="Full name">
                  <Input
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  />
                </Field>
                <Field label="Email">
                  <Input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                </Field>
                <Field label="Password" hint="At least 6 characters.">
                  <Input
                    type="password"
                    required
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                  />
                </Field>
                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create account
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          <div className="my-6 flex items-center gap-3">
            <span className="h-px flex-1 bg-border" />
            <span className="text-xs uppercase tracking-wide text-muted-foreground">or</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <Button
            variant="outline"
            className="w-full"
            disabled={busy || !googleEnabled}
            onClick={() => void google()}
          >
            Continue with Google
          </Button>
          {!googleEnabled ? (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Google OAuth is unavailable until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are
              configured.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
