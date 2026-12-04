import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ProductView, ProductVariantView } from '../electron/main/products'
import type { ParkedSaleSummary, SaleHistoryPage, SaleView } from '../electron/main/sales'
import type {
  PaymentMethodCode,
  PaymentMethodSetting,
  SalesApplicationConfiguration,
} from '../electron/main/settings'
import { createBarcodeScanner } from './barcodeScanner'

type CartLine = {
  variant: ProductVariantView
  productName: string
  quantity: number
}

type PaymentLine = {
  method: PaymentMethodCode
  amount: string
}

const defaultMethods: PaymentMethodSetting[] = [
  { value: 'CASH', label: 'Espèces', enabled: true },
  { value: 'BANK_TRANSFER', label: 'Carte / virement', enabled: true },
  { value: 'CHECK', label: 'Chèque', enabled: true },
  { value: 'OTHER', label: 'Autre', enabled: false },
]

const integerFormatter = new Intl.NumberFormat('fr-FR')

function toCents(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2) || '0')
}

function formatCents(value: bigint): string {
  const whole = value / 100n
  const fraction = String(value % 100n).padStart(2, '0')
  return `${integerFormatter.format(whole)},${fraction} DA`
}

function decimalFromCents(value: bigint): string {
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  )
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function monthDateRange(month: string): { fromDate: string; toDate: string } {
  const [year, monthNumber] = month.split('-').map(Number)
  return {
    fromDate: `${month}-01`,
    toDate: localDateKey(new Date(year, monthNumber, 0)),
  }
}

