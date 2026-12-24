import { createFileRoute } from "@tanstack/react-router";

const SENSITIVE_AUTH_PATHS = [
  "/sign-in",
  "/sign-up",
  "/request-password-reset",
  "/forget-password",
  "/reset-password",
];

async function handleAuthRequest(request: Request): Promise<Response> {
  try {
    const { getAuth } = await import("@/server/auth.server");
    const { getDb } = await import("@/server/db.server");
    const { checkRateLimit, extractClientIp } = await import("@/server/rate-limit.server");

    const url = new URL(request.url);
    if (
      request.method === "POST" &&
      SENSITIVE_AUTH_PATHS.some((prefix) => url.pathname.includes(prefix))
    ) {
      const db = await getDb();
      const ip = extractClientIp(request.headers);
      const rate = await checkRateLimit(`auth:${ip}:${url.pathname}`, 20, 60_000, db);
      if (!rate.allowed) {
        return new Response(
          JSON.stringify({
            error: "Too many authentication attempts. Please try again later.",
          }),
          {
            status: 429,
            headers: {
              "content-type": "application/json",
              "retry-after": String(rate.retryAfterSeconds),
            },
          },
        );
      }
    }

    const auth = await getAuth();
    return await auth.handler(request);
  } catch (error) {
    console.error(
      "[auth] Handler error:",
      error instanceof Error ? error.message : "unknown error",
    );
    return new Response(JSON.stringify({ error: "Authentication service unavailable." }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuthRequest(request),
      POST: ({ request }) => handleAuthRequest(request),
    },
  },
});
