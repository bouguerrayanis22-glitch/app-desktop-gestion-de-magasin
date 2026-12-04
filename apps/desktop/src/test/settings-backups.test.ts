import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BackupService } from '../../electron/main/backups'
import { applyMigrations } from '../../electron/main/database'
import { SettingsService, type PaymentMethodSetting } from '../../electron/main/settings'

const paymentMethods: PaymentMethodSetting[] = [
  { value: 'CASH', label: 'Espèces', enabled: true },
  { value: 'BANK_TRANSFER', label: 'Carte / virement', enabled: true },
  { value: 'CHECK', label: 'Chèque', enabled: true },
  { value: 'OTHER', label: 'Autre', enabled: false },
]

const defaultSalesSettings = {
  vatEnabled: false,
  vatRate: '19.00',
  vatIncludedInPrice: true,
  receiptWidthMm: '80' as const,
  paymentMethods,
}

describe('paramètres et sauvegardes SQLite', () => {
  let directory: string
  let database: PrismaClient
  let settings: SettingsService
  let backups: BackupService
  let backupDirectory: string
  let adminId: number

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-parametres-'))
    const databasePath = join(directory, 'magasin.db')
    backupDirectory = join(directory, 'backups')
    database = new PrismaClient({
      datasources: { db: { url: `file:${databasePath.replace(/\\/g, '/')}` } },
    })
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    const admin = await database.user.create({
      data: { username: 'admin-parametres', passwordHash: 'test-hash', role: 'ADMIN' },
    })
    adminId = admin.id
    settings = new SettingsService(database)
    backups = new BackupService(database, databasePath, backupDirectory)
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('conserve les informations du magasin et les options de sauvegarde validées', async () => {
    const defaults = await settings.get(backupDirectory)
    expect(defaults).toMatchObject({
      storeName: 'Maison Magasin',
      automaticBackupEnabled: true,
      backupRetentionDays: 30,
      backupDirectory,
    })

    await settings.save({
      storeName: 'Boutique Test',
      address: '12 rue du Centre',
      phone: '0550000000',
      nif: 'NIF-123',
      rc: 'RC-456',
      ai: 'AI-789',
      receiptFooter: 'À bientôt',
      automaticBackupEnabled: false,
      backupRetentionDays: 14,
      ...defaultSalesSettings,
    }, adminId)
    expect(await settings.get(backupDirectory)).toMatchObject({
      storeName: 'Boutique Test',
      address: '12 rue du Centre',
      automaticBackupEnabled: false,
      backupRetentionDays: 14,
    })

    await expect(
      settings.save({
        storeName: '',
        address: '',
        phone: '',
        nif: '',
        rc: '',
        ai: '',
        receiptFooter: '',
        automaticBackupEnabled: true,
        backupRetentionDays: 0,
        ...defaultSalesSettings,
      }, adminId),
    ).rejects.toThrow()
  })

  it('crée une sauvegarde à chaud, vérifie son intégrité et évite les doublons journaliers', async () => {
    await settings.save({
      storeName: 'Boutique sauvegarde',
      address: '',
      phone: '',
      nif: '',
      rc: '',
      ai: '',
      receiptFooter: '',
      automaticBackupEnabled: true,
      backupRetentionDays: 30,
      ...defaultSalesSettings,
    }, adminId)

    const manualPath = join(backupDirectory, 'manuel.db')
    const manual = await backups.create(manualPath)
    expect(manual.name).toBe('manuel.db')
    await expect(backups.create(manualPath)).rejects.toThrow('existe déjà')
    const quotedPath = join(backupDirectory, "sauvegarde d'essai.db")
    await expect(backups.create(quotedPath)).resolves.toMatchObject({
      name: "sauvegarde d'essai.db",
    })

    const dueDate = new Date(2026, 10, 15, 12)
    await backups.runDailyIfDue(dueDate)
    await backups.runDailyIfDue(dueDate)
    const files = await backups.list()
    expect(files.map((file) => file.name)).toContain('gestion-magasin-2026-11-15.db')
    expect(files.filter((file) => file.name === 'gestion-magasin-2026-11-15.db')).toHaveLength(1)

    const obsoletePath = join(backupDirectory, 'gestion-magasin-2000-01-01.db')
    await writeFile(obsoletePath, 'old backup')
    const oldDate = new Date(2000, 0, 1)
    await utimes(obsoletePath, oldDate, oldDate)
    await backups.runDailyIfDue(new Date(2026, 10, 16, 12))
    expect(await readdir(backupDirectory)).not.toContain('gestion-magasin-2000-01-01.db')
  })

  it('restaure la sauvegarde validée et refuse un fichier SQLite étranger', async () => {
    await settings.save({
      storeName: 'État à restaurer',
      address: '',
      phone: '',
      nif: '',
      rc: '',
      ai: '',
      receiptFooter: '',
      automaticBackupEnabled: true,
      backupRetentionDays: 30,
      ...defaultSalesSettings,
    }, adminId)
    const restorePath = join(backupDirectory, 'avant-changement.db')
    await backups.create(restorePath)

    await settings.save({
      storeName: 'État plus récent',
      address: '',
      phone: '',
      nif: '',
      rc: '',
      ai: '',
      receiptFooter: '',
      automaticBackupEnabled: true,
      backupRetentionDays: 30,
      ...defaultSalesSettings,
    }, adminId)
    await backups.installRestoreFile(restorePath)
    await database.$connect()
    expect((await settings.get(backupDirectory)).storeName).toBe('État à restaurer')

    const unrelated = join(directory, 'étranger.db')
    const unrelatedDatabase = new PrismaClient({
      datasources: { db: { url: `file:${unrelated.replace(/\\/g, '/')}` } },
    })
    await unrelatedDatabase.$connect()
    await unrelatedDatabase.$disconnect()
    await expect(backups.validateRestoreFile(unrelated)).rejects.toThrow()
  })
})
