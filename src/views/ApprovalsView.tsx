import { useState } from 'react'
import { ThumbsUp, ThumbsDown, Loader2 } from 'lucide-react'
import { DocPreview } from '../components/DocPreview'
import { EmptyState, SlideOver, StatusBadge } from '../components/ui'
import { useAppData } from '../context/AppDataContext'
import { formatINR, formatDateTime, isValidGSTIN } from '../lib/format'
import type { Invoice } from '../lib/types'
import * as store from '../services/storageService'

type Tab = 'l1' | 'l2' | 'rejected'

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-800">{value}</span>
    </div>
  )
}

function DrawerBody({ invoice, level }: { invoice: Invoice; level: 1 | 2 }) {
  const { role, refresh } = useAppData()
  const [showReject, setShowReject] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonErr, setReasonErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionErr, setActionErr] = useState('')

  const canAct = level === 1 ? role === 'Secretary' : role === 'President'
  const gstinOk = !invoice.vendor_gstin || isValidGSTIN(invoice.vendor_gstin)

  const approve = async () => {
    setBusy(true)
    setActionErr('')
    try {
      if (level === 1) await store.approveInvoiceL1(invoice.id)
      else await store.approveInvoiceL2(invoice.id)
      await refresh()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Approval failed.')
    } finally {
      setBusy(false)
    }
  }

  const reject = async () => {
    if (!reason.trim()) {
      setReasonErr('A rejection remark is mandatory.')
      return
    }
    setBusy(true)
    setActionErr('')
    try {
      await store.rejectInvoice(invoice.id, reason.trim())
      await refresh()
    } catch (e) {
      setActionErr(e instanceof Error ? e.message : 'Rejection failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <DocPreview fileData={invoice.file_data} fileType={invoice.file_type} />

      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-semibold text-slate-900">{invoice.vendor_name}</h3>
            <StatusBadge status={invoice.status} />
          </div>
          <div className="divide-y divide-slate-100">
            <Row label="Invoice Number" value={invoice.invoice_number} />
            <Row label="Invoice Date" value={formatDateTime(invoice.invoice_date).split(',')[0]} />
            <Row label="Category" value={invoice.category} />
            <Row label="GSTIN" value={
              <span className={gstinOk ? 'text-emerald-700' : 'text-rose-600'}>
                {invoice.vendor_gstin || '—'} {invoice.vendor_gstin ? (gstinOk ? '✓ valid' : '✗ invalid') : ''}
              </span>
            } />
            <Row label="Base Amount" value={formatINR(invoice.base_amount)} />
            <Row label="GST Amount" value={formatINR(invoice.gst_amount)} />
            <Row label="Total Amount" value={formatINR(invoice.total_amount)} />
            <Row label="TDS Deducted" value={formatINR(invoice.tds_amount)} />
            <Row label={<span className="font-semibold text-slate-700">Net Payable</span>}
              value={<span className="text-base font-bold text-emerald-700">{formatINR(invoice.net_payable)}</span>} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h4 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Audit Trail</h4>
          <ul className="space-y-3 text-sm">
            <li className="flex justify-between gap-4">
              <span className="text-slate-500">Uploaded by</span>
              <span className="text-right text-slate-800">{invoice.uploaded_by}<br />
                <span className="text-xs text-slate-400">{formatDateTime(invoice.uploaded_at)}</span></span>
            </li>
            {invoice.l1_approver && (
              <li className="flex justify-between gap-4">
                <span className="text-slate-500">L1 approved by</span>
                <span className="text-right text-slate-800">{invoice.l1_approver}<br />
                  <span className="text-xs text-slate-400">{formatDateTime(invoice.l1_at)}</span></span>
              </li>
            )}
            {invoice.l2_approver && (
              <li className="flex justify-between gap-4">
                <span className="text-slate-500">L2 approved by</span>
                <span className="text-right text-slate-800">{invoice.l2_approver}<br />
                  <span className="text-xs text-slate-400">{formatDateTime(invoice.l2_at)}</span></span>
              </li>
            )}
            {invoice.rejection_reason && (
              <li className="flex justify-between gap-4">
                <span className="text-slate-500">Rejected by</span>
                <span className="text-right text-slate-800">{invoice.rejected_by}<br />
                  <span className="text-xs text-slate-400">{formatDateTime(invoice.rejected_at)}<br />{invoice.rejection_reason}</span></span>
              </li>
            )}
          </ul>
        </div>

        {actionErr && (
          <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-200">{actionErr}</p>
        )}
        {canAct && (
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            {!showReject ? (
              <div className="flex gap-3">
                <button onClick={() => void approve()} disabled={busy}
                  className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                  {busy ? <Loader2 size={16} className="animate-spin" /> : <ThumbsUp size={16} />}
                  {level === 1 ? 'Approve → Pending L2' : 'Approve → Ready for Payment'}
                </button>
                <button onClick={() => setShowReject(true)} disabled={busy}
                  className="flex items-center justify-center gap-2 rounded-lg border border-rose-300 px-4 py-2.5 text-sm font-semibold text-rose-600 hover:bg-rose-50">
                  <ThumbsDown size={16} /> Reject
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-1 block text-sm font-medium text-slate-700">
                    Rejection remark <span className="text-rose-500">(mandatory)</span>
                  </span>
                  <textarea
                    rows={3}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value)
                      setReasonErr('')
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100"
                    placeholder="Explain why this bill is being rejected…"
                  />
                </label>
                {reasonErr && <p className="text-sm text-rose-600">{reasonErr}</p>}
                <div className="flex gap-3">
                  <button onClick={() => void reject()} disabled={busy}
                    className="flex-1 rounded-lg bg-rose-600 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
                    Confirm Rejection
                  </button>
                  <button onClick={() => setShowReject(false)}
                    className="rounded-lg border border-slate-300 px-4 text-sm text-slate-600 hover:bg-slate-50">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {!canAct && role !== 'Estate Manager' && (
          <p className="rounded-lg bg-slate-100 px-4 py-3 text-center text-xs text-slate-500">
            Only the {level === 1 ? 'Secretary' : 'President'} can action this bill.
          </p>
        )}
        {role === 'Estate Manager' && (
          <p className="rounded-lg bg-slate-100 px-4 py-3 text-center text-xs text-slate-500">
            Estate Managers cannot approve bills.
          </p>
        )}
      </div>
    </div>
  )
}

export function ApprovalsView() {
  const { invoices } = useAppData()
  const [tab, setTab] = useState<Tab>('l1')
  const [selected, setSelected] = useState<Invoice | null>(null)

  const tabs: { key: Tab; label: string; status: string }[] = [
    { key: 'l1', label: 'Level 1 Queue', status: 'Pending L1' },
    { key: 'l2', label: 'Level 2 Queue', status: 'Pending L2' },
    { key: 'rejected', label: 'Rejected Bills', status: 'Rejected' },
  ]
  const list = invoices.filter(
    (i) => i.status === (tab === 'l1' ? 'Pending L1' : tab === 'l2' ? 'Pending L2' : 'Rejected'),
  )
  const drawerLevel = selected?.status === 'Pending L1' ? 1 : 2

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {tabs.map((t) => {
          const count = invoices.filter((i) =>
            i.status === (t.key === 'l1' ? 'Pending L1' : t.key === 'l2' ? 'Pending L2' : 'Rejected'),
          ).length
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === t.key ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label}
              <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${tab === t.key ? 'bg-white/20' : 'bg-slate-100'}`}>
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {list.length === 0 ? (
        <EmptyState message={tab === 'rejected' ? 'No rejected bills. The pipeline is clean.' : `No bills awaiting ${tab === 'l1' ? 'Level 1' : 'Level 2'} approval.`} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Vendor</th>
                <th className="px-5 py-3">Invoice #</th>
                <th className="px-5 py-3">Category</th>
                <th className="px-5 py-3 text-right">Net Payable</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((inv) => (
                <tr key={inv.id} className="cursor-pointer transition hover:bg-slate-50"
                  onClick={() => setSelected(inv)}>
                  <td className="px-5 py-3 font-medium text-slate-800">{inv.vendor_name}</td>
                  <td className="px-5 py-3 text-slate-600">{inv.invoice_number}</td>
                  <td className="px-5 py-3 text-slate-600">{inv.category}</td>
                  <td className="px-5 py-3 text-right font-medium">{formatINR(inv.net_payable)}</td>
                  <td className="px-5 py-3"><StatusBadge status={inv.status} /></td>
                  <td className="px-5 py-3 text-right text-xs font-medium text-emerald-700">Review →</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <SlideOver title={`Review: ${selected.vendor_name}`} onClose={() => setSelected(null)}>
          <DrawerBody invoice={selected} level={drawerLevel} />
        </SlideOver>
      )}
    </div>
  )
}
