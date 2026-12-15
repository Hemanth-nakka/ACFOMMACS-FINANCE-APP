import { useState } from 'react'
import { Banknote, Loader2, Paperclip, CheckCircle2 } from 'lucide-react'
import { compressImage, fileToBase64 } from '../components/DocPreview'
import { EmptyState, Field, Modal, StatusBadge, inputCls } from '../components/ui'
import { useAppData } from '../context/AppDataContext'
import { PAYMENT_MODES, type Invoice, type PaymentDraft } from '../lib/types'
import { formatINR, formatDate, todayISO } from '../lib/format'
import * as store from '../services/storageService'

export function PaymentDeskView() {
  const { invoices, role, actorName, refresh } = useAppData()
  const [selected, setSelected] = useState<Invoice | null>(null)

  const ready = invoices.filter((i) => i.status === 'Ready for Payment')
  const paidRecon = invoices.filter((i) => i.status === 'Paid - Pending Recon')
  const totalOutflow = ready.reduce((a, i) => a + i.net_payable, 0)
  const treasurer = role === 'Treasurer'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <p className="text-sm text-slate-500">Total cash outflow required</p>
          <p className="text-2xl font-bold text-slate-900">{formatINR(totalOutflow)}</p>
          <p className="text-xs text-slate-400">{ready.length} bill(s) awaiting payment</p>
        </div>
        <div className="text-right">
          <p className="text-sm text-slate-500">Paid — awaiting reconciliation</p>
          <p className="text-lg font-semibold text-violet-700">{formatINR(paidRecon.reduce((a, i) => a + (i.paid_amount ?? i.net_payable), 0))}</p>
          <p className="text-xs text-slate-400">{paidRecon.length} bill(s)</p>
        </div>
      </div>

      {ready.length === 0 && paidRecon.length === 0 ? (
        <EmptyState message="No bills ready for payment right now." />
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Ready for Payment</h2>
            {ready.length === 0 ? (
              <EmptyState message="Nothing awaiting payout." />
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Vendor</th>
                      <th className="px-5 py-3">Invoice #</th>
                      <th className="px-5 py-3">Due Date</th>
                      <th className="px-5 py-3 text-right">Net Payable</th>
                      <th className="px-5 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ready.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-5 py-3 font-medium text-slate-800">{inv.vendor_name}</td>
                        <td className="px-5 py-3 text-slate-600">{inv.invoice_number}</td>
                        <td className="px-5 py-3 text-slate-600">{formatDate(inv.due_date)}</td>
                        <td className="px-5 py-3 text-right font-semibold">{formatINR(inv.net_payable)}</td>
                        <td className="px-5 py-3 text-right">
                          <button
                            onClick={() => setSelected(inv)}
                            disabled={!treasurer}
                            title={treasurer ? '' : 'Switch to Treasurer role to record payouts'}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Execute / Log Payment
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
              Paid — Pending Bank Reconciliation
            </h2>
            {paidRecon.length === 0 ? (
              <EmptyState message="No payments awaiting reconciliation." />
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Vendor</th>
                      <th className="px-5 py-3">Invoice #</th>
                      <th className="px-5 py-3">Mode / UTR</th>
                      <th className="px-5 py-3">Paid On</th>
                      <th className="px-5 py-3 text-right">Paid Amount</th>
                      <th className="px-5 py-3">Proof</th>
                      <th className="px-5 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paidRecon.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-5 py-3 font-medium text-slate-800">{inv.vendor_name}</td>
                        <td className="px-5 py-3 text-slate-600">{inv.invoice_number}</td>
                        <td className="px-5 py-3 text-slate-600">
                          {inv.payment_mode}
                          <span className="block text-xs text-slate-400">{inv.payment_utr}</span>
                        </td>
                        <td className="px-5 py-3 text-slate-600">{formatDate(inv.payment_date)}</td>
                        <td className="px-5 py-3 text-right font-semibold">{formatINR(inv.paid_amount)}</td>
                        <td className="px-5 py-3">
                          {inv.payment_proof_data ? (
                            <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                              <Paperclip size={12} /> Attached
                            </span>
                          ) : (
                            <span className="text-xs text-amber-600">Missing</span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button
                            onClick={() => setSelected(inv)}
                            disabled={!treasurer}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {inv.payment_proof_data ? 'Edit Details' : 'Add Proof / Edit'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {selected && (
        <PaymentModal
          invoice={selected}
          onClose={() => setSelected(null)}
          onSave={async (draft) => {
            await store.recordTreasurerPayment(selected, draft, actorName)
            await refresh()
            setSelected(null)
          }}
        />
      )}
    </div>
  )
}

function PaymentModal({
  invoice,
  onClose,
  onSave,
}: {
  invoice: Invoice
  onClose: () => void
  onSave: (d: PaymentDraft) => Promise<void>
}) {
  const isUpdate = invoice.status === 'Paid - Pending Recon'
  const [draft, setDraft] = useState<PaymentDraft>({
    payment_mode: invoice.payment_mode ?? 'NEFT/RTGS',
    payment_utr: invoice.payment_utr ?? '',
    payment_date: invoice.payment_date ?? todayISO(),
    paid_amount: invoice.paid_amount ?? invoice.net_payable,
    payment_proof_name: invoice.payment_proof_name,
    payment_proof_type: invoice.payment_proof_type,
    payment_proof_data: invoice.payment_proof_data,
    payment_notes: invoice.payment_notes ?? '',
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [dragOver, setDragOver] = useState(false)

  const set = <K extends keyof PaymentDraft>(k: K, v: PaymentDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))

  const attachProof = async (file: File) => {
    const processed = await compressImage(file)
    const b64 = await fileToBase64(processed)
    setDraft((d) => ({
      ...d,
      payment_proof_name: file.name,
      payment_proof_type: processed.type,
      payment_proof_data: b64,
    }))
  }

  const submit = async () => {
    if (!draft.payment_utr.trim()) {
      setErr('UTR / transaction / cheque reference number is required.')
      return
    }
    setBusy(true)
    try {
      await onSave(draft)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save payment.')
      setBusy(false)
    }
  }

  return (
    <Modal title={isUpdate ? 'Update Payment Details' : 'Execute / Log Payment'} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-lg bg-slate-50 p-4 text-sm ring-1 ring-slate-200">
          <div className="flex justify-between py-0.5">
            <span className="text-slate-500">Vendor</span>
            <span className="font-medium text-slate-800">{invoice.vendor_name}</span>
          </div>
          <div className="flex justify-between py-0.5">
            <span className="text-slate-500">Invoice #</span>
            <span className="font-medium text-slate-800">{invoice.invoice_number}</span>
          </div>
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2">
            <span className="font-medium text-slate-600">Net Payable (after TDS)</span>
            <span className="text-lg font-bold text-emerald-700">{formatINR(invoice.net_payable)}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Payment Mode">
            <select className={inputCls} value={draft.payment_mode}
              onChange={(e) => set('payment_mode', e.target.value)}>
              {PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Payment Date">
            <input type="date" className={inputCls} value={draft.payment_date}
              onChange={(e) => set('payment_date', e.target.value)} />
          </Field>
          <Field label="UTR / Transaction / Cheque Ref No." hint="(required)">
            <input className={inputCls} value={draft.payment_utr}
              onChange={(e) => set('payment_utr', e.target.value)}
              placeholder="e.g. UTRNR20261215045" />
          </Field>
          <Field label="Actual Paid Amount ₹">
            <input type="number" min="0" step="0.01" className={inputCls}
              value={draft.paid_amount} onChange={(e) => set('paid_amount', Number(e.target.value))} />
          </Field>
        </div>

        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">
            Payment Proof <span className="text-xs font-normal text-slate-400">(recommended — bank confirmation PDF or screenshot)</span>
          </span>
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              const f = e.dataTransfer.files?.[0]
              if (f) void attachProof(f)
            }}
            onClick={() => document.getElementById('proof-file')?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed py-6 text-center transition ${
              dragOver ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 hover:border-emerald-400'
            }`}
          >
            <Banknote size={22} className="text-slate-400" />
            <p className="mt-1 text-sm text-slate-600">
              {draft.payment_proof_data ? draft.payment_proof_name : 'Drop file or click to browse'}
            </p>
            {draft.payment_proof_data && (
              <p className="mt-1 inline-flex items-center gap-1 text-xs text-emerald-600">
                <CheckCircle2 size={12} /> Proof attached
              </p>
            )}
            <input id="proof-file" type="file" accept="application/pdf,image/jpeg,image/png" className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void attachProof(f)
              }} />
          </div>
        </div>

        <Field label="Notes / Remarks" hint="(optional)">
          <input className={inputCls} value={draft.payment_notes}
            onChange={(e) => set('payment_notes', e.target.value)} />
        </Field>

        {err && <p className="text-sm text-rose-600">{err}</p>}

        <div className="flex items-center justify-between">
          <StatusBadge status={invoice.status} />
          <div className="flex gap-3">
            <button onClick={onClose}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50">
              Cancel
            </button>
            <button onClick={() => void submit()} disabled={busy}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Banknote size={16} />}
              {isUpdate ? 'Save Changes' : 'Record Payment'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
