# Database cutover: Supabase to Neon

Supabase is only read. It stays live and untouched until 0030.

## Variables

| Variable | Value |
| --- | --- |
| `IMPORT_SOURCE_URL` | Supabase **session** pooler (port 5432) |
| `IMPORT_TARGET_URL` | Neon **direct** (unpooled) URL of the branch, owner role |
| `ADMIN_USER_ID` | Your user id in Supabase `auth.users` (same value `db:reset` uses) |

Type the URLs into the shell so they stay out of files and history:

```sh
read -rs IMPORT_SOURCE_URL && export IMPORT_SOURCE_URL
read -rs IMPORT_TARGET_URL && export IMPORT_TARGET_URL
export ADMIN_USER_ID=...
```

A value already in the shell wins over `.env.local`. Both commands print the host and
database of each side first. Read them before trusting the result.

TLS: without an `sslmode` the connection is not encrypted. For Supabase, download the CA
certificate (Database settings, SSL) and append
`?sslmode=verify-full&sslrootcert=/path/to/prod-ca.crt` to the source URL. Keep the
`sslmode=require` that Neon puts in its URL.

## Rehearsal (Neon `dev` branch)

1. Migrate the branch:
   `DATABASE_URL_UNPOOLED="$IMPORT_TARGET_URL" npm run db:migrate`
2. Import: `npm run db:import`
   If `dev` already has data, and only after checking that the printed target is `dev`:
   `npm run db:import -- --wipe-target --confirm-host <dev host>`
3. Parity: `npm run db:parity`
4. Compare the schemas (Neon schema diff, or `pg_dump --schema-only` version 17).
5. Point a local `DATABASE_URL` at `dev` (role `rep_app`) and go through the smoke
   checklist.
6. Fill in the log.

## Real cutover (Neon `production` branch)

Do it in one sitting, between workouts. Do not use the app from step 2 until step 4 is done.

Before starting:

- 0009a, 0009b and 0010 are merged, and lint shows no Supabase data calls.
- The rehearsal passed parity and the schema comparison is clean.
- `IMPORT_TARGET_URL` now points at the `production` branch.

Steps:

1. On Vercel (Production only), set `DATABASE_URL_UNPOOLED` to the Neon direct URL and
   redeploy, so the build runs the migrations. `DATABASE_URL` still points at Supabase.
   Then, in the Neon SQL editor, give the app role a login:
   `alter role rep_app login password '...';`
2. Import: `npm run db:import`. It must end with `import committed`. Do not add
   `--wipe-target` here: a non-empty production branch needs an explanation first.
3. Parity: `npm run db:parity`. Keep the table for the log.
4. On Vercel, set `DATABASE_URL` to the Neon **pooled** URL with role `rep_app`, and
   redeploy.
5. Smoke checklist.
6. Fill in the log and commit it.

A failed import changes nothing on the target and can be run again.

If parity fails after a successful import, the source may simply have moved on (the app was
used). Import again with `--wipe-target --confirm-host <host>`, **only while `DATABASE_URL`
still points at Supabase**. After the switch, never import or wipe `production` again.

## Smoke checklist

- [ ] Sign in
- [ ] History is visible (calendar, dashboard, achievements)
- [ ] Start and finish a one-set session

## Rollback rule

Roll back by pointing `DATABASE_URL` back at Supabase and redeploying. Writes made on Neon
after the switch are lost on rollback, so decide in the same sitting. After the first real
workout on Neon, only roll forward.

## Log

| Date | Branch | Import | Parity (rows per table) | Smoke | Decision and notes |
| --- | --- | --- | --- | --- | --- |
| 2026-12-21 | `dev` (rehearsal) | Committed, 3 seconds | All 8 tables ok: 17 classes, 60 exercises, 8 routines, 181 routine exercises, 1 period, 1 achievement, 124 sessions, 2916 sets | Pending: the app does not read from Postgres yet | A second import was refused because the target had data. TLS to Supabase verified with its CA |
