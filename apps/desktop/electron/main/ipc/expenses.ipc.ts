import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  ExpenseService,
  ExpenseValidationError,
  type CreateExpenseInput,
  type ExpenseView,
} from '../expenses'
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

function requireExpenseSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'expenses:write')
  return session
}

function getFailureMessage(error: unknown): string {
  if (error instanceof ExpenseValidationError) return error.message
  if (
    error instanceof Error &&
    (error.message.startsWith('Accès refusé') ||
      error.message.startsWith('Votre session a expiré'))
  ) {
    return error.message
  }
  console.error('Échec de la gestion des dépenses.', error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerExpenseHandlers(window: BrowserWindow, database: PrismaClient): void {
  const expenses = new ExpenseService(database)
  ipcMain.removeHandler('expenses:list')
  ipcMain.removeHandler('expenses:create')

  ipcMain.handle(
    'expenses:list',
    async (event, month: string): Promise<IpcResult<ExpenseView[]>> => {
      assertTrustedSender(event, window)
      try {
        requireExpenseSession(event.sender.id)
        return { success: true, data: await expenses.list(month) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'expenses:create',
    async (event, input: CreateExpenseInput): Promise<IpcResult<ExpenseView>> => {
      assertTrustedSender(event, window)
      try {
        const session = requireExpenseSession(event.sender.id)
        return { success: true, data: await expenses.create(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )
}
