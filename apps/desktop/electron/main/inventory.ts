import type { Prisma, PrismaClient } from '../../generated/prisma'
import { z } from 'zod'

const sessionIdSchema = z.number().int().positive()
const countInputSchema = z.object({
  sessionId: sessionIdSchema,
  variantId: z.number().int().positive(),
  countedQty: z.number().int().min(0).max(10_000_000),
})
const scanInputSchema = z.object({
  sessionId: sessionIdSchema,
  code: z.string().trim().min(1).max(80),
})

type InventoryLineRecord = {
  id: number
  variantId: number
  expectedQty: number
  countedQty: number | null
  variant: {
    sku: string
    barcode: string | null
    size: string
    color: string
    product: { name: string }
  }
}

export type InventoryLineView = {
  id: number
  variantId: number
  sku: string
  barcode: string | null
  productName: string
  size: string
  color: string
  expectedQty: number
  countedQty: number | null
  difference: number | null
}

export type InventorySessionView = {
  id: number
  status: string
  createdAt: string
  appliedAt: string | null
  createdBy: string
  lines: InventoryLineView[]
}

export type InventorySessionSummary = {
  id: number
  status: string
  createdAt: string
  appliedAt: string | null
  createdBy: string
  totalLines: number
  countedLines: number
  changedLines: number
}

export class InventoryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InventoryValidationError'
  }
}

function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    throw new InventoryValidationError(
      parsed.error.issues[0]?.message ?? 'Les informations de l’inventaire sont invalides.',
    )
  }
  return parsed.data
}

function toLineView(line: InventoryLineRecord): InventoryLineView {
  return {
    id: line.id,
    variantId: line.variantId,
    sku: line.variant.sku,
    barcode: line.variant.barcode,
    productName: line.variant.product.name,
    size: line.variant.size,
    color: line.variant.color,
    expectedQty: line.expectedQty,
    countedQty: line.countedQty,
    difference: line.countedQty === null ? null : line.countedQty - line.expectedQty,
  }
}

function lineInclude() {
  return {
    variant: {
      select: {
        sku: true,
        barcode: true,
        size: true,
        color: true,
        product: { select: { name: true } },
      },
    },
  } satisfies Prisma.InventoryLineInclude
}

