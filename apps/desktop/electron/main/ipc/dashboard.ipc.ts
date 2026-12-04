import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  DashboardService,
  DashboardValidationError,
  type CashClosingInput,
  type CashClosingView,
  type CashOpeningInput,
  type CashOpeningView,
  type CashClosingSummary,
  type CashClosingDetail,
  type DailyDashboardView,
} from '../dashboard'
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

function getDashboardSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'sales:write')
  return session
}

function getFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof DashboardValidationError) return error.message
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
    return 'La caisse de cette journée vient d’être clôturée.'
  }
  console.error(fallback, error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerDashboardHandlers(
  window: BrowserWindow,
  database: PrismaClient,
): void {
  const dashboard = new DashboardService(database)
  ipcMain.removeHandler('dashboard:daily')
  ipcMain.removeHandler('dashboard:close-cash')
  ipcMain.removeHandler('dashboard:open-cash')
  ipcMain.removeHandler('dashboard:correct-opening')
  ipcMain.removeHandler('dashboard:closings')
  ipcMain.removeHandler('dashboard:closing-detail')

  ipcMain.handle(
    'dashboard:daily',
    async (event, date: unknown): Promise<IpcResult<DailyDashboardView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getDashboardSession(event.sender.id)
        if (typeof date !== 'string') {
          throw new DashboardValidationError('La date sélectionnée est invalide.')
        }
        return {
          success: true,
          data: await dashboard.getDailySummary(date, session.role === 'ADMIN'),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec du chargement du tableau de bord.'),
        }
      }
    },
  )

  ipcMain.handle(
    'dashboard:closings',
    async (event, input: unknown): Promise<IpcResult<CashClosingSummary[]>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        if (session.role !== 'ADMIN') throw new Error('Accès refusé : statistiques réservées au patron.')
        const period = input && typeof input === 'object'
          ? input as { from?: string; to?: string }
          : {}
        return { success: true, data: await dashboard.listClosings(period.from, period.to) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec du chargement des clôtures.') }
      }
    },
  )

  ipcMain.handle(
    'dashboard:closing-detail',
    async (event, id: unknown): Promise<IpcResult<CashClosingDetail | null>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        if (session.role !== 'ADMIN') throw new Error('Accès refusé : clôtures réservées au patron.')
        if (typeof id !== 'number') throw new DashboardValidationError('Identifiant de clôture invalide.')
        return { success: true, data: await dashboard.closingDetail(id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error, 'Échec du chargement de la clôture.') }
      }
    },
  )

  ipcMain.handle(
    'dashboard:close-cash',
    async (event, input: CashClosingInput): Promise<IpcResult<CashClosingView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        requirePermission(session.role, 'cash:close')
        return {
          success: true,
          data: await dashboard.closeCash(input, session.id),
        }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de clôture de la caisse.'),
        }
      }
    },
  )

  ipcMain.handle(
    'dashboard:open-cash',
    async (event, input: CashOpeningInput): Promise<IpcResult<CashOpeningView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        requirePermission(session.role, 'cash:close')
        return { success: true, data: await dashboard.openCash(input, session.id) }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de l’ouverture de caisse.'),
        }
      }
    },
  )

  ipcMain.handle(
    'dashboard:correct-opening',
    async (event, input: CashOpeningInput): Promise<IpcResult<CashOpeningView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        if (session.role !== 'ADMIN') throw new Error('Accès refusé : action réservée au patron.')
        return { success: true, data: await dashboard.correctOpening(input, session.id) }
      } catch (error) {
        return {
          success: false,
          message: getFailureMessage(error, 'Échec de la correction du fonds d’ouverture.'),
        }
      }
    },
  )
}
