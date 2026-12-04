import { describe, expect, it } from 'vitest'
import { hasPermission, requirePermission } from '../../electron/main/access-control'

describe('permissions par rôle', () => {
  it('autorise le gérant à consulter les données financières', () => {
    expect(hasPermission('ADMIN', 'finance:read')).toBe(true)
    expect(hasPermission('ADMIN', 'expenses:write')).toBe(true)
    expect(hasPermission('ADMIN', 'contacts:write')).toBe(true)
    expect(hasPermission('ADMIN', 'settings:write')).toBe(true)
  })

  it('n’autorise pas le caissier à consulter les données financières', () => {
    expect(hasPermission('CASHIER', 'finance:read')).toBe(false)
    expect(hasPermission('CASHIER', 'expenses:write')).toBe(false)
    expect(hasPermission('CASHIER', 'contacts:write')).toBe(false)
    expect(hasPermission('CASHIER', 'settings:write')).toBe(false)
  })

  it('autorise le magasinier à gérer les produits mais pas le caissier', () => {
    expect(hasPermission('STOCK_MANAGER', 'products:write')).toBe(true)
    expect(hasPermission('CASHIER', 'products:write')).toBe(false)
  })

  it('ne transmet jamais le prix d’achat au caissier', () => {
    expect(hasPermission('CASHIER', 'products:cost:read')).toBe(false)
    expect(hasPermission('ADMIN', 'products:cost:read')).toBe(true)
  })

  it('réserve l’annulation des achats au gérant', () => {
    expect(hasPermission('ADMIN', 'purchases:cancel')).toBe(true)
    expect(hasPermission('STOCK_MANAGER', 'purchases:cancel')).toBe(false)
  })

  it('refuse explicitement une permission absente', () => {
    expect(() => requirePermission('STOCK_MANAGER', 'employees:write')).toThrow(
      'Accès refusé',
    )
  })
})
