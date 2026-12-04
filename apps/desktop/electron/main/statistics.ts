import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Le mois sélectionné est invalide.')
const zero = () => new Prisma.Decimal(0)

type MonthTotals = {
  revenue: Prisma.Decimal
  grossProfit: Prisma.Decimal
  salesTotal: Prisma.Decimal
  saleCount: number
  itemsSold: number
}

type DimensionTotals = {
  name: string
  quantity: number
  revenue: Prisma.Decimal
  grossProfit: Prisma.Decimal
}

type DailyTotals = {
  date: string
  revenue: Prisma.Decimal
  grossProfit: Prisma.Decimal
  saleCount: number
  itemsSold: number
}

export type MonthlyStatisticsView = {
  month: string
  current: {
    revenue: string
    grossProfit: string
    expenses: string
    salaryExpenses: string
    purchaseTotal: string
    saleCount: number
    itemsSold: number
    averageTicket: string
  }
  previous: {
    revenue: string
    grossProfit: string
    saleCount: number
    itemsSold: number
  }
  changePercent: {
    revenue: string | null
    grossProfit: string | null
    saleCount: string | null
  }
  dailyTrend: {
    date: string
    revenue: string
    grossProfit: string
    saleCount: number
    itemsSold: number
  }[]
  lastTwelveMonths: { month: string; revenue: string; grossProfit: string }[]
  paymentBreakdown: { method: string; amount: string }[]
  categories: { name: string; quantity: number; revenue: string; grossProfit: string }[]
  topProducts: { id: number; name: string; quantity: number; revenue: string; grossProfit: string }[]
  mostProfitableProducts: { id: number; name: string; quantity: number; revenue: string; grossProfit: string }[]
  sizesAndColors: { size: string; color: string; quantity: number }[]
  sellers: { id: number; name: string; sales: number; revenue: string }[]
  peakHours: { hour: number; sales: number }[]
  peakDays: { day: string; sales: number }[]
  stock: { costValue: string; saleValue: string; potentialMargin: string }
  dormantProducts: { name: string; sku: string; stockQty: number }[]
  dormantPeriodDays: number
}

function getMonthStart(monthKey: string): Date {
  if (!monthSchema.safeParse(monthKey).success) {
    throw new StatisticsValidationError('Le mois sélectionné est invalide.')
  }
  const [year, month] = monthKey.split('-').map(Number)
  const start = new Date(year, month - 1, 1)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1) {
    throw new StatisticsValidationError('Le mois sélectionné est invalide.')
  }
  return start
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function getMonthTotals(months: Map<string, MonthTotals>, key: string): MonthTotals {
  let totals = months.get(key)
  if (!totals) {
    totals = {
      revenue: zero(),
      grossProfit: zero(),
      salesTotal: zero(),
      saleCount: 0,
      itemsSold: 0,
    }
    months.set(key, totals)
  }
  return totals
}

function getDailyTotals(days: Map<string, DailyTotals>, key: string): DailyTotals {
  let totals = days.get(key)
  if (!totals) {
    totals = {
      date: key,
      revenue: zero(),
      grossProfit: zero(),
      saleCount: 0,
      itemsSold: 0,
    }
    days.set(key, totals)
  }
  return totals
}

function getDimensionTotals<Key>(
  dimensions: Map<Key, DimensionTotals>,
  key: Key,
  name: string,
): DimensionTotals {
  let totals = dimensions.get(key)
  if (!totals) {
    totals = { name, quantity: 0, revenue: zero(), grossProfit: zero() }
    dimensions.set(key, totals)
  }
  return totals
}

function percentChange(current: number | Prisma.Decimal, previous: number | Prisma.Decimal): string | null {
  const currentValue = new Prisma.Decimal(current)
  const previousValue = new Prisma.Decimal(previous)
  if (previousValue.isZero()) return null
  return currentValue
    .sub(previousValue)
    .div(previousValue.abs())
    .mul(100)
    .toDecimalPlaces(2)
    .toFixed(2)
}

