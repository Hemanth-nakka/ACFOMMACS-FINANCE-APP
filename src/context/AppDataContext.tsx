import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AuditEntry, BankTransaction, Invoice, Role } from '../lib/types'
import { useAuth } from './AuthContext'
import * as store from '../services/storageService'

interface AppData {
  invoices: Invoice[]
  auditLog: AuditEntry[]
  bankTxns: BankTransaction[]
  role: Role
  actorName: string
  refresh: () => Promise<void>
}

const Ctx = createContext<AppData | null>(null)

export function useAppData(): AppData {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAppData must be used within AppDataProvider')
  return ctx
}

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [bankTxns, setBankTxns] = useState<BankTransaction[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [inv, audit, bank] = await Promise.all([
        store.getInvoices(),
        store.getAuditLog(),
        store.getBankTransactions(),
      ])
      setInvoices(inv)
      setAuditLog(audit)
      setBankTxns(bank)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load data')
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // The Gate never renders this provider for Pending users; the database
  // enforces roles regardless of what the UI shows.
  const role: Role = user && user.role !== 'Pending' ? user.role : 'Estate Manager'
  const actorName = user?.name ?? 'Unknown'

  return (
    <Ctx.Provider value={{ invoices, auditLog, bankTxns, role, actorName, refresh }}>
      {error && (
        <div className="bg-rose-600 px-4 py-2 text-center text-sm text-white">
          Database error: {error}
        </div>
      )}
      {children}
    </Ctx.Provider>
  )
}
