import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { SaleService } from '../../electron/main/sales'

describe('encaissement des ventes', () => {
  let directory: string
  let database: PrismaClient
  let sales: SaleService
  let cashierId: number
  let variantSequence = 0

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-ventes-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const cashier = await database.user.create({
      data: { username: 'caissier-ventes', passwordHash: 'test-hash', role: 'CASHIER' },
    })
    cashierId = cashier.id
    sales = new SaleService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  async function createVariant(stockQty: number): Promise<number> {
    variantSequence += 1
    const category = await database.category.upsert({
      where: { normalizedName: 'vente-test' },
      create: { name: 'Vente test', normalizedName: 'vente-test' },
      update: {},
    })
    const product = await database.product.create({
      data: {
        name: `Article ${variantSequence}`,
        searchKey: `article ${variantSequence}`,
        categoryId: category.id,
        variants: {
          create: {
            size: 'M',
            color: 'Bleu',
            sku: `LCL-VENTE-${variantSequence}`,
            searchKey: `lcl-vente-${variantSequence}`,
            costPrice: '900.00',
            salePrice: '1500.00',
            stockQty,
          },
        },
      },
      include: { variants: true },
    })
    return product.variants[0].id
  }

  async function setSalesConfiguration(input: {
    vatEnabled: boolean
    vatRate: string
    vatIncludedInPrice: boolean
    bankTransferEnabled: boolean
  }) {
    const values = {
      vat_enabled: String(input.vatEnabled),
      vat_rate: input.vatRate,
      vat_included_in_price: String(input.vatIncludedInPrice),
      payment_methods: JSON.stringify([
        { value: 'CASH', label: 'Espèces', enabled: true },
        { value: 'BANK_TRANSFER', label: 'Carte / virement', enabled: input.bankTransferEnabled },
        { value: 'CHECK', label: 'Chèque', enabled: true },
        { value: 'OTHER', label: 'Autre', enabled: false },
      ]),
    }
    for (const [key, value] of Object.entries(values)) {
      await database.setting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      })
    }
  }

  it('met un panier en attente, vérifie la disponibilité au retour et le réserve à son vendeur', async () => {
    const variantId = await createVariant(2)
    const parked = await sales.saveParkedSale(
      {
        name: 'Client à rappeler',
        discount: '25.00',
        creditSale: true,
        customerName: 'Client Test',
        customerPhone: '0555112233',
        lines: [{ variantId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: '1000.00' }],
      },
      cashierId,
    )
    expect(parked).toMatchObject({ name: 'Client à rappeler', itemCount: 2 })
    expect(await sales.listParkedSales(cashierId)).toHaveLength(1)

    const otherUser = await database.user.create({
      data: { username: 'autre-caissier', passwordHash: 'test-hash', role: 'CASHIER' },
    })
    await expect(sales.resumeParkedSale(parked.id, otherUser.id)).rejects.toThrow('pas accessible')

    await database.productVariant.update({
      where: { id: variantId },
      data: { stockQty: 1 },
    })
    await expect(sales.resumeParkedSale(parked.id, cashierId)).rejects.toThrow('Stock insuffisant')
    expect(await sales.listParkedSales(cashierId)).toHaveLength(1)

    await database.productVariant.update({
      where: { id: variantId },
      data: { stockQty: 2 },
    })
    const resumed = await sales.resumeParkedSale(parked.id, cashierId)
    expect(resumed).toMatchObject({
      name: 'Client à rappeler',
      discount: '25.00',
      creditSale: true,
      customerName: 'Client Test',
      customerPhone: '0555112233',
      lines: [{ quantity: 2, variant: { costPrice: null } }],
      payments: [{ method: 'CASH', amount: '1000.00' }],
    })
    expect(resumed.lines[0].productName).toMatch(/^Article /)
    expect(await sales.listParkedSales(cashierId)).toHaveLength(0)
  })

  it('encaisse une vente avec paiements mixtes et garde le coût de revient historique', async () => {
    const variantId = await createVariant(5)

    const sale = await sales.create(
      {
        discount: '100.00',
        lines: [{ variantId, quantity: 2 }],
        payments: [
          { method: 'CASH', amount: '1900.00' },
          { method: 'BANK_TRANSFER', amount: '1000.00' },
        ],
      },
      cashierId,
    )

    expect(sale).toMatchObject({
      subtotal: '3000.00',
      discount: '100.00',
      total: '2900.00',
      paid: '2900.00',
      cashier: 'caissier-ventes',
    })

    expect(sale.ticketNo).toMatch(/^VTE-\d{8}-\d{6}$/)
    expect(sale.payments.map((payment) => payment.amount)).toEqual(['1900.00', '1000.00'])
    expect(sale.items).toMatchObject([
      { quantity: 2, unitPrice: '1500.00', discount: '100.00', lineTotal: '2900.00' },
    ])
    const savedLine = await database.saleItem.findFirstOrThrow({ where: { saleId: sale.id } })
    expect(savedLine.unitCost.toFixed(2)).toBe('900.00')
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(3)
    expect(await database.stockMovement.findFirst({
      where: { referenceType: 'SALE', referenceId: sale.id },
    })).toMatchObject({ type: 'SALE', quantity: -2, beforeQty: 5, afterQty: 3 })
  })

  it('filtre l’historique des ventes par période et masque le coût pour un vendeur', async () => {
    const variantId = await createVariant(2)
    const sale = await sales.create({
      discount: '0',
      lines: [{ variantId, quantity: 1 }],
      payments: [{ method: 'CASH', amount: '1500.00' }],
    }, cashierId)

    const previousMonth = new Date()
    previousMonth.setDate(15)
    previousMonth.setMonth(previousMonth.getMonth() - 1)
    await database.sale.update({
      where: { id: sale.id },
      data: { createdAt: previousMonth },
    })

    const fromDate = `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, '0')}-01`
    const toDate = new Date(previousMonth.getFullYear(), previousMonth.getMonth() + 1, 0)
    const result = await sales.listHistory({
      fromDate,
      toDate: `${toDate.getFullYear()}-${String(toDate.getMonth() + 1).padStart(2, '0')}-${String(toDate.getDate()).padStart(2, '0')}`,
      page: 1,
    })

    expect(result.sales.map((item) => item.id)).toContain(sale.id)
    expect(result.sales.find((item) => item.id === sale.id)?.items[0].unitCost).toBeNull()
    expect((await sales.listHistory({
      fromDate,
      toDate: `${toDate.getFullYear()}-${String(toDate.getMonth() + 1).padStart(2, '0')}-${String(toDate.getDate()).padStart(2, '0')}`,
      page: 1,
    }, true)).sales.find((item) => item.id === sale.id)?.items[0].unitCost).toBe('900.00')
  })

  it('calcule la TVA incluse, conserve son instantané et rembourse le montant TTC', async () => {
    await setSalesConfiguration({
      vatEnabled: true,
      vatRate: '19.00',
      vatIncludedInPrice: true,
      bankTransferEnabled: true,
    })
    try {
      const variantId = await createVariant(2)
      const sale = await sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 1 }],
          payments: [{ method: 'CASH', amount: '1500.00' }],
        },
        cashierId,
      )

      expect(sale).toMatchObject({
        subtotal: '1500.00',
        taxAmount: '239.50',
        vatRate: '19.00',
        vatIncludedInPrice: true,
        total: '1500.00',
        items: [{ taxAmount: '239.50', lineTotal: '1260.50' }],
      })

      await setSalesConfiguration({
        vatEnabled: false,
        vatRate: '0.00',
        vatIncludedInPrice: true,
        bankTransferEnabled: true,
      })
      expect((await sales.list()).find((item) => item.id === sale.id)).toMatchObject({
        taxAmount: '239.50',
        total: '1500.00',
      })

      const returned = await sales.createReturn(
        {
          saleId: sale.id,
          reason: 'Retour de contrôle',
          method: 'CASH',
          lines: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        },
        cashierId,
      )
      expect(returned.returned).toMatchObject({
        taxAmount: '239.50',
        refundAmount: '1500.00',
      })
    } finally {
      await setSalesConfiguration({
        vatEnabled: false,
        vatRate: '19.00',
        vatIncludedInPrice: true,
        bankTransferEnabled: true,
      })
    }
  })

  it('ajoute la TVA exclue au total et refuse un mode désactivé', async () => {
    await setSalesConfiguration({
      vatEnabled: true,
      vatRate: '19.00',
      vatIncludedInPrice: false,
      bankTransferEnabled: false,
    })
    try {
      const variantId = await createVariant(2)
      await expect(
        sales.create(
          {
            discount: '0',
            lines: [{ variantId, quantity: 1 }],
            payments: [{ method: 'BANK_TRANSFER', amount: '1785.00' }],
          },
          cashierId,
        ),
      ).rejects.toThrow('mode de paiement')

      const sale = await sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 1 }],
          payments: [{ method: 'CASH', amount: '1785.00' }],
        },
        cashierId,
      )
      expect(sale).toMatchObject({
        taxAmount: '285.00',
        vatIncludedInPrice: false,
        total: '1785.00',
        items: [{ taxAmount: '285.00', lineTotal: '1500.00' }],
      })
    } finally {
      await setSalesConfiguration({
        vatEnabled: false,
        vatRate: '19.00',
        vatIncludedInPrice: true,
        bankTransferEnabled: true,
      })
    }
  })

  it('refuse une vente qui ferait passer le stock sous zéro sans rien enregistrer', async () => {
    const variantId = await createVariant(1)
    const saleCount = await database.sale.count()

    await expect(
      sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 2 }],
          payments: [{ method: 'CASH', amount: '3000.00' }],
        },
        cashierId,
      ),
    ).rejects.toThrow('Stock insuffisant')

    expect(await database.sale.count()).toBe(saleCount)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(1)
    expect(await database.stockMovement.count({ where: { variantId, type: 'SALE' } })).toBe(0)
  })

  it('refuse un encaissement supérieur au total avant toute écriture', async () => {
    const variantId = await createVariant(4)
    const saleCount = await database.sale.count()

    await expect(
      sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 1 }],
          payments: [{ method: 'CASH', amount: '1600.00' }],
        },
        cashierId,
      ),
    ).rejects.toThrow('ne peut pas dépasser')

    expect(await database.sale.count()).toBe(saleCount)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(4)
  })

  it('suit un crédit client et ses versements partiels sans dépasser les soldes', async () => {
    const variantId = await createVariant(4)
    const sale = await sales.create(
      {
        discount: '0',
        customerName: 'Client Crédit',
        customerPhone: '0555001122',
        lines: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: '500.00' }],
      },
      cashierId,
    )

    expect(sale).toMatchObject({
      customerName: 'Client Crédit',
      paid: '500.00',
      dueAmount: '1000.00',
      status: 'PARTIALLY_PAID',
    })
    expect((await database.customer.findUniqueOrThrow({
      where: { phone: '0555001122' },
    })).balance.toFixed(2)).toBe('1000.00')

    await expect(
      sales.payCustomerDebt(
        { saleId: sale.id, amount: '1001.00', method: 'CASH' },
        cashierId,
      ),
    ).rejects.toThrow('dépasse la dette')

    const firstPayment = await sales.payCustomerDebt(
      { saleId: sale.id, amount: '250.00', method: 'CASH' },
      cashierId,
    )
    expect(firstPayment).toMatchObject({
      paid: '750.00',
      dueAmount: '750.00',
      status: 'PARTIALLY_PAID',
    })

    const finalPayment = await sales.payCustomerDebt(
      { saleId: sale.id, amount: '750.00', method: 'BANK_TRANSFER' },
      cashierId,
    )
    expect(finalPayment).toMatchObject({
      paid: '1500.00',
      dueAmount: '0.00',
      status: 'COMPLETED',
    })
    expect(finalPayment.payments).toHaveLength(3)
    expect((await database.customer.findUniqueOrThrow({
      where: { phone: '0555001122' },
    })).balance.toFixed(2)).toBe('0.00')
  })

  it('enregistre un crédit entièrement impayé avec client et sans faux paiement', async () => {
    const variantId = await createVariant(2)
    const sale = await sales.create(
      {
        discount: '0',
        customerName: 'Client à crédit',
        lines: [{ variantId, quantity: 1 }],
        payments: [],
      },
      cashierId,
    )

    expect(sale).toMatchObject({
      paid: '0.00',
      dueAmount: '1500.00',
      status: 'UNPAID',
      customerName: 'Client à crédit',
      payments: [],
    })
    expect((await database.customer.findFirstOrThrow({
      where: { name: 'Client à crédit' },
    })).balance.toFixed(2)).toBe('1500.00')

    await expect(
      sales.createReturn(
        {
          saleId: sale.id,
          reason: 'Retour avant règlement',
          method: 'CASH',
          lines: [{ saleItemId: sale.items[0].id, quantity: 1 }],
        },
        cashierId,
      ),
    ).rejects.toThrow('entièrement réglée')
  })

  it('retourne partiellement puis complètement un article, rembourse le net et réintègre le stock', async () => {
    const variantId = await createVariant(5)
    const sale = await sales.create(
      {
        discount: '100.00',
        lines: [{ variantId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: '2900.00' }],
      },
      cashierId,
    )

    const firstReturn = await sales.createReturn(
      {
        saleId: sale.id,
        reason: 'Taille inadaptée',
        method: 'CASH',
        lines: [{ saleItemId: sale.items[0].id, quantity: 1 }],
      },
      cashierId,
    )
    expect(firstReturn.returned).toMatchObject({
      refundAmount: '1450.00',
      method: 'CASH',
    })
    expect(firstReturn.sale).toMatchObject({ returnedAmount: '1450.00', returnsCount: 1 })
    expect(firstReturn.sale.items[0].returnableQuantity).toBe(1)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(4)

    await expect(
      sales.createReturn(
        {
          saleId: sale.id,
          reason: 'Quantité excessive',
          method: 'CASH',
          lines: [{ saleItemId: sale.items[0].id, quantity: 2 }],
        },
        cashierId,
      ),
    ).rejects.toThrow('dépasse le solde')

    const finalReturn = await sales.createReturn(
      {
        saleId: sale.id,
        reason: 'Retour du second article',
        method: 'BANK_TRANSFER',
        lines: [{ saleItemId: sale.items[0].id, quantity: 1 }],
      },
      cashierId,
    )
    expect(finalReturn.returned.refundAmount).toBe('1450.00')
    expect(finalReturn.sale).toMatchObject({ returnedAmount: '2900.00', returnsCount: 2 })
    expect(finalReturn.sale.items[0].returnableQuantity).toBe(0)
    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(5)
    expect(await database.stockMovement.count({
      where: { referenceType: 'RETURN', variantId },
    })).toBe(2)
  })

  it('exige un client pour toute dette et conserve le stock si le client manque', async () => {
    const variantId = await createVariant(3)

    await expect(
      sales.create(
        {
          discount: '0',
          lines: [{ variantId, quantity: 1 }],
          payments: [],
        },
        cashierId,
      ),
    ).rejects.toThrow('nom du client est obligatoire')

    expect((await database.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stockQty)
      .toBe(3)
    expect(await database.stockMovement.count({ where: { variantId, type: 'SALE' } })).toBe(0)
  })
})
