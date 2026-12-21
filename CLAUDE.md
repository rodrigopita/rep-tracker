# Rep Tracker

A personal, mobile-first web app (PWA) for logging bodyweight workouts: routines,
active workout with rest timers, calendar, dashboard and achievements.

## Commands

- `npm run dev`: development server
- `npm run lint`: ESLint
- `npm run typecheck`: `tsc --noEmit`
- `npm test`: unit tests (Vitest, single run)
- `npm run test:e2e`: Playwright, mobile chromium and webkit
  (first run: `npx playwright install chromium webkit`)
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
- All database access goes through `@/lib/db` (`withUser`); only `src/lib/db`
  imports `kysely` or `pg`. Timestamps and dates are strings.
- Database tests use `createTestDb()` from `src/lib/db/test-db.ts`; they run as
  the restricted role `rep_app`. A new table needs grants, policies and an entry
  in `src/lib/db/isolation.test.ts`.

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
