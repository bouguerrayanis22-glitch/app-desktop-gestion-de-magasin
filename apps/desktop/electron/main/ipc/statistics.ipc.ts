import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  StatisticsService,
  StatisticsValidationError,
  type MonthlyStatisticsView,
} from '../statistics'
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

function getFailureMessage(error: unknown): string {
  if (error instanceof StatisticsValidationError) return error.message
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  console.error('Échec du chargement des statistiques mensuelles.', error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerStatisticsHandlers(
  window: BrowserWindow,
  database: PrismaClient,
): void {
  const statistics = new StatisticsService(database)
  ipcMain.removeHandler('statistics:monthly')
  ipcMain.handle(
    'statistics:monthly',
    async (event, month: unknown): Promise<IpcResult<MonthlyStatisticsView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getSession(event.sender.id)
        if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
        requirePermission(session.role, 'finance:read')
        if (typeof month !== 'string') {
          throw new StatisticsValidationError('Le mois sélectionné est invalide.')
        }
        return {
          success: true,
          data: await statistics.getMonthlyStatistics(month),
        }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )
}
