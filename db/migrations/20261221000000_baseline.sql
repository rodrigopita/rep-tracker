-- Up Migration

-- The production public schema as of 2026-12-21, without Supabase policies, grants,
-- row level security and the four auth.users foreign keys.

create table exercise_classes (
  id uuid default gen_random_uuid() not null,
  name text not null,
  created_at timestamptz default now() not null,
  is_timed boolean default false not null,
  constraint exercise_classes_pkey primary key (id),
  constraint exercise_classes_name_key unique (name)
);

create table exercises (
  id uuid default gen_random_uuid() not null,
  class_id uuid not null,
  variant text not null,
  created_at timestamptz default now() not null,
  constraint exercises_pkey primary key (id),
  constraint exercises_class_id_variant_key unique (class_id, variant),
  constraint exercises_class_id_fkey foreign key (class_id)
    references exercise_classes (id) on delete cascade
);

create table routines (
  id uuid default gen_random_uuid() not null,
  name text not null,
  created_at timestamptz default now() not null,
  user_id uuid,
  archived_at timestamptz,
  is_circuit boolean default false not null,
  inter_exercise_rest_seconds integer,
  round_rest_seconds integer,
  circuit_rest_seconds integer,
  constraint routines_pkey primary key (id)
);

create table routine_exercises (
  id uuid default gen_random_uuid() not null,
  routine_id uuid not null,
  exercise_id uuid not null,
  sets integer default 3 not null,
  target_reps integer default 10 not null,
  display_order integer default 0 not null,
  rest_seconds integer,
  target_seconds integer,
  deleted_at timestamptz,
  set_number integer,
  block_id uuid,
  exercise_class_id uuid,
  superset_position smallint default 0 not null,
  constraint routine_exercises_pkey primary key (id),
  constraint routine_exercises_exercise_class_id_fkey foreign key (exercise_class_id)
    references exercise_classes (id),
  constraint routine_exercises_exercise_id_fkey foreign key (exercise_id)
    references exercises (id) on delete cascade,
  constraint routine_exercises_routine_id_fkey foreign key (routine_id)
    references routines (id) on delete cascade
);

create table routine_periods (
  id uuid default gen_random_uuid() not null,
  routine_id uuid not null,
  user_id uuid not null,
  target_sessions integer not null,
  started_at timestamptz default now() not null,
  completed_at timestamptz,
  created_at timestamptz default now() not null,
  constraint routine_periods_target_sessions_check check (target_sessions > 0),
  constraint routine_periods_pkey primary key (id),
  constraint routine_periods_routine_id_fkey foreign key (routine_id)
    references routines (id) on delete cascade
);

create table user_achievements (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  achievement_key text not null,
  achievement_id text not null,
  metadata jsonb default '{}'::jsonb not null,
  earned_at timestamptz default now() not null,
  constraint user_achievements_pkey primary key (id),
  constraint user_achievements_user_id_achievement_id_key unique (user_id, achievement_id)
);

create table workout_sessions (
  id uuid default gen_random_uuid() not null,
  routine_id uuid not null,
  date date default current_date not null,
  completed_at timestamptz,
  created_at timestamptz default now() not null,
  user_id uuid,
  constraint workout_sessions_pkey primary key (id),
  constraint workout_sessions_routine_id_fkey foreign key (routine_id)
    references routines (id) on delete cascade
);

create table workout_sets (
  id uuid default gen_random_uuid() not null,
  session_id uuid not null,
  routine_exercise_id uuid,
  set_number integer not null,
  target_reps integer not null,
  actual_reps integer,
  completed boolean default false not null,
  completed_at timestamptz,
  weight_kg numeric,
  started_at timestamptz,
  rest_ended_at timestamptz,
  constraint workout_sets_weight_kg_check check (weight_kg > 0::numeric),
  constraint workout_sets_pkey primary key (id),
  constraint workout_sets_routine_exercise_id_fkey foreign key (routine_exercise_id)
    references routine_exercises (id) on delete set null,
  constraint workout_sets_session_id_fkey foreign key (session_id)
    references workout_sessions (id) on delete cascade
);

-- Down Migration

drop table workout_sets, workout_sessions, user_achievements, routine_periods,
  routine_exercises, routines, exercises, exercise_classes;
