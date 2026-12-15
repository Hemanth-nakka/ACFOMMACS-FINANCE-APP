import { useCallback, useEffect, useState } from 'react'
import { Users, Loader2, ShieldCheck, RefreshCw } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabaseClient'
import { APP_ROLES, type AppRole } from '../lib/types'
import { formatDate } from '../lib/format'

interface Member {
  id: string
  email: string
  full_name: string
  role: AppRole
  created_at: string
}

export function AdminView() {
  const { user, refreshRole } = useAuth()
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase
      .from('profiles')
      .select('id, email, full_name, role, created_at')
      .order('created_at', { ascending: true })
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-900">
            <Users size={20} className="text-white" />
          </div>
          <div>
            <p className="font-semibold text-slate-800">Committee Members</p>
            <p className="text-xs text-slate-400">
              {members.length} registered account(s). As President, you can change anyone's role.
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
                <th className="px-5 py-3">Joined</th>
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
                  <td className="px-5 py-3 text-slate-600">{formatDate(m.created_at)}</td>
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
