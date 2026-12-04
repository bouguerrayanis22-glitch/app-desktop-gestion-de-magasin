import { z } from 'zod'
import { Prisma } from '../../generated/prisma'
import type { PrismaClient } from '../../generated/prisma'
import { normalizeSearchText } from './products'
import { getLocalDateKey } from './dashboard'

const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Saisissez un montant valide avec deux décimales au maximum.')

const purchaseInputSchema = z
  .object({
    supplierName: z.string().trim().min(1, 'Le fournisseur est obligatoire.').max(120),
    supplierPhone: z.string().trim().max(40).optional(),
    invoiceNo: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(1000).optional(),
    discount: moneySchema,
    paidAmount: moneySchema,
    paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']).optional(),
    lines: z
      .array(
        z.object({
          variantId: z.number().int().positive(),
          quantity: z.number().int().min(1).max(10_000_000),
          unitCost: moneySchema,
          salePrice: moneySchema
            .refine((value) => Number(value) > 0, 'Le prix de vente doit être supérieur à zéro.')
            .optional(),
        }),
      )
      .min(1, 'Ajoutez au moins un article au bon d’achat.')
      .max(500),
  })
  .superRefine((purchase, context) => {
    const variants = new Set<number>()
    purchase.lines.forEach((line, index) => {
      if (variants.has(line.variantId)) {
        context.addIssue({
          code: 'custom',
          message: 'Regroupez chaque variante sur une seule ligne du bon.',
          path: ['lines', index],
        })
      }
      variants.add(line.variantId)
    })
    if (Number(purchase.paidAmount) > 0 && !purchase.paymentMethod) {
      context.addIssue({
        code: 'custom',
        message: 'Indiquez le mode du paiement initial.',
        path: ['paymentMethod'],
      })
    }
  })

const supplierPaymentSchema = z.object({
  purchaseId: z.number().int().positive(),
  amount: moneySchema.refine((value) => Number(value) > 0, 'Le montant du paiement doit être supérieur à zéro.'),
  method: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
  note: z.string().trim().max(500).optional(),
})

const cancellationSchema = z.object({
  purchaseId: z.number().int().positive(),
  reason: z.string().trim().min(3, 'Indiquez un motif d’annulation.').max(500),
})

export type ReceivePurchaseInput = z.input<typeof purchaseInputSchema>
export type SupplierPaymentInput = z.input<typeof supplierPaymentSchema>
export type CancelPurchaseInput = z.input<typeof cancellationSchema>

const simplePurchaseSchema = z.object({
  supplierName: z.string().trim().min(1, 'Le fournisseur est obligatoire.').max(120),
  total: moneySchema.refine((value) => Number(value) > 0, 'Le total doit être supérieur à zéro.'),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La date est invalide.'),
  notes: z.string().trim().max(1000).optional(),
  photoPath: z.string().trim().max(1000).optional(),
})

export type SimplePurchaseInput = z.input<typeof simplePurchaseSchema>

export type PurchaseView = {
  id: number
  invoiceNo: string | null
  supplierName: string
  subtotal: string
  discount: string
  total: string
  paidAmount: string
  dueAmount: string
  status: string
  notes: string | null
  cancellationReason?: string | null
  createdAt: string
  purchaseDate: string | null
  photoPath: string | null
  payments: {
    id: number
    amount: string
    method: string
    note: string | null
    createdAt: string
  }[]
  items: {
    id: number
    quantity: number
    unitCost: string
    lineTotal: string
    sku: string
    productName: string
    size: string
    color: string
  }[]
}

export class PurchaseValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PurchaseValidationError'
  }
}

