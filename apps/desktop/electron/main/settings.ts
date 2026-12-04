import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import type { Prisma, PrismaClient } from '../../generated/prisma'
import { z } from 'zod'

export type PaymentMethodCode = 'CASH' | 'BANK_TRANSFER' | 'CHECK' | 'OTHER'

export type PaymentMethodSetting = {
  value: PaymentMethodCode
  label: string
  enabled: boolean
}

export type SalesConfiguration = {
  vatEnabled: boolean
  vatRate: string
  vatIncludedInPrice: boolean
  receiptWidthMm: '58' | '80' | 'A4'
  paymentMethods: PaymentMethodSetting[]
}

const defaultPaymentMethods: PaymentMethodSetting[] = [
  { value: 'CASH', label: 'Espèces', enabled: true },
  { value: 'BANK_TRANSFER', label: 'Carte / virement', enabled: true },
  { value: 'CHECK', label: 'Chèque', enabled: true },
  { value: 'OTHER', label: 'Autre', enabled: false },
]

const paymentMethodSchema = z.object({
  value: z.enum(['CASH', 'BANK_TRANSFER', 'CHECK', 'OTHER']),
  label: z.string().trim().min(1).max(40),
  enabled: z.boolean(),
})

const vatRateSchema = z
  .string()
  .trim()
  .regex(/^(?:100(?:\.0{1,2})?|(?:\d|[1-9]\d?)(?:\.\d{1,2})?)$/, 'Saisissez un taux entre 0 et 100.')
  .refine((value) => Number(value) <= 100, 'Le taux ne peut pas dépasser 100 %.')

const settingsInputSchema = z
  .object({
    storeName: z.string().trim().min(1).max(120),
    address: z.string().trim().max(250),
    phone: z.string().trim().max(40),
    nif: z.string().trim().max(40),
    rc: z.string().trim().max(40),
    ai: z.string().trim().max(40),
    receiptFooter: z.string().trim().max(300),
    automaticBackupEnabled: z.boolean(),
    backupRetentionDays: z.number().int().min(1).max(365),
    vatEnabled: z.boolean(),
    vatRate: vatRateSchema,
    vatIncludedInPrice: z.boolean(),
    receiptWidthMm: z.enum(['58', '80', 'A4']),
    paymentMethods: z.array(paymentMethodSchema).length(4),
  })
  .superRefine((settings, context) => {
    const values = new Set(settings.paymentMethods.map((method) => method.value))
    if (values.size !== 4) {
      context.addIssue({
        code: 'custom',
        message: 'Chaque mode de paiement doit être configuré une seule fois.',
        path: ['paymentMethods'],
      })
    }
    if (!settings.paymentMethods.some((method) => method.value === 'CASH' && method.enabled)) {
      context.addIssue({
        code: 'custom',
        message: 'Le paiement en espèces doit rester disponible.',
        path: ['paymentMethods'],
      })
    }
  })

export type SettingsInput = z.input<typeof settingsInputSchema>

export type StoreSettingsView = {
  storeName: string
  address: string
  phone: string
  nif: string
  rc: string
  ai: string
  receiptFooter: string
  logoPath: string | null
  automaticBackupEnabled: boolean
  backupRetentionDays: number
  backupDirectory: string
  lastAutomaticBackupDate: string | null
} & SalesConfiguration

export type StoreBranding = {
  storeName: string
  address: string
  phone: string
  nif: string
  rc: string
  ai: string
  receiptFooter: string
  logoDataUrl: string | null
}

export type SalesApplicationConfiguration = SalesConfiguration & StoreBranding

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsValidationError'
  }
}

const defaultValues: Record<string, string> = {
  store_name: 'Maison Magasin',
  store_address: '',
  store_phone: '',
  store_nif: '',
  store_rc: '',
  store_ai: '',
  receipt_footer: 'Merci de votre visite',
  automatic_backup_enabled: 'true',
  backup_retention_days: '30',
  vat_enabled: 'false',
  vat_rate: '19.00',
  vat_included_in_price: 'true',
  receipt_width_mm: '80',
  payment_methods: JSON.stringify(defaultPaymentMethods),
}

const configurationKeys = [
  'vat_enabled',
  'vat_rate',
  'vat_included_in_price',
  'receipt_width_mm',
  'payment_methods',
]

type SettingsDatabase = PrismaClient | Prisma.TransactionClient

function readPaymentMethods(raw: string | undefined): PaymentMethodSetting[] {
  if (!raw) return defaultPaymentMethods
  try {
    const parsed = z.array(paymentMethodSchema).length(4).safeParse(JSON.parse(raw))
    if (
      parsed.success &&
      new Set(parsed.data.map((method) => method.value)).size === 4 &&
      parsed.data.some((method) => method.value === 'CASH' && method.enabled)
    ) {
      return parsed.data
    }
  } catch (error) {
    console.error('Configuration des modes de paiement illisible.', error)
  }
  return defaultPaymentMethods
}

