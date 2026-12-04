import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { PurchaseService } from '../../electron/main/purchases'
import { StatisticsService } from '../../electron/main/statistics'

describe('statistiques mensuelles', () => {
  let directory: string
  let database: PrismaClient
  let statistics: StatisticsService
  let purchases: PurchaseService
  let userId: number
  let variantId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-statistiques-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const user = await database.user.create({
      data: { username: 'admin-statistiques', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    userId = user.id
    const category = await database.category.create({
      data: { name: 'Hauts', normalizedName: 'hauts' },
    })
    const product = await database.product.create({
      data: {
        name: 'Chemise test',
        searchKey: 'chemise test',
        categoryId: category.id,
        variants: {
          create: [
            {
              size: 'M',
              color: 'Bleu',
              sku: 'LCL-STATS-1',
              searchKey: 'lcl-stats-1',
              costPrice: '10.00',
              salePrice: '20.00',
              stockQty: 3,
            },
            {
              size: 'L',
              color: 'Rouge',
              sku: 'LCL-STATS-2',
              searchKey: 'lcl-stats-2',
              costPrice: '10.00',
              salePrice: '20.00',
              stockQty: 5,
            },
          ],
        },
      },
      include: { variants: true },
    })
    variantId = product.variants[0].id
    statistics = new StatisticsService(database)
    purchases = new PurchaseService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('calcule les indicateurs, retours, comparaisons et tendances avec les coûts historiques', async () => {
    const now = new Date()
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const currentSaleDate = new Date(now.getFullYear(), now.getMonth(), 5, 12)
    const returnDate = new Date(now.getFullYear(), now.getMonth(), 6, 12)
    const previousSaleDate = new Date(now.getFullYear(), now.getMonth() - 1, 10, 12)
    const currentSale = await database.sale.create({
      data: {
        ticketNo: 'VTE-STATS-CURRENT',
        userId,
        subtotal: '40.00',
        discount: '4.00',
        total: '36.00',
        paid: '36.00',
        status: 'COMPLETED',
        createdAt: currentSaleDate,
        items: {
          create: {
            variantId,
            quantity: 2,
            unitPrice: '20.00',
            unitCost: '10.00',
            discount: '4.00',
            lineTotal: '36.00',
          },
        },
      },
      include: { items: true },
    })
    await database.salePayment.create({
      data: {
        saleId: currentSale.id,
        userId,
        amount: '36.00',
        method: 'CASH',
        createdAt: currentSaleDate,
      },
    })
    const creditSale = await database.sale.create({
      data: {
        ticketNo: 'VTE-STATS-CREDIT',
        userId,
        subtotal: '100.00',
        discount: '0.00',
        total: '100.00',
        paid: '50.00',
        dueAmount: '50.00',
        status: 'PARTIALLY_PAID',
        createdAt: currentSaleDate,
        items: {
          create: {
            variantId,
            quantity: 1,
            unitPrice: '100.00',
            unitCost: '10.00',
            discount: '0.00',
            lineTotal: '100.00',
          },
        },
      },
    })
    await database.salePayment.createMany({
      data: [
        {
          saleId: creditSale.id,
          userId,
          amount: '20.00',
          method: 'CASH',
          createdAt: currentSaleDate,
        },
        {
          saleId: creditSale.id,
          userId,
          amount: '30.00',
          method: 'CASH',
          note: 'Règlement de dette client',
          createdAt: currentSaleDate,
        },
      ],
    })
    const previousSale = await database.sale.create({
      data: {
        ticketNo: 'VTE-STATS-PREVIOUS',
        userId,
        subtotal: '20.00',
        discount: '0.00',
        total: '20.00',
        paid: '20.00',
        status: 'COMPLETED',
        createdAt: previousSaleDate,
        items: {
          create: {
            variantId,
            quantity: 1,
            unitPrice: '20.00',
            unitCost: '10.00',
            discount: '0.00',
            lineTotal: '20.00',
          },
        },
      },
    })
    await database.salePayment.create({
      data: {
        saleId: previousSale.id,
        userId,
        amount: '20.00',
        method: 'CASH',
        createdAt: previousSaleDate,
      },
    })
    await database.return.create({
      data: {
        ticketNo: 'RET-STATS-CURRENT',
        saleId: currentSale.id,
        userId,
        reason: 'Retour de test',
        refundAmount: '18.00',
        method: 'CASH',
        createdAt: returnDate,
        items: {
          create: {
            saleItemId: currentSale.items[0].id,
            quantity: 1,
            refundAmount: '18.00',
          },
        },
      },
    })
    await database.expense.create({
      data: {
        date: `${currentMonth}-07`,
        category: 'Électricité',
        amount: '12.00',
        method: 'BANK_TRANSFER',
        createdById: userId,
      },
    })
    const employee = await database.employee.create({
      data: {
        firstName: 'Employé',
        lastName: 'Statistiques',
        hireDate: currentSaleDate,
        baseSalary: '1000.00',
        commissionRate: '0',
      },
    })
    await database.salaryPayment.create({
      data: {
        employeeId: employee.id,
        createdById: userId,
        periodMonth: currentMonth,
        base: '1000.00',
        commission: '100.00',
        bonus: '50.00',
        deductions: '25.00',
        advancesDeducted: '500.00',
        net: '625.00',
        method: 'BANK_TRANSFER',
      },
    })
    await purchases.createSimple(
      {
        supplierName: 'Fournisseur statistiques',
        total: '750.00',
        purchaseDate: `${currentMonth}-10`,
        notes: 'Achat séparé du bénéfice des ventes',
      },
      userId,
    )

    const report = await statistics.getMonthlyStatistics(currentMonth)
    expect(report.current).toMatchObject({
      revenue: '118.00',
      grossProfit: '98.00',
      expenses: '12.00',
      salaryExpenses: '1125.00',
      purchaseTotal: '750.00',
      saleCount: 2,
      itemsSold: 2,
      averageTicket: '68.00',
    })
    expect(report.previous).toMatchObject({
      revenue: '20.00',
      grossProfit: '10.00',
      saleCount: 1,
      itemsSold: 1,
    })
    expect(report.changePercent).toEqual({
      revenue: '490.00',
      grossProfit: '880.00',
      saleCount: '100.00',
    })
    expect(report.paymentBreakdown).toEqual([{ method: 'CASH', amount: '68.00' }])
    expect(report.categories).toMatchObject([
      { name: 'Hauts', quantity: 2, revenue: '118.00', grossProfit: '98.00' },
    ])
    expect(report.topProducts).toMatchObject([
      { name: 'Chemise test', quantity: 2, revenue: '118.00', grossProfit: '98.00' },
    ])
    expect(report.sizesAndColors).toEqual([{ size: 'M', color: 'Bleu', quantity: 2 }])
    expect(report.sellers).toMatchObject([
      { name: 'admin-statistiques', sales: 2, revenue: '118.00' },
    ])
    expect(report.peakHours).toEqual([{ hour: 12, sales: 2 }])
    expect(report.stock).toEqual({
      costValue: '80.00',
      saleValue: '160.00',
      potentialMargin: '80.00',
    })
    expect(report.dormantProducts).toContainEqual({
      name: 'Chemise test',
      sku: 'LCL-STATS-2',
      stockQty: 5,
    })
    expect(report.dailyTrend[currentSaleDate.getDate() - 1]).toMatchObject({
      revenue: '136.00',
      grossProfit: '106.00',
      saleCount: 2,
      itemsSold: 3,
    })
    expect(report.dailyTrend[returnDate.getDate() - 1]).toMatchObject({
      revenue: '-18.00',
      grossProfit: '-8.00',
      saleCount: 0,
      itemsSold: -1,
    })
    expect(report.lastTwelveMonths).toHaveLength(12)
    expect(report.lastTwelveMonths.find((entry) => entry.month === currentMonth)).toMatchObject({
      revenue: '118.00',
      grossProfit: '98.00',
    })
  })

  it('rejette un mois invalide', async () => {
    await expect(statistics.getMonthlyStatistics('2026-13')).rejects.toThrow('invalide')
  })
})
