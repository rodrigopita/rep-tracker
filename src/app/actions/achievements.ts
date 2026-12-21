'use server'

import { supabaseServer } from '@/lib/supabase-server'
import { ACHIEVEMENT_DEFS, type AchievementDef } from '@/lib/achievements'
import { newlyEarnedAchievements, type ClassSet } from '@/lib/domain/achievements'

export type UnlockedAchievement = AchievementDef & {
  metadata: Record<string, string>
}

export async function checkAndUnlockAchievements(): Promise<UnlockedAchievement[]> {
  const db = await supabaseServer()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return []

  // Already earned achievement_ids
  const { data: existing } = await db
    .from('user_achievements')
    .select('achievement_id')
    .eq('user_id', user.id)
  const earnedIds = new Set((existing ?? []).map((a: { achievement_id: string }) => a.achievement_id))

  // ── Exercise session milestones ──────────────────────────────────────────
  // workout_sets → routine_exercises → exercises → exercise_classes
  const { data: classSessions } = await db
    .from('workout_sets')
    .select(`
      session_id,
      routine_exercises!inner(
        exercises!inner(
          exercise_classes!inner(id, name)
        )
      )
    `)
    .eq('completed', true)
    .not('routine_exercise_id', 'is', null)

  // ── First routine period completed ───────────────────────────────────────
  const { data: periods } = await db
    .from('routine_periods')
    .select('id')
    .eq('user_id', user.id)
    .not('completed_at', 'is', null)
    .limit(1)

  // ── Weight logged on 10 sets ─────────────────────────────────────────────
  const { count: weightCount } = await db
    .from('workout_sets')
    .select('id', { count: 'exact', head: true })
    .not('weight_kg', 'is', null)
    .eq('completed', true)

  // ── Session dates, for the best-ever streak ─────────────────────────────────────────────
  const { data: sessionDates } = await db
    .from('workout_sessions')
    .select('date')
    .eq('user_id', user.id)
    .not('completed_at', 'is', null)
    .order('date', { ascending: true })

  // ── Compute ──────────────────────────────────────────────────────────────
  const sets: ClassSet[] = (classSessions ?? []).flatMap((row) => {
    const re = row.routine_exercises as unknown as {
      exercises: { exercise_classes: { id: string; name: string } }
    }
    const cls = re?.exercises?.exercise_classes
    return cls ? [{ session_id: row.session_id, class_id: cls.id, class_name: cls.name }] : []
  })

  const newCandidates = newlyEarnedAchievements(
    {
      sets,
      hasCompletedPeriod: (periods?.length ?? 0) > 0,
      weightedSetCount: weightCount ?? 0,
      sessionDates: (sessionDates ?? []).map((s: { date: string }) => s.date),
    },
    earnedIds,
  )

  // ── Insert newly earned achievements ─────────────────────────────────────
  if (newCandidates.length > 0) {
    await db.from('user_achievements').insert(
      newCandidates.map((c) => ({
        user_id: user.id,
        achievement_key: c.achievement_key,
        achievement_id: c.achievement_id,
        metadata: c.metadata,
      }))
    )
  }

  return newCandidates.map((c) => ({
    ...ACHIEVEMENT_DEFS[c.achievement_key],
    metadata: c.metadata,
  }))
}
