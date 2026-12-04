import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../electron/main/database'
import { PartiesService } from '../../electron/main/parties'

describe('répertoire clients et fournisseurs', () => {
  let directory: string
  let database: PrismaClient
  let parties: PartiesService
  let actorId: number
  let customerId: number
  let supplierId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-tiers-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-tiers', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    actorId = admin.id
    parties = new PartiesService(database)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('crée et modifie des fiches sans remettre à zéro les soldes', async () => {
    const customer = await parties.createCustomer(
      { name: 'Client de test', phone: '0550000001', address: 'Alger' },
      actorId,
    )
    const supplier = await parties.createSupplier(
      { name: 'Fournisseur de test', phone: '0550000002', address: 'Oran' },
      actorId,
    )
    customerId = customer.id
    supplierId = supplier.id
    expect(customer).toMatchObject({
      name: 'Client de test',
      phone: '0550000001',
      address: 'Alger',
      balance: '0.00',
      saleCount: 0,
    })
    expect(supplier).toMatchObject({
      name: 'Fournisseur de test',
      phone: '0550000002',
      address: 'Oran',
      balance: '0.00',
      purchaseCount: 0,
    })

    await database.customer.update({
      where: { id: customerId },
      data: { balance: '125.00' },
    })
    await database.supplier.update({
      where: { id: supplierId },
      data: { balance: '300.00' },
    })
    const updatedCustomer = await parties.updateCustomer(
      customerId,
      { name: 'Client modifié', phone: '0550000003', address: 'Blida' },
      actorId,
    )
    const updatedSupplier = await parties.updateSupplier(
      supplierId,
      { name: 'Fournisseur modifié', phone: '0550000004', address: 'Tlemcen' },
      actorId,
    )
    expect(updatedCustomer).toMatchObject({
      name: 'Client modifié',
      phone: '0550000003',
      address: 'Blida',
      balance: '125.00',
    })
    expect(updatedSupplier).toMatchObject({
      name: 'Fournisseur modifié',
      phone: '0550000004',
      address: 'Tlemcen',
      balance: '300.00',
    })
  })

  it('affiche l’historique des ventes à crédit et des achats fournisseur', async () => {
    const sale = await database.sale.create({
      data: {
        ticketNo: `CLIENT-TEST-${Date.now()}`,
        userId: actorId,
        customerId,
        subtotal: '200.00',
        total: '200.00',
        paid: '75.00',
        dueAmount: '125.00',
      },
    })
    await database.return.create({
      data: {
        ticketNo: `RETOUR-CLIENT-${Date.now()}`,
        saleId: sale.id,
        userId: actorId,
        reason: 'Retour de test',
        refundAmount: '20.00',
        method: 'CASH',
      },
    })
    const purchase = await database.purchase.create({
      data: {
        supplierId,
        userId: actorId,
        subtotal: '500.00',
        discount: '0.00',
        total: '500.00',
        paidAmount: '200.00',
        dueAmount: '300.00',
        status: 'PARTIALLY_PAID',
      },
    })
    await database.supplierPayment.create({
      data: {
        supplierId,
        purchaseId: purchase.id,
        userId: actorId,
        amount: '200.00',
        method: 'BANK_TRANSFER',
      },
    })

    const customerHistory = await parties.getCustomerHistory(customerId)
    const supplierHistory = await parties.getSupplierHistory(supplierId)
    expect(customerHistory).toMatchObject({
      customer: { balance: '125.00', saleCount: 1 },
      sales: [{ ticketNo: sale.ticketNo, dueAmount: '125.00', returnedAmount: '20.00' }],
      hasMore: false,
    })
    expect(supplierHistory).toMatchObject({
      supplier: { balance: '300.00', purchaseCount: 1 },
      purchases: [{
        invoiceNo: null,
        total: '500.00',
        paidAmount: '200.00',
        dueAmount: '300.00',
        payments: [{ amount: '200.00', method: 'BANK_TRANSFER' }],
      }],
      hasMore: false,
    })
  })

  it('refuse une fiche manquante ou des coordonnées sans nom', async () => {
    await expect(
      parties.createCustomer({ name: '   ', phone: '', address: '' }, actorId),
    ).rejects.toThrow('Le nom est obligatoire')
    await expect(parties.getSupplierHistory(999999)).rejects.toThrow('n’existe plus')
  })
})
