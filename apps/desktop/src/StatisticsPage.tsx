import { useEffect, useState } from 'react'
import type { MonthlyStatisticsView } from '../electron/main/statistics'
import type { CashClosingDetail, CashClosingSummary } from '../electron/main/dashboard'
import SaleDetailModal from './SaleDetailModal'
import type { SaleView } from '../electron/main/sales'

function currentMonthKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))} DA`
}

function formatMonth(month: string): string {
  const [year, value] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })
    .format(new Date(year, value - 1, 1))
}

function trendPoints(
  values: MonthlyStatisticsView['dailyTrend'],
  key: 'revenue' | 'grossProfit',
): string {
  const numbers = values.map((entry) => Number(entry[key]))
  const minimum = Math.min(0, ...numbers)
  const maximum = Math.max(0, ...numbers)
  const range = maximum - minimum || 1
  return numbers
    .map((value, index) => {
      const x = values.length > 1 ? 20 + (index / (values.length - 1)) * 860 : 450
      const y = 165 - ((value - minimum) / range) * 125
      return `${x},${y}`
    })
    .join(' ')
}

function exportCsv(report: MonthlyStatisticsView) {
  const rows: (string | number)[][] = [
    ['Rapport magasin', formatMonth(report.month)],
    ['Indicateur', 'Valeur'],
    ['Chiffre d’affaires net', report.current.revenue],
    ['Bénéfice', report.current.grossProfit],
    ['Dépenses enregistrées', report.current.expenses],
    ['Achats fournisseurs', report.current.purchaseTotal],
    ['Nombre de ventes', report.current.saleCount],
    ['Articles vendus nets', report.current.itemsSold],
    [],
    ['Tendance journalière', 'Date', 'Chiffre d’affaires net', 'Bénéfice', 'Tickets', 'Articles nets'],
    ...report.dailyTrend.map((day) => [
      'Jour',
      day.date,
      day.revenue,
      day.grossProfit,
      day.saleCount,
      day.itemsSold,
    ]),
    [],
    ['Catégories', 'Catégorie', 'Articles nets', 'Ventes nettes', 'Bénéfice'],
    ...report.categories.map((category) => [
      'Catégorie',
      category.name,
      category.quantity,
      category.revenue,
      category.grossProfit,
    ]),
    [],
    ['Produits', 'Produit', 'Articles nets', 'Ventes nettes', 'Bénéfice'],
    ...report.topProducts.map((product) => [
      'Produit vendu',
      product.name,
      product.quantity,
      product.revenue,
      product.grossProfit,
    ]),
    ...report.mostProfitableProducts.map((product) => [
      'Produit rentable',
      product.name,
      product.quantity,
      product.revenue,
      product.grossProfit,
    ]),
    [],
    ['Vendeurs', 'Vendeur', 'Ventes', 'Montant des tickets'],
    ...report.sellers.map((seller) => ['Vendeur', seller.name, seller.sales, seller.revenue]),
    [],
    ['Heures de pointe', 'Heure', 'Ventes'],
    ...report.peakHours.map((item) => ['Heure', `${String(item.hour).padStart(2, '0')} h`, item.sales]),
    [],
    ['Jours de pointe', 'Jour', 'Ventes'],
    ...report.peakDays.map((item) => ['Jour', item.day, item.sales]),
    [],
    ['Stock', 'Valeur au coût', 'Valeur au prix de vente', 'Marge potentielle'],
    ['Valeur totale', report.stock.costValue, report.stock.saleValue, report.stock.potentialMargin],
  ]
  const csv = rows
    .map((row) =>
      row
        .map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`)
        .join(';'),
    )
    .join('\r\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `rapport-magasin-${report.month}.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function StatisticsPage() {
  const [month, setMonth] = useState(currentMonthKey)
  const [report, setReport] = useState<MonthlyStatisticsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [closings, setClosings] = useState<CashClosingSummary[]>([])
  const [closingDetail, setClosingDetail] = useState<CashClosingDetail | null>(null)
  const [detailSale, setDetailSale] = useState<SaleView | null>(null)

  useEffect(() => {
    let active = true
    window.magasin.statistics.monthly(month)
      .then((result) => {
        if (!active) return
        if (result.success) setReport(result.data)
        else {
          setReport(null)
          setError(result.message)
        }
      })
      .catch(() => {
        if (active) {
          setReport(null)
          setError('Impossible de charger les statistiques locales.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [month])

  useEffect(() => {
    const [year, value] = month.split('-').map(Number)
    const from = `${month}-01`
    const last = new Date(year, value, 0).getDate()
    const to = `${month}-${String(last).padStart(2, '0')}`
    void window.magasin.dashboard.closings({ from, to }).then((result) => {
      if (result.success) setClosings(result.data)
      else setError(result.message)
    })
  }, [month])

  function handleMonthChange(value: string) {
    setMonth(value)
    setLoading(true)
    setError('')
  }

  return (
    <section className="statistics-page">
      <header className="statistics-header">
        <div>
          <span className="eyebrow">ANALYSE DU MAGASIN</span>
          <h1>Statistiques mensuelles</h1>
          <p>Consultez les indicateurs et les performances du mois sélectionné.</p>
        </div>
        <div className="statistics-actions">
          <label className="statistics-month">
            Mois
            <input
              aria-label="Mois à analyser"
              onChange={(event) => handleMonthChange(event.target.value)}
              type="month"
              value={month}
            />
          </label>
          <button
            className="text-button"
            disabled={!report}
            onClick={() => report && exportCsv(report)}
            type="button"
          >
            Exporter CSV (Excel)
          </button>
          <button className="text-button" disabled={!report} onClick={() => window.print()} type="button">
            Imprimer / PDF
          </button>
        </div>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}
      {loading ? (
        <p className="statistics-empty">Calcul des statistiques…</p>
      ) : report ? (
        <>
          <p className="statistics-period">
            Rapport du mois de {formatMonth(report.month)}
          </p>
          <div className="statistics-kpis">
            <article className="statistics-kpi">
              <span>Chiffre d’affaires net</span>
              <strong>{formatMoney(report.current.revenue)}</strong>
              <small>Total du mois sélectionné</small>
            </article>
            <article className="statistics-kpi statistics-kpi-profit">
              <span>Bénéfice</span>
              <strong>{formatMoney(report.current.grossProfit)}</strong>
              <small>Prix de vente moins coût d’achat des produits vendus</small>
            </article>
            <article className="statistics-kpi">
              <span>Ventes</span>
              <strong>{report.current.saleCount}</strong>
              <small>Tickets enregistrés ce mois</small>
            </article>
            <article className="statistics-kpi">
              <span>Articles vendus nets</span>
              <strong>{report.current.itemsSold}</strong>
              <small>Après déduction des retours</small>
            </article>
            <article className="statistics-kpi">
              <span>Dépenses enregistrées</span>
              <strong>{formatMoney(report.current.expenses)}</strong>
              <small>Charges saisies dans le journal</small>
            </article>
            <article className="statistics-kpi">
              <span>Achats fournisseurs</span>
              <strong>{formatMoney(report.current.purchaseTotal)}</strong>
              <small>Total des bons enregistrés pour ce mois</small>
            </article>
          </div>

          <div className="statistics-charts">
            <section className="statistics-panel statistics-trend-panel">
              <div className="section-heading">
                <div>
                  <h2>Ventes et bénéfices par jour</h2>
                  <p>Les retours diminuent les valeurs au jour où ils sont enregistrés.</p>
                </div>
              </div>
              <div className="statistics-legend">
                <span><i className="statistics-legend-revenue" /> Chiffre d’affaires net</span>
                <span><i className="statistics-legend-profit" /> Bénéfice</span>
              </div>
              <svg
                aria-label="Courbe journalière de la recette et du bénéfice"
                className="statistics-line-chart"
                role="img"
                viewBox="0 0 900 190"
              >
                <line x1="20" x2="880" y1="165" y2="165" />
                <polyline points={trendPoints(report.dailyTrend, 'revenue')} />
                <polyline className="statistics-profit-line" points={trendPoints(report.dailyTrend, 'grossProfit')} />
              </svg>
              <div className="statistics-chart-labels">
                <span>1</span>
                <span>{report.dailyTrend.length}</span>
              </div>
            </section>

            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Clôtures de caisse</h2><p>Historique mensuel des fonds et écarts.</p></div></div>
              {closings.length ? (
                <div className="product-table-wrap">
                  <table className="product-table">
                    <thead><tr><th>Date</th><th>Utilisateur</th><th>Fonds</th><th>Attendu</th><th>Compté</th><th>Écart</th><th>Recette</th><th>Bénéfice</th></tr></thead>
                    <tbody>
                      {closings.map((closing) => (
                        <tr
                          className="clickable-table-row"
                          key={closing.id}
                          onClick={async () => {
                            const result = await window.magasin.dashboard.closingDetail(closing.id)
                            if (result.success) setClosingDetail(result.data)
                            else setError(result.message)
                          }}
                        >
                          <td>{closing.date}</td><td>{closing.cashier}</td><td>{formatMoney(closing.opening)}</td>
                          <td>{formatMoney(closing.expected)}</td><td>{formatMoney(closing.counted)}</td>
                          <td className={Number(closing.difference) < 0 ? 'dashboard-negative' : Number(closing.difference) > 0 ? 'dashboard-positive' : ''}>{formatMoney(closing.difference)}</td>
                          <td>{formatMoney(closing.revenue)}</td><td>{formatMoney(closing.grossProfit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="statistics-empty">Aucune clôture pour ce mois.</p>}
            </section>
          </div>

          <div className="statistics-detail-heading">
            <h2>Analyse des ventes et du stock</h2>
            <p>Consultez les catégories, produits, vendeurs et niveaux de stock du mois.</p>
          </div>
          <div className="statistics-panels">
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Ventes par catégorie</h2><p>Quantités et marges après retours.</p></div></div>
              {report.categories.length ? report.categories.map((item) => (
                <div className="statistics-list-row" key={item.name}>
                  <span>{item.name}<small>{item.quantity} article(s)</small></span>
                  <strong>{formatMoney(item.revenue)}</strong>
                </div>
              )) : <p className="statistics-empty">Aucune vente ce mois.</p>}
            </section>
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Produits les plus vendus</h2><p>Top 10 par nombre d’articles net.</p></div></div>
              {report.topProducts.length ? report.topProducts.map((item) => (
                <div className="statistics-list-row" key={item.id}>
                  <span>{item.name}<small>{item.quantity} article(s)</small></span>
                  <strong>{formatMoney(item.revenue)}</strong>
                </div>
              )) : <p className="statistics-empty">Aucune vente ce mois.</p>}
            </section>
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Produits les plus rentables</h2><p>Top 10 par bénéfice brut net des retours.</p></div></div>
              {report.mostProfitableProducts.length ? report.mostProfitableProducts.map((item) => (
                <div className="statistics-list-row" key={item.id}>
                  <span>{item.name}<small>{item.quantity} article(s)</small></span>
                  <strong>{formatMoney(item.grossProfit)}</strong>
                </div>
              )) : <p className="statistics-empty">Aucune vente ce mois.</p>}
            </section>
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Ventes par vendeur</h2><p>Tickets du mois, remboursements déduits.</p></div></div>
              {report.sellers.length ? report.sellers.map((item) => (
                <div className="statistics-list-row" key={item.id}>
                  <span>{item.name}<small>{item.sales} vente(s)</small></span>
                  <strong>{formatMoney(item.revenue)}</strong>
                </div>
              )) : <p className="statistics-empty">Aucune vente ce mois.</p>}
            </section>
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Heures et jours de pointe</h2><p>Tickets créés pendant le mois.</p></div></div>
              {report.peakHours.slice(0, 5).map((item) => (
                <div className="statistics-list-row" key={`hour-${item.hour}`}>
                  <span>{String(item.hour).padStart(2, '0')} h</span>
                  <strong>{item.sales} vente(s)</strong>
                </div>
              ))}
              {report.peakDays.slice(0, 3).map((item) => (
                <div className="statistics-list-row" key={`day-${item.day}`}>
                  <span>{item.day}</span>
                  <strong>{item.sales} vente(s)</strong>
                </div>
              ))}
              {!report.peakHours.length && <p className="statistics-empty">Aucune vente ce mois.</p>}
            </section>
            <section className="statistics-panel">
              <div className="section-heading"><div><h2>Valeur actuelle du stock</h2><p>Valorisation des variantes actuellement actives.</p></div></div>
              <div className="statistics-list-row"><span>Au coût d’achat</span><strong>{formatMoney(report.stock.costValue)}</strong></div>
              <div className="statistics-list-row"><span>Au prix de vente</span><strong>{formatMoney(report.stock.saleValue)}</strong></div>
              <div className="statistics-list-row"><span>Marge potentielle</span><strong>{formatMoney(report.stock.potentialMargin)}</strong></div>
            </section>
          </div>
        </>
      ) : null}
      {closingDetail && (
        <div className="modal-backdrop" role="presentation">
          <section className="sale-detail-modal" role="dialog" aria-modal="true">
            <header className="sale-detail-header">
              <div><span className="eyebrow">CLÔTURE DE CAISSE</span><h2>{closingDetail.date}</h2></div>
              <button className="text-button" type="button" onClick={() => setClosingDetail(null)}>Fermer</button>
            </header>
            <div className="sale-detail-totals">
              <span>Fonds d’ouverture <b>{formatMoney(closingDetail.opening)}</b></span>
              <span>Encaissements espèces <b>{formatMoney(closingDetail.cashSales)}</b></span>
              <span>Remboursements espèces <b>{formatMoney(closingDetail.refundsCash)}</b></span>
              <span>Dépenses espèces <b>{formatMoney(closingDetail.cashExpenses)}</b></span>
              <span>Versements de crédits espèces <b>{formatMoney(closingDetail.creditCollectionsCash)}</b></span>
              <span>Espèces attendues <b>{formatMoney(closingDetail.expected)}</b></span>
              <span>Espèces comptées <b>{formatMoney(closingDetail.counted)}</b></span>
              <span>Écart <b>{formatMoney(closingDetail.difference)}</b></span>
              {closingDetail.note && <span>Note <b>{closingDetail.note}</b></span>}
              <span>Nombre de ventes <b>{closingDetail.saleCount}</b></span>
            </div>
            <table className="product-table">
              <thead><tr><th>Ticket</th><th>Heure</th><th>Vendeur</th><th>Total</th></tr></thead>
              <tbody>
                {closingDetail.sales.map((sale) => (
                  <tr
                    className="clickable-table-row"
                    key={sale.id}
                    onClick={async () => {
                      const result = await window.magasin.sales.detail(sale.id)
                      if (result.success && result.data) setDetailSale(result.data)
                      else setError(result.success ? 'Cette vente est introuvable.' : result.message)
                    }}
                  >
                    <td>{sale.ticketNo}</td><td>{new Date(sale.createdAt).toLocaleTimeString('fr-FR')}</td><td>{sale.cashier}</td><td>{formatMoney(sale.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <footer className="sale-detail-actions">
              <button className="secondary-action" type="button" onClick={() => window.print()}>Exporter en PDF</button>
            </footer>
          </section>
        </div>
      )}
      {detailSale && (
        <SaleDetailModal isAdmin onClose={() => setDetailSale(null)} onPrint={() => window.print()} sale={detailSale} />
      )}
    </section>
  )
}

export default StatisticsPage
