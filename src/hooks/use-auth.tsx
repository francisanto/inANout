import { authClient } from "@/lib/auth-client";

export function useAuth() {
  const { data, isPending } = authClient.useSession();
  return {
    session: data ?? null,
    user: data?.user ?? null,
    loading: isPending,
  };
}
