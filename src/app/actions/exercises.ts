'use server'

import { getSessionUser } from '@/lib/session'
import * as exercises from '@/lib/services/exercises'

// Thin wrappers: the user comes from the session, the service validates the rest.

export async function createClass(input: exercises.NewClass) {
  return exercises.createClass(await getSessionUser(), input)
}

export async function createVariant(input: exercises.NewVariant) {
  return exercises.createVariant(await getSessionUser(), input)
}

export async function deleteClass(classId: string) {
  return exercises.deleteClass(await getSessionUser(), classId)
}

export async function deleteVariant(exerciseId: string) {
  return exercises.deleteVariant(await getSessionUser(), exerciseId)
}
