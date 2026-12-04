import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '../../generated/prisma'
import { applyMigrations } from '../../electron/main/database'
import { DashboardService, getLocalDateKey } from '../../electron/main/dashboard'
import { SaleService } from '../../electron/main/sales'

describe('crédit client et recette journalière', () => {
  let directory: string
  let database: PrismaClient
  let sales: SaleService
  let dashboard: DashboardService
  let adminId: number
  let variantId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-credit-recette-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-credit-recette', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    const category = await database.category.create({
      data: { name: 'Crédit recette', normalizedName: 'credit-recette' },
    })
    const product = await database.product.create({
      data: {
        name: 'Article crédit',
        searchKey: 'article crédit',
        categoryId: category.id,
        variants: {
          create: {
            size: 'Unique',
            color: 'Noir',
            sku: 'LCL-CREDIT-RECETTE',
            searchKey: 'lcl-credit-recette',
            costPrice: '500.00',
            salePrice: '1500.00',
            stockQty: 3,
          },
        },
      },
      include: { variants: true },
    })
    variantId = product.variants[0].id
    sales = new SaleService(database)
    dashboard = new DashboardService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('exclut la vente à crédit de la recette du jour puis compte les versements le jour reçu', async () => {
    const sale = await sales.create(
      {
        discount: '0',
        customerName: 'Client crédit complet',
        lines: [{ variantId, quantity: 1 }],
        payments: [],
      },
      adminId,
    )
    expect(sale.paid).toBe('0.00')
    expect(sale.dueAmount).toBe('1500.00')
    expect(sale.payments).toHaveLength(0)

    const today = getLocalDateKey()
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    const yesterdayKey = getLocalDateKey(yesterday)
    await database.sale.update({
      where: { id: sale.id },
      data: { createdAt: new Date(`${yesterdayKey}T12:00:00`) },
    })

    const saleDay = await dashboard.getDailySummary(yesterdayKey, true)
    expect(saleDay.revenue).toBe('0.00')
    expect(saleDay.creditGranted).toBe('1500.00')

    await sales.payCustomerDebt(
      { saleId: sale.id, amount: '400.00', method: 'CASH' },
      adminId,
    )
    const paymentDay = await dashboard.getDailySummary(today, true)
    expect(paymentDay.revenue).toBe('400.00')
    expect(paymentDay.cashSales).toBe('400.00')
    expect((await sales.detail(sale.id, true))?.dueAmount).toBe('1100.00')
    expect((await sales.detail(sale.id, true))?.status).toBe('PARTIALLY_PAID')
  })
})