export class InventoryService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async list(): Promise<InventorySessionSummary[]> {
    const sessions = await this.database.inventorySession.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      include: {
        createdBy: { select: { username: true } },
        _count: { select: { lines: true } },
        lines: { select: { countedQty: true, expectedQty: true } },
      },
    })
    return sessions.map((session) => ({
      id: session.id,
      status: session.status,
      createdAt: session.createdAt.toISOString(),
      appliedAt: session.appliedAt?.toISOString() ?? null,
      createdBy: session.createdBy.username,
      totalLines: session._count.lines,
      countedLines: session.lines.filter((line) => line.countedQty !== null).length,
      changedLines: session.lines.filter(
        (line) => line.countedQty !== null && line.countedQty !== line.expectedQty,
      ).length,
    }))
  }

  async get(sessionIdInput: unknown): Promise<InventorySessionView> {
    const sessionId = parseOrThrow(sessionIdSchema, sessionIdInput)
    const session = await this.database.inventorySession.findUnique({
      where: { id: sessionId },
      include: {
        createdBy: { select: { username: true } },
        lines: {
          orderBy: [{ variant: { product: { name: 'asc' } } }, { variant: { sku: 'asc' } }],
          include: lineInclude(),
        },
      },
    })
    if (!session) throw new InventoryValidationError('Cet inventaire est introuvable.')
    return {
      id: session.id,
      status: session.status,
      createdAt: session.createdAt.toISOString(),
      appliedAt: session.appliedAt?.toISOString() ?? null,
      createdBy: session.createdBy.username,
      lines: session.lines.map(toLineView),
    }
  }

  async create(actorId: number): Promise<InventorySessionView> {
    const id = await this.database.$transaction(async (transaction) => {
      const activeSession = await transaction.inventorySession.findFirst({
        where: { status: 'OPEN' },
        select: { id: true },
      })
      if (activeSession) {
        throw new InventoryValidationError('Un inventaire est déjà en cours.')
      }

      const variants = await transaction.productVariant.findMany({
        where: { active: true, product: { active: true, deletedAt: null } },
        select: {
          id: true,
          stockQty: true,
          movements: { orderBy: { id: 'desc' }, take: 1, select: { id: true } },
        },
        orderBy: { id: 'asc' },
      })
      if (variants.length === 0) {
        throw new InventoryValidationError('Aucune variante active à inventorier.')
      }
      const session = await transaction.inventorySession.create({
        data: {
          createdById: actorId,
          lines: {
            createMany: {
              data: variants.map((variant) => ({
                variantId: variant.id,
                expectedQty: variant.stockQty,
                lastMovementId: variant.movements[0]?.id ?? null,
              })),
            },
          },
        },
        select: { id: true },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'INVENTORY_STARTED',
          entity: 'inventory',
          entityId: session.id,
          details: JSON.stringify({ variantCount: variants.length }),
        },
      })
      return session.id
    })
    return this.get(id)
  }

  async setCount(input: unknown): Promise<InventorySessionView> {
    const data = parseOrThrow(countInputSchema, input)
    await this.database.$transaction(async (transaction) => {
      const session = await transaction.inventorySession.findUnique({
        where: { id: data.sessionId },
        select: { status: true },
      })
      if (!session) throw new InventoryValidationError('Cet inventaire est introuvable.')
      if (session.status !== 'OPEN') throw new InventoryValidationError('Cet inventaire est déjà clôturé.')
      const line = await transaction.inventoryLine.findUnique({
        where: { sessionId_variantId: { sessionId: data.sessionId, variantId: data.variantId } },
        select: { id: true },
      })
      if (!line) throw new InventoryValidationError('Cette variante ne fait pas partie de l’inventaire.')
      await transaction.inventoryLine.update({
        where: { id: line.id },
        data: { countedQty: data.countedQty, countedAt: new Date() },
      })
    })
    return this.get(data.sessionId)
  }

  async scan(input: unknown): Promise<InventorySessionView> {
    const data = parseOrThrow(scanInputSchema, input)
    await this.database.$transaction(async (transaction) => {
      const session = await transaction.inventorySession.findUnique({
        where: { id: data.sessionId },
        select: { status: true },
      })
      if (!session) throw new InventoryValidationError('Cet inventaire est introuvable.')
      if (session.status !== 'OPEN') throw new InventoryValidationError('Cet inventaire est déjà clôturé.')
      const line = await transaction.inventoryLine.findFirst({
        where: {
          sessionId: data.sessionId,
          variant: { OR: [{ barcode: data.code }, { sku: data.code }] },
        },
        select: { id: true, countedQty: true },
      })
      if (!line) throw new InventoryValidationError('Code inconnu dans cet inventaire.')
      await transaction.inventoryLine.update({
        where: { id: line.id },
        data: { countedQty: (line.countedQty ?? 0) + 1, countedAt: new Date() },
      })
    })
    return this.get(data.sessionId)
  }

  async apply(sessionIdInput: unknown, actorId: number): Promise<InventorySessionView> {
    const sessionId = parseOrThrow(sessionIdSchema, sessionIdInput)
    await this.database.$transaction(async (transaction) => {
      const session = await transaction.inventorySession.findUnique({
        where: { id: sessionId },
        select: { status: true },
      })
      if (!session) throw new InventoryValidationError('Cet inventaire est introuvable.')
      if (session.status !== 'OPEN') throw new InventoryValidationError('Cet inventaire est déjà clôturé.')

      const lines = await transaction.inventoryLine.findMany({
        where: { sessionId, countedQty: { not: null } },
        include: {
          variant: {
            select: {
              stockQty: true,
              movements: { orderBy: { id: 'desc' }, take: 1, select: { id: true } },
            },
          },
        },
        orderBy: { id: 'asc' },
      })
      if (lines.length === 0) {
        throw new InventoryValidationError('Saisissez au moins une quantité comptée avant validation.')
      }

      for (const line of lines) {
        if (
          line.variant.stockQty !== line.expectedQty ||
          (line.variant.movements[0]?.id ?? null) !== line.lastMovementId
        ) {
          throw new InventoryValidationError(
            'Le stock a changé pendant le comptage. Annulez cet inventaire et démarrez-en un nouveau.',
          )
        }
      }

      for (const line of lines) {
        const countedQty = line.countedQty
        if (countedQty === null) continue
        const updated = await transaction.productVariant.updateMany({
          where: { id: line.variantId, stockQty: line.expectedQty },
          data: { stockQty: countedQty },
        })
        if (updated.count !== 1) {
          throw new InventoryValidationError(
            'Le stock a changé pendant la validation. Aucun ajustement n’a été enregistré.',
          )
        }
        const difference = countedQty - line.expectedQty
        if (difference !== 0) {
          await transaction.stockMovement.create({
            data: {
              variantId: line.variantId,
              userId: actorId,
              type: 'INVENTORY_ADJUSTMENT',
              quantity: difference,
              beforeQty: line.expectedQty,
              afterQty: countedQty,
              referenceType: 'INVENTORY',
              referenceId: sessionId,
              note: `Inventaire #${sessionId} : ajustement de ${difference > 0 ? '+' : ''}${difference}`,
            },
          })
        }
      }

      await transaction.inventorySession.update({
        where: { id: sessionId },
        data: { status: 'APPLIED', appliedAt: new Date() },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'INVENTORY_APPLIED',
          entity: 'inventory',
          entityId: sessionId,
          details: JSON.stringify({
            countedVariants: lines.length,
            adjustedVariants: lines.filter((line) => line.countedQty !== line.expectedQty).length,
          }),
        },
      })
    })
    return this.get(sessionId)
  }

  async cancel(sessionIdInput: unknown, actorId: number): Promise<InventorySessionView> {
    const sessionId = parseOrThrow(sessionIdSchema, sessionIdInput)
    await this.database.$transaction(async (transaction) => {
      const session = await transaction.inventorySession.findUnique({
        where: { id: sessionId },
        select: { status: true },
      })
      if (!session) throw new InventoryValidationError('Cet inventaire est introuvable.')
      if (session.status !== 'OPEN') throw new InventoryValidationError('Cet inventaire est déjà clôturé.')
      await transaction.inventorySession.update({
        where: { id: sessionId },
        data: { status: 'CANCELLED' },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'INVENTORY_CANCELLED',
          entity: 'inventory',
          entityId: sessionId,
        },
      })
    })
    return this.get(sessionId)
  }
}
