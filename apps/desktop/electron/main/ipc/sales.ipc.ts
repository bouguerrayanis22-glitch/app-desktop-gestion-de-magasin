import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { readSalesConfiguration, readStoreLogoDataUrl, SettingsService, type SalesApplicationConfiguration } from '../settings'
import { requirePermission } from '../access-control'
import {
  SaleService,
  SaleValidationError,
  type CustomerDebtPaymentInput,
  type CreateReturnInput,
  type CreateReturnResult,
  type ParkedSaleSummary,
  type ResumedParkedSale,
  type SaleHistoryPage,
  type SaleView,
} from '../sales'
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

function getSaleSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'sales:write')
  return session
}

function getFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof SaleValidationError) return error.message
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
    error.code === 'P2003'
  ) {
    return 'Une variante ou un compte utilisateur sélectionné n’existe plus.'
  }
  console.error(fallback, error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerSaleHandlers(window: BrowserWindow, database: PrismaClient): void {
  const sales = new SaleService(database)
  const settings = new SettingsService(database)
  ipcMain.removeHandler('sales:list')
  ipcMain.removeHandler('sales:history')
  ipcMain.removeHandler('sales:detail')
  ipcMain.removeHandler('sales:list-parked')
  ipcMain.removeHandler('sales:park')
  ipcMain.removeHandler('sales:resume-parked')
  ipcMain.removeHandler('sales:delete-parked')
  ipcMain.removeHandler('sales:configuration')
  ipcMain.removeHandler('sales:create')
  ipcMain.removeHandler('sales:find-barcode')
  ipcMain.removeHandler('sales:pay-customer-debt')
  ipcMain.removeHandler('sales:create-return')

  ipcMain.handle('sales:list', async (event): Promise<IpcResult<SaleView[]>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      return { success: true, data: await sales.list(session.role === 'ADMIN') }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec du chargement des ventes.') }
    }
  })

  ipcMain.handle('sales:history', async (event, input): Promise<IpcResult<SaleHistoryPage>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      return {
        success: true,
        data: await sales.listHistory(input, session.role === 'ADMIN'),
      }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec du chargement de l’historique des ventes.') }
    }
  })

  ipcMain.handle('sales:detail', async (event, id: unknown): Promise<IpcResult<SaleView | null>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
        return { success: false, message: 'L’identifiant du panier est invalide.' }
      }
      return { success: true, data: await sales.detail(id, session.role === 'ADMIN') }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec du chargement du panier.') }
    }
  })

  ipcMain.handle('sales:list-parked', async (event): Promise<IpcResult<ParkedSaleSummary[]>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      return { success: true, data: await sales.listParkedSales(session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec du chargement des paniers en attente.') }
    }
  })

  ipcMain.handle('sales:park', async (event, input): Promise<IpcResult<ParkedSaleSummary>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      return { success: true, data: await sales.saveParkedSale(input, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de mise en attente du panier.') }
    }
  })

  ipcMain.handle('sales:resume-parked', async (event, id): Promise<IpcResult<ResumedParkedSale>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
        return { success: false, message: 'L’identifiant du panier est invalide.' }
      }
      return { success: true, data: await sales.resumeParkedSale(id, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de reprise du panier.') }
    }
  })

  ipcMain.handle('sales:delete-parked', async (event, id): Promise<IpcResult<null>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
        return { success: false, message: 'L’identifiant du panier est invalide.' }
      }
      await sales.deleteParkedSale(id, session.id)
      return { success: true, data: null }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de suppression du panier.') }
    }
  })

  ipcMain.handle(
    'sales:configuration',
    async (event): Promise<IpcResult<SalesApplicationConfiguration>> => {
      assertTrustedSender(event, window)
      try {
        getSaleSession(event.sender.id)
        const [configuration, profile] = await Promise.all([
          readSalesConfiguration(database),
          settings.get(''),
        ])
        const branding = await settings.getBranding(
          await readStoreLogoDataUrl(profile.logoPath),
        )
        return { success: true, data: { ...configuration, ...branding } }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec du chargement des paramètres de caisse.'),
        }
      }
    },
  )

  ipcMain.handle('sales:create', async (event, input): Promise<IpcResult<SaleView>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSaleSession(event.sender.id)
      return { success: true, data: await sales.create(input, session.id, session.role) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de validation de la vente.') }
    }
  })

  ipcMain.handle(
    'sales:pay-customer-debt',
    async (event, input: CustomerDebtPaymentInput): Promise<IpcResult<SaleView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSaleSession(event.sender.id)
        return {
          success: true,
          data: await sales.payCustomerDebt(input, session.id, session.role),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec du règlement de la dette client.'),
        }
      }
    },
  )

  ipcMain.handle(
    'sales:create-return',
    async (event, input: CreateReturnInput): Promise<IpcResult<CreateReturnResult>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSaleSession(event.sender.id)
        return {
          success: true,
          data: await sales.createReturn(input, session.id, session.role),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de création du retour.'),
        }
      }
    },
  )

  ipcMain.handle(
    'sales:find-barcode',
    async (event, barcode: unknown): Promise<IpcResult<{ id: number; sku: string; stockQty: number } | null>> => {
      assertTrustedSender(event, window)
      try {
        getSaleSession(event.sender.id)
        if (typeof barcode !== 'string' || barcode.length > 80) {
          return { success: false, message: 'Le code-barres est invalide.' }
        }
        return { success: true, data: await sales.findVariantByBarcode(barcode) }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de recherche du code-barres.'),
        }
      }
    },
  )
}
