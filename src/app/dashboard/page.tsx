import { supabaseServer } from '@/lib/supabase-server'
import DashboardClient from '@/components/DashboardClient'
import type { ExerciseWithClass, WorkoutSession, WorkoutSet } from '@/lib/types'
import { exerciseLabel } from '@/lib/types'
import {
  averageActiveMin,
  averageDurationMin,
  mostTrainedExerciseId,
  periodCompletedCount,
  topClasses,
  weeklyBuckets,
} from '@/lib/domain/stats'
import { computeCurrentStreak } from '@/lib/domain/streak'
import type { UserAchievement } from '@/lib/achievements'

function formatMin(min: number): string {
  if (min < 60) return `${min}min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m > 0 ? `${h}h ${m}min` : `${h}h`
}

export default async function DashboardPage() {
  const db = await supabaseServer()

  const [
    { data: exercisesData },
    { data: sessionsData },
    { data: allSetsData },
    { data: activePeriodData },
    { data: achievementsData },
  ] = await Promise.all([
    db.from('exercises').select('*, exercise_classes(*)').order('exercise_classes(name)'),
    db.from('workout_sessions').select('*').not('completed_at', 'is', null).order('date'),
    db.from('workout_sets').select('*, routine_exercises(exercise_id)').eq('completed', true).not('completed_at', 'is', null),
    db.from('routine_periods')
      .select('*, routines(id, name)')
      .is('completed_at', null)
      .order('created_at', { ascending: false })
      .limit(1),
    db.from('user_achievements').select('*').order('earned_at', { ascending: false }),
  ])

  const exercises = (exercisesData ?? []) as ExerciseWithClass[]
  const completedSessions: WorkoutSession[] = sessionsData ?? []
  const completedSets: (WorkoutSet & { routine_exercises: { exercise_id: string } })[] = allSetsData ?? []

  // Compute
  const trainedSets = completedSets.map((s) => ({ exercise_id: s.routine_exercises?.exercise_id ?? null }))

  const avgDurationMin = averageDurationMin(completedSessions, completedSets)
  const avgActiveMin = averageActiveMin(completedSets)
  const timeStats = avgDurationMin !== null
    ? { avgDuration: formatMin(avgDurationMin), avgActive: avgActiveMin !== null ? formatMin(avgActiveMin) : null }
    : null

  const mostTrainedId = mostTrainedExerciseId(trainedSets)
  const mostTrainedEx = exercises.find((e) => e.id === mostTrainedId)
  const mostTrained = mostTrainedEx ? exerciseLabel(mostTrainedEx) : '—'

  // Streak
  const sessionDatesUniq = [...new Set(completedSessions.map((s) => s.date))]
  const streak = computeCurrentStreak(sessionDatesUniq)

  // Active routine period progress
  const activePeriod = (activePeriodData as unknown as ({ routine_id: string; target_sessions: number; started_at: string; routines: { name: string } }[]))?.[0] ?? null
  const periodProgress = activePeriod
    ? {
        routineName: activePeriod.routines.name,
        completed: periodCompletedCount(completedSessions, activePeriod),
        target: activePeriod.target_sessions,
      }
    : null

  // Workouts per week — last 12 weeks (Sun–Sat)
  const weeklyData = weeklyBuckets(completedSessions).map(({ weekStart, count }) => ({
    week: new Date(weekStart + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
    count,
  }))

  // Top 6 exercise classes by completed set count
  const topExercises = topClasses(trainedSets, exercises).map(({ class_id, count }) => ({
    label: exercises.find((e) => e.class_id === class_id)?.exercise_classes?.name ?? '—',
    count,
  }))

  const achievements = (achievementsData ?? []) as UserAchievement[]

  return (
    <DashboardClient
      sessions={completedSessions}
      summary={{ totalSessions: completedSessions.length, mostTrained, streak }}
      periodProgress={periodProgress}
      weeklyData={weeklyData}
      topExercises={topExercises}
      timeStats={timeStats}
      achievements={achievements}
    />
  )
}
