import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { DashboardService, getLocalDateKey } from '../../electron/main/dashboard'
import { SaleService } from '../../electron/main/sales'

describe('tableau de bord journalier et clôture de caisse', () => {
  let directory: string
  let database: PrismaClient
  let dashboard: DashboardService
  let sales: SaleService
  let adminId: number
  let cashierId: number
  let variantId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-tableau-de-bord-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-tableau', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    const cashier = await database.user.create({
      data: { username: 'caissier-tableau', passwordHash: 'test-hash', role: 'CASHIER' },
    })
    cashierId = cashier.id
    const category = await database.category.create({
      data: { name: 'Tableau test', normalizedName: 'tableau-test' },
    })
    const product = await database.product.create({
      data: {
        name: 'Article tableau',
        searchKey: 'article tableau',
        categoryId: category.id,
        variants: {
          create: {
            size: 'M',
            color: 'Noir',
            sku: 'LCL-TABLEAU-1',
            searchKey: 'lcl-tableau-1',
            costPrice: '900.00',
            salePrice: '1500.00',
            stockQty: 4,
          },
        },
      },
      include: { variants: true },
    })
    variantId = product.variants[0].id
    dashboard = new DashboardService(database)
    sales = new SaleService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('agrège ventes et retours, clôture le montant exact et bloque les opérations après clôture', async () => {
    const date = getLocalDateKey()
    const saleInput = {
      discount: '100.00',
      lines: [{ variantId, quantity: 2 }],
      payments: [{ method: 'CASH' as const, amount: '2900.00' }],
    }
    await expect(sales.create(saleInput, cashierId, 'CASHIER'))
      .rejects.toThrow('Fonds de caisse non saisi')
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(4)

    const opening = await dashboard.openCash(
      { date, amount: '500.00', note: 'Ouverture de test' },
      adminId,
    )
    expect(opening).toMatchObject({ date, amount: '500.00', cashier: 'admin-tableau' })

    const sale = await sales.create(
      saleInput,
      cashierId,
      'CASHIER',
    )
    await sales.createReturn(
      {
        saleId: sale.id,
        reason: 'Retour article',
        method: 'CASH',
        lines: [{ saleItemId: sale.items[0].id, quantity: 1 }],
      },
      cashierId,
      'CASHIER',
    )
    const creditSale = await sales.create(
      {
        discount: '0',
        customerName: 'Client Tableau',
        lines: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: '500.00' }],
      },
      adminId,
    )
    await sales.payCustomerDebt(
      { saleId: creditSale.id, amount: '500.00', method: 'CASH' },
      cashierId,
      'CASHIER',
    )

    const summary = await dashboard.getDailySummary(date, true)
    expect(summary).toMatchObject({
      revenue: '2450.00',
      grossProfit: '1150.00',
      saleCount: 2,
      itemsSold: 2,
      averageTicket: '2200.00',
      creditGranted: '1000.00',
      cashSales: '3900.00',
      cashRefunds: '1450.00',
      supplierCashPayments: '0.00',
      employeeCashAdvances: '0.00',
      employeeSalaryPayments: '0.00',
      cashExpenses: '0.00',
      cashOtherOutflows: '0.00',
      opening: { date, amount: '500.00', cashier: 'admin-tableau' },
      closing: null,
    })
    expect(summary.paymentBreakdown).toEqual([{ method: 'CASH', amount: '2450.00' }])

    const closing = await dashboard.closeCash(
      { date, opening: '500.00', counted: '2900.00' },
      adminId,
    )
    expect(closing).toMatchObject({
      opening: '500.00',
      expected: '2950.00',
      counted: '2900.00',
      difference: '-50.00',
      cashier: 'admin-tableau',
    })
    expect((await dashboard.getDailySummary(date, true)).closing).toMatchObject(closing)
    expect((await dashboard.listClosings(date, date))[0].grossProfit).toBe('1150.00')
    expect((await dashboard.closingDetail(closing.id))?.grossProfit).toBe('1150.00')
    await expect(
      dashboard.closeCash({ date, opening: '0', counted: '0' }, adminId),
    ).rejects.toThrow('déjà clôturée')
    await expect(
      sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 1 }],
          payments: [{ method: 'CASH', amount: '1500.00' }],
        },
        adminId,
      ),
    ).rejects.toThrow('clôturée')
    expect(await database.sale.count()).toBe(2)
  })

  it('masque les bénéfices aux rôles sans permission financière et refuse une date invalide', async () => {
    const summary = await dashboard.getDailySummary(getLocalDateKey(), false)
    expect(summary.grossProfit).toBeNull()
    expect(summary.employeeSalaryPayments).toBe('0.00')
    expect(summary.cashExpenses).toBe('0.00')
    await expect(dashboard.getDailySummary('2026-02-30', true)).rejects.toThrow('invalide')
  })
})
