import { useState } from 'react'
import { AuthProvider, useAuth } from './context/AuthContext'
import { AppDataProvider } from './context/AppDataContext'
import { LoginScreen } from './views/LoginScreen'
import { Shell, type ViewKey } from './views/Shell'
import { DashboardView } from './views/DashboardView'
import { UploadView } from './views/UploadView'
import { ApprovalsView } from './views/ApprovalsView'
import { PaymentDeskView } from './views/PaymentDeskView'
import { BankReconView } from './views/BankReconView'
import { LedgerView } from './views/LedgerView'
import { AdminView } from './views/AdminView'
import { Loader2, Clock, RefreshCw, LogOut } from 'lucide-react'
import { SetPasswordScreen } from './views/SetPasswordScreen'

function Inner() {
  const [view, setView] = useState<ViewKey>('dashboard')
  const { signOut } = useAuth()

  return (
    <Shell view={view} setView={setView} onLogout={() => void signOut()}>
      {view === 'dashboard' && <DashboardView goTo={setView} />}
      {view === 'upload' && <UploadView />}
      {view === 'approvals' && <ApprovalsView />}
      {view === 'payments' && <PaymentDeskView />}
      {view === 'bank' && <BankReconView />}
      {view === 'ledger' && <LedgerView />}
      {view === 'admin' && <AdminView />}
    </Shell>
  )
}

function PendingAccess() {
  const { user, refreshRole, signOut } = useAuth()
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-xl">
        <Clock size={32} className="mx-auto text-amber-500" />
        <h1 className="mt-4 text-lg font-semibold text-slate-900">Waiting for access</h1>
        <p className="mt-2 text-sm text-slate-500">
          You are signed in as {user?.email}. The President needs to assign your committee role
          in Admin Settings before you can see invoices.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button onClick={() => void refreshRole()}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
            <RefreshCw size={15} /> Check again
          </button>
          <button onClick={() => void signOut()}
            className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>
    </div>
  )
}

function Gate() {
  const { user, loading, needsPassword } = useAuth()
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900">
        <Loader2 size={32} className="animate-spin text-emerald-500" />
      </div>
    )
  }
  if (!user) return <LoginScreen />
  if (needsPassword) return <SetPasswordScreen />
  if (user.role === 'Pending') return <PendingAccess />
  return (
    <AppDataProvider key={user.email}>
      <Inner />
    </AppDataProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  )
}
