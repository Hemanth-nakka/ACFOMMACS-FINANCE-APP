// POST /api/invite-member  (Vercel Function, Node.js runtime)
//
// Lets the President onboard a committee member. The service role key never
// leaves the server. Authorisation lives in the database: the invitation is
// recorded by calling `create_member_invitation` WITH THE CALLER'S OWN TOKEN,
// which raises unless the caller is a President. Only after that succeeds does
// this function use the service role to create the auth user.
//
// Body (JSON):
//   { action: 'invite', email, fullName, role, delivery: 'email' | 'link' }
//   { action: 'resend', email, delivery: 'email' | 'link' }   // not signed in yet
//
// delivery 'email' sends Supabase's invite email (needs custom SMTP in
// production). delivery 'link' returns a one-time sign-in link for the
// President to share (for example on WhatsApp) and sends no email.
//
// Env: SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_ANON_KEY (or
// VITE_SUPABASE_ANON_KEY), SUPABASE_SERVICE_ROLE_KEY, optional APP_URL
// (otherwise invite links land on the Supabase Auth Site URL).

import { createClient } from '@supabase/supabase-js'

export const COMMITTEE_ROLES = ['Estate Manager', 'Secretary', 'President', 'Treasurer'] as const
type CommitteeRole = (typeof COMMITTEE_ROLES)[number]
type Delivery = 'email' | 'link'

export type InviteRequest =
  | { action: 'invite'; email: string; fullName: string; role: CommitteeRole; delivery: Delivery }
  | { action: 'resend'; email: string; delivery: Delivery }

interface RpcResult<T> {
  data: T | null
  error: { message: string; code?: string } | null
}

interface MemberRow {
  email: string
  last_sign_in_at: string | null
}

/** Everything that talks to Supabase, so the handler can be tested without it. */
export interface InviteDeps {
  /** Validates the caller's access token; returns their user id or null. */
  verifyCaller(token: string): Promise<string | null>
  /** Calls a Postgres function as the caller (RLS and role checks apply). */
  callerRpc(token: string, fn: string, args?: Record<string, unknown>): Promise<RpcResult<unknown>>
  /** Service-role operations. Each returns an error message or null. */
  sendInviteEmail(email: string, name: string, redirectTo: string | undefined): Promise<string | null>
  createInviteLink(email: string, name: string, redirectTo: string | undefined): Promise<{ link?: string; error?: string }>
  /**
   * Where the invite link lands. undefined = let Supabase use its Site URL.
   * Never derived from the request: the President may be on a protected
   * deployment URL (Vercel login wall) that invitees cannot open.
   */
  appUrl(): string | undefined
  log(level: 'info' | 'error', msg: string, extra?: Record<string, unknown>): void
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function parseRequest(body: unknown): InviteRequest | string {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object.'
  const b = body as Record<string, unknown>
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : ''
  if (!EMAIL_RE.test(email) || email.length > 254) return 'Enter a valid email address.'
  const delivery = b.delivery ?? 'email'
  if (delivery !== 'email' && delivery !== 'link') return "delivery must be 'email' or 'link'."

  if (b.action === 'invite') {
    const fullName = typeof b.fullName === 'string' ? b.fullName.trim() : ''
    if (!fullName) return 'Enter the member’s full name.'
    if (fullName.length > 120) return 'Name is too long (120 characters max).'
    if (!COMMITTEE_ROLES.includes(b.role as CommitteeRole)) return 'Choose a committee role.'
    return { action: 'invite', email, fullName, role: b.role as CommitteeRole, delivery }
  }
  if (b.action === 'resend') return { action: 'resend', email, delivery }
  return "action must be 'invite' or 'resend'."
}

function statusForDbError(code: string | undefined): number {
  if (code === '42501') return 403 // role check failed
  if (code === '23505') return 409 // already a member
  if (code === '22023') return 400 // validation
  return 500
}

export function createHandler(deps: InviteDeps) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json(405, { error: 'Use POST.' })

