import { describe, expect, it } from 'vitest'
import { ean13CheckDigit, generateInternalEAN13 } from '../ean13'

describe('génération EAN-13 interne', () => {
  it('produit un code commençant par 2 avec un chiffre de contrôle valide', () => {
    const code = generateInternalEAN13(123456)
    expect(code).toMatch(/^2\d{12}$/)
    expect(code.slice(-1)).toBe(ean13CheckDigit(code.slice(0, 12)))
  })

  it('génère des valeurs différentes pour des graines différentes', () => {
    expect(generateInternalEAN13(1)).not.toBe(generateInternalEAN13(2))
  })
})
