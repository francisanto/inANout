# In&out Deployment & Migration Guide

## 1. Architecture Summary

- **Framework**: TanStack Start + TanStack Router + React 19 + Vite 8 + Nitro (Vercel Build Output API)
- **Database**: MongoDB (official `mongodb` Node.js driver, server-side only, connection pooled for serverless)
- **Authentication**: Better Auth (`better-auth/adapters/mongodb` + `tanstackStartCookies`), supporting email/password, password reset, and Google OAuth with PKCE & state validation, backed by HttpOnly `SameSite=Lax` cookies.
- **Authorization**: All finance reads and mutations run through authenticated TanStack Start server functions (`src/server/finance.functions.ts`) validated with Zod v4 and strictly scoped by the verified server session `userId`.

## 2. Required Environment Variables (Server-Only)

Configure these in **Vercel Project → Settings → Environment Variables** (and in local `.env`):

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Yes | MongoDB Atlas / server connection string |
| `MONGODB_DB_NAME` | No | Database name (defaults to URI path or `inanout`) |
| `AUTH_SECRET` | Yes (prod) | 32+ char random secret (`openssl rand -hex 32`) |
| `APP_URL` | Yes (prod) | Public canonical URL, e.g. `https://your-app.vercel.app` |
| `GOOGLE_CLIENT_ID` | For Google OAuth | Google Cloud OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | For Google OAuth | Google Cloud OAuth 2.0 Client Secret |
| `RESEND_API_KEY` | Optional | Resend API key for password reset emails |
| `EMAIL_FROM` | Optional | Verified sender address, e.g. `In&out <noreply@yourdomain.com>` |
| `TRUSTED_ORIGINS` | Optional | Comma-separated extra origins (e.g. preview domains) |

Never prefix private secrets with `VITE_`.

## 3. Google Cloud Console OAuth Setup

1. Open [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Configure the **OAuth consent screen** (External or Internal) with scopes `email`, `profile`, `openid`.
3. Create an **OAuth 2.0 Client ID** (Application type: **Web application**).
4. Under **Authorized JavaScript origins**, add:
   - `http://localhost:3000`
   - `https://<your-production-domain>` (e.g. `https://in-anout.vercel.app`)
5. Under **Authorized redirect URIs**, add:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<your-production-domain>/api/auth/callback/google`
6. Copy the **Client ID** and **Client Secret** into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` and Vercel Environment Variables.

## 4. Migrating Existing Supabase Data (Optional, Non-Destructive)

If you have existing rows in Supabase PostgreSQL:

1. Run a **dry run** first (reads Supabase, writes nothing to MongoDB):
   ```bash
   SUPABASE_URL="https://<project>.supabase.co" \
   SUPABASE_SERVICE_ROLE_KEY="<service-role-key>" \
   MONGODB_URI="<mongodb-uri>" \
   npx tsx scripts/migrate-supabase-to-mongodb.ts --dry-run
   ```
2. Run the **idempotent migration**:
   ```bash
   SUPABASE_URL="https://<project>.supabase.co" \
   SUPABASE_SERVICE_ROLE_KEY="<service-role-key>" \
   MONGODB_URI="<mongodb-uri>" \
   npx tsx scripts/migrate-supabase-to-mongodb.ts
   ```
3. **Existing Supabase Auth users**:
   - Supabase does not expose user password hashes over REST APIs.
   - Migrated email/password users should use **Forgot your password?** on `/auth` to set a new password in Better Auth.
   - Users signing in via Google OAuth with an email-verified Google account will be handled by Better Auth's account linking (`requireLocalEmailVerified: true` prevents unverified pre-hijacking).

## 5. Vercel Deployment Checklist

- **Branch**: `main`
- **Root Directory**: `./` (repository root)
- **Install Command**: default (`npm ci` / `npm install`)
- **Build Command**: `npm run build` (`vite build`, which triggers Nitro's Vercel preset when `VERCEL=1`)
- **Node.js Version**: `24.x` (matches local Node 24 & Nitro Vercel runtime)
