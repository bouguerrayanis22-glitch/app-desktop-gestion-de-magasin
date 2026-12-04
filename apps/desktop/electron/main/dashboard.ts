import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La date sélectionnée est invalide.')
const amountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')

const closingInputSchema = z.object({
  date: dateSchema,
  counted: amountSchema,
  opening: amountSchema.optional(),
  note: z.string().trim().max(500).optional(),
})

const openingInputSchema = z.object({
  date: dateSchema,
  amount: amountSchema,
  note: z.string().trim().max(500).optional(),
})

export type CashClosingInput = z.input<typeof closingInputSchema>

export type CashClosingView = {
  id: number
  date: string
  opening: string
  expected: string
  counted: string
  difference: string
  createdAt: string
  cashier: string
  note: string | null
}

export type CashOpeningView = {
  id: number
  date: string
  amount: string
  note: string | null
  createdAt: string
  cashier: string
}

export type CashOpeningInput = z.input<typeof openingInputSchema>

export type CashClosingSummary = {
  id: number
  date: string
  cashier: string
  opening: string
  expected: string
  counted: string
  difference: string
  revenue: string
  grossProfit: string
}

export type CashClosingDetail = CashClosingSummary & {
  note: string | null
  cashSales: string
  refundsCash: string
  cashExpenses: string
  creditCollectionsCash: string
  saleCount: number
  sales: { id: number; ticketNo: string; createdAt: string; cashier: string; total: string }[]
}

export type DailyDashboardView = {
  date: string
  isToday: boolean
  revenue: string
  grossProfit: string | null
  saleCount: number
  itemsSold: number
  averageTicket: string
  creditGranted: string
  paymentBreakdown: { method: string; amount: string }[]
  cashSales: string
  cashRefunds: string
  supplierCashPayments: string
  employeeCashAdvances: string
  employeeSalaryPayments: string
  cashExpenses: string
  cashOtherOutflows: string
  closing: CashClosingView | null
  opening: CashOpeningView | null
  salesHistory: {
    id: number
    ticketNo: string
    createdAt: string
    cashier: string
    customer: string | null
    itemCount: number
    total: string
    paymentMethods: string[]
    status: string
    profit: string | null
  }[]
}

type DashboardDatabase = PrismaClient | Prisma.TransactionClient
type DateRange = { gte: Date; lt: Date }

function getDateRange(dateKey: string): DateRange {
  if (!dateSchema.safeParse(dateKey).success) {
    throw new DashboardValidationError('La date sélectionnée est invalide.')
  }
  const [year, month, day] = dateKey.split('-').map(Number)
  const start = new Date(year, month - 1, day)
  if (
    start.getFullYear() !== year ||
    start.getMonth() !== month - 1 ||
    start.getDate() !== day
  ) {
    throw new DashboardValidationError('La date sélectionnée est invalide.')
  }
  const end = new Date(year, month - 1, day + 1)
  return { gte: start, lt: end }
}

export function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function sumAmounts<T extends { amount: Prisma.Decimal }>(rows: T[]): Prisma.Decimal {
  return rows.reduce((total, row) => total.add(row.amount), new Prisma.Decimal(0))
}

async function getCashComponents(
  database: DashboardDatabase,
  range: DateRange,
  dateKey: string,
) {
  const [payments, returns, supplierPayments, employeeAdvances, salaryPayments, expenses] =
    await Promise.all([
    database.salePayment.findMany({
      where: { createdAt: range, method: 'CASH' },
      select: { amount: true },
    }),
    database.return.findMany({
      where: { createdAt: range, method: 'CASH' },
      select: { refundAmount: true },
    }),
    database.supplierPayment.findMany({
      where: { createdAt: range, method: 'CASH' },
      select: { amount: true },
    }),
    database.employeeAdvance.findMany({
      where: { createdAt: range, method: 'CASH' },
      select: { amount: true },
    }),
    database.salaryPayment.findMany({
      where: { paidAt: range, method: 'CASH' },
      select: { net: true },
    }),
    database.expense.findMany({
      where: { date: dateKey, method: 'CASH' },
      select: { amount: true },
    }),
  ])
  const cashExpenses = sumAmounts(expenses)
  const employeeCashAdvances = sumAmounts(employeeAdvances)
  const employeeSalaryPayments = salaryPayments.reduce(
    (total, payment) => total.add(payment.net),
    new Prisma.Decimal(0),
  )

  return {
    cashSales: sumAmounts(payments),
    cashRefunds: returns.reduce(
      (total, returned) => total.add(returned.refundAmount),
      new Prisma.Decimal(0),
    ),
    supplierCashPayments: sumAmounts(supplierPayments),
    employeeCashAdvances,
    employeeSalaryPayments,
    cashExpenses,
    cashOtherOutflows: sumAmounts(supplierPayments)
      .add(employeeCashAdvances)
      .add(employeeSalaryPayments)
      .add(cashExpenses),
  }
}

