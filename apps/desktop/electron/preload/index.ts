import { contextBridge, ipcRenderer } from 'electron'
import type { CreateProductInput, UpdateProductInput, ProductView } from '../main/products'
import type {
  CancelPurchaseInput,
  PurchaseView,
  ReceivePurchaseInput,
  SimplePurchaseInput,
  SupplierPaymentInput,
} from '../main/purchases'
import type { PublicUser } from '../main/auth'
import type { CreateExpenseInput, ExpenseView } from '../main/expenses'
import type {
  InventorySessionSummary,
  InventorySessionView,
} from '../main/inventory'
import type {
  ContactInput,
  CustomerHistoryView,
  CustomerView,
  SupplierHistoryView,
  SupplierView,
} from '../main/parties'
import type {
  AttendanceView,
  EmployeeAdvanceInput,
  EmployeeAdvanceView,
  EmployeeInput,
  EmployeePayrollView,
  EmployeeUpdateInput,
  EmployeeView,
  RecordPayrollInput,
  SalaryPaymentView,
  SaveAttendanceInput,
} from '../main/employees'
import type {
  CashClosingInput,
  CashClosingView,
  CashOpeningInput,
  CashOpeningView,
  CashClosingSummary,
  CashClosingDetail,
  DailyDashboardView,
} from '../main/dashboard'
import type { MonthlyStatisticsView } from '../main/statistics'
import type { BackupFileView } from '../main/backups'
import type {
  SalesApplicationConfiguration,
  SettingsInput,
  StoreSettingsView,
} from '../main/settings'
import type {
  CreateReturnInput,
  CreateReturnResult,
  CreateSaleInput,
  CustomerDebtPaymentInput,
  ParkedSaleInput,
  ParkedSaleSummary,
  ResumedParkedSale,
  SaleHistoryInput,
  SaleHistoryPage,
  SaleView,
} from '../main/sales'

type IpcResult<T> =
  | { success: true; data: T }
  | { success: false; message: string }

