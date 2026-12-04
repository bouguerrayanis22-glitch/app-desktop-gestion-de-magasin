import bcrypt from 'bcryptjs'
import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'
import { getLocalDateKey } from './dashboard'

const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La date sélectionnée est invalide.')
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Le mois de paie est invalide.')
const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => value || undefined)

const employeeFieldsSchema = z.object({
  firstName: z.string().trim().min(1, 'Le prénom est obligatoire.').max(80),
  lastName: z.string().trim().min(1, 'Le nom est obligatoire.').max(80),
  phone: optionalText(40),
  address: optionalText(300),
  position: optionalText(100),
  hireDate: dateSchema,
  baseSalary: moneySchema,
  commissionRate: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Le taux de commission est invalide.')
    .refine((value) => Number(value) <= 100, 'Le taux de commission ne peut pas dépasser 100 %.'),
})

const createEmployeeSchema = employeeFieldsSchema
  .extend({
    username: z
      .string()
      .trim()
      .max(32)
      .optional()
      .transform((value) => value || undefined),
    password: z.string().optional().transform((value) => value || undefined),
    accountRole: z.enum(['CASHIER', 'STOCK_MANAGER']).default('CASHIER'),
  })
  .superRefine((employee, context) => {
    if (employee.username && !/^[a-zA-Z0-9._-]{3,32}$/.test(employee.username)) {
      context.addIssue({
        code: 'custom',
        message: 'Le nom de compte doit contenir 3 à 32 lettres, chiffres, points, tirets ou soulignés.',
        path: ['username'],
      })
    }
    if (employee.username && !employee.password) {
      context.addIssue({
        code: 'custom',
        message: 'Saisissez un mot de passe pour créer le compte de l’employé.',
        path: ['password'],
      })
    }
    if (!employee.username && employee.password) {
      context.addIssue({
        code: 'custom',
        message: 'Saisissez également le nom du compte de l’employé.',
        path: ['username'],
      })
    }
    if (
      employee.password &&
      (Array.from(employee.password).length < 6 ||
        new TextEncoder().encode(employee.password).length > 72)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Le mot de passe doit contenir au moins 6 caractères et ne pas dépasser 72 octets.',
        path: ['password'],
      })
    }
  })

const attendanceSchema = z
  .object({
    employeeId: z.number().int().positive(),
    workDate: dateSchema,
    status: z.enum(['PRESENT', 'ABSENT', 'LEAVE']),
    checkIn: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().or(z.literal('')),
    checkOut: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().or(z.literal('')),
    note: optionalText(500),
  })
  .superRefine((attendance, context) => {
    const checkIn = attendance.checkIn || undefined
    const checkOut = attendance.checkOut || undefined
    if (attendance.status === 'PRESENT' && !checkIn) {
      context.addIssue({
        code: 'custom',
        message: 'Indiquez l’heure d’arrivée pour une présence.',
        path: ['checkIn'],
      })
    }
    if (attendance.status !== 'PRESENT' && (checkIn || checkOut)) {
      context.addIssue({
        code: 'custom',
        message: 'Une absence ou un congé ne peut pas avoir d’horaires.',
        path: ['status'],
      })
    }
    if (checkOut && checkIn && checkOut <= checkIn) {
      context.addIssue({
        code: 'custom',
        message: 'L’heure de sortie doit suivre l’heure d’arrivée.',
        path: ['checkOut'],
      })
    }
  })

const advanceSchema = z.object({
  employeeId: z.number().int().positive(),
  amount: moneySchema.refine((value) => Number(value) > 0, 'L’avance doit être supérieure à zéro.'),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
  note: optionalText(500),
})

const payrollSchema = z.object({
  employeeId: z.number().int().positive(),
  periodMonth: monthSchema,
  bonus: moneySchema,
  deductions: moneySchema,
  advancesDeducted: moneySchema,
  method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
})

export type EmployeeInput = z.input<typeof createEmployeeSchema>
export type EmployeeUpdateInput = z.input<typeof employeeFieldsSchema>
export type SaveAttendanceInput = z.input<typeof attendanceSchema>
export type EmployeeAdvanceInput = z.input<typeof advanceSchema>
export type RecordPayrollInput = z.input<typeof payrollSchema>

