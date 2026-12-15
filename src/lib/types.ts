export type InvoiceStatus =
  | 'Pending L1'
  | 'Pending L2'
  | 'Ready for Payment'
  | 'Paid - Pending Recon'
  | 'Closed'
  | 'Rejected'

export const EXPENSE_CATEGORIES = [
  'Housekeeping',
  'Security Services',
  'Water Tanker',
  'DG Diesel',
  'Electricity & BESCOM/TSSPDCL',
  'Repairs & Maintenance',
  'Lift & STP AMC',
  'Festival & Events',
  'Admin & Other',
] as const

export const PAYMENT_MODES = ['NEFT/RTGS', 'IMPS', 'UPI', 'Cheque'] as const

export type Role = 'Estate Manager' | 'Secretary' | 'President' | 'Treasurer'

/** `Pending` = signed up but not yet given a committee role by the President. */
export type AppRole = Role | 'Pending'

export const COMMITTEE_ROLES: Role[] = ['Estate Manager', 'Secretary', 'President', 'Treasurer']
export const APP_ROLES: AppRole[] = ['Pending', ...COMMITTEE_ROLES]

export interface RolePerson {
  role: Role
  name: string
}

export const ROLE_PEOPLE: RolePerson[] = [
  { role: 'Estate Manager', name: 'Rakesh Sharma' },
  { role: 'Secretary', name: 'Meena Iyer' },
  { role: 'President', name: 'Anil Kapoor' },
  { role: 'Treasurer', name: 'Priya Nair' },
]

export interface ExtractionResult {
  is_readable: boolean
  confidence_score: number
  vendor_name: string | null
  vendor_gstin: string | null
  invoice_number: string | null
  invoice_date: string | null
  base_amount: number | null
  gst_amount: number | null
  total_amount: number | null
  suggested_category: string | null
}

export interface Invoice {
  id: string
  vendor_name: string
  vendor_gstin: string | null
  invoice_number: string
  invoice_date: string
  due_date: string | null
  category: string
  base_amount: number
  gst_amount: number
  total_amount: number
  tds_amount: number
  net_payable: number
  status: InvoiceStatus
  file_name: string | null
  file_type: string | null
  file_data: string | null
  extraction: ExtractionResult | null
  uploaded_by: string
  uploaded_at: string
  l1_approver: string | null
  l1_at: string | null
  l2_approver: string | null
  l2_at: string | null
  rejected_by: string | null
  rejected_at: string | null
  rejection_reason: string | null
  payment_mode: string | null
  payment_utr: string | null
  payment_date: string | null
  paid_amount: number | null
  payment_proof_name: string | null
  payment_proof_type: string | null
  payment_proof_data: string | null
  payment_notes: string | null
  paid_at: string | null
  bank_utr: string | null
  bank_debit_date: string | null
  bank_debit_amount: number | null
  closed_at: string | null
}

export interface BankTransaction {
  id: string
  txn_date: string
  narration: string
  utr_ref: string
  debit_amount: number
  reconciled: boolean
  invoice_id: string | null
  imported_at: string
}

export interface AuditEntry {
  id: string
  invoice_id: string | null
  action: string
  actor: string
  role: string | null
  detail: string | null
  created_at: string
}

export interface InvoiceDraft {
  vendor_name: string
  vendor_gstin: string
  invoice_number: string
  invoice_date: string
  due_date: string
  category: string
  base_amount: number
  gst_amount: number
  total_amount: number
  tds_amount: number
  file_name: string | null
  file_type: string | null
  file_data: string | null
  extraction: ExtractionResult | null
}

export interface PaymentDraft {
  payment_mode: string
  payment_utr: string
  payment_date: string
  paid_amount: number
  payment_proof_name: string | null
  payment_proof_type: string | null
  payment_proof_data: string | null
  payment_notes: string
}
