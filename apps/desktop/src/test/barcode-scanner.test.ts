import { describe, expect, it, vi } from 'vitest'
import { createBarcodeScanner } from '../barcodeScanner'

describe('lecteur de code-barres', () => {
  it('détecte une saisie rapide terminée par Entrée', () => {
    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    })
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(120)
      .mockReturnValueOnce(140)
    const onScan = vi.fn()
    const scanner = createBarcodeScanner({ onScan, maxIntervalMs: 50, minLength: 2 })

    scanner.handleKeyDown({ key: '2', target: null } as unknown as KeyboardEvent)
    scanner.handleKeyDown({ key: '0', target: null } as unknown as KeyboardEvent)
    scanner.handleKeyDown({ key: '1', target: null } as unknown as KeyboardEvent)
    scanner.handleKeyDown({ key: 'Enter', target: null } as unknown as KeyboardEvent)

    expect(onScan).toHaveBeenCalledWith('201')
  })

  it('ignore une saisie humaine lente', () => {
    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    })
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(300)
      .mockReturnValueOnce(500)
    const onScan = vi.fn()
    const scanner = createBarcodeScanner({ onScan, maxIntervalMs: 50, minLength: 2 })

    scanner.handleKeyDown({ key: 'A', target: null } as unknown as KeyboardEvent)
    scanner.handleKeyDown({ key: 'B', target: null } as unknown as KeyboardEvent)
    scanner.handleKeyDown({ key: 'Enter', target: null } as unknown as KeyboardEvent)

    expect(onScan).not.toHaveBeenCalled()
  })

  it('n’interprète pas les frappes dans un champ ou une fenêtre modale comme un scan', () => {
    class TestElement extends EventTarget {
      private readonly matchingSelector: string

      constructor(matchingSelector: string) {
        super()
        this.matchingSelector = matchingSelector
      }

      closest(selector: string): TestElement | null {
        return selector === this.matchingSelector ? this : null
      }
    }

    vi.stubGlobal('window', {
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    })
    vi.stubGlobal('HTMLElement', TestElement)
    const onScan = vi.fn()
    const scanner = createBarcodeScanner({ onScan, minLength: 2 })
    const input = new TestElement('input, textarea, select, [contenteditable="true"]')
    const dialog = new TestElement('[role="dialog"], [aria-modal="true"]')

    for (const target of [input, dialog]) {
      for (const key of ['2', '0', 'Enter']) {
        const event = new Event('keydown') as KeyboardEvent
        Object.defineProperties(event, {
          key: { value: key },
          target: { value: target },
        })
        scanner.handleKeyDown(event)
      }
    }

    expect(onScan).not.toHaveBeenCalled()
    scanner.dispose()
    vi.unstubAllGlobals()
  })
})
