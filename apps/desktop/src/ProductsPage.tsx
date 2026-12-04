import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import JsBarcode from 'jsbarcode'
import type {
  CreateProductInput,
  UpdateProductInput,
  ProductVariantView,
  ProductView,
} from '../electron/main/products'
import type { UserRole } from '../electron/main/auth'
import { createBarcodeScanner } from './barcodeScanner'
import { generateInternalEAN13 } from './ean13'

type Props = {
  role: UserRole
}

type VariantForm = {
  id?: number
  size: string
  color: string
  barcode: string
  costPrice: string
  salePrice: string
  stockQty: number
  minStock: number
}

type ProductLabel = {
  productName: string
  variant: ProductVariantView
}

const emptyVariant = (): VariantForm => ({
  size: 'Taille unique',
  color: 'Standard',
  barcode: '',
  costPrice: '',
  salePrice: '',
  stockQty: 0,
  minStock: 0,
})

const initialProductForm = () => ({
  name: '',
  category: '',
  brand: '',
  description: '',
  variants: [emptyVariant()],
})

const integerFormatter = new Intl.NumberFormat('fr-FR')

function BarcodeSvg({ value }: { value: string }) {
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (svgRef.current) {
      JsBarcode(svgRef.current, value, {
        format: 'CODE128',
        displayValue: true,
        fontSize: 9,
        height: 28,
        margin: 0,
      })
    }
  }, [value])

  return <svg aria-label={`Code-barres ${value}`} ref={svgRef} />
}

function formatPrice(value: string): string {
  const [whole, fraction = '00'] = value.split('.')
  return `${integerFormatter.format(BigInt(whole))},${fraction} DA`
}

