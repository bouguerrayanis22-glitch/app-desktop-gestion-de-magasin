import electron from 'electron'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PrismaClient } from '../../../generated/prisma'
import { requirePermission } from '../access-control'
import {
  EmployeeService,
  EmployeeValidationError,
  type AttendanceView,
  type EmployeeAdvanceInput,
  type EmployeeAdvanceView,
  type EmployeeInput,
  type EmployeePayrollView,
  type EmployeeUpdateInput,
  type EmployeeView,
  type RecordPayrollInput,
  type SalaryPaymentView,
  type SaveAttendanceInput,
} from '../employees'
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

function getEmployeeSession(senderId: number) {
  const session = getSession(senderId)
  if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.')
  requirePermission(session.role, 'employees:write')
  return session
}

function getFailureMessage(error: unknown): string {
  if (error instanceof EmployeeValidationError) return error.message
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
    return 'Ce nom de compte ou cette paie existe déjà.'
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2025'
  ) {
    return 'L’employé sélectionné n’existe plus.'
  }
  console.error('Échec de l’opération de gestion des employés.', error)
  return 'Une erreur est survenue dans la base locale.'
}

export function registerEmployeeHandlers(window: BrowserWindow, database: PrismaClient): void {
  const employees = new EmployeeService(database)
  const channels = [
    'employees:list',
    'employees:create',
    'employees:update',
    'employees:set-active',
    'attendance:list',
    'attendance:save',
    'employee-advances:create',
    'payroll:list',
    'payroll:record',
  ]
  channels.forEach((channel) => ipcMain.removeHandler(channel))

  ipcMain.handle('employees:list', async (event): Promise<IpcResult<EmployeeView[]>> => {
    assertTrustedSender(event, window)
    try {
      getEmployeeSession(event.sender.id)
      return { success: true, data: await employees.list() }
    } catch (error) {
      return { success: false, message: getFailureMessage(error) }
    }
  })

  ipcMain.handle(
    'employees:create',
    async (event, input: EmployeeInput): Promise<IpcResult<EmployeeView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.create(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'employees:update',
    async (
      event,
      input: { employeeId: number; employee: EmployeeUpdateInput },
    ): Promise<IpcResult<EmployeeView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        return {
          success: true,
          data: await employees.update(input.employeeId, input.employee, session.id),
        }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'employees:set-active',
    async (
      event,
      input: { employeeId: number; active: boolean },
    ): Promise<IpcResult<null>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        await employees.setActive(input.employeeId, input.active, session.id)
        return { success: true, data: null }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'attendance:list',
    async (event, workDate: string): Promise<IpcResult<AttendanceView[]>> => {
      assertTrustedSender(event, window)
      try {
        getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.listAttendance(workDate) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'attendance:save',
    async (event, input: SaveAttendanceInput): Promise<IpcResult<AttendanceView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.saveAttendance(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'employee-advances:create',
    async (event, input: EmployeeAdvanceInput): Promise<IpcResult<EmployeeAdvanceView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.addAdvance(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'payroll:list',
    async (event, periodMonth: string): Promise<IpcResult<EmployeePayrollView[]>> => {
      assertTrustedSender(event, window)
      try {
        getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.getPayroll(periodMonth) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )

  ipcMain.handle(
    'payroll:record',
    async (event, input: RecordPayrollInput): Promise<IpcResult<SalaryPaymentView>> => {
      assertTrustedSender(event, window)
      try {
        const session = getEmployeeSession(event.sender.id)
        return { success: true, data: await employees.recordPayroll(input, session.id) }
      } catch (error) {
        return { success: false, message: getFailureMessage(error) }
      }
    },
  )
}
