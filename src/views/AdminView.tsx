import { useCallback, useEffect, useState } from 'react'
import { Users, Loader2, ShieldCheck, RefreshCw, Mail, Link2, Copy, UserPlus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabaseClient'
import { APP_ROLES, COMMITTEE_ROLES, type AppRole, type Role } from '../lib/types'
import { callInviteApi, type InviteDelivery } from '../services/memberInvites'
import { formatDate } from '../lib/format'

interface Member {
  id: string
  email: string
  full_name: string
  role: AppRole
  created_at: string
  invited_at: string | null
  last_sign_in_at: string | null
}

const inputCls =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100'

/** The one-time link a President shares instead of an email. Treat it like a password. */
function SharedLink({ link, who, onClose }: { link: string; who: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <p className="font-medium text-amber-900">Invite link for {who}</p>
      <p className="mt-1 text-xs text-amber-800">
        Anyone who opens this link is signed in as {who}, so send it only to them (for example in a
        direct WhatsApp message). It works once and expires (1 hour by default in Supabase).
      </p>
      <div className="mt-3 flex gap-2">
        <input readOnly value={link} className={`${inputCls} bg-white font-mono text-xs`} onFocus={(e) => e.target.select()} />
        <button type="button"
          onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700">
          <Copy size={14} /> {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={onClose}
          className="shrink-0 rounded-lg border border-amber-300 px-3 py-2 text-xs text-amber-900 hover:bg-amber-100">
          Done
        </button>
      </div>
    </div>
  )
}

function InviteForm({ onInvited, onLink }: { onInvited: (msg: string) => void; onLink: (link: string, who: string) => void }) {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('Estate Manager')
  const [busy, setBusy] = useState<InviteDelivery | null>(null)
  const [err, setErr] = useState('')

  const send = async (delivery: InviteDelivery) => {
    setErr('')
    if (!fullName.trim() || !email.trim()) {
      setErr('Enter the member’s name and email.')
      return
    }
    setBusy(delivery)
    const res = await callInviteApi({ action: 'invite', email, fullName, role, delivery })
    setBusy(null)
    if (!res.ok) {
      setErr(res.error)
      return
    }
    const who = fullName.trim()
    if (res.link) onLink(res.link, who)
    onInvited(delivery === 'email' ? `Invite email sent to ${email.trim()} as ${role}.` : `Invite link created for ${who} as ${role}.`)
    setFullName('')
    setEmail('')
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <UserPlus size={18} className="text-emerald-600" />
        <p className="font-semibold text-slate-800">Invite a committee member</p>
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_200px]">
        <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name" className={inputCls} />
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className={inputCls} />
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} className={`${inputCls} bg-white`}>
          {COMMITTEE_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" disabled={busy !== null} onClick={() => void send('email')}
          className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
          {busy === 'email' ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />} Send invite email
        </button>
        <button type="button" disabled={busy !== null} onClick={() => void send('link')}
          className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          {busy === 'link' ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />} Create invite link
        </button>
      </div>
      <p className="mt-3 text-xs text-slate-400">
        The member opens the email or link, chooses a password and lands with this role. Only invited people can create an account.
      </p>
    </div>
  )
}

export function AdminView() {
  const { user, refreshRole } = useAuth()
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [shared, setShared] = useState<{ link: string; who: string } | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.rpc('list_members')
    if (error) {
      setMsg(`Could not load members: ${error.message}`)
    } else {
      setMembers((data ?? []) as unknown as Member[])
      setMsg(null)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const changeRole = async (member: Member, newRole: AppRole) => {
    if (newRole === member.role) return
    setSavingId(member.id)
    setMsg(null)
    const { error } = await supabase.rpc('set_member_role', {
      target_id: member.id,
      new_role: newRole,
    })
    if (error) {
      setMsg(error.message)
    } else {
      setMembers((ms) => ms.map((m) => (m.id === member.id ? { ...m, role: newRole } : m)))
      setMsg(`Updated ${member.full_name || member.email} to ${newRole}.`)
      if (member.id === user?.id) await refreshRole()
    }
    setSavingId(null)
  }

  const resend = async (member: Member, delivery: InviteDelivery) => {
    setResendingId(member.id)
    setMsg(null)
    const res = await callInviteApi({ action: 'resend', email: member.email, delivery })
    setResendingId(null)
    if (!res.ok) {
      setMsg(res.error)
      return
    }
    const who = member.full_name || member.email
    if (res.link) setShared({ link: res.link, who })
    setMsg(delivery === 'email' ? `Invite email re-sent to ${member.email}.` : `New invite link created for ${who}.`)
  }

  return (
    <div className="space-y-4">
      <InviteForm
        onInvited={(m) => {
          setMsg(m)
          void load()
        }}
        onLink={(link, who) => setShared({ link, who })}
      />
      {shared && <SharedLink link={shared.link} who={shared.who} onClose={() => setShared(null)} />}

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-900">
            <Users size={20} className="text-white" />
          </div>
          <div>
            <p className="font-semibold text-slate-800">Committee Members</p>
            <p className="text-xs text-slate-400">
              {members.length} account(s). As President, you can invite members and change anyone's role.
            </p>
          </div>
        </div>
        <button
          onClick={() => void load()}
          className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {msg && (
        <div className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700">{msg}</div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 size={28} className="animate-spin text-emerald-600" />
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-16 text-center text-sm text-slate-500">
          No registered accounts yet.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Member</th>
                <th className="px-5 py-3">Email</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Current Role</th>
                <th className="px-5 py-3">Change Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((m) => (
                <tr key={m.id}>
                  <td className="px-5 py-3 font-medium text-slate-800">
                    {m.full_name || '—'}
                    {m.id === user?.id && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                        You
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-slate-600">{m.email}</td>
                  <td className="px-5 py-3 text-slate-600">
                    {m.last_sign_in_at ? (
                      <span>Joined {formatDate(m.created_at)}</span>
                    ) : (
                      <div>
                        <span className="text-amber-700">
                          {m.invited_at ? `Invited ${formatDate(m.invited_at)}, not signed in yet` : 'Never signed in'}
                        </span>
                        {resendingId === m.id ? (
                          <Loader2 size={14} className="mt-1 animate-spin text-emerald-600" />
                        ) : (
                          <div className="mt-1 flex gap-3 text-xs">
                            <button type="button" onClick={() => void resend(m, 'email')} className="font-medium text-emerald-700 hover:underline">
                              Resend email
                            </button>
                            <button type="button" onClick={() => void resend(m, 'link')} className="font-medium text-emerald-700 hover:underline">
                              New link
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                      <ShieldCheck size={12} /> {m.role}
                    </span>
                  </td>
                  <td className="px-5 py-3">
                    <div className="relative inline-flex items-center gap-2">
                      {savingId === m.id ? (
                        <Loader2 size={16} className="animate-spin text-emerald-600" />
                      ) : (
                        <select
                          value={m.role}
                          onChange={(e) => void changeRole(m, e.target.value as AppRole)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus:border-emerald-500 focus:outline-none"
                        >
                          {APP_ROLES.map((r) => (
                            <option key={r} value={r}>{r === 'Pending' ? 'Pending (no access)' : r}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
