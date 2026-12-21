-- Up Migration

-- The library is shared but routines are private: row level security hides other users'
-- rows from the service's "is it used?" check, so the database has to refuse the delete.
alter table routine_exercises drop constraint routine_exercises_exercise_id_fkey;
alter table routine_exercises add constraint routine_exercises_exercise_id_fkey
  foreign key (exercise_id) references exercises (id) on delete restrict;

-- Down Migration

alter table routine_exercises drop constraint routine_exercises_exercise_id_fkey;
alter table routine_exercises add constraint routine_exercises_exercise_id_fkey
  foreign key (exercise_id) references exercises (id) on delete cascade;
