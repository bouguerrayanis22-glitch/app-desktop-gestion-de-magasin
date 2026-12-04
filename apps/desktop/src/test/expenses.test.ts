import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { DashboardService, getLocalDateKey } from '../../electron/main/dashboard'
import { ExpenseService } from '../../electron/main/expenses'

describe('gestion des dépenses', () => {
  let directory: string
  let database: PrismaClient
  let expenses: ExpenseService
  let dashboard: DashboardService
  let adminId: number
  const date = getLocalDateKey()

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-depenses-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-depenses', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    expenses = new ExpenseService(database)
    dashboard = new DashboardService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('inclut les dépenses espèces dans la caisse et les bloque après clôture', async () => {
    await expenses.create(
      { date, category: 'Transport', amount: '50.00', method: 'CASH' },
      adminId,
    )
    await expenses.create(
      {
        date,
        category: 'Électricité',
        amount: '25.00',
        method: 'BANK_TRANSFER',
        description: 'Facture mensuelle',
      },
      adminId,
    )

    const adminSummary = await dashboard.getDailySummary(date, true)
    expect(adminSummary).toMatchObject({
      cashExpenses: '50.00',
      cashOtherOutflows: '50.00',
    })
    const cashierSummary = await dashboard.getDailySummary(date, false)
    expect(cashierSummary).toMatchObject({
      cashExpenses: '0.00',
      employeeSalaryPayments: '0.00',
      cashOtherOutflows: '50.00',
    })

    const closing = await dashboard.closeCash(
      { date, opening: '100.00', counted: '50.00' },
      adminId,
    )
    expect(closing.expected).toBe('50.00')
    await expect(
      expenses.create(
        { date, category: 'Nettoyage', amount: '5.00', method: 'CASH' },
        adminId,
      ),
    ).rejects.toThrow('caisse est clôturée')
    await expect(
      expenses.create(
        { date, category: 'Téléphone', amount: '10.00', method: 'BANK_TRANSFER' },
        adminId,
      ),
    ).resolves.toMatchObject({ amount: '10.00' })
    expect(await expenses.list(date.slice(0, 7))).toHaveLength(3)
  })

  it('valide les montants, dates et mois de consultation', async () => {
    const [year, month, day] = date.split('-').map(Number)
    const tomorrow = new Date(year, month - 1, day + 1)
    const futureDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`
    await expect(
      expenses.create(
        { date, category: 'Test', amount: '0', method: 'CASH' },
        adminId,
      ),
    ).rejects.toThrow('supérieur à zéro')
    await expect(
      expenses.create(
        { date: futureDate, category: 'Test', amount: '1.00', method: 'OTHER' },
        adminId,
      ),
    ).rejects.toThrow('futur')
    await expect(expenses.list('2026-13')).rejects.toThrow('invalide')
  })
})
