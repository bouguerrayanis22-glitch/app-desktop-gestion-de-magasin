import electron from 'electron'
import { copyFile, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  PurchaseService,
  PurchaseValidationError,
  type CancelPurchaseInput,
  type PurchaseView,
  type SupplierPaymentInput,
} from '../purchases'
import { getSession } from '../session-store'

const { ipcMain, dialog, app } = electron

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

function requirePurchasingSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'purchases:write')
  return session
}

function getFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof PurchaseValidationError) return error.message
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
    return 'Le fournisseur ou une variante sélectionnée n’existe plus.'
  }
  console.error(fallback, error)
  return 'Une erreur est survenue dans la base locale.'
}

async function getPurchasePhotoDataUrl(photoPath: string): Promise<string> {
  try {
    const photoDirectory = await realpath(join(app.getPath('userData'), 'purchase-photos'))
    const resolvedPhotoPath = await realpath(photoPath)
    const relativePath = relative(photoDirectory, resolvedPhotoPath)
    if (
      !relativePath ||
      relativePath === '..' ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath)
    ) {
      throw new PurchaseValidationError('Le justificatif demandé est introuvable.')
    }

    const extension = extname(resolvedPhotoPath).toLowerCase()
    const mimeType = extension === '.pdf'
      ? 'application/pdf'
      : extension === '.png'
        ? 'image/png'
        : extension === '.webp'
          ? 'image/webp'
          : extension === '.jpg' || extension === '.jpeg'
            ? 'image/jpeg'
            : null
    if (!mimeType) throw new PurchaseValidationError('Le format du justificatif n’est pas pris en charge.')

    const contents = await readFile(resolvedPhotoPath)
    return `data:${mimeType};base64,${contents.toString('base64')}`
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      throw new PurchaseValidationError('Le fichier du justificatif est introuvable dans les données de l’application.')
    }
    throw error
  }
}

export function registerPurchaseHandlers(window: BrowserWindow, database: PrismaClient): void {
  const purchases = new PurchaseService(database)
  ipcMain.removeHandler('purchases:list')
  ipcMain.removeHandler('purchases:receive')
  ipcMain.removeHandler('purchases:pay-supplier-debt')
  ipcMain.removeHandler('purchases:cancel')
  ipcMain.removeHandler('purchases:choose-photo')
  ipcMain.removeHandler('purchases:create-simple')
  ipcMain.removeHandler('purchases:update-simple')
  ipcMain.removeHandler('purchases:delete-simple')

  ipcMain.handle('purchases:choose-photo', async (event): Promise<IpcResult<{ path: string; previewUrl: string }>> => {
    assertTrustedSender(event, window)
    try {
      requirePurchasingSession(event.sender.id)
      const selected = await dialog.showOpenDialog(window, {
        title: 'Ajouter une photo du bon d’achat',
        filters: [
          { name: 'Images ou PDF', extensions: ['jpg', 'jpeg', 'png', 'webp', 'pdf'] },
        ],
        properties: ['openFile'],
      })
      if (selected.canceled || selected.filePaths.length === 0) return { success: true, data: { path: '', previewUrl: '' } }
      const photoDirectory = join(app.getPath('userData'), 'purchase-photos')
      await mkdir(photoDirectory, { recursive: true })
      const source = selected.filePaths[0]
      const destination = join(photoDirectory, `${Date.now()}-${basename(source)}`)
      await copyFile(source, destination)
      return {
        success: true,
        data: { path: destination, previewUrl: await getPurchasePhotoDataUrl(destination) },
      }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de sélection du bon d’achat.') }
    }
  })

  ipcMain.handle('purchases:create-simple', async (event, input): Promise<IpcResult<PurchaseView>> => {
    assertTrustedSender(event, window)
    try {
      const session = requirePurchasingSession(event.sender.id)
      return { success: true, data: await purchases.createSimple(input, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec d’enregistrement de l’achat.') }
    }
  })

  ipcMain.handle('purchases:update-simple', async (event, input: { id: number; data: unknown }): Promise<IpcResult<PurchaseView>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSession(event.sender.id)
      if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
      if (session.role !== 'ADMIN') throw new Error('Accès refusé : modification réservée au patron.')
      return { success: true, data: await purchases.updateSimple(input.id, input.data, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de modification de l’achat.') }
    }
  })

  ipcMain.handle('purchases:delete-simple', async (event, id: unknown): Promise<IpcResult<null>> => {
    assertTrustedSender(event, window)
    try {
      const session = getSession(event.sender.id)
      if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
      if (session.role !== 'ADMIN') throw new Error('Accès refusé : suppression réservée au patron.')
      if (typeof id !== 'number') throw new PurchaseValidationError('Identifiant d’achat invalide.')
      await purchases.deleteSimple(id, session.id)
      return { success: true, data: null }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de suppression de l’achat.') }
    }
  })

  ipcMain.removeHandler('purchases:read-photo')
  ipcMain.handle('purchases:read-photo', async (event, purchaseId: unknown): Promise<IpcResult<{ dataUrl: string }>> => {
    assertTrustedSender(event, window)
    try {
      requirePurchasingSession(event.sender.id)
      if (typeof purchaseId !== 'number' || !Number.isInteger(purchaseId) || purchaseId <= 0) {
        throw new PurchaseValidationError('Identifiant d’achat invalide.')
      }
      const purchase = await database.purchase.findUnique({
        where: { id: purchaseId },
        select: { photoPath: true },
      })
      if (!purchase?.photoPath) {
        throw new PurchaseValidationError('Aucun justificatif n’est enregistré pour cet achat.')
      }
      return { success: true, data: { dataUrl: await getPurchasePhotoDataUrl(purchase.photoPath) } }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Impossible d’ouvrir le justificatif.') }
    }
  })

  ipcMain.handle('purchases:list', async (event): Promise<IpcResult<PurchaseView[]>> => {
    assertTrustedSender(event, window)
    try {
      requirePurchasingSession(event.sender.id)
      return { success: true, data: await purchases.list() }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec du chargement des achats.') }
    }
  })

  ipcMain.handle('purchases:receive', async (event, input): Promise<IpcResult<PurchaseView>> => {
    assertTrustedSender(event, window)
    try {
      const session = requirePurchasingSession(event.sender.id)
      return { success: true, data: await purchases.receive(input, session.id) }
    } catch (error) {
      return { success: false, message: getFailureMessage(error, 'Échec de réception de l’achat.') }
    }
  })

  ipcMain.handle(
    'purchases:pay-supplier-debt',
    async (event, input: SupplierPaymentInput): Promise<IpcResult<PurchaseView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requirePurchasingSession(event.sender.id)
        return {
          success: true,
          data: await purchases.paySupplierDebt(input, session.id),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de paiement de la dette fournisseur.'),
        }
      }
    },
  )

  ipcMain.handle(
    'purchases:cancel',
    async (event, input: CancelPurchaseInput): Promise<IpcResult<PurchaseView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        requirePermission(session.role, 'purchases:cancel')
        return {
          success: true,
          data: await purchases.cancel(input.purchaseId, session.id, input.reason),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec d’annulation du bon d’achat.'),
        }
      }
    },
  )
}
