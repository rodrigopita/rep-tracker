import { toast } from 'sonner'
import type { ErrorCode } from './result'

const DESCRIPTIONS: Record<ErrorCode, string> = {
  unauthenticated: 'Sua sessão expirou. Entre novamente.',
  forbidden: 'Você não tem permissão para isso.',
  not_found: 'Esse item não existe mais. Atualize a página.',
  conflict: 'Já existe um item com esse nome.',
  invalid: 'Confira os dados informados.',
  unavailable: 'Não foi possível conectar ao servidor.',
}

/** The error toast for a failed action. "Tentar de novo" shows when a retry can help. */
export function toastFailure(
  title: string,
  code: ErrorCode,
  { retry, conflict }: { retry: () => void; conflict?: string },
) {
  toast.error(title, {
    description: code === 'conflict' && conflict ? conflict : DESCRIPTIONS[code],
    action: code === 'unavailable' ? { label: 'Tentar de novo', onClick: retry } : undefined,
  })
}
