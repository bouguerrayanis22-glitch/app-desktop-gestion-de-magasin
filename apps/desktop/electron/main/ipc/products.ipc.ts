import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission, hasPermission } from '../access-control'
import { ProductService, ProductValidationError, type ProductView } from '../products'
import { getSession } from '../session-store'

const { ipcMain } = electron

type IpcResult<T> =
  | { success: true; data: T }
  | { success: false; message: string }

const searchInputSchema = z.object({
  query: z.string().trim().max(100),
  includeInactive: z.boolean().optional().default(false),
})

const activeInputSchema = z.object({
  id: z.number().int().positive(),
  active: z.boolean(),
})

function assertTrustedSender(event: IpcMainInvokeEvent, window: BrowserWindow): void {
  if (
    event.sender.id !== window.webContents.id ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame.url !== window.webContents.getURL()
  ) {
    throw new Error('Requête IPC non autorisée.')
  }
}

function getAuthenticatedSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  return session
}

function getFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof ProductValidationError) return error.message
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  ) {
    return 'Ce code-barres ou cette variante est déjà utilisé.'
  }
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  console.error(fallback, error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerProductHandlers(window: BrowserWindow, database: PrismaClient): void {
  const products = new ProductService(database)

  ipcMain.removeHandler('products:search')
  ipcMain.removeHandler('products:create')
  ipcMain.removeHandler('products:update')
  ipcMain.removeHandler('products:set-active')
  ipcMain.removeHandler('products:generate-missing-barcodes')

  ipcMain.handle(
    'products:search',
    async (event, input): Promise<IpcResult<ProductView[]>> => {
      assertTrustedSender(event, window)
      try {
        const session = getAuthenticatedSession(event.sender.id)
        requirePermission(session.role, 'products:read')
        const parsed = searchInputSchema.safeParse(input)
        if (!parsed.success) {
          return { success: false, message: 'Les critères de recherche sont invalides.' }
        }
        const includeInactive =
          parsed.data.includeInactive && hasPermission(session.role, 'products:write')
        const includeCostPrice = hasPermission(session.role, 'products:cost:read')
        return {
          success: true,
          data: await products.search(parsed.data.query, includeInactive, includeCostPrice),
        }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec de recherche des produits.') }
      }
    },
  )

  ipcMain.handle(
    'products:create',
    async (event, input): Promise<IpcResult<ProductView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getAuthenticatedSession(event.sender.id)
        requirePermission(session.role, 'products:write')
        return { success: true, data: await products.create(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec de création du produit.') }
      }
    },
  )

  ipcMain.handle(
    'products:update',
    async (event, input): Promise<IpcResult<ProductView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getAuthenticatedSession(event.sender.id)
        if (session.role !== 'ADMIN') {
          throw new Error('Accès refusé : la modification des produits est réservée au patron.')
        }
        return { success: true, data: await products.update(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec de modification du produit.') }
      }
    },
  )

  ipcMain.handle(
    'products:generate-missing-barcodes',
    async (event, productId: unknown): Promise<IpcResult<ProductView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getAuthenticatedSession(event.sender.id)
        if (session.role !== 'ADMIN') throw new Error('Accès refusé : action réservée au patron.')
        if (typeof productId !== 'number') throw new ProductValidationError('Identifiant produit invalide.')
        return { success: true, data: await products.generateMissingBarcodes(productId, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec de génération des codes-barres.') }
      }
    },
  )

  ipcMain.handle(
    'products:set-active',
    async (event, input): Promise<IpcResult<null>> => {
      assertTrustedSender(event, window)
      try {
        const session = getAuthenticatedSession(event.sender.id)
        requirePermission(session.role, 'products:write')
        const parsed = activeInputSchema.safeParse(input)
        if (!parsed.success) {
          return { success: false, message: 'La demande de modification est invalide.' }
        }
        await products.setActive(parsed.data.id, parsed.data.active, session.id)
        return { success: true, data: null }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec de modification du produit.') }
      }
    },
  )
}
