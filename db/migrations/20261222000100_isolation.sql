-- Up Migration

-- The role the app connects as. Login and password are set by hand, never here.
-- Create it through this migration: roles made in the Neon console bypass RLS.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'rep_app') then
    create role rep_app nologin nobypassrls;
  end if;
  if exists (select 1 from pg_roles where rolname = 'rep_app' and (rolbypassrls or rolsuper)) then
    raise exception 'role rep_app must not bypass row level security';
  end if;
end
$$;

create schema app;

-- The signed-in user of the current transaction, or null. A setting made with
-- set_config(..., true) reads as '' afterwards, hence the nullif.
create function app.current_user_id() returns uuid
  language sql stable
  return nullif(current_setting('app.user_id', true), '')::uuid;

-- Sign-in has to find the user before app.user_id is known. Runs as the table
-- owner, so it is not subject to the policies.
create function app.find_user_by_auth_id(p_auth_user_id text)
  returns setof public.app_users
  language sql stable security definer
  set search_path = pg_catalog, pg_temp
as $$
  select * from public.app_users where auth_user_id = p_auth_user_id
$$;

revoke all on function app.current_user_id() from public;
revoke all on function app.find_user_by_auth_id(text) from public;
grant usage on schema app, public to rep_app;
grant execute on function app.current_user_id() to rep_app;
grant execute on function app.find_user_by_auth_id(text) to rep_app;

-- Only what the app does. Cascades from a delete need no grant of their own.
grant select on app_users to rep_app;
grant select, insert, update, delete on exercise_classes, exercises, workout_sessions to rep_app;
grant select, insert, update on routines, routine_exercises, routine_periods, workout_sets to rep_app;
grant select, insert on user_achievements to rep_app;

alter table app_users enable row level security;
alter table exercise_classes enable row level security;
alter table exercises enable row level security;
alter table routines enable row level security;
alter table routine_exercises enable row level security;
alter table routine_periods enable row level security;
alter table workout_sessions enable row level security;
alter table workout_sets enable row level security;
alter table user_achievements enable row level security;

-- Foreign key checks ignore row level security, so every "with check" also proves
-- that the parent row belongs to the user. Outer columns are qualified on purpose:
-- a bare name would resolve to the table inside the subquery.

create policy app_users_select on app_users for select to rep_app
  using (id = app.current_user_id());

create policy exercise_classes_select on exercise_classes for select to rep_app
  using (app.current_user_id() is not null);
create policy exercise_classes_admin on exercise_classes to rep_app
  using (exists (select 1 from app_users u where u.id = app.current_user_id() and u.is_admin))
  with check (exists (select 1 from app_users u where u.id = app.current_user_id() and u.is_admin));

create policy exercises_select on exercises for select to rep_app
  using (app.current_user_id() is not null);
create policy exercises_admin on exercises to rep_app
  using (exists (select 1 from app_users u where u.id = app.current_user_id() and u.is_admin))
  with check (exists (select 1 from app_users u where u.id = app.current_user_id() and u.is_admin));

create policy routines_owner on routines to rep_app
  using (user_id = app.current_user_id())
  with check (user_id = app.current_user_id());

create policy routine_exercises_owner on routine_exercises to rep_app
  using (exists (
    select 1 from routines r
    where r.id = routine_exercises.routine_id and r.user_id = app.current_user_id()
  ))
  with check (exists (
    select 1 from routines r
    where r.id = routine_exercises.routine_id and r.user_id = app.current_user_id()
  ));

create policy routine_periods_owner on routine_periods to rep_app
  using (user_id = app.current_user_id())
  with check (
    user_id = app.current_user_id()
    and exists (
      select 1 from routines r
      where r.id = routine_periods.routine_id and r.user_id = app.current_user_id()
    )
  );

create policy workout_sessions_owner on workout_sessions to rep_app
  using (user_id = app.current_user_id())
  with check (
    user_id = app.current_user_id()
    and exists (
      select 1 from routines r
      where r.id = workout_sessions.routine_id and r.user_id = app.current_user_id()
    )
  );

create policy workout_sets_owner on workout_sets to rep_app
  using (exists (
    select 1 from workout_sessions s
    where s.id = workout_sets.session_id and s.user_id = app.current_user_id()
  ))
  with check (
    exists (
      select 1 from workout_sessions s
      where s.id = workout_sets.session_id and s.user_id = app.current_user_id()
    )
    and (
      workout_sets.routine_exercise_id is null
      or exists (
        select 1 from routine_exercises re
        join routines r on r.id = re.routine_id
        where re.id = workout_sets.routine_exercise_id and r.user_id = app.current_user_id()
      )
    )
  );

create policy user_achievements_select on user_achievements for select to rep_app
  using (user_id = app.current_user_id());
create policy user_achievements_insert on user_achievements for insert to rep_app
  with check (user_id = app.current_user_id());

-- Down Migration

-- The role stays: it belongs to the cluster, not to this database.
drop schema app cascade;
revoke all on app_users, exercise_classes, exercises, routines, routine_exercises,
  routine_periods, workout_sessions, workout_sets, user_achievements from rep_app;
revoke usage on schema public from rep_app;
alter table app_users disable row level security;
alter table exercise_classes disable row level security;
alter table exercises disable row level security;
alter table routines disable row level security;
alter table routine_exercises disable row level security;
alter table routine_periods disable row level security;
alter table workout_sessions disable row level security;
alter table workout_sets disable row level security;
alter table user_achievements disable row level security;
