import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { InventoryService } from '../../electron/main/inventory'
import { ProductService } from '../../electron/main/products'

describe('inventaire physique', () => {
  let directory: string
  let database: PrismaClient
  let inventory: InventoryService
  let adminId: number
  let variantIds: number[]

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-inventaire-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-inventaire', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    const products = new ProductService(database)
    const product = await products.create(
      {
        name: 'Pantalon de test',
        category: 'Homme',
        variants: [
          { size: 'M', color: 'Noir', barcode: 'INV-0001', costPrice: '1000', salePrice: '2000', stockQty: 5, minStock: 1 },
          { size: 'L', color: 'Noir', barcode: '', costPrice: '1000', salePrice: '2000', stockQty: 3, minStock: 1 },
        ],
      },
      adminId,
    )
    const mediumVariant = product.variants.find((variant) => variant.size === 'M')
    const largeVariant = product.variants.find((variant) => variant.size === 'L')
    if (!mediumVariant || !largeVariant) throw new Error('Les variantes de test sont introuvables.')
    variantIds = [mediumVariant.id, largeVariant.id]
    inventory = new InventoryService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('compte par scan et saisie puis applique les écarts avec mouvements traçables', async () => {
    const session = await inventory.create(adminId)
    expect(session.lines).toHaveLength(2)
    expect(session.lines.every((line) => line.countedQty === null)).toBe(true)

    await inventory.scan({ sessionId: session.id, code: 'INV-0001' })
    await inventory.setCount({
      sessionId: session.id,
      variantId: variantIds[0],
      countedQty: 7,
    })
    const secondLine = session.lines.find((line) => line.variantId === variantIds[1])
    if (!secondLine) throw new Error('La ligne de comptage de test est introuvable.')
    const secondSku = secondLine.sku
    await inventory.scan({ sessionId: session.id, code: secondSku })
    await inventory.scan({ sessionId: session.id, code: secondSku })

    const applied = await inventory.apply(session.id, adminId)
    expect(applied.status).toBe('APPLIED')
    expect(await database.productVariant.findUniqueOrThrow({ where: { id: variantIds[0] } })).toMatchObject({
      stockQty: 7,
    })
    expect(await database.productVariant.findUniqueOrThrow({ where: { id: variantIds[1] } })).toMatchObject({
      stockQty: 2,
    })
    expect(
      await database.stockMovement.findMany({
        where: { referenceType: 'INVENTORY', referenceId: session.id },
        orderBy: { variantId: 'asc' },
      }),
    ).toMatchObject([
      { type: 'INVENTORY_ADJUSTMENT', quantity: 2, beforeQty: 5, afterQty: 7, userId: adminId },
      { type: 'INVENTORY_ADJUSTMENT', quantity: -1, beforeQty: 3, afterQty: 2, userId: adminId },
    ])
    expect(await database.auditLog.count({ where: { action: 'INVENTORY_APPLIED' } })).toBe(1)
  })

  it('refuse atomiquement un inventaire si un mouvement survient après le comptage', async () => {
    const session = await inventory.create(adminId)
    await inventory.setCount({ sessionId: session.id, variantId: variantIds[0], countedQty: 1 })

    await database.$transaction(async (transaction) => {
      const current = await transaction.productVariant.findUniqueOrThrow({
        where: { id: variantIds[0] },
        select: { stockQty: true },
      })
      await transaction.productVariant.update({
        where: { id: variantIds[0] },
        data: { stockQty: current.stockQty + 1 },
      })
      await transaction.stockMovement.create({
        data: {
          variantId: variantIds[0],
          userId: adminId,
          type: 'PURCHASE',
          quantity: 1,
          beforeQty: current.stockQty,
          afterQty: current.stockQty + 1,
        },
      })
    })

    await expect(inventory.apply(session.id, adminId)).rejects.toThrow('stock a changé')
    expect(await database.inventorySession.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({
      status: 'OPEN',
    })
    expect(
      await database.stockMovement.count({
        where: { referenceType: 'INVENTORY', referenceId: session.id },
      }),
    ).toBe(0)
    expect(
      await database.productVariant.findUniqueOrThrow({ where: { id: variantIds[0] } }),
    ).toMatchObject({ stockQty: 8 })
    await inventory.cancel(session.id, adminId)
  })

  it('refuse les comptages invalides et la validation sans ligne comptée', async () => {
    const session = await inventory.create(adminId)
    await expect(
      inventory.setCount({ sessionId: session.id, variantId: variantIds[0], countedQty: -1 }),
    ).rejects.toThrow()
    await expect(inventory.apply(session.id, adminId)).rejects.toThrow('au moins une quantité')
    await inventory.cancel(session.id, adminId)
  })
})
