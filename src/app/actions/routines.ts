'use server'

import { getSessionUser } from '@/lib/session'
import * as routines from '@/lib/services/routines'

// Thin wrappers: the user comes from the session, the service validates the rest.

export async function saveRoutine(draft: routines.RoutineDraft) {
  return routines.saveRoutine(await getSessionUser(), draft)
}

export async function setRoutineArchived(routineId: string, archived: boolean) {
  return routines.setRoutineArchived(await getSessionUser(), routineId, archived)
}
