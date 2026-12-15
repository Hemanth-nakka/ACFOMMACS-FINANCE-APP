import { useState } from 'react'
import { Building2, ShieldCheck, Loader2, KeyRound, ArrowLeft } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

type Mode = 'signin' | 'forgot'

export function LoginScreen() {
  const { signIn, resetPassword, linkError } = useAuth()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState(linkError ?? '')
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
    const error = await signIn(email, password)
    if (error) setErr(error)
    setBusy(false)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500">
            <Building2 size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-semibold text-white">Ambience Courtyard MACS</h1>
          <p className="mt-1 text-sm text-slate-400">Vendor Invoice & Payment Management Portal</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="rounded-2xl bg-white p-8 shadow-2xl"
        >
          {mode === 'forgot' ? (
            <p className="mb-5 text-sm text-slate-500">
              Enter the email you registered with. We'll send you a link to set a new password.
            </p>
          ) : null}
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
            <label className="mb-2 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Password</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Your password"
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
            ) : (
              <KeyRound size={18} />
            )}
            {mode === 'signin' ? 'Sign in' : 'Send Reset Link'}
          </button>
          {mode === 'signin' && (
            <p className="mt-5 rounded-lg bg-slate-50 px-3 py-2.5 text-center text-xs text-slate-500 ring-1 ring-slate-200">
              Access is by invitation only. New committee members get an invite from the President.
            </p>
          )}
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
