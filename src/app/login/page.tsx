import { devAuthEnabled } from '@/lib/session/dev-auth'
import LoginClient from './LoginClient'

// DEV_AUTH is read at request time, not frozen into the build.
export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return <LoginClient devAuth={devAuthEnabled()} />
}