function toCashClosingView(closing: {
  id: number
  date: string
  opening: Prisma.Decimal
  expected: Prisma.Decimal
  counted: Prisma.Decimal
  difference: Prisma.Decimal
  createdAt: Date
  user: { username: string }
  note: string | null
}): CashClosingView {
  return {
    id: closing.id,
    date: closing.date,
    opening: closing.opening.toFixed(2),
    expected: closing.expected.toFixed(2),
    counted: closing.counted.toFixed(2),
    difference: closing.difference.toFixed(2),
    createdAt: closing.createdAt.toISOString(),
    cashier: closing.user.username,
    note: closing.note,
  }
}

function toCashOpeningView(opening: {
    id: number
    date: string
    amount: Prisma.Decimal
    note: string | null
    createdAt: Date
    user: { username: string }
  }): CashOpeningView {
    return {
      id: opening.id,
      date: opening.date,
      amount: opening.amount.toFixed(2),
      note: opening.note,
      createdAt: opening.createdAt.toISOString(),
      cashier: opening.user.username,
    }
}

export class DashboardValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DashboardValidationError'
  }
}

export class DashboardService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async getDailySummary(dateKey: string, includeAdminDetails: boolean): Promise<DailyDashboardView> {
    const range = getDateRange(dateKey)
    const [sales, payments, returns, cash, closing, opening] = await Promise.all([
      this.database.sale.findMany({
        where: { createdAt: range, status: { not: 'CANCELLED' } },
        select: {
          id: true,
          ticketNo: true,
          createdAt: true,
          status: true,
          total: true,
          dueAmount: true,
          customer: { select: { name: true } },
          user: { select: { username: true } },
          payments: { where: { note: null }, select: { amount: true, method: true } },
          items: { select: { quantity: true, unitCost: true, lineTotal: true } },
        },
      }),
      this.database.salePayment.findMany({
        where: { createdAt: range },
        select: { amount: true, method: true },
      }),
      this.database.return.findMany({
        where: { createdAt: range },
        select: {
          refundAmount: true,
          method: true,
          items: {
            select: {
              quantity: true,
              refundAmount: true,
              taxAmount: true,
              saleItem: { select: { unitCost: true } },
            },
          },
        },
      }),
      getCashComponents(this.database, range, dateKey),
      this.database.cashClosing.findUnique({
        where: { date: dateKey },
        include: { user: { select: { username: true } } },
      }),
      this.database.cashOpening.findUnique({
        where: { date: dateKey },
        include: { user: { select: { username: true } } },
      }),
    ])

    const salesTotal = sales.reduce((total, sale) => total.add(sale.total), new Prisma.Decimal(0))
    const received = sumAmounts(payments)
    const refunds = returns.reduce(
      (total, returned) => total.add(returned.refundAmount),
      new Prisma.Decimal(0),
    )
    const revenue = received.sub(refunds).toDecimalPlaces(2)
    const credits = sales.reduce((total, sale) => {
      const initiallyPaid = sumAmounts(sale.payments)
      return total.add(sale.total.sub(initiallyPaid))
    }, new Prisma.Decimal(0))
    const soldQuantity = sales.reduce(
      (total, sale) => total + sale.items.reduce((quantity, item) => quantity + item.quantity, 0),
      0,
    )
    const returnedQuantity = returns.reduce(
      (total, returned) =>
        total + returned.items.reduce((quantity, item) => quantity + item.quantity, 0),
      0,
    )