    const auth = request.headers.get('authorization') ?? ''
    const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : ''
    if (!token) return json(401, { error: 'Sign in again and retry.' })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return json(400, { error: 'Request body must be JSON.' })
    }
    const req = parseRequest(body)
    if (typeof req === 'string') return json(400, { error: req })

    const callerId = await deps.verifyCaller(token)
    if (!callerId) return json(401, { error: 'Your session has expired. Sign in again.' })

    const redirectTo = deps.appUrl()

    if (req.action === 'invite') {
      // 1. Record the invitation as the caller. The database enforces President-only.
      const rec = await deps.callerRpc(token, 'create_member_invitation', {
        p_email: req.email,
        p_full_name: req.fullName,
        p_role: req.role,
      })
      if (rec.error) {
        return json(statusForDbError(rec.error.code), { error: rec.error.message })
      }

      // 2. Create the auth user (the trigger gives them the invited role).
      const sent = await deliver(deps, req.delivery, req.email, req.fullName, redirectTo)
      const failure = sent.error
      const link = sent.link

      if (failure) {
        // Do not leave an unused invitation behind that someone could sign up against.
        const undo = await deps.callerRpc(token, 'cancel_member_invitation', { p_email: req.email })
        if (undo.error) deps.log('error', 'cancel after failed invite also failed', { error: undo.error.message })
        deps.log('error', 'invite failed', { callerId, delivery: req.delivery, error: failure })
        return json(502, { error: friendlyAuthError(failure) })
      }

      deps.log('info', 'member invited', { callerId, delivery: req.delivery, role: req.role })
      return json(200, { ok: true, delivery: req.delivery, ...(link ? { link } : {}) })
    }

    // resend: only for an existing member who has never signed in.
    const members = await deps.callerRpc(token, 'list_members')
    if (members.error) return json(statusForDbError(members.error.code), { error: members.error.message })
    const member = ((members.data ?? []) as MemberRow[]).find((m) => m.email.toLowerCase() === req.email)
    if (!member) return json(404, { error: 'No member with that email. Send a new invitation instead.' })
    if (member.last_sign_in_at) {
      return json(409, { error: 'This member has already signed in. They can use “Forgot password?” on the sign-in page.' })
    }

    // Supabase re-issues an invite for a user who has not confirmed yet.
    const sent = await deliver(deps, req.delivery, req.email, '', redirectTo)
    if (sent.error) {
      deps.log('error', 'resend failed', { callerId, delivery: req.delivery, error: sent.error })
      return json(502, { error: friendlyAuthError(sent.error) })
    }
    deps.log('info', 'invite resent', { callerId, delivery: req.delivery })
    return json(200, { ok: true, delivery: req.delivery, ...(sent.link ? { link: sent.link } : {}) })
  }
}

async function deliver(
  deps: InviteDeps,
  delivery: Delivery,
  email: string,
  name: string,
  redirectTo: string | undefined,
): Promise<{ link?: string; error?: string }> {
  if (delivery === 'email') {
    const error = await deps.sendInviteEmail(email, name, redirectTo)
    return error ? { error } : {}
  }
  const res = await deps.createInviteLink(email, name, redirectTo)
  if (res.error) return { error: res.error }
  return res.link ? { link: res.link } : { error: 'No link was returned.' }
}

export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase()
  if (m.includes('not authorized') || m.includes('error sending') || m.includes('smtp')) {
    return 'Supabase could not send the email. Its built-in mailer only delivers to the Supabase team, so set up custom SMTP, or use “Copy invite link” instead.'
  }
  if (m.includes('rate limit')) return 'Too many emails sent recently. Wait a while, or use “Copy invite link” instead.'
  if (m.includes('already been registered') || m.includes('already registered')) {
    return 'That email already has an account. Change their role in the member list instead.'
  }
  return message
}

// ---------------------------------------------------------------------------
// Production wiring
// ---------------------------------------------------------------------------

function env(...names: string[]): string {
  for (const n of names) {
    const v = process.env[n]?.trim()
    if (v) return v
  }
  return ''
}

function productionDeps(): InviteDeps | string {
  const url = env('SUPABASE_URL', 'VITE_SUPABASE_URL')
  const anonKey = env('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY')
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceKey) {
    return 'Invitations are not configured on this deployment (SUPABASE_SERVICE_ROLE_KEY is missing).'
  }
  const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  const admin = createClient(url, serviceKey, noSession)

  return {
    async verifyCaller(token) {
      const { data, error } = await admin.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },
    async callerRpc(token, fn, args) {
      const asCaller = createClient(url, anonKey, {
        ...noSession,
        global: { headers: { Authorization: `Bearer ${token}` } },
      })
      const { data, error } = await asCaller.rpc(fn, args)
      return { data: (data ?? null) as unknown, error: error ? { message: error.message, code: error.code } : null }
    },
    async sendInviteEmail(email, name, redirectTo) {
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { ...(name ? { data: { name } } : {}), ...(redirectTo ? { redirectTo } : {}) })
      return error ? error.message : null
    },
    async createInviteLink(email, name, redirectTo) {
      const { data, error } = await admin.auth.admin.generateLink({
        type: 'invite',
        email,
        options: { ...(name ? { data: { name } } : {}), ...(redirectTo ? { redirectTo } : {}) },
      })
      return error ? { error: error.message } : { link: data.properties?.action_link }
    },
    appUrl() {
      const url = env('APP_URL')
      return url ? `${url.replace(/\/+$/, '')}/` : undefined
    },
    log(level, msg, extra) {
      const line = JSON.stringify({ fn: 'invite-member', msg, ...extra })
      if (level === 'error') console.error(line)
      else console.info(line)
    },
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    const deps = productionDeps()
    if (typeof deps === 'string') {
      console.error(JSON.stringify({ fn: 'invite-member', msg: deps }))
      return json(503, { error: deps })
    }
    try {
      return await createHandler(deps)(request)
    } catch (err) {
      console.error(JSON.stringify({ fn: 'invite-member', msg: 'unhandled', error: String(err) }))
      return json(500, { error: 'Something went wrong. Please try again.' })
    }
  },
}