export type EmployeeView = {
  id: number
  firstName: string
  lastName: string
  fullName: string
  phone: string | null
  address: string | null
  position: string | null
  hireDate: string
  baseSalary: string
  commissionRate: string
  active: boolean
  account: { id: number; username: string; role: string } | null
}

export type AttendanceView = {
  employeeId: number
  employeeName: string
  position: string | null
  workDate: string
  status: string | null
  checkIn: string | null
  checkOut: string | null
  note: string | null
}

export type EmployeeAdvanceView = {
  id: number
  employeeId: number
  amount: string
  repaidAmount: string
  outstanding: string
  method: string
  note: string | null
  createdAt: string
}

export type SalaryPaymentView = {
  id: number
  employeeId: number
  periodMonth: string
  base: string
  commission: string
  bonus: string
  deductions: string
  advancesDeducted: string
  net: string
  method: string
  paidAt: string
  paidBy: string
}

export type EmployeePayrollView = {
  employeeId: number
  name: string
  position: string | null
  baseSalary: string
  commissionRate: string
  salesRevenue: string
  returns: string
  commission: string
  outstandingAdvances: string
  paid: SalaryPaymentView | null
}

function getLocalDate(value: string): Date {
  if (!dateSchema.safeParse(value).success) {
    throw new EmployeeValidationError('La date sélectionnée est invalide.')
  }
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day, 12)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new EmployeeValidationError('La date sélectionnée est invalide.')
  }
  return date
}

function getMonthRange(monthKey: string): { start: Date; end: Date } {
  if (!monthSchema.safeParse(monthKey).success) {
    throw new EmployeeValidationError('Le mois de paie est invalide.')
  }
  const [year, month] = monthKey.split('-').map(Number)
  const start = new Date(year, month - 1, 1)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1) {
    throw new EmployeeValidationError('Le mois de paie est invalide.')
  }
  return { start, end: new Date(year, month, 1) }
}

function atTime(workDate: string, value: string | undefined): Date | null {
  if (!value) return null
  const date = getLocalDate(workDate)
  const [hour, minute] = value.split(':').map(Number)
  date.setHours(hour, minute, 0, 0)
  return date
}

function money(value: Prisma.Decimal): string {
  return value.toDecimalPlaces(2).toFixed(2)
}

function toEmployeeView(employee: {
  id: number
  firstName: string
  lastName: string
  phone: string | null
  address: string | null
  position: string | null
  hireDate: Date
  baseSalary: Prisma.Decimal
  commissionRate: Prisma.Decimal
  active: boolean
  user: { id: number; username: string; role: string } | null
}): EmployeeView {
  const fullName = `${employee.firstName} ${employee.lastName}`.trim()
  return {
    id: employee.id,
    firstName: employee.firstName,
    lastName: employee.lastName,
    fullName,
    phone: employee.phone,
    address: employee.address,
    position: employee.position,
    hireDate: getLocalDateKey(employee.hireDate),
    baseSalary: money(employee.baseSalary),
    commissionRate: money(employee.commissionRate),
    active: employee.active,
    account: employee.user,
  }
}

function toAdvanceView(advance: {
  id: number
  employeeId: number
  amount: Prisma.Decimal
  repaidAmount: Prisma.Decimal
  method: string
  note: string | null
  createdAt: Date
}): EmployeeAdvanceView {
  return {
    id: advance.id,
    employeeId: advance.employeeId,
    amount: money(advance.amount),
    repaidAmount: money(advance.repaidAmount),
    outstanding: money(advance.amount.sub(advance.repaidAmount)),
    method: advance.method,
    note: advance.note,
    createdAt: advance.createdAt.toISOString(),
  }
}

function toSalaryPaymentView(payment: {
  id: number
  employeeId: number
  periodMonth: string
  base: Prisma.Decimal
  commission: Prisma.Decimal
  bonus: Prisma.Decimal
  deductions: Prisma.Decimal
  advancesDeducted: Prisma.Decimal
  net: Prisma.Decimal
  method: string
  paidAt: Date
  createdBy: { username: string }
}): SalaryPaymentView {
  return {
    id: payment.id,
    employeeId: payment.employeeId,
    periodMonth: payment.periodMonth,
    base: money(payment.base),
    commission: money(payment.commission),
    bonus: money(payment.bonus),
    deductions: money(payment.deductions),
    advancesDeducted: money(payment.advancesDeducted),
    net: money(payment.net),
    method: payment.method,
    paidAt: payment.paidAt.toISOString(),
    paidBy: payment.createdBy.username,
  }
}

