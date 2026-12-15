import { useMemo, useRef, useState } from 'react'
import { Upload as UploadIcon, Sparkles, AlertTriangle, CheckCircle2, Loader2, PencilLine, RotateCcw } from 'lucide-react'
import { compressImage, DocPreview, fileToBase64 } from '../components/DocPreview'
import { Field, inputCls } from '../components/ui'
import { useAppData } from '../context/AppDataContext'
import { EXPENSE_CATEGORIES, type ExtractionResult, type InvoiceDraft } from '../lib/types'
import { formatINR, isValidGSTIN } from '../lib/format'
import { extractInvoiceData } from '../services/geminiService'
import * as store from '../services/storageService'

type ExtractState =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'extracting' }
  | { kind: 'high'; result: ExtractionResult }
  | { kind: 'low'; result: ExtractionResult | null; reason: string }
  | { kind: 'error'; reason: string }

const emptyDraft: InvoiceDraft = {
  vendor_name: '',
  vendor_gstin: '',
  invoice_number: '',
  invoice_date: '',
  due_date: '',
  category: '',
  base_amount: 0,
  gst_amount: 0,
  total_amount: 0,
  tds_amount: 0,
  file_name: null,
  file_type: null,
  file_data: null,
  extraction: null,
}

export function UploadView() {
  const { invoices, actorName, refresh } = useAppData()
  const [draft, setDraft] = useState<InvoiceDraft>(emptyDraft)
  const [extract, setExtract] = useState<ExtractState>({ kind: 'idle' })
  const [manual, setManual] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [dupError, setDupError] = useState<string | null>(null)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const firstFieldRef = useRef<HTMLInputElement>(null)

  const vendors = useMemo(
    () => Array.from(new Set(invoices.map((i) => i.vendor_name))).sort(),
    [invoices],
  )
  const netPayable = draft.total_amount - draft.tds_amount
  const gstinValid = draft.vendor_gstin === '' || isValidGSTIN(draft.vendor_gstin)

  const set = <K extends keyof InvoiceDraft>(key: K, value: InvoiceDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }))

  const handleFile = async (file: File) => {
    setDupError(null)
    setSaveMsg(null)
    setFormError(null)
    const processed = await compressImage(file)
    const base64 = await fileToBase64(processed)
    const extraction: ExtractionResult | null = manual ? null : draft.extraction
    setDraft((d) => ({
      ...d,
      file_name: file.name,
      file_type: processed.type,
      file_data: base64,
      extraction,
    }))
    if (manual) return

    setExtract({ kind: 'reading' })
    await new Promise((r) => setTimeout(r, 400))
    setExtract({ kind: 'extracting' })
    const { result, error } = await extractInvoiceData(base64, processed.type)

    if (error || !result) {
      setExtract({ kind: 'low', result: null, reason: error ?? 'AI extraction returned nothing. Please verify manually.' })
      setManual(false)
      firstFieldRef.current?.focus()
      return
    }
    const mathOk =
      result.base_amount !== null &&
      result.gst_amount !== null &&
      result.total_amount !== null &&
      Math.abs(result.base_amount + result.gst_amount - result.total_amount) <= 2
    const good = result.is_readable && (result.confidence_score ?? 0) >= 0.6 && mathOk

    setDraft((d) => ({
      ...d,
      vendor_name: result.vendor_name ?? d.vendor_name,
      vendor_gstin: result.vendor_gstin ?? d.vendor_gstin,
      invoice_number: result.invoice_number ?? d.invoice_number,
      invoice_date: result.invoice_date ?? d.invoice_date,
      category: result.suggested_category ?? d.category,
      base_amount: result.base_amount ?? d.base_amount,
      gst_amount: result.gst_amount ?? d.gst_amount,
      total_amount: result.total_amount ?? d.total_amount,
      extraction: result,
    }))
    if (good) {
      setExtract({ kind: 'high', result })
    } else {
      setExtract({
        kind: 'low',
        result,
        reason: !mathOk
          ? 'Base + GST does not equal Total — please verify the amounts.'
          : 'Document was hard to read — please verify all fields.',
      })
      firstFieldRef.current?.focus()
    }
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void handleFile(file)
  }

  const reset = () => {
    setDraft(emptyDraft)
    setExtract({ kind: 'idle' })
    setDupError(null)
    setSaveMsg(null)
    setFormError(null)
    setManual(false)
  }

  const submit = async () => {
    setDupError(null)
    setFormError(null)
    setSaveMsg(null)
    if (!draft.vendor_name.trim() || !draft.invoice_number.trim() || !draft.invoice_date || !draft.category) {
      setFormError('Vendor name, invoice number, invoice date and category are required.')
      return
    }
    if (!gstinValid) {
      setFormError('Vendor GSTIN must be a valid 15-character GSTIN (e.g. 29AABCS1429B1Z5).')
      return
    }
    if (draft.total_amount <= 0) {
      setFormError('Total amount must be greater than zero.')
      return
    }
    setSaving(true)
    try {
      const dup = await store.checkDuplicate(draft.vendor_name, draft.invoice_number)
      if (dup) {
        setDupError(
          `Duplicate blocked: invoice "${draft.invoice_number}" from ${draft.vendor_name} already exists in the system (${dup.status}).`,
        )
        setSaving(false)
        return
      }
      await store.createInvoice(draft, actorName)
      await refresh()
      setSaveMsg(`Invoice ${draft.invoice_number} submitted — now Pending L1 approval.`)
      reset()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Failed to save invoice.')
    } finally {
      setSaving(false)
    }
  }

  const banner = () => {
    switch (extract.kind) {
      case 'reading':
        return (
          <div className="flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-600">
            <Loader2 size={16} className="animate-spin" /> Reading document…
          </div>
        )
      case 'extracting':
        return (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-200">
            <Sparkles size={16} className="animate-pulse" /> Gemini AI is extracting invoice details…
          </div>
        )
      case 'high':
        return (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700 ring-1 ring-emerald-200">
            <CheckCircle2 size={16} /> Auto-Extracted (High Confidence)
          </div>
        )
      case 'low':
        return (
          <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm font-medium text-amber-700 ring-1 ring-amber-200">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            Low Readability / Math Mismatch — Please Verify Manually{extract.reason ? `: ${extract.reason}` : ''}
          </div>
        )
      case 'error':
        return (
          <div className="flex items-start gap-2 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-200">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {extract.reason}
          </div>
        )
      default:
        return null
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {/* Left: document viewer */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">1 · Vendor Bill</h2>
          <button
            onClick={() => {
              const next = !manual
              setManual(next)
              if (next) setExtract({ kind: 'idle' })
            }}
            className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              manual ? 'bg-amber-100 text-amber-800 hover:bg-amber-200' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <PencilLine size={14} />
            {manual ? 'Switch to AI Extraction' : 'Switch to Manual Entry'}
          </button>
        </div>

        {draft.file_data ? (
          <DocPreview fileData={draft.file_data} fileType={draft.file_type} />
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            className={`flex min-h-[320px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition ${
              dragOver ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50 hover:border-emerald-400'
            }`}
            onClick={() => document.getElementById('bill-file')?.click()}
          >
            <UploadIcon size={36} className="text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-600">Drag & drop the vendor bill here</p>
            <p className="text-xs text-slate-400">PDF, JPG or PNG — photos are compressed automatically</p>
            <input
              id="bill-file"
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void handleFile(f)
              }}
            />
          </div>
        )}
        {draft.file_data && (
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="truncate">{draft.file_name}</span>
            <button onClick={() => setDraft((d) => ({ ...d, file_data: null, file_name: null, file_type: null }))}
              className="font-medium text-rose-600 hover:underline">
              Remove file
            </button>
          </div>
        )}
      </div>

      {/* Right: smart extraction form */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">2 · Verify & Submit</h2>
        {banner()}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Vendor Name">
              <input
                ref={firstFieldRef}
                list="vendor-list"
                className={inputCls}
                value={draft.vendor_name}
                onChange={(e) => set('vendor_name', e.target.value)}
                placeholder="e.g. SecureGuard Facilities Pvt Ltd"
              />
              <datalist id="vendor-list">
                {vendors.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </Field>
          </div>
          <Field label="Vendor GSTIN" hint="(15 chars, optional)">
            <input
              className={`${inputCls} ${!gstinValid ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-100' : ''} uppercase`}
              maxLength={15}
              value={draft.vendor_gstin}
              onChange={(e) => set('vendor_gstin', e.target.value.toUpperCase())}
              placeholder="29AABCS1429B1Z5"
            />
            {draft.vendor_gstin && !gstinValid && (
              <span className="mt-1 block text-xs text-rose-600">Invalid GSTIN format</span>
            )}
          </Field>
          <Field label="Invoice Number" hint="(required)">
            <input className={inputCls} value={draft.invoice_number}
              onChange={(e) => set('invoice_number', e.target.value)} />
          </Field>
          <Field label="Invoice Date" hint="(required)">
            <input type="date" className={inputCls} value={draft.invoice_date}
              onChange={(e) => set('invoice_date', e.target.value)} />
          </Field>
          <Field label="Due Date" hint="(optional)">
            <input type="date" className={inputCls} value={draft.due_date}
              onChange={(e) => set('due_date', e.target.value)} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Expense Category" hint="(required)">
              <select className={inputCls} value={draft.category}
                onChange={(e) => set('category', e.target.value)}>
                <option value="">Select category…</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Base Amount ₹">
            <input type="number" min="0" step="0.01" className={inputCls}
              value={draft.base_amount || ''} onChange={(e) => set('base_amount', Number(e.target.value))} />
          </Field>
          <Field label="GST Amount ₹">
            <input type="number" min="0" step="0.01" className={inputCls}
              value={draft.gst_amount || ''} onChange={(e) => set('gst_amount', Number(e.target.value))} />
          </Field>
          <Field label="Total Amount ₹">
            <input type="number" min="0" step="0.01" className={inputCls}
              value={draft.total_amount || ''} onChange={(e) => set('total_amount', Number(e.target.value))} />
          </Field>
          <Field label="TDS Deducted ₹">
            <div className="flex gap-2">
              <input type="number" min="0" step="0.01" className={inputCls}
                value={draft.tds_amount || ''} onChange={(e) => set('tds_amount', Number(e.target.value))} />
            </div>
            <div className="mt-1 flex gap-2">
              <button type="button"
                onClick={() => set('tds_amount', Math.round(draft.base_amount * 0.01 * 100) / 100)}
                className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200">
                TDS 1% (194C)
              </button>
              <button type="button"
                onClick={() => set('tds_amount', Math.round(draft.base_amount * 0.02 * 100) / 100)}
                className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200">
                TDS 2% (194C)
              </button>
            </div>
          </Field>
          <div className="sm:col-span-2 rounded-lg bg-emerald-50 px-4 py-3 ring-1 ring-emerald-200">
            <span className="text-sm text-emerald-800">Net Payable (after TDS)</span>
            <span className="block text-xl font-bold text-emerald-900">{formatINR(netPayable)}</span>
          </div>
        </div>

        {dupError && (
          <div className="flex items-start gap-2 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-200">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {dupError}
          </div>
        )}
        {formError && <p className="text-sm text-rose-600">{formError}</p>}
        {saveMsg && (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-200">
            <CheckCircle2 size={16} /> {saveMsg}
          </div>
        )}

        <div className="mt-auto flex gap-3">
          <button
            onClick={() => void submit()}
            disabled={saving}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
            Submit for Approval (Pending L1)
          </button>
          <button
            onClick={reset}
            className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw size={16} /> Reset
          </button>
        </div>
      </div>
    </div>
  )
}
