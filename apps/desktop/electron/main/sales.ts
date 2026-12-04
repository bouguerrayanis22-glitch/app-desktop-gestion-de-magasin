import { randomUUID } from 'node:crypto'
import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { z } from 'zod'
import { getLocalDateKey } from './dashboard'
import type { ProductVariantView } from './products'
import { readSalesConfiguration, type PaymentMethodCode } from './settings'

const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')

const saleInputSchema = z
  .object({
    discount: moneySchema,
    customerName: z.string().trim().max(120).optional(),
    customerPhone: z
      .string()
      .trim()
      .max(40)
      .optional()
      .transform((value) => value || undefined),
    lines: z
      .array(
        z.object({
          variantId: z.number().int().positive(),
          quantity: z.number().int().min(1).max(10_000_000),
        }),
      )
      .min(1, 'Ajoutez au moins un article au panier.')
      .max(100),
    payments: z
      .array(
        z.object({
          method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
          amount: moneySchema.refine(
            (value) => Number(value) > 0,
            'Le montant de chaque paiement doit être supérieur à zéro.',
          ),
        }),
      )
      .max(4),
  })
  .superRefine((sale, context) => {
    const variants = new Set<number>()
    sale.lines.forEach((line, index) => {
      if (variants.has(line.variantId)) {
        context.addIssue({
          code: 'custom',
          message: 'Une variante ne peut apparaître qu’une fois dans le panier.',
          path: ['lines', index],
        })
      }
      variants.add(line.variantId)
    })
  })

export type CreateSaleInput = z.input<typeof saleInputSchema>

const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}, 'La date du filtre est invalide.')

const salesHistorySchema = z.object({
  fromDate: dateKeySchema,
  toDate: dateKeySchema,
  page: z.number().int().min(1).max(100_000),
}).superRefine((range, context) => {
  if (range.fromDate > range.toDate) {
    context.addIssue({ code: 'custom', message: 'La date de début doit précéder la date de fin.' })
  }
})

const SALES_HISTORY_PAGE_SIZE = 50
export type SaleHistoryInput = z.input<typeof salesHistorySchema>

const customerDebtPaymentSchema = z.object({
  saleId: z.number().int().positive(),
  amount: moneySchema.refine(
    (value) => Number(value) > 0,
    'Le montant du versement doit être supérieur à zéro.',
  ),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
})

export type CustomerDebtPaymentInput = z.input<typeof customerDebtPaymentSchema>

const createReturnSchema = z
  .object({
    saleId: z.number().int().positive(),
    reason: z.string().trim().min(3, 'Indiquez le motif du retour.').max(500),
    method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
    lines: z
      .array(
        z.object({
          saleItemId: z.number().int().positive(),
          quantity: z.number().int().min(1).max(10_000_000),
        }),
      )
      .min(1, 'Sélectionnez au moins un article à retourner.')
      .max(100),
  })
  .superRefine((input, context) => {
    const saleItems = new Set<number>()
    input.lines.forEach((line, index) => {
      if (saleItems.has(line.saleItemId)) {
        context.addIssue({
          code: 'custom',
          message: 'Chaque article de la vente doit apparaître une seule fois dans le retour.',
          path: ['lines', index],
        })
      }
      saleItems.add(line.saleItemId)
    })
  })

export type CreateReturnInput = z.input<typeof createReturnSchema>

const parkedSaleSchema = z.object({
  name: z.string().trim().max(80).optional(),
  discount: moneySchema,
  creditSale: z.boolean(),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  lines: z.array(
    z.object({
      variantId: z.number().int().positive(),
      quantity: z.number().int().min(1).max(10_000_000),
    }),
  ).min(1).max(100),
  payments: z.array(
    z.object({
      method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
      amount: z.union([z.literal(''), moneySchema]),
    }),
  ).max(4),
}).superRefine((sale, context) => {
  if (new Set(sale.lines.map((line) => line.variantId)).size !== sale.lines.length) {
    context.addIssue({
      code: 'custom',
      message: 'Une variante ne peut apparaître qu’une seule fois dans le panier.',
      path: ['lines'],
    })
  }
})

function parseParkedSale(data: string): z.output<typeof parkedSaleSchema> {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    throw new SaleValidationError('Le panier mis en attente est illisible; supprimez-le puis réessayez.')
  }
  const parsed = parkedSaleSchema.safeParse(value)
  if (!parsed.success) {
    throw new SaleValidationError('Le panier mis en attente est invalide; supprimez-le puis réessayez.')
  }
  return parsed.data
}

