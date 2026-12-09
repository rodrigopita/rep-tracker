# Database

Supabase (PostgreSQL) hosted in São Paulo (`gru1`). Row Level Security is enabled on all tables; every policy scopes data to `auth.uid() = user_id`.

Migrations live in `supabase/migrations/` and are applied in order.

---

## Tables

### `exercise_classes`

Top-level exercise categories shared across all users (e.g. Flexão, Barra).

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | `gen_random_uuid()` |
| `name` | text | unique |
| `is_timed` | boolean | default `false`; timed exercises use seconds instead of reps |
| `created_at` | timestamptz | |

RLS: public read; insert restricted to admin via policy.

---

### `exercises`

Specific variants within a class (e.g. class=Flexão, variant=Diamante).

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `class_id` | uuid FK | → `exercise_classes.id` |
| `variant` | text | |
| `created_at` | timestamptz | |

Unique constraint: `(class_id, variant)`.
RLS: public read; insert restricted to admin.

---

### `routines`

Named workout plans created by the user.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `user_id` | uuid FK | → `auth.users.id` |
| `name` | text | |
| `is_circuit` | boolean | default `false`; `false` = Padrão (block by block), `true` = Circuito (one set of each block per round) |
| `inter_exercise_rest_seconds` | int | nullable; Padrão only — rest after a block's last set when another block follows |
| `round_rest_seconds` | int | nullable; Circuito only — rest between rounds |
| `circuit_rest_seconds` | int | nullable; Circuito only — shared rest between exercises within a round, used instead of each block's `rest_seconds` |
| `archived_at` | timestamptz | null = active; set to archive instead of deleting |
| `created_at` | timestamptz | |

---

### `routine_exercises`

The exercise blocks of a routine, stored as **one row per set** (since migration 012). All rows of a block share a `block_id`, which lets each set use a different variant of the same class. A bi-set block adds a second row per set (`superset_position = 1`) for the paired exercise.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `routine_id` | uuid FK | → `routines.id` |
| `block_id` | uuid | groups the rows of one block; NULL on legacy block-level rows |
| `set_number` | int | 1-based set within the block; NULL on legacy block-level rows |
| `superset_position` | smallint | default 0; `0` = main exercise, `1` = bi-set secondary, paired with the main row of the same `set_number` |
| `exercise_class_id` | uuid FK | → `exercise_classes.id`; the class of this row's exercise |
| `exercise_id` | uuid FK | → `exercises.id`; the variant for this set |
| `sets` | int | default 3; the block's set count, repeated on every row |
| `target_reps` | int | default 10; each side of a bi-set has its own |
| `target_seconds` | int | nullable; used when `exercise_classes.is_timed = true` |
| `rest_seconds` | int | nullable; rest after each set (after the pair, for a bi-set) |
| `display_order` | int | default 0; same on every row of a block |
| `deleted_at` | timestamptz | nullable; soft-delete — never hard-delete this table |

Play order is blocks by `display_order`, then `(set_number, superset_position)` within a block. Bi-sets are Padrão only.

**Important:** rows are soft-deleted by setting `deleted_at`. Active queries filter `.is('deleted_at', null)` and `.not('set_number', 'is', null)`, which skips the legacy block-level rows that migration 012 replaced. Soft-deleting preserves the FK from `workout_sets`, so exercise names remain visible in the calendar history.

---

### `routine_periods`

Optional session-count goal for a routine.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `routine_id` | uuid FK | → `routines.id` |
| `user_id` | uuid FK | → `auth.users.id` |
| `target_sessions` | int | target number of sessions to complete |
| `started_at` | timestamptz | |
| `completed_at` | timestamptz | null until the period is finished |
| `created_at` | timestamptz | |

---

### `workout_sessions`

A single training session linking a routine to a date.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `user_id` | uuid FK | → `auth.users.id` |
| `routine_id` | uuid FK | → `routines.id` |
| `date` | date | stored in UTC-3 (BRT); use `todayBRT()` when inserting |
| `completed_at` | timestamptz | null while in progress; set on "Finalizar treino" |
| `created_at` | timestamptz | |