const magasin = {
  auth: {
    requiresInitialAdmin: async () => {
      const result = (await ipcRenderer.invoke(
        'auth:requires-initial-admin',
      )) as IpcResult<boolean>
      if (!result.success) throw new Error(result.message)
      return result.data
    },
    createFirstAdmin: (input: {
      username: string
      password: string
      passwordConfirmation: string
    }) =>
      ipcRenderer.invoke('auth:create-first-admin', input) as Promise<IpcResult<PublicUser>>,
    login: (input: { username: string; password: string }) =>
      ipcRenderer.invoke('auth:login', input) as Promise<IpcResult<PublicUser>>,
    currentUser: async () => {
      const result = (await ipcRenderer.invoke('auth:current-user')) as IpcResult<PublicUser | null>
      if (!result.success) throw new Error(result.message)
      return result.data
    },
    logout: async () => {
      const result = (await ipcRenderer.invoke('auth:logout')) as IpcResult<null>
      if (!result.success) throw new Error(result.message)
    },
  },
  products: {
    search: (input: { query: string; includeInactive?: boolean }) =>
      ipcRenderer.invoke('products:search', input) as Promise<IpcResult<ProductView[]>>,
    create: (input: CreateProductInput) =>
      ipcRenderer.invoke('products:create', input) as Promise<IpcResult<ProductView>>,
    update: (input: UpdateProductInput) =>
      ipcRenderer.invoke('products:update', input) as Promise<IpcResult<ProductView>>,
    generateMissingBarcodes: (productId: number) =>
      ipcRenderer.invoke('products:generate-missing-barcodes', productId) as Promise<IpcResult<ProductView>>,
    setActive: (input: { id: number; active: boolean }) =>
      ipcRenderer.invoke('products:set-active', input) as Promise<IpcResult<null>>,
  },
  purchases: {
    list: () => ipcRenderer.invoke('purchases:list') as Promise<IpcResult<PurchaseView[]>>,
    choosePhoto: () =>
      ipcRenderer.invoke('purchases:choose-photo') as Promise<IpcResult<{ path: string; previewUrl: string }>>,
    readPhoto: (purchaseId: number) =>
      ipcRenderer.invoke('purchases:read-photo', purchaseId) as Promise<IpcResult<{ dataUrl: string }>>,
    createSimple: (input: SimplePurchaseInput) =>
      ipcRenderer.invoke('purchases:create-simple', input) as Promise<IpcResult<PurchaseView>>,
    updateSimple: (id: number, data: SimplePurchaseInput) =>
      ipcRenderer.invoke('purchases:update-simple', { id, data }) as Promise<IpcResult<PurchaseView>>,
    deleteSimple: (id: number) =>
      ipcRenderer.invoke('purchases:delete-simple', id) as Promise<IpcResult<null>>,
    receive: (input: ReceivePurchaseInput) =>
      ipcRenderer.invoke('purchases:receive', input) as Promise<IpcResult<PurchaseView>>,
    paySupplierDebt: (input: SupplierPaymentInput) =>
      ipcRenderer.invoke('purchases:pay-supplier-debt', input) as Promise<IpcResult<PurchaseView>>,
    cancel: (input: CancelPurchaseInput) =>
      ipcRenderer.invoke('purchases:cancel', input) as Promise<IpcResult<PurchaseView>>,
  },
  sales: {
    list: () => ipcRenderer.invoke('sales:list') as Promise<IpcResult<SaleView[]>>,
    listHistory: (input: SaleHistoryInput) =>
      ipcRenderer.invoke('sales:history', input) as Promise<IpcResult<SaleHistoryPage>>,
    detail: (id: number) =>
      ipcRenderer.invoke('sales:detail', id) as Promise<IpcResult<SaleView | null>>,
    listParked: () =>
      ipcRenderer.invoke('sales:list-parked') as Promise<IpcResult<ParkedSaleSummary[]>>,
    park: (input: ParkedSaleInput) =>
      ipcRenderer.invoke('sales:park', input) as Promise<IpcResult<ParkedSaleSummary>>,
    resumeParked: (id: number) =>
      ipcRenderer.invoke('sales:resume-parked', id) as Promise<IpcResult<ResumedParkedSale>>,
    deleteParked: (id: number) =>
      ipcRenderer.invoke('sales:delete-parked', id) as Promise<IpcResult<null>>,
    configuration: () =>
      ipcRenderer.invoke('sales:configuration') as Promise<
        IpcResult<SalesApplicationConfiguration>
      >,
    create: (input: CreateSaleInput) =>
      ipcRenderer.invoke('sales:create', input) as Promise<IpcResult<SaleView>>,
    payCustomerDebt: (input: CustomerDebtPaymentInput) =>
      ipcRenderer.invoke('sales:pay-customer-debt', input) as Promise<IpcResult<SaleView>>,
    createReturn: (input: CreateReturnInput) =>
      ipcRenderer.invoke('sales:create-return', input) as Promise<
        IpcResult<CreateReturnResult>
      >,
    findBarcode: (barcode: string) =>
      ipcRenderer.invoke('sales:find-barcode', barcode) as Promise<
        IpcResult<{ id: number; sku: string; stockQty: number } | null>
      >,
  },
  dashboard: {
    daily: (date: string) =>
      ipcRenderer.invoke('dashboard:daily', date) as Promise<IpcResult<DailyDashboardView>>,
    closeCash: (input: CashClosingInput) =>
      ipcRenderer.invoke('dashboard:close-cash', input) as Promise<
        IpcResult<CashClosingView>
      >,
    openCash: (input: CashOpeningInput) =>
      ipcRenderer.invoke('dashboard:open-cash', input) as Promise<IpcResult<CashOpeningView>>,
    correctOpening: (input: CashOpeningInput) =>
      ipcRenderer.invoke('dashboard:correct-opening', input) as Promise<IpcResult<CashOpeningView>>,
    closings: (input: { from?: string; to?: string }) =>
      ipcRenderer.invoke('dashboard:closings', input) as Promise<IpcResult<CashClosingSummary[]>>,
    closingDetail: (id: number) =>
      ipcRenderer.invoke('dashboard:closing-detail', id) as Promise<IpcResult<CashClosingDetail | null>>,
  },
  statistics: {
    monthly: (month: string) =>
      ipcRenderer.invoke('statistics:monthly', month) as Promise<
        IpcResult<MonthlyStatisticsView>
      >,
  },
  employees: {
    list: () => ipcRenderer.invoke('employees:list') as Promise<IpcResult<EmployeeView[]>>,
    create: (input: EmployeeInput) =>
      ipcRenderer.invoke('employees:create', input) as Promise<IpcResult<EmployeeView>>,
    update: (input: { employeeId: number; employee: EmployeeUpdateInput }) =>
      ipcRenderer.invoke('employees:update', input) as Promise<IpcResult<EmployeeView>>,
    setActive: (input: { employeeId: number; active: boolean }) =>
      ipcRenderer.invoke('employees:set-active', input) as Promise<IpcResult<null>>,
  },
  attendance: {
    list: (workDate: string) =>
      ipcRenderer.invoke('attendance:list', workDate) as Promise<IpcResult<AttendanceView[]>>,
    save: (input: SaveAttendanceInput) =>
      ipcRenderer.invoke('attendance:save', input) as Promise<IpcResult<AttendanceView>>,
  },
  payroll: {
    list: (periodMonth: string) =>
      ipcRenderer.invoke('payroll:list', periodMonth) as Promise<
        IpcResult<EmployeePayrollView[]>
      >,
    record: (input: RecordPayrollInput) =>
      ipcRenderer.invoke('payroll:record', input) as Promise<IpcResult<SalaryPaymentView>>,
    addAdvance: (input: EmployeeAdvanceInput) =>
      ipcRenderer.invoke('employee-advances:create', input) as Promise<
        IpcResult<EmployeeAdvanceView>
      >,
  },
  parties: {
    customers: {
      list: () => ipcRenderer.invoke('customers:list') as Promise<IpcResult<CustomerView[]>>,
      create: (input: ContactInput) =>
        ipcRenderer.invoke('customers:create', input) as Promise<IpcResult<CustomerView>>,
      update: (input: { customerId: number; customer: ContactInput }) =>
        ipcRenderer.invoke('customers:update', input) as Promise<IpcResult<CustomerView>>,
      history: (customerId: number) =>
        ipcRenderer.invoke('customers:history', customerId) as Promise<
          IpcResult<CustomerHistoryView>
        >,
    },
    suppliers: {
      list: () => ipcRenderer.invoke('suppliers:list') as Promise<IpcResult<SupplierView[]>>,
      create: (input: ContactInput) =>
        ipcRenderer.invoke('suppliers:create', input) as Promise<IpcResult<SupplierView>>,
      update: (input: { supplierId: number; supplier: ContactInput }) =>
        ipcRenderer.invoke('suppliers:update', input) as Promise<IpcResult<SupplierView>>,
      history: (supplierId: number) =>
        ipcRenderer.invoke('suppliers:history', supplierId) as Promise<
          IpcResult<SupplierHistoryView>
        >,
    },
  },
  expenses: {
    list: (month: string) =>
      ipcRenderer.invoke('expenses:list', month) as Promise<IpcResult<ExpenseView[]>>,
    create: (input: CreateExpenseInput) =>
      ipcRenderer.invoke('expenses:create', input) as Promise<IpcResult<ExpenseView>>,
  },
  inventory: {
    list: () =>
      ipcRenderer.invoke('inventory:list') as Promise<IpcResult<InventorySessionSummary[]>>,
    get: (id: number) =>
      ipcRenderer.invoke('inventory:get', id) as Promise<IpcResult<InventorySessionView>>,
    create: () =>
      ipcRenderer.invoke('inventory:create') as Promise<IpcResult<InventorySessionView>>,
    scan: (input: { sessionId: number; code: string }) =>
      ipcRenderer.invoke('inventory:scan', input) as Promise<IpcResult<InventorySessionView>>,
    setCount: (input: { sessionId: number; variantId: number; countedQty: number }) =>
      ipcRenderer.invoke('inventory:set-count', input) as Promise<IpcResult<InventorySessionView>>,
    apply: (id: number) =>
      ipcRenderer.invoke('inventory:apply', id) as Promise<IpcResult<InventorySessionView>>,
    cancel: (id: number) =>
      ipcRenderer.invoke('inventory:cancel', id) as Promise<IpcResult<InventorySessionView>>,
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get') as Promise<IpcResult<StoreSettingsView>>,
    save: (input: SettingsInput) =>
      ipcRenderer.invoke('settings:save', input) as Promise<IpcResult<StoreSettingsView>>,
    logo: () => ipcRenderer.invoke('settings:logo') as Promise<IpcResult<string | null>>,
    chooseLogo: () =>
      ipcRenderer.invoke('settings:choose-logo') as Promise<
        IpcResult<StoreSettingsView | null>
      >,
    removeLogo: () =>
      ipcRenderer.invoke('settings:remove-logo') as Promise<IpcResult<StoreSettingsView>>,
  },
  backups: {
    list: () => ipcRenderer.invoke('backups:list') as Promise<IpcResult<BackupFileView[]>>,
    create: () =>
      ipcRenderer.invoke('backups:create') as Promise<IpcResult<BackupFileView | null>>,
    chooseDirectory: () =>
      ipcRenderer.invoke('backups:choose-directory') as Promise<
        IpcResult<StoreSettingsView | null>
      >,
    restore: () => ipcRenderer.invoke('backups:restore') as Promise<IpcResult<boolean>>,
  },
}

contextBridge.exposeInMainWorld('magasin', magasin)

export type MagasinApi = typeof magasin
