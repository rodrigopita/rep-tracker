// `npm run test:e2e`: a throwaway Postgres in Docker, migrated and seeded, then a production
// build and Playwright against it. Arguments go to `playwright test`.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { connect, DEV_USER, seed } from './lib/e2e-db.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const IMAGE = 'postgres:17-alpine'
const container = `rep-e2e-${process.pid}-${randomBytes(4).toString('hex')}`
const password = randomBytes(16).toString('hex')

// Nothing that points at a database, a project or a sign-in comes from the outside.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(DATABASE_URL|PG|DEV_AUTH|VERCEL|NEXT_PUBLIC_|SUPABASE_|ADMIN_USER_ID|IMPORT_)/.test(key),
  ),
)
for (const key of Object.keys(process.env)) if (key.startsWith('PG')) delete process.env[key]

function docker(...args) {
  const { status, stdout, stderr, error } = spawnSync('docker', args, { encoding: 'utf8' })
  if (error || status !== 0) throw new Error(`docker ${args[0]}: ${error?.message ?? stderr.trim()}`)
  return stdout.trim()
}

let started = false
let child = null
let interrupted = false

function removeContainer() {
  if (!started) return
  started = false
  spawnSync('docker', ['rm', '--force', '--volumes', container], { stdio: 'ignore' })
}
process.on('exit', removeContainer)

// Children run in their own process group, so Ctrl-C reaches them only through here.
// SIGINT lets Playwright stop its servers; the group is killed if it does not end.
const signalChild = (signal) => {
  try {
    if (child) process.kill(-child.pid, signal)
  } catch {
    // already gone
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    // Ctrl-C can arrive twice, from the terminal and from npm; a second one would cut
    // Playwright's cleanup short.
    if (interrupted) return
    interrupted = true
    if (!child) process.exit(130)
    signalChild('SIGINT')
    setTimeout(() => signalChild('SIGKILL'), 10_000).unref()
  })
}

function run(command, args, extraEnv) {
  return new Promise((resolve, reject) => {
    child = spawn(command, args, {
      cwd: ROOT,
      env: { ...env, ...extraEnv },
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: true,
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      child = null
      if (interrupted) process.exit(130)
      resolve(code ?? 1)
    })
  })
}

async function mustRun(command, args, extraEnv) {
  const code = await run(command, args, extraEnv)
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} failed (${code})`)
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

/** The port is published on 127.0.0.1, which only makes sense with a local Docker. */
function assertLocalDocker() {
  const host =
    process.env.DOCKER_HOST || docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}')
  if (!/^(unix|npipe):|^tcp:\/\/(127\.0\.0\.1|localhost)[:/]/.test(host)) {
    throw new Error(`E2E refuses a Docker daemon that is not local (${host})`)
  }
}

// The image restarts the server once while it initializes, and only the final one listens on TCP.
async function waitForDatabase(url) {
  const deadline = Date.now() + 60_000
  for (;;) {
    try {
      return await connect(url)
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
}

async function main() {
  assertLocalDocker()
  started = true
  docker(
    'run', '--detach', '--rm', '--name', container,
    '--env', `POSTGRES_PASSWORD=${password}`,
    '--publish', '127.0.0.1::5432',
    IMAGE,
  )
  const port = docker('port', container, '5432/tcp').split(':').pop()
  const ownerUrl = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
  const appUrl = `postgres://rep_app:${password}@127.0.0.1:${port}/postgres`

  const client = await waitForDatabase(ownerUrl)
  try {
    await mustRun(process.execPath, ['scripts/db-migrate.mjs'], { DATABASE_URL_UNPOOLED: ownerUrl })
    await client.query(`alter role rep_app login password '${password}'`)
    await seed(client)
  } finally {
    await client.end()
  }

  const appEnv = {
    // Stops Next from loading .env files, which could add what was left out above.
    __NEXT_PROCESSED_ENV: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'dummy-anon-key',
    DATABASE_URL: appUrl,
    ADMIN_USER_ID: '',
    DEV_AUTH: '1',
    DEV_AUTH_E2E: '1',
    DEV_AUTH_USER_ID: DEV_USER.id,
    DEV_AUTH_EMAIL: DEV_USER.email,
    DEV_AUTH_NAME: DEV_USER.name,
    DEV_AUTH_ADMIN: '0',
  }
  await mustRun('npx', ['next', 'build'], appEnv)

  return run('npx', ['playwright', 'test', ...process.argv.slice(2)], {
    ...appEnv,
    E2E_DATABASE_URL: ownerUrl,
    E2E_PORT: String(await freePort()),
    E2E_GOOGLE_PORT: String(await freePort()),
  })
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`test:e2e: ${error.message}`)
  process.exitCode = 1
} finally {
  removeContainer()
}
