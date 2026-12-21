'use server'

import { getSessionUser } from '@/lib/session'
import * as awards from '@/lib/services/achievement-awards'

export async function checkAndUnlockAchievements() {
  return awards.checkAndUnlockAchievements(await getSessionUser())
}
