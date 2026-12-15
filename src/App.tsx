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
import { Loader2 } from 'lucide-react'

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

function Gate() {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-900">
        <Loader2 size={32} className="animate-spin text-emerald-500" />
      </div>
    )
  }
  if (!user) return <LoginScreen />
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
