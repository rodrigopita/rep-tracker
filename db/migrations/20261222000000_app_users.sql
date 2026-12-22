-- Up Migration

create table app_users (
  id uuid default gen_random_uuid() not null,
  email text not null,
  display_name text not null,
  is_admin boolean default false not null,
  auth_user_id text,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint app_users_pkey primary key (id),
  constraint app_users_email_key unique (email),
  constraint app_users_email_lowercase_check check (email = lower(email)),
  constraint app_users_auth_user_id_key unique (auth_user_id)
);

alter table routines add constraint routines_user_id_fkey
  foreign key (user_id) references app_users (id) on delete cascade;
alter table routine_periods add constraint routine_periods_user_id_fkey
  foreign key (user_id) references app_users (id) on delete cascade;
alter table workout_sessions add constraint workout_sessions_user_id_fkey
  foreign key (user_id) references app_users (id) on delete cascade;
alter table user_achievements add constraint user_achievements_user_id_fkey
  foreign key (user_id) references app_users (id) on delete cascade;

-- Down Migration

alter table routines drop constraint routines_user_id_fkey;
alter table routine_periods drop constraint routine_periods_user_id_fkey;
alter table workout_sessions drop constraint workout_sessions_user_id_fkey;
alter table user_achievements drop constraint user_achievements_user_id_fkey;
drop table app_users;
