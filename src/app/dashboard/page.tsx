import DashboardClient from '@/components/DashboardClient'
import { readDashboard } from '@/lib/services/reads/dashboard'
import { getSessionUser } from '@/lib/session'
import {
  averageActiveMin,
  averageDurationMin,
  mostTrainedExerciseId,
  periodCompletedCount,
  topClasses,
  weeklyBuckets,
} from '@/lib/domain/stats'
import { computeCurrentStreak } from '@/lib/domain/streak'

function formatMin(min: number): string {
  if (min < 60) return `${min}min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m > 0 ? `${h}h ${m}min` : `${h}h`
}

export default async function DashboardPage() {
  const read = await readDashboard(await getSessionUser())
  // Shows error.tsx. Signed-out visitors never get here: the middleware redirects them.
  if (!read.ok) throw new Error(`Dashboard: ${read.code}`)
  const { sessions: completedSessions, sets: completedSets, exercises, period, achievements } = read.data

  // Compute
  const avgDurationMin = averageDurationMin(completedSessions, completedSets)
  const avgActiveMin = averageActiveMin(completedSets)
  const timeStats = avgDurationMin !== null
    ? { avgDuration: formatMin(avgDurationMin), avgActive: avgActiveMin !== null ? formatMin(avgActiveMin) : null }
    : null

  const mostTrainedId = mostTrainedExerciseId(completedSets)
  const mostTrainedEx = exercises.find((e) => e.id === mostTrainedId)
  const mostTrained = mostTrainedEx ? `${mostTrainedEx.class_name} — ${mostTrainedEx.variant}` : '—'

  // Streak
  const sessionDatesUniq = [...new Set(completedSessions.map((s) => s.date))]
  const streak = computeCurrentStreak(sessionDatesUniq)

  // Active routine period progress
  const periodProgress = period
    ? {
        routineName: period.routine_name,
        completed: periodCompletedCount(completedSessions, period),
        target: period.target_sessions,
      }
    : null

  // Workouts per week — last 12 weeks (Sun–Sat)
  const weeklyData = weeklyBuckets(completedSessions).map(({ weekStart, count }) => ({
    week: new Date(weekStart + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
    count,
  }))

  // Top 6 exercise classes by completed set count
  const topExercises = topClasses(completedSets, exercises).map(({ class_id, count }) => ({
    label: exercises.find((e) => e.class_id === class_id)?.class_name ?? '—',
    count,
  }))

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
