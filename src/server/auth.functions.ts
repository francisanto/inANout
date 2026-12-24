import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

export interface SessionInfo {
  user: {
    id: string;
    email: string;
    name: string;
  };
}

export const getSessionFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionInfo | null> => {
    const { getServerSession } = await import("@/server/auth.server");
    const session = await getServerSession(getRequestHeaders());
    if (!session?.user) return null;
    return {
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
      },
    };
  },
);

export const getAuthCapabilitiesFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ googleEnabled: boolean }> => {
    const { getAuthCapabilities } = await import("@/server/auth.server");
    return getAuthCapabilities();
  },
);