function ProductsPage({ role }: Props) {
  const canManageProducts = role === 'ADMIN' || role === 'STOCK_MANAGER'
  const canViewCosts = canManageProducts
  const [products, setProducts] = useState<ProductView[]>([])
  const [query, setQuery] = useState('')
  const [includeInactive, setIncludeInactive] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(initialProductForm)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [printLabel, setPrintLabel] = useState<ProductLabel | null>(null)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingActive, setEditingActive] = useState(true)
  const [barcodeConflict, setBarcodeConflict] = useState<ProductView | null>(null)
  const [barcodeQuantity, setBarcodeQuantity] = useState(1)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      setLoading(true)
      window.magasin.products
        .search({ query, includeInactive })
        .then((result) => {
          if (!active) return
          if (result.success) {
            setProducts(result.data)
            setError('')
          } else {
            setError(result.message)
          }
        })
        .catch(() => {
          if (active) setError('Impossible de charger le catalogue depuis la base locale.')
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    }, 180)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query, includeInactive, reloadKey])

  useEffect(() => {
    const handleAfterPrint = () => setPrintLabel(null)
    window.addEventListener('afterprint', handleAfterPrint)
    return () => window.removeEventListener('afterprint', handleAfterPrint)
  }, [])

  useEffect(() => {
    const scanner = createBarcodeScanner({
      onScan: (barcode) => {
        setQuery(barcode)
        setNotice('Code-barres placé dans la recherche.')
      },
    })
    window.addEventListener('keydown', scanner.handleKeyDown)
    return () => {
      window.removeEventListener('keydown', scanner.handleKeyDown)
      scanner.dispose()
    }
  }, [])

  function printProductLabel(product: ProductView, variant: ProductVariantView) {
    setPrintLabel({ productName: product.name, variant })
    window.setTimeout(() => window.print(), 100)
  }

  function generateVariantBarcode(index: number) {
    const seed = Date.now() % 100000000000
    updateVariant(index, 'barcode', generateInternalEAN13(seed))
  }

  function generateMissingBarcodes() {
    setForm((current) => ({
      ...current,
      variants: current.variants.map((variant, index) =>
        variant.barcode
          ? variant
          : { ...variant, barcode: generateInternalEAN13((Date.now() + index) % 100000000000) },
      ),
    }))
  }

  function openEdit(product: ProductView) {
    setEditingId(product.id)
    setEditingActive(product.active)
    setForm({
      name: product.name,
      category: product.category,
      brand: product.brand ?? '',
      description: product.description ?? '',
      variants: product.variants.map((variant) => ({
        id: variant.id,
        size: variant.size,
        color: variant.color,
        barcode: variant.barcode ?? '',
        costPrice: variant.costPrice ?? '',
        salePrice: variant.salePrice,
        stockQty: variant.stockQty,
        minStock: variant.minStock,
      })),
    })
    setShowForm(true)
  }

  async function generateExistingBarcodes(product: ProductView) {
    const result = await window.magasin.products.generateMissingBarcodes(product.id)
    if (result.success) {
      setNotice(`Codes-barres générés pour « ${result.data.name} ».`)
      setReloadKey((key) => key + 1)
    } else setError(result.message)
  }

  function updateVariant(index: number, field: keyof VariantForm, value: string | number) {
    setForm((current) => ({
      ...current,
      variants: current.variants.map((variant, variantIndex) =>
        variantIndex === index ? { ...variant, [field]: value } : variant,
      ),
    }))
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSubmitting(true)

    const input: CreateProductInput = {
      ...form,
      variants: form.variants.map((variant) => ({
        ...variant,
        barcode: variant.barcode.trim() || undefined,
      })),
    }

    try {
      const result = editingId
        ? await window.magasin.products.update({
            ...input,
            id: editingId,
            active: editingActive,
          } as UpdateProductInput)
        : await window.magasin.products.create(input)
      if (!result.success) {
        setError(result.message)
        return
      }
      setForm(initialProductForm())
      setShowForm(false)
      setEditingId(null)
      setNotice(editingId
        ? `« ${result.data.name} » a été modifié.`
        : `« ${result.data.name} » a été ajouté au catalogue.`)
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible d’enregistrer le produit dans la base locale.')
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleActive(product: ProductView) {
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.products.setActive({
        id: product.id,
        active: !product.active,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setNotice(product.active ? 'Produit désactivé.' : 'Produit réactivé.')
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible de modifier le statut du produit.')
    }
  }

  return (
    <main className="products-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">CATALOGUE</span>
          <h1>Produits</h1>
          <p>Consultez les produits, imprimez leurs étiquettes et suivez le stock disponible.</p>
        </div>
        {canManageProducts && (
          <button
            className="primary-action"
            onClick={() => {
              setShowForm((visible) => !visible)
              setError('')
            }}
            type="button"
          >
            {showForm ? 'Fermer le formulaire' : '＋ Ajouter un produit'}
          </button>
        )}
      </div>

      {notice && <p className="product-notice" role="status">{notice}</p>}
      {error && <p className="product-error" role="alert">{error}</p>}

      {showForm && canManageProducts && (
        <section className="product-form-panel">
          <div className="section-heading">
            <div>
              <h2>{editingId ? 'Modifier le produit' : 'Nouveau produit'}</h2>
              <p>{editingId ? 'Les anciennes ventes conservent leurs prix et coûts.' : 'Le code interne de chaque variante sera créé automatiquement.'}</p>
            </div>
          </div>
          <form className="product-form" onSubmit={handleCreate}>
            {editingId && (
              <label className="inactive-toggle">
                <input
                  checked={editingActive}
                  onChange={(event) => setEditingActive(event.target.checked)}
                  type="checkbox"
                />
                Produit actif
              </label>
            )}
            <div className="product-fields">
              <label>
                Nom du produit
                <input
                  maxLength={120}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Ex. Chemise en coton"
                  required
                  value={form.name}
                />
              </label>
              <label>
                Catégorie
                <input
                  maxLength={80}
                  onChange={(event) => setForm({ ...form, category: event.target.value })}
                  placeholder="Ex. Homme"
                  required
                  value={form.category}
                />
              </label>
              <label>
                Marque <span className="optional-label">Optionnel</span>
                <input
                  maxLength={80}
                  onChange={(event) => setForm({ ...form, brand: event.target.value })}
                  placeholder="Ex. Atelier Nord"
                  value={form.brand}
                />
              </label>
              <label className="wide-field">
                Description <span className="optional-label">Optionnel</span>
                <textarea
                  maxLength={1000}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder="Matière, coupe ou autres détails"
                  rows={2}
                  value={form.description}
                />
              </label>
            </div>

            <div className="section-heading variants-heading">
              <div>
                <h3>Variantes</h3>
                <p>Une variante correspond à une taille et une couleur.</p>
              </div>
              <button
                className="secondary-action"
                onClick={() => setForm({ ...form, variants: [...form.variants, emptyVariant()] })}
                type="button"
              >
                ＋ Ajouter une variante
              </button>
              <button className="secondary-action" type="button" onClick={generateMissingBarcodes}>
                Générer tous les codes manquants
              </button>
            </div>

            <div className="variant-form-list">
              {form.variants.map((variant, index) => (
                <fieldset className="variant-form-row" key={index}>
                  <legend>Variante {index + 1}</legend>
                  {form.variants.length > 1 && (
                    <button
                      aria-label={`Supprimer la variante ${index + 1}`}
                      className="remove-variant"
                      onClick={() =>
                        setForm({
                          ...form,
                          variants: form.variants.filter((_, variantIndex) => variantIndex !== index),
                        })
                      }
                      type="button"
                    >
                      Retirer
                    </button>
                  )}
                  <label>
                    Taille
                    <input
                      maxLength={40}
                      onChange={(event) => updateVariant(index, 'size', event.target.value)}
                      required
                      value={variant.size}
                    />
                  </label>
                  <label>
                    Couleur
                    <input
                      maxLength={40}
                      onChange={(event) => updateVariant(index, 'color', event.target.value)}
                      required
                      value={variant.color}
                    />
                  </label>
                  <label>
                    Code-barres <span className="optional-label">Optionnel</span>
                    <input
                      autoFocus={index === 0}
                      data-barcode-field
                      maxLength={80}
                      onChange={(event) => {
                        const barcode = event.target.value
                        updateVariant(index, 'barcode', barcode)
                        if (barcode.trim().length >= 4) {
                          void window.magasin.products.search({ query: barcode.trim() }).then((result) => {
                            if (result.success) {
                              const conflict = result.data.find((product) =>
                                product.variants.some((variant) => variant.barcode === barcode.trim()),
                              ) ?? null
                              setBarcodeConflict(conflict)
                            }
                          })
                        } else setBarcodeConflict(null)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          event.currentTarget.form?.querySelector<HTMLInputElement>('input:not([data-barcode-field])')?.focus()
                        }
                      }}
                      placeholder="Saisir ou scanner"
                      value={variant.barcode}
                    />
                    <button
                      className="secondary-action"
                      onClick={() => generateVariantBarcode(index)}
                      type="button"
                    >
                      Générer un code-barres
                    </button>
                  </label>
                  <label>
                    Prix d’achat (DA)
                    <input
                      min="0"
                      onChange={(event) => updateVariant(index, 'costPrice', event.target.value)}
                      required
                      step="0.01"
                      type="number"
                      value={variant.costPrice}
                    />
                  </label>
                  <label>
                    Prix de vente (DA)
                    <input
                      min="0.01"
                      onChange={(event) => updateVariant(index, 'salePrice', event.target.value)}
                      required
                      step="0.01"
                      type="number"
                      value={variant.salePrice}
                    />
                  </label>
                  <label>
                    Stock initial
                    <input
                      min="0"
                      onChange={(event) => updateVariant(index, 'stockQty', Number(event.target.value))}
                      required
                      step="1"
                      type="number"
                      value={variant.stockQty}
                    />
                  </label>
                  <label>
                    Seuil d’alerte
                    <input
                      min="0"
                      onChange={(event) => updateVariant(index, 'minStock', Number(event.target.value))}
                      required
                      step="1"
                      type="number"
                      value={variant.minStock}
                    />
                  </label>
                </fieldset>
              ))}
            </div>

            {barcodeConflict && (
              <div className="product-notice" role="status">
                Ce produit existe déjà : « {barcodeConflict.name} ». Voulez-vous ajouter de la quantité ?
                <input
                  aria-label="Quantité à ajouter"
                  min="1"
                  type="number"
                  value={barcodeQuantity}
                  onChange={(event) => setBarcodeQuantity(Math.max(1, Number(event.target.value)))}
                />
                <button
                  className="primary-action"
                  type="button"
                  onClick={async () => {
                    const conflictVariant = barcodeConflict.variants.find((variant) =>
                      variant.barcode === form.variants.find((item) => item.barcode)?.barcode,
                    )
                    if (!conflictVariant) return
                    const result = await window.magasin.products.update({
                      id: barcodeConflict.id,
                      name: barcodeConflict.name,
                      category: barcodeConflict.category,
                      brand: barcodeConflict.brand ?? undefined,
                      description: barcodeConflict.description ?? undefined,
                      active: barcodeConflict.active,
                      variants: barcodeConflict.variants.map((variant) => ({
                        id: variant.id,
                        size: variant.size,
                        color: variant.color,
                        barcode: variant.barcode ?? undefined,
                        costPrice: variant.costPrice ?? '0.00',
                        salePrice: variant.salePrice,
                        stockQty: variant.id === conflictVariant.id
                          ? variant.stockQty + barcodeQuantity
                          : variant.stockQty,
                        minStock: variant.minStock,
                      })),
                    })
                    if (result.success) {
                      setNotice(`Quantité ajoutée à « ${barcodeConflict.name} ».`)
                      setBarcodeConflict(null)
                      setReloadKey((key) => key + 1)
                    } else setError(result.message)
                  }}
                >
                  Ajouter la quantité
                </button>
              </div>
            )}

            <div className="form-actions">
              <button
                className="secondary-action"
                onClick={() => {
                  setShowForm(false)
                  setForm(initialProductForm())
                }}
                type="button"
              >
                Annuler
              </button>
              <button className="primary-action" disabled={submitting} type="submit">
                {submitting ? 'Enregistrement…' : 'Enregistrer le produit'}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="catalog-panel">
        <div className="catalog-toolbar">
          <label className="search-field">
            <span aria-hidden="true">⌕</span>
            <input
              aria-label="Rechercher un produit"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom, catégorie, marque, SKU ou code-barres…"
              value={query}
            />
          </label>
          {canManageProducts && (
            <label className="inactive-toggle">
              <input
                checked={includeInactive}
                onChange={(event) => setIncludeInactive(event.target.checked)}
                type="checkbox"
              />
              Afficher les produits désactivés
            </label>
          )}
        </div>

        {loading ? (
          <div className="catalog-empty">Chargement du catalogue…</div>
        ) : products.length === 0 ? (
          <div className="catalog-empty">
            <strong>{query ? 'Aucun résultat trouvé' : 'Le catalogue est vide'}</strong>
            <span>
              {query
                ? 'Essayez un autre nom, une catégorie, un SKU ou un code-barres.'
                : canManageProducts
                  ? 'Ajoutez votre premier produit pour commencer.'
                  : 'Aucun produit actif n’est encore disponible.'}
            </span>
            {query && canManageProducts && (
              <button
                className="primary-action"
                type="button"
                onClick={() => {
                  setForm({
                    ...initialProductForm(),
                    variants: [{ ...emptyVariant(), barcode: /^\d{4,}$/.test(query) ? query : '' }],
                  })
                  setShowForm(true)
                }}
              >
                Créer ce produit avec ce code
              </button>
            )}
          </div>
        ) : (
          <div className="product-table-wrap">
            <table className="product-table">
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Variantes</th>
                  <th>SKU / code-barres</th>
                  {canViewCosts && <th>Prix d’achat</th>}
                  <th>Prix de vente</th>
                  <th>Stock</th>
                  {canManageProducts && <th>Statut</th>}
                  {canManageProducts && <th>Étiquette</th>}
                </tr>
              </thead>
              <tbody>
                {products.flatMap((product) =>
                  product.variants.map((variant, variantIndex) => (
                    <tr className={!product.active ? 'inactive-product-row' : ''} key={variant.id}>
                      {variantIndex === 0 && (
                        <td className="product-name-cell" rowSpan={product.variants.length}>
                          <strong>{product.name}</strong>
                          <span>{product.category}{product.brand ? ` · ${product.brand}` : ''}</span>
                          {!product.active && <span className="inactive-label">Désactivé</span>}
                        </td>
                      )}
                      <td>{variant.size} · {variant.color}</td>
                      <td>
                        <span className="sku-label">{variant.sku}</span>
                        {variant.barcode && <span className="barcode-label">{variant.barcode}</span>}
                      </td>
                      {canViewCosts && (
                        <td>{variant.costPrice === null ? '—' : formatPrice(variant.costPrice)}</td>
                      )}
                      <td className="sale-price-cell">{formatPrice(variant.salePrice)}</td>
                      <td>
                        <span className={variant.stockQty <= variant.minStock ? 'low-stock' : ''}>
                          {variant.stockQty}
                        </span>
                        {variant.stockQty <= variant.minStock && (
                          <span className="stock-warning">Stock bas</span>
                        )}
                      </td>
                      {variantIndex === 0 && canManageProducts && (
                        <td rowSpan={product.variants.length}>
                          {role === 'ADMIN' && (
                            <>
                              <button
                                className="secondary-action"
                                onClick={() => openEdit(product)}
                                type="button"
                              >
                                Modifier
                              </button>
                              <button
                                className="secondary-action"
                                onClick={() => void generateExistingBarcodes(product)}
                                type="button"
                              >
                                Générer les codes manquants
                              </button>
                            </>
                          )}
                          <button
                            className="status-action"
                            onClick={() => void toggleActive(product)}
                            type="button"
                          >
                            {product.active ? 'Désactiver' : 'Réactiver'}
                          </button>
                        </td>
                      )}
                      {canManageProducts && (
                        <td>
                          <button
                            className="secondary-action product-label-action"
                            onClick={() => printProductLabel(product, variant)}
                            type="button"
                          >
                            Imprimer
                          </button>
                        </td>
                      )}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            {products.length === 500 && (
              <p className="catalog-limit">
                Les 500 produits les plus récents sont affichés. Affinez votre recherche pour trouver un autre produit.
              </p>
            )}
          </div>
        )}
      </section>
      {printLabel && (
        <section className="product-label-print-root">
          <strong className="product-label-name">{printLabel.productName}</strong>
          <span>{printLabel.variant.size} · {printLabel.variant.color}</span>
          <BarcodeSvg value={printLabel.variant.barcode || printLabel.variant.sku} />
          <strong>{formatPrice(printLabel.variant.salePrice)}</strong>
        </section>
      )}
    </main>
  )
}

export default ProductsPage
