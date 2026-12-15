import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { initialAuthLink, supabase } from '../lib/supabaseClient'
import { APP_ROLES, type AppRole } from '../lib/types'

interface AuthUser {
  id: string
  email: string
  name: string
  role: AppRole
}

interface AuthState {
  user: AuthUser | null
  loading: boolean
  isAdmin: boolean
  signIn: (email: string, password: string) => Promise<string | null>
  /** True after arriving from an invite or password-reset link: the user must choose a password. */
  needsPassword: boolean
  /** Error carried by an expired or invalid email link, shown on the sign-in screen. */
  linkError: string | null
  setPassword: (password: string) => Promise<string | null>
  resetPassword: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
  refreshRole: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)
const NEEDS_PASSWORD_KEY = 'acf.needsPassword'

export function useAuth(): AuthState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

// Fail closed: anything unexpected (no profile, read error) means no access.
function roleFrom(raw: unknown): AppRole {
  return APP_ROLES.includes(raw as AppRole) ? (raw as AppRole) : 'Pending'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  // Kept in sessionStorage so a reload on the set-password screen does not skip it.
  const [needsPassword, setNeedsPasswordState] = useState(
    initialAuthLink.type !== null || sessionStorage.getItem(NEEDS_PASSWORD_KEY) === '1',
  )
  const setNeedsPassword = useCallback((v: boolean) => {
    if (v) sessionStorage.setItem(NEEDS_PASSWORD_KEY, '1')
    else sessionStorage.removeItem(NEEDS_PASSWORD_KEY)
    setNeedsPasswordState(v)
  }, [])
  useEffect(() => {
    if (initialAuthLink.type) sessionStorage.setItem(NEEDS_PASSWORD_KEY, '1')
  }, [])

  const loadProfile = useCallback(async (uid: string, email: string, metaName: string) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('full_name, role')
      .eq('id', uid)
      .maybeSingle()
    if (error) console.error('Failed to load profile', error.message)
    return {
      id: uid,
      email,
      name: data?.full_name || metaName || email.split('@')[0],
      role: roleFrom(data?.role),
    } satisfies AuthUser
  }, [])

  useEffect(() => {
    let cancelled = false
    const init = async () => {
      const { data } = await supabase.auth.getSession()
      const u = data.session?.user
      if (u && !cancelled) {
        setUser(await loadProfile(u.id, u.email ?? '', String(u.user_metadata?.name ?? '')))
      }
      if (!cancelled) setLoading(false)
    }
    void init()

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setNeedsPassword(true)
      void (async () => {
        const u = session?.user
        if (u) {
          setUser(await loadProfile(u.id, u.email ?? '', String(u.user_metadata?.name ?? '')))
        } else {
          setUser(null)
        }
      })()
    })
    return () => {
      cancelled = true
      void sub.subscription.unsubscribe()
    }
  }, [loadProfile, setNeedsPassword])

  const signIn = async (email: string, password: string): Promise<string | null> => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) {
      return error.message === 'Invalid login credentials'
        ? 'Wrong email or password. Please try again.'
        : error.message
    }
    if (data.user) setUser(await loadProfile(data.user.id, data.user.email ?? '', String(data.user.user_metadata?.name ?? '')))
    return null
  }

  const setPassword = async (password: string): Promise<string | null> => {
    if (password.length < 8) return 'Use at least 8 characters.'
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      if (error.message.toLowerCase().includes('different from the old')) {
        return 'Choose a password different from your old one.'
      }
      return error.message
    }
    setNeedsPassword(false)
    return null
  }

  const resetPassword = async (email: string): Promise<string | null> => {
    const redirectTo = `${window.location.origin}/`
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })
    if (error) {
      if (error.message.toLowerCase().includes('rate limit'))
        return 'Too many attempts. Please wait a minute and try again.'
      return error.message
    }
    return null
  }

  const signOut = async () => {
    await supabase.auth.signOut()
    setNeedsPassword(false)
    setUser(null)
  }

  const refreshRole = async () => {
    if (!user) return
    setUser(await loadProfile(user.id, user.email, user.name))
  }

  return (
    <Ctx.Provider value={{ user, loading, isAdmin: user?.role === 'President', needsPassword, linkError: initialAuthLink.error, setPassword, signIn, resetPassword, signOut, refreshRole }}>
      {children}
    </Ctx.Provider>
  )
}
