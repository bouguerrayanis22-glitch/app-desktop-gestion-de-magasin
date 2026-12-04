export function ean13CheckDigit(body12: string): string {
  if (!/^\d{12}$/.test(body12)) throw new Error('Le corps EAN-13 doit contenir 12 chiffres.')
  const sum = [...body12].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  )
  return String((10 - (sum % 10)) % 10)
}

export function generateInternalEAN13(seed: number): string {
  const body12 = `2${String(seed).padStart(11, '0')}`.slice(0, 12)
  return body12 + ean13CheckDigit(body12)
}
