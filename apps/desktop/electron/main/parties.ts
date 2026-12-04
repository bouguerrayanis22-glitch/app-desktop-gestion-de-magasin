import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'
import { normalizeSearchText } from './products'

const optionalText = (limit: number) =>
  z.string().trim().max(limit).optional().transform((value) => value || undefined)

const contactSchema = z.object({
  name: z.string().trim().min(1, 'Le nom est obligatoire.').max(120),
  phone: optionalText(40),
  address: optionalText(300),
})

const idSchema = z.number().int().positive()

export type ContactInput = z.input<typeof contactSchema>

export type CustomerView = {
  id: number
  name: string
  phone: string | null
  address: string | null
  balance: string
  active: boolean
  saleCount: number
}

export type SupplierView = {
  id: number
  name: string
  phone: string | null
  address: string | null
  balance: string
  active: boolean
  purchaseCount: number
}

export type CustomerSaleHistoryView = {
  id: number
  ticketNo: string
  createdAt: string
  total: string
  paid: string
  dueAmount: string
  status: string
  returnedAmount: string
}

export type SupplierPurchaseHistoryView = {
  id: number
  invoiceNo: string | null
  createdAt: string
  total: string
  paidAmount: string
  dueAmount: string
  status: string
  payments: { amount: string; method: string; createdAt: string }[]
}

export type CustomerHistoryView = {
  customer: CustomerView
  sales: CustomerSaleHistoryView[]
  hasMore: boolean
}

export type SupplierHistoryView = {
  supplier: SupplierView
  purchases: SupplierPurchaseHistoryView[]
  hasMore: boolean
}

export class PartiesValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PartiesValidationError'
  }
}

function parseId(value: number): number {
  const parsed = idSchema.safeParse(value)
  if (!parsed.success) throw new PartiesValidationError('La fiche sélectionnée est invalide.')
  return parsed.data
}

function toCustomerView(customer: {
  id: number
  name: string
  phone: string | null
  address: string | null
  balance: Prisma.Decimal
  active: boolean
  _count: { sales: number }
}): CustomerView {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    balance: customer.balance.toFixed(2),
    active: customer.active,
    saleCount: customer._count.sales,
  }
}

function toSupplierView(supplier: {
  id: number
  name: string
  phone: string | null
  address: string | null
  balance: Prisma.Decimal
  active: boolean
  _count: { purchases: number }
}): SupplierView {
  return {
    id: supplier.id,
    name: supplier.name,
    phone: supplier.phone,
    address: supplier.address,
    balance: supplier.balance.toFixed(2),
    active: supplier.active,
    purchaseCount: supplier._count.purchases,
  }
}

