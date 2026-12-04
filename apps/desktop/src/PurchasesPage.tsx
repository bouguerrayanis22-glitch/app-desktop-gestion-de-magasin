import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { PurchaseView, SimplePurchaseInput } from '../electron/main/purchases'
import type { UserRole } from '../electron/main/auth'

type Props = { role: UserRole }

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))} DA`
}

function todayKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export default function PurchasesPage({ role }: Props) {
  const [purchases, setPurchases] = useState<PurchaseView[]>([])
  const [supplierName, setSupplierName] = useState('')
  const [total, setTotal] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(todayKey)
  const [notes, setNotes] = useState('')
  const [photoPath, setPhotoPath] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [editing, setEditing] = useState<PurchaseView | null>(null)
  const [viewer, setViewer] = useState<{ url: string; isPdf: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [openingPhoto, setOpeningPhoto] = useState(false)

  async function load() {
    setLoading(true)
    const result = await window.magasin.purchases.list()
    if (result.success) setPurchases(result.data)
    else setError(result.message)
    setLoading(false)
  }

  useEffect(() => {
    void load()
  }, [])

  const filtered = useMemo(() => purchases.filter((purchase) => {
    const date = purchase.purchaseDate ?? purchase.createdAt.slice(0, 10)
    return (!supplierFilter || purchase.supplierName.toLocaleLowerCase('fr').includes(supplierFilter.toLocaleLowerCase('fr')))
      && (!from || date >= from)
      && (!to || date <= to)
  }), [purchases, supplierFilter, from, to])

  const periodTotal = filtered.reduce((sum, purchase) => sum + Number(purchase.total), 0)
  const suppliers = [...new Set(purchases.map((purchase) => purchase.supplierName))]

  async function choosePhoto() {
    const result = await window.magasin.purchases.choosePhoto()
    if (!result.success) {
      setError(result.message)
    } else if (result.data.path) {
      setPhotoPath(result.data.path)
      setPreviewUrl(result.data.previewUrl)
    }
  }

  function resetForm() {
    setEditing(null)
    setSupplierName('')
    setTotal('')
    setPurchaseDate(todayKey())
    setNotes('')
    setPhotoPath('')
    setPreviewUrl('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setNotice('')
    const input: SimplePurchaseInput = {
      supplierName,
      total,
      purchaseDate,
      notes: notes || undefined,
      photoPath: photoPath || undefined,
    }
    const result = editing
      ? await window.magasin.purchases.updateSimple(editing.id, input)
      : await window.magasin.purchases.createSimple(input)
    setSubmitting(false)
    if (!result.success) {
      setError(result.message)
      return
    }
    resetForm()
    setNotice(editing ? 'Achat modifié.' : 'Achat enregistré sans modifier le stock.')
    await load()
  }

  function editPurchase(purchase: PurchaseView) {
    setEditing(purchase)
    setSupplierName(purchase.supplierName)
    setTotal(purchase.total)
    setPurchaseDate(purchase.purchaseDate ?? purchase.createdAt.slice(0, 10))
    setNotes(purchase.notes ?? '')
    setPhotoPath(purchase.photoPath ?? '')
    setPreviewUrl('')
    if (purchase.photoPath) void openPurchasePhoto(purchase.id, true)
  }

  async function openPurchasePhoto(purchaseId: number, asPreview = false) {
    setOpeningPhoto(true)
    setError('')
    const result = await window.magasin.purchases.readPhoto(purchaseId)
    setOpeningPhoto(false)
    if (!result.success) {
      setError(result.message)
      return
    }
    if (asPreview) setPreviewUrl(result.data.dataUrl)
    else {
      const purchase = purchases.find((item) => item.id === purchaseId)
      setViewer({
        url: result.data.dataUrl,
        isPdf: purchase?.photoPath?.toLowerCase().endsWith('.pdf') ?? false,
      })
    }
  }

  async function deletePurchase(purchase: PurchaseView) {
    if (!window.confirm(`Supprimer l’achat du ${purchase.purchaseDate ?? purchase.createdAt.slice(0, 10)} ?`)) return
    const result = await window.magasin.purchases.deleteSimple(purchase.id)
    if (result.success) {
      setNotice('Achat supprimé.')
      await load()
    } else setError(result.message)
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <div><span className="eyebrow">ACHATS</span><h1>Achats fournisseurs</h1><p>Enregistrement comptable sans effet sur le stock.</p></div>
      </header>
      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="success-message" role="status">{notice}</p>}
      <section className="dashboard-panel">
        <div className="section-heading purchase-form-heading">
          <div>
            <h2>{editing ? 'Modifier l’achat' : 'Enregistrer un achat'}</h2>
            <p>Le justificatif est conservé avec l’achat. Cet enregistrement ne modifie pas le stock.</p>
          </div>
          {editing && <span className="purchase-status">Modification</span>}
        </div>
        <form className="purchase-entry-form" onSubmit={submit}>
          <div className="purchase-form-fields">
            <label>Fournisseur
              <input list="supplier-list" required value={supplierName} onChange={(event) => setSupplierName(event.target.value)} placeholder="Nom du fournisseur" />
              <datalist id="supplier-list">
                {suppliers.map((supplier) => <option key={supplier} value={supplier} />)}
              </datalist>
            </label>
            <label>Total de l’achat (DA)
              <input required inputMode="decimal" pattern="\d{1,10}(\.\d{1,2})?" value={total} onChange={(event) => setTotal(event.target.value)} placeholder="0,00" />
            </label>
            <label>Date de l’achat
              <input type="date" required value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} />
            </label>
            <label className="purchase-notes-field">Note facultative
              <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ajouter une précision…" />
            </label>
          </div>
          <div className="purchase-photo-field">
            <span className="purchase-photo-label">Bon d’achat</span>
            {previewUrl ? (
              <button
                className="purchase-photo-preview-button"
                type="button"
                onClick={() => setViewer({ url: previewUrl, isPdf: (photoPath || '').toLowerCase().endsWith('.pdf') })}
                aria-label="Agrandir le bon d’achat"
              >
                {(photoPath || '').toLowerCase().endsWith('.pdf')
                  ? <span className="purchase-pdf-preview">PDF<span>Cliquer pour consulter</span></span>
                  : <img className="purchase-photo-preview" alt="Aperçu du bon d’achat" src={previewUrl} />}
              </button>
            ) : (
              <div className="purchase-photo-empty">
                <span aria-hidden="true">＋</span>
                <strong>Aucun justificatif ajouté</strong>
                <small>Image ou PDF</small>
              </div>
            )}
            <button className="secondary-action" type="button" onClick={() => void choosePhoto()}>
              {previewUrl ? 'Remplacer le justificatif' : 'Ajouter une photo ou un PDF'}
            </button>
          </div>
          <div className="purchase-form-actions">
            {editing && <button className="secondary-action" type="button" onClick={resetForm}>Annuler</button>}
            <button className="submit-button" disabled={submitting} type="submit">{submitting ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </form>
      </section>
      <section className="dashboard-panel">
        <div className="section-heading"><div><h2>Historique des achats</h2><p>Total de la période : {formatMoney(periodTotal.toFixed(2))}</p></div></div>
        <div className="catalog-toolbar">
          <label className="search-field"><input placeholder="Filtrer par fournisseur" value={supplierFilter} onChange={(event) => setSupplierFilter(event.target.value)} /></label>
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
        {loading ? <p>Chargement…</p> : (
          <table className="product-table">
            <thead><tr><th>Date</th><th>Fournisseur</th><th>Total</th><th>Bon</th>{role === 'ADMIN' && <th>Actions</th>}</tr></thead>
            <tbody>
              {filtered.map((purchase) => (
                <tr key={purchase.id}>
                  <td>{purchase.purchaseDate ?? purchase.createdAt.slice(0, 10)}</td>
                  <td>{purchase.supplierName}</td>
                  <td>{formatMoney(purchase.total)}</td>
                  <td>
                    {purchase.photoPath ? (
                      <button
                        className="purchase-history-photo"
                        type="button"
                        onClick={() => void openPurchasePhoto(purchase.id)}
                        aria-label={`Afficher le bon d’achat de ${purchase.supplierName}`}
                        disabled={openingPhoto}
                      >
                        {purchase.photoPath.toLowerCase().endsWith('.pdf')
                          ? <span className="purchase-pdf-thumbnail">PDF</span>
                          : <span className="purchase-image-thumbnail" aria-hidden="true">IMG</span>}
                        <span>Voir</span>
                      </button>
                    ) : '—'}
                  </td>
                  {role === 'ADMIN' && (
                    <td>
                      {purchase.items.length === 0 && (
                        <>
                          <button className="secondary-action" type="button" onClick={() => editPurchase(purchase)}>Modifier</button>
                          <button className="danger-action" type="button" onClick={() => void deletePurchase(purchase)}>Supprimer</button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {viewer && (
        <div className="modal-backdrop purchase-photo-backdrop" role="presentation" onClick={() => setViewer(null)}>
          <section className="purchase-photo-modal" role="dialog" aria-modal="true" aria-label="Justificatif d’achat" onClick={(event) => event.stopPropagation()}>
            <div className="purchase-photo-modal-header">
              <h2>Justificatif d’achat</h2>
              <button className="secondary-action" type="button" onClick={() => setViewer(null)}>Fermer</button>
            </div>
            {viewer.isPdf
              ? <iframe title="Bon d’achat" src={viewer.url} />
              : <img className="purchase-photo-viewer" alt="Bon d’achat" src={viewer.url} />}
          </section>
        </div>
      )}
    </main>
  )
}