export async function readSalesConfiguration(
  database: SettingsDatabase,
): Promise<SalesConfiguration> {
  const records = await database.setting.findMany({
    where: { key: { in: configurationKeys } },
  })
  const values = new Map(records.map((record) => [record.key, record.value]))
  const width = values.get('receipt_width_mm')
  const vatRate = values.get('vat_rate') ?? defaultValues.vat_rate
  return {
    vatEnabled: (values.get('vat_enabled') ?? defaultValues.vat_enabled) === 'true',
    vatRate: vatRateSchema.safeParse(vatRate).success ? vatRate : defaultValues.vat_rate,
    vatIncludedInPrice:
      (values.get('vat_included_in_price') ?? defaultValues.vat_included_in_price) === 'true',
    receiptWidthMm: width === '58' || width === 'A4' ? width : '80',
    paymentMethods: readPaymentMethods(values.get('payment_methods')),
  }
}

export async function readStoreLogoDataUrl(path: string | null): Promise<string | null> {
  if (!path) return null
  const extension = extname(path).toLowerCase()
  const mimeType =
    extension === '.png'
      ? 'image/png'
      : extension === '.jpg' || extension === '.jpeg'
        ? 'image/jpeg'
        : extension === '.webp'
          ? 'image/webp'
          : null
  if (!mimeType) throw new SettingsValidationError('Le format du logo enregistré n’est pas pris en charge.')
  const details = await stat(path)
  if (details.size > 2 * 1024 * 1024) {
    throw new SettingsValidationError('Le fichier du logo dépasse la limite de 2 Mo.')
  }
  const data = await readFile(path)
  return `data:${mimeType};base64,${data.toString('base64')}`
}

export class SettingsService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async get(defaultBackupDirectory: string): Promise<StoreSettingsView> {
    const records = await this.database.setting.findMany()
    const values = new Map(records.map((record) => [record.key, record.value]))
    const getValue = (key: string) => values.get(key) ?? defaultValues[key] ?? ''
    const retention = Number(getValue('backup_retention_days'))
    const configuration = await readSalesConfiguration(this.database)
    return {
      storeName: getValue('store_name'),
      address: getValue('store_address'),
      phone: getValue('store_phone'),
      nif: getValue('store_nif'),
      rc: getValue('store_rc'),
      ai: getValue('store_ai'),
      receiptFooter: getValue('receipt_footer'),
      logoPath: values.get('store_logo_path') ?? null,
      automaticBackupEnabled: getValue('automatic_backup_enabled') === 'true',
      backupRetentionDays:
        Number.isSafeInteger(retention) && retention >= 1 && retention <= 365 ? retention : 30,
      backupDirectory: values.get('backup_directory') ?? defaultBackupDirectory,
      lastAutomaticBackupDate: values.get('last_automatic_backup_date') ?? null,
      ...configuration,
    }
  }

  async getBranding(logoDataUrl: string | null): Promise<StoreBranding> {
    const settings = await this.get('')
    return {
      storeName: settings.storeName,
      address: settings.address,
      phone: settings.phone,
      nif: settings.nif,
      rc: settings.rc,
      ai: settings.ai,
      receiptFooter: settings.receiptFooter,
      logoDataUrl,
    }
  }

  async save(input: unknown, actorId: number): Promise<void> {
    const parsed = settingsInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new SettingsValidationError(
        parsed.error.issues[0]?.message ?? 'Les paramètres sont invalides.',
      )
    }
    const data = parsed.data
    const values: Record<string, string> = {
      store_name: data.storeName,
      store_address: data.address,
      store_phone: data.phone,
      store_nif: data.nif,
      store_rc: data.rc,
      store_ai: data.ai,
      receipt_footer: data.receiptFooter,
      automatic_backup_enabled: String(data.automaticBackupEnabled),
      backup_retention_days: String(data.backupRetentionDays),
      vat_enabled: String(data.vatEnabled),
      vat_rate: data.vatRate,
      vat_included_in_price: String(data.vatIncludedInPrice),
      receipt_width_mm: data.receiptWidthMm,
      payment_methods: JSON.stringify(data.paymentMethods),
    }
    await this.database.$transaction(async (transaction) => {
      for (const [key, value] of Object.entries(values)) {
        await transaction.setting.upsert({
          where: { key },
          create: { key, value },
          update: { value },
        })
      }
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'SETTINGS_UPDATED',
          entity: 'settings',
          details: JSON.stringify({ keys: Object.keys(values) }),
        },
      })
    })
  }

  async setBackupDirectory(directory: string, actorId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      await transaction.setting.upsert({
        where: { key: 'backup_directory' },
        create: { key: 'backup_directory', value: directory },
        update: { value: directory },
      })
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: 'BACKUP_DIRECTORY_CHANGED',
          entity: 'settings',
        },
      })
    })
  }

  async setLogoPath(path: string | null, actorId: number): Promise<void> {
    await this.database.$transaction(async (transaction) => {
      if (path === null) {
        await transaction.setting.deleteMany({ where: { key: 'store_logo_path' } })
      } else {
        await transaction.setting.upsert({
          where: { key: 'store_logo_path' },
          create: { key: 'store_logo_path', value: path },
          update: { value: path },
        })
      }
      await transaction.auditLog.create({
        data: {
          userId: actorId,
          action: path === null ? 'STORE_LOGO_REMOVED' : 'STORE_LOGO_UPDATED',
          entity: 'settings',
        },
      })
    })
  }

  async setLastAutomaticBackupDate(date: string): Promise<void> {
    await this.database.setting.upsert({
      where: { key: 'last_automatic_backup_date' },
      create: { key: 'last_automatic_backup_date', value: date },
      update: { value: date },
    })
  }
}
