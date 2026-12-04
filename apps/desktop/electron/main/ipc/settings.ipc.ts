import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { copyFile, mkdir, readFile, rm, stat, rename } from 'node:fs/promises'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '../../../generated/prisma'
import { BackupService, BackupValidationError, type BackupFileView } from '../backups'
import { requirePermission } from '../access-control'
import {
  SettingsService,
  SettingsValidationError,
  readStoreLogoDataUrl,
  type SettingsInput,
  type StoreSettingsView,
} from '../settings'
import { getSession } from '../session-store'

const { dialog, ipcMain } = electron

type IpcResult<T> =
  | { success: true; data: T }
  | { success: false; message: string }

type SettingsHandlerOptions = {
  databasePath: string
  defaultBackupDirectory: string
  logoDirectory: string
  relaunch: () => void
}

function assertTrustedSender(event: IpcMainInvokeEvent, window: BrowserWindow): void {
  if (
    event.sender.id !== window.webContents.id ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== window.webContents.getURL()
  ) {
    throw new Error('Requête IPC non autorisée.')
  }
}

function requireAdmin(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'settings:write')
  return session
}

function failureMessage(error: unknown): string {
  if (error instanceof SettingsValidationError) return error.message
  if (error instanceof BackupValidationError) return error.message
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  console.error('Échec de la gestion des paramètres ou sauvegardes.', error)
  return 'Une erreur est survenue dans la base locale. Vérifiez le dossier et les droits d’accès.'
}

function dirnameIsLogoDirectory(path: string, logoDirectory: string): boolean {
  return resolve(path).startsWith(`${resolve(logoDirectory)}\\`)
}

