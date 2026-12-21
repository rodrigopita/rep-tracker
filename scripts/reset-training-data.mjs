// Deletes ADMIN_USER_ID's training history. Needs the owner connection.
import { main, resetTrainingData } from './lib/destructive.mjs'

await main('db:reset', resetTrainingData)