function dayName(date: Date): string {
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long' }).format(date)
}

function money(value: Prisma.Decimal): string {
  return value.toDecimalPlaces(2).toFixed(2)
}

export class StatisticsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StatisticsValidationError'
  }
}

export class StatisticsService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async getMonthlyStatistics(month: string): Promise<MonthlyStatisticsView> {
    const currentStart = getMonthStart(month)
    const nextMonthStart = new Date(currentStart.getFullYear(), currentStart.getMonth() + 1, 1)
    const previousStart = new Date(currentStart.getFullYear(), currentStart.getMonth() - 1, 1)
    const rollingStart = new Date(currentStart.getFullYear(), currentStart.getMonth() - 11, 1)
    const previousMonth = monthKey(previousStart)
    const dormantStart = new Date(nextMonthStart)
    dormantStart.setDate(dormantStart.getDate() - 90)
    const dormantRange = { gte: dormantStart, lt: nextMonthStart }

    const [
      sales,
      payments,
      returns,
      variants,
      dormantVariants,
      expenses,
      salaryExpenses,
      purchases,
    ] = await Promise.all([
      this.database.sale.findMany({
        where: {
          createdAt: { gte: rollingStart, lt: nextMonthStart },
          status: { not: 'CANCELLED' },
        },
        select: {
          total: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              username: true,
              employee: { select: { firstName: true, lastName: true } },
            },
          },
          items: {
            select: {
              quantity: true,
              lineTotal: true,
              unitCost: true,
              variant: {
                select: {
                  size: true,
                  color: true,
                  product: {
                    select: { id: true, name: true, category: { select: { name: true } } },
                  },
                },
              },
            },
          },
        },
      }),
      this.database.salePayment.findMany({
        where: { createdAt: { gte: currentStart, lt: nextMonthStart } },
        select: { amount: true, method: true, createdAt: true },
      }),
      this.database.return.findMany({
        where: { createdAt: { gte: rollingStart, lt: nextMonthStart } },
        select: {
          refundAmount: true,
          method: true,
          createdAt: true,
          items: {
            select: {
              quantity: true,
              refundAmount: true,
              taxAmount: true,
              saleItem: {
                select: {
                  unitCost: true,
                  variant: {
                    select: {
                      size: true,
                      color: true,
                      product: {
                        select: { id: true, name: true, category: { select: { name: true } } },
                      },
                    },
                  },
                  sale: {
                    select: {
                      user: {
                        select: {
                          id: true,
                          username: true,
                          employee: { select: { firstName: true, lastName: true } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.database.productVariant.findMany({
        where: { active: true, product: { active: true, deletedAt: null } },
        select: { stockQty: true, costPrice: true, salePrice: true },
      }),
      this.database.productVariant.findMany({
        where: {
          active: true,
          stockQty: { gt: 0 },
          product: { active: true, deletedAt: null },
          saleItems: {
            none: {
              sale: {
                createdAt: dormantRange,
                status: { not: 'CANCELLED' },
              },
            },
          },
        },
        orderBy: { stockQty: 'desc' },
        take: 10,
        select: {
          sku: true,
          stockQty: true,
          product: { select: { name: true } },
        },
      }),
      this.database.expense.findMany({
        where: { date: { gte: `${month}-01`, lt: `${monthKey(nextMonthStart)}-01` } },
        select: { amount: true },
      }),
      this.database.salaryPayment.findMany({
        where: { periodMonth: month },
        select: { base: true, commission: true, bonus: true, deductions: true },
      }),
      this.database.purchase.findMany({
        where: {
          OR: [
            { purchaseDate: { gte: `${month}-01`, lt: `${monthKey(nextMonthStart)}-01` } },
            { purchaseDate: null, createdAt: { gte: currentStart, lt: nextMonthStart } },
          ],
        },
        select: { total: true },
      }),
    ])

    const monthTotals = new Map<string, MonthTotals>()
    const firstMonth = new Date(rollingStart)
    while (firstMonth < nextMonthStart) {
      getMonthTotals(monthTotals, monthKey(firstMonth))
      firstMonth.setMonth(firstMonth.getMonth() + 1)
    }
    const dailyTotals = new Map<string, DailyTotals>()
    const dayCount = new Date(currentStart.getFullYear(), currentStart.getMonth() + 1, 0).getDate()
    for (let day = 1; day <= dayCount; day += 1) {
      const date = new Date(currentStart.getFullYear(), currentStart.getMonth(), day)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      getDailyTotals(dailyTotals, key)
    }

    const categoryTotals = new Map<string, DimensionTotals>()
    const productTotals = new Map<number, DimensionTotals>()
    const sizeColorTotals = new Map<string, { size: string; color: string; quantity: number }>()
    const sellerTotals = new Map<number, { name: string; sales: number; revenue: Prisma.Decimal }>()
    const paymentTotals = new Map<string, Prisma.Decimal>()
    const hourlySales = Array.from({ length: 24 }, () => 0)
    const weekdaySales = new Map<string, number>()

    for (const sale of sales) {
      const key = monthKey(sale.createdAt)
      const monthData = getMonthTotals(monthTotals, key)
      monthData.salesTotal = monthData.salesTotal.add(sale.total)
      monthData.revenue = monthData.revenue.add(sale.total)
      monthData.saleCount += 1
      const sellerName = sale.user.employee
        ? `${sale.user.employee.firstName} ${sale.user.employee.lastName}`.trim()
        : sale.user.username
      if (key === month) {
        const seller = sellerTotals.get(sale.user.id) ?? {
          name: sellerName,
          sales: 0,
          revenue: zero(),
        }
        seller.sales += 1
        seller.revenue = seller.revenue.add(sale.total)
        sellerTotals.set(sale.user.id, seller)
        hourlySales[sale.createdAt.getHours()] += 1
        const weekday = dayName(sale.createdAt)
        weekdaySales.set(weekday, (weekdaySales.get(weekday) ?? 0) + 1)
        const daily = getDailyTotals(
          dailyTotals,
          `${key}-${String(sale.createdAt.getDate()).padStart(2, '0')}`,
        )
        daily.saleCount += 1
        daily.revenue = daily.revenue.add(sale.total)
      }

      for (const item of sale.items) {
        const profit = item.lineTotal.sub(item.unitCost.mul(item.quantity))
        monthData.itemsSold += item.quantity
        monthData.grossProfit = monthData.grossProfit.add(profit)
        if (key === month) {
          const date = `${key}-${String(sale.createdAt.getDate()).padStart(2, '0')}`
          const daily = getDailyTotals(dailyTotals, date)
          daily.itemsSold += item.quantity
          daily.grossProfit = daily.grossProfit.add(profit)
          const category = getDimensionTotals(categoryTotals, item.variant.product.category.name, item.variant.product.category.name)
          category.quantity += item.quantity
          category.revenue = category.revenue.add(item.lineTotal)
          category.grossProfit = category.grossProfit.add(profit)
          const product = getDimensionTotals(
            productTotals,
            item.variant.product.id,
            item.variant.product.name,
          )
          product.quantity += item.quantity
          product.revenue = product.revenue.add(item.lineTotal)
          product.grossProfit = product.grossProfit.add(profit)
          const sizeColorKey = `${item.variant.size}\u0000${item.variant.color}`
          const sizeColor = sizeColorTotals.get(sizeColorKey) ?? {
            size: item.variant.size,
            color: item.variant.color,
            quantity: 0,
          }
          sizeColor.quantity += item.quantity
          sizeColorTotals.set(sizeColorKey, sizeColor)
        }
      }
    }

    for (const payment of payments) {
      const key = monthKey(payment.createdAt)
      if (key === month) {
        paymentTotals.set(
          payment.method,
          (paymentTotals.get(payment.method) ?? zero()).add(payment.amount),
        )
      }
    }

    for (const returned of returns) {
      const key = monthKey(returned.createdAt)
      const monthData = getMonthTotals(monthTotals, key)
      monthData.revenue = monthData.revenue.sub(returned.refundAmount)
      if (key === month) {
        const date = `${key}-${String(returned.createdAt.getDate()).padStart(2, '0')}`
        const daily = getDailyTotals(dailyTotals, date)
        daily.revenue = daily.revenue.sub(returned.refundAmount)
        if (returned.method) {
          paymentTotals.set(
            returned.method,
            (paymentTotals.get(returned.method) ?? zero()).sub(returned.refundAmount),
          )
        }
      }

      for (const item of returned.items) {
        const netRefund = item.refundAmount.sub(item.taxAmount)
        const returnProfit = netRefund.sub(item.saleItem.unitCost.mul(item.quantity))
        monthData.itemsSold -= item.quantity
        monthData.grossProfit = monthData.grossProfit.sub(returnProfit)
        if (key === month) {
          const date = `${key}-${String(returned.createdAt.getDate()).padStart(2, '0')}`
          const daily = getDailyTotals(dailyTotals, date)
          daily.itemsSold -= item.quantity
          daily.grossProfit = daily.grossProfit.sub(returnProfit)
          const categoryName = item.saleItem.variant.product.category.name
          const category = getDimensionTotals(categoryTotals, categoryName, categoryName)
          category.quantity -= item.quantity
          category.revenue = category.revenue.sub(netRefund)
          category.grossProfit = category.grossProfit.sub(returnProfit)
          const product = getDimensionTotals(
            productTotals,
            item.saleItem.variant.product.id,
            item.saleItem.variant.product.name,
          )
          product.quantity -= item.quantity
          product.revenue = product.revenue.sub(netRefund)
          product.grossProfit = product.grossProfit.sub(returnProfit)
          const sizeColorKey = `${item.saleItem.variant.size}\u0000${item.saleItem.variant.color}`
          const sizeColor = sizeColorTotals.get(sizeColorKey) ?? {
            size: item.saleItem.variant.size,
            color: item.saleItem.variant.color,
            quantity: 0,
          }
          sizeColor.quantity -= item.quantity
          sizeColorTotals.set(sizeColorKey, sizeColor)
          const sellerUser = item.saleItem.sale.user
          const sellerName = sellerUser.employee
            ? `${sellerUser.employee.firstName} ${sellerUser.employee.lastName}`.trim()
            : sellerUser.username
          const seller = sellerTotals.get(sellerUser.id) ?? {
            name: sellerName,
            sales: 0,
            revenue: zero(),
          }
          seller.revenue = seller.revenue.sub(item.refundAmount)
          sellerTotals.set(sellerUser.id, seller)
        }
      }
    }

    const current = getMonthTotals(monthTotals, month)
    const previous = getMonthTotals(monthTotals, previousMonth)
    const costValue = variants.reduce(
      (total, variant) => total.add(variant.costPrice.mul(variant.stockQty)),
      zero(),
    )
    const saleValue = variants.reduce(
      (total, variant) => total.add(variant.salePrice.mul(variant.stockQty)),
      zero(),
    )
    const roundedCurrentProfit = current.grossProfit.toDecimalPlaces(2)
    const currentExpenses = expenses.reduce(
      (total, expense) => total.add(expense.amount),
      zero(),
    ).toDecimalPlaces(2)
    const currentSalaryExpenses = salaryExpenses.reduce(
      (total, payment) =>
        total.add(payment.base).add(payment.commission).add(payment.bonus).sub(payment.deductions),
      zero(),
    ).toDecimalPlaces(2)
    const purchaseTotal = purchases.reduce(
      (total, purchase) => total.add(purchase.total),
      zero(),
    ).toDecimalPlaces(2)
    const currentRevenue = current.revenue.toDecimalPlaces(2)

    return {
      month,
      current: {
        revenue: money(currentRevenue),
        grossProfit: money(roundedCurrentProfit),
        expenses: money(currentExpenses),
        salaryExpenses: money(currentSalaryExpenses),
        purchaseTotal: money(purchaseTotal),
        saleCount: current.saleCount,
        itemsSold: current.itemsSold,
        averageTicket: current.saleCount > 0
          ? money(current.salesTotal.div(current.saleCount))
          : '0.00',
      },
      previous: {
        revenue: money(previous.revenue),
        grossProfit: money(previous.grossProfit),
        saleCount: previous.saleCount,
        itemsSold: previous.itemsSold,
      },
      changePercent: {
        revenue: percentChange(currentRevenue, previous.revenue),
        grossProfit: percentChange(roundedCurrentProfit, previous.grossProfit),
        saleCount: percentChange(current.saleCount, previous.saleCount),
      },
      dailyTrend: [...dailyTotals.values()].map((day) => ({
        date: day.date,
        revenue: money(day.revenue),
        grossProfit: money(day.grossProfit),
        saleCount: day.saleCount,
        itemsSold: day.itemsSold,
      })),
      lastTwelveMonths: [...monthTotals.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, totals]) => ({
          month: key,
          revenue: money(totals.revenue),
          grossProfit: money(totals.grossProfit),
        })),
      paymentBreakdown: [...paymentTotals.entries()]
        .map(([method, amount]) => ({ method, amount: money(amount) }))
        .sort((left, right) => left.method.localeCompare(right.method)),
      categories: [...categoryTotals.values()]
        .sort((left, right) => right.revenue.comparedTo(left.revenue))
        .map((item) => ({
          name: item.name,
          quantity: item.quantity,
          revenue: money(item.revenue),
          grossProfit: money(item.grossProfit),
        })),
      topProducts: [...productTotals.entries()]
        .sort((left, right) => right[1].quantity - left[1].quantity)
        .slice(0, 10)
        .map(([id, item]) => ({
          id,
          name: item.name,
          quantity: item.quantity,
          revenue: money(item.revenue),
          grossProfit: money(item.grossProfit),
        })),
      mostProfitableProducts: [...productTotals.entries()]
        .sort((left, right) => right[1].grossProfit.comparedTo(left[1].grossProfit))
        .slice(0, 10)
        .map(([id, item]) => ({
          id,
          name: item.name,
          quantity: item.quantity,
          revenue: money(item.revenue),
          grossProfit: money(item.grossProfit),
        })),
      sizesAndColors: [...sizeColorTotals.values()]
        .sort((left, right) => right.quantity - left.quantity),
      sellers: [...sellerTotals.entries()]
        .sort((left, right) => right[1].revenue.comparedTo(left[1].revenue))
        .map(([id, seller]) => ({
          id,
          name: seller.name,
          sales: seller.sales,
          revenue: money(seller.revenue),
        })),
      peakHours: hourlySales
        .map((salesCount, hour) => ({ hour, sales: salesCount }))
        .filter((entry) => entry.sales > 0)
        .sort((left, right) => right.sales - left.sales || left.hour - right.hour),
      peakDays: [...weekdaySales.entries()]
        .map(([day, salesCount]) => ({ day, sales: salesCount }))
        .sort((left, right) => right.sales - left.sales),
      stock: {
        costValue: money(costValue),
        saleValue: money(saleValue),
        potentialMargin: money(saleValue.sub(costValue)),
      },
      dormantProducts: dormantVariants.map((variant) => ({
        name: variant.product.name,
        sku: variant.sku,
        stockQty: variant.stockQty,
      })),
      dormantPeriodDays: 90,
    }
  }
}
