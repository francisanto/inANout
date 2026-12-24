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
  it("validates required MONGODB_URI and AUTH_SECRET rules", () => {
    delete process.env["MONGODB_URI"];
    expect(() => getServerEnv()).toThrow(/MONGODB_URI/);

    process.env["MONGODB_URI"] = "postgres://invalid";
    expect(() => getServerEnv()).toThrow(/Invalid MONGODB_URI/);

    process.env["MONGODB_URI"] = "mongodb+srv://user:pass@cluster.example.net/inanout";
    process.env["NODE_ENV"] = "production";
    process.env["AUTH_SECRET"] = "too-short";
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
    process.env["AUTH_SECRET"] = "test_secret_at_least_32_characters_long_1234";
    process.env["APP_URL"] = "http://localhost:3000";

    const { db } = createInMemoryDb();
    const auth = buildAuthInstance(db);
    const unauthenticatedSession = await auth.api.getSession({ headers: new Headers() });
    expect(unauthenticatedSession).toBeNull();
  });

  it("registers, signs in with HttpOnly cookies, and initiates Google OAuth with state & PKCE", async () => {
    process.env["MONGODB_URI"] = "mongodb://localhost:27017/inanout";
    process.env["NODE_ENV"] = "development";
    process.env["AUTH_SECRET"] = "test_secret_at_least_32_characters_long_1234";
    process.env["APP_URL"] = "http://localhost:3000";
    process.env["GOOGLE_CLIENT_ID"] = "test-google-client-id.apps.googleusercontent.com";
    process.env["GOOGLE_CLIENT_SECRET"] = "test-google-client-secret";

    const { db, collections } = createInMemoryDb();
    const auth = buildAuthInstance(db);

    // 1. Email/password registration seeds default user profile/categories/account/reminders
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

    // 2. Session verification with the issued cookies succeeds
    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const session = await auth.api.getSession({
      headers: new Headers({ cookie: cookieHeader }),
    });
    expect(session?.user?.email).toBe("alice@example.com");

    // 3. Google OAuth initiation issues state + S256 PKCE challenge + correct callback URI
    const oauthRes = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/social", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "http://localhost:3000/dashboard",
        }),
      }),
    );
    expect(oauthRes.status).toBe(200);
    const oauthJson = (await oauthRes.json()) as { url?: string; redirect?: boolean };
    expect(oauthJson.redirect).toBe(true);
    expect(oauthJson.url).toBeTruthy();

    const googleUrl = new URL(oauthJson.url!);
    expect(googleUrl.origin).toBe("https://accounts.google.com");
    expect(googleUrl.searchParams.get("client_id")).toBe(
      "test-google-client-id.apps.googleusercontent.com",
    );
    expect(googleUrl.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/auth/callback/google",
    );
    expect(googleUrl.searchParams.get("state")).toBeTruthy();
    expect(googleUrl.searchParams.get("code_challenge")).toBeTruthy();
    expect(googleUrl.searchParams.get("code_challenge_method")).toBe("S256");
    // Client secret must never appear in OAuth URL
    expect(oauthJson.url).not.toContain("test-google-client-secret");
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
