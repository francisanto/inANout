import { createFileRoute, redirect } from "@tanstack/react-router";
import { getSessionFn } from "@/server/auth.functions";

export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const session = await getSessionFn();
    throw redirect({ to: session?.user ? "/dashboard" : "/auth" });
  },
  component: () => null,
});
