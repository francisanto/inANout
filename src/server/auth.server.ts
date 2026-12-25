import "@tanstack/react-start/server-only";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import type { Db, MongoClient } from "mongodb";
import { getMongoConnection, seedUserDefaults } from "./db.server";
import { getServerEnv, isGoogleOAuthConfigured } from "./env.server";

async function dispatchResetPasswordEmail(opts: { to: string; url: string; name?: string | null }) {
  const env = getServerEnv();
  if (env.resendApiKey && env.emailFrom) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: [opts.to],
        subject: "Reset your In&out password",
        html: `<p>Hi ${opts.name ? opts.name : "there"},</p><p>Click the link below to set a new password for your In&out account:</p><p><a href="${opts.url}">Reset password</a></p><p>If you did not request this, you can safely ignore this email.</p>`,
      }),
    });
    if (!res.ok) {
      throw new Error(`Password reset email delivery failed (${res.status}).`);
    }
    return;
  }

  // Never log tokens or reset URLs in production logs.
  if (!env.isProduction) {
    console.info(
      `[auth] Password reset requested for ${opts.to}. Configure RESEND_API_KEY and EMAIL_FROM to send emails.`,
    );
  } else {
    console.warn(
      "[auth] Password reset requested, but RESEND_API_KEY / EMAIL_FROM is not configured.",
    );
  }
}

export function buildAuthInstance(db: Db, client?: MongoClient) {
  const env = getServerEnv();
  const supportsTransactions =
    Boolean(client) &&
    (env.mongodbUri.startsWith("mongodb+srv://") || env.mongodbUri.includes("replicaSet="));

  return betterAuth({
    appName: "In&out",
    baseURL: env.appUrl,
    secret: env.authSecret,
    trustedOrigins: env.trustedOrigins,
    database: mongodbAdapter(db, {
      ...(client ? { client } : {}),
      transaction: supportsTransactions,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      autoSignIn: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await dispatchResetPasswordEmail({
          to: user.email,
          url,
          name: user.name,
        });
      },
    },
    ...(env.googleClientId && env.googleClientSecret
      ? {
          socialProviders: {
            google: {
              clientId: env.googleClientId,
              clientSecret: env.googleClientSecret,
            },
          },
        }
      : {}),
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
        strategy: "compact",
      },
    },
    onAPIError: {
      errorURL: "/auth",
    },
    advanced: {
      useSecureCookies: env.appUrl.startsWith("https://"),
      ipAddress: {
        ipAddressHeaders: ["x-vercel-forwarded-for", "x-real-ip"],
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      storage: "database",
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              await seedUserDefaults(db, {
                userId: user.id,
                email: user.email,
                fullName: user.name,
              });
            } catch (err) {
              console.error(
                "[auth] Failed to seed default records for new user:",
                err instanceof Error ? err.message : "unknown error",
              );
            }
          },
        },
      },
    },
    plugins: [tanstackStartCookies()],
  });
}

type AuthInstance = ReturnType<typeof buildAuthInstance>;

const globalForAuth = globalThis as typeof globalThis & {
  __inanoutAuth?: { instance: AuthInstance; uri: string };
};

export async function getAuth(): Promise<AuthInstance> {
  const { mongodbUri } = getServerEnv();
  if (globalForAuth.__inanoutAuth && globalForAuth.__inanoutAuth.uri === mongodbUri) {
    return globalForAuth.__inanoutAuth.instance;
  }

  const { client, db } = await getMongoConnection();
  const instance = buildAuthInstance(db, client);
  globalForAuth.__inanoutAuth = { instance, uri: mongodbUri };
  return instance;
}

export async function getServerSession(headers: Headers) {
  const auth = await getAuth();
  return auth.api.getSession({ headers });
}

export function getAuthCapabilities() {
  return {
    googleEnabled: isGoogleOAuthConfigured(),
  };
}

export async function resolveAuthenticatedUser(headers: Headers) {
  const session = await getServerSession(headers);
  if (!session?.user?.id) {
    const err = new Error("Unauthorized: Please sign in.");
    (err as { statusCode?: number }).statusCode = 401;
    throw err;
  }
  return {
    userId: session.user.id,
    userEmail: session.user.email,
    userName: session.user.name,
  };
}
