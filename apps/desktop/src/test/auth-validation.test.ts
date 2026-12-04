import { describe, expect, it } from 'vitest'
import { createFirstAdminSchema, loginSchema } from '../../electron/main/auth'

describe('validation de connexion', () => {
  it('normalise les espaces autour du nom d’utilisateur', () => {
    expect(loginSchema.parse({ username: ' admin ', password: 'motdepasse' }).username).toBe(
      'admin',
    )
  })

  it('rejette un mot de passe vide', () => {
    expect(loginSchema.safeParse({ username: 'admin', password: '' }).success).toBe(false)
  })

  it('exige au moins six caractères pour créer le premier compte', () => {
    const account = {
      username: 'gerant',
      passwordConfirmation: '123456',
    }

    expect(createFirstAdminSchema.safeParse({ ...account, password: '12345' }).success).toBe(false)
    expect(createFirstAdminSchema.safeParse({ ...account, password: '123456' }).success).toBe(true)
  })

  it('rejette les mots de passe qui dépassent la limite sûre de bcrypt en octets', () => {
    expect(loginSchema.safeParse({ username: 'admin', password: 'é'.repeat(37) }).success).toBe(
      false,
    )
  })

  it('exige un nom valide et une confirmation identique', () => {
    expect(
      createFirstAdminSchema.safeParse({
        username: 'gérant',
        password: 'mot-de-passe-solide',
        passwordConfirmation: 'mot-de-passe-solide',
      }).success,
    ).toBe(false)
    expect(
      createFirstAdminSchema.safeParse({
        username: 'gerant',
        password: 'mot-de-passe-solide',
        passwordConfirmation: 'mot-de-passe-solide',
      }).success,
    ).toBe(true)
    expect(
      createFirstAdminSchema.safeParse({
        username: 'gerant',
        password: 'mot-de-passe-solide',
        passwordConfirmation: 'autre-mot-de-passe',
      }).success,
    ).toBe(false)
  })
})
