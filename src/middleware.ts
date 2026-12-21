import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { DEV_AUTH_COOKIE, devAuthEnabled } from '@/lib/session/dev-auth'

function redirectFor(request: NextRequest, signedIn: boolean) {
  const isLoginPage = request.nextUrl.pathname.startsWith('/login')
  const isAuthCallback = request.nextUrl.pathname.startsWith('/auth/')

  if (!signedIn && !isLoginPage && !isAuthCallback) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (signedIn && isLoginPage) {
    return NextResponse.redirect(new URL('/', request.url))
  }

  return null
}

export async function middleware(request: NextRequest) {
  if (devAuthEnabled()) {
    return redirectFor(request, request.cookies.has(DEV_AUTH_COOKIE)) ?? NextResponse.next({ request })
  }

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Refresh session — required on every request
  const {
    data: { user },
  } = await supabase.auth.getUser()

  return redirectFor(request, !!user) ?? response
}

// manifest.json must stay public: browsers fetch it without cookies, so an auth
// redirect would hand them the login page and the app would install with no icon.
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
