import type { SaleView } from '../electron/main/sales'

type Props = {
  sale: SaleView
  isAdmin: boolean
  onClose: () => void
  onPrint?: () => void
  onCancel?: () => void
  onReturn?: () => void
}

const paymentLabels: Record<string, string> = {
  CASH: 'Espèces',
  BANK_TRANSFER: 'Carte / virement',
  CHECK: 'Chèque',
  OTHER: 'Autre',
}

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))} DA`
}

function toCents(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2) || '0')
}

function formatCents(value: bigint): string {
  const negative = value < 0n
  const absolute = negative ? -value : value
  const whole = new Intl.NumberFormat('fr-FR').format(absolute / 100n)
  const fraction = String(absolute % 100n).padStart(2, '0')
  return `${negative ? '−' : ''}${whole},${fraction} DA`
}

export default function SaleDetailModal({ sale, isAdmin, onClose, onPrint, onCancel, onReturn }: Props) {
  const profitCents = isAdmin && sale.items.every((item) => item.unitCost !== null)
    ? sale.items.reduce(
        (total, item) => item.unitCost === null
          ? total
          : total + toCents(item.lineTotal) - toCents(item.unitCost) * BigInt(item.quantity),
        0n,
      )
    : null

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="sale-detail-modal" role="dialog" aria-modal="true" aria-labelledby="sale-detail-title">
        <header className="sale-detail-header">
          <div>
            <span className="eyebrow">DÉTAIL DU PANIER</span>
            <h2 id="sale-detail-title">Ticket {sale.ticketNo}</h2>
          </div>
          <button className="text-button" type="button" onClick={onClose}>Fermer</button>
        </header>
        <div className="sale-detail-meta">
          <span><b>Date</b><br />{new Date(sale.createdAt).toLocaleString('fr-FR')}</span>
          <span><b>Vendeur</b><br />{sale.cashier}</span>
          <span><b>Client</b><br />{sale.customerName ?? '—'}</span>
          <span><b>Statut</b><br />{Number(sale.dueAmount) > 0 ? 'Crédit en cours' : sale.status === 'COMPLETED' ? 'Payée' : sale.status}</span>
        </div>
        <div className="sale-detail-table-wrap">
          <table className="product-table">
            <thead>
              <tr><th>Produit</th><th>Taille</th><th>Couleur</th><th>Qté</th><th>Prix unitaire</th><th>Remise</th><th>Total</th></tr>
            </thead>
            <tbody>
              {sale.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.productName}</td><td>{item.size}</td><td>{item.color}</td><td>{item.quantity}</td>
                  <td>{formatMoney(item.unitPrice)}</td><td>{formatMoney(item.discount)}</td><td>{formatMoney(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="sale-detail-totals">
          <span>Sous-total <b>{formatMoney(sale.subtotal)}</b></span>
          <span>Remises <b>{formatMoney(sale.discount)}</b></span>
          <span>Total <b>{formatMoney(sale.total)}</b></span>
          {sale.payments.map((payment) => (
            <span key={payment.id}>{paymentLabels[payment.method] ?? payment.method} <b>{formatMoney(payment.amount)}</b></span>
          ))}
          {Number(sale.dueAmount) > 0 && <span>Reste dû <b>{formatMoney(sale.dueAmount)}</b></span>}
          {profitCents !== null && <span>Bénéfice <b>{formatCents(profitCents)}</b></span>}
        </div>
        <footer className="sale-detail-actions">
          {onPrint && <button className="secondary-action" type="button" onClick={onPrint}>Réimprimer le ticket</button>}
          {isAdmin && onReturn && <button className="secondary-action" type="button" onClick={onReturn}>Faire un retour</button>}
          {isAdmin && onCancel && <button className="danger-action" type="button" onClick={onCancel}>Annuler la vente</button>}
        </footer>
      </section>
    </div>
  )
}