---

### `workout_sets`

One row per set performed in a session.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `session_id` | uuid FK | → `workout_sessions.id` |
| `routine_exercise_id` | uuid FK nullable | → `routine_exercises.id` ON DELETE SET NULL |
| `set_number` | int | 1-based index within the exercise group |
| `target_reps` | int | snapshot of the target at session creation time |
| `actual_reps` | int | nullable; stores elapsed seconds for timed exercises |
| `weight_kg` | numeric | nullable; optional per-set weight |
| `completed` | boolean | default false |
| `started_at` | timestamptz | set when the user begins the set |
| `completed_at` | timestamptz | set when the set is marked done |
| `rest_ended_at` | timestamptz | set when the rest timer is dismissed |

`routine_exercise_id` is nullable and set to NULL on delete (not cascade) to preserve history if a `routine_exercise` row is removed. In practice `routine_exercises` are soft-deleted so this should not occur.

---

### `user_achievements`

Earned achievement badges for the user.

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | |
| `user_id` | uuid FK | → `auth.users.id` ON DELETE CASCADE |
| `achievement_key` | text | type identifier (e.g. `exercise_sessions_500`) — see `src/lib/achievements.ts` |
| `achievement_id` | text | unique instance ID; for exercise milestones: `<key>:<class_uuid>`; for global: same as key |
| `metadata` | jsonb | display data (e.g. `{ exercise_name: "Flexão", max_streak: "7" }`) |
| `earned_at` | timestamptz | default `now()` |
| `created_at` | timestamptz | |

Unique constraint: `(user_id, achievement_id)` — prevents duplicates on concurrent checks.

---

## Migrations

| File | Description |
|------|-------------|
| `001_initial_schema.sql` | Core tables: exercise_classes, exercises, routines, routine_exercises, workout_sessions, workout_sets. Seeds 10 exercise classes and 41 variants. |
| `002_add_auth.sql` | Adds `user_id` to routines and workout_sessions. Enables RLS on all tables with user-scoped policies. |
| `003_add_weight.sql` | Adds `weight_kg` (numeric, nullable) to workout_sets. |
| `004_routine_periods.sql` | Creates routine_periods table for session-count goals. |
| `005_exercise_admin.sql` | Adds `is_timed` to exercise_classes. Adds admin-only insert policies for exercise_classes and exercises. |
| `006_time_tracking.sql` | Adds `started_at`, `completed_at`, `rest_ended_at` to workout_sets. |
| `007_timed_exercises.sql` | Adds `target_seconds` and `rest_seconds` to routine_exercises. |
| `008_preserve_workout_history.sql` | Changes `routine_exercise_id` FK in workout_sets to ON DELETE SET NULL (was CASCADE). |
| `009_soft_delete_routine_exercises.sql` | Adds `deleted_at` (timestamptz, nullable) to routine_exercises. |
| `010_achievements.sql` | Creates user_achievements table with RLS. |
| `011_circuit_mode.sql` | Adds `is_circuit` (boolean, default false) to routines. |
| `012_per_set_variants.sql` | Restructures routine_exercises to one row per set: adds `set_number`, `block_id` and `exercise_class_id`. Backfills by expanding each block-level row into per-set rows (the old row's id becomes the `block_id`), re-points `workout_sets.routine_exercise_id` to the new rows, then soft-deletes the old rows. |
| `013_rest_timers.sql` | Adds `inter_exercise_rest_seconds`, `round_rest_seconds` and `circuit_rest_seconds` (int, nullable) to routines. |
| `014_bisets.sql` | Adds `superset_position` (smallint, default 0) to routine_exercises for bi-sets. |

---

## RLS Summary

| Table | Read | Write |
|-------|------|-------|
| `exercise_classes` | public | admin only |
| `exercises` | public | admin only |
| `routines` | own rows | own rows |
| `routine_exercises` | via routine ownership | via routine ownership |
| `routine_periods` | own rows | own rows |
| `workout_sessions` | own rows | own rows |
| `workout_sets` | via session ownership | via session ownership |
| `user_achievements` | own rows | own rows (insert only) |
