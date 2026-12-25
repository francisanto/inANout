import "@tanstack/react-start/server-only";
import { randomBytes } from "node:crypto";

export interface ServerEnv {
  mongodbUri: string;
  mongodbDbName: string;
  authSecret: string;
  appUrl: string;
  googleClientId: string | undefined;
  googleClientSecret: string | undefined;
  trustedOrigins: string[];
  isProduction: boolean;
  resendApiKey: string | undefined;
  emailFrom: string | undefined;
}

let devFallbackSecret: string | undefined;
let warnedMissingSecret = false;
let warnedPartialGoogle = false;

function normalizeOrigin(urlOrHost: string | undefined): string | undefined {
  if (!urlOrHost) return undefined;
  const trimmed = urlOrHost.trim();
  if (!trimmed) return undefined;
  const withScheme =
    trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : `https://${trimmed}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return undefined;
  }
}

function extractDbNameFromUri(uri: string): string | undefined {
  try {
    const parsed = new URL(uri);
    const db = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    return db || undefined;
  } catch {
    return undefined;
  }
}

export function getServerEnv(): ServerEnv {
  const isVercel = Boolean(process.env["VERCEL"] || process.env["VERCEL_ENV"]);
  const isProduction = process.env["NODE_ENV"] === "production" || isVercel;

  const mongodbUri = (process.env["MONGODB_URI"] ?? "").trim();
  if (!mongodbUri) {
    throw new Error("Missing required server environment variable: MONGODB_URI.");
  }
  if (!mongodbUri.startsWith("mongodb://") && !mongodbUri.startsWith("mongodb+srv://")) {
    throw new Error("Invalid MONGODB_URI format. Must start with mongodb:// or mongodb+srv://.");
  }

  const mongodbDbName =
    (process.env["MONGODB_DB_NAME"] ?? "").trim() || extractDbNameFromUri(mongodbUri) || "inanout";

  const configuredSecret = (
    process.env["AUTH_SECRET"] ??
    process.env["BETTER_AUTH_SECRET"] ??
    ""
  ).trim();

  let authSecret: string;
  if (configuredSecret.length >= 32) {
    authSecret = configuredSecret;
  } else if (isProduction) {
    throw new Error(
      "Missing or weak AUTH_SECRET environment variable. Must be at least 32 characters in production.",
    );
  } else {
    if (!warnedMissingSecret) {
      warnedMissingSecret = true;
      console.warn(
        "[auth] AUTH_SECRET is not set (or < 32 chars). Using an ephemeral development secret for this process.",
      );
    }
    if (!devFallbackSecret) {
      devFallbackSecret = randomBytes(32).toString("hex");
    }
    authSecret = devFallbackSecret;
  }

  const appUrl =
    normalizeOrigin(process.env["APP_URL"]) ??
    normalizeOrigin(process.env["BETTER_AUTH_URL"]) ??
    normalizeOrigin(process.env["VERCEL_PROJECT_PRODUCTION_URL"]) ??
    normalizeOrigin(process.env["VERCEL_URL"]) ??
    "http://localhost:3000";

  const rawGoogleId = (process.env["GOOGLE_CLIENT_ID"] ?? "").trim();
  const rawGoogleSecret = (process.env["GOOGLE_CLIENT_SECRET"] ?? "").trim();
  const hasGoogleBoth = Boolean(rawGoogleId && rawGoogleSecret);

  if ((rawGoogleId || rawGoogleSecret) && !hasGoogleBoth && !warnedPartialGoogle) {
    warnedPartialGoogle = true;
    console.warn(
      "[auth] Both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required to enable Google OAuth.",
    );
  }

  const origins = new Set<string>([appUrl]);
  for (const candidate of [
    process.env["VERCEL_URL"],
    process.env["VERCEL_BRANCH_URL"],
    process.env["VERCEL_PROJECT_PRODUCTION_URL"],
    ...(process.env["TRUSTED_ORIGINS"] ?? "").split(","),
  ]) {
    const normalized = normalizeOrigin(candidate);
    if (normalized) origins.add(normalized);
  }
  if (!isProduction) {
    origins.add("http://localhost:3000");
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:3000");
  }

  return {
    mongodbUri,
    mongodbDbName,
    authSecret,
    appUrl,
    googleClientId: hasGoogleBoth ? rawGoogleId : undefined,
    googleClientSecret: hasGoogleBoth ? rawGoogleSecret : undefined,
    trustedOrigins: [...origins],
    isProduction,
    resendApiKey: (process.env["RESEND_API_KEY"] ?? "").trim() || undefined,
    emailFrom: (process.env["EMAIL_FROM"] ?? "").trim() || undefined,
  };
}

export function isGoogleOAuthConfigured(): boolean {
  const id = (process.env["GOOGLE_CLIENT_ID"] ?? "").trim();
  const secret = (process.env["GOOGLE_CLIENT_SECRET"] ?? "").trim();
  return Boolean(id && secret);
}