export type ParkedSaleInput = z.input<typeof parkedSaleSchema>

export type ParkedSaleSummary = {
  id: number
  name: string
  itemCount: number
  createdAt: string
}

export type ResumedParkedSale = {
  id: number
  name: string
  discount: string
  creditSale: boolean
  customerName: string
  customerPhone: string
  lines: {
    variant: ProductVariantView
    productName: string
    quantity: number
  }[]
  payments: { method: PaymentMethodCode; amount: string }[]
}

export type ReturnView = {
  id: number
  ticketNo: string
  reason: string
  refundAmount: string
  taxAmount: string
  method: string | null
  createdAt: string
}

export type CreateReturnResult = {
  sale: SaleView
  returned: ReturnView
}

export type SaleView = {
  id: number
  ticketNo: string
  subtotal: string
  discount: string
  taxAmount: string
  vatRate: string
  vatIncludedInPrice: boolean
  total: string
  paid: string
  dueAmount: string
  customerName: string | null
  status: string
  createdAt: string
  cashier: string
  payments: { id: number; amount: string; method: string }[]
  returnedAmount: string
  returnsCount: number
  items: {
    id: number
    quantity: number
    unitPrice: string
    discount: string
    taxAmount: string
    lineTotal: string
    sku: string
    productName: string
    size: string
    color: string
    returnedQty: number
    returnableQuantity: number
    unitCost: string | null
  }[]
}

export type SaleHistoryPage = {
  sales: SaleView[]
  total: number
  page: number
  pageCount: number
}

export class SaleValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SaleValidationError'
  }
}

function toSaleView(sale: {
  id: number
  ticketNo: string
  subtotal: Prisma.Decimal
  discount: Prisma.Decimal
  taxAmount: Prisma.Decimal
  vatRate: Prisma.Decimal
  vatIncludedInPrice: boolean
  total: Prisma.Decimal
  paid: Prisma.Decimal
  status: string
  createdAt: Date
  user: { username: string; employee: { firstName: string; lastName: string } | null }
  payments: { id: number; amount: Prisma.Decimal; method: string }[]
  returns: { refundAmount: Prisma.Decimal }[]
  dueAmount: Prisma.Decimal
  customer: { name: string } | null
  items: {
    id: number
    quantity: number
    unitPrice: Prisma.Decimal
    discount: Prisma.Decimal
    taxAmount: Prisma.Decimal
    lineTotal: Prisma.Decimal
    returnedQty: number
    unitCost: Prisma.Decimal
    variant: {
      sku: string
      size: string
      color: string
      product: { name: string }
    }
  }[]
}, includeCost = false): SaleView {
  return {
    id: sale.id,
    ticketNo: sale.ticketNo,
    subtotal: sale.subtotal.toFixed(2),
    discount: sale.discount.toFixed(2),
    taxAmount: sale.taxAmount.toFixed(2),
    vatRate: sale.vatRate.toFixed(2),
    vatIncludedInPrice: sale.vatIncludedInPrice,
    total: sale.total.toFixed(2),
    paid: sale.paid.toFixed(2),
    dueAmount: sale.dueAmount.toFixed(2),
    customerName: sale.customer?.name ?? null,
    returnedAmount: sale.returns
      .reduce((sum, returned) => sum.add(returned.refundAmount), new Prisma.Decimal(0))
      .toFixed(2),
    returnsCount: sale.returns.length,
    status: sale.status,
    createdAt: sale.createdAt.toISOString(),
    cashier: sale.user.employee
      ? `${sale.user.employee.firstName} ${sale.user.employee.lastName}`.trim()
      : sale.user.username,
    payments: sale.payments.map((payment) => ({
      id: payment.id,
      amount: payment.amount.toFixed(2),
      method: payment.method,
    })),
    items: sale.items.map((item) => ({
      id: item.id,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      discount: item.discount.toFixed(2),
      taxAmount: item.taxAmount.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
      sku: item.variant.sku,
      productName: item.variant.product.name,
      size: item.variant.size,
      color: item.variant.color,
      returnedQty: item.returnedQty,
      returnableQuantity: item.quantity - item.returnedQty,
      unitCost: includeCost ? item.unitCost.toFixed(2) : null,
    })),
  }
}

function includeSaleDetails() {
  return {
    user: {
      select: {
        username: true,
        employee: { select: { firstName: true, lastName: true } },
      },
    },
    payments: { orderBy: { createdAt: 'asc' as const } },
    customer: { select: { name: true } },
    returns: { select: { refundAmount: true } },
    items: {
      include: {
        variant: {
          select: {
            sku: true,
            size: true,
            color: true,
            product: { select: { name: true } },
          },
        },
      },
    },
  }
}

