import { useState } from 'react'
import { KeyRound, Loader2, LogOut } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

/** Shown after an invite or password-reset link signs the user in without a password. */
export function SetPasswordScreen() {
  const { user, setPassword, signOut } = useAuth()
  const [password, setPw] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setErr('')
    if (password !== confirm) {
      setErr('The two passwords do not match.')
      return
    }
    setBusy(true)
    const error = await setPassword(password)
    setBusy(false)
    if (error) setErr(error)
  }

  const inputCls =
    'w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100'

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="w-full max-w-md rounded-2xl bg-white p-8 shadow-2xl"
      >
        <KeyRound size={28} className="mx-auto text-emerald-600" />
        <h1 className="mt-3 text-center text-lg font-semibold text-slate-900">Choose your password</h1>
        <p className="mt-1 mb-6 text-center text-sm text-slate-500">
          Welcome{user?.name ? `, ${user.name}` : ''}. Set a password for {user?.email} to finish signing in.
        </p>
        <label className="mb-4 block">
          <span className="mb-1 block text-sm font-medium text-slate-700">New password</span>
          <input type="password" autoComplete="new-password" value={password}
            onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters" className={inputCls} />
        </label>
        <label className="mb-5 block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Confirm password</span>
          <input type="password" autoComplete="new-password" value={confirm}
            onChange={(e) => setConfirm(e.target.value)} className={inputCls} />
        </label>
        {err && <p className="mb-4 text-sm text-rose-600">{err}</p>}
        <button type="submit" disabled={busy || !password}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">
          {busy ? <Loader2 size={18} className="animate-spin" /> : <KeyRound size={18} />}
          Save password
        </button>
        <button type="button" onClick={() => void signOut()}
          className="mt-4 flex w-full items-center justify-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
          <LogOut size={14} /> Sign out
        </button>
      </form>
    </div>
  )
}
