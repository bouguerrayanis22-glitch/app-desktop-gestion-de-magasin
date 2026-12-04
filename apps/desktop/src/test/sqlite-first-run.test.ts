import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '../../generated/prisma'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AuthenticationService } from '../../electron/main/auth'
import { applyMigrations } from '../../electron/main/database'

describe('initialisation locale SQLite', () => {
  let directory: string
  let database: PrismaClient
  let auth: AuthenticationService

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'gestion-magasin-'))
    const databasePath = join(directory, 'test.db').replace(/\\/g, '/')
    database = new PrismaClient({ datasources: { db: { url: `file:${databasePath}` } } })
    auth = new AuthenticationService(database)
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
  })

  afterAll(async () => {
    await database.$disconnect()
    await rm(directory, { recursive: true, force: true })
  })

  it('applique les migrations de façon répétable et permet de créer le premier gérant', async () => {
    await applyMigrations(database, join(process.cwd(), 'prisma', 'migrations'))
    expect(await auth.requiresInitialAdmin()).toBe(true)

    const result = await auth.createFirstAdmin({
      username: 'Gestionnaire',
      password: 'mot-de-passe-solide',
      passwordConfirmation: 'mot-de-passe-solide',
    })

    expect(result).toMatchObject({
      success: true,
      data: { username: 'gestionnaire', role: 'ADMIN' },
    })
    expect(await auth.requiresInitialAdmin()).toBe(false)
    expect(await database.auditLog.count()).toBe(1)
  })

  it('refuse la création d’un second compte gérant initial et authentifie le premier', async () => {
    const duplicate = await auth.createFirstAdmin({
      username: 'autre-gerant',
      password: 'mot-de-passe-solide',
      passwordConfirmation: 'mot-de-passe-solide',
    })
    expect(duplicate).toMatchObject({ success: false })

    const login = await auth.login({
      username: ' GESTIONNAIRE ',
      password: 'mot-de-passe-solide',
    })
    expect(login).toMatchObject({
      success: true,
      data: { username: 'gestionnaire', role: 'ADMIN' },
    })
    expect(
      await auth.login({ username: 'gestionnaire', password: 'mauvais-mot-de-passe' }),
    ).toMatchObject({ success: false })
  })
})
