import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '../lib/supabaseClient'
import type { Role } from '../lib/types'

interface AuthUser {
  id: string
  email: string
  name: string
  role: Role
}

interface AuthState {
  user: AuthUser | null
  loading: boolean
  isAdmin: boolean
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (email: string, password: string, name: string, role: Role) => Promise<string | null>
  resetPassword: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
  refreshRole: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

const ROLES: Role[] = ['Estate Manager', 'Secretary', 'President', 'Treasurer']

function roleFrom(raw: unknown): Role {
  return ROLES.includes(raw as Role) ? (raw as Role) : 'Estate Manager'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)

  const loadProfile = useCallback(async (uid: string, email: string, metaName: string) => {
    const { data } = await supabase
      .from('profiles')
      .select('full_name, role')
      .eq('id', uid)
      .maybeSingle()
    return {
      id: uid,
      email,
      name: data?.full_name || metaName || email.split('@')[0],
      role: roleFrom(data?.role ?? 'Estate Manager'),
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

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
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
  }, [loadProfile])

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

  const signUp = async (
    email: string,
    password: string,
    name: string,
    role: Role,
  ): Promise<string | null> => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { name, role } },
    })
    if (error) {
      const msg = error.message
      if (msg.includes('already registered')) return 'An account with this email already exists. Please sign in.'
      if (msg.includes('at least 6')) return 'Password must be at least 6 characters.'
      if (msg.toLowerCase().includes('confirm')) return 'Account created! Please confirm via the email we sent, then sign in.'
      return msg
    }
    if (data.user && data.session) {
      setUser(await loadProfile(data.user.id, data.user.email ?? '', name))
    } else if (data.user) {
      return 'Account created! Please confirm via the email we sent, then sign in.'
    }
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
    setUser(null)
  }

  const refreshRole = async () => {
    if (!user) return
    setUser(await loadProfile(user.id, user.email, user.name))
  }

  return (
    <Ctx.Provider value={{ user, loading, isAdmin: user?.role === 'President', signIn, signUp, resetPassword, signOut, refreshRole }}>
      {children}
    </Ctx.Provider>
  )
}