export class PartiesService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async listCustomers(): Promise<CustomerView[]> {
    const customers = await this.database.customer.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { sales: true } } },
    })
    return customers.map(toCustomerView)
  }

  async createCustomer(input: unknown, actorId: number): Promise<CustomerView> {
    const data = this.parseContact(input)
    const customer = await this.database.$transaction(async (transaction) => {
      const saved = await transaction.customer.create({
        data: {
          name: data.name,
          phone: data.phone ?? null,
          address: data.address ?? null,
        },
        include: { _count: { select: { sales: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CUSTOMER_CREATED',
          entity: 'customer',
          entityId: saved.id,
          details: JSON.stringify({ name: saved.name, phone: saved.phone }),
        },
      })
      return saved
    })
    return toCustomerView(customer)
  }

  async updateCustomer(customerId: number, input: unknown, actorId: number): Promise<CustomerView> {
    const id = parseId(customerId)
    const data = this.parseContact(input)
    const customer = await this.database.$transaction(async (transaction) => {
      const saved = await transaction.customer.update({
        where: { id },
        data: {
          name: data.name,
          phone: data.phone ?? null,
          address: data.address ?? null,
        },
        include: { _count: { select: { sales: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CUSTOMER_UPDATED',
          entity: 'customer',
          entityId: id,
          details: JSON.stringify({ name: saved.name, phone: saved.phone }),
        },
      })
      return saved
    })
    return toCustomerView(customer)
  }

  async getCustomerHistory(customerId: number): Promise<CustomerHistoryView> {
    const id = parseId(customerId)
    const customer = await this.database.customer.findUnique({
      where: { id },
      include: { _count: { select: { sales: true } } },
    })
    if (!customer) throw new PartiesValidationError('Ce client n’existe plus.')
    const sales = await this.database.sale.findMany({
      where: { customerId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        ticketNo: true,
        createdAt: true,
        total: true,
        paid: true,
        dueAmount: true,
        status: true,
        returns: { select: { refundAmount: true } },
      },
    })
    return {
      customer: toCustomerView(customer),
      sales: sales.map((sale) => ({
        id: sale.id,
        ticketNo: sale.ticketNo,
        createdAt: sale.createdAt.toISOString(),
        total: sale.total.toFixed(2),
        paid: sale.paid.toFixed(2),
        dueAmount: sale.dueAmount.toFixed(2),
        status: sale.status,
        returnedAmount: sale.returns
          .reduce((total, returned) => total.add(returned.refundAmount), new Prisma.Decimal(0))
          .toFixed(2),
      })),
      hasMore: customer._count.sales > sales.length,
    }
  }

  async listSuppliers(): Promise<SupplierView[]> {
    const suppliers = await this.database.supplier.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { purchases: true } } },
    })
    return suppliers.map(toSupplierView)
  }

  async createSupplier(input: unknown, actorId: number): Promise<SupplierView> {
    const data = this.parseContact(input)
    const supplier = await this.database.$transaction(async (transaction) => {
      const saved = await transaction.supplier.create({
        data: {
          name: data.name,
          normalizedName: normalizeSearchText(data.name),
          phone: data.phone ?? null,
          address: data.address ?? null,
        },
        include: { _count: { select: { purchases: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SUPPLIER_CREATED',
          entity: 'supplier',
          entityId: saved.id,
          details: JSON.stringify({ name: saved.name, phone: saved.phone }),
        },
      })
      return saved
    })
    return toSupplierView(supplier)
  }

  async updateSupplier(supplierId: number, input: unknown, actorId: number): Promise<SupplierView> {
    const id = parseId(supplierId)
    const data = this.parseContact(input)
    const supplier = await this.database.$transaction(async (transaction) => {
      const saved = await transaction.supplier.update({
        where: { id },
        data: {
          name: data.name,
          normalizedName: normalizeSearchText(data.name),
          phone: data.phone ?? null,
          address: data.address ?? null,
        },
        include: { _count: { select: { purchases: true } } },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SUPPLIER_UPDATED',
          entity: 'supplier',
          entityId: id,
          details: JSON.stringify({ name: saved.name, phone: saved.phone }),
        },
      })
      return saved
    })
    return toSupplierView(supplier)
  }

  async getSupplierHistory(supplierId: number): Promise<SupplierHistoryView> {
    const id = parseId(supplierId)
    const supplier = await this.database.supplier.findUnique({
      where: { id },
      include: { _count: { select: { purchases: true } } },
    })
    if (!supplier) throw new PartiesValidationError('Ce fournisseur n’existe plus.')
    const purchases = await this.database.purchase.findMany({
      where: { supplierId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        invoiceNo: true,
        createdAt: true,
        total: true,
        paidAmount: true,
        dueAmount: true,
        status: true,
        payments: {
          orderBy: { createdAt: 'asc' },
          select: { amount: true, method: true, createdAt: true },
        },
      },
    })
    return {
      supplier: toSupplierView(supplier),
      purchases: purchases.map((purchase) => ({
        id: purchase.id,
        invoiceNo: purchase.invoiceNo,
        createdAt: purchase.createdAt.toISOString(),
        total: purchase.total.toFixed(2),
        paidAmount: purchase.paidAmount.toFixed(2),
        dueAmount: purchase.dueAmount.toFixed(2),
        status: purchase.status,
        payments: purchase.payments.map((payment) => ({
          amount: payment.amount.toFixed(2),
          method: payment.method,
          createdAt: payment.createdAt.toISOString(),
        })),
      })),
      hasMore: supplier._count.purchases > purchases.length,
    }
  }

  private parseContact(input: unknown): z.infer<typeof contactSchema> {
    const parsed = contactSchema.safeParse(input)
    if (!parsed.success) {
      throw new PartiesValidationError(
        parsed.error.issues[0]?.message ?? 'Les coordonnées saisies sont invalides.',
      )
    }
    return parsed.data
  }
}
