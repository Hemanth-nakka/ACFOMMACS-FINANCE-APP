import { createClient } from '@supabase/supabase-js'

const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ??
  (import.meta.env as Record<string, string | undefined>).SUPABASE_URL ??
  ''
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ??
  (import.meta.env as Record<string, string | undefined>).SUPABASE_ANON_KEY ??
  ''

/**
 * What the email/shared link that opened this page was for. Read before the
 * client is created, because the client consumes and clears the URL hash.
 * Invite and recovery links sign the user in without a password, so the app
 * must ask them to set one.
 */
export interface AuthLinkState {
  type: 'invite' | 'recovery' | null
  error: string | null
}

function readAuthLink(): AuthLinkState {
  if (typeof window === 'undefined') return { type: null, error: null }
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const type = params.get('type')
  const code = params.get('error_code')
  const error = params.get('error_description') || params.get('error')
  return {
    type: type === 'invite' || type === 'recovery' ? type : null,
    error: error
      ? code === 'otp_expired'
        ? 'That link has expired or was already used. Ask the President to send a new invite, or use “Forgot password?”.'
        : error.replace(/\+/g, ' ')
      : null,
  }
}

export const initialAuthLink = readAuthLink()

if (initialAuthLink.error && typeof window !== 'undefined') {
  // Do not leave the error in the address bar for the next reload.
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)
