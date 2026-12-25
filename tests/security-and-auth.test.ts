import { afterEach, describe, expect, it, vi } from "vitest";
import { getServerEnv, isGoogleOAuthConfigured } from "@/server/env.server";
import { checkRateLimit } from "@/server/rate-limit.server";
import { buildAuthInstance } from "@/server/auth.server";
import { createInMemoryDb } from "./helpers/in-memory-db";
import { bucketKey, formatMoney, resolveRange, settlementStatus } from "@/lib/finance";
import { lastSalaryDate } from "@/hooks/use-salary";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("Environment, Better Auth, Google OAuth, rate limiting & finance helpers", () => {
  it("validates required MONGODB_URI and enforces AUTH_SECRET in production and on Vercel", () => {
    delete process.env["MONGODB_URI"];
    expect(() => getServerEnv()).toThrow(/MONGODB_URI/);

    process.env["MONGODB_URI"] = "postgres://invalid";
    expect(() => getServerEnv()).toThrow(/Invalid MONGODB_URI/);

    process.env["MONGODB_URI"] = "mongodb+srv://user:pass@cluster.example.net/inanout";
    process.env["NODE_ENV"] = "production";
    process.env["AUTH_SECRET"] = "too-short";
    expect(() => getServerEnv()).toThrow(/AUTH_SECRET/);

    // Even if NODE_ENV is non-production, Vercel deployments must reject missing AUTH_SECRET
    process.env["NODE_ENV"] = "development";
    process.env["VERCEL"] = "1";
    delete process.env["AUTH_SECRET"];
    expect(() => getServerEnv()).toThrow(/AUTH_SECRET/);

    process.env["AUTH_SECRET"] = "a_very_secure_32_plus_char_secret_key_for_prod";
    process.env["APP_URL"] = "https://inanout.vercel.app";
    delete process.env["GOOGLE_CLIENT_ID"];
    delete process.env["GOOGLE_CLIENT_SECRET"];

    const env = getServerEnv();
    expect(env.mongodbDbName).toBe("inanout");
    expect(env.appUrl).toBe("https://inanout.vercel.app");
    expect(env.googleClientId).toBeUndefined();
    expect(env.googleClientSecret).toBeUndefined();
    expect(isGoogleOAuthConfigured()).toBe(false);
  });

  it("enables Google OAuth only when both client ID and secret are configured", () => {
    process.env["MONGODB_URI"] = "mongodb://localhost:27017/inanout";
    process.env["NODE_ENV"] = "development";
    delete process.env["VERCEL"];
    delete process.env["VERCEL_ENV"];
    process.env["GOOGLE_CLIENT_ID"] = "client-id.apps.googleusercontent.com";
    delete process.env["GOOGLE_CLIENT_SECRET"];
    expect(isGoogleOAuthConfigured()).toBe(false);

    process.env["GOOGLE_CLIENT_SECRET"] = "super-secret";
    expect(isGoogleOAuthConfigured()).toBe(true);

    const env = getServerEnv();
    expect(env.googleClientId).toBe("client-id.apps.googleusercontent.com");
    expect(env.googleClientSecret).toBe("super-secret");
  });

  it("enforces server-side rate limiting in MongoDB and memory fallback", async () => {
    const { db } = createInMemoryDb();
    const key = "auth:127.0.0.1:/api/auth/sign-in";

    const r1 = await checkRateLimit(key, 2, 60_000, db);
    const r2 = await checkRateLimit(key, 2, 60_000, db);
    const r3 = await checkRateLimit(key, 2, 60_000, db);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const mem1 = await checkRateLimit("mem:key", 1, 60_000);
    const mem2 = await checkRateLimit("mem:key", 1, 60_000);
    expect(mem1.allowed).toBe(true);
    expect(mem2.allowed).toBe(false);
  });

  it("rejects unauthenticated requests via server-side session verification", async () => {
    process.env["MONGODB_URI"] = "mongodb://localhost:27017/inanout";
    process.env["NODE_ENV"] = "development";
    delete process.env["VERCEL"];
    delete process.env["VERCEL_ENV"];
    process.env["AUTH_SECRET"] = "test_secret_at_least_32_characters_long_1234";
    process.env["APP_URL"] = "http://localhost:3000";

    const { db } = createInMemoryDb();
    const auth = buildAuthInstance(db);
    const unauthenticatedSession = await auth.api.getSession({ headers: new Headers() });
    expect(unauthenticatedSession).toBeNull();
  });

  it("preserves email/password registration, sign-in, session cookie, and sign-out", async () => {
    process.env["MONGODB_URI"] = "mongodb://localhost:27017/inanout";
    process.env["NODE_ENV"] = "development";
    delete process.env["VERCEL"];
    delete process.env["VERCEL_ENV"];
    process.env["AUTH_SECRET"] = "test_secret_at_least_32_characters_long_1234";
    process.env["APP_URL"] = "http://localhost:3000";

    const { db, collections } = createInMemoryDb();
    const auth = buildAuthInstance(db);

    const signUpRes = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-up/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email: "alice@example.com",
          password: "Password123!",
          name: "Alice",
        }),
      }),
    );
    expect(signUpRes.status).toBe(200);
    const setCookies = signUpRes.headers.getSetCookie();
    const setCookie = setCookies.join("; ");
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");
    expect(collections.get("profiles")?.length).toBe(1);
    expect(collections.get("accounts")?.length).toBe(1);

    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const sessionRes = await auth.handler(
      new Request("http://localhost:3000/api/auth/get-session", {
        method: "GET",
        headers: { cookie: cookieHeader },
      }),
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as { user?: { email?: string } } | null;
    expect(sessionJson?.user?.email).toBe("alice@example.com");

    const signOutRes = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-out", {
        method: "POST",
        headers: {
          cookie: cookieHeader,
          origin: "http://localhost:3000",
        },
      }),
    );
    expect(signOutRes.status).toBe(200);
    expect(collections.get("session")?.length).toBe(0);
  });

  it("completes Google OAuth callback, persists DB records, issues Secure cookies, verifies /get-session, and handles sign-out", async () => {
    process.env["MONGODB_URI"] = "mongodb://localhost:27017/inanout";
    process.env["NODE_ENV"] = "production";
    process.env["VERCEL"] = "1";
    process.env["AUTH_SECRET"] = "prod_secret_at_least_32_characters_long_1234";
    process.env["APP_URL"] = "https://inanout.vercel.app";
    process.env["GOOGLE_CLIENT_ID"] = "test-google-client-id.apps.googleusercontent.com";
    process.env["GOOGLE_CLIENT_SECRET"] = "test-google-client-secret";

    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "mock-google-access-token",
            token_type: "Bearer",
            expires_in: 3600,
            id_token:
              "hdr." +
              Buffer.from(
                JSON.stringify({
                  sub: "google-user-42",
                  email: "bob@gmail.com",
                  email_verified: true,
                  name: "Bob",
                }),
              ).toString("base64url") +
              ".sig",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target.includes("googleapis.com/oauth2")) {
        return new Response(
          JSON.stringify({
            sub: "google-user-42",
            email: "bob@gmail.com",
            email_verified: true,
            name: "Bob",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return origFetch(url, init);
    });

    const { db, collections } = createInMemoryDb();
    const auth = buildAuthInstance(db);

    // 1. Initiate Google OAuth with relative callbackURL/errorCallbackURL
    const oauthRes = await auth.handler(
      new Request("https://inanout.vercel.app/api/auth/sign-in/social", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://inanout.vercel.app",
          "x-vercel-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/dashboard",
          errorCallbackURL: "/auth",
        }),
      }),
    );
    expect(oauthRes.status).toBe(200);
    const oauthJson = (await oauthRes.json()) as { url?: string; redirect?: boolean };
    expect(oauthJson.redirect).toBe(true);
    const googleUrl = new URL(oauthJson.url!);
    const state = googleUrl.searchParams.get("state");
    expect(state).toBeTruthy();
    expect(googleUrl.searchParams.get("redirect_uri")).toBe(
      "https://inanout.vercel.app/api/auth/callback/google",
    );
    expect(googleUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(oauthJson.url).not.toContain("test-google-client-secret");

    const stateCookie = oauthRes.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    expect(stateCookie).toContain("__Secure-better-auth.state=");

    // 2. Simulate Google OAuth callback
    const callbackRes = await auth.handler(
      new Request(
        `https://inanout.vercel.app/api/auth/callback/google?code=mock_code&state=${state}`,
        {
          method: "GET",
          headers: {
            cookie: stateCookie,
            "x-vercel-forwarded-for": "203.0.113.10",
          },
        },
      ),
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get("location")).toBe("/dashboard");

    const callbackCookies = callbackRes.headers.getSetCookie();
    const sessionTokenCookie = callbackCookies.find((c) =>
      c.startsWith("__Secure-better-auth.session_token="),
    );
    const sessionDataCookie = callbackCookies.find((c) =>
      c.startsWith("__Secure-better-auth.session_data="),
    );
    expect(sessionTokenCookie).toBeTruthy();
    expect(sessionDataCookie).toBeTruthy();
    expect(sessionTokenCookie?.toLowerCase()).toContain("httponly");
    expect(sessionTokenCookie?.toLowerCase()).toContain("secure");
    expect(sessionTokenCookie?.toLowerCase()).toContain("samesite=lax");

    // Verify MongoDB user, account, session, and seeded defaults
    expect(collections.get("user")?.length).toBe(1);
    expect(collections.get("account")?.length).toBe(1);
    expect(collections.get("session")?.length).toBe(1);
    expect(collections.get("profiles")?.length).toBe(1);

    // 3. Verify /api/auth/get-session returns authenticated user with cookies (and on refresh)
    const activeCookies = callbackCookies
      .filter((c) => !c.includes("Max-Age=0"))
      .map((c) => c.split(";")[0])
      .join("; ");
    const getSessionRes = await auth.handler(
      new Request("https://inanout.vercel.app/api/auth/get-session", {
        method: "GET",
        headers: {
          cookie: activeCookies,
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      }),
    );
    expect(getSessionRes.status).toBe(200);
    const sessionBody = (await getSessionRes.json()) as {
      user?: { email?: string };
      session?: { token?: string };
    } | null;
    expect(sessionBody?.user?.email).toBe("bob@gmail.com");
    expect(sessionBody?.session?.token).toBeTruthy();

    // 4. Verify /api/auth/get-session also works without cookie cache (DB session fallback)
    const tokenOnlyCookie = sessionTokenCookie!.split(";")[0]!;
    const dbFallbackSessionRes = await auth.handler(
      new Request("https://inanout.vercel.app/api/auth/get-session", {
        method: "GET",
        headers: {
          cookie: tokenOnlyCookie,
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      }),
    );
    expect(dbFallbackSessionRes.status).toBe(200);
    const dbFallbackBody = (await dbFallbackSessionRes.json()) as {
      user?: { email?: string };
    } | null;
    expect(dbFallbackBody?.user?.email).toBe("bob@gmail.com");

    // 5. Verify sign-out invalidates the session
    const signOutRes = await auth.handler(
      new Request("https://inanout.vercel.app/api/auth/sign-out", {
        method: "POST",
        headers: {
          cookie: activeCookies,
          origin: "https://inanout.vercel.app",
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      }),
    );
    expect(signOutRes.status).toBe(200);
    expect(collections.get("session")?.length).toBe(0);

    const postSignOutSessionRes = await auth.handler(
      new Request("https://inanout.vercel.app/api/auth/get-session", {
        method: "GET",
        headers: {
          cookie: tokenOnlyCookie,
          "x-vercel-forwarded-for": "203.0.113.10",
        },
      }),
    );
    expect(await postSignOutSessionRes.json()).toBeNull();
  });

  it("verifies finance calculation helpers", () => {
    const range = resolveRange("custom", { from: "2026-12-01", to: "2026-12-31" });
    expect(range).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      label: "Custom range",
    });

    expect(bucketKey("2026-12-24", "monthly")).toBe("2026-12");
    expect(bucketKey("2026-12-24", "yearly")).toBe("2026");
    expect(settlementStatus(500, 500, "2020-01-01")).toBe("Fully Paid");
    expect(settlementStatus(500, 100, "2020-01-01")).toBe("Overdue");
    expect(settlementStatus(500, 100, "2099-01-01")).toBe("Partially Paid");
    expect(formatMoney(1250, "INR")).toBe("₹1,250");
    expect(lastSalaryDate(31, new Date(2026, 1, 28, 12, 0, 0))).toBe("2026-02-28");
  });
});
