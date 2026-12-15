import { supabase } from '../lib/supabaseClient'
import type { Role } from '../lib/types'

export type InviteDelivery = 'email' | 'link'

export type InviteResult = { ok: true; link?: string } | { ok: false; error: string }

type InviteBody =
  | { action: 'invite'; email: string; fullName: string; role: Role; delivery: InviteDelivery }
  | { action: 'resend'; email: string; delivery: InviteDelivery }

/** Calls the server-side invite function (api/invite-member.ts) with the President's session. */
export async function callInviteApi(body: InviteBody): Promise<InviteResult> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return { ok: false, error: 'Your session has expired. Sign in again.' }
  try {
    const res = await fetch('/api/invite-member', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    const payload = (await res.json().catch(() => ({}))) as { error?: string; link?: string }
    if (!res.ok) return { ok: false, error: payload.error ?? `Invite failed (HTTP ${res.status}).` }
    return { ok: true, link: payload.link }
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' }
  }
}