function assertEnabledPaymentMethods(
  methods: PaymentMethodCode[],
  enabledMethods: Set<string>,
): void {
  if (methods.some((method) => !enabledMethods.has(method))) {
    throw new SaleValidationError('Un mode de paiement choisi n’est plus disponible. Actualisez la caisse.')
  }
}

function allocateCents(total: bigint, weights: bigint[]): bigint[] {
  const denominator = weights.reduce((sum, weight) => sum + weight, 0n)
  if (denominator === 0n) return weights.map(() => 0n)
  const shares = weights.map((weight) => (total * weight) / denominator)
  let remainder = total - shares.reduce((sum, share) => sum + share, 0n)
  for (let index = 0; remainder > 0n; index = (index + 1) % shares.length) {
    if (weights[index] > 0n) {
      shares[index] += 1n
      remainder -= 1n
    }
  }
  return shares
}

export class SaleService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async listParkedSales(userId: number): Promise<ParkedSaleSummary[]> {
    const records = await this.database.parkedSale.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, name: true, data: true, createdAt: true },
    })
    return records.map((record) => ({
      id: record.id,
      name: record.name,
      itemCount: parseParkedSale(record.data).lines.reduce(
        (total, line) => total + line.quantity,
        0,
      ),
      createdAt: record.createdAt.toISOString(),
    }))
  }

  async saveParkedSale(input: unknown, userId: number): Promise<ParkedSaleSummary> {
    const parsed = parkedSaleSchema.safeParse(input)
    if (!parsed.success) {
      throw new SaleValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations du panier sont invalides.',
      )
    }
    const name = parsed.data.name?.trim() || `Panier ${new Date().toLocaleString('fr-FR')}`
    const saved = await this.database.$transaction(async (transaction) => {
      const parkedCount = await transaction.parkedSale.count({ where: { userId } })
      if (parkedCount >= 50) {
        throw new SaleValidationError('La limite de 50 paniers en attente est atteinte.')
      }
      const record = await transaction.parkedSale.create({
        data: { userId, name, data: JSON.stringify(parsed.data) },
        select: { id: true, name: true, data: true, createdAt: true },
      })
      await transaction.auditLog.create({
        data: {
          userId,
          action: 'SALE_PARKED',
          entity: 'parked_sale',
          entityId: record.id,
          details: JSON.stringify({ name: record.name, lineCount: parsed.data.lines.length }),
        },
      })
      return record
    })
    return {
      id: saved.id,
      name: saved.name,
      itemCount: parsed.data.lines.reduce((total, line) => total + line.quantity, 0),
      createdAt: saved.createdAt.toISOString(),
    }
  }

  async resumeParkedSale(id: number, userId: number): Promise<ResumedParkedSale> {
    return this.database.$transaction(async (transaction) => {
      const record = await transaction.parkedSale.findFirst({
        where: { id, userId },
      })
      if (!record) throw new SaleValidationError('Ce panier n’existe plus ou n’est pas accessible.')
      const data = parseParkedSale(record.data)
      const variants = await transaction.productVariant.findMany({
        where: {
          id: { in: data.lines.map((line) => line.variantId) },
          active: true,
          product: { active: true, deletedAt: null },
        },
        select: {
          id: true,
          size: true,
          color: true,
          barcode: true,
          sku: true,
          salePrice: true,
          stockQty: true,
          minStock: true,
          product: { select: { name: true } },
        },
      })
      if (variants.length !== data.lines.length) {
        throw new SaleValidationError('Un produit du panier a été désactivé ou supprimé. Actualisez le panier.')
      }
      const variantsById = new Map(variants.map((variant) => [variant.id, variant]))
      const lines = data.lines.map((line) => {
        const variant = variantsById.get(line.variantId)
        if (!variant) {
          throw new SaleValidationError('Une variante du panier est introuvable.')
        }
        if (variant.stockQty < line.quantity) {
          throw new SaleValidationError(
            `Stock insuffisant pour « ${variant.product.name} »; modifiez le panier avant de reprendre.`,
          )
        }
        return {
          variant: {
            id: variant.id,
            size: variant.size,
            color: variant.color,
            barcode: variant.barcode,
            sku: variant.sku,
            costPrice: null,
            salePrice: variant.salePrice.toFixed(2),
            stockQty: variant.stockQty,
            minStock: variant.minStock,
          },
          productName: variant.product.name,
          quantity: line.quantity,
        }
      })
      await transaction.parkedSale.delete({ where: { id: record.id } })
      await transaction.auditLog.create({
        data: {
          userId,
          action: 'SALE_RESUMED',
          entity: 'parked_sale',
          entityId: record.id,
          details: JSON.stringify({ name: record.name }),
        },
      })
      return {
        id: record.id,
        name: record.name,
        discount: data.discount,
        creditSale: data.creditSale,
        customerName: data.customerName ?? '',
        customerPhone: data.customerPhone ?? '',
        lines,
        payments: data.payments,
      }
    })
  }

  async deleteParkedSale(id: number, userId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      const record = await transaction.parkedSale.deleteMany({ where: { id, userId } })
      if (record.count !== 1) {
        throw new SaleValidationError('Ce panier n’existe plus ou n’est pas accessible.')
      }
      await transaction.auditLog.create({
        data: {
          userId,
          action: 'SALE_PARKED_DELETED',
          entity: 'parked_sale',
          entityId: id,
        },
      })
    })
  }

  async list(includeCost = false): Promise<SaleView[]> {
    const sales = await this.database.sale.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: includeSaleDetails(),
    })
    return sales.map((sale) => toSaleView(sale, includeCost))
  }

  async listHistory(input: unknown, includeCost = false): Promise<SaleHistoryPage> {
    const parsed = salesHistorySchema.safeParse(input)
    if (!parsed.success) {
      throw new SaleValidationError(
        parsed.error.issues[0]?.message ?? 'Les dates du filtre sont invalides.',
      )
    }

    const { fromDate, toDate, page } = parsed.data
    const [fromYear, fromMonth, fromDay] = fromDate.split('-').map(Number)
    const [toYear, toMonth, toDay] = toDate.split('-').map(Number)
    const where = {
      createdAt: {
        gte: new Date(fromYear, fromMonth - 1, fromDay),
        lt: new Date(toYear, toMonth - 1, toDay + 1),
      },
    }
    const total = await this.database.sale.count({ where })
    const records = await this.database.sale.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * SALES_HISTORY_PAGE_SIZE,
      take: SALES_HISTORY_PAGE_SIZE,
      include: includeSaleDetails(),
    })

    return {
      sales: records.map((sale) => toSaleView(sale, includeCost)),
      total,
      page,
      pageCount: Math.ceil(total / SALES_HISTORY_PAGE_SIZE),
    }
  }

  async detail(id: number, includeCost: boolean): Promise<SaleView | null> {
    const sale = await this.database.sale.findUnique({
      where: { id },
      include: includeSaleDetails(),
    })
    return sale ? toSaleView(sale, includeCost) : null
  }

  async create(input: unknown, actorId: number, actorRole = 'ADMIN'): Promise<SaleView> {
    const parsed = saleInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new SaleValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de la vente sont invalides.',
      )
    }

    const data = parsed.data
    const lineSubtotals = data.lines.map(({ quantity, variantId }) => ({
      quantity,
      variantId,
      subtotal: new Prisma.Decimal(0),
    }))
    const discount = new Prisma.Decimal(data.discount)

    return this.database.$transaction(async (transaction) => {
      await this.assertCashDayOpen(transaction, actorRole)
      const configuration = await readSalesConfiguration(transaction)
      assertEnabledPaymentMethods(
        data.payments.map((payment) => payment.method),
        new Set(
          configuration.paymentMethods
            .filter((method) => method.enabled)
            .map((method) => method.value),
        ),
      )
      const variants = await transaction.productVariant.findMany({
        where: {
          id: { in: data.lines.map((line) => line.variantId) },
          active: true,
          product: { active: true, deletedAt: null },
        },
        select: {
          id: true,
          sku: true,
          stockQty: true,
          costPrice: true,
          salePrice: true,
          size: true,
          color: true,
          product: { select: { name: true } },
        },
      })
      if (variants.length !== data.lines.length) {
        throw new SaleValidationError('Une variante sélectionnée est introuvable ou désactivée.')
      }

      const variantsById = new Map(variants.map((variant) => [variant.id, variant]))
      for (const line of lineSubtotals) {
        const variant = variantsById.get(line.variantId)
        if (!variant) throw new SaleValidationError('Une variante du panier est introuvable.')
        line.subtotal = variant.salePrice.mul(line.quantity).toDecimalPlaces(2)
        if (variant.stockQty < line.quantity) {
          throw new SaleValidationError(
            `Stock insuffisant pour « ${variant.product.name} » (${variant.size}, ${variant.color}). Disponible : ${variant.stockQty}.`,
          )
        }
      }

      const subtotal = lineSubtotals.reduce(
        (total, line) => total.add(line.subtotal),
        new Prisma.Decimal(0),
      )
      if (discount.greaterThan(subtotal)) {
        throw new SaleValidationError('La remise ne peut pas dépasser le sous-total.')
      }
      const amountBeforeTax = subtotal.sub(discount).toDecimalPlaces(2)
      const vatRate = configuration.vatEnabled
        ? new Prisma.Decimal(configuration.vatRate)
        : new Prisma.Decimal(0)
      const taxAmount = configuration.vatEnabled
        ? configuration.vatIncludedInPrice
          ? amountBeforeTax
              .mul(vatRate)
              .div(new Prisma.Decimal(100).add(vatRate))
              .toDecimalPlaces(2)
          : amountBeforeTax.mul(vatRate).div(100).toDecimalPlaces(2)
        : new Prisma.Decimal(0)
      const total = configuration.vatIncludedInPrice
        ? amountBeforeTax
        : amountBeforeTax.add(taxAmount).toDecimalPlaces(2)
      if (total.isZero()) {
        throw new SaleValidationError('Le total de la vente doit être supérieur à zéro.')
      }
      const paid = data.payments.reduce(
        (sum, payment) => sum.add(new Prisma.Decimal(payment.amount)),
        new Prisma.Decimal(0),
      ).toDecimalPlaces(2)
      if (paid.greaterThan(total)) {
        throw new SaleValidationError('La somme des paiements ne peut pas dépasser le total de la vente.')
      }
      const dueAmount = total.sub(paid).toDecimalPlaces(2)
      if (dueAmount.greaterThan(0) && !data.customerName?.trim()) {
        throw new SaleValidationError('Le nom du client est obligatoire pour une vente à crédit.')
      }

      let customerId: number | null = null
      const customerName = data.customerName?.trim()
      const customerPhone = data.customerPhone?.trim()
      if (customerName) {
        const customer = customerPhone
          ? await transaction.customer.upsert({
              where: { phone: customerPhone },
              create: { name: customerName, phone: customerPhone },
              update: {},
              select: { id: true },
            })
          : await transaction.customer.create({
              data: { name: customerName },
              select: { id: true },
            })
        customerId = customer.id
      }

      const discountInCents = BigInt(discount.mul(100).toFixed(0))
      const subtotalInCents = BigInt(subtotal.mul(100).toFixed(0))
      const lineTotalsInCents = lineSubtotals.map((line) =>
        BigInt(line.subtotal.mul(100).toFixed(0)),
      )
      const discountShares = lineTotalsInCents.map((lineTotal) =>
        subtotalInCents === 0n ? 0n : (discountInCents * lineTotal) / subtotalInCents,
      )
      let remainingDiscount =
        discountInCents - discountShares.reduce((sum, share) => sum + share, 0n)
      for (let index = 0; remainingDiscount > 0n; index = (index + 1) % discountShares.length) {
        if (discountShares[index] < lineTotalsInCents[index]) {
          discountShares[index] += 1n
          remainingDiscount -= 1n
        }
      }
      const netLineWeights = lineTotalsInCents.map((lineTotal, index) =>
        lineTotal - discountShares[index],
      )
      const taxShares = allocateCents(BigInt(taxAmount.mul(100).toFixed(0)), netLineWeights)

      const sale = await transaction.sale.create({
        data: {
          ticketNo: `TEMP-${randomUUID()}`,
          userId: actorId,
          customerId,
          subtotal,
          discount,
          taxAmount,
          vatRate,
          vatIncludedInPrice: configuration.vatIncludedInPrice,
          total,
          paid,
          dueAmount,
          status: dueAmount.isZero() ? 'COMPLETED' : paid.isZero() ? 'UNPAID' : 'PARTIALLY_PAID',
        },
        select: { id: true, createdAt: true },
      })
      const ticketNo = `VTE-${sale.createdAt.toISOString().slice(0, 10).replace(/-/g, '')}-${String(sale.id).padStart(6, '0')}`

      for (let index = 0; index < data.lines.length; index += 1) {
        const line = data.lines[index]
        const variant = variantsById.get(line.variantId)
        if (!variant) throw new SaleValidationError('Une variante du panier est introuvable.')
        const afterQty = variant.stockQty - line.quantity
        const updateResult = await transaction.productVariant.updateMany({
          where: {
            id: variant.id,
            stockQty: variant.stockQty,
            active: true,
          },
          data: { stockQty: { decrement: line.quantity } },
        })
        if (updateResult.count !== 1) {
          throw new SaleValidationError('Le stock a changé pendant la vente. Actualisez puis réessayez.')
        }

        const discountShare = new Prisma.Decimal(discountShares[index].toString()).div(100)
        const lineTotal = new Prisma.Decimal(
          (
            lineTotalsInCents[index] -
            discountShares[index] -
            (configuration.vatIncludedInPrice ? taxShares[index] : 0n)
          ).toString(),
        ).div(100)
        await transaction.saleItem.create({
          data: {
            saleId: sale.id,
            variantId: variant.id,
            quantity: line.quantity,
            unitPrice: variant.salePrice,
            unitCost: variant.costPrice,
            discount: discountShare,
            taxAmount: new Prisma.Decimal(taxShares[index].toString()).div(100),
            lineTotal,
          },
        })
        await transaction.stockMovement.create({
          data: {
            variantId: variant.id,
            userId: actorId,
            type: 'SALE',
            quantity: -line.quantity,
            beforeQty: variant.stockQty,
            afterQty,
            referenceType: 'SALE',
            referenceId: sale.id,
            note: ticketNo,
          },
        })
      }

      await transaction.salePayment.createMany({
        data: data.payments.map((payment) => ({
          saleId: sale.id,
          userId: actorId,
          amount: new Prisma.Decimal(payment.amount),
          method: payment.method,
        })),
      })
      if (dueAmount.greaterThan(0) && customerId !== null) {
        await transaction.customer.update({
          where: { id: customerId },
          data: { balance: { increment: dueAmount } },
        })
      }
      await transaction.sale.update({
        where: { id: sale.id },
        data: { ticketNo },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SALE_COMPLETED',
          entity: 'sale',
          entityId: sale.id,
          details: JSON.stringify({
            ticketNo,
            subtotal: subtotal.toFixed(2),
            discount: discount.toFixed(2),
            taxAmount: taxAmount.toFixed(2),
            vatRate: vatRate.toFixed(2),
            total: total.toFixed(2),
            paid: paid.toFixed(2),
            dueAmount: dueAmount.toFixed(2),
            customerName: customerName ?? null,
            lineCount: data.lines.length,
          }),
        },
      })

      const saved = await transaction.sale.findUniqueOrThrow({
        where: { id: sale.id },
        include: includeSaleDetails(),
      })
      return toSaleView(saved)
    })
  }

  async payCustomerDebt(input: unknown, actorId: number, actorRole = 'ADMIN'): Promise<SaleView> {
    const parsed = customerDebtPaymentSchema.safeParse(input)
    if (!parsed.success) {
      throw new SaleValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations du versement sont invalides.',
      )
    }

    const data = parsed.data
    const amount = new Prisma.Decimal(data.amount)
    return this.database.$transaction(async (transaction) => {
      await this.assertCashDayOpen(transaction, actorRole)
      const configuration = await readSalesConfiguration(transaction)
      assertEnabledPaymentMethods(
        [data.method],
        new Set(
          configuration.paymentMethods
            .filter((method) => method.enabled)
            .map((method) => method.value),
        ),
      )
      const sale = await transaction.sale.findUnique({
        where: { id: data.saleId },
        select: {
          id: true,
          status: true,
          customerId: true,
          dueAmount: true,
          paid: true,
        },
      })
      if (!sale || sale.status === 'CANCELLED' || sale.customerId === null) {
        throw new SaleValidationError('Cette vente n’a pas de dette client à régler.')
      }
      if (sale.dueAmount.isZero()) {
        throw new SaleValidationError('Cette vente est déjà entièrement réglée.')
      }
      if (amount.greaterThan(sale.dueAmount)) {
        throw new SaleValidationError('Le versement dépasse la dette restante sur cette vente.')
      }

      const dueAmount = sale.dueAmount.sub(amount).toDecimalPlaces(2)
      const paid = sale.paid.add(amount).toDecimalPlaces(2)
      const status = dueAmount.isZero() ? 'COMPLETED' : 'PARTIALLY_PAID'
      const saleUpdate = await transaction.sale.updateMany({
        where: { id: sale.id, dueAmount: sale.dueAmount, paid: sale.paid },
        data: { dueAmount, paid, status },
      })
      if (saleUpdate.count !== 1) {
        throw new SaleValidationError('La dette a changé. Actualisez puis réessayez.')
      }

      const customerUpdate = await transaction.customer.updateMany({
        where: { id: sale.customerId, balance: { gte: amount } },
        data: { balance: { decrement: amount } },
      })
      if (customerUpdate.count !== 1) {
        throw new SaleValidationError('Le solde client est incohérent. Vérifiez son historique.')
      }

      await transaction.salePayment.create({
        data: {
          saleId: sale.id,
          userId: actorId,
          amount,
          method: data.method,
          note: 'Règlement de dette client',
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'CUSTOMER_DEBT_PAYMENT',
          entity: 'sale',
          entityId: sale.id,
          details: JSON.stringify({
            amount: amount.toFixed(2),
            method: data.method,
            dueAmount: dueAmount.toFixed(2),
          }),
        },
      })

      const saved = await transaction.sale.findUniqueOrThrow({
        where: { id: sale.id },
        include: includeSaleDetails(),
      })
      return toSaleView(saved)
    })
  }

    async createReturn(input: unknown, actorId: number, actorRole = 'ADMIN'): Promise<CreateReturnResult> {
      const parsed = createReturnSchema.safeParse(input)
      if (!parsed.success) {
        throw new SaleValidationError(
          parsed.error.issues[0]?.message ?? 'Les informations du retour sont invalides.',
        )
      }

      const data = parsed.data
      return this.database.$transaction(async (transaction) => {
        await this.assertCashDayOpen(transaction, actorRole)
        const configuration = await readSalesConfiguration(transaction)
        assertEnabledPaymentMethods(
          [data.method],
          new Set(
            configuration.paymentMethods
              .filter((method) => method.enabled)
              .map((method) => method.value),
          ),
        )
        const sale = await transaction.sale.findUnique({
          where: { id: data.saleId },
          include: {
            items: {
              include: {
                variant: {
                  select: { id: true, stockQty: true },
                },
              },
            },
          },
        })
        if (!sale || sale.status === 'CANCELLED') {
          throw new SaleValidationError('Cette vente est introuvable ou annulée.')
        }
        if (!sale.dueAmount.isZero()) {
          throw new SaleValidationError('La vente doit être entièrement réglée avant un retour.')
        }

        const itemsById = new Map(sale.items.map((item) => [item.id, item]))
        const returnLines = data.lines.map((line) => {
          const item = itemsById.get(line.saleItemId)
          if (!item) {
            throw new SaleValidationError('Un article sélectionné ne fait pas partie de cette vente.')
          }
          const returnableQuantity = item.quantity - item.returnedQty
          if (line.quantity > returnableQuantity) {
            throw new SaleValidationError(
              `La quantité à retourner dépasse le solde de l’article ${item.variantId}.`,
            )
          }
          const previousDiscountCents = BigInt(item.discount.mul(100).toFixed(0))
          const allocatedDiscountBefore =
            (previousDiscountCents * BigInt(item.returnedQty)) / BigInt(item.quantity)
          const newReturnedQuantity = item.returnedQty + line.quantity
          const allocatedDiscountAfter =
            newReturnedQuantity === item.quantity
              ? previousDiscountCents
              : (previousDiscountCents * BigInt(newReturnedQuantity)) / BigInt(item.quantity)
          const discountForReturn = allocatedDiscountAfter - allocatedDiscountBefore
          const itemTaxCents = BigInt(item.taxAmount.mul(100).toFixed(0))
          const taxBefore =
            (itemTaxCents * BigInt(item.returnedQty)) / BigInt(item.quantity)
          const taxAfter =
            newReturnedQuantity === item.quantity
              ? itemTaxCents
              : (itemTaxCents * BigInt(newReturnedQuantity)) / BigInt(item.quantity)
          const taxForReturn = taxAfter - taxBefore
          const grossCents =
            BigInt(item.unitPrice.mul(100).toFixed(0)) * BigInt(line.quantity)
          const refundCents =
            grossCents -
            discountForReturn +
            (sale.vatIncludedInPrice ? 0n : taxForReturn)
          return {
            item,
            quantity: line.quantity,
            newReturnedQuantity,
            taxAmount: new Prisma.Decimal(taxForReturn.toString()).div(100),
            refundAmount: new Prisma.Decimal(refundCents.toString()).div(100),
          }
        })
        const refundAmount = returnLines.reduce(
          (total, line) => total.add(line.refundAmount),
          new Prisma.Decimal(0),
        ).toDecimalPlaces(2)

        const returned = await transaction.return.create({
          data: {
            ticketNo: `TEMP-${randomUUID()}`,
            saleId: sale.id,
            userId: actorId,
            reason: data.reason,
            refundAmount,
            taxAmount: returnLines.reduce(
              (total, line) => total.add(line.taxAmount),
              new Prisma.Decimal(0),
            ),
            method: refundAmount.isZero() ? null : data.method,
          },
          select: { id: true, createdAt: true, taxAmount: true },
        })
        const ticketNo = `RET-${returned.createdAt.toISOString().slice(0, 10).replace(/-/g, '')}-${String(returned.id).padStart(6, '0')}`

        for (const line of returnLines) {
          const itemUpdate = await transaction.saleItem.updateMany({
            where: { id: line.item.id, returnedQty: line.item.returnedQty },
            data: { returnedQty: line.newReturnedQuantity },
          })
          if (itemUpdate.count !== 1) {
            throw new SaleValidationError('La quantité déjà retournée a changé. Actualisez puis réessayez.')
          }

          const beforeQty = line.item.variant.stockQty
          const afterQty = beforeQty + line.quantity
          const stockUpdate = await transaction.productVariant.updateMany({
            where: { id: line.item.variant.id, stockQty: beforeQty },
            data: { stockQty: { increment: line.quantity } },
          })
          if (stockUpdate.count !== 1) {
            throw new SaleValidationError('Le stock a changé pendant le retour. Actualisez puis réessayez.')
          }

          await transaction.returnItem.create({
            data: {
              returnId: returned.id,
              saleItemId: line.item.id,
              quantity: line.quantity,
              taxAmount: line.taxAmount,
              refundAmount: line.refundAmount,
            },
          })
          await transaction.stockMovement.create({
            data: {
              variantId: line.item.variant.id,
              userId: actorId,
              type: 'SALE_RETURN',
              quantity: line.quantity,
              beforeQty,
              afterQty,
              referenceType: 'RETURN',
              referenceId: returned.id,
              note: ticketNo,
            },
          })
        }

        await transaction.return.update({
          where: { id: returned.id },
          data: { ticketNo },
        })
        await transaction.auditLog.create({
          data: {
            userId: actorId,
            action: 'SALE_RETURNED',
            entity: 'return',
            entityId: returned.id,
            details: JSON.stringify({
              ticketNo,
              saleId: sale.id,
              refundAmount: refundAmount.toFixed(2),
              method: refundAmount.isZero() ? null : data.method,
              reason: data.reason,
              lineCount: returnLines.length,
            }),
          },
        })

        const updatedSale = await transaction.sale.findUniqueOrThrow({
          where: { id: sale.id },
          include: includeSaleDetails(),
        })
        const savedReturn = await transaction.return.findUniqueOrThrow({
          where: { id: returned.id },
        })
        return {
          sale: toSaleView(updatedSale),
          returned: {
            id: savedReturn.id,
            ticketNo: savedReturn.ticketNo,
            reason: savedReturn.reason,
            refundAmount: savedReturn.refundAmount.toFixed(2),
            taxAmount: savedReturn.taxAmount.toFixed(2),
            method: savedReturn.method,
            createdAt: savedReturn.createdAt.toISOString(),
          },
        }
      })
    }

  async findVariantByBarcode(barcode: string): Promise<{ id: number; sku: string; stockQty: number } | null> {
    const normalizedBarcode = barcode.trim()
    if (!normalizedBarcode) return null
    const variant = await this.database.productVariant.findFirst({
      where: {
        barcode: normalizedBarcode,
        active: true,
        product: { active: true, deletedAt: null },
      },
      select: { id: true, sku: true, stockQty: true },
    })
    return variant
  }

  private async assertCashDayOpen(
    transaction: Prisma.TransactionClient,
    actorRole = 'ADMIN',
  ): Promise<void> {
    const closing = await transaction.cashClosing.findUnique({
      where: { date: getLocalDateKey() },
      select: { id: true },
    })
    if (closing) {
      throw new SaleValidationError('La caisse est clôturée pour aujourd’hui. Aucune opération de vente n’est autorisée.')
    }
    if (actorRole !== 'ADMIN') {
      const opening = await transaction.cashOpening.findUnique({
        where: { date: getLocalDateKey() },
        select: { id: true },
      })
      if (!opening) {
        throw new SaleValidationError('Fonds de caisse non saisi. Ouvrez la caisse avant toute vente.')
      }
    }
  }
}