function SalesPage() {
  const [query, setQuery] = useState('')
  const [products, setProducts] = useState<ProductView[]>([])
  const [cart, setCart] = useState<CartLine[]>([])
  const [discount, setDiscount] = useState('0.00')
  const [creditSale, setCreditSale] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [paymentLines, setPaymentLines] = useState<PaymentLine[]>([
    { method: 'CASH', amount: '' },
  ])
  const [debtPaymentSale, setDebtPaymentSale] = useState<SaleView | null>(null)
  const [debtPaymentAmount, setDebtPaymentAmount] = useState('')
  const [debtPaymentMethod, setDebtPaymentMethod] = useState<PaymentMethodCode>('CASH')
  const [payingDebt, setPayingDebt] = useState(false)
  const [returnSale, setReturnSale] = useState<SaleView | null>(null)
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({})
  const [returnReason, setReturnReason] = useState('')
  const [returnMethod, setReturnMethod] =
    useState<PaymentMethodCode>('CASH')
  const [submittingReturn, setSubmittingReturn] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyFromDate, setHistoryFromDate] = useState(() => localDateKey(new Date()))
  const [historyToDate, setHistoryToDate] = useState(() => localDateKey(new Date()))
  const [historyMonth, setHistoryMonth] = useState('')
  const [historyPage, setHistoryPage] = useState<SaleHistoryPage | null>(null)
  const [historyPageNumber, setHistoryPageNumber] = useState(1)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [parkedSales, setParkedSales] = useState<ParkedSaleSummary[]>([])
  const [parkedName, setParkedName] = useState('')
  const [parkingSale, setParkingSale] = useState(false)
  const [resumingSaleId, setResumingSaleId] = useState<number | null>(null)
  const [methods, setMethods] = useState<PaymentMethodSetting[]>(defaultMethods)
  const [salesConfiguration, setSalesConfiguration] =
    useState<SalesApplicationConfiguration | null>(null)
  const [printSale, setPrintSale] = useState<SaleView | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const queryRef = useRef<HTMLInputElement>(null)

  const subtotalCents = useMemo(
    () =>
      cart.reduce(
        (sum, line) => sum + toCents(line.variant.salePrice) * BigInt(line.quantity),
        0n,
      ),
    [cart],
  )
  const discountCents = /^\d{1,10}(\.\d{0,2})?$/.test(discount) ? toCents(discount) : 0n
  const amountBeforeTaxCents =
    subtotalCents > discountCents ? subtotalCents - discountCents : 0n
  const vatRateCents = salesConfiguration
    ? (() => {
        const [whole, fraction = ''] = salesConfiguration.vatRate.split('.')
        return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
      })()
    : 0n
  const taxCents =
    salesConfiguration?.vatEnabled && vatRateCents > 0n
      ? salesConfiguration.vatIncludedInPrice
        ? (amountBeforeTaxCents * vatRateCents + (10_000n + vatRateCents) / 2n) /
          (10_000n + vatRateCents)
        : (amountBeforeTaxCents * vatRateCents + 5_000n) / 10_000n
      : 0n
  const totalCents =
    salesConfiguration?.vatEnabled &&
    !salesConfiguration.vatIncludedInPrice
      ? amountBeforeTaxCents + taxCents
      : amountBeforeTaxCents
  const paidCents =
    paymentLines.length === 1 && !creditSale
      ? totalCents
      : paymentLines.reduce(
          (sum, payment) =>
            /^\d{1,10}(\.\d{0,2})?$/.test(payment.amount)
              ? sum + toCents(payment.amount)
              : sum,
          0n,
        )
  const paymentAmountsValid =
    paymentLines.length === 0
      ? creditSale
      : paymentLines.length === 1 && !creditSale
        ? totalCents > 0n
        : paymentLines.every(
          (payment) =>
            /^\d{1,10}(\.\d{1,2})?$/.test(payment.amount) && toCents(payment.amount) > 0n,
        )

  useEffect(() => {
    let active = true
    Promise.all([
      window.magasin.sales.configuration(),
      window.magasin.sales.listParked(),
    ])
      .then(([configurationResult, parkedResult]) => {
        if (!active) return
        if (!parkedResult.success) setError(parkedResult.message)
        else setParkedSales(parkedResult.data)
        if (!configurationResult.success) {
          setError(configurationResult.message)
          return
        }
        setSalesConfiguration(configurationResult.data)
        setMethods(configurationResult.data.paymentMethods)
        const enabledMethods = new Set(
          configurationResult.data.paymentMethods
            .filter((method) => method.enabled)
            .map((method) => method.value),
        )
        setPaymentLines((current) =>
          current.map((payment) =>
            enabledMethods.has(payment.method) ? payment : { ...payment, method: 'CASH' },
          ),
        )
        setDebtPaymentMethod((current) => enabledMethods.has(current) ? current : 'CASH')
        setReturnMethod((current) => enabledMethods.has(current) ? current : 'CASH')
      })
      .catch(() => {
        if (active) setError('Impossible de charger la caisse depuis la base locale.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const handleAfterPrint = () => setPrintSale(null)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => window.removeEventListener('afterprint', handleAfterPrint)
  }, [])

  useEffect(() => {
    const handlePosKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) {
        window.dispatchEvent(new CustomEvent('flashshop:exit-pos'))
      }
      if (event.key === 'F11') {
        event.preventDefault()
        if (document.fullscreenElement) {
          void document.exitFullscreen()
        } else {
          void document.documentElement.requestFullscreen()
        }
      }
    }
    window.addEventListener('keydown', handlePosKeys)
    return () => window.removeEventListener('keydown', handlePosKeys)
  }, [])

  async function loadSalesHistory(
    pageNumber = 1,
    fromDate = historyFromDate,
    toDate = historyToDate,
  ) {
    setHistoryLoading(true)
    setHistoryError('')
    try {
      const result = await window.magasin.sales.listHistory({ fromDate, toDate, page: pageNumber })
      if (!result.success) {
        setHistoryError(result.message)
        return
      }
      setHistoryPage(result.data)
      setHistoryPageNumber(result.data.page)
    } catch {
      setHistoryError('Impossible de charger l’historique des ventes.')
    } finally {
      setHistoryLoading(false)
    }
  }

  function openSalesHistory() {
    setHistoryOpen(true)
    setHistoryPage(null)
    void loadSalesHistory(1)
  }

  function applyMonthFilter(month: string) {
    setHistoryMonth(month)
    if (!month) return
    const range = monthDateRange(month)
    setHistoryFromDate(range.fromDate)
    setHistoryToDate(range.toDate)
  }

  function updateHistorySale(updatedSale: SaleView) {
    setHistoryPage((current) => current && ({
      ...current,
      sales: current.sales.map((sale) => sale.id === updatedSale.id ? updatedSale : sale),
    }))
  }

  useEffect(() => {
    const scanner = createBarcodeScanner({
      onScan: (barcode) => {
        void window.magasin.sales.findBarcode(barcode).then((result) => {
          if (!result.success) {
            setError(result.message)
            return
          }
          if (!result.data) {
            setError('Code-barres inconnu')
            return
          }
          void window.magasin.products.search({ query: barcode }).then((catalog) => {
            if (!catalog.success) {
              setError(catalog.message)
              return
            }
            const product = catalog.data.find((candidate) =>
              candidate.variants.some((variant) => variant.id === result.data?.id),
            )
            const variant = product?.variants.find((candidate) => candidate.id === result.data?.id)
            if (product && variant) {
              addVariant(product, variant)
              setNotice('Produit ajouté au panier')
              const context = new AudioContext()
              const oscillator = context.createOscillator()
              oscillator.frequency.value = 880
              oscillator.connect(context.destination)
              oscillator.start()
              oscillator.stop(context.currentTime + 0.08)
              void context.close()
            } else {
              setError('Code-barres inconnu')
            }
          })
        })
      },
    })
    window.addEventListener('keydown', scanner.handleKeyDown)
    return () => {
      window.removeEventListener('keydown', scanner.handleKeyDown)
      scanner.dispose()
    }
  }, [])

  useEffect(() => {
    const searchQuery = query.trim()
    if (!searchQuery) {
      return
    }
    const timer = window.setTimeout(() => {
      window.magasin.products
        .search({ query: searchQuery })
        .then((result) => {
          if (result.success) setProducts(result.data)
          else setError(result.message)
        })
        .catch(() => setError('Impossible de rechercher dans le catalogue.'))
    }, 160)
    return () => window.clearTimeout(timer)
  }, [query])

  function addVariant(product: ProductView, variant: ProductVariantView) {
    setError('')
    setNotice('')
    setCart((current) => {
      const existing = current.find((line) => line.variant.id === variant.id)
      if ((existing?.quantity ?? 0) >= variant.stockQty) {
        setError(`Stock insuffisant pour « ${product.name} ».`)
        return current
      }
      return existing
        ? current.map((line) =>
            line.variant.id === variant.id ? { ...line, quantity: line.quantity + 1 } : line,
          )
        : [...current, { variant, productName: product.name, quantity: 1 }]
    })
    setQuery('')
    queryRef.current?.focus()
  }

  async function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const result = await window.magasin.sales.findBarcode(query.trim())
    if (!result.success) {
      setError(result.message)
      return
    }
    if (!result.data) {
      setError('Code-barres inconnu. Recherchez et sélectionnez une variante dans la liste.')
      return
    }
    const catalogResult = await window.magasin.products.search({ query: query.trim() })
    if (!catalogResult.success) {
      setError(catalogResult.message)
      return
    }
    const product = catalogResult.data.find((candidate) =>
      candidate.variants.some((variant) => variant.id === result.data?.id),
    )
    const variant = product?.variants.find((candidate) => candidate.id === result.data?.id)
    if (product && variant) addVariant(product, variant)
  }

  function setQuantity(variantId: number, quantity: number) {
    setCart((current) =>
      current.map((line) =>
        line.variant.id === variantId
          ? { ...line, quantity: Math.max(1, Math.min(line.variant.stockQty, quantity)) }
          : line,
      ),
    )
  }

  async function handleCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (discountCents > subtotalCents) {
      setError('La remise ne peut pas dépasser le sous-total.')
      return
    }
    if (!paymentAmountsValid) {
      setError('Chaque mode de paiement doit avoir un montant supérieur à zéro.')
      return
    }
    if (paidCents > totalCents) {
      setError('La somme des paiements ne peut pas dépasser le total de la vente.')
      return
    }
    if (!creditSale && paidCents !== totalCents) {
      setError('Répartissez le montant exact entre les modes de paiement.')
      return
    }
    if (creditSale && paidCents < totalCents && !customerName.trim()) {
      setError('Le nom du client est obligatoire pour une vente à crédit.')
      return
    }
    setSubmitting(true)
    try {
      const result = await window.magasin.sales.create({
        discount,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        lines: cart.map((line) => ({ variantId: line.variant.id, quantity: line.quantity })),
        payments: paymentLines.map((payment) => ({
          method: payment.method,
          amount:
            paymentLines.length === 1 && !creditSale
              ? decimalFromCents(totalCents)
              : payment.amount,
        })),
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setNotice(
        `Vente ${result.data.ticketNo} enregistrée. Total : ${formatCents(toCents(result.data.total))}.`,
      )
      setCart([])
      setDiscount('0.00')
      setCreditSale(false)
      setCustomerName('')
      setCustomerPhone('')
      setPaymentLines([{ method: 'CASH', amount: '' }])
      setQuery('')
      queryRef.current?.focus()
    } catch {
      setError('Impossible d’enregistrer la vente dans la base locale.')
    } finally {
      setSubmitting(false)
    }
  }

  function printReceipt(sale: SaleView) {
    setPrintSale(sale)
    window.setTimeout(() => window.print(), 100)
  }

  async function parkCurrentSale() {
    if (cart.length === 0) return
    setError('')
    setNotice('')
    setParkingSale(true)
    try {
      const result = await window.magasin.sales.park({
        name: parkedName.trim() || undefined,
        discount,
        creditSale,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        lines: cart.map((line) => ({
          variantId: line.variant.id,
          quantity: line.quantity,
        })),
        payments: paymentLines,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setParkedSales((current) => [result.data, ...current].slice(0, 50))
      setNotice(`Panier « ${result.data.name} » mis en attente. Le stock n’est pas réservé.`)
      setCart([])
      setDiscount('0.00')
      setCreditSale(false)
      setCustomerName('')
      setCustomerPhone('')
      setPaymentLines([{ method: 'CASH', amount: '' }])
      setParkedName('')
    } catch {
      setError('Impossible de mettre le panier en attente.')
    } finally {
      setParkingSale(false)
    }
  }

  async function resumeParkedSale(id: number) {
    if (cart.length > 0 && !window.confirm('Remplacer le panier actuel par le panier repris ?')) return
    setError('')
    setNotice('')
    setResumingSaleId(id)
    try {
      const result = await window.magasin.sales.resumeParked(id)
      if (!result.success) {
        setError(result.message)
        return
      }
      const enabledMethods = new Set(
        methods.filter((method) => method.enabled).map((method) => method.value),
      )
      setCart(result.data.lines)
      setDiscount(result.data.discount)
      setCreditSale(result.data.creditSale)
      setCustomerName(result.data.customerName)
      setCustomerPhone(result.data.customerPhone)
      setPaymentLines(result.data.payments.map((payment) =>
        enabledMethods.has(payment.method) ? payment : { ...payment, method: 'CASH' },
      ))
      setParkedSales((current) => current.filter((sale) => sale.id !== id))
      setNotice(`Panier « ${result.data.name} » repris. Vérifiez le stock et le paiement avant validation.`)
    } catch {
      setError('Impossible de reprendre ce panier.')
    } finally {
      setResumingSaleId(null)
    }
  }

  async function deleteParkedSale(sale: ParkedSaleSummary) {
    if (!window.confirm(`Supprimer le panier « ${sale.name} » ?`)) return
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.sales.deleteParked(sale.id)
      if (!result.success) {
        setError(result.message)
        return
      }
      setParkedSales((current) => current.filter((item) => item.id !== sale.id))
      setNotice(`Panier « ${sale.name} » supprimé.`)
    } catch {
      setError('Impossible de supprimer ce panier.')
    }
  }

  async function handleDebtPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!debtPaymentSale) return
    setError('')
    setNotice('')
    setPayingDebt(true)
    try {
      const result = await window.magasin.sales.payCustomerDebt({
        saleId: debtPaymentSale.id,
        amount: debtPaymentAmount,
        method: debtPaymentMethod,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      updateHistorySale(result.data)
      setNotice(`Versement enregistré pour ${result.data.ticketNo}.`)
      setDebtPaymentSale(null)
      setDebtPaymentAmount('')
    } catch {
      setError('Impossible d’enregistrer le versement dans la base locale.')
    } finally {
      setPayingDebt(false)
    }
  }

  async function handleReturnSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!returnSale) return
    const lines = Object.entries(returnQuantities)
      .filter(([, quantity]) => quantity > 0)
      .map(([saleItemId, quantity]) => ({ saleItemId: Number(saleItemId), quantity }))
    if (!lines.length) {
      setError('Choisissez au moins un article et une quantité à retourner.')
      return
    }

    setError('')
    setNotice('')
    setSubmittingReturn(true)
    try {
      const result = await window.magasin.sales.createReturn({
        saleId: returnSale.id,
        reason: returnReason,
        method: returnMethod,
        lines,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      updateHistorySale(result.data.sale)
      setNotice(
        `Retour ${result.data.returned.ticketNo} enregistré. Remboursement : ${formatCents(toCents(result.data.returned.refundAmount))}.`,
      )
      setReturnSale(null)
      setReturnQuantities({})
      setReturnReason('')
    } catch {
      setError('Impossible d’enregistrer le retour dans la base locale.')
    } finally {
      setSubmittingReturn(false)
    }
  }

  return (
    <main className="sales-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">POINT DE VENTE</span>
          <h1>Caisse</h1>
          <p>Scannez un code-barres ou recherchez un produit pour démarrer une vente.</p>
        </div>
        <div className="sales-header-actions">
          <button className="primary-action sales-history-open-button" type="button" onClick={openSalesHistory}>
            Historique des ventes
          </button>
          <button
            className="secondary-action pos-exit-button"
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('flashshop:exit-pos'))}
          >
            <span aria-hidden="true">←</span>
            <span>Quitter la caisse</span>
            <kbd>Échap</kbd>
          </button>
        </div>
      </div>

      {notice && <p className="product-notice" role="status">{notice}</p>}
      {error && <p className="product-error" role="alert">{error}</p>}

      {parkedSales.length > 0 && (
        <section className="parked-sales-panel">
          <div className="section-heading">
            <div>
              <h2>Paniers en attente</h2>
              <p>Les paniers ne réservent pas le stock; celui-ci sera revérifié à la reprise.</p>
            </div>
          </div>
          <div className="parked-sales-list">
            {parkedSales.map((sale) => (
              <article className="parked-sale-card" key={sale.id}>
                <div>
                  <strong>{sale.name}</strong>
                  <small>{sale.itemCount} article(s) · {formatDate(sale.createdAt)}</small>
                </div>
                <button
                  className="secondary-action"
                  disabled={resumingSaleId !== null}
                  onClick={() => void resumeParkedSale(sale.id)}
                  type="button"
                >
                  {resumingSaleId === sale.id ? 'Reprise…' : 'Reprendre'}
                </button>
                <button
                  className="text-button"
                  disabled={resumingSaleId !== null}
                  onClick={() => void deleteParkedSale(sale)}
                  type="button"
                >
                  Supprimer
                </button>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="sales-layout">
        <section className="sale-catalog-panel">
          <form className="sale-search-form" onSubmit={handleSearchSubmit}>
            <label htmlFor="sale-search">Scanner ou rechercher</label>
            <div className="sale-search-input">
              <input
                autoFocus
                id="sale-search"
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Code-barres, nom ou SKU…"
                ref={queryRef}
                value={query}
              />
              <button className="secondary-action" type="submit">Scanner</button>
            </div>
          </form>

          <div className="sale-search-results">
            {query.trim() && products.map((product) => {
              const variants = product.variants.filter(
                (variant) => variant.stockQty > 0,
              )
              if (!variants.length) return null
              return (
                <article className="sale-product-result" key={product.id}>
                  <div>
                    <strong>{product.name}</strong>
                    <small>{product.category}{product.brand ? ` · ${product.brand}` : ''}</small>
                  </div>
                  <div className="sale-variant-list">
                    {variants.map((variant) => (
                      <button
                        className="sale-variant-button"
                        key={variant.id}
                        onClick={() => addVariant(product, variant)}
                        type="button"
                      >
                        <span>{variant.size} · {variant.color}</span>
                        <strong>{formatCents(toCents(variant.salePrice))}</strong>
                        <small>Stock {variant.stockQty} · {variant.sku}</small>
                      </button>
                    ))}
                  </div>
                </article>
              )
            })}
            {query.trim() && !loading && products.length === 0 && (
              <div className="catalog-empty">Aucun produit trouvé.</div>
            )}
          </div>
        </section>

        <form className="sale-cart-panel" onSubmit={handleCheckout}>
          <div className="section-heading">
            <div>
              <h2>Panier</h2>
              <p>{cart.reduce((sum, line) => sum + line.quantity, 0)} article(s)</p>
            </div>
            {cart.length > 0 && (
              <button className="text-button" onClick={() => setCart([])} type="button">
                Vider le panier
              </button>
            )}
          </div>
          <div className="park-current-sale">
            <input
              aria-label="Nom du panier mis en attente"
              maxLength={80}
              onChange={(event) => setParkedName(event.target.value)}
              placeholder="Nom du client ou du panier (facultatif)"
              value={parkedName}
            />
            <button
              className="secondary-action"
              disabled={cart.length === 0 || parkingSale || submitting}
              onClick={() => void parkCurrentSale()}
              type="button"
            >
              {parkingSale ? 'Mise en attente…' : 'Mettre en attente'}
            </button>
          </div>
          <div className="sale-cart-lines">
            {cart.length === 0 ? (
              <div className="purchase-empty-lines">Le panier est vide.</div>
            ) : cart.map((line) => (
              <div className="sale-cart-line" key={line.variant.id}>
                <div className="sale-cart-name">
                  <strong>{line.productName}</strong>
                  <small>{line.variant.size} · {line.variant.color} · {line.variant.sku}</small>
                </div>
                <input
                  aria-label={`Quantité ${line.productName}`}
                  max={line.variant.stockQty}
                  min={1}
                  onChange={(event) => setQuantity(line.variant.id, Number(event.target.value))}
                  type="number"
                  value={line.quantity}
                />
                <strong className="sale-line-total">
                  {formatCents(toCents(line.variant.salePrice) * BigInt(line.quantity))}
                </strong>
                <button
                  aria-label={`Retirer ${line.productName}`}
                  className="remove-variant"
                  onClick={() => setCart((current) => current.filter((item) => item.variant.id !== line.variant.id))}
                  type="button"
                >
                  Retirer
                </button>
              </div>
            ))}
          </div>

          <div className="sale-checkout-fields">
            <label>
              Remise globale (DA)
              <input
                min="0"
                onChange={(event) => setDiscount(event.target.value)}
                required
                step="0.01"
                type="number"
                value={discount}
              />
            </label>
            <div className="sale-payment-section">
              <label className="sale-credit-toggle">
                <input
                  checked={creditSale}
                  onChange={(event) => {
                    const enabled = event.target.checked
                    setCreditSale(enabled)
                    setPaymentLines((current) =>
                      enabled
                        ? []
                        : [{ method: current[0]?.method ?? 'CASH', amount: '' }],
                    )
                  }}
                  type="checkbox"
                />
                Autoriser un solde client à crédit
              </label>
              {creditSale && (
                <div className="sale-customer-fields">
                  <label>
                    Nom du client
                    <input
                      maxLength={120}
                      onChange={(event) => setCustomerName(event.target.value)}
                      placeholder="Obligatoire s’il reste un solde"
                      value={customerName}
                    />
                  </label>
                  <label>
                    Téléphone <span className="optional-label">facultatif</span>
                    <input
                      maxLength={40}
                      onChange={(event) => setCustomerPhone(event.target.value)}
                      value={customerPhone}
                    />
                  </label>
                </div>
              )}
              {creditSale ? (
                <p className="sale-credit-notice">
                  Le total de cette vente sera enregistré comme crédit client. Aucun montant ne sera encaissé aujourd’hui.
                </p>
              ) : (
              <>
              <div className="sale-payment-heading">
                <strong>Paiement</strong>
                <button
                  className="text-button"
                  disabled={
                    paymentLines.length >= methods.filter((method) => method.enabled).length
                  }
                  onClick={() => setPaymentLines((current) => [
                    ...current.map((line, index) =>
                      index === 0 && current.length === 1 && !creditSale
                        ? { ...line, amount: decimalFromCents(totalCents) }
                        : line,
                    ),
                    {
                      method:
                        methods.find(
                          (method) =>
                            method.enabled &&
                            !current.some((payment) => payment.method === method.value),
                        )?.value ?? 'CASH',
                      amount:
                        current.length === 0 && !creditSale
                          ? decimalFromCents(totalCents)
                          : '0.00',
                    },
                  ])}
                  type="button"
                >
                  ＋ Ajouter un mode
                </button>
              </div>
              {paymentLines.map((payment, index) => (
                <div className="sale-payment-row" key={index}>
                  <select
                    aria-label={`Mode de paiement ${index + 1}`}
                    onChange={(event) => setPaymentLines((current) =>
                      current.map((line, lineIndex) =>
                        lineIndex === index
                          ? { ...line, method: event.target.value as PaymentLine['method'] }
                          : line,
                      ),
                    )}
                    value={payment.method}
                  >
                    {methods.filter((method) => method.enabled).map((method) => (
                      <option key={method.value} value={method.value}>{method.label}</option>
                    ))}
                  </select>
                  <input
                    aria-label={`Montant du paiement ${index + 1}`}
                    min="0"
                    onChange={(event) => setPaymentLines((current) =>
                      current.map((line, lineIndex) =>
                        lineIndex === index ? { ...line, amount: event.target.value } : line,
                      ),
                    )}
                    readOnly={paymentLines.length === 1 && !creditSale}
                    required
                    step="0.01"
                    type="number"
                    value={
                      paymentLines.length === 1
                        ? decimalFromCents(totalCents)
                        : payment.amount
                    }
                  />
                  {(paymentLines.length > 1 || creditSale) && (
                    <button
                      aria-label={`Retirer le paiement ${index + 1}`}
                      className="cancel-purchase-action"
                      onClick={() => setPaymentLines((current) =>
                        current.filter((_, lineIndex) => lineIndex !== index),
                      )}
                      type="button"
                    >
                      Retirer
                    </button>
                  )}
                </div>
              ))}
              </>
              )}
            </div>
          </div>
          <div className="sale-totals">
            <span>Sous-total <strong>{formatCents(subtotalCents)}</strong></span>
            <span>Remise <strong>− {formatCents(discountCents)}</strong></span>
            {salesConfiguration?.vatEnabled && (
              <span>
                TVA ({salesConfiguration.vatRate}%{salesConfiguration.vatIncludedInPrice ? ' incluse' : ''})
                <strong>{formatCents(taxCents)}</strong>
              </span>
            )}
            <span>Paiements saisis <strong>{formatCents(paidCents)}</strong></span>
            <span className="sale-total-row">À payer <strong>{formatCents(totalCents)}</strong></span>
            {paidCents < totalCents && (
              <span>Solde dû <strong>{formatCents(totalCents - paidCents)}</strong></span>
            )}
          </div>
          <button
            className="primary-action sale-checkout-button"
            disabled={
              submitting ||
              !salesConfiguration ||
              cart.length === 0 ||
              totalCents <= 0n ||
              !paymentAmountsValid ||
              (!creditSale && paidCents !== totalCents) ||
              paidCents > totalCents ||
              (creditSale && paidCents < totalCents && !customerName.trim())
            }
            type="submit"
          >
            {submitting
              ? 'Enregistrement…'
              : creditSale
                ? 'Valider la vente à crédit'
                : 'Valider et encaisser'}
          </button>
        </form>
      </div>

      {historyOpen && (
        <div className="modal-backdrop sales-history-backdrop" role="presentation" onClick={() => setHistoryOpen(false)}>
          <section
            className="sales-history-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sales-history-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="sales-history-header">
              <div>
                <span className="eyebrow">POINT DE VENTE</span>
                <h2 id="sales-history-title">Historique des ventes</h2>
                <p>Consultez les ventes d’un jour ou d’un mois.</p>
              </div>
              <button className="secondary-action" type="button" onClick={() => setHistoryOpen(false)}>Fermer</button>
            </header>
            <form
              className="sales-history-filters"
              onSubmit={(event) => {
                event.preventDefault()
                void loadSalesHistory(1)
              }}
            >
              <label>
                Choisir un mois
                <input
                  type="month"
                  value={historyMonth}
                  onChange={(event) => applyMonthFilter(event.target.value)}
                />
              </label>
              <label>
                Du
                <input
                  type="date"
                  required
                  value={historyFromDate}
                  onChange={(event) => {
                    setHistoryMonth('')
                    setHistoryFromDate(event.target.value)
                  }}
                />
              </label>
              <label>
                Au
                <input
                  type="date"
                  required
                  value={historyToDate}
                  onChange={(event) => {
                    setHistoryMonth('')
                    setHistoryToDate(event.target.value)
                  }}
                />
              </label>
              <button className="primary-action" type="submit" disabled={historyLoading}>Filtrer</button>
            </form>
            {historyError && <p className="error-message" role="alert">{historyError}</p>}
            <div className="sales-history-summary">
              {historyLoading
                ? 'Chargement des ventes…'
                : `${historyPage?.total ?? 0} vente(s) pour la période sélectionnée`}
            </div>
            <div className="product-table-wrap sales-history-table-wrap">
              <table className="product-table">
                <thead>
                  <tr>
                    <th>Ticket</th><th>Date et heure</th><th>Caissier</th><th>Client / dû</th>
                    <th>Articles</th><th>Paiement</th><th>Total</th><th>Statut</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {historyPage?.sales.map((sale) => (
                    <tr key={sale.id}>
                      <td className="sku-label">{sale.ticketNo}</td>
                      <td>{formatDate(sale.createdAt)}</td>
                      <td>{sale.cashier}</td>
                      <td>
                        {sale.customerName ?? '—'}
                        {toCents(sale.dueAmount) > 0n && (
                          <small className="sale-due-label">Dû : {formatCents(toCents(sale.dueAmount))}</small>
                        )}
                      </td>
                      <td>{sale.items.reduce((sum, item) => sum + item.quantity, 0)}</td>
                      <td>{sale.payments.map((payment) =>
                        methods.find((method) => method.value === payment.method)?.label ?? payment.method,
                      ).join(' + ') || 'Crédit'}</td>
                      <td className="sale-price-cell">{formatCents(toCents(sale.total))}</td>
                      <td>
                        {toCents(sale.dueAmount) > 0n
                          ? 'Crédit en cours'
                          : toCents(sale.returnedAmount) > 0n
                            ? 'Retournée'
                            : sale.status === 'COMPLETED' ? 'Payée' : sale.status}
                      </td>
                      <td className="sales-history-actions">
                        {toCents(sale.dueAmount) > 0n && (
                          <button
                            className="secondary-action sale-debt-action"
                            type="button"
                            onClick={() => {
                              setDebtPaymentSale(sale)
                              setDebtPaymentAmount(sale.dueAmount)
                            }}
                          >
                            Régler
                          </button>
                        )}
                        {sale.items.some((item) => item.returnableQuantity > 0) && (
                          <button
                            className="secondary-action sale-debt-action"
                            type="button"
                            onClick={() => {
                              setReturnSale(sale)
                              setReturnQuantities(Object.fromEntries(sale.items.map((item) => [item.id, 0])))
                            }}
                          >
                            Retour
                          </button>
                        )}
                        <button className="text-button sale-print-action" type="button" onClick={() => printReceipt(sale)}>
                          Imprimer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!historyLoading && historyPage?.sales.length === 0 && (
                <div className="catalog-empty">Aucune vente trouvée pour cette période.</div>
              )}
            </div>
            <footer className="sales-history-pagination">
              <button
                className="secondary-action"
                type="button"
                disabled={historyLoading || historyPageNumber <= 1}
                onClick={() => void loadSalesHistory(historyPageNumber - 1)}
              >
                Précédent
              </button>
              <span>Page {historyPageNumber} sur {Math.max(1, historyPage?.pageCount ?? 0)}</span>
              <button
                className="secondary-action"
                type="button"
                disabled={historyLoading || !historyPage || historyPageNumber >= historyPage.pageCount}
                onClick={() => void loadSalesHistory(historyPageNumber + 1)}
              >
                Suivant
              </button>
            </footer>
          </section>
        </div>
      )}
      {debtPaymentSale && (
        <div className="purchase-modal-backdrop sale-history-action-backdrop" role="presentation">
          <section
            aria-labelledby="sale-debt-heading"
            aria-modal="true"
            className="purchase-payment-modal"
            role="dialog"
          >
            <div className="section-heading">
              <div>
                <h2 id="sale-debt-heading">Encaisser un versement</h2>
                <p>{debtPaymentSale.customerName} · {debtPaymentSale.ticketNo}</p>
              </div>
              <button
                aria-label="Fermer"
                className="text-button"
                onClick={() => setDebtPaymentSale(null)}
                type="button"
              >
                Fermer
              </button>
            </div>
            <form onSubmit={handleDebtPayment}>
              <label>
                Montant (DA)
                <input
                  autoFocus
                  max={debtPaymentSale.dueAmount}
                  min="0.01"
                  onChange={(event) => setDebtPaymentAmount(event.target.value)}
                  required
                  step="0.01"
                  type="number"
                  value={debtPaymentAmount}
                />
              </label>
              <label>
                Mode de paiement
                <select
                  onChange={(event) => setDebtPaymentMethod(event.target.value as PaymentLine['method'])}
                  value={debtPaymentMethod}
                >
                  {methods.filter((method) => method.enabled).map((method) => (
                    <option key={method.value} value={method.value}>{method.label}</option>
                  ))}
                </select>
              </label>
              <p className="payment-balance">
                Solde restant : <strong>{formatCents(toCents(debtPaymentSale.dueAmount))}</strong>
              </p>
              <div className="form-actions">
                <button className="secondary-action" onClick={() => setDebtPaymentSale(null)} type="button">
                  Annuler
                </button>
                <button className="primary-action" disabled={payingDebt} type="submit">
                  {payingDebt ? 'Enregistrement…' : 'Enregistrer le versement'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {returnSale && (
        <div className="purchase-modal-backdrop sale-history-action-backdrop" role="presentation">
          <section
            aria-labelledby="sale-return-heading"
            aria-modal="true"
            className="purchase-payment-modal sale-return-modal"
            role="dialog"
          >
            <div className="section-heading">
              <div>
                <h2 id="sale-return-heading">Retour d’articles</h2>
                <p>{returnSale.ticketNo} · remboursement estimé au prix payé</p>
              </div>
              <button
                aria-label="Fermer"
                className="text-button"
                onClick={() => setReturnSale(null)}
                type="button"
              >
                Fermer
              </button>
            </div>
            <form onSubmit={handleReturnSubmit}>
              <div className="sale-return-lines">
                {returnSale.items.map((item) => (
                  <label className="sale-return-line" key={item.id}>
                    <span>
                      <strong>{item.productName}</strong>
                      <small>{item.size} · {item.color} · {item.sku}</small>
                      <small>Encore retournable : {item.returnableQuantity}</small>
                    </span>
                    <input
                      aria-label={`Quantité retournée ${item.productName}`}
                      max={item.returnableQuantity}
                      min="0"
                      onChange={(event) => setReturnQuantities((current) => ({
                        ...current,
                        [item.id]: Number(event.target.value),
                      }))}
                      type="number"
                      value={returnQuantities[item.id] ?? 0}
                    />
                  </label>
                ))}
              </div>
              <label>
                Motif du retour
                <input
                  maxLength={500}
                  minLength={3}
                  onChange={(event) => setReturnReason(event.target.value)}
                  required
                  value={returnReason}
                />
              </label>
              <label>
                Mode de remboursement
                <select
                  onChange={(event) => setReturnMethod(event.target.value as PaymentLine['method'])}
                  value={returnMethod}
                >
                  {methods.filter((method) => method.enabled).map((method) => (
                    <option key={method.value} value={method.value}>{method.label}</option>
                  ))}
                </select>
              </label>
              <div className="form-actions">
                <button className="secondary-action" onClick={() => setReturnSale(null)} type="button">
                  Annuler
                </button>
                <button className="primary-action" disabled={submittingReturn} type="submit">
                  {submittingReturn ? 'Enregistrement…' : 'Enregistrer le retour'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {printSale && salesConfiguration && (
        <section
          className={`receipt-print-root receipt-print-${salesConfiguration.receiptWidthMm}`}
        >
          <div className="receipt-print-header">
            {salesConfiguration.logoDataUrl && (
              <img alt="" src={salesConfiguration.logoDataUrl} />
            )}
            <h1>{salesConfiguration.storeName}</h1>
            {salesConfiguration.address && <p>{salesConfiguration.address}</p>}
            {salesConfiguration.phone && <p>Tél. : {salesConfiguration.phone}</p>}
            {salesConfiguration.nif && <p>NIF : {salesConfiguration.nif}</p>}
            {salesConfiguration.rc && <p>RC : {salesConfiguration.rc}</p>}
            {salesConfiguration.ai && <p>AI : {salesConfiguration.ai}</p>}
          </div>
          <h2>Ticket {printSale.ticketNo}</h2>
          <p>{formatDate(printSale.createdAt)} · {printSale.cashier}</p>
          {printSale.customerName && <p>Client : {printSale.customerName}</p>}
          <div className="receipt-print-items">
            {printSale.items.map((item) => (
              <div className="receipt-print-item" key={item.id}>
                <span>{item.quantity} × {item.productName} ({item.size}, {item.color})</span>
                <strong>
                  {formatCents(toCents(item.lineTotal) + toCents(item.taxAmount))}
                </strong>
                <small>{item.sku}</small>
              </div>
            ))}
          </div>
          <div className="receipt-print-totals">
            <p><span>Sous-total</span><strong>{formatCents(toCents(printSale.subtotal))}</strong></p>
            <p><span>Remise</span><strong>− {formatCents(toCents(printSale.discount))}</strong></p>
            {toCents(printSale.taxAmount) > 0n && (
              <p>
                <span>Base HT</span>
                <strong>
                  {formatCents(toCents(printSale.total) - toCents(printSale.taxAmount))}
                </strong>
              </p>
            )}
            {toCents(printSale.taxAmount) > 0n && (
              <p>
                <span>TVA ({printSale.vatRate}%)</span>
                <strong>{formatCents(toCents(printSale.taxAmount))}</strong>
              </p>
            )}
            <p className="receipt-print-total">
              <span>Total {toCents(printSale.taxAmount) > 0n ? 'TTC' : ''}</span>
              <strong>{formatCents(toCents(printSale.total))}</strong>
            </p>
            {printSale.payments.map((payment) => (
              <p key={payment.id}>
                <span>
                  {methods.find((method) => method.value === payment.method)?.label ?? payment.method}
                </span>
                <strong>{formatCents(toCents(payment.amount))}</strong>
              </p>
            ))}
            {toCents(printSale.dueAmount) > 0n && (
              <p>
                <span>Reste à payer</span>
                <strong>{formatCents(toCents(printSale.dueAmount))}</strong>
              </p>
            )}
          </div>
          {salesConfiguration.receiptFooter && (
            <p className="receipt-print-footer">{salesConfiguration.receiptFooter}</p>
          )}
        </section>
      )}
    </main>
  )
}

export default SalesPage
