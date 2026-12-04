import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ProductService } from '../../electron/main/products'
import { applyMigrations } from '../../electron/main/database'
import { DashboardService, getLocalDateKey } from '../../electron/main/dashboard'
import { SaleService } from '../../electron/main/sales'

describe('catalogue des produits', () => {
  let directory: string
  let database: PrismaClient
  let products: ProductService
  let adminId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-produits-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-produits', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    products = new ProductService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('crée un produit avec plusieurs variantes et des SKU internes séquentiels', async () => {
    const product = await products.create(
      {
        name: 'Chemise Élégante',
        category: 'Homme',
        brand: 'Atelier Nord',
        description: 'Chemise en coton',
        variants: [
          { size: 'M', color: 'Bleu', barcode: '', costPrice: '1800', salePrice: '3200', stockQty: 4, minStock: 1 },
          { size: 'L', color: 'Bleu', barcode: '1234567890123', costPrice: '1800.50', salePrice: '3200', stockQty: 2, minStock: 1 },
        ],
      },
      adminId,
    )

    expect(product).toMatchObject({
      name: 'Chemise Élégante',
      category: 'Homme',
      brand: 'Atelier Nord',
      variants: [
        { sku: 'LCL-000002', size: 'L', color: 'Bleu', barcode: '1234567890123', stockQty: 2 },
        { sku: 'LCL-000001', size: 'M', color: 'Bleu', barcode: null, stockQty: 4 },
      ],
    })
    expect(product.variants[0].costPrice).toBe('1800.50')
    expect(product.variants[0].salePrice).toBe('3200.00')
    expect(await database.auditLog.count({ where: { action: 'PRODUCT_CREATED' } })).toBe(1)
    expect(await database.category.count()).toBe(1)
    expect(await database.brand.count()).toBe(1)
    expect(await database.stockMovement.count({ where: { type: 'INITIAL_STOCK' } })).toBe(2)
  })

  it('recherche sans tenir compte des accents ni de la casse et masque le coût si demandé', async () => {
    const results = await products.search('CHEMISE elegante', false, false)

    expect(results).toHaveLength(1)
    expect(results[0].variants[0].costPrice).toBeNull()
    expect(results[0].variants[0].salePrice).toBe('3200.00')

    const barcodeResult = await products.search('1234567890123', false, true)
    expect(barcodeResult).toHaveLength(1)
    expect(barcodeResult[0].variants[0].costPrice).toBe('1800.50')

    const skuResult = await products.search('LCL-000001', false, false)
    expect(skuResult).toHaveLength(1)
  })

  it('désactive et réactive un produit avec une trace d’audit', async () => {
    const [product] = await products.search('chemise elegante', false, false)

    await products.setActive(product.id, false, adminId)
    expect(await products.search('chemise elegante', false, false)).toHaveLength(0)
    expect(await products.search('chemise elegante', true, false)).toHaveLength(1)

    await products.setActive(product.id, true, adminId)
    expect(await products.search('chemise elegante', false, false)).toHaveLength(1)
    expect(
      await database.auditLog.count({
        where: { action: { in: ['PRODUCT_DEACTIVATED', 'PRODUCT_ACTIVATED'] } },
      }),
    ).toBe(2)
  })

  it('refuse un code-barres déjà attribué et annule la création entière', async () => {
    await expect(
      products.create(
        {
          name: 'Chemise doublon',
          category: 'Homme',
          variants: [
            { size: 'L', color: 'Noir', barcode: '1234567890123', costPrice: '1000', salePrice: '2000', stockQty: 0, minStock: 0 },
          ],
        },
        adminId,
      ),
    ).rejects.toThrow()

    expect(await database.product.count({ where: { name: 'Chemise doublon' } })).toBe(0)
  })

  it('trace les changements de prix et de stock sans modifier le bénéfice des ventes passées', async () => {
    const category = await database.category.upsert({
      where: { normalizedName: 'modification-test' },
      create: { name: 'Modification test', normalizedName: 'modification-test' },
      update: {},
    })
    const product = await database.product.create({
      data: {
        name: 'Produit à modifier',
        searchKey: 'produit a modifier',
        categoryId: category.id,
        variants: {
          create: {
            size: 'M',
            color: 'Noir',
            sku: 'LCL-MODIF-1',
            searchKey: 'lcl-modif-1',
            costPrice: '10.00',
            salePrice: '20.00',
            stockQty: 3,
            minStock: 1,
          },
        },
      },
      include: { variants: true },
    })
    const variant = product.variants[0]
    const sales = new SaleService(database)
    const dashboard = new DashboardService(database)
    const sale = await sales.create(
      {
        discount: '0',
        lines: [{ variantId: variant.id, quantity: 1 }],
        payments: [{ method: 'CASH', amount: '20.00' }],
      },
      adminId,
    )

    await products.update(
      {
        id: product.id,
        name: product.name,
        category: 'Modification test',
        brand: '',
        description: '',
        active: true,
        variants: [{
          id: variant.id,
          size: variant.size,
          color: variant.color,
          barcode: '',
          costPrice: '15.00',
          salePrice: '25.00',
          stockQty: 3,
          minStock: 1,
        }],
      },
      adminId,
    )

    const savedSaleItem = await database.saleItem.findFirstOrThrow({ where: { saleId: sale.id } })
    expect(savedSaleItem.unitPrice.toFixed(2)).toBe('20.00')
    expect(savedSaleItem.unitCost.toFixed(2)).toBe('10.00')
    expect(await dashboard.getDailySummary(getLocalDateKey(), true)).toMatchObject({
      grossProfit: '10.00',
    })
    const priceChange = await database.priceHistory.findFirstOrThrow({
      where: { variantId: variant.id },
    })
    expect(priceChange).toMatchObject({ userId: adminId })
    expect([
      priceChange.oldCost.toFixed(2),
      priceChange.newCost.toFixed(2),
      priceChange.oldSale.toFixed(2),
      priceChange.newSale.toFixed(2),
    ]).toEqual(['10.00', '15.00', '20.00', '25.00'])
    const movement = await database.stockMovement.findFirstOrThrow({
      where: { variantId: variant.id, type: 'ADJUSTMENT' },
    })
    expect(movement).toMatchObject({
      quantity: 1,
      beforeQty: 2,
      afterQty: 3,
      userId: adminId,
    })
  })
})
