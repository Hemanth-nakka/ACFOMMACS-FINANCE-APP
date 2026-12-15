import { supabase } from '../lib/supabaseClient'
import type {
  AuditEntry,
  BankTransaction,
  Invoice,
  InvoiceDraft,
  InvoiceStatus,
  PaymentDraft,
} from '../lib/types'

function mapInvoice(row: Record<string, unknown>): Invoice {
  return row as unknown as Invoice
}

export async function getInvoices(): Promise<Invoice[]> {
  const { data, error } = await supabase
    .from('invoices')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map(mapInvoice)
}

export async function getAuditLog(limit = 30): Promise<AuditEntry[]> {
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data ?? []) as unknown as AuditEntry[]
}

async function logAudit(entry: {
  invoice_id: string | null
  action: string
  actor: string
  role: string
  detail: string
}) {
  const { error } = await supabase.from('audit_log').insert({
    invoice_id: entry.invoice_id,
    action: entry.action,
    actor: entry.actor,
    role: entry.role,
    detail: entry.detail,
  })
  if (error) throw error
}

export async function checkDuplicate(vendorName: string, invoiceNumber: string): Promise<Invoice | null> {
  const { data } = await supabase
    .from('invoices')
    .select('id, vendor_name, invoice_number, status')
    .ilike('vendor_name', vendorName.trim())
    .ilike('invoice_number', invoiceNumber.trim())
    .maybeSingle()
  return data ? mapInvoice(data) : null
}

export async function createInvoice(draft: InvoiceDraft, uploadedBy: string): Promise<Invoice> {
  const { data, error } = await supabase
    .from('invoices')
    .insert({
      vendor_name: draft.vendor_name.trim(),
      vendor_gstin: draft.vendor_gstin.trim() || null,
      invoice_number: draft.invoice_number.trim(),
      invoice_date: draft.invoice_date,
      due_date: draft.due_date || null,
      category: draft.category,
      base_amount: draft.base_amount,
      gst_amount: draft.gst_amount,
      total_amount: draft.total_amount,
      tds_amount: draft.tds_amount,
      net_payable: draft.total_amount - draft.tds_amount,
      status: 'Pending L1',
      file_name: draft.file_name,
      file_type: draft.file_type,
      file_data: draft.file_data,
      extraction: draft.extraction,
      uploaded_by: uploadedBy,
    })
    .select()
    .single()
  if (error) throw error
  await logAudit({
    invoice_id: data.id,
    action: 'Uploaded',
    actor: uploadedBy,
    role: 'Estate Manager',
    detail: `Invoice ${draft.invoice_number} from ${draft.vendor_name}`,
  })
  return mapInvoice(data)
}

export async function approveInvoiceL1(invoice: Invoice, approver: string): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({ status: 'Pending L2', l1_approver: approver, l1_at: new Date().toISOString() })
    .eq('id', invoice.id)
  if (error) throw error
  await logAudit({
    invoice_id: invoice.id,
    action: 'Approved L1',
    actor: approver,
    role: 'Secretary',
    detail: `Advanced to Pending L2`,
  })
}

export async function approveInvoiceL2(invoice: Invoice, approver: string): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({ status: 'Ready for Payment', l2_approver: approver, l2_at: new Date().toISOString() })
    .eq('id', invoice.id)
  if (error) throw error
  await logAudit({
    invoice_id: invoice.id,
    action: 'Approved L2',
    actor: approver,
    role: 'President',
    detail: 'Final sign-off - Ready for Payment',
  })
}

export async function rejectInvoice(
  invoice: Invoice,
  reason: string,
  rejectedBy: string,
  level: 1 | 2,
): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({
      status: 'Rejected',
      rejected_by: rejectedBy,
      rejected_at: new Date().toISOString(),
      rejection_reason: reason,
    })
    .eq('id', invoice.id)
  if (error) throw error
  await logAudit({
    invoice_id: invoice.id,
    action: 'Rejected',
    actor: rejectedBy,
    role: level === 1 ? 'Secretary' : 'President',
    detail: reason,
  })
}

export async function recordTreasurerPayment(
  invoice: Invoice,
  draft: PaymentDraft,
  treasurer: string,
): Promise<void> {
  const { error } = await supabase
    .from('invoices')
    .update({
      status: 'Paid - Pending Recon',
      payment_mode: draft.payment_mode,
      payment_utr: draft.payment_utr.trim(),
      payment_date: draft.payment_date,
      paid_amount: draft.paid_amount,
      payment_proof_name: draft.payment_proof_name,
      payment_proof_type: draft.payment_proof_type,
      payment_proof_data: draft.payment_proof_data,
      payment_notes: draft.payment_notes || null,
      paid_at: new Date().toISOString(),
    })
    .eq('id', invoice.id)
  if (error) throw error
  await logAudit({
    invoice_id: invoice.id,
    action: invoice.status === 'Paid - Pending Recon' ? 'Payment Updated' : 'Payment Recorded',
    actor: treasurer,
    role: 'Treasurer',
    detail: `${draft.payment_mode} UTR ${draft.payment_utr} - ₹${draft.paid_amount.toLocaleString('en-IN')}`,
  })
}

export async function importBankTransactions(
  rows: { txn_date: string; narration: string; utr_ref: string; debit_amount: number }[],
): Promise<{ imported: number; duplicates: number }> {
  const { data: existing, error: e1 } = await supabase.from('bank_transactions').select('utr_ref')
  if (e1) throw e1
  const seen = new Set((existing ?? []).map((r) => r.utr_ref))
  const fresh = rows.filter((r) => {
    if (seen.has(r.utr_ref)) return false
    seen.add(r.utr_ref)
    return true
  })
  if (fresh.length === 0) return { imported: 0, duplicates: rows.length }
  const { error, data } = await supabase
    .from('bank_transactions')
    .insert(fresh)
    .select('id')
  if (error) throw error
  return { imported: data?.length ?? 0, duplicates: rows.length - fresh.length }
}

export async function getBankTransactions(): Promise<BankTransaction[]> {
  const { data, error } = await supabase
    .from('bank_transactions')
    .select('*')
    .order('txn_date', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as BankTransaction[]
}

export async function reconcileAndClose(
  invoice: Invoice,
  bankTxn: BankTransaction,
  treasurer: string,
): Promise<void> {
  const now = new Date().toISOString()
  const { error: e1 } = await supabase
    .from('invoices')
    .update({
      status: 'Closed' as InvoiceStatus,
      bank_utr: bankTxn.utr_ref,
      bank_debit_date: bankTxn.txn_date,
      bank_debit_amount: bankTxn.debit_amount,
      closed_at: now,
    })
    .eq('id', invoice.id)
  if (e1) throw e1
  const { error: e2 } = await supabase
    .from('bank_transactions')
    .update({ reconciled: true, invoice_id: invoice.id })
    .eq('id', bankTxn.id)
  if (e2) throw e2
  await logAudit({
    invoice_id: invoice.id,
    action: 'Reconciled & Closed',
    actor: treasurer,
    role: 'Treasurer',
    detail: `Matched to bank debit ${bankTxn.utr_ref}`,
  })
}