    let grossProfit: Prisma.Decimal | null = null
    if (includeAdminDetails) {
      const salesProfit = sales.reduce(
        (total, sale) =>
          total.add(
            sale.items.reduce(
              (saleTotal, item) =>
                saleTotal.add(item.lineTotal.sub(item.unitCost.mul(item.quantity))),
              new Prisma.Decimal(0),
            ),
          ),
        new Prisma.Decimal(0),
      )
      const returnsProfit = returns.reduce(
        (total, returned) =>
          total.add(
            returned.items.reduce(
              (returnTotal, item) =>
                returnTotal.add(
                  item.refundAmount
                    .sub(item.taxAmount)
                    .sub(item.saleItem.unitCost.mul(item.quantity)),
                ),
              new Prisma.Decimal(0),
            ),
          ),
        new Prisma.Decimal(0),
      )
      grossProfit = salesProfit.sub(returnsProfit).toDecimalPlaces(2)
    }

    const paymentTotals = new Map<string, Prisma.Decimal>()
    for (const payment of payments) {
      paymentTotals.set(
        payment.method,
        (paymentTotals.get(payment.method) ?? new Prisma.Decimal(0)).add(payment.amount),
      )
    }
    for (const returned of returns) {
      if (returned.method) {
        paymentTotals.set(
          returned.method,
          (paymentTotals.get(returned.method) ?? new Prisma.Decimal(0)).sub(returned.refundAmount),
        )
      }
    }

    const salesHistory = [...sales]
      .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
      .map((sale) => {
        const profit = includeAdminDetails
          ? sale.items.reduce(
              (total, item) =>
                total.add(item.lineTotal.sub(item.unitCost.mul(item.quantity))),
              new Prisma.Decimal(0),
            ).toDecimalPlaces(2)
          : null
        return {
          id: sale.id,
          ticketNo: sale.ticketNo,
          createdAt: sale.createdAt.toISOString(),
          cashier: sale.user.username,
          customer: sale.customer?.name ?? null,
          itemCount: sale.items.reduce((total, item) => total + item.quantity, 0),
          total: sale.total.toFixed(2),
          paymentMethods: [...new Set(sale.payments.map((payment) => payment.method))],
          status: sale.dueAmount.greaterThan(0) ? 'CREDIT' : sale.status,
          profit: profit?.toFixed(2) ?? null,
        }
      })

