import { useMemo, useState } from 'react'
import { FileSpreadsheet, Search, FileCheck2 } from 'lucide-react'
import { EmptyState, Modal, StatusBadge, inputCls } from '../components/ui'
import { useAppData } from '../context/AppDataContext'
import { EXPENSE_CATEGORIES, type Invoice, type InvoiceStatus } from '../lib/types'
import { formatINR, formatDate, formatDateTime } from '../lib/format'
import { downloadCSV } from '../lib/csv'
import { DocPreview } from '../components/DocPreview'

const STATUS_FILTERS: (InvoiceStatus | 'All')[] = [
  'All',
  'Pending L1',
  'Pending L2',
  'Ready for Payment',
  'Paid - Pending Recon',
  'Closed',
  'Rejected',
]

export function LedgerView() {
  const { invoices } = useAppData()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<InvoiceStatus | 'All'>('All')
  const [category, setCategory] = useState('All')
  const [vendor, setVendor] = useState('All')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [packet, setPacket] = useState<Invoice | null>(null)

  const vendors = useMemo(
    () => Array.from(new Set(invoices.map((i) => i.vendor_name))).sort(),
    [invoices],
  )

  const filtered = invoices.filter((i) => {
    if (status !== 'All' && i.status !== status) return false
    if (category !== 'All' && i.category !== category) return false
    if (vendor !== 'All' && i.vendor_name !== vendor) return false
    if (from && i.invoice_date < from) return false
    if (to && i.invoice_date > to) return false
    if (q) {
      const s = q.toLowerCase()
      return (
        i.vendor_name.toLowerCase().includes(s) ||
        i.invoice_number.toLowerCase().includes(s) ||
        (i.vendor_gstin ?? '').toLowerCase().includes(s)
      )
    }
    return true
  })

  const exportCSV = () => {
    downloadCSV(
      `RWA_Master_Ledger_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Vendor Name', 'Vendor GSTIN', 'Invoice Number', 'Invoice Date', 'Due Date',
        'Expense Category', 'Base Amount', 'GST Amount', 'Total Amount', 'TDS Deducted',
        'Net Payable', 'Status', 'L1 Approver', 'L1 Approved At', 'L2 Approver', 'L2 Approved At',
        'Payment Mode', 'Payment UTR', 'Payment Date', 'Actual Paid Amount',
        'Bank Reconciliation Status', 'Matched Bank UTR', 'Bank Debit Date', 'Closed At',
        'Uploaded By', 'Uploaded At',
      ],
      filtered.map((i) => [
        i.vendor_name, i.vendor_gstin ?? '', i.invoice_number, i.invoice_date, i.due_date ?? '',
        i.category, i.base_amount.toFixed(2), i.gst_amount.toFixed(2), i.total_amount.toFixed(2),
        i.tds_amount.toFixed(2), i.net_payable.toFixed(2), i.status,
        i.l1_approver ?? '', i.l1_at ?? '', i.l2_approver ?? '', i.l2_at ?? '',
        i.payment_mode ?? '', i.payment_utr ?? '', i.payment_date ?? '',
        i.paid_amount?.toFixed(2) ?? '',
        i.status === 'Closed' ? 'Reconciled' : i.status === 'Paid - Pending Recon' ? 'Pending' : 'Not Paid',
        i.bank_utr ?? '', i.bank_debit_date ?? '', i.closed_at ?? '',
        i.uploaded_by, i.uploaded_at,
      ]),
    )
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className={`${inputCls} pl-9`}
            placeholder="Search vendor, invoice # or GSTIN…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select className={`${inputCls} w-40`} value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus | 'All')}>
          {STATUS_FILTERS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className={`${inputCls} w-52`} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="All">All Categories</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className={`${inputCls} w-52`} value={vendor} onChange={(e) => setVendor(e.target.value)}>
          <option value="All">All Vendors</option>
          {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
        <input type="date" className={`${inputCls} w-36`} value={from} onChange={(e) => setFrom(e.target.value)} title="From date" />
        <input type="date" className={`${inputCls} w-36`} value={to} onChange={(e) => setTo(e.target.value)} title="To date" />
        <button
          onClick={exportCSV}
          className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <FileSpreadsheet size={16} /> Export for CA / AGM
        </button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState message="No invoices match these filters." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-3">Vendor</th>
                <th className="px-5 py-3">Invoice #</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Category</th>
                <th className="px-5 py-3 text-right">Total</th>
                <th className="px-5 py-3 text-right">Net Payable</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((inv) => (
                <tr key={inv.id} className="transition hover:bg-slate-50">
                  <td className="px-5 py-3 font-medium text-slate-800">{inv.vendor_name}</td>
                  <td className="px-5 py-3 text-slate-600">{inv.invoice_number}</td>
                  <td className="px-5 py-3 text-slate-600">{formatDate(inv.invoice_date)}</td>
                  <td className="px-5 py-3 text-slate-600">{inv.category}</td>
                  <td className="px-5 py-3 text-right text-slate-600">{formatINR(inv.total_amount)}</td>
                  <td className="px-5 py-3 text-right font-medium">{formatINR(inv.net_payable)}</td>
                  <td className="px-5 py-3"><StatusBadge status={inv.status} /></td>
                  <td className="px-5 py-3 text-right">
                    {inv.status === 'Closed' ? (
                      <button
                        onClick={() => setPacket(inv)}
                        className="flex items-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                      >
                        <FileCheck2 size={13} /> Audit Packet
                      </button>
                    ) : (
                      <span className="text-xs text-slate-300">Locked after closure</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {packet && <AuditPacketModal invoice={packet} onClose={() => setPacket(null)} />}
    </div>
  )
}

function PacketSection({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-xs text-white">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  )
}

function AuditPacketModal({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  return (
    <Modal title={`4-Point Audit Packet — ${invoice.vendor_name}`} onClose={onClose} wide>
      <div className="space-y-4">
        <PacketSection n={1} title="Original Vendor Bill">
          <DocPreview fileData={invoice.file_data} fileType={invoice.file_type} />
          <p className="mt-2 text-xs text-slate-400">{invoice.file_name ?? 'No file was attached to this record.'}</p>
        </PacketSection>

        <PacketSection n={2} title="L1 & L2 Approval Signatures">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200">
              <p className="text-xs uppercase tracking-wide text-slate-400">Level 1 — Secretary</p>
              <p className="mt-1 font-semibold text-slate-800">{invoice.l1_approver ?? '—'}</p>
              <p className="text-xs text-slate-500">{formatDateTime(invoice.l1_at)}</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-4 ring-1 ring-slate-200">
              <p className="text-xs uppercase tracking-wide text-slate-400">Level 2 — President</p>
              <p className="mt-1 font-semibold text-slate-800">{invoice.l2_approver ?? '—'}</p>
              <p className="text-xs text-slate-500">{formatDateTime(invoice.l2_at)}</p>
            </div>
          </div>
        </PacketSection>

        <PacketSection n={3} title="Treasurer Payment Details">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <span className="text-slate-500">Mode</span><span className="text-right font-medium">{invoice.payment_mode ?? '—'}</span>
            <span className="text-slate-500">UTR / Reference</span><span className="text-right font-medium">{invoice.payment_utr ?? '—'}</span>
            <span className="text-slate-500">Payment Date</span><span className="text-right font-medium">{formatDate(invoice.payment_date)}</span>
            <span className="text-slate-500">Actual Paid</span><span className="text-right font-semibold text-emerald-700">{formatINR(invoice.paid_amount)}</span>
            <span className="text-slate-500">Notes</span><span className="text-right text-slate-600">{invoice.payment_notes ?? '—'}</span>
          </div>
          {invoice.payment_proof_data && (
            <div className="mt-3">
              <p className="mb-1 text-xs font-medium text-slate-500">Uploaded payment proof: {invoice.payment_proof_name}</p>
              {invoice.payment_proof_type === 'application/pdf' ? (
                <iframe src={`data:application/pdf;base64,${invoice.payment_proof_data}`} title="Payment proof" className="h-64 w-full rounded border border-slate-200" />
              ) : (
                <img src={`data:${invoice.payment_proof_type ?? 'image/jpeg'};base64,${invoice.payment_proof_data}`} alt="Payment proof" className="max-h-72 rounded border border-slate-200" />
              )}
            </div>
          )}
          {!invoice.payment_proof_data && (
            <p className="mt-2 text-xs text-amber-600">No payment proof was attached.</p>
          )}
        </PacketSection>

        <PacketSection n={4} title="Matched Bank Statement Entry">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <span className="text-slate-500">Bank UTR</span><span className="text-right font-medium">{invoice.bank_utr ?? '—'}</span>
            <span className="text-slate-500">Debit Date</span><span className="text-right font-medium">{formatDate(invoice.bank_debit_date)}</span>
            <span className="text-slate-500">Debit Amount</span><span className="text-right font-semibold text-rose-600">−{formatINR(invoice.bank_debit_amount)}</span>
            <span className="text-slate-500">Closure Date</span><span className="text-right font-medium">{formatDateTime(invoice.closed_at)}</span>
          </div>
        </PacketSection>
      </div>
    </Modal>
  )
}
