import {
  Banknote,
  Building2,
  FileSpreadsheet,
  LayoutDashboard,
  Landmark,
  FileCheck2,
  Upload,
  LogOut,
  Settings,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import type { Role } from '../lib/types'

export type ViewKey = 'dashboard' | 'upload' | 'approvals' | 'payments' | 'bank' | 'ledger' | 'admin'

const BASE_NAV: { key: ViewKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'dashboard', label: 'Dashboard Overview', icon: LayoutDashboard },
  { key: 'upload', label: 'Upload & Verify', icon: Upload },
  { key: 'approvals', label: '2-Level Approvals', icon: FileCheck2 },
  { key: 'payments', label: 'Treasurer Payment Desk', icon: Banknote },
  { key: 'bank', label: 'Bank Reconciliation', icon: Landmark },
  { key: 'ledger', label: 'Master Ledger & Export', icon: FileSpreadsheet },
]

export function Shell({
  view,
  setView,
  onLogout,
  children,
}: {
  view: ViewKey
  setView: (v: ViewKey) => void
  onLogout: () => void
  children: React.ReactNode
}) {
  const { user } = useAuth()
  const name = user?.name ?? 'User'
  const role: Role = user?.role ?? 'Estate Manager'
  const NAV = [
    ...BASE_NAV,
    ...(role === 'President'
      ? [{ key: 'admin' as ViewKey, label: 'Admin Settings', icon: Settings }]
      : []),
  ]

  return (
    <div className="flex min-h-screen bg-slate-100">
      <aside className="fixed inset-y-0 left-0 z-20 flex w-64 flex-col bg-slate-900">
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500">
            <Building2 size={20} className="text-white" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">Ambience Courtyard MACS</p>
            <p className="text-xs text-slate-400">Finance Portal</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-auto px-3 py-4">
          {NAV.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                view === key
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
        <button
          onClick={onLogout}
          className="flex items-center gap-3 border-t border-slate-800 px-6 py-4 text-sm text-slate-400 transition hover:text-white"
        >
          <LogOut size={16} /> Sign out
        </button>
      </aside>

      <div className="ml-64 flex min-h-screen flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-8 py-3">
          <h1 className="text-base font-semibold text-slate-900">
            {NAV.find((n) => n.key === view)?.label}
          </h1>
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700">
              {name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()}
            </span>
            <span>
              <span className="block text-sm font-medium text-slate-800">{name}</span>
              <span className="block text-xs text-slate-500">{role}</span>
            </span>
          </div>
        </header>
        <main className="flex-1 p-8">{children}</main>
      </div>
    </div>
  )
}
