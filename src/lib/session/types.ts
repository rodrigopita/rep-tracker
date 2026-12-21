export type SessionUser = {
  userId: string
  email: string | null
  displayName: string | null
  isAdmin: boolean
}

/** Where the signed-in user comes from. */
export type SessionProvider = () => Promise<SessionUser | null>
