import { useState } from 'react'
import { Building2, ShieldCheck, Loader2, UserPlus, KeyRound, ArrowLeft } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { ROLE_PEOPLE, type Role } from '../lib/types'

type Mode = 'signin' | 'signup' | 'forgot'

export function LoginScreen() {
  const { signIn, signUp, resetPassword } = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('Estate Manager')
  const [err, setErr] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  const switchMode = (m: Mode) => {
    setMode(m)
    setErr('')
    setInfo('')
  }

  const submit = async () => {
    setErr('')
    setInfo('')
    if (!email.trim()) {
      setErr('Please enter your email.')
      return
    }
    if (mode === 'forgot') {
      setBusy(true)
      const error = await resetPassword(email)
      setBusy(false)
      if (error) setErr(error)
      else setInfo('Password reset email sent! Check your inbox and follow the link to set a new password.')
      return
    }
    if (!password.trim()) {
      setErr('Please enter your password.')
      return
    }
    setBusy(true)
    if (mode === 'signin') {
      const error = await signIn(email, password)
      if (error) setErr(error)
    } else {
      if (!name.trim()) {
        setErr('Please enter your full name.')
        setBusy(false)
        return
      }
      const error = await signUp(email, password, name.trim(), role)
      if (error) setErr(error)
    }
    setBusy(false)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500">
            <Building2 size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-semibold text-white">Green Meadows Residents Welfare Society</h1>
          <p className="mt-1 text-sm text-slate-400">Vendor Invoice & Payment Management Portal</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="rounded-2xl bg-white p-8 shadow-2xl"
        >
          {mode !== 'forgot' && (
            <div className="mb-6 flex rounded-lg bg-slate-100 p-1">
              {(['signin', 'signup'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => switchMode(m)}
                  className={`flex-1 rounded-md py-2 text-sm font-medium transition ${
                    mode === m ? 'bg-white text-slate-900 shadow' : 'text-slate-500'
                  }`}
                >
                  {m === 'signin' ? 'Sign In' : 'Create Account'}
                </button>
              ))}
            </div>
          )}

          {mode === 'forgot' ? (
            <p className="mb-5 text-sm text-slate-500">
              Enter the email you registered with. We'll send you a link to set a new password.
            </p>
          ) : null}
          {mode === 'signup' && (
            <label className="mb-4 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Full Name</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rakesh Sharma"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
              />
            </label>
          )}
          <label className="mb-4 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@society.org"
              className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          {mode !== 'forgot' && (
            <label className={mode === 'signup' ? 'mb-4 block' : 'mb-2 block'}>
              <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
              />
            </label>
          )}
          {mode === 'signin' && (
            <div className="mb-5 text-right">
              <button type="button" onClick={() => switchMode('forgot')}
                className="text-xs font-medium text-emerald-700 hover:underline">
                Forgot password?
              </button>
            </div>
          )}
          {mode === 'signup' && (
            <label className="mb-5 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Your Role</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as Role)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
              >
                {ROLE_PEOPLE.map((p) => (
                  <option key={p.role} value={p.role}>
                    {p.role}
                  </option>
                ))}
              </select>
            </label>
          )}

          {err && <p className="mb-4 text-sm text-rose-600">{err}</p>}
          {info && <p className="mb-4 text-sm text-emerald-700">{info}</p>}
          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 size={18} className="animate-spin" />
            ) : mode === 'signin' ? (
              <ShieldCheck size={18} />
            ) : mode === 'signup' ? (
              <UserPlus size={18} />
            ) : (
              <KeyRound size={18} />
            )}
            {mode === 'signin' ? 'Sign in'
              : mode === 'signup' ? 'Create Account'
              : 'Send Reset Link'}
          </button>
          {mode === 'forgot' && (
            <button type="button" onClick={() => switchMode('signin')}
              className="mt-4 flex w-full items-center justify-center gap-1.5 text-sm text-slate-500 hover:text-slate-700">
              <ArrowLeft size={14} /> Back to sign in
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