    return {
      date: dateKey,
      isToday: dateKey === getLocalDateKey(),
      revenue: revenue.toFixed(2),
      grossProfit: grossProfit?.toFixed(2) ?? null,
      saleCount: sales.length,
      itemsSold: soldQuantity - returnedQuantity,
      averageTicket: sales.length > 0
        ? salesTotal.div(sales.length).toDecimalPlaces(2).toFixed(2)
        : '0.00',
      creditGranted: credits.toDecimalPlaces(2).toFixed(2),
      paymentBreakdown: [...paymentTotals.entries()]
        .map(([method, amount]) => ({ method, amount: amount.toDecimalPlaces(2).toFixed(2) }))
        .sort((left, right) => left.method.localeCompare(right.method)),
      cashSales: cash.cashSales.toFixed(2),
      cashRefunds: cash.cashRefunds.toFixed(2),
      supplierCashPayments: includeAdminDetails ? cash.supplierCashPayments.toFixed(2) : '0.00',
      employeeCashAdvances: includeAdminDetails ? cash.employeeCashAdvances.toFixed(2) : '0.00',
      employeeSalaryPayments: includeAdminDetails ? cash.employeeSalaryPayments.toFixed(2) : '0.00',
      cashExpenses: includeAdminDetails ? cash.cashExpenses.toFixed(2) : '0.00',
      cashOtherOutflows: cash.cashOtherOutflows.toFixed(2),
      closing: closing ? toCashClosingView(closing) : null,
      opening: opening ? toCashOpeningView(opening) : null,
      salesHistory,
    }
  }

  async openCash(input: unknown, actorId: number): Promise<CashOpeningView> {
    const parsed = openingInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new DashboardValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations d’ouverture sont invalides.',
      )
    }
    const data = parsed.data
    if (data.date !== getLocalDateKey()) {
      throw new DashboardValidationError('Le fonds ne peut être enregistré que pour la journée en cours.')
    }
    return this.database.$transaction(async (transaction) => {
      const existing = await transaction.cashOpening.findUnique({ where: { date: data.date } })
      if (existing) {
        throw new DashboardValidationError('La caisse du jour est déjà ouverte.')
      }
      const amount = new Prisma.Decimal(data.amount)
      const opening = await transaction.cashOpening.create({
        data: {
          date: data.date,
          amount,
          note: data.note || null,
          userId: actorId,
        },
        include: { user: { select: { username: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CASH_OPENED',
          entity: 'cash_opening',
          entityId: opening.id,
          details: JSON.stringify({ date: data.date, amount: amount.toFixed(2), note: data.note || null }),
        },
      })
      return toCashOpeningView(opening)
    })
  }

  async listClosings(monthFrom?: string, monthTo?: string): Promise<CashClosingSummary[]> {
    const closings = await this.database.cashClosing.findMany({
      where: {
        ...(monthFrom && monthTo ? { date: { gte: monthFrom, lte: monthTo } } : {}),
      },
      include: { user: { select: { username: true } } },
      orderBy: { date: 'desc' },
    })
    const summaries: CashClosingSummary[] = []
    for (const closing of closings) {
      const range = getDateRange(closing.date)
      const [sales, returns] = await Promise.all([
        this.database.sale.findMany({
          where: { createdAt: range, status: { not: 'CANCELLED' } },
          select: { total: true, paid: true, payments: { select: { amount: true } }, items: { select: { lineTotal: true, unitCost: true, quantity: true } } },
        }),
        this.database.return.findMany({
          where: { createdAt: range },
          select: {
            items: {
              select: {
                quantity: true,
                refundAmount: true,
                taxAmount: true,
                saleItem: { select: { unitCost: true } },
              },
            },
          },
        }),
      ])
      const revenue = sales.reduce(
        (total, sale) => total.add(sale.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))),
        new Prisma.Decimal(0),
      )
      const salesProfit = sales.reduce(
        (total, sale) => total.add(sale.items.reduce(
          (sum, item) => sum.add(item.lineTotal.sub(item.unitCost.mul(item.quantity))),
          new Prisma.Decimal(0),
        )),
        new Prisma.Decimal(0),
      )
      const returnsProfit = returns.reduce(
        (total, returned) => total.add(returned.items.reduce(
          (sum, item) => sum.add(
            item.refundAmount.sub(item.taxAmount).sub(item.saleItem.unitCost.mul(item.quantity)),
          ),
          new Prisma.Decimal(0),
        )),
        new Prisma.Decimal(0),
      )
      const profit = salesProfit.sub(returnsProfit)
      summaries.push({
        id: closing.id,
        date: closing.date,
        cashier: closing.user.username,
        opening: closing.opening.toFixed(2),
        expected: closing.expected.toFixed(2),
        counted: closing.counted.toFixed(2),
        difference: closing.difference.toFixed(2),
        revenue: revenue.toDecimalPlaces(2).toFixed(2),
        grossProfit: profit.toDecimalPlaces(2).toFixed(2),
      })
    }
    return summaries
  }

  async closingDetail(id: number): Promise<CashClosingDetail | null> {
    const closing = await this.database.cashClosing.findUnique({
      where: { id },
      include: { user: { select: { username: true } } },
    })
    if (!closing) return null
    const range = getDateRange(closing.date)
    const [cash, sales, collections, returns] = await Promise.all([
      getCashComponents(this.database, range, closing.date),
      this.database.sale.findMany({
        where: { createdAt: range, status: { not: 'CANCELLED' } },
        include: {
          user: { select: { username: true } },
          items: { select: { lineTotal: true, unitCost: true, quantity: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.database.salePayment.findMany({
        where: { createdAt: range, method: 'CASH', note: 'Règlement de dette client' },
        select: { amount: true },
      }),
      this.database.return.findMany({
        where: { createdAt: range },
        select: {
          items: {
            select: {
              quantity: true,
              refundAmount: true,
              taxAmount: true,
              saleItem: { select: { unitCost: true } },
            },
          },
        },
      }),
    ])
    const salesProfit = sales.reduce(
      (total, sale) => total.add(sale.items.reduce(
        (sum, item) => sum.add(item.lineTotal.sub(item.unitCost.mul(item.quantity))),
        new Prisma.Decimal(0),
      )),
      new Prisma.Decimal(0),
    )
    const returnsProfit = returns.reduce(
      (total, returned) => total.add(returned.items.reduce(
        (sum, item) => sum.add(
          item.refundAmount.sub(item.taxAmount).sub(item.saleItem.unitCost.mul(item.quantity)),
        ),
        new Prisma.Decimal(0),
      )),
      new Prisma.Decimal(0),
    )
    const profit = salesProfit.sub(returnsProfit)
    const revenue = sales.reduce((total, sale) => total.add(sale.paid), new Prisma.Decimal(0))
    return {
      id: closing.id,
      date: closing.date,
      cashier: closing.user.username,
      opening: closing.opening.toFixed(2),
      expected: closing.expected.toFixed(2),
      counted: closing.counted.toFixed(2),
      difference: closing.difference.toFixed(2),
      revenue: revenue.toDecimalPlaces(2).toFixed(2),
      grossProfit: profit.toDecimalPlaces(2).toFixed(2),
      note: closing.note,
      cashSales: cash.cashSales.toFixed(2),
      refundsCash: cash.cashRefunds.toFixed(2),
      cashExpenses: cash.cashExpenses.toFixed(2),
      creditCollectionsCash: collections.reduce(
        (total, payment) => total.add(payment.amount),
        new Prisma.Decimal(0),
      ).toFixed(2),
      saleCount: sales.length,
      sales: sales.map((sale) => ({
        id: sale.id,
        ticketNo: sale.ticketNo,
        createdAt: sale.createdAt.toISOString(),
        cashier: sale.user.username,
        total: sale.total.toFixed(2),
      })),
    }
  }

  async correctOpening(input: unknown, actorId: number): Promise<CashOpeningView> {
    const parsed = openingInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new DashboardValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations d’ouverture sont invalides.',
      )
    }
    const data = parsed.data
    return this.database.$transaction(async (transaction) => {
      const existing = await transaction.cashOpening.findUnique({ where: { date: data.date } })
      if (!existing) throw new DashboardValidationError('Aucun fonds d’ouverture à corriger.')
      const before = existing.amount.toFixed(2)
      const amount = new Prisma.Decimal(data.amount)
      const opening = await transaction.cashOpening.update({
        where: { id: existing.id },
        data: { amount, note: data.note || null },
        include: { user: { select: { username: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CASH_OPENING_CORRECTED',
          entity: 'cash_opening',
          entityId: opening.id,
          details: JSON.stringify({ before, after: amount.toFixed(2), date: data.date, note: data.note || null }),
        },
      })
      return toCashOpeningView(opening)
    })
  }

  async closeCash(input: unknown, actorId: number): Promise<CashClosingView> {
    const parsed = closingInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new DashboardValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de clôture sont invalides.',
      )
    }
    const data = parsed.data
    const range = getDateRange(data.date)
    if (data.date !== getLocalDateKey()) {
      throw new DashboardValidationError('Seule la caisse de la journée en cours peut être clôturée.')
    }

    return this.database.$transaction(async (transaction) => {
      const existing = await transaction.cashClosing.findUnique({ where: { date: data.date } })
      if (existing) {
        throw new DashboardValidationError('La caisse de cette journée est déjà clôturée.')
      }
      const cash = await getCashComponents(transaction, range, data.date)
      const openingRecord = await transaction.cashOpening.findUnique({ where: { date: data.date } })
      let opening = openingRecord?.amount
      if (!opening) {
        if (!data.opening) {
          throw new DashboardValidationError('Saisissez le fonds d’ouverture avant de clôturer la caisse.')
        }
        opening = new Prisma.Decimal(data.opening)
      }
      const counted = new Prisma.Decimal(data.counted)
      const expected = opening
        .add(cash.cashSales)
        .sub(cash.cashRefunds)
        .sub(cash.supplierCashPayments)
        .sub(cash.employeeCashAdvances)
        .sub(cash.employeeSalaryPayments)
        .sub(cash.cashExpenses)
        .toDecimalPlaces(2)
      const difference = counted.sub(expected).toDecimalPlaces(2)
      const closing = await transaction.cashClosing.create({
        data: {
          date: data.date,
          opening,
          expected,
          counted,
          difference,
          userId: actorId,
          note: data.note || null,
        },
        include: { user: { select: { username: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CASH_CLOSED',
          entity: 'cash_closing',
          entityId: closing.id,
          details: JSON.stringify({
            date: data.date,
            opening: opening.toFixed(2),
            expected: expected.toFixed(2),
            counted: counted.toFixed(2),
            difference: difference.toFixed(2),
          }),
        },
      })
      return toCashClosingView(closing)
    })
  }
}