function toPurchaseView(purchase: {
  id: number
  invoiceNo: string | null
  subtotal: Prisma.Decimal
  discount: Prisma.Decimal
  total: Prisma.Decimal
  paidAmount: Prisma.Decimal
  dueAmount: Prisma.Decimal
  status: string
  notes: string | null
  cancellationReason?: string | null
  createdAt: Date
  purchaseDate?: string | null
  photoPath?: string | null
  supplier: { name: string }
  payments?: {
    id: number
    amount: Prisma.Decimal
    method: string
    note: string | null
    createdAt: Date
  }[]
  items: {
    id: number
    quantity: number
    unitCost: Prisma.Decimal
    lineTotal: Prisma.Decimal
    variant: {
      sku: string
      size: string
      color: string
      product: { name: string }
    }
  }[]
}): PurchaseView {
  return {
    id: purchase.id,
    invoiceNo: purchase.invoiceNo,
    supplierName: purchase.supplier.name,
    subtotal: purchase.subtotal.toFixed(2),
    discount: purchase.discount.toFixed(2),
    total: purchase.total.toFixed(2),
    paidAmount: purchase.paidAmount.toFixed(2),
    dueAmount: purchase.dueAmount.toFixed(2),
    status: purchase.status,
    notes: purchase.notes,
    cancellationReason: purchase.cancellationReason ?? null,
    createdAt: purchase.createdAt.toISOString(),
    purchaseDate: purchase.purchaseDate ?? purchase.createdAt.toISOString().slice(0, 10),
    photoPath: purchase.photoPath ?? null,
    payments: (purchase.payments ?? []).map((payment) => ({
      id: payment.id,
      amount: payment.amount.toFixed(2),
      method: payment.method,
      note: payment.note,
      createdAt: payment.createdAt.toISOString(),
    })),
    items: purchase.items.map((item) => ({
      id: item.id,
      quantity: item.quantity,
      unitCost: item.unitCost.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
      sku: item.variant.sku,
      productName: item.variant.product.name,
      size: item.variant.size,
      color: item.variant.color,
    })),
  }
}

