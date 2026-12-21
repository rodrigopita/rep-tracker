// Run by hand: npm run test:import (needs Docker). Builds a fake Supabase source and a
// migrated target in one throwaway Postgres 17, then runs the real commands against them.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import pg from 'pg'

const root = fileURLToPath(new URL('..', import.meta.url))
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const PASSWORD = 'pw-must-not-print'
const ADMIN = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const EMPTY = '33333333-3333-4333-8333-333333333333'
const NOT_EMPTY_TABLES = [
  'app_users', 'exercise_classes', 'exercises', 'routines', 'routine_exercises',
  'routine_periods', 'user_achievements', 'workout_sessions', 'workout_sets',
]

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const started = Date.now()
const container = docker(
  'run', '-d', '--rm', '-p', '127.0.0.1::5432', '-e', `POSTGRES_PASSWORD=${PASSWORD}`,
  'postgres:17-alpine',
)
const stop = () => {
  try {
    docker('stop', '-t', '0', container)
  } catch {
    // Already gone.
  }
}
process.on('SIGINT', () => {
  stop()
  process.exit(130)
})

try {
  const port = docker('port', container, '5432/tcp').split('\n')[0].split(':').pop()
  const urlFor = (database, host = '127.0.0.1', user = 'postgres') =>
    `postgres://${user}:${PASSWORD}@${host}:${port}/${database}`

  const connect = async (database) => {
    for (let attempt = 0; ; attempt++) {
      const client = new pg.Client({ connectionString: urlFor(database) })
      try {
        await client.connect()
        return client
      } catch (error) {
        await client.end().catch(() => {})
        if (attempt > 100) throw error
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
  }

  const node = async (script, args, env) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(
        process.execPath,
        [`scripts/${script}`, ...args],
        { cwd: root, env: { PATH: process.env.PATH, ...env } },
      )
      return { code: 0, out: stdout + stderr }
    } catch (error) {
      return { code: error.code, out: error.stdout + error.stderr }
    }
  }

  const admin = await connect('postgres')
  await admin.query('create database source')
  await admin.query('create database target')
  // Defaults that would change the text of values if the tool did not pin its settings.
  await admin.query("alter database source set timezone = 'America/Sao_Paulo'")
  await admin.query("alter database source set datestyle = 'SQL, DMY'")
  await admin.query("alter database target set timezone = 'Asia/Kolkata'")
  await admin.query("alter database target set datestyle = 'German'")

  const source = await connect('source')
  const baseline = await readFile(`${root}db/migrations/20261221000000_baseline.sql`, 'utf8')
  await source.query(baseline.split('-- Down Migration')[0])
  await source.query(`
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    alter table routines add foreign key (user_id) references auth.users (id);
    alter table routine_periods add foreign key (user_id) references auth.users (id);
    alter table workout_sessions add foreign key (user_id) references auth.users (id);
    alter table user_achievements add foreign key (user_id) references auth.users (id);
    alter table routines enable row level security;

    insert into auth.users values
      ('${ADMIN}', 'Rodrigo.Admin@Example.com', '{"full_name": "José d''Ávila \\"Zé\\""}'),
      ('${OTHER}', 'other.person@example.com', '{"full_name": "", "name": null}'),
      ('${EMPTY}', 'empty@example.com', '{"name": "Nobody"}');

    insert into exercise_classes (id, name, created_at, is_timed) values
      ('${id(1)}', 'Flexão "diamante" d''água \\ {x}', '2026-01-02 03:04:05.123456+00', false),
      ('${id(2)}', E'Prancha\\nisométrica 💪', '1999-12-31 23:59:59.999999-03', true);
    insert into exercises (id, class_id, variant) values
      ('${id(3)}', '${id(1)}', 'Arqueiro, NULL'),
      ('${id(4)}', '${id(2)}', '');
    insert into routines (id, name, user_id, archived_at, round_rest_seconds) values
      ('${id(5)}', 'Treino A', '${ADMIN}', null, 90),
      ('${id(6)}', 'Legada', null, '2026-03-01 00:00:00.000001+00', null),
      ('${id(7)}', 'Do outro', '${OTHER}', null, null);
    insert into routine_exercises
      (id, routine_id, exercise_id, set_number, block_id, exercise_class_id, deleted_at) values
      ('${id(8)}', '${id(5)}', '${id(3)}', 1, '${id(99)}', '${id(1)}', null),
      ('${id(9)}', '${id(6)}', '${id(4)}', null, null, null, '2026-02-02 02:02:02.000002+00');
    insert into routine_periods (id, routine_id, user_id, target_sessions) values
      ('${id(10)}', '${id(5)}', '${ADMIN}', 12);
    insert into user_achievements (id, user_id, achievement_key, achievement_id, metadata) values
      ('${id(11)}', '${ADMIN}', 'streak', 'streak_3',
       '{"z": 1.500, "a": [null, "é \\"q\\"", 12345678901234567890.000100], "": {}}');
    insert into workout_sessions (id, routine_id, date, completed_at, user_id) values
      ('${id(12)}', '${id(5)}', '2026-12-31', '2026-12-31 23:59:59.999999+00', '${ADMIN}'),
      ('${id(13)}', '${id(6)}', '2025-01-01', null, null);
    insert into workout_sets
      (id, session_id, routine_exercise_id, set_number, target_reps, actual_reps, weight_kg) values
      ('${id(14)}', '${id(12)}', '${id(8)}', 1, 10, 8, 12.500),
      ('${id(15)}', '${id(12)}', null, 2, 10, null, 0.1000000000000000000001),
      ('${id(16)}', '${id(13)}', '${id(9)}', 1, 5, 5, null);
    -- More than one insert batch.
    insert into workout_sets (session_id, set_number, target_reps, completed, completed_at)
      select '${id(12)}', n, 10, true, timestamptz '2026-06-01' + n * interval '1.000001 second'
      from generate_series(3, 1300) n;
  `)

  const target = await connect('target')
  const env = {
    IMPORT_SOURCE_URL: urlFor('source'),
    IMPORT_TARGET_URL: urlFor('target', 'localhost'),
    ADMIN_USER_ID: ADMIN,
  }
  const run = async (script, args = [], extra = {}) => {
    const result = await node(script, args, { ...env, ...extra })
    assert.ok(!result.out.includes(PASSWORD), `credentials printed:\n${result.out}`)
    return result
  }
  const expect = async (code, pattern, ...call) => {
    const result = await run(...call)
    assert.equal(result.code, code, result.out)
    assert.match(result.out, pattern)
    return result
  }
  const rowsInTarget = async () => {
    const sum = NOT_EMPTY_TABLES.map((table) => `(select count(*) from ${table})`).join(' + ')
    return (await target.query(`select (${sum})::text as n`)).rows[0].n
  }
  const step = (name) => console.log(`ok  ${name}`)

  await expect(1, /target lacks migrations/, 'db-import.mjs')
  const migrated = await node('db-migrate.mjs', [], { DATABASE_URL_UNPOOLED: urlFor('target') })
  assert.equal(migrated.code, 0, migrated.out)
  step('refuses a target without the migrations')

  await expect(1, /same database/, 'db-import.mjs', [], { IMPORT_TARGET_URL: urlFor('source', 'localhost') })
  await expect(1, /refusing to write to Supabase/, 'db-import.mjs', [], {
    IMPORT_TARGET_URL: `postgres://u:${PASSWORD}@db.x.supabase.co/postgres`,
  })
  await expect(1, /cannot connect to the source/, 'db-import.mjs', [], {
    IMPORT_SOURCE_URL: urlFor('source', '127.0.0.1', 'nobody'),
  })
  step('refuses the same database under another host name, Supabase, and a bad login')

  await source.query(`create role limited login password '${PASSWORD}';
    grant usage on schema public, auth to limited;
    grant select on all tables in schema public to limited;
    grant select on auth.users to limited`)
  await expect(1, /row-level security/, 'db-import.mjs', [], {
    IMPORT_SOURCE_URL: urlFor('source', '127.0.0.1', 'limited'),
  })
  step('fails, instead of copying less, when policies would hide source rows')

  await source.query('alter table routines add column surprise text')
  await expect(1, /source table routines has unexpected columns surprise/, 'db-import.mjs')
  await source.query('alter table routines drop column surprise')
  await target.query('alter table routines add column surprise text')
  await expect(1, /target table routines has unexpected columns surprise/, 'db-import.mjs')
  await target.query('alter table routines drop column surprise')
  step('refuses a column on one side only')

  await target.query(`
    create function fail() returns trigger language plpgsql as
      $$ begin raise exception 'forced failure'; end $$;
    create trigger fail before insert on workout_sets for each row
      when (new.set_number = 900) execute function fail()`)
  await expect(1, /forced failure/, 'db-import.mjs')
  assert.equal(await rowsInTarget(), '0')
  step('a failure midway leaves the target empty')

  await target.query(`drop trigger fail on workout_sets;
    create function tamper() returns trigger language plpgsql as
      $$ begin new.completed_at := new.completed_at + interval '1 microsecond'; return new; end $$;
    create trigger tamper before insert on workout_sessions for each row execute function tamper()`)
  await expect(1, /parity failed for workout_sessions[^]*Rolled back/, 'db-import.mjs')
  assert.equal(await rowsInTarget(), '0')
  await target.query('drop trigger tamper on workout_sessions')
  step('a parity mismatch inside the import rolls it back')

  await expect(0, /import committed/, 'db-import.mjs')
  await expect(0, /parity ok/, 'db-parity.mjs')
  step('imports and passes parity')

  const { rows: users } = await target.query(
    'select id::text, email, display_name, is_admin, auth_user_id from app_users order by id',
  )
  assert.deepEqual(users, [
    { id: ADMIN, email: 'rodrigo.admin@example.com', display_name: 'José d\'Ávila "Zé"', is_admin: true, auth_user_id: ADMIN },
    { id: OTHER, email: 'other.person@example.com', display_name: 'other.person', is_admin: false, auth_user_id: OTHER },
  ])
  // Checked without the tool's own reader.
  const exact = `select
    (select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') from exercise_classes where id = '${id(1)}') as created,
    (select weight_kg::text from workout_sets where id = '${id(14)}') as scale,
    (select weight_kg::text from workout_sets where id = '${id(15)}') as tiny,
    (select metadata::text from user_achievements) as metadata,
    (select count(*)::text from routines where user_id is null) as legacy`
  const [copied] = (await target.query(exact)).rows
  assert.deepEqual(copied, (await source.query(exact)).rows[0])
  assert.equal(copied.created, '2026-01-02 03:04:05.123456')
  assert.equal(copied.scale, '12.500')
  assert.equal(copied.legacy, '1')
  step('seeds the two owners and keeps values exactly')

  await expect(1, /not empty/, 'db-import.mjs')
  await expect(1, /needs --confirm-host/, 'db-import.mjs', ['--wipe-target'])
  await expect(1, /needs --confirm-host/, 'db-import.mjs', ['--wipe-target', '--confirm-host', 'wrong'])
  await expect(0, /import committed/, 'db-import.mjs', ['--wipe-target', '--confirm-host', 'localhost'])
  step('wipes only with the confirmed host')

  await target.query(`update workout_sets set weight_kg = 12.50 where id = '${id(14)}'`)
  await expect(1, /DIFFERENT[^]*workout_sets differ\. The source is live/, 'db-parity.mjs')
  step('parity fails on one changed value, even only its scale')

  await Promise.all([admin.end(), source.end(), target.end()])
  console.log(`passed in ${((Date.now() - started) / 1000).toFixed(1)}s`)
} finally {
  stop()
}
