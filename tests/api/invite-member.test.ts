import { describe, expect, it, vi, type Mock } from 'vitest'
import { createHandler, friendlyAuthError, parseRequest, type InviteDeps } from '../../api/invite-member.ts'

const TOKEN = 'caller-token'

type Mocked<T> = { [K in keyof T]: T[K] extends (...a: infer A) => infer R ? Mock<(...a: A) => R> : T[K] }

function fakeDeps(overrides: Partial<Mocked<InviteDeps>> = {}): Mocked<InviteDeps> {
  return {
    verifyCaller: vi.fn(async (t: string) => (t === TOKEN ? 'president-id' : null)),
    callerRpc: vi.fn(async () => ({ data: null as unknown, error: null })),
    sendInviteEmail: vi.fn(async () => null),
    createInviteLink: vi.fn(async () => ({ link: 'https://x.supabase.co/auth/v1/verify?type=invite&token=t' })),
    appUrl: vi.fn(() => 'https://app.example/'),
    log: vi.fn(),
    ...overrides,
  } as Mocked<InviteDeps>
}

function post(body: unknown, token: string | null = TOKEN): Request {
  return new Request('https://app.example/api/invite-member', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const invite = { action: 'invite', email: ' New@Example.com ', fullName: 'Nita', role: 'Treasurer', delivery: 'email' }

describe('parseRequest', () => {
  it('normalises a valid invite', () => {
    expect(parseRequest(invite)).toEqual({
      action: 'invite', email: 'new@example.com', fullName: 'Nita', role: 'Treasurer', delivery: 'email',
    })
  })
  it.each([
    [{ ...invite, email: 'nope' }, 'valid email'],
    [{ ...invite, fullName: ' ' }, 'full name'],
    [{ ...invite, role: 'Pending' }, 'committee role'],
    [{ ...invite, role: 'Admin' }, 'committee role'],
    [{ ...invite, delivery: 'sms' }, 'delivery'],
    [{ ...invite, action: 'delete' }, 'action'],
    [null, 'JSON object'],
  ])('rejects %j', (body, msg) => {
    expect(parseRequest(body)).toContain(msg)
  })
})

describe('invite-member handler', () => {
  it('rejects non-POST and missing token', async () => {
    const h = createHandler(fakeDeps())
    expect((await h(new Request('https://app.example/api/invite-member'))).status).toBe(405)
    expect((await h(post(invite, null))).status).toBe(401)
  })

  it('rejects an invalid session before touching the database', async () => {
    const deps = fakeDeps()
    const res = await createHandler(deps)(post(invite, 'forged'))
    expect(res.status).toBe(401)
    expect(deps.callerRpc).not.toHaveBeenCalled()
    expect(deps.sendInviteEmail).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON', async () => {
    expect((await createHandler(fakeDeps())(post('{oops'))).status).toBe(400)
  })

  it('records the invitation as the caller, then sends the email', async () => {
    const deps = fakeDeps()
    const res = await createHandler(deps)(post(invite))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, delivery: 'email' })
    expect(deps.callerRpc).toHaveBeenCalledWith(TOKEN, 'create_member_invitation', {
      p_email: 'new@example.com', p_full_name: 'Nita', p_role: 'Treasurer',
    })
    expect(deps.sendInviteEmail).toHaveBeenCalledWith('new@example.com', 'Nita', 'https://app.example/')
    expect(deps.callerRpc.mock.invocationCallOrder[0]).toBeLessThan(deps.sendInviteEmail.mock.invocationCallOrder[0])
  })

  it('does not create a user when the database refuses (not President)', async () => {
    const deps = fakeDeps({
      callerRpc: vi.fn(async () => ({ data: null as unknown, error: { message: 'This action requires the President role', code: '42501' } })),
    })
    const res = await createHandler(deps)(post(invite))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/President/)
    expect(deps.sendInviteEmail).not.toHaveBeenCalled()
  })

  it('maps an existing member to 409', async () => {
    const deps = fakeDeps({
      callerRpc: vi.fn(async () => ({ data: null as unknown, error: { message: 'already has an account', code: '23505' } })),
    })
    expect((await createHandler(deps)(post(invite))).status).toBe(409)
  })

  it('returns a shareable link in link mode and sends no email', async () => {
    const deps = fakeDeps()
    const res = await createHandler(deps)(post({ ...invite, delivery: 'link' }))
    expect(res.status).toBe(200)
    expect((await res.json()).link).toContain('type=invite')
    expect(deps.sendInviteEmail).not.toHaveBeenCalled()
  })

  it('lets Supabase use its Site URL when APP_URL is not set, never the caller origin', async () => {
    const deps = fakeDeps({ appUrl: vi.fn(() => undefined) })
    const req = new Request('https://acf-protected-team-url.vercel.app/api/invite-member', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(invite),
    })
    expect((await createHandler(deps)(req)).status).toBe(200)
    expect(deps.sendInviteEmail).toHaveBeenCalledWith('new@example.com', 'Nita', undefined)
  })

  it('cancels the invitation when sending fails', async () => {
    const deps = fakeDeps({ sendInviteEmail: vi.fn(async () => 'Email address not authorized') })
    const res = await createHandler(deps)(post(invite))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/custom SMTP/)
    expect(deps.callerRpc).toHaveBeenLastCalledWith(TOKEN, 'cancel_member_invitation', { p_email: 'new@example.com' })
  })

  it('resends only to members who have never signed in', async () => {
    const rows = [
      { email: 'new@example.com', last_sign_in_at: null },
      { email: 'old@example.com', last_sign_in_at: '2026-12-01T00:00:00Z' },
    ]
    const deps = fakeDeps({ callerRpc: vi.fn(async () => ({ data: rows as unknown, error: null })) })
    const h = createHandler(deps)

    const ok = await h(post({ action: 'resend', email: 'NEW@example.com', delivery: 'link' }))
    expect(ok.status).toBe(200)
    expect((await ok.json()).link).toBeTruthy()
    expect(deps.callerRpc).toHaveBeenCalledWith(TOKEN, 'list_members')

    expect((await h(post({ action: 'resend', email: 'old@example.com' }))).status).toBe(409)
    expect((await h(post({ action: 'resend', email: 'ghost@example.com' }))).status).toBe(404)
    expect(deps.sendInviteEmail).not.toHaveBeenCalled()
  })
})

describe('friendlyAuthError', () => {
  it('explains the default-mailer restriction', () => {
    expect(friendlyAuthError('Email address not authorized')).toMatch(/SMTP/)
    expect(friendlyAuthError('email rate limit exceeded')).toMatch(/Too many/)
    expect(friendlyAuthError('something else')).toBe('something else')
  })
})
