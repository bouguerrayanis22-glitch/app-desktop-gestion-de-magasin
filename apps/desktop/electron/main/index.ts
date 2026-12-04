import { createRequire } from 'node:module'
import type { BrowserWindow as ElectronBrowserWindow } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyMigrations } from './database'
import { registerAuthHandlers } from './ipc/auth.ipc'
import { registerDashboardHandlers } from './ipc/dashboard.ipc'
import { registerEmployeeHandlers } from './ipc/employees.ipc'
import { registerExpenseHandlers } from './ipc/expenses.ipc'
import { registerInventoryHandlers } from './ipc/inventory.ipc'
import { registerPartiesHandlers } from './ipc/parties.ipc'
import { registerProductHandlers } from './ipc/products.ipc'
import { registerPurchaseHandlers } from './ipc/purchases.ipc'
import { registerSaleHandlers } from './ipc/sales.ipc'
import { registerStatisticsHandlers } from './ipc/statistics.ipc'
import { registerSettingsHandlers } from './ipc/settings.ipc'
import { BackupService } from './backups'
import { isSmokeTestMode } from './smoke-test'

const currentDirectory = fileURLToPath(new URL('.', import.meta.url))
const { app, BrowserWindow, dialog } = createRequire(import.meta.url)(
  'electron',
) as typeof import('electron')
const { PrismaClient } = createRequire(import.meta.url)(
  '../../generated/prisma',
) as typeof import('../../generated/prisma')
const smokeTestMode = isSmokeTestMode(process.argv)
const userDataDirectory = smokeTestMode
  ? process.env.GESTION_MAGASIN_SMOKE_DATA_DIR ??
    join(app.getPath('temp'), `GestionMagasinSmoke-${process.pid}`)
  : join(app.getPath('appData'), 'GestionMagasin')

app.setPath('userData', userDataDirectory)
process.env.DATABASE_URL = `file:${join(userDataDirectory, 'gestion-magasin.db').replace(/\\/g, '/')}`
const database = new PrismaClient()

function createWindow(): ElectronBrowserWindow {
  const window = new BrowserWindow({
    title: 'FlashSHOP',
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    backgroundColor: '#faf9f7',
    show: !smokeTestMode,
    webPreferences: {
      preload: join(currentDirectory, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault()
  })

  registerAuthHandlers(window, database)
  registerDashboardHandlers(window, database)
  registerEmployeeHandlers(window, database)
  registerExpenseHandlers(window, database)
  registerInventoryHandlers(window, database)
  registerPartiesHandlers(window, database)
  registerProductHandlers(window, database)
  registerPurchaseHandlers(window, database)
  registerSaleHandlers(window, database)
  registerStatisticsHandlers(window, database)
  registerSettingsHandlers(window, database, {
    databasePath: join(userDataDirectory, 'gestion-magasin.db'),
    defaultBackupDirectory: join(userDataDirectory, 'backups'),
    logoDirectory: join(userDataDirectory, 'settings'),
    relaunch: () => {
      app.relaunch()
      app.exit(0)
    },
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL).catch((error: unknown) => {
      console.error('Impossible de charger l’interface de l’application.', error)
      if (smokeTestMode) {
        process.exitCode = 1
        app.quit()
      }
    })
  } else {
    void window.loadFile(join(currentDirectory, '../renderer/index.html')).catch((error: unknown) => {
      console.error('Impossible de charger l’interface de l’application.', error)
      if (smokeTestMode) {
        process.exitCode = 1
        app.quit()
      }
    })
  }

  if (smokeTestMode) {
    window.webContents.once('did-finish-load', () => {
      const loginFormLoaded = window.webContents.executeJavaScript(`
        new Promise((resolve) => {
          const deadline = Date.now() + 5000
          const check = () => {
            if (document.querySelector('form')) resolve(true)
            else if (Date.now() >= deadline) resolve(false)
            else setTimeout(check, 50)
          }
          check()
        })
      `)

      void loginFormLoaded
        .then((loaded) => {
          if (!loaded) {
            console.error('L’écran de connexion ne s’est pas affiché.')
            process.exitCode = 1
          } else {
            console.info('Écran de connexion chargé.')
          }
          app.quit()
        })
        .catch((error: unknown) => {
          console.error('Échec de la vérification de l’écran de connexion.', error)
          process.exitCode = 1
          app.quit()
        })
    })
  }

  return window
}

app.whenReady().then(async () => {
  try {
    await mkdir(app.getPath('userData'), { recursive: true })
    await applyMigrations(database, join(app.getAppPath(), 'prisma', 'migrations'))
    if (!smokeTestMode) {
      const backups = new BackupService(
        database,
        join(userDataDirectory, 'gestion-magasin.db'),
        join(userDataDirectory, 'backups'),
      )
      void backups.runDailyIfDue().catch((error: unknown) => {
        console.error('Échec de la sauvegarde automatique quotidienne.', error)
      })
      setInterval(() => {
        void backups.runDailyIfDue().catch((error: unknown) => {
          console.error('Échec de la sauvegarde automatique quotidienne.', error)
        })
      }, 60 * 60 * 1000)
    }
  } catch (error) {
    console.error('Échec d’initialisation de la base locale SQLite.', error)
    if (smokeTestMode) process.exitCode = 1
    else {
      await dialog.showMessageBox({
        type: 'error',
        title: 'Base locale indisponible',
        message: 'Impossible d’initialiser les données de l’application.',
        detail: 'Vérifiez les droits d’accès au dossier utilisateur et relancez l’application.',
      })
    }
    app.quit()
    return
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  createWindow()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void database.$disconnect()
})
