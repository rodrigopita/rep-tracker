import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Trophy } from 'lucide-react'

export type Summary = {
  setsCompleted: number
  totalReps: number
  duration: string
  activeTime: string | null
}

export function SummaryDialog({ summary, onClose }: { summary: Summary | null; onClose: () => void }) {
  return (
    <Dialog open={summary !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-sm text-center">
        <DialogHeader>
          <div className="flex justify-center mb-2">
            <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center">
              <Trophy className="w-7 h-7 text-primary" />
            </div>
          </div>
          <DialogTitle className="text-2xl">Treino concluído!</DialogTitle>
        </DialogHeader>

        {summary && (
          <div className={['grid gap-3 mt-2', summary.activeTime ? 'grid-cols-2' : 'grid-cols-3'].join(' ')}>
            <div className="rounded-xl border bg-muted/40 px-3 py-4">
              <p className="text-2xl font-bold tabular-nums">{summary.setsCompleted}</p>
              <p className="text-xs text-muted-foreground mt-0.5">séries</p>
            </div>
            <div className="rounded-xl border bg-muted/40 px-3 py-4">
              <p className="text-2xl font-bold tabular-nums">{summary.totalReps}</p>
              <p className="text-xs text-muted-foreground mt-0.5">reps</p>
            </div>
            <div className="rounded-xl border bg-muted/40 px-3 py-4">
              <p className="text-2xl font-bold tabular-nums">{summary.duration}</p>
              <p className="text-xs text-muted-foreground mt-0.5">duração</p>
            </div>
            {summary.activeTime && (
              <div className="rounded-xl border bg-muted/40 px-3 py-4">
                <p className="text-2xl font-bold tabular-nums">{summary.activeTime}</p>
                <p className="text-xs text-muted-foreground mt-0.5">tempo ativo</p>
              </div>
            )}
          </div>
        )}

        <Button className="w-full mt-2" onClick={onClose}>
          Voltar ao início
        </Button>
      </DialogContent>
    </Dialog>
  )
}
