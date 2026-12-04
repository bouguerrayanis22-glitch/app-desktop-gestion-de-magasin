import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PrismaClient } from '../../generated/prisma'

const migrationTable = `
  CREATE TABLE IF NOT EXISTS "_app_migrations" (
    "version" TEXT NOT NULL PRIMARY KEY,
    "applied_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`

export async function applyMigrations(
  database: PrismaClient,
  migrationsDirectory: string,
): Promise<void> {
  await database.$executeRawUnsafe(migrationTable)
  const migrationNames = (await readdir(migrationsDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()

  for (const version of migrationNames) {
    const migrationFile = join(migrationsDirectory, version, 'migration.sql')
    const sql = await readFile(migrationFile, 'utf8')
    const statements = sql
      .split(';')
      .map((statement) => statement.replace(/^\s*--.*$/gm, '').trim())
      .filter(
        (statement) =>
          statement.length > 0 &&
          !/^(PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/i.test(statement),
      )

    await database.$transaction(async (transaction) => {
      const applied = await transaction.$queryRaw<{ version: string }[]>`
        SELECT "version" FROM "_app_migrations" WHERE "version" = ${version}
      `
      if (applied.length > 0) return

      for (const statement of statements) {
        await transaction.$executeRawUnsafe(statement)
      }

      await transaction.$executeRaw`
        INSERT INTO "_app_migrations" ("version") VALUES (${version})
      `
    })
  }
}
