import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { PrismaClient } from '../../generated/prisma'

export const userRoles = ['ADMIN', 'CASHIER', 'STOCK_MANAGER'] as const
export type UserRole = (typeof userRoles)[number]

const userRoleSchema = z.enum(userRoles)

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(32),
  password: z.string().min(1).refine((value) => new TextEncoder().encode(value).length <= 72),
})

export const createFirstAdminSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Utilisez des lettres, chiffres, point, tiret ou souligné.'),
    password: z
      .string()
      .min(6, 'Le mot de passe doit contenir au moins 6 caractères.')
      .refine((value) => new TextEncoder().encode(value).length <= 72),
    passwordConfirmation: z.string(),
  })
  .refine((value) => value.password === value.passwordConfirmation, {
    message: 'Les mots de passe ne correspondent pas.',
    path: ['passwordConfirmation'],
  })

export type PublicUser = {
  id: number
  username: string
  role: UserRole
  employeeName: string | null
}

export type AuthResult =
  | { success: true; data: PublicUser }
  | { success: false; message: string }

export class AuthenticationService {
  private readonly database: PrismaClient

  constructor(database: PrismaClient) {
    this.database = database
  }

  async requiresInitialAdmin(): Promise<boolean> {
    return (await this.database.user.count()) === 0
  }

  async createFirstAdmin(input: unknown): Promise<AuthResult> {
    const parsed = createFirstAdminSchema.safeParse(input)
    if (!parsed.success) {
      return {
        success: false,
        message: parsed.error.issues[0]?.message ?? 'Informations du compte invalides.',
      }
    }

    const username = parsed.data.username.toLowerCase()
    const passwordHash = await bcrypt.hash(parsed.data.password, 12)

    const user = await this.database.$transaction(async (transaction) => {
      if ((await transaction.user.count()) !== 0) return null

      const admin = await transaction.user.create({
        data: { username, passwordHash, role: 'ADMIN' },
        select: { id: true, username: true },
      })

      await transaction.auditLog.create({
        data: {
          userId: admin.id,
          action: 'INITIAL_ADMIN_CREATED',
          entity: 'user',
          entityId: admin.id,
        },
      })

      return admin
    })

    if (!user) {
      return { success: false, message: 'Le compte administrateur est déjà configuré.' }
    }

    return {
      success: true,
      data: { ...user, role: 'ADMIN', employeeName: null },
    }
  }

  async login(input: unknown): Promise<AuthResult> {
    const parsed = loginSchema.safeParse(input)
    if (!parsed.success) {
      return { success: false, message: 'Nom d’utilisateur ou mot de passe invalide.' }
    }

    const username = parsed.data.username.toLowerCase()
    const user = await this.database.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        passwordHash: true,
        role: true,
        active: true,
        deletedAt: true,
        employee: {
          select: { firstName: true, lastName: true },
        },
      },
    })

    if (
      !user ||
      !user.active ||
      user.deletedAt ||
      !(await bcrypt.compare(parsed.data.password, user.passwordHash))
    ) {
      return { success: false, message: 'Nom d’utilisateur ou mot de passe invalide.' }
    }

    const role = userRoleSchema.safeParse(user.role)
    if (!role.success) {
      throw new Error(`Le rôle enregistré pour ${user.username} n’est pas reconnu.`)
    }

    await this.database.$transaction([
      this.database.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      }),
      this.database.auditLog.create({
        data: {
          userId: user.id,
          action: 'AUTH_LOGIN',
          entity: 'user',
          entityId: user.id,
        },
      }),
    ])

    const employeeName = user.employee
      ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
      : null

    return {
      success: true,
      data: {
        id: user.id,
        username: user.username,
        role: role.data,
        employeeName,
      },
    }
  }
}
