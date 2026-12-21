'use client'

import { useState, useEffect, useRef } from 'react'
import { Timer } from 'lucide-react'

// ── Audio ─────────────────────────────────────────────────────────────────────
let audioCtx: AudioContext | null = null

export function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  try {
    if (!audioCtx) audioCtx = new AudioContext()
    if (audioCtx.state === 'suspended') void audioCtx.resume()
    return audioCtx
  } catch {
    return null
  }
}

function playBeep() {
  const ctx = getAudioCtx()
  if (!ctx) return
  for (let i = 0; i < 3; i++) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.frequency.value = 880
    const t = ctx.currentTime + i * 0.35
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.8, t + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25)
    osc.start(t)
    osc.stop(t + 0.25)
  }
}

export function formatSeconds(s: number): string {
  const m = Math.floor(Math.abs(s) / 60)
  const sec = Math.abs(s) % 60
  if (m > 0) return `${m}:${String(sec).padStart(2, '0')}`
  return `${Math.abs(s)}s`
}

// Live countdown shown between a completed set and the next
export function RestTimer({
  restSeconds,
  startedAt,
  onEnd,
}: {
  restSeconds: number
  startedAt: Date
  onEnd: () => void
}) {
  const [elapsed, setElapsed] = useState(0)
  const hasBeepedRef = useRef(false)

  useEffect(() => {
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt.getTime()) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [startedAt])

  const remaining = restSeconds - elapsed

  useEffect(() => {
    if (remaining <= 0 && !hasBeepedRef.current) {
      hasBeepedRef.current = true
      playBeep()
    }
  }, [remaining])

  const overtime = remaining < 0

  return (
    <div className={[
      'flex items-center justify-between px-4 py-2.5 text-sm transition-colors',
      overtime
        ? 'bg-red-50 dark:bg-red-950/20 text-red-600 dark:text-red-400'
        : 'bg-muted/40 text-muted-foreground',
    ].join(' ')}>
      <div className="flex items-center gap-2">
        <Timer className="w-4 h-4 shrink-0" />
        <span>
          {overtime ? 'Além do tempo: +' : 'Descanso: '}
          <span className="font-mono font-semibold tabular-nums">{formatSeconds(remaining)}</span>
        </span>
      </div>
      <button
        onClick={onEnd}
        className="text-xs font-semibold px-3 py-1 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
      >
        Pronto
      </button>
    </div>
  )
}

// Live elapsed timer shown on an active (started) rep-based set
export function SetTimer({ startedAt }: { startedAt: Date }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt.getTime()) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [startedAt])

  return (
    <span className="text-xs font-mono text-primary tabular-nums">
      {formatSeconds(elapsed)}
    </span>
  )
}

// Countdown shown on an active timed set; goes red when overtime
export function TimedSetCountdown({ targetSeconds, startedAt }: { targetSeconds: number; startedAt: Date }) {
  const [elapsed, setElapsed] = useState(0)
  const hasBeepedRef = useRef(false)

  useEffect(() => {
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt.getTime()) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [startedAt])

  const remaining = targetSeconds - elapsed

  useEffect(() => {
    if (remaining <= 0 && !hasBeepedRef.current) {
      hasBeepedRef.current = true
      playBeep()
    }
  }, [remaining])

  const overtime = remaining < 0

  return (
    <span className={['font-mono font-semibold tabular-nums text-sm', overtime ? 'text-red-500' : 'text-primary'].join(' ')}>
      {overtime ? `+${formatSeconds(remaining)}` : formatSeconds(remaining)}
    </span>
  )
}
