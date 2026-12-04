import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type {
  ContactInput,
  CustomerHistoryView,
  CustomerView,
  SupplierHistoryView,
  SupplierView,
} from '../electron/main/parties'

type ContactType = 'customers' | 'suppliers'
type ContactForm = { name: string; phone: string; address: string }

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))} DA`
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  )
}

function emptyForm(): ContactForm {
  return { name: '', phone: '', address: '' }
}

function ContactsPage() {
  const [type, setType] = useState<ContactType>('customers')
  const [customers, setCustomers] = useState<CustomerView[]>([])
  const [suppliers, setSuppliers] = useState<SupplierView[]>([])
  const [customerHistory, setCustomerHistory] = useState<CustomerHistoryView | null>(null)
  const [supplierHistory, setSupplierHistory] = useState<SupplierHistoryView | null>(null)
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<ContactForm>(emptyForm)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const contacts = type === 'customers' ? customers : suppliers
  const filteredContacts = contacts.filter((contact) =>
    `${contact.name} ${contact.phone ?? ''} ${contact.address ?? ''}`
      .toLocaleLowerCase('fr')
      .includes(query.trim().toLocaleLowerCase('fr')),
  )
  const selectedContactId =
    type === 'customers' ? customerHistory?.customer.id : supplierHistory?.supplier.id

  useEffect(() => {
    let active = true
    Promise.all([window.magasin.parties.customers.list(), window.magasin.parties.suppliers.list()])
      .then(([customerResult, supplierResult]) => {
        if (!active) return
        if (!customerResult.success) {
          setError(customerResult.message)
          return
        }
        if (!supplierResult.success) {
          setError(supplierResult.message)
          return
        }
        setCustomers(customerResult.data)
        setSuppliers(supplierResult.data)
      })
      .catch(() => {
        if (active) setError('Impossible de charger les clients et fournisseurs.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  function startCreate() {
    setEditingId(null)
    setForm(emptyForm())
    setShowForm(true)
    setError('')
  }

  function startEdit(contact: CustomerView | SupplierView) {
    setEditingId(contact.id)
    setForm({
      name: contact.name,
      phone: contact.phone ?? '',
      address: contact.address ?? '',
    })
    setShowForm(true)
    setError('')
  }

  async function saveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setNotice('')
    const input: ContactInput = {
      name: form.name,
      phone: form.phone.trim() || undefined,
      address: form.address.trim() || undefined,
    }
    try {
      const result = type === 'customers'
        ? editingId
          ? await window.magasin.parties.customers.update({
              customerId: editingId,
              customer: input,
            })
          : await window.magasin.parties.customers.create(input)
        : editingId
          ? await window.magasin.parties.suppliers.update({
              supplierId: editingId,
              supplier: input,
            })
          : await window.magasin.parties.suppliers.create(input)
      if (!result.success) {
        setError(result.message)
        return
      }
      setShowForm(false)
      setNotice(
        `${type === 'customers' ? 'Client' : 'Fournisseur'} ${editingId ? 'mis à jour' : 'ajouté'} avec succès.`,
      )
      setReloadKey((key) => key + 1)
      if (type === 'customers') {
        setCustomerHistory(null)
      } else {
        setSupplierHistory(null)
      }
    } catch {
      setError('Impossible d’enregistrer cette fiche dans la base locale.')
    } finally {
      setSubmitting(false)
    }
  }

  async function openHistory(contact: CustomerView | SupplierView) {
    setError('')
    setNotice('')
    if (type === 'customers') {
      setSupplierHistory(null)
      try {
        const result = await window.magasin.parties.customers.history(contact.id)
        if (result.success) setCustomerHistory(result.data)
        else setError(result.message)
      } catch {
        setError('Impossible de charger l’historique du client.')
      }
    } else {
      setCustomerHistory(null)
      try {
        const result = await window.magasin.parties.suppliers.history(contact.id)
        if (result.success) setSupplierHistory(result.data)
        else setError(result.message)
      } catch {
        setError('Impossible de charger l’historique du fournisseur.')
      }
    }
  }

  function switchType(next: ContactType) {
    setType(next)
    setQuery('')
    setShowForm(false)
    setError('')
    setNotice('')
    setCustomerHistory(null)
    setSupplierHistory(null)
  }

  return (
    <section className="contacts-page">
      <header className="contacts-header">
        <div>
          <span className="eyebrow">RÉPERTOIRE COMMERCIAL</span>
          <h1>Clients et fournisseurs</h1>
          <p>Coordonnées, soldes et historique des opérations.</p>
        </div>
        <button className="primary-action" onClick={startCreate} type="button">
          ＋ Ajouter {type === 'customers' ? 'un client' : 'un fournisseur'}
        </button>
      </header>

      <nav aria-label="Répertoire" className="contacts-tabs">
        <button
          aria-pressed={type === 'customers'}
          className={type === 'customers' ? 'contacts-tab-active' : ''}
          onClick={() => switchType('customers')}
          type="button"
        >
          Clients
        </button>
        <button
          aria-pressed={type === 'suppliers'}
          className={type === 'suppliers' ? 'contacts-tab-active' : ''}
          onClick={() => switchType('suppliers')}
          type="button"
        >
          Fournisseurs
        </button>
      </nav>

      {notice && <p className="contacts-notice" role="status">{notice}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}

      {showForm && (
        <section className="contacts-panel">
          <div className="section-heading">
            <div>
              <h2>{editingId ? 'Modifier la fiche' : `Nouveau ${type === 'customers' ? 'client' : 'fournisseur'}`}</h2>
              <p>Les opérations et les soldes existants seront conservés.</p>
            </div>
          </div>
          <form className="contact-form" onSubmit={saveContact}>
            <label>
              Nom
              <input
                autoFocus
                maxLength={120}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                required
                value={form.name}
              />
            </label>
            <label>
              Téléphone
              <input
                autoComplete="tel"
                maxLength={40}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
                value={form.phone}
              />
            </label>
            <label className="contact-address-field">
              Adresse
              <input
                autoComplete="street-address"
                maxLength={300}
                onChange={(event) => setForm({ ...form, address: event.target.value })}
                value={form.address}
              />
            </label>
            <div className="contact-form-actions">
              <button className="primary-action" disabled={submitting} type="submit">
                {submitting ? 'Enregistrement…' : 'Enregistrer'}
              </button>
              <button className="secondary-action" onClick={() => setShowForm(false)} type="button">
                Annuler
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="contacts-panel">
        <div className="contacts-toolbar">
          <div className="section-heading">
            <div>
              <h2>{type === 'customers' ? 'Clients' : 'Fournisseurs'}</h2>
              <p>{filteredContacts.length} fiche(s)</p>
            </div>
          </div>
          <label>
            Rechercher
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom, téléphone ou adresse"
              type="search"
              value={query}
            />
          </label>
        </div>
        {loading ? (
          <p className="statistics-empty">Chargement du répertoire…</p>
        ) : filteredContacts.length ? (
          <div className="contacts-table-wrap">
            <table className="contacts-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Téléphone</th>
                  <th>Adresse</th>
                  <th>{type === 'customers' ? 'Crédit dû' : 'Dette fournisseur'}</th>
                  <th>{type === 'customers' ? 'Ventes' : 'Achats'}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredContacts.map((contact) => {
                  const count =
                    'saleCount' in contact ? contact.saleCount : contact.purchaseCount
                  const isSelected = selectedContactId === contact.id
                  return (
                    <tr className={isSelected ? 'contacts-row-selected' : ''} key={contact.id}>
                      <td><strong>{contact.name}</strong></td>
                      <td>{contact.phone || '—'}</td>
                      <td>{contact.address || '—'}</td>
                      <td className={Number(contact.balance) > 0 ? 'contacts-balance-due' : ''}>
                        {formatMoney(contact.balance)}
                      </td>
                      <td>{count}</td>
                      <td className="contacts-actions">
                        <button className="secondary-action" onClick={() => void openHistory(contact)} type="button">
                          Historique
                        </button>
                        <button className="text-button" onClick={() => startEdit(contact)} type="button">
                          Modifier
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="statistics-empty">
            {query ? 'Aucun résultat pour cette recherche.' : `Aucun ${type === 'customers' ? 'client' : 'fournisseur'} enregistré.`}
          </p>
        )}
      </section>

      {type === 'customers' && customerHistory && (
        <section className="contacts-panel">
          <div className="section-heading">
            <div>
              <h2>Historique de {customerHistory.customer.name}</h2>
              <p>Crédit restant : <strong>{formatMoney(customerHistory.customer.balance)}</strong></p>
            </div>
          </div>
          {customerHistory.sales.length ? (
            <div className="contacts-table-wrap">
              <table className="contacts-table">
                <thead><tr><th>Date</th><th>Ticket</th><th>Total</th><th>Payé</th><th>Reste dû</th><th>Retours</th><th>État</th></tr></thead>
                <tbody>{customerHistory.sales.map((sale) => (
                  <tr key={sale.id}>
                    <td>{formatDate(sale.createdAt)}</td>
                    <td>{sale.ticketNo}</td>
                    <td>{formatMoney(sale.total)}</td>
                    <td>{formatMoney(sale.paid)}</td>
                    <td>{formatMoney(sale.dueAmount)}</td>
                    <td>{formatMoney(sale.returnedAmount)}</td>
                    <td>{sale.status === 'CANCELLED' ? 'Annulée' : sale.dueAmount === '0.00' ? 'Payée' : 'À crédit'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="statistics-empty">Aucune vente enregistrée pour ce client.</p>}
          {customerHistory.hasMore && <p className="contacts-history-note">Affichage des 100 dernières ventes.</p>}
        </section>
      )}

      {type === 'suppliers' && supplierHistory && (
        <section className="contacts-panel">
          <div className="section-heading">
            <div>
              <h2>Historique de {supplierHistory.supplier.name}</h2>
              <p>Dette restante : <strong>{formatMoney(supplierHistory.supplier.balance)}</strong></p>
            </div>
          </div>
          {supplierHistory.purchases.length ? (
            <div className="contacts-table-wrap">
              <table className="contacts-table">
                <thead><tr><th>Date</th><th>Facture</th><th>Total</th><th>Payé</th><th>Reste dû</th><th>Versements</th><th>État</th></tr></thead>
                <tbody>{supplierHistory.purchases.map((purchase) => (
                  <tr key={purchase.id}>
                    <td>{formatDate(purchase.createdAt)}</td>
                    <td>{purchase.invoiceNo ?? `#${purchase.id}`}</td>
                    <td>{formatMoney(purchase.total)}</td>
                    <td>{formatMoney(purchase.paidAmount)}</td>
                    <td>{formatMoney(purchase.dueAmount)}</td>
                    <td>{purchase.payments.length ? purchase.payments.map((payment) => `${formatMoney(payment.amount)} · ${payment.method}`).join(' / ') : '—'}</td>
                    <td>{purchase.status === 'CANCELLED' ? 'Annulé' : purchase.dueAmount === '0.00' ? 'Payé' : 'À payer'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="statistics-empty">Aucun achat enregistré pour ce fournisseur.</p>}
          {supplierHistory.hasMore && <p className="contacts-history-note">Affichage des 100 derniers achats.</p>}
        </section>
      )}
    </section>
  )
}

export default ContactsPage
