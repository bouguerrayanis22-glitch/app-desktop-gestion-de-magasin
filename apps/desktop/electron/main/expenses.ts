import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'
import { getLocalDateKey } from './dashboard'

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La date de la dépense est invalide.')
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Le mois sélectionné est invalide.')
const amountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')

const createExpenseSchema = z.object({
  date: dateSchema,
  category: z.string().trim().min(1, 'La catégorie est obligatoire.').max(80),
  amount: amountSchema.refine((value) => Number(value) > 0, 'Le montant doit être supérieur à zéro.'),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
  description: z.string().trim().max(500).optional().transform((value) => value || undefined),
})

export type CreateExpenseInput = z.input<typeof createExpenseSchema>

export type ExpenseView = {
  id: number
  date: string
  category: string
  amount: string
  method: string
  description: string | null
  createdAt: string
  createdBy: string
}

export class ExpenseValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExpenseValidationError'
  }
}

function isValidDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day, 12)
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  )
}

function toExpenseView(expense: {
  id: number
  date: string
  category: string
  amount: Prisma.Decimal
  method: string
  description: string | null
  createdAt: Date
  createdBy: { username: string }
}): ExpenseView {
  return {
    id: expense.id,
    date: expense.date,
    category: expense.category,
    amount: expense.amount.toFixed(2),
    method: expense.method,
    description: expense.description,
    createdAt: expense.createdAt.toISOString(),
    createdBy: expense.createdBy.username,
  }
}

export class ExpenseService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async list(month: string): Promise<ExpenseView[]> {
    if (!monthSchema.safeParse(month).success) {
      throw new ExpenseValidationError('Le mois sélectionné est invalide.')
    }
    const [year, monthNumber] = month.split('-').map(Number)
    const firstOfMonth = new Date(year, monthNumber - 1, 1)
    if (firstOfMonth.getFullYear() !== year || firstOfMonth.getMonth() !== monthNumber - 1) {
      throw new ExpenseValidationError('Le mois sélectionné est invalide.')
    }
    const start = `${month}-01`
    const next = new Date(year, monthNumber, 1)
    const end = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`
    const expenses = await this.database.expense.findMany({
      where: { date: { gte: start, lt: end } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
      include: { createdBy: { select: { username: true } } },
    })
    return expenses.map(toExpenseView)
  }

  async create(input: unknown, actorId: number): Promise<ExpenseView> {
    const parsed = createExpenseSchema.safeParse(input)
    if (!parsed.success) {
      throw new ExpenseValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de la dépense sont invalides.',
      )
    }
    const data = parsed.data
    if (!isValidDate(data.date)) {
      throw new ExpenseValidationError('La date de la dépense est invalide.')
    }
    if (data.date > getLocalDateKey()) {
      throw new ExpenseValidationError('Une dépense ne peut pas être datée dans le futur.')
    }

    return this.database.$transaction(async (transaction) => {
      if (data.method === 'CASH') {
        const closing = await transaction.cashClosing.findUnique({
          where: { date: data.date },
          select: { id: true },
        })
        if (closing) {
          throw new ExpenseValidationError(
            'La caisse est clôturée pour cette journée. La dépense en espèces est bloquée.',
          )
        }
      }
      const expense = await transaction.expense.create({
        data: {
          date: data.date,
          category: data.category,
          amount: new Prisma.Decimal(data.amount),
          method: data.method,
          description: data.description ?? null,
          createdById: actorId,
        },
        include: { createdBy: { select: { username: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'EXPENSE_RECORDED',
          entity: 'expense',
          entityId: expense.id,
          details: JSON.stringify({
            date: expense.date,
            category: expense.category,
            amount: expense.amount.toFixed(2),
            method: expense.method,
          }),
        },
      })
      return toExpenseView(expense)
    })
  }
}
