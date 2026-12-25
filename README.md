# In&out

Personal finance tracker for managing income, expenses, budgets, borrowings, lending, debts, and savings goals in one private workspace.

## Features

- **Dashboard & Analytics** — Live balance, net worth, cash flow trends, and upcoming payment obligations.
- **Income & Expenses** — Categorized entries, customizable payment methods, accounts, and daily spend planning.
- **Debts, Borrowings & Lending** — Track EMIs, loans, money owed, and partial or full settlements per person.
- **Savings & Budgets** — Goal progress tracking with automated completion logging and monthly budget limits.
- **Security & Auth** — Email/password and Google OAuth via Better Auth with HttpOnly session cookies, CSRF protection, rate limiting, and server-side ownership enforcement.
- **Installable PWA** — Mobile-responsive layout with web app manifest and static asset caching.

## Tech Stack

- **Framework**: TanStack Start, TanStack Router, React 19, TypeScript
- **Styling & Charts**: Tailwind CSS v4, Radix UI, Recharts, Lucide Icons
- **State**: TanStack Query
- **Database**: MongoDB (`mongodb` Node.js driver)
- **Authentication**: Better Auth (MongoDB adapter, PKCE Google OAuth)
- **Build & Runtime**: Vite, Nitro (Vercel preset)

## Scripts

```bash
npm run dev      # Start local development server
npm run build    # Production build
npm run preview  # Preview production build
npm test         # Run test suite (Vitest)
npm run lint     # Run ESLint
npx tsc --noEmit # Type-check the project
```

## Configuration

See [`.env.example`](./.env.example) for required server-side variables (`MONGODB_URI`, `AUTH_SECRET`, `APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) for Google OAuth and Vercel deployment instructions.