export class EmployeeValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmployeeValidationError'
  }
}

export class EmployeeService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async list(): Promise<EmployeeView[]> {
    const employees = await this.database.employee.findMany({
      orderBy: [{ active: 'desc' }, { lastName: 'asc' }, { firstName: 'asc' }],
      include: { user: { select: { id: true, username: true, role: true } } },
    })
    return employees.map(toEmployeeView)
  }

  async create(input: unknown, actorId: number): Promise<EmployeeView> {
    const parsed = createEmployeeSchema.safeParse(input)
    if (!parsed.success) {
      throw new EmployeeValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de l’employé sont invalides.',
      )
    }
    const data = parsed.data
    const passwordHash = data.username && data.password
      ? await bcrypt.hash(data.password, 12)
      : null
    const hireDate = getLocalDate(data.hireDate)

    return this.database.$transaction(async (transaction) => {
      const employee = await transaction.employee.create({
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          phone: data.phone ?? null,
          address: data.address ?? null,
          position: data.position ?? null,
          hireDate,
          baseSalary: new Prisma.Decimal(data.baseSalary),
          commissionRate: new Prisma.Decimal(data.commissionRate),
          ...(data.username && passwordHash
            ? {
                user: {
                  create: {
                    username: data.username.toLowerCase(),
                    passwordHash,
                    role: data.accountRole,
                  },
                },
              }
            : {}),
        },
        include: { user: { select: { id: true, username: true, role: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'EMPLOYEE_CREATED',
          entity: 'employee',
          entityId: employee.id,
          details: JSON.stringify({
            name: `${employee.firstName} ${employee.lastName}`.trim(),
            hasAccount: Boolean(employee.user),
            baseSalary: money(employee.baseSalary),
            commissionRate: money(employee.commissionRate),
          }),
        },
      })
      return toEmployeeView(employee)
    })
  }

  async update(employeeId: number, input: unknown, actorId: number): Promise<EmployeeView> {
    const parsed = employeeFieldsSchema.safeParse(input)
    if (!parsed.success) {
      throw new EmployeeValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de l’employé sont invalides.',
      )
    }
    const data = parsed.data
    const employee = await this.database.$transaction(async (transaction) => {
      const saved = await transaction.employee.update({
        where: { id: employeeId },
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          phone: data.phone ?? null,
          address: data.address ?? null,
          position: data.position ?? null,
          hireDate: getLocalDate(data.hireDate),
          baseSalary: new Prisma.Decimal(data.baseSalary),
          commissionRate: new Prisma.Decimal(data.commissionRate),
        },
        include: { user: { select: { id: true, username: true, role: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'EMPLOYEE_UPDATED',
          entity: 'employee',
          entityId: employeeId,
          details: JSON.stringify({
            name: `${saved.firstName} ${saved.lastName}`.trim(),
            baseSalary: money(saved.baseSalary),
            commissionRate: money(saved.commissionRate),
          }),
        },
      })
      return saved
    })
    return toEmployeeView(employee)
  }

  async setActive(employeeId: number, active: boolean, actorId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      const employee = await transaction.employee.update({
        where: { id: employeeId },
        data: { active, deletedAt: active ? null : new Date() },
        select: { id: true, user: { select: { id: true } } },
      })
      if (employee.user) {
        await transaction.user.update({
          where: { id: employee.user.id },
          data: { active, deletedAt: active ? null : new Date() },
        })
      }
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: active ? 'EMPLOYEE_REACTIVATED' : 'EMPLOYEE_DEACTIVATED',
          entity: 'employee',
          entityId: employeeId,
        },
      })
    })
  }

  async listAttendance(workDate: string): Promise<AttendanceView[]> {
    getLocalDate(workDate)
    const employees = await this.database.employee.findMany({
      where: { active: true, deletedAt: null },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      include: {
        attendance: {
          where: { workDate },
          take: 1,
        },
      },
    })
    return employees.map((employee) => {
      const record = employee.attendance[0]
      return {
        employeeId: employee.id,
        employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
        position: employee.position,
        workDate,
        status: record?.status ?? null,
        checkIn: record?.checkIn?.toISOString() ?? null,
        checkOut: record?.checkOut?.toISOString() ?? null,
        note: record?.note ?? null,
      }
    })
  }

  async saveAttendance(input: unknown, actorId: number): Promise<AttendanceView> {
    const parsed = attendanceSchema.safeParse(input)
    if (!parsed.success) {
      throw new EmployeeValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de présence sont invalides.',
      )
    }
    const data = parsed.data
    if (data.workDate !== getLocalDateKey()) {
      throw new EmployeeValidationError('Les présences ne peuvent être modifiées que pour aujourd’hui.')
    }
    const checkIn = atTime(data.workDate, data.checkIn || undefined)
    const checkOut = atTime(data.workDate, data.checkOut || undefined)
    return this.database.$transaction(async (transaction) => {
      const employee = await transaction.employee.findFirst({
        where: { id: data.employeeId, active: true, deletedAt: null },
        select: { id: true, firstName: true, lastName: true, position: true },
      })
      if (!employee) {
        throw new EmployeeValidationError('Cet employé est introuvable ou désactivé.')
      }
      const attendance = await transaction.attendance.upsert({
        where: { employeeId_workDate: { employeeId: employee.id, workDate: data.workDate } },
        create: {
          employeeId: employee.id,
          workDate: data.workDate,
          status: data.status,
          checkIn,
          checkOut,
          note: data.note ?? null,
        },
        update: {
          status: data.status,
          checkIn,
          checkOut,
          note: data.note ?? null,
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'ATTENDANCE_RECORDED',
          entity: 'attendance',
          entityId: attendance.id,
          details: JSON.stringify({ employeeId: employee.id, workDate: data.workDate, status: data.status }),
        },
      })
      return {
        employeeId: employee.id,
        employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
        position: employee.position,
        workDate: data.workDate,
        status: attendance.status,
        checkIn: attendance.checkIn?.toISOString() ?? null,
        checkOut: attendance.checkOut?.toISOString() ?? null,
        note: attendance.note,
      }
    })
  }

  async addAdvance(input: unknown, actorId: number): Promise<EmployeeAdvanceView> {
    const parsed = advanceSchema.safeParse(input)
    if (!parsed.success) {
      throw new EmployeeValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de l’avance sont invalides.',
      )
    }
    const data = parsed.data
    return this.database.$transaction(async (transaction) => {
      if (data.method === 'CASH') await this.assertCashDayOpen(transaction)
      const employee = await transaction.employee.findFirst({
        where: { id: data.employeeId, active: true, deletedAt: null },
        select: { id: true },
      })
      if (!employee) {
        throw new EmployeeValidationError('Cet employé est introuvable ou désactivé.')
      }
      const advance = await transaction.employeeAdvance.create({
        data: {
          employeeId: employee.id,
          createdById: actorId,
          amount: new Prisma.Decimal(data.amount),
          method: data.method,
          note: data.note ?? null,
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'EMPLOYEE_ADVANCE_CREATED',
          entity: 'employee_advance',
          entityId: advance.id,
          details: JSON.stringify({
            employeeId: employee.id,
            amount: money(advance.amount),
            method: advance.method,
          }),
        },
      })
      return toAdvanceView(advance)
    })
  }

  async getPayroll(periodMonth: string): Promise<EmployeePayrollView[]> {
    const { start, end } = getMonthRange(periodMonth)
    const employees = await this.database.employee.findMany({
      where: { active: true, deletedAt: null },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      include: {
        salaryPayments: {
          where: { periodMonth },
          include: { createdBy: { select: { username: true } } },
          take: 1,
        },
      },
    })
    const employeeIds = employees.map((employee) => employee.id)
    if (employeeIds.length === 0) return []

    const [sales, returns, advances] = await Promise.all([
      this.database.sale.findMany({
        where: {
          createdAt: { gte: start, lt: end },
          status: { not: 'CANCELLED' },
          user: { employeeId: { in: employeeIds } },
        },
        select: { total: true, user: { select: { employeeId: true } } },
      }),
      this.database.return.findMany({
        where: {
          createdAt: { gte: start, lt: end },
          sale: { status: { not: 'CANCELLED' }, user: { employeeId: { in: employeeIds } } },
        },
        select: {
          refundAmount: true,
          sale: { select: { user: { select: { employeeId: true } } } },
        },
      }),
      this.database.employeeAdvance.findMany({
        where: { employeeId: { in: employeeIds } },
        select: { employeeId: true, amount: true, repaidAmount: true },
      }),
    ])

    const revenueByEmployee = new Map<number, Prisma.Decimal>()
    const returnsByEmployee = new Map<number, Prisma.Decimal>()
    const advancesByEmployee = new Map<number, Prisma.Decimal>()
    for (const sale of sales) {
      const employeeId = sale.user.employeeId
      if (employeeId !== null) {
        revenueByEmployee.set(
          employeeId,
          (revenueByEmployee.get(employeeId) ?? new Prisma.Decimal(0)).add(sale.total),
        )
      }
    }
    for (const returned of returns) {
      const employeeId = returned.sale.user.employeeId
      if (employeeId !== null) {
        returnsByEmployee.set(
          employeeId,
          (returnsByEmployee.get(employeeId) ?? new Prisma.Decimal(0)).add(returned.refundAmount),
        )
      }
    }
    for (const advance of advances) {
      const outstanding = advance.amount.sub(advance.repaidAmount)
      if (outstanding.greaterThan(0)) {
        advancesByEmployee.set(
          advance.employeeId,
          (advancesByEmployee.get(advance.employeeId) ?? new Prisma.Decimal(0)).add(outstanding),
        )
      }
    }

    return employees.map((employee) => {
      const salesRevenue = revenueByEmployee.get(employee.id) ?? new Prisma.Decimal(0)
      const returnedAmount = returnsByEmployee.get(employee.id) ?? new Prisma.Decimal(0)
      const commissionBase = salesRevenue.sub(returnedAmount).greaterThan(0)
        ? salesRevenue.sub(returnedAmount)
        : new Prisma.Decimal(0)
      const commission = commissionBase
        .mul(employee.commissionRate)
        .div(100)
        .toDecimalPlaces(2)
      const paid = employee.salaryPayments[0]
      return {
        employeeId: employee.id,
        name: `${employee.firstName} ${employee.lastName}`.trim(),
        position: employee.position,
        baseSalary: money(employee.baseSalary),
        commissionRate: money(employee.commissionRate),
        salesRevenue: money(salesRevenue),
        returns: money(returnedAmount),
        commission: money(commission),
        outstandingAdvances: money(
          advancesByEmployee.get(employee.id) ?? new Prisma.Decimal(0),
        ),
        paid: paid ? toSalaryPaymentView(paid) : null,
      }
    })
  }

  async recordPayroll(input: unknown, actorId: number): Promise<SalaryPaymentView> {
    const parsed = payrollSchema.safeParse(input)
    if (!parsed.success) {
      throw new EmployeeValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de paie sont invalides.',
      )
    }
    const data = parsed.data
    const { start, end } = getMonthRange(data.periodMonth)

    return this.database.$transaction(async (transaction) => {
      if (data.method === 'CASH') await this.assertCashDayOpen(transaction)
      const employee = await transaction.employee.findUnique({
        where: { id: data.employeeId },
        select: {
          id: true,
          baseSalary: true,
          commissionRate: true,
          deletedAt: true,
        },
      })
      if (!employee || employee.deletedAt) {
        throw new EmployeeValidationError('Cet employé est introuvable ou archivé.')
      }
      const existing = await transaction.salaryPayment.findUnique({
        where: { employeeId_periodMonth: { employeeId: data.employeeId, periodMonth: data.periodMonth } },
      })
      if (existing) {
        throw new EmployeeValidationError('La paie de cet employé est déjà enregistrée pour ce mois.')
      }
      const [sales, returns] = await Promise.all([
        transaction.sale.findMany({
          where: {
            createdAt: { gte: start, lt: end },
            status: { not: 'CANCELLED' },
            user: { employeeId: employee.id },
          },
          select: { total: true },
        }),
        transaction.return.findMany({
          where: {
            createdAt: { gte: start, lt: end },
            sale: { status: { not: 'CANCELLED' }, user: { employeeId: employee.id } },
          },
          select: { refundAmount: true },
        }),
      ])
      const salesRevenue = sales.reduce(
        (total, sale) => total.add(sale.total),
        new Prisma.Decimal(0),
      )
      const returnAmount = returns.reduce(
        (total, returned) => total.add(returned.refundAmount),
        new Prisma.Decimal(0),
      )
      const commissionBase = salesRevenue.sub(returnAmount).greaterThan(0)
        ? salesRevenue.sub(returnAmount)
        : new Prisma.Decimal(0)
      const commission = commissionBase
        .mul(employee.commissionRate)
        .div(100)
        .toDecimalPlaces(2)
      const outstandingAdvances = await transaction.employeeAdvance.findMany({
        where: { employeeId: employee.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      const outstanding = outstandingAdvances.reduce(
        (total, advance) =>
          total.add(advance.amount.sub(advance.repaidAmount).greaterThan(0)
            ? advance.amount.sub(advance.repaidAmount)
            : new Prisma.Decimal(0)),
        new Prisma.Decimal(0),
      )
      const advanceDeduction = new Prisma.Decimal(data.advancesDeducted)
      if (advanceDeduction.greaterThan(outstanding)) {
        throw new EmployeeValidationError('La retenue dépasse le solde des avances de cet employé.')
      }
      const bonus = new Prisma.Decimal(data.bonus)
      const deductions = new Prisma.Decimal(data.deductions)
      const net = employee.baseSalary
        .add(commission)
        .add(bonus)
        .sub(deductions)
        .sub(advanceDeduction)
        .toDecimalPlaces(2)
      if (net.isNegative()) {
        throw new EmployeeValidationError('Les retenues dépassent le montant net à payer.')
      }
      const payment = await transaction.salaryPayment.create({
        data: {
          employeeId: employee.id,
          createdById: actorId,
          periodMonth: data.periodMonth,
          base: employee.baseSalary,
          commission,
          bonus,
          deductions,
          advancesDeducted: advanceDeduction,
          net,
          method: data.method,
        },
        include: { createdBy: { select: { username: true } } },
      })

      let remainingDeduction = advanceDeduction
      for (const advance of outstandingAdvances) {
        if (remainingDeduction.isZero()) break
        const available = advance.amount.sub(advance.repaidAmount)
        if (!available.greaterThan(0)) continue
        const applied = available.lessThan(remainingDeduction) ? available : remainingDeduction
        const updated = await transaction.employeeAdvance.updateMany({
          where: { id: advance.id, repaidAmount: advance.repaidAmount },
          data: { repaidAmount: { increment: applied } },
        })
        if (updated.count !== 1) {
          throw new EmployeeValidationError('Le solde d’une avance a changé. Actualisez puis réessayez.')
        }
        await transaction.salaryAdvanceDeduction.create({
          data: { salaryPaymentId: payment.id, advanceId: advance.id, amount: applied },
        })
        remainingDeduction = remainingDeduction.sub(applied)
      }
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SALARY_PAID',
          entity: 'salary_payment',
          entityId: payment.id,
          details: JSON.stringify({
            employeeId: employee.id,
            periodMonth: data.periodMonth,
            base: money(payment.base),
            commission: money(payment.commission),
            bonus: money(payment.bonus),
            deductions: money(payment.deductions),
            advancesDeducted: money(payment.advancesDeducted),
            net: money(payment.net),
            method: payment.method,
          }),
        },
      })
      return toSalaryPaymentView(payment)
    })
  }

  private async assertCashDayOpen(transaction: Prisma.TransactionClient): Promise<void> {
    const closing = await transaction.cashClosing.findUnique({
      where: { date: getLocalDateKey() },
      select: { id: true },
    })
    if (closing) {
      throw new EmployeeValidationError(
        'La caisse est clôturée pour aujourd’hui. Le paiement en espèces est bloqué.',
      )
    }
  }
}
