import { access, cp, copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, resolve } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { SettingsService } from './settings'

export type BackupFileView = {
  name: string
  path: string
  sizeBytes: number
  createdAt: string
}

export class BackupValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupValidationError'
  }
}

function sqliteFileUrl(filePath: string): string {
  return `file:${resolve(filePath).replace(/\\/g, '/')}`
}

function escapeSqlString(value: string): string {
  return value.split(String.fromCharCode(0)).join('').replace(/'/g, "''")
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function timestamp(date: Date): string {
  return `${formatLocalDate(date)}-${String(date.getHours()).padStart(2, '0')}${String(
    date.getMinutes(),
  ).padStart(2, '0')}${String(date.getSeconds()).padStart(2, '0')}${String(
    date.getMilliseconds(),
  ).padStart(3, '0')}`
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

export class BackupService {
  private readonly database: PrismaClient
  private readonly settings: SettingsService
  private readonly databasePath: string
  private readonly defaultBackupDirectory: string
  private operationQueue: Promise<void> = Promise.resolve()

  constructor(
    database: PrismaClient,
    databasePath: string,
    defaultBackupDirectory: string,
  ) {
    this.database = database
    this.settings = new SettingsService(database)
    this.databasePath = resolve(databasePath)
    this.defaultBackupDirectory = resolve(defaultBackupDirectory)
  }

  async create(destination: string): Promise<BackupFileView> {
    return this.withExclusive(() => this.createUnlocked(destination))
  }

  private async createUnlocked(destination: string): Promise<BackupFileView> {
    if (!isAbsolute(destination)) {
      throw new BackupValidationError('Le chemin de sauvegarde doit être un chemin absolu.')
    }
    const target = resolve(destination)
    if (target === this.databasePath || extname(target).toLowerCase() !== '.db') {
      throw new BackupValidationError(
        'Choisissez un fichier de sauvegarde .db différent de la base active.',
      )
    }
    await mkdir(dirname(target), { recursive: true })
    if (await fileExists(target)) {
      throw new BackupValidationError(
        'Ce fichier existe déjà. Choisissez un autre nom pour préserver la sauvegarde.',
      )
    }

    try {
      await this.database.$executeRawUnsafe(
        `VACUUM INTO '${escapeSqlString(target)}'`,
      )
      await this.assertValid(target)
      const purchasePhotos = resolve(dirname(this.databasePath), 'purchase-photos')
      const purchasePhotosBackup = `${target}.purchase-photos`
      if (await fileExists(purchasePhotos)) {
        await cp(purchasePhotos, purchasePhotosBackup, { recursive: true, force: true })
      }
      return this.toFileView(target)
    } catch (error) {
      await rm(target, { force: true }).catch((cleanupError: unknown) => {
        console.error('Impossible de nettoyer une sauvegarde incomplète.', cleanupError)
      })
      throw error
    }
  }

  async list(): Promise<BackupFileView[]> {
    const settings = await this.settings.get(this.defaultBackupDirectory)
    await mkdir(settings.backupDirectory, { recursive: true })
    const entries = await readdir(settings.backupDirectory, { withFileTypes: true })
    const files = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.db'))
        .map((entry) => this.toFileView(resolve(settings.backupDirectory, entry.name))),
    )
    return files.sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 50)
  }

  async runDailyIfDue(date = new Date()): Promise<void> {
    await this.withExclusive(async () => {
      const dateKey = formatLocalDate(date)
      const settings = await this.settings.get(this.defaultBackupDirectory)
      if (!settings.automaticBackupEnabled || settings.lastAutomaticBackupDate === dateKey) return

      await mkdir(settings.backupDirectory, { recursive: true })
      const destination = resolve(settings.backupDirectory, `gestion-magasin-${dateKey}.db`)
      if (await fileExists(destination)) {
        await this.assertValid(destination)
      } else {
        await this.createUnlocked(destination)
      }
      await this.settings.setLastAutomaticBackupDate(dateKey)
      await this.prune(settings.backupDirectory, settings.backupRetentionDays, date)
    })
  }

  async validateRestoreFile(filePath: string): Promise<void> {
    const source = resolve(filePath)
    if (source === this.databasePath || extname(source).toLowerCase() !== '.db') {
      throw new BackupValidationError(
        'Sélectionnez un fichier de sauvegarde .db différent de la base actuelle.',
      )
    }
    await this.assertValid(source)
  }

  async installRestoreFile(filePath: string): Promise<void> {
    return this.withExclusive(() => this.installRestoreFileUnlocked(filePath))
  }

  private async installRestoreFileUnlocked(filePath: string): Promise<void> {
    const source = resolve(filePath)
    await this.validateRestoreFile(source)

    const temporaryPath = `${this.databasePath}.restore`
    const previousPath = `${this.databasePath}.before-restore-${timestamp(new Date())}`
    await copyFile(source, temporaryPath)
    let disconnected = false
    let previousMoved = false
    try {
      await this.assertValid(temporaryPath)
      await this.database.$disconnect()
      disconnected = true
      if (await fileExists(this.databasePath)) {
        await rename(this.databasePath, previousPath)
        previousMoved = true
      }
      await rm(`${this.databasePath}-wal`, { force: true })
      await rm(`${this.databasePath}-shm`, { force: true })
      await rename(temporaryPath, this.databasePath)
      const purchasePhotosBackup = `${source}.purchase-photos`
      const purchasePhotos = resolve(dirname(this.databasePath), 'purchase-photos')
      if (await fileExists(purchasePhotosBackup)) {
        await rm(purchasePhotos, { recursive: true, force: true })
        await cp(purchasePhotosBackup, purchasePhotos, { recursive: true, force: true })
      }
    } catch (error) {
      await rm(temporaryPath, { force: true })
      if (previousMoved && (await fileExists(previousPath))) {
        await rm(this.databasePath, { force: true })
        await rename(previousPath, this.databasePath)
      }
      if (disconnected) await this.database.$connect()
      throw error
    }
  }

  async createPreRestoreBackup(): Promise<BackupFileView> {
    const destination = resolve(
      this.defaultBackupDirectory,
      `gestion-magasin-avant-restauration-${timestamp(new Date())}.db`,
    )
    return this.create(destination)
  }

  private async assertValid(filePath: string): Promise<void> {
    const verifier = new PrismaClient({
      datasources: { db: { url: sqliteFileUrl(filePath) } },
    })
    try {
      const integrity = await verifier.$queryRaw<{ integrity_check: string }[]>`PRAGMA integrity_check`
      if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
        throw new BackupValidationError('Le fichier SQLite est endommagé.')
      }
      await verifier.$queryRaw`SELECT "version" FROM "_app_migrations" LIMIT 1`
      await verifier.$queryRaw`SELECT "id" FROM "users" LIMIT 1`
    } finally {
      await verifier.$disconnect()
    }
  }

  private async prune(directory: string, retentionDays: number, now: Date): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true })
    const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000
    const automaticBackup = /^gestion-magasin-\d{4}-\d{2}-\d{2}\.db$/i
    for (const entry of entries) {
      if (!entry.isFile() || !automaticBackup.test(entry.name)) continue
      const filePath = resolve(directory, entry.name)
      if ((await stat(filePath)).mtimeMs < cutoff) await rm(filePath)
    }
  }

  private async toFileView(filePath: string): Promise<BackupFileView> {
    const details = await stat(filePath)
    return {
      name: basename(filePath),
      path: filePath,
      sizeBytes: details.size,
      createdAt: details.mtime.toISOString(),
    }
  }

  private async withExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation)
    this.operationQueue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}
