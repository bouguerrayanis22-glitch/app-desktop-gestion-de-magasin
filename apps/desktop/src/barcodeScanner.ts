export type BarcodeScannerOptions = {
  onScan: (barcode: string) => void
  minLength?: number
  maxIntervalMs?: number
  resetMs?: number
}

export function isVoluntaryScannerBlock(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined') return false
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[role="dialog"], [aria-modal="true"]')) return true
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export function createBarcodeScanner(options: BarcodeScannerOptions) {
  const minLength = options.minLength ?? 4
  const maxIntervalMs = options.maxIntervalMs ?? 50
  const resetMs = options.resetMs ?? 100
  let buffer = ''
  let lastAt = 0
  let resetTimer: number | null = null

  const reset = () => {
    buffer = ''
    lastAt = 0
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (isVoluntaryScannerBlock(event.target)) return
    const now = performance.now()
    if (resetTimer !== null) window.clearTimeout(resetTimer)
    resetTimer = window.setTimeout(reset, resetMs)

    if (event.key === 'Enter') {
      const barcode = buffer.trim()
      if (barcode.length >= minLength) options.onScan(barcode)
      reset()
      return
    }
    if (event.key.length !== 1) return
    if (buffer && now - lastAt > maxIntervalMs) reset()
    buffer += event.key
    lastAt = now
  }

  const dispose = () => {
    if (resetTimer !== null) window.clearTimeout(resetTimer)
    reset()
  }

  return { handleKeyDown, dispose, reset }
}