export function registerSettingsHandlers(
  window: BrowserWindow,
  database: PrismaClient,
  options: SettingsHandlerOptions,
): void {
  const settings = new SettingsService(database)
  const backups = new BackupService(
    database,
    options.databasePath,
    options.defaultBackupDirectory,
  )

  ;[
    'settings:get',
    'settings:save',
    'settings:logo',
    'settings:choose-logo',
    'settings:remove-logo',
    'backups:list',
    'backups:create',
    'backups:choose-directory',
    'backups:restore',
  ].forEach((channel) => ipcMain.removeHandler(channel))

  ipcMain.handle('settings:get', async (event): Promise<IpcResult<StoreSettingsView>> => {
    assertTrustedSender(event, window)
    try {
      requireAdmin(event.sender.id)
      return {
        success: true,
        data: await settings.get(options.defaultBackupDirectory),
      }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }
  })

  ipcMain.handle(
    'settings:save',
    async (event, input: SettingsInput): Promise<IpcResult<StoreSettingsView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireAdmin(event.sender.id)
        await settings.save(input, session.id)
        return {
          success: true,
          data: await settings.get(options.defaultBackupDirectory),
        }
      } catch (error) {
        return { success: false, message: failureMessage(error) }
      }
    },
  )

  ipcMain.handle('settings:logo', async (event): Promise<IpcResult<string | null>> => {
    assertTrustedSender(event, window)
    try {
      requireAdmin(event.sender.id)
      const current = await settings.get(options.defaultBackupDirectory)
      return { success: true, data: await readStoreLogoDataUrl(current.logoPath) }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }
  })

  ipcMain.handle(
    'settings:choose-logo',
    async (event): Promise<IpcResult<StoreSettingsView | null>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireAdmin(event.sender.id)
        const selection = await dialog.showOpenDialog(window, {
          title: 'Choisir le logo du magasin',
          properties: ['openFile'],
          filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
        })
        if (selection.canceled || selection.filePaths.length === 0) {
          return { success: true, data: null }
        }
        const source = selection.filePaths[0]
        const extension = extname(source).toLowerCase()
        if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) {
          throw new SettingsValidationError('Choisissez une image PNG, JPEG ou WebP.')
        }
        if ((await stat(source)).size > 2 * 1024 * 1024) {
          throw new SettingsValidationError('Le logo ne doit pas dépasser 2 Mo.')
        }
        const image = await readFile(source)
        const validImage =
          (extension === '.png' &&
            image.length >= 8 &&
            image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
          ((extension === '.jpg' || extension === '.jpeg') &&
            image.length >= 3 &&
            image[0] === 255 &&
            image[1] === 216 &&
            image[2] === 255) ||
          (extension === '.webp' &&
            image.length >= 12 &&
            image.toString('ascii', 0, 4) === 'RIFF' &&
            image.toString('ascii', 8, 12) === 'WEBP')
        if (!validImage) {
          throw new SettingsValidationError('Le fichier sélectionné ne semble pas être une image valide.')
        }

        await mkdir(options.logoDirectory, { recursive: true })
        const destination = join(options.logoDirectory, `store-logo-${randomUUID()}${extension}`)
        const temporary = `${destination}.tmp`
        const current = await settings.get(options.defaultBackupDirectory)
        try {
          await copyFile(source, temporary)
          await rename(temporary, destination)
          await settings.setLogoPath(destination, session.id)
        } catch (error) {
          await rm(temporary, { force: true })
          throw error
        }
        const previous = current.logoPath ? resolve(current.logoPath) : null
        if (
          previous &&
          previous !== resolve(destination) &&
          dirnameIsLogoDirectory(previous, options.logoDirectory)
        ) {
          await rm(previous, { force: true })
        }
        return {
          success: true,
          data: await settings.get(options.defaultBackupDirectory),
        }
      } catch (error) {
        return { success: false, message: failureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'settings:remove-logo',
    async (event): Promise<IpcResult<StoreSettingsView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireAdmin(event.sender.id)
        const current = await settings.get(options.defaultBackupDirectory)
        await settings.setLogoPath(null, session.id)
        if (
          current.logoPath &&
          dirnameIsLogoDirectory(resolve(current.logoPath), options.logoDirectory)
        ) {
          await rm(current.logoPath, { force: true })
        }
        return {
          success: true,
          data: await settings.get(options.defaultBackupDirectory),
        }
      } catch (error) {
        return { success: false, message: failureMessage(error) }
      }
    },
  )

  ipcMain.handle('backups:list', async (event): Promise<IpcResult<BackupFileView[]>> => {
    assertTrustedSender(event, window)
    try {
      requireAdmin(event.sender.id)
      return { success: true, data: await backups.list() }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }

  })

  ipcMain.handle('backups:create', async (event): Promise<IpcResult<BackupFileView | null>> => {
    assertTrustedSender(event, window)
    try {
      requireAdmin(event.sender.id)
      const currentSettings = await settings.get(options.defaultBackupDirectory)
      const result = await dialog.showSaveDialog(window, {
        title: 'Enregistrer une sauvegarde SQLite',
        defaultPath: `${currentSettings.backupDirectory}\\gestion-magasin-manuel-${new Date()
          .toISOString()
          .replace(/[:.]/g, '-')}.db`,
        filters: [{ name: 'Base SQLite', extensions: ['db'] }],
      })
      if (result.canceled || !result.filePath) return { success: true, data: null }
      return { success: true, data: await backups.create(result.filePath) }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }
  })

  ipcMain.handle('backups:choose-directory', async (event): Promise<IpcResult<StoreSettingsView | null>> => {
    assertTrustedSender(event, window)
    try {
      const session = requireAdmin(event.sender.id)
      const currentSettings = await settings.get(options.defaultBackupDirectory)
      const result = await dialog.showOpenDialog(window, {
        title: 'Choisir le dossier des sauvegardes',
        defaultPath: currentSettings.backupDirectory,
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled || result.filePaths.length === 0) {
        return { success: true, data: null }
      }
      const directory = result.filePaths[0]
      if (!isAbsolute(directory)) throw new Error('Le dossier sélectionné est invalide.')
      await settings.setBackupDirectory(directory, session.id)
      return {
        success: true,
        data: await settings.get(options.defaultBackupDirectory),
      }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }
  })

  ipcMain.handle('backups:restore', async (event): Promise<IpcResult<boolean>> => {
    assertTrustedSender(event, window)
    try {
      requireAdmin(event.sender.id)
      const selection = await dialog.showOpenDialog(window, {
        title: 'Choisir une sauvegarde à restaurer',
        properties: ['openFile'],
        filters: [{ name: 'Base SQLite', extensions: ['db'] }],
      })
      if (selection.canceled || selection.filePaths.length === 0) {
        return { success: true, data: false }
      }

      const source = selection.filePaths[0]
      await backups.validateRestoreFile(source)
      const confirmation = await dialog.showMessageBox(window, {
        type: 'warning',
        title: 'Confirmer la restauration',
        message: 'La base actuelle sera remplacée par la sauvegarde sélectionnée.',
        detail:
          'Une copie de sécurité de la base actuelle sera créée avant le remplacement. L’application redémarrera ensuite. Les opérations enregistrées après la date de cette sauvegarde seront perdues.',
        buttons: ['Annuler', 'Restaurer et redémarrer'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (confirmation.response !== 1) return { success: true, data: false }

      await backups.createPreRestoreBackup()
      await backups.installRestoreFile(source)
      setTimeout(() => options.relaunch(), 250)
      return { success: true, data: true }
    } catch (error) {
      return { success: false, message: failureMessage(error) }
    }
  })
}
