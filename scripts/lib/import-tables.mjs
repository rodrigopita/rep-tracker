// The eight training tables in foreign-key order. The column lists are fixed on purpose:
// copy and parity both refuse a database whose columns differ from them.
// import-guards.test.mjs keeps them in step with db/migrations.
export const TABLES = [
  { name: 'exercise_classes', columns: ['id', 'name', 'created_at', 'is_timed'] },
  { name: 'exercises', columns: ['id', 'class_id', 'variant', 'created_at'] },
  {
    name: 'routines',
    columns: [
      'id', 'name', 'created_at', 'user_id', 'archived_at', 'is_circuit',
      'inter_exercise_rest_seconds', 'round_rest_seconds', 'circuit_rest_seconds',
    ],
  },
  {
    name: 'routine_exercises',
    columns: [
      'id', 'routine_id', 'exercise_id', 'sets', 'target_reps', 'display_order',
      'rest_seconds', 'target_seconds', 'deleted_at', 'set_number', 'block_id',
      'exercise_class_id', 'superset_position',
    ],
  },
  {
    name: 'routine_periods',
    columns: [
      'id', 'routine_id', 'user_id', 'target_sessions', 'started_at', 'completed_at',
      'created_at',
    ],
  },
  {
    name: 'user_achievements',
    columns: ['id', 'user_id', 'achievement_key', 'achievement_id', 'metadata', 'earned_at'],
  },
  {
    name: 'workout_sessions',
    columns: ['id', 'routine_id', 'date', 'completed_at', 'created_at', 'user_id'],
  },
  {
    name: 'workout_sets',
    columns: [
      'id', 'session_id', 'routine_exercise_id', 'set_number', 'target_reps',
      'actual_reps', 'completed', 'completed_at', 'weight_kg', 'started_at',
      'rest_ended_at',
    ],
  },
]
