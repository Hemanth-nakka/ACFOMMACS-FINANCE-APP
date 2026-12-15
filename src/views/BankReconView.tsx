import { useMemo, useState } from 'react'
import { Landmark, Upload as UploadIcon, Link2, Loader2, Wand2, CheckCircle2, XCircle } from 'lucide-react'
import { Field, inputCls } from '../components/ui'
import { useAppData } from '../context/AppDataContext'
import { formatINR, formatDate } from '../lib/format'
import { parseCSV, toNumber } from '../lib/csv'
import type { BankTransaction, Invoice } from '../lib/types'
import * as store from '../services/storageService'

const SAMPLE_CSV = `Transaction Date,Narration/Description,UTR / Reference No,Debit Amount ₹
${new Date(Date.now() - 86400000 * 3).toISOString().slice(0, 10)},NEFT DR- SRI VENKATESHWARA REPAIRS & PLUMBING RMP-556,UTRNR20261201045,21750.00
${new Date(Date.now() - 86400000 * 1).toISOString().slice(0, 10)},NEFT DR- KONE ELEVATOR INDIA PVT LTD AMC,UTRNR20261212033,25000.00
${new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10)},NEFT DR- BHARAT PETROLEUM FUEL SURCHARGE,UTRNR20261208112,8940.50
${new Date().toISOString().slice(0, 10)},NEFT DR- SPARKLECLEAN HOUSEKEEPING SERVICES SCH/26/118,UTRNR20261215120,148480.00
${new Date(Date.now() - 86400000 * 5).toISOString().slice(0, 10)},IMPS DR- SRI BALAJI WATER TANKERS WT-7789,UTRNR20261211108,28320.00`

const COL_KEYS = ['txn_date', 'narration', 'utr_ref', 'debit_amount'] as const
type ColKey = (typeof COL_KEYS)[number]
const COL_LABELS: Record<ColKey, string> = {
  txn_date: 'Transaction Date',
  narration: 'Narration / Description',
  utr_ref: 'UTR / Reference No',
  debit_amount: 'Debit Amount ₹',
}

interface MatchSuggestion {
  invoice: Invoice
  txn: BankTransaction
  tier: 1 | 2 | 3
}

function daysBetween(a: string, b: string): number {
  return Math.abs((new Date(a).getTime() - new Date(b).getTime()) / 86400000)
}

function paidOf(invoice: Invoice): number {
  return invoice.paid_amount ?? invoice.net_payable
}

/** Mirrors the database rule in reconcile_invoice: exact amount match only. */
function amountsMatch(invoice: Invoice, txn: BankTransaction): boolean {
  return Math.abs(paidOf(invoice) - txn.debit_amount) < 0.005
}

function vendorMatches(invoice: Invoice, narration: string): boolean {
  const first = invoice.vendor_name.split(/\s+/)[0]?.toUpperCase()
  return !!first && first.length > 3 && narration.toUpperCase().includes(first)
}

