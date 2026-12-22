# Rep Tracker

A personal, mobile-first web app (PWA) for logging bodyweight workouts: routines,
active workout with rest timers, calendar, dashboard and achievements.

## Commands

- `npm run dev`: development server
- `npm run lint`: ESLint
- `npm run typecheck`: `tsc --noEmit`
- `npm test`: unit tests (Vitest, single run)
- `npm run test:e2e`: needs Docker. Starts a throwaway Postgres, migrates and seeds
  it, builds the app (overwrites `.next`) and runs Playwright on mobile chromium and
  webkit, ignoring `.env` files. Arguments go to Playwright, after `--`
  (`-- --project=mobile-chromium`).
  First run: `npx playwright install --with-deps chromium webkit`
- `npm run build`: production build (needs `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
- `npm run db:migrate`: applies `db/migrations` to `DATABASE_URL_UNPOOLED`
  (skips when unset, refuses Supabase). `vercel-build` runs it before the build.
- `npm run db:types`: regenerates `src/lib/db/types.ts` after a migration;
  `npm run db:types:check` fails on drift (runs in CI, needs no database)

## Conventions

- Code, commit messages and PRs are in English. UI text is in pt-BR.
- Run `npm test` before committing.
- Unit tests sit next to the source as `*.test.ts(x)`. E2E specs live in `e2e/`.
- `routine_exercises` are soft-deleted. Never hard-delete them.
- Migrations are plain SQL in `db/migrations`, named `YYYYMMDDHHMMSS_name.sql`.
  `supabase/` is frozen history.
- Only `src/lib/services` uses the database, through `@/lib/db` (`withUser`); only
  `src/lib/db` imports `kysely` or `pg`. Supabase is for sign-in only. Lint checks this. Timestamps and dates are strings.
- Database tests use `createTestDb()` from `src/lib/db/test-db.ts`; they run as
  the restricted role `rep_app`. A new table needs grants, policies and an entry
  in `src/lib/db/isolation.test.ts`.

## Reading and writing data

Copy the library: `app/library/page.tsx`, `components/LibraryClient.tsx`,
`app/actions/exercises.ts`, `lib/services/exercises.ts`.

- Service: `import 'server-only'`, takes `SessionUser | null` and `unknown` input,
  runs in `asUser` (`lib/services/run.ts`, a `withUser` transaction), validates with
  Zod, returns `Result` (`lib/result.ts`). Return a failure only before any write.
- Check ownership and admin in the service: until cutover RLS does not apply.
- Server page calls the service. Client calls `attempt(action(...))`, and on failure
  `toastFailure` (`lib/toast-failure.ts`) with a retry, keeping what was typed.
- Actions only pass `getSessionUser()` and the input to the service.
- Lint rejects floating promises and unused `Result`s.
- Env: `DATABASE_URL`, `ADMIN_USER_ID`. Local and E2E sign-in: `DEV_AUTH=1`,
  `DEV_AUTH_USER_ID`, `DEV_AUTH_EMAIL`, `DEV_AUTH_NAME`, `DEV_AUTH_ADMIN`;
  a production build also needs `DEV_AUTH_E2E=1`. Refused on Vercel.

## Locked stack

From issue #35. This is the target; the code still runs on Supabase until the
migration tickets land.

- Backend: Neon Postgres 17 (aws-sa-east-1). Rejected: Supabase.
- Auth: Neon Managed Better Auth with Google. Rejected: Clerk, self-hosted Better Auth, Auth.js.
- Data access: Kysely over a node-postgres pool. Rejected: Neon serverless HTTP driver, Drizzle.
- Migrations: node-pg-migrate with plain SQL files. Rejected: Supabase CLI.
- Types: committed kysely-codegen output, checked in CI. Rejected: hand-written row types.
- Database tests: Vitest against PGlite with RLS on. Rejected: pgTAP, mocking the client.
- Sync transport: one versioned route handler. Rejected: server actions for sync.
- App: Next.js App Router, Dexie, Serwist, hand-rolled outbox, Zod, one clock on Intl.
- Testing: Vitest with Testing Library, and Playwright.
- Operations: Sentry with Speed Insights; GitHub Actions gates Vercel.
