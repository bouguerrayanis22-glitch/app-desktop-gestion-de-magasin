import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import bcrypt from 'bcryptjs'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { DashboardService } from '../../electron/main/dashboard'
import { EmployeeService } from '../../electron/main/employees'

describe('gestion des employés et paie', () => {
  let directory: string
  let database: PrismaClient
  let employees: EmployeeService
  let adminId: number
  let employeeId: number
  let sellerId: number
  let periodMonth: string

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-employes-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-employes', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    employees = new EmployeeService(database)
    const date = new Date()
    periodMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    const created = await employees.create(
      {
        firstName: 'Nadia',
        lastName: 'Test',
        hireDate: `${periodMonth}-${String(date.getDate()).padStart(2, '0')}`,
        baseSalary: '1000.00',
        commissionRate: '10',
        username: 'seller-employe',
        password: 'mot-de-passe-de-test',
      },
      adminId,
    )
    employeeId = created.id
    sellerId = (await database.user.findUniqueOrThrow({
      where: { username: 'seller-employe' },
    })).id
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('hache le mot de passe du compte employé et calcule une commission nette des retours', async () => {
    const account = await database.user.findUniqueOrThrow({
      where: { username: 'seller-employe' },
    })
    expect(account.passwordHash).not.toBe('mot-de-passe-de-test')
    expect(await bcrypt.compare('mot-de-passe-de-test', account.passwordHash)).toBe(true)

    const date = new Date()
    const periodDate = new Date(date.getFullYear(), date.getMonth(), 10, 12)
    const sale = await database.sale.create({
      data: {
        ticketNo: `EMP-TEST-${Date.now()}`,
        userId: sellerId,
        subtotal: '10000.00',
        total: '10000.00',
        paid: '10000.00',
        createdAt: periodDate,
      },
    })
    await database.return.create({
      data: {
        ticketNo: `RET-EMP-TEST-${Date.now()}`,
        saleId: sale.id,
        userId: adminId,
        reason: 'Retour de test',
        refundAmount: '2000.00',
        method: 'BANK_TRANSFER',
        createdAt: periodDate,
      },
    })
    await employees.addAdvance(
      { employeeId, amount: '200.00', method: 'BANK_TRANSFER' },
      adminId,
    )

    const summary = await employees.getPayroll(periodMonth)
    expect(summary[0]).toMatchObject({
      salesRevenue: '10000.00',
      returns: '2000.00',
      commission: '800.00',
      outstandingAdvances: '200.00',
      paid: null,
    })
  })

  it('paie une seule fois le mois, déduit et trace les avances de façon atomique', async () => {
    const payment = await employees.recordPayroll(
      {
        employeeId,
        periodMonth,
        bonus: '100.00',
        deductions: '50.00',
        advancesDeducted: '150.00',
        method: 'BANK_TRANSFER',
      },
      adminId,
    )
    expect(payment).toMatchObject({
      base: '1000.00',
      commission: '800.00',
      bonus: '100.00',
      deductions: '50.00',
      advancesDeducted: '150.00',
      net: '1700.00',
    })
    const advance = await database.employeeAdvance.findFirstOrThrow({ where: { employeeId } })
    expect(advance.repaidAmount.toFixed(2)).toBe('150.00')
    expect(
      await database.salaryAdvanceDeduction.findMany({
        where: { salaryPaymentId: payment.id },
        select: { advanceId: true, amount: true },
      }),
    ).toHaveLength(1)

    await expect(
      employees.recordPayroll(
        {
          employeeId,
          periodMonth,
          bonus: '0',
          deductions: '0',
          advancesDeducted: '0',
          method: 'BANK_TRANSFER',
        },
        adminId,
      ),
    ).rejects.toThrow('déjà enregistrée')
    await expect(
      employees.recordPayroll(
        {
          employeeId,
          periodMonth: periodMonth.replace(/^\d{4}/, (year) => String(Number(year) + 1)),
          bonus: '0',
          deductions: '0',
          advancesDeducted: '51.00',
          method: 'BANK_TRANSFER',
        },
        adminId,
      ),
    ).rejects.toThrow('dépasse le solde')
    const futureMonth = periodMonth.replace(/^\d{4}/, (year) => String(Number(year) + 1))
    await expect(
      employees.recordPayroll(
        {
          employeeId,
          periodMonth: futureMonth,
          bonus: '0',
          deductions: '5000.00',
          advancesDeducted: '0',
          method: 'BANK_TRANSFER',
        },
        adminId,
      ),
    ).rejects.toThrow('retenues dépassent')
    expect(
      await database.salaryPayment.findUnique({
        where: { employeeId_periodMonth: { employeeId, periodMonth: futureMonth } },
      }),
    ).toBeNull()
  })

  it('inclut les avances et salaires en espèces dans la clôture et les bloque après fermeture', async () => {
    const date = new Date()
    const workDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const sale = await database.sale.create({
      data: {
        ticketNo: `EMP-CASH-${Date.now()}`,
        userId: sellerId,
        subtotal: '2000.00',
        total: '2000.00',
        paid: '2000.00',
      },
    })
    await database.salePayment.create({
      data: { saleId: sale.id, userId: sellerId, amount: '2000.00', method: 'CASH' },
    })
    await employees.addAdvance({ employeeId, amount: '20.00', method: 'CASH' }, adminId)
    const nextMonth = `${date.getFullYear() + 1}-${String(date.getMonth() + 1).padStart(2, '0')}`
    await employees.recordPayroll(
      {
        employeeId,
        periodMonth: nextMonth,
        bonus: '0',
        deductions: '0',
        advancesDeducted: '0',
        method: 'CASH',
      },
      adminId,
    )
    const dashboard = new DashboardService(database)
    const summary = await dashboard.getDailySummary(workDate, true)
    expect(summary).toMatchObject({
      cashSales: '2000.00',
      employeeCashAdvances: '20.00',
      employeeSalaryPayments: '1000.00',
    })
    const closing = await dashboard.closeCash(
      { date: workDate, opening: '0', counted: '980' },
      adminId,
    )
    expect(closing.expected).toBe('980.00')

    const saved = await employees.saveAttendance(
      {
        employeeId,
        workDate,
        status: 'PRESENT',
        checkIn: '09:00',
        checkOut: '17:00',
      },
      adminId,
    )
    expect(saved).toMatchObject({ employeeId, status: 'PRESENT', workDate })
    expect((await employees.listAttendance(workDate))[0]).toMatchObject({
      employeeId,
      status: 'PRESENT',
    })
    await expect(
      employees.saveAttendance(
        { employeeId, workDate, status: 'ABSENT', checkIn: '09:00' },
        adminId,
      ),
    ).rejects.toThrow('ne peut pas avoir d’horaires')

    await expect(
      employees.addAdvance({ employeeId, amount: '20', method: 'CASH' }, adminId),
    ).rejects.toThrow('caisse est clôturée')
    await expect(
      employees.recordPayroll(
        {
          employeeId,
          periodMonth: `${date.getFullYear() + 2}-${String(date.getMonth() + 1).padStart(2, '0')}`,
          bonus: '0',
          deductions: '0',
          advancesDeducted: '0',
          method: 'CASH',
        },
        adminId,
      ),
    ).rejects.toThrow('caisse est clôturée')
    expect(await database.employeeAdvance.count({ where: { employeeId } })).toBe(2)
  })

  it('accepte six caractères et rejette un mot de passe de compte employé trop court', async () => {
    const date = new Date()
    const hireDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const employeeInput = {
      firstName: 'Test',
      lastName: 'MotDePasse',
      hireDate,
      baseSalary: '1000.00',
      commissionRate: '0',
    }

    await expect(employees.create({
      ...employeeInput,
      username: 'vendeur-court',
      password: '12345',
    }, adminId)).rejects.toThrow('au moins 6 caractères')

    await employees.create({
      ...employeeInput,
      username: 'vendeur-six',
      password: '123456',
    }, adminId)
    const account = await database.user.findUniqueOrThrow({ where: { username: 'vendeur-six' } })
    expect(await bcrypt.compare('123456', account.passwordHash)).toBe(true)
  })
})
