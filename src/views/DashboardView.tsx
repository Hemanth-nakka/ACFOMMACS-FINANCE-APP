import { AlertTriangle, BadgeCheck, CheckCircle2, Clock3, CircleDollarSign } from 'lucide-react'
import { useAppData } from '../context/AppDataContext'
import { formatINR, formatDateTime } from '../lib/format'
import type { InvoiceStatus } from '../lib/types'

const PIPELINE: { status: InvoiceStatus; label: string; color: string }[] = [
  { status: 'Pending L1', label: 'Pending L1', color: 'bg-amber-500' },
  { status: 'Pending L2', label: 'Pending L2', color: 'bg-orange-500' },
  { status: 'Ready for Payment', label: 'Ready for Payment', color: 'bg-sky-500' },
  { status: 'Paid - Pending Recon', label: 'Paid - Pending Recon', color: 'bg-violet-500' },
  { status: 'Closed', label: 'Closed', color: 'bg-emerald-500' },
]

export function DashboardView({ goTo }: { goTo: (v: 'approvals' | 'payments' | 'bank' | 'ledger') => void }) {
  const { invoices, auditLog } = useAppData()

  const sum = (list: typeof invoices) => list.reduce((a, i) => a + i.net_payable, 0)
  const awaitingL1 = invoices.filter((i) => i.status === 'Pending L1')
  const awaitingL2 = invoices.filter((i) => i.status === 'Pending L2')
  const ready = invoices.filter((i) => i.status === 'Ready for Payment')
  const paidRecon = invoices.filter((i) => i.status === 'Paid - Pending Recon')
  const thisMonth = new Date().toISOString().slice(0, 7)
  const closedMonth = invoices.filter(
    (i) => i.status === 'Closed' && (i.closed_at ?? '').slice(0, 7) === thisMonth,
  )

  const kpis = [
    { label: 'Awaiting L1 / L2 Approval', count: awaitingL1.length + awaitingL2.length, total: sum(awaitingL1) + sum(awaitingL2), icon: Clock3, tint: 'bg-amber-500', goTo: 'approvals' as const },
    { label: 'Ready for Treasurer Payout', count: ready.length, total: sum(ready), icon: CircleDollarSign, tint: 'bg-sky-500', goTo: 'payments' as const },
    { label: 'Paid — Awaiting Bank Recon', count: paidRecon.length, total: sum(paidRecon), icon: AlertTriangle, tint: 'bg-violet-500', goTo: 'bank' as const },
    { label: 'Closed / Reconciled This Month', count: closedMonth.length, total: sum(closedMonth), icon: CheckCircle2, tint: 'bg-emerald-500', goTo: 'ledger' as const },
  ]

  const maxCount = Math.max(1, ...PIPELINE.map((p) => invoices.filter((i) => i.status === p.status).length))

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {kpis.map(({ label, count, total, icon: Icon, tint, goTo: g }) => (
          <button
            key={label}
            onClick={() => goTo(g)}
            className="flex items-start gap-4 rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
          >
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${tint}`}>
              <Icon size={20} className="text-white" />
            </span>
            <span>
              <span className="block text-sm text-slate-500">{label}</span>
              <span className="block text-xl font-semibold text-slate-900">{count} bills</span>
              <span className="block text-sm font-medium text-slate-600">{formatINR(total)}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="mb-5 text-sm font-semibold uppercase tracking-wide text-slate-500">
          Visual Pipeline Tracker
        </h2>
        <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-center">
          {PIPELINE.map((p, idx) => {
            const items = invoices.filter((i) => i.status === p.status)
            return (
              <div key={p.status} className="flex flex-1 items-center gap-3">
                <div className="flex-1 rounded-lg border border-slate-100 bg-slate-50 p-3 text-center">
                  <div className={`mx-auto mb-2 h-1.5 w-10 rounded-full ${p.color}`} />
                  <p className="text-lg font-bold text-slate-900">{items.length}</p>
                  <p className="text-xs text-slate-500">{p.label}</p>
                  <p className="mt-1 text-xs font-medium text-slate-600">{formatINR(sum(items))}</p>
                </div>
                {idx < PIPELINE.length - 1 && (
                  <span className="hidden text-slate-300 md:block">→</span>
                )}
              </div>
            )
          })}
        </div>
        <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-slate-100">
          {PIPELINE.map((p) => {
            const c = invoices.filter((i) => i.status === p.status).length
            return <div key={p.status} className={`${p.color} transition-all`} style={{ width: `${(c / maxCount) * 100}%` }} title={`${p.status}: ${c}`} />
          })}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-slate-200 px-6 py-4">
          <BadgeCheck size={18} className="text-emerald-600" />
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Recent Audit Activity
          </h2>
        </div>
        <ul className="divide-y divide-slate-100">
          {auditLog.slice(0, 12).map((a) => (
            <li key={a.id} className="flex items-start gap-3 px-6 py-3 text-sm">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
              <span className="flex-1">
                <span className="font-medium text-slate-800">{a.action}</span>
                <span className="text-slate-500"> — {a.actor} ({a.role})</span>
                {a.detail && <span className="block text-xs text-slate-400">{a.detail}</span>}
              </span>
              <span className="shrink-0 text-xs text-slate-400">{formatDateTime(a.created_at)}</span>
            </li>
          ))}
          {auditLog.length === 0 && (
            <li className="px-6 py-8 text-center text-sm text-slate-400">No activity yet.</li>
          )}
        </ul>
      </div>
    </div>
  )
}
