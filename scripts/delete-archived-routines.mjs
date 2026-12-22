// Deletes ADMIN_USER_ID's archived routines and everything under them. Needs the owner connection.
import { deleteArchivedRoutines, main } from './lib/destructive.mjs'

await main('db:delete-archived', deleteArchivedRoutines)
