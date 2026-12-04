import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { CashClosingView, DailyDashboardView } from '../electron/main/dashboard'

function localDateKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))} DA`
}

function toCents(value: string): bigint | null {
  if (!/^\d{1,10}(\.\d{0,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

function formatCents(value: bigint): string {
  const whole = value / 100n
  const fraction = String(value % 100n).padStart(2, '0')
  return `${whole}.${fraction}`
}

function ClosingDetails({ closing }: { closing: CashClosingView }) {
  return (
    <div className="dashboard-closing-result">
      <div>
        <span>Fond de caisse</span>
        <strong>{formatMoney(closing.opening)}</strong>
      </div>
      <div>
        <span>Espèces attendues</span>
        <strong>{formatMoney(closing.expected)}</strong>
      </div>
      <div>
        <span>Espèces comptées</span>
        <strong>{formatMoney(closing.counted)}</strong>
      </div>
      <div>
        <span>Écart</span>
        <strong className={Number(closing.difference) < 0 ? 'dashboard-negative' : ''}>
          {formatMoney(closing.difference)}
        </strong>
      </div>
      <p>
        Clôturée par {closing.cashier} · {new Date(closing.createdAt).toLocaleString('fr-FR')}
      </p>
      <button className="text-button dashboard-print-button" onClick={() => window.print()} type="button">
        Imprimer / enregistrer en PDF
      </button>
    </div>
  )
}

function DashboardPage({ isAdmin }: { isAdmin: boolean }) {
  const [date, setDate] = useState(localDateKey)
  const [summary, setSummary] = useState<DailyDashboardView | null>(null)
  const [counted, setCounted] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    window.magasin.dashboard.daily(date)
      .then((result) => {
        if (!active) return
        if (result.success) setSummary(result.data)
        else {
          setSummary(null)
          setError(result.message)
        }
      })
      .catch(() => {
        if (active) {
          setSummary(null)
          setError('Impossible de charger le tableau de bord local.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [date])

  function handleDateChange(value: string) {
    setDate(value)
    setLoading(true)
    setError('')
    setNotice('')
  }

  const openingCents = summary?.opening ? toCents(summary.opening.amount) : null
  const cashSalesCents = summary ? toCents(summary.cashSales) : null
  const cashRefundsCents = summary ? toCents(summary.cashRefunds) : null
  const cashOutflowsCents = summary ? toCents(summary.cashOtherOutflows) : null
  const expectedPreview =
    openingCents !== null &&
    cashSalesCents !== null &&
    cashRefundsCents !== null &&
    cashOutflowsCents !== null
      ? formatMoney(
          formatCents(
            openingCents +
              cashSalesCents -
              cashRefundsCents -
              cashOutflowsCents,
          ),
        )
      : null
  const expectedCashAmount = summary?.closing
    ? formatMoney(summary.closing.expected)
    : expectedPreview

  async function handleCloseCash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!summary?.isToday) return
    setError('')
    setNotice('')
    setSubmitting(true)
    try {
      const result = await window.magasin.dashboard.closeCash({ date, counted })
      if (result.success) {
        setSummary({ ...summary, closing: result.data })
        setNotice('La caisse a été clôturée et enregistrée.')
      } else {
        setError(result.message)
      }
    } catch {
      setError('Impossible d’enregistrer la clôture dans la base locale.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="dashboard-page">
      <header className="dashboard-header">
        <div>
          <span className="eyebrow">ACTIVITÉ DU MAGASIN</span>
          <h1>Tableau de bord</h1>
          <p>Consultez les recettes et l’activité de la journée sélectionnée.</p>
        </div>
        <label className="dashboard-date">
          Journée
          <input
            aria-label="Journée à consulter"
            onChange={(event) => handleDateChange(event.target.value)}
            type="date"
            value={date}
          />
        </label>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="success-message" role="status">{notice}</p>}
      {loading ? (
        <p className="dashboard-empty">Chargement des données…</p>
      ) : summary ? (
        <>
          <div className="dashboard-metrics">
            <article className="dashboard-metric">
              <span>Fonds de caisse du jour</span>
              <strong>{summary.opening ? formatMoney(summary.opening.amount) : 'Non saisi'}</strong>
              <small>
                {summary.opening
                  ? `${summary.opening.cashier} · ${new Date(summary.opening.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                  : 'Saisissez l’ouverture depuis la fenêtre Caisse'}
              </small>
            </article>
            <article className="dashboard-metric">
              <span>Recette nette</span>
              <strong>{formatMoney(summary.revenue)}</strong>
              <small>Encaissements moins remboursements</small>
            </article>
            {summary.grossProfit !== null && (
              <article className="dashboard-metric dashboard-profit">
                <span>Bénéfice</span>
                <strong>{formatMoney(summary.grossProfit)}</strong>
                <small>Prix de vente moins coût d’achat des produits vendus</small>
              </article>
            )}
            <article className="dashboard-metric">
              <span>Ventes</span>
              <strong>{summary.saleCount}</strong>
              <small>Tickets enregistrés</small>
            </article>
            <article className="dashboard-metric">
              <span>Articles nets</span>
              <strong>{summary.itemsSold}</strong>
              <small>Après déduction des retours</small>
            </article>
            <article className="dashboard-metric">
              <span>Crédits accordés</span>
              <strong>{formatMoney(summary.creditGranted)}</strong>
              <small>Montants laissés dus à la vente</small>
            </article>
          </div>

          <div className="dashboard-lower-grid">
            <section className="dashboard-panel dashboard-expected-cash-panel">
              <div className="section-heading">
                <div>
                  <h2>Espèces attendues {summary.isToday ? 'aujourd’hui' : `le ${new Date(`${date}T00:00:00`).toLocaleDateString('fr-FR')}`}</h2>
                  <p>Montant théorique actuellement dans la caisse.</p>
                </div>
              </div>
              <strong className="dashboard-expected-cash-amount">{expectedCashAmount ?? '—'}</strong>
              <p className="dashboard-expected-cash-formula">
                Fonds d’ouverture + encaissements en espèces − remboursements − sorties en espèces.
              </p>
              {expectedCashAmount === null && (
                <p className="dashboard-empty">Le fonds de caisse d’ouverture n’est pas encore saisi.</p>
              )}
            </section>

            <section className="dashboard-panel dashboard-closing-panel">
              <div className="section-heading">
                <div>
                  <h2>Clôture de caisse</h2>
                  <p>Calcul des entrées et sorties d’espèces de la journée.</p>
                </div>
              </div>
              {summary.closing ? (
                <ClosingDetails closing={summary.closing} />
              ) : summary.isToday ? (
                <form className="dashboard-closing-form" onSubmit={handleCloseCash}>
                  <div className="dashboard-cash-flow">
                    <span>Entrées espèces : <strong>{formatMoney(summary.cashSales)}</strong></span>
                    <span>Remboursements espèces : <strong>− {formatMoney(summary.cashRefunds)}</strong></span>
                    {isAdmin ? (
                      <>
                        <span>Paiements fournisseurs espèces : <strong>− {formatMoney(summary.supplierCashPayments)}</strong></span>
                        <span>Avances employé espèces : <strong>− {formatMoney(summary.employeeCashAdvances)}</strong></span>
                        <span>Salaires payés en espèces : <strong>− {formatMoney(summary.employeeSalaryPayments)}</strong></span>
                        <span>Dépenses payées en espèces : <strong>− {formatMoney(summary.cashExpenses)}</strong></span>
                      </>
                    ) : (
                      <span>Autres sorties espèces : <strong>− {formatMoney(summary.cashOtherOutflows)}</strong></span>
                    )}
                    {expectedPreview && <span className="dashboard-expected">Espèces attendues : <strong>{expectedPreview}</strong></span>}
                  </div>
                  <label>
                    Espèces comptées
                    <input
                      inputMode="decimal"
                      onChange={(event) => setCounted(event.target.value)}
                      pattern="\d{1,10}(\.\d{1,2})?"
                      required
                      value={counted}
                    />
                  </label>
                  <button className="submit-button" disabled={submitting} type="submit">
                    {submitting ? 'Enregistrement…' : 'Clôturer la caisse'}
                  </button>
                </form>
              ) : (
                <p className="dashboard-empty">
                  Aucune clôture enregistrée pour cette date. Seule la journée en cours peut être clôturée.
                </p>
              )}
              <p className="dashboard-cash-note">
                La clôture est définitive. Les opérations de vente et les paiements en espèces sont bloqués après validation.
              </p>
            </section>
          </div>
        </>
      ) : null}
    </section>
  )
}

export default DashboardPage
