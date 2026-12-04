import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  PartiesService,
  PartiesValidationError,
  type ContactInput,
  type CustomerHistoryView,
  type CustomerView,
  type SupplierHistoryView,
  type SupplierView,
} from '../parties'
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

function requireContactSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'contacts:write')
  return session
}

function getFailureMessage(error: unknown): string {
  if (error instanceof PartiesValidationError) return error.message
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  ) {
    return 'Ce numéro de téléphone client ou ce nom de fournisseur est déjà utilisé.'
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2025'
  ) {
    return 'Cette fiche n’existe plus.'
  }
  console.error('Échec de la gestion des clients et fournisseurs.', error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerPartiesHandlers(window: BrowserWindow, database: PrismaClient): void {
  const parties = new PartiesService(database)
  const channels = [
    'customers:list',
    'customers:create',
    'customers:update',
    'customers:history',
    'suppliers:list',
    'suppliers:create',
    'suppliers:update',
    'suppliers:history',
  ]
  channels.forEach((channel) => ipcMain.removeHandler(channel))

  ipcMain.handle('customers:list', async (event): Promise<IpcResult<CustomerView[]>> => {
    assertTrustedSender(event, window)
    try {
      requireContactSession(event.sender.id)
      return { success: true, data: await parties.listCustomers() }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle(
    'customers:create',
    async (event, input: ContactInput): Promise<IpcResult<CustomerView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireContactSession(event.sender.id)
        return { success: true, data: await parties.createCustomer(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'customers:update',
    async (
      event,
      input: { customerId: number; customer: ContactInput },
    ): Promise<IpcResult<CustomerView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireContactSession(event.sender.id)
        return {
          success: true,
          data: await parties.updateCustomer(input.customerId, input.customer, session.id),
        }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'customers:history',
    async (event, customerId: number): Promise<IpcResult<CustomerHistoryView>> => {
      assertTrustedSender(event, window)
      try {
        requireContactSession(event.sender.id)
        return { success: true, data: await parties.getCustomerHistory(customerId) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle('suppliers:list', async (event): Promise<IpcResult<SupplierView[]>> => {
    assertTrustedSender(event, window)
    try {
      requireContactSession(event.sender.id)
      return { success: true, data: await parties.listSuppliers() }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle(
    'suppliers:create',
    async (event, input: ContactInput): Promise<IpcResult<SupplierView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireContactSession(event.sender.id)
        return { success: true, data: await parties.createSupplier(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'suppliers:update',
    async (
      event,
      input: { supplierId: number; supplier: ContactInput },
    ): Promise<IpcResult<SupplierView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireContactSession(event.sender.id)
        return {
          success: true,
          data: await parties.updateSupplier(input.supplierId, input.supplier, session.id),
        }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'suppliers:history',
    async (event, supplierId: number): Promise<IpcResult<SupplierHistoryView>> => {
      assertTrustedSender(event, window)
      try {
        requireContactSession(event.sender.id)
        return { success: true, data: await parties.getSupplierHistory(supplierId) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )
}