export function BankReconView() {
  const { invoices, bankTxns, role, refresh } = useAppData()
  const [showMapper, setShowMapper] = useState(false)
  const [rawRows, setRawRows] = useState<string[][]>([])
  const [mapping, setMapping] = useState<Record<ColKey, number>>({
    txn_date: 0, narration: 1, utr_ref: 2, debit_amount: 3,
  })
  const [importMsg, setImportMsg] = useState<string | null>(null)
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null)
  const [selectedTxn, setSelectedTxn] = useState<BankTransaction | null>(null)
  const [busy, setBusy] = useState(false)
  const [reconErr, setReconErr] = useState<string | null>(null)

  const treasurer = role === 'Treasurer'

  // Only bills the Treasurer has actually paid can be closed against a bank debit.
  const pendingInvoices = invoices.filter((i) => i.status === 'Paid - Pending Recon')
  const unmatchedTxns = bankTxns.filter((t) => !t.reconciled)

  const suggestions = useMemo<MatchSuggestion[]>(() => {
    const out: MatchSuggestion[] = []
    for (const inv of pendingInvoices) {
      for (const txn of unmatchedTxns) {
        if (inv.payment_utr && inv.payment_utr === txn.utr_ref) {
          out.push({ invoice: inv, txn, tier: 1 })
          continue
        }
        const amt = inv.paid_amount ?? inv.net_payable
        const refDate = inv.payment_date ?? inv.invoice_date
        if (Math.abs(amt - txn.debit_amount) < 0.01 && daysBetween(refDate, txn.txn_date) <= 15) {
          out.push({ invoice: inv, txn, tier: 2 })
        } else if (vendorMatches(inv, txn.narration) && txn.debit_amount < inv.net_payable) {
          out.push({ invoice: inv, txn, tier: 3 })
        }
      }
    }
    return out
  }, [pendingInvoices, unmatchedTxns])

  const takenTxns = new Set(suggestions.map((s) => s.txn.id))

  const handleCSV = (text: string) => {
    const rows = parseCSV(text)
    if (rows.length > 0) {
      setRawRows(rows)
      setShowMapper(true)
      setImportMsg(null)
    }
  }

  const doImport = async () => {
    setBusy(true)
    try {
      const body = rawRows.slice(1).map((r) => ({
        txn_date: r[mapping.txn_date],
        narration: r[mapping.narration],
        utr_ref: r[mapping.utr_ref],
        debit_amount: toNumber(r[mapping.debit_amount]),
      })).filter((r) => r.txn_date && r.utr_ref && r.debit_amount > 0)
      const { imported, duplicates } = await store.importBankTransactions(body)
      await refresh()
      setImportMsg(`Imported ${imported} new row(s). ${duplicates} duplicate(s) skipped by UTR.`)
      setShowMapper(false)
      setRawRows([])
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : 'Import failed.')
    } finally {
      setBusy(false)
    }
  }

  const confirmMatch = async (invoice: Invoice, txn: BankTransaction) => {
    setBusy(true)
    setReconErr(null)
    try {
      await store.reconcileAndClose(invoice.id, txn.id)
      setSelectedInvoice(null)
      setSelectedTxn(null)
      await refresh()
    } catch (e) {
      setReconErr(e instanceof Error ? e.message : 'Reconciliation failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* CSV importer */}
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-900">
          <Landmark size={20} className="text-white" />
        </div>
        <div className="flex-1">
          <p className="font-semibold text-slate-800">Bank Statement CSV Importer</p>
          <p className="text-xs text-slate-400">
            Upload your HDFC / ICICI corporate statement export. Rows are de-duplicated on UTR / Reference No.
          </p>
        </div>
        <button
          onClick={() => handleCSV(SAMPLE_CSV)}
          className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          <Wand2 size={16} /> Load Sample RWA Bank Statement
        </button>
        <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
          <UploadIcon size={16} /> Upload Statement CSV
          <input type="file" accept=".csv,text/csv" className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f) handleCSV(await f.text())
            }} />
        </label>
      </div>
      {importMsg && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-200">
          <CheckCircle2 size={16} /> {importMsg}
        </div>
      )}

      {/* Column mapper modal */}
      {showMapper && rawRows.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-6">
          <h3 className="mb-1 font-semibold text-amber-900">Map Statement Columns</h3>
          <p className="mb-4 text-xs text-amber-700">
            {rawRows.length - 1} data row(s) detected. Match each field to the right column from your file.
          </p>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
            {COL_KEYS.map((k) => (
              <Field key={k} label={COL_LABELS[k]}>
                <select
                  className={inputCls}
                  value={mapping[k]}
                  onChange={(e) => setMapping((m) => ({ ...m, [k]: Number(e.target.value) }))}
                >
                  {rawRows[0].map((h, idx) => (
                    <option key={idx} value={idx}>{h || `Column ${idx + 1}`}</option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
          <div className="mb-4 max-h-40 overflow-auto rounded-lg bg-white text-xs ring-1 ring-amber-200">
            <table className="w-full">
              <tbody>
                {rawRows.slice(0, 4).map((r, ri) => (
                  <tr key={ri} className="border-b border-slate-100">
                    {r.map((c, ci) => (
                      <td key={ci} className="px-3 py-1.5 text-slate-600">{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-3">
            <button onClick={() => void doImport()} disabled={busy}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy ? <Loader2 size={16} className="animate-spin" /> : null} Import Rows
            </button>
            <button onClick={() => setShowMapper(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-600 hover:bg-white">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Side-by-side recon workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="font-semibold text-slate-800">Unreconciled Invoices</h3>
            <p className="text-xs text-slate-400">Paid - Pending Recon and Ready for Payment bills</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {pendingInvoices.map((inv) => {
              const suggested = suggestions.find((s) => s.invoice.id === inv.id)
              const isSelected = selectedInvoice?.id === inv.id
              return (
                <li key={inv.id}
                  onClick={() => setSelectedInvoice(isSelected ? null : inv)}
                  className={`cursor-pointer px-5 py-3 transition ${isSelected ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-400' : 'hover:bg-slate-50'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-800">{inv.vendor_name}</p>
                      <p className="text-xs text-slate-400">
                        {inv.invoice_number} · {inv.status}
                        {inv.payment_utr && ` · UTR ${inv.payment_utr}`}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold">{formatINR(inv.paid_amount ?? inv.net_payable)}</p>
                      {suggested && (
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          suggested.tier === 1 ? 'bg-emerald-100 text-emerald-700' :
                          suggested.tier === 2 ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700'
                        }`}>
                          {suggested.tier === 1 ? 'Exact UTR match' : suggested.tier === 2 ? 'Amount + date match' : 'Partial / vendor match'}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
            {pendingInvoices.length === 0 && (
              <li className="px-5 py-8 text-center text-sm text-slate-400">Nothing awaiting reconciliation.</li>
            )}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="font-semibold text-slate-800">Unmatched Bank Debits</h3>
            <p className="text-xs text-slate-400">Statement lines not yet linked to an invoice</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {unmatchedTxns.map((txn) => {
              const suggested = suggestions.find((s) => s.txn.id === txn.id)
              const isSelected = selectedTxn?.id === txn.id
              return (
                <li key={txn.id}
                  onClick={() => setSelectedTxn(isSelected ? null : txn)}
                  className={`cursor-pointer px-5 py-3 transition ${isSelected ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-400' : 'hover:bg-slate-50'}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-slate-800">{txn.narration}</p>
                      <p className="text-xs text-slate-400">{formatDate(txn.txn_date)} · UTR {txn.utr_ref}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-rose-600">−{formatINR(txn.debit_amount)}</p>
                      {suggested && !takenTxns.has(txn.id) && (
                        <span className="text-[10px] font-semibold text-emerald-600">
                          matches {suggested.invoice.invoice_number}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
            {unmatchedTxns.length === 0 && (
              <li className="px-5 py-8 text-center text-sm text-slate-400">
                All bank debits are reconciled. Import a new statement.
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Action bar */}
      <div className="sticky bottom-4 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-lg">
        <Link2 size={18} className="text-slate-400" />
        {selectedInvoice && selectedTxn ? (
          <>
            <p className="flex-1 text-sm text-slate-600">
              Linking <span className="font-semibold">{selectedInvoice.invoice_number}</span> ({formatINR(paidOf(selectedInvoice))})
              to bank debit <span className="font-semibold">{selectedTxn.utr_ref}</span> ({formatINR(selectedTxn.debit_amount)})
              {!amountsMatch(selectedInvoice, selectedTxn) && (
                <span className="block text-xs font-medium text-rose-600">
                  Amounts differ. Correct the payment amount on the Payment Desk before closing.
                </span>
              )}
              {reconErr && <span className="block text-xs font-medium text-rose-600">{reconErr}</span>}
            </p>
            <button
              onClick={() => void confirmMatch(selectedInvoice, selectedTxn)}
              disabled={busy || !treasurer || !amountsMatch(selectedInvoice, selectedTxn)}
              title={treasurer ? '' : 'Only the Treasurer can reconcile'}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
              Confirm Match & Close
            </button>
          </>
        ) : (
          <p className="flex-1 text-sm text-slate-400">
            Select one invoice and one bank debit to link them manually — or run auto-reconcile below.
          </p>
        )}
        <button
          onClick={() => {
            const first = suggestions[0]
            if (first) {
              setSelectedInvoice(first.invoice)
              setSelectedTxn(first.txn)
            }
          }}
          disabled={suggestions.length === 0}
          className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
        >
          <Wand2 size={16} /> Run Auto-Reconcile
        </button>
      </div>
      {!treasurer && (
        <p className="flex items-center gap-2 text-xs text-slate-400">
          <XCircle size={14} /> Reconciliation closure requires the Treasurer role.
        </p>
      )}

      {/* Closed invoices summary */}
      {invoices.some((i) => i.status === 'Closed') && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="font-semibold text-slate-800">Closed & Locked Invoices</h3>
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {invoices.filter((i) => i.status === 'Closed').map((i) => (
              <li key={i.id} className="flex items-center justify-between px-5 py-3">
                <span>
                  <span className="font-medium text-slate-800">{i.vendor_name}</span>
                  <span className="text-slate-400"> · {i.invoice_number}</span>
                </span>
                <span className="text-right text-xs text-slate-500">
                  Bank UTR {i.bank_utr} · {formatDate(i.bank_debit_date)}
                  <span className="block font-semibold text-emerald-700">{formatINR(i.bank_debit_amount)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
