// Compares IMPORT_SOURCE_URL and IMPORT_TARGET_URL table by table. Read-only on both
// sides. Exits 1 on any difference.
import { checkParity, main, READ_ONLY_SNAPSHOT, withDatabases } from './lib/import-db.mjs'
import { Refusal } from './lib/import-guards.mjs'

await main('db:parity', async () => {
  await withDatabases({ targetBegin: READ_ONLY_SNAPSHOT }, async ({ source, target }) => {
    const different = await checkParity(source, target)
    if (different.length) {
      throw new Refusal(
        `${different.join(', ')} differ. The source is live and may have changed since the ` +
          'import: if the app was used since then, import again. Otherwise the copy is wrong',
      )
    }
    console.log('parity ok')
  })
})
