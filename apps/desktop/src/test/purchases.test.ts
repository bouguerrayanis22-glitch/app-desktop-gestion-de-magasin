import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PurchaseService } from '../../electron/main/purchases'
import { applyMigrations } from '../../electron/main/database'

describe('réception des achats', () => {
  let directory: string
  let database: PrismaClient
  let purchases: PurchaseService
  let adminId: number
  let variantId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-achats-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-achats', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    const category = await database.category.create({
      data: { name: 'Femme', normalizedName: 'femme' },
    })
    const product = await database.product.create({
      data: {
        name: 'Robe',
        searchKey: 'robe femme',
        categoryId: category.id,
        variants: {
          create: {
            size: 'M',
            color: 'Rouge',
            sku: 'LCL-000500',
            searchKey: 'lcl-000500 robe m rouge',
            costPrice: '1000.00',
            salePrice: '2500.00',
            stockQty: 10,
            minStock: 2,
          },
        },
      },
      include: { variants: true },
    })
    variantId = product.variants[0].id
    purchases = new PurchaseService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('réceptionne dans une transaction, recalcule le coût moyen et suit dette et mouvement', async () => {
    const result = await purchases.receive(
      {
        supplierName: 'Fournisseur Textile',
        invoiceNo: 'FAC-001',
        discount: '10.00',
        paidAmount: '150.00',
        paymentMethod: 'CASH',
        lines: [{ variantId, quantity: 5, unitCost: '2000.00', salePrice: '3000.00' }],
        notes: 'Réception du matin',
      },
      adminId,
    )

    expect(result).toMatchObject({
      supplierName: 'Fournisseur Textile',
      total: '9990.00',
      paidAmount: '150.00',
      dueAmount: '9840.00',
    })
    const variant = await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })
    expect(variant.stockQty).toBe(10)
    expect(variant.costPrice.toFixed(2)).toBe('1000.00')
    expect(variant.salePrice.toFixed(2)).toBe('2500.00')
    expect((await database.supplier.findFirstOrThrow()).balance.toFixed(2)).toBe('9840.00')
    expect(await database.stockMovement.count({ where: { referenceId: result.id } })).toBe(0)
    expect(await database.supplierPayment.count({ where: { purchaseId: result.id } })).toBe(1)
    expect(result.payments).toMatchObject([{ amount: '150.00', method: 'CASH' }])
  })

  it('refuse une réception non réglée si aucun fournisseur n’est indiqué', async () => {
    await expect(
      purchases.receive(
        {
          supplierName: '',
          discount: '0',
          paidAmount: '0',
          lines: [{ variantId, quantity: 1, unitCost: '1000', salePrice: undefined }],
        },
        adminId,
      ),
    ).rejects.toThrow('Le fournisseur est obligatoire')

    expect(await database.purchase.count()).toBe(1)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(10)
  })

  it('refuse un montant payé supérieur au total et ne modifie aucun stock', async () => {
    await expect(
      purchases.receive(
        {
          supplierName: 'Autre fournisseur',
          discount: '0',
          paidAmount: '999999',
          paymentMethod: 'CASH',
          lines: [{ variantId, quantity: 1, unitCost: '1000', salePrice: undefined }],
        },
        adminId,
      ),
    ).rejects.toThrow('Le montant payé')

    expect(await database.purchase.count()).toBe(1)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty).toBe(10)
  })

  it('enregistre un achat simplifié sans modifier le stock ni créer de mouvement', async () => {
    const before = await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })
    const movementCount = await database.stockMovement.count()
    const result = await purchases.createSimple(
      {
        supplierName: 'Fournisseur Simple',
        total: '750.00',
        purchaseDate: '2026-11-20',
        notes: 'Bon sans réception',
      },
      adminId,
    )
    const after = await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })

    expect(result.supplierName).toBe('Fournisseur Simple')
    expect(result.total).toBe('750.00')
    expect(result.items).toHaveLength(0)
    expect(after.stockQty).toBe(before.stockQty)
    expect(await database.stockMovement.count()).toBe(movementCount)
  })

  it('enregistre plusieurs paiements partiels sans dépasser la dette restante', async () => {
    const first = await purchases.paySupplierDebt(
      { purchaseId: 1, amount: '1000.00', method: 'CASH', note: 'Premier versement' },
      adminId,
    )
    expect(first).toMatchObject({ paidAmount: '1150.00', dueAmount: '8840.00' })
    expect((await database.supplier.findFirstOrThrow()).balance.toFixed(2)).toBe('8840.00')

    await expect(
      purchases.paySupplierDebt(
        { purchaseId: 1, amount: '9000.00', method: 'CASH' },
        adminId,
      ),
    ).rejects.toThrow('dépasse la dette')

    const second = await purchases.paySupplierDebt(
      { purchaseId: 1, amount: '8840.00', method: 'BANK_TRANSFER' },
      adminId,
    )
    expect(second).toMatchObject({ paidAmount: '9990.00', dueAmount: '0.00', status: 'PAID' })
    expect(await database.supplierPayment.count({ where: { purchaseId: 1 } })).toBe(3)
    expect((await database.supplier.findFirstOrThrow()).balance.toFixed(2)).toBe('0.00')
  })

  it('annule une réception impayée, restaure le stock et inverse la dette en conservant la trace', async () => {
    const purchase = await purchases.receive(
      {
        supplierName: 'Fournisseur Annulation',
        discount: '0.00',
        paidAmount: '0.00',
        lines: [{ variantId, quantity: 2, unitCost: '1500.00' }],
      },
      adminId,
    )
    const quantityBeforeCancel = (await database.productVariant.findUniqueOrThrow({
      where: { id: variantId },
    })).stockQty

    const cancelled = await purchases.cancel(purchase.id, adminId, 'Erreur de réception')

    expect(cancelled).toMatchObject({ status: 'CANCELLED', dueAmount: '0.00' })
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(quantityBeforeCancel - 2)
    expect((await database.supplier.findFirstOrThrow({
      where: { normalizedName: 'fournisseur annulation' },
    })).balance.toFixed(2)).toBe('0.00')
    expect(await database.stockMovement.count({
      where: { referenceId: purchase.id, type: 'PURCHASE_CANCELLATION' },
    })).toBe(1)
  })

  it('refuse l’annulation après un mouvement sortant postérieur à la réception', async () => {
    const purchase = await purchases.receive(
      {
        supplierName: 'Fournisseur Déjà Utilisé',
        discount: '0.00',
        paidAmount: '0.00',
        lines: [{ variantId, quantity: 2, unitCost: '1500.00' }],
      },
      adminId,
    )
    const variant = await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })
    await database.productVariant.update({
      where: { id: variantId },
      data: { stockQty: { decrement: 1 } },
    })
    await database.stockMovement.create({
      data: {
        variantId,
        userId: adminId,
        type: 'SALE',
        quantity: 1,
        beforeQty: variant.stockQty,
        afterQty: variant.stockQty - 1,
      },
    })

    await expect(purchases.cancel(purchase.id, adminId, 'Erreur de réception')).rejects.toThrow(
      'mouvement de sortie',
    )
    expect((await database.purchase.findUniqueOrThrow({ where: { id: purchase.id } })).status)
      .not.toBe('CANCELLED')
  })
})
