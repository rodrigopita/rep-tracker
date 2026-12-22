// The throwaway database of `npm run test:e2e`: seed data and per-test reset. Connects as
// the owner, and only ever to this machine.
import pg from 'pg'

export const DEV_USER = {
  id: 'e2e00000-0000-4000-8000-000000000001',
  email: 'dev@example.com',
  name: 'Ana Dev',
}

/** Someone else, whose data the signed-in user must never see. */
export const OTHER = {
  id: 'e2e00000-0000-4000-8000-000000000002',
  email: 'bia@example.com',
  name: 'Bia',
  routineId: 'e2e00000-0000-4000-8000-000000000010',
  routineName: 'Treino da Bia',
  finishedSessionId: 'e2e00000-0000-4000-8000-000000000020',
  openSessionId: 'e2e00000-0000-4000-8000-000000000021',
}

const LIBRARY = {
  Flexão: ['Tradicional', 'Diamante'],
  Agachamento: ['Livre', 'Búlgaro'],
  Remada: ['Australiana'],
}

/** Throws unless pg would connect to this machine, counting ?host= and PGHOST. */
export function assertLocalDatabase(url) {
  if (!url) throw new Error('No E2E database URL')
  const { host } = new pg.Client({ connectionString: url })
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`E2E refuses a database that is not local (host: ${host})`)
  }
}

export async function connect(url) {
  assertLocalDatabase(url)
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  return client
}

/** A standard routine with one block per variant, of `sets` sets each. */
export async function insertRoutine(client, { id, userId, name, variants, sets = 2 }) {
  await client.query('insert into routines (id, user_id, name) values ($1, $2, $3)', [id, userId, name])
  for (const [order, variant] of variants.entries()) {
    await client.query(
      `insert into routine_exercises
         (routine_id, exercise_id, exercise_class_id, sets, set_number, display_order, block_id)
       select $1, e.id, e.class_id, $2::int, n, $3, block.id
       from exercises e, generate_series(1, $2::int) n, (select gen_random_uuid() as id) block
       where e.variant = $4`,
      [id, sets, order, variant],
    )
  }
}

export async function seed(client) {
  for (const [name, variants] of Object.entries(LIBRARY)) {
    await client.query(
      `with c as (insert into exercise_classes (name) values ($1) returning id)
       insert into exercises (class_id, variant) select c.id, v from c, unnest($2::text[]) v`,
      [name, variants],
    )
  }
  for (const user of [DEV_USER, OTHER]) {
    await client.query(
      'insert into app_users (id, email, display_name) values ($1, $2, $3)',
      [user.id, user.email, user.name],
    )
  }

  // The other user has a finished workout today, an open one and a running period.
  await insertRoutine(client, {
    id: OTHER.routineId,
    userId: OTHER.id,
    name: OTHER.routineName,
    variants: ['Australiana'],
  })
  await client.query(
    'insert into routine_periods (routine_id, user_id, target_sessions) values ($1, $2, 10)',
    [OTHER.routineId, OTHER.id],
  )
  await client.query(
    `insert into workout_sessions (id, routine_id, user_id, date, completed_at)
     select v.id, $1, $2, (now() at time zone 'America/Sao_Paulo')::date, v.done
     from (values ($3::uuid, now()), ($4::uuid, null)) v (id, done)`,
    [OTHER.routineId, OTHER.id, OTHER.finishedSessionId, OTHER.openSessionId],
  )
  await client.query(
    `insert into workout_sets
       (session_id, routine_exercise_id, set_number, target_reps, actual_reps, completed, completed_at)
     select s.id, re.id, re.set_number, re.target_reps, 10, true, now()
     from workout_sessions s join routine_exercises re on re.routine_id = s.routine_id
     where s.id = $1`,
    [OTHER.finishedSessionId],
  )
}

/** Empties what a test can create for the signed-in user. The rest cascades. */
export async function resetDevUser(client) {
  await client.query('delete from user_achievements where user_id = $1', [DEV_USER.id])
  await client.query('delete from routines where user_id = $1', [DEV_USER.id])
}
