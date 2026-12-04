import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { AuthenticationService, type PublicUser } from '../auth'
import { deleteSession, setSession, getSession } from '../session-store'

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

export function registerAuthHandlers(window: BrowserWindow, database: PrismaClient): void {
  const auth = new AuthenticationService(database)
  const senderId = window.webContents.id

  ipcMain.removeHandler('auth:login')
  ipcMain.removeHandler('auth:create-first-admin')
  ipcMain.removeHandler('auth:requires-initial-admin')
  ipcMain.removeHandler('auth:current-user')
  ipcMain.removeHandler('auth:logout')

  ipcMain.handle('auth:requires-initial-admin', async (event): Promise<IpcResult<boolean>> => {
    assertTrustedSender(event, window)
    try {
      return { success: true, data: await auth.requiresInitialAdmin() }
    } catch (error) {
      console.error('Échec de vérification de la configuration du compte.', error)
      return { success: false, message: 'Impossible de vérifier la base locale.' }
    }
  })

  ipcMain.handle('auth:create-first-admin', async (event, input): Promise<IpcResult<PublicUser>> => {
    assertTrustedSender(event, window)
    try {
      const result = await auth.createFirstAdmin(input)
      if (!result.success) {
        return result
      }

      setSession(event.sender.id, result.data)
      return result
    } catch (error) {
      console.error('Échec de création du compte administrateur.', error)
      return { success: false, message: 'Impossible de créer le compte administrateur.' }
    }
  })

  ipcMain.handle('auth:login', async (event, input): Promise<IpcResult<PublicUser>> => {
    assertTrustedSender(event, window)
    try {
      const result = await auth.login(input)
      if (!result.success) return result

      setSession(event.sender.id, result.data)
      return result
    } catch (error) {
      console.error('Échec de connexion.', error)
      return { success: false, message: 'Connexion impossible. Réessayez.' }
    }
  })

  ipcMain.handle('auth:current-user', (event): IpcResult<PublicUser | null> => {
    assertTrustedSender(event, window)
    return { success: true, data: getSession(event.sender.id) ?? null }
  })

  ipcMain.handle('auth:logout', (event): IpcResult<null> => {
    assertTrustedSender(event, window)
    deleteSession(event.sender.id)
    return { success: true, data: null }
  })

  window.webContents.once('destroyed', () => deleteSession(senderId))
}
