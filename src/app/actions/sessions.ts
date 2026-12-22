'use server'

import { getSessionUser } from '@/lib/session'
import * as sessions from '@/lib/services/sessions'

// Thin wrappers: the user comes from the session, the service validates the rest.

export async function getStartPlan(routineId: string) {
  return sessions.getStartPlan(await getSessionUser(), routineId)
}

export async function startSession(input: sessions.StartSessionInput) {
  return sessions.startSession(await getSessionUser(), input)
}

export async function saveSet(input: sessions.SaveSetInput) {
  return sessions.saveSet(await getSessionUser(), input)
}

export async function finishSession(input: sessions.FinishSessionInput) {
  return sessions.finishSession(await getSessionUser(), input)
}
