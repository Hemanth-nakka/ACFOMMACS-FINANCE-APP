import { supabase } from '../lib/supabaseClient'
import type { AuditEntry, BankTransaction, Invoice, InvoiceDraft, PaymentDraft } from '../lib/types'

/*
 * All writes go through Postgres functions (see
 * supabase/migrations/20261215120000_lockdown_rls_and_workflow_rpcs.sql).
 * The database checks the caller's role, the invoice's current status, and
 * writes the audit entry in the same transaction. The actor is always the
 * signed-in user; it is never sent from the browser.
 */

async function call<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message || 'The database rejected this action.')
  return data as T
}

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

export async function createInvoice(draft: InvoiceDraft): Promise<string> {
  return call<string>('create_invoice', {
    p_vendor_name: draft.vendor_name,
    p_vendor_gstin: draft.vendor_gstin,
    p_invoice_number: draft.invoice_number,
    p_invoice_date: draft.invoice_date,
    p_due_date: draft.due_date || null,
    p_category: draft.category,
    p_base_amount: draft.base_amount,
    p_gst_amount: draft.gst_amount,
    p_total_amount: draft.total_amount,
    p_tds_amount: draft.tds_amount,
    p_file_name: draft.file_name,
    p_file_type: draft.file_type,
    p_file_data: draft.file_data,
    p_extraction: draft.extraction,
  })
}

export async function approveInvoiceL1(invoiceId: string): Promise<void> {
  await call('approve_invoice_l1', { p_invoice_id: invoiceId })
}

export async function approveInvoiceL2(invoiceId: string): Promise<void> {
  await call('approve_invoice_l2', { p_invoice_id: invoiceId })
}

export async function rejectInvoice(invoiceId: string, reason: string): Promise<void> {
  await call('reject_invoice', { p_invoice_id: invoiceId, p_reason: reason })
}

export async function recordTreasurerPayment(invoiceId: string, draft: PaymentDraft): Promise<void> {
  await call('record_payment', {
    p_invoice_id: invoiceId,
    p_payment_mode: draft.payment_mode,
    p_payment_utr: draft.payment_utr,
    p_payment_date: draft.payment_date,
    p_paid_amount: draft.paid_amount,
    p_proof_name: draft.payment_proof_name,
    p_proof_type: draft.payment_proof_type,
    p_proof_data: draft.payment_proof_data,
    p_notes: draft.payment_notes,
  })
}

export async function importBankTransactions(
  rows: { txn_date: string; narration: string; utr_ref: string; debit_amount: number }[],
): Promise<{ imported: number; duplicates: number }> {
  const data = await call<{ imported: number; duplicates: number }[]>('import_bank_transactions', {
    p_rows: rows,
  })
  return data?.[0] ?? { imported: 0, duplicates: rows.length }
}

export async function getBankTransactions(): Promise<BankTransaction[]> {
  const { data, error } = await supabase
    .from('bank_transactions')
    .select('*')
    .order('txn_date', { ascending: false })
  if (error) throw error
  return (data ?? []) as unknown as BankTransaction[]
}

export async function reconcileAndClose(invoiceId: string, bankTxnId: string): Promise<void> {
  await call('reconcile_invoice', { p_invoice_id: invoiceId, p_bank_txn_id: bankTxnId })
}
