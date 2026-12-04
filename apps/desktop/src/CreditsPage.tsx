import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import type { SaleView } from '../electron/main/sales'
import SaleDetailModal from './SaleDetailModal'

function formatMoney(value: string) {
  const [whole, fraction = '00'] = value.split('.')
  return `${new Intl.NumberFormat('fr-FR').format(Number(whole))},${fraction} DA`
}

export default function CreditsPage() {
  const [sales, setSales] = useState<SaleView[]>([])
  const [selected, setSelected] = useState<SaleView | null>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'CHECK' | 'OTHER'>('CASH')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [detailSale, setDetailSale] = useState<SaleView | null>(null)

  async function load() {
    const result = await window.magasin.sales.list()
    if (result.success) setSales(result.data)
    else setError(result.message)
  }

  useEffect(() => {
    void load()
  }, [])

  const credits = useMemo(
    () => sales.filter((sale) => Number(sale.dueAmount) > 0),
    [sales],
  )
  const totalDue = credits.reduce((total, sale) => total + Number(sale.dueAmount), 0)

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    setError('')
    const result = await window.magasin.sales.payCustomerDebt({
      saleId: selected.id,
      amount,
      method,
    })
    if (result.success) {
      setNotice('Versement enregistré.')
      setSelected(null)
      setAmount('')
      await load()
    } else setError(result.message)
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <div>
          <span className="eyebrow">GESTION ADMINISTRATIVE</span>
          <h1>Crédits clients</h1>
          <p>Suivi des soldes et versements.</p>
        </div>
      </header>
      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="success-message" role="status">{notice}</p>}
      <div className="dashboard-metrics">
        <article className="dashboard-metric">
          <span>Total des crédits en cours</span>
          <strong>{formatMoney(totalDue.toFixed(2))}</strong>
        </article>
        <article className="dashboard-metric">
          <span>Nombre de ventes à crédit</span>
          <strong>{credits.length}</strong>
        </article>
      </div>
      <section className="dashboard-panel">
        <table className="product-table">
          <thead>
            <tr><th>Ticket</th><th>Client</th><th>Date</th><th>Solde dû</th><th>Action</th></tr>
          </thead>
          <tbody>
            {credits.map((sale) => (
              <tr
                className="clickable-table-row"
                key={sale.id}
                onClick={async () => {
                  const result = await window.magasin.sales.detail(sale.id)
                  if (result.success && result.data) setDetailSale(result.data)
                  else setError(result.success ? 'Cette vente est introuvable.' : result.message)
                }}
              >
                <td>{sale.ticketNo}</td>
                <td>{sale.customerName ?? 'Client inconnu'}</td>
                <td>{new Date(sale.createdAt).toLocaleDateString('fr-FR')}</td>
                <td>
                  {formatMoney(sale.dueAmount)}
                  <small className="sale-due-label">
                    {sale.dueAmount === sale.total ? 'Crédit non réglé' : 'Crédit partiellement réglé'}
                  </small>
                </td>
                <td>
                  <button
                    className="secondary-action"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation()
                      setSelected(sale)
                      setAmount(sale.dueAmount)
                    }}
                  >
                    Enregistrer un versement
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {selected && (
        <div className="modal-backdrop">
          <section className="cash-opening-modal" role="dialog" aria-modal="true">
            <h2>Versement pour {selected.ticketNo}</h2>
            <p>
              Solde actuel : <strong>{formatMoney(selected.dueAmount)}</strong>. Le montant reçu sera compté dans la recette du jour du paiement.
            </p>
            <form onSubmit={pay}>
              <label>Montant
                <input max={selected.dueAmount} min="0.01" required step="0.01" type="number" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <label>Mode
                <select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
                  <option value="CASH">Espèces</option>
                  <option value="BANK_TRANSFER">Carte / virement</option>
                  <option value="CHECK">Chèque</option>
                  <option value="OTHER">Autre</option>
                </select>
              </label>
              <button className="submit-button" type="submit">Enregistrer</button>
              <button className="secondary-action" type="button" onClick={() => setSelected(null)}>Annuler</button>
            </form>
          </section>
        </div>
      )}
      {detailSale && (
        <SaleDetailModal
          isAdmin
          onClose={() => setDetailSale(null)}
          onPrint={() => window.print()}
          sale={detailSale}
        />
      )}
    </main>
  )
}
