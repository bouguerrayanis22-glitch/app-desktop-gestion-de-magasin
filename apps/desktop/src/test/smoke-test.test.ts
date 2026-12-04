import { describe, expect, it } from 'vitest'
import { isSmokeTestMode } from '../../electron/main/smoke-test'

describe('mode de test de démarrage Electron', () => {
  it('ne s’active qu’avec l’argument explicite', () => {
    expect(isSmokeTestMode(['electron', '.', '--smoke-test'])).toBe(true)
    expect(isSmokeTestMode(['electron', '.'])).toBe(false)
  })
})