export class PurchaseService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async list(): Promise<PurchaseView[]> {
    const purchases = await this.database.purchase.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        supplier: { select: { name: true } },
        payments: { orderBy: { createdAt: 'asc' } },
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
      },
    })
    return purchases.map(toPurchaseView)
  }

  async createSimple(input: unknown, actorId: number): Promise<PurchaseView> {
    const parsed = simplePurchaseSchema.safeParse(input)
    if (!parsed.success) {
      throw new PurchaseValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations de l’achat sont invalides.',
      )
    }
    const data = parsed.data
    const total = new Prisma.Decimal(data.total)
    return this.database.$transaction(async (transaction) => {
      const key = normalizeSearchText(data.supplierName)
      const supplier = await transaction.supplier.upsert({
        where: { normalizedName: key },
        create: { name: data.supplierName, normalizedName: key },
        update: {},
      })
      const [year, month, day] = data.purchaseDate.split('-').map(Number)
      const createdAt = new Date(year, month - 1, day, 12)
      const purchase = await transaction.purchase.create({
        data: {
          supplierId: supplier.id,
          userId: actorId,
          invoiceNo: null,
          subtotal: total,
          discount: new Prisma.Decimal(0),
          total,
          paidAmount: new Prisma.Decimal(0),
          dueAmount: total,
          status: 'RECEIVED',
          notes: data.notes || null,
          purchaseDate: data.purchaseDate,
          photoPath: data.photoPath || null,
          createdAt,
        },
        include: {
          supplier: { select: { name: true } },
          payments: true,
          items: { include: { variant: { include: { product: { select: { name: true } } } } } },
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PURCHASE_SIMPLE_CREATED',
          entity: 'purchase',
          entityId: purchase.id,
          details: JSON.stringify({ supplier: supplier.name, total: total.toFixed(2), purchaseDate: data.purchaseDate }),
        },
      })
      return toPurchaseView(purchase)
    })
  }

  async updateSimple(id: number, input: unknown, actorId: number): Promise<PurchaseView> {
    const parsed = simplePurchaseSchema.safeParse(input)
    if (!parsed.success) throw new PurchaseValidationError(parsed.error.issues[0]?.message ?? 'Modification invalide.')
    const data = parsed.data
    const total = new Prisma.Decimal(data.total)
    return this.database.$transaction(async (transaction) => {
      const existing = await transaction.purchase.findUnique({ where: { id } })
      if (!existing) throw new PurchaseValidationError('Cet achat est introuvable.')
      const key = normalizeSearchText(data.supplierName)
      const supplier = await transaction.supplier.upsert({
        where: { normalizedName: key },
        create: { name: data.supplierName, normalizedName: key },
        update: {},
      })
      const purchase = await transaction.purchase.update({
        where: { id },
        data: {
          supplierId: supplier.id,
          subtotal: total,
          total,
          dueAmount: total.sub(existing.paidAmount),
          notes: data.notes || null,
          purchaseDate: data.purchaseDate,
          photoPath: data.photoPath || existing.photoPath,
        },
        include: {
          supplier: { select: { name: true } },
          payments: true,
          items: { include: { variant: { include: { product: { select: { name: true } } } } } },
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PURCHASE_SIMPLE_UPDATED',
          entity: 'purchase',
          entityId: id,
          details: JSON.stringify({ before: existing.total.toFixed(2), after: total.toFixed(2), supplier: supplier.name }),
        },
      })
      return toPurchaseView(purchase)
    })
  }

  async deleteSimple(id: number, actorId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      const purchase = await transaction.purchase.findUnique({ where: { id }, select: { id: true, items: { select: { id: true } } } })
      if (!purchase) throw new PurchaseValidationError('Cet achat est introuvable.')
      if (purchase.items.length > 0) throw new PurchaseValidationError('Les anciens achats détaillés ne peuvent pas être supprimés.')
      await transaction.purchase.delete({ where: { id } })
      await transaction.auditLog.create({
        data: { userId: actorId, action: 'PURCHASE_SIMPLE_DELETED', entity: 'purchase', entityId: id },
      })
    })
  }

  async receive(input: unknown, actorId: number): Promise<PurchaseView> {
    const parsed = purchaseInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new PurchaseValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations du bon d’achat sont invalides.',
      )
    }

    const data = parsed.data
    const lineTotals = data.lines.map((line) =>
      new Prisma.Decimal(line.unitCost).mul(line.quantity).toDecimalPlaces(2),
    )
    const subtotal = lineTotals.reduce(
      (total, lineTotal) => total.add(lineTotal),
      new Prisma.Decimal(0),
    )
    const discount = new Prisma.Decimal(data.discount)
    const total = subtotal.sub(discount)
    const paidAmount = new Prisma.Decimal(data.paidAmount)

    if (discount.greaterThan(subtotal)) {
      throw new PurchaseValidationError('La remise ne peut pas dépasser le sous-total.')
    }
    if (paidAmount.greaterThan(total)) {
      throw new PurchaseValidationError('Le montant payé ne peut pas dépasser le total du bon.')
    }

    const discountInCents = BigInt(discount.mul(100).toFixed(0))
    const subtotalInCents = BigInt(subtotal.mul(100).toFixed(0))
    const lineTotalsInCents = lineTotals.map((lineTotal) =>
      BigInt(lineTotal.mul(100).toFixed(0)),
    )
    const discountShares = lineTotalsInCents.map((lineTotal) =>
      subtotalInCents === 0n ? 0n : (discountInCents * lineTotal) / subtotalInCents,
    )
    let remainingDiscount = discountInCents - discountShares.reduce((sum, share) => sum + share, 0n)
    for (let index = 0; remainingDiscount > 0n; index = (index + 1) % discountShares.length) {
      if (discountShares[index] < lineTotalsInCents[index]) {
        discountShares[index] += 1n
        remainingDiscount -= 1n
      }
    }
    const netLineTotals = lineTotalsInCents.map(
      (lineTotal, index) => new Prisma.Decimal((lineTotal - discountShares[index]).toString()).div(100),
    )
    const discountAmounts = discountShares.map(
      (share) => new Prisma.Decimal(share.toString()).div(100),
    )

    const dueAmount = total.sub(paidAmount).toDecimalPlaces(2)
    const supplierName = data.supplierName.trim()
    const supplierKey = normalizeSearchText(supplierName)

    return this.database.$transaction(async (transaction) => {
      if (paidAmount.greaterThan(0) && data.paymentMethod === 'CASH') {
        await this.assertCashDayOpen(transaction)
      }
      const variants = await transaction.productVariant.findMany({
        where: { id: { in: data.lines.map((line) => line.variantId) }, active: true },
        select: { id: true, sku: true, stockQty: true, costPrice: true },
      })
      if (variants.length !== data.lines.length) {
        throw new PurchaseValidationError('Une variante sélectionnée est introuvable ou désactivée.')
      }
      const variantsById = new Map(variants.map((variant) => [variant.id, variant]))

      const supplier = await transaction.supplier.upsert({
        where: { normalizedName: supplierKey },
        create: {
          name: supplierName,
          normalizedName: supplierKey,
          phone: data.supplierPhone?.trim() || null,
        },
        update: data.supplierPhone?.trim()
          ? { phone: data.supplierPhone.trim() }
          : {},
        select: { id: true },
      })

      const purchase = await transaction.purchase.create({
        data: {
          supplierId: supplier.id,
          userId: actorId,
          invoiceNo: data.invoiceNo?.trim() || null,
          subtotal,
          discount,
          total,
          paidAmount,
          dueAmount,
          status: dueAmount.isZero() ? 'PAID' : paidAmount.isZero() ? 'UNPAID' : 'PARTIALLY_PAID',
          notes: data.notes?.trim() || null,
        },
        select: { id: true },
      })

      if (paidAmount.greaterThan(0)) {
        const method = data.paymentMethod
        if (!method) {
          throw new PurchaseValidationError('Indiquez le mode du paiement initial.')
        }
        await transaction.supplierPayment.create({
          data: {
            supplierId: supplier.id,
            purchaseId: purchase.id,
            userId: actorId,
            amount: paidAmount,
            method,
            note: 'Paiement à la réception',
          },
        })
      }

      for (let index = 0; index < data.lines.length; index += 1) {
        const line = data.lines[index]
        const variant = variantsById.get(line.variantId)
        if (!variant) {
          throw new PurchaseValidationError('Une variante sélectionnée est introuvable.')
        }

        const unitCost = new Prisma.Decimal(line.unitCost).toDecimalPlaces(2)
        await transaction.purchaseItem.create({
          data: {
            purchaseId: purchase.id,
            variantId: variant.id,
            quantity: line.quantity,
            unitCost,
            lineTotal: lineTotals[index],
            discountShare: discountAmounts[index],
            netLineTotal: netLineTotals[index],
          },
        })
      }

      if (dueAmount.greaterThan(0)) {
        await transaction.supplier.update({
          where: { id: supplier.id },
          data: { balance: { increment: dueAmount } },
        })
      }

      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PURCHASE_RECEIVED',
          entity: 'purchase',
          entityId: purchase.id,
          details: JSON.stringify({
            supplierName,
            total: total.toFixed(2),
            paidAmount: paidAmount.toFixed(2),
            paymentMethod: data.paymentMethod ?? null,
            dueAmount: dueAmount.toFixed(2),
            lineCount: data.lines.length,
          }),
        },
      })

      const saved = await transaction.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        include: {
          supplier: { select: { name: true } },
          payments: { orderBy: { createdAt: 'asc' } },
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
        },
      })
      return toPurchaseView(saved)
    })
  }

  async paySupplierDebt(input: unknown, actorId: number): Promise<PurchaseView> {
    const parsed = supplierPaymentSchema.safeParse(input)
    if (!parsed.success) {
      throw new PurchaseValidationError(
        parsed.error.issues[0]?.message ?? 'Les informations du paiement sont invalides.',
      )
    }

    const data = parsed.data
    const amount = new Prisma.Decimal(data.amount)

    return this.database.$transaction(async (transaction) => {
      if (data.method === 'CASH') {
        await this.assertCashDayOpen(transaction)
      }
      const purchase = await transaction.purchase.findUnique({
        where: { id: data.purchaseId },
        select: {
          id: true,
          supplierId: true,
          status: true,
          dueAmount: true,
          paidAmount: true,
        },
      })
      if (!purchase || purchase.status === 'CANCELLED') {
        throw new PurchaseValidationError('Ce bon d’achat n’existe pas ou a été annulé.')
      }
      if (purchase.dueAmount.isZero()) {
        throw new PurchaseValidationError('Ce bon d’achat ne présente aucune dette restante.')
      }
      if (amount.greaterThan(purchase.dueAmount)) {
        throw new PurchaseValidationError('Le paiement dépasse la dette restante sur ce bon.')
      }

      const supplierUpdate = await transaction.supplier.updateMany({
        where: { id: purchase.supplierId, balance: { gte: amount } },
        data: { balance: { decrement: amount } },
      })
      if (supplierUpdate.count !== 1) {
        throw new PurchaseValidationError('Le solde fournisseur est incohérent. Vérifiez son historique.')
      }

      const dueAmount = purchase.dueAmount.sub(amount).toDecimalPlaces(2)
      const paidAmount = purchase.paidAmount.add(amount).toDecimalPlaces(2)
      const status = dueAmount.isZero() ? 'PAID' : 'PARTIALLY_PAID'
      const purchaseUpdate = await transaction.purchase.updateMany({
        where: {
          id: purchase.id,
          status: purchase.status,
          dueAmount: purchase.dueAmount,
        },
        data: { dueAmount, paidAmount, status },
      })
      if (purchaseUpdate.count !== 1) {
        throw new PurchaseValidationError('La dette a changé. Actualisez puis réessayez.')
      }

      await transaction.supplierPayment.create({
        data: {
          supplierId: purchase.supplierId,
          purchaseId: purchase.id,
          userId: actorId,
          amount,
          method: data.method,
          note: data.note?.trim() || null,
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SUPPLIER_DEBT_PAYMENT',
          entity: 'purchase',
          entityId: purchase.id,
          details: JSON.stringify({
            amount: amount.toFixed(2),
            method: data.method,
            dueAmount: dueAmount.toFixed(2),
          }),
        },
      })

      const saved = await transaction.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        include: {
          supplier: { select: { name: true } },
          payments: { orderBy: { createdAt: 'asc' } },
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
        },
      })
      return toPurchaseView(saved)
    })
  }

  async cancel(purchaseId: number, actorId: number, reason: string): Promise<PurchaseView> {
    const parsed = cancellationSchema.safeParse({ purchaseId, reason })
    if (!parsed.success) {
      throw new PurchaseValidationError(
        parsed.error.issues[0]?.message ?? 'Le motif d’annulation est invalide.',
      )
    }

    return this.database.$transaction(async (transaction) => {
      const purchase = await transaction.purchase.findUnique({
        where: { id: parsed.data.purchaseId },
        include: {
          items: {
            select: {
              id: true,
              variantId: true,
              quantity: true,
              netLineTotal: true,
              variant: { select: { sku: true, stockQty: true, costPrice: true } },
            },
          },
        },
      })
      if (!purchase || purchase.status === 'CANCELLED') {
        throw new PurchaseValidationError('Ce bon d’achat n’existe pas ou a déjà été annulé.')
      }
      if (!purchase.paidAmount.isZero() || !purchase.dueAmount.equals(purchase.total)) {
        throw new PurchaseValidationError(
          'Un bon déjà payé ne peut pas être annulé ici. Enregistrez d’abord un avoir fournisseur.',
        )
      }

      const paymentCount = await transaction.supplierPayment.count({
        where: { purchaseId: purchase.id },
      })
      if (paymentCount > 0) {
        throw new PurchaseValidationError('Un bon ayant reçu des paiements ne peut pas être annulé.')
      }

      for (const item of purchase.items) {
        if (item.variant.stockQty < item.quantity) {
          throw new PurchaseValidationError(
            `Stock insuffisant pour annuler ${item.variant.sku}. Le stock ne peut pas devenir négatif.`,
          )
        }

        const outboundMovement = await transaction.$queryRaw<{ id: number }[]>`
          SELECT "id"
          FROM "stock_movements"
          WHERE "variant_id" = ${item.variantId}
            AND "created_at" >= ${purchase.createdAt}
            AND "after_qty" < "before_qty"
          LIMIT 1
        `
        if (outboundMovement.length > 0) {
          throw new PurchaseValidationError(
            `La variante ${item.variant.sku} a eu un mouvement de sortie après cette réception. Annulation bloquée.`,
          )
        }
      }

      const supplierUpdate = await transaction.supplier.updateMany({
        where: { id: purchase.supplierId, balance: { gte: purchase.dueAmount } },
        data: { balance: { decrement: purchase.dueAmount } },
      })
      if (supplierUpdate.count !== 1) {
        throw new PurchaseValidationError('Le solde fournisseur est incohérent. Annulation interrompue.')
      }

      for (const item of purchase.items) {
        const remainingStock = item.variant.stockQty - item.quantity
        let nextCost = new Prisma.Decimal(0)
        if (remainingStock > 0) {
          const currentValue = item.variant.costPrice.mul(item.variant.stockQty)
          const remainingValue = currentValue.sub(item.netLineTotal)
          if (remainingValue.isNegative()) {
            throw new PurchaseValidationError(
              `Le coût de stock de ${item.variant.sku} est incohérent. Annulation interrompue.`,
            )
          }
          nextCost = remainingValue.div(remainingStock).toDecimalPlaces(2)
        }

        const updateResult = await transaction.productVariant.updateMany({
          where: { id: item.variantId, stockQty: item.variant.stockQty },
          data: { stockQty: { decrement: item.quantity }, costPrice: nextCost },
        })
        if (updateResult.count !== 1) {
          throw new PurchaseValidationError('Le stock a changé pendant l’annulation. Réessayez.')
        }
        await transaction.stockMovement.create({
          data: {
            variantId: item.variantId,
            userId: actorId,
            type: 'PURCHASE_CANCELLATION',
            quantity: -item.quantity,
            beforeQty: item.variant.stockQty,
            afterQty: remainingStock,
            referenceType: 'PURCHASE',
            referenceId: purchase.id,
            note: parsed.data.reason,
          },
        })
      }

      await transaction.purchase.update({
        where: { id: purchase.id },
        data: {
          status: 'CANCELLED',
          dueAmount: new Prisma.Decimal(0),
          cancelledAt: new Date(),
          cancellationReason: parsed.data.reason,
        },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'PURCHASE_CANCELLED',
          entity: 'purchase',
          entityId: purchase.id,
          details: JSON.stringify({
            reason: parsed.data.reason,
            total: purchase.total.toFixed(2),
            lineCount: purchase.items.length,
          }),
        },
      })

      const saved = await transaction.purchase.findUniqueOrThrow({
        where: { id: purchase.id },
        include: {
          supplier: { select: { name: true } },
          payments: { orderBy: { createdAt: 'asc' } },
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
        },
      })
      return toPurchaseView(saved)
    })
  }

  private async assertCashDayOpen(transaction: Prisma.TransactionClient): Promise<void> {
    const closing = await transaction.cashClosing.findUnique({
      where: { date: getLocalDateKey() },
      select: { id: true },
    })
    if (closing) {
      throw new PurchaseValidationError(
        'La caisse est clôturée pour aujourd’hui. Le paiement en espèces est bloqué.',
      )
    }
  }
}
