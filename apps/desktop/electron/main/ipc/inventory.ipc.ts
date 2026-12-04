import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  InventoryService,
  InventoryValidationError,
  type InventorySessionSummary,
  type InventorySessionView,
} from '../inventory'
import { getSession } from '../session-store'

const { ipcMain } = electron

type IpcResult<T> =
  | { success: true; data: T }
  | { success: false; message: string }

function assertTrustedSender(event: IpcMainInvokeEvent, window: BrowserWindow): void {
  if (
    event.sender.id !== window.webContents.id ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== window.webContents.getURL()
  ) {
    throw new Error('Requête IPC non autorisée.')
  }
}

function requireInventorySession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'stock:write')
  return session
}

function getFailureMessage(error: unknown): string {
  if (error instanceof InventoryValidationError) return error.message
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  console.error('Échec de la gestion des inventaires.', error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerInventoryHandlers(window: BrowserWindow, database: PrismaClient): void {
  const inventory = new InventoryService(database)
  const channels = [
    'inventory:list',
    'inventory:get',
    'inventory:create',
    'inventory:scan',
    'inventory:set-count',
    'inventory:apply',
    'inventory:cancel',
  ]
  channels.forEach((channel) => ipcMain.removeHandler(channel))

  ipcMain.handle('inventory:list', async (event): Promise<IpcResult<InventorySessionSummary[]>> => {
    assertTrustedSender(event, window)
    try {
      requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.list() }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle('inventory:get', async (event, id): Promise<IpcResult<InventorySessionView>> => {
    assertTrustedSender(event, window)
    try {
      requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.get(id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle('inventory:create', async (event): Promise<IpcResult<InventorySessionView>> => {
    assertTrustedSender(event, window)
    try {
      const session = requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.create(session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle('inventory:scan', async (event, input): Promise<IpcResult<InventorySessionView>> => {
    assertTrustedSender(event, window)
    try {
      requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.scan(input) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle(
    'inventory:set-count',
    async (event, input): Promise<IpcResult<InventorySessionView>> => {
      assertTrustedSender(event, window)
      try {
        requireInventorySession(event.sender.id)
        return { success: true, data: await inventory.setCount(input) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle('inventory:apply', async (event, id): Promise<IpcResult<InventorySessionView>> => {
    assertTrustedSender(event, window)
    try {
      const session = requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.apply(id, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle('inventory:cancel', async (event, id): Promise<IpcResult<InventorySessionView>> => {
    assertTrustedSender(event, window)
    try {
      const session = requireInventorySession(event.sender.id)
      return { success: true, data: await inventory.cancel(id, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })
}
