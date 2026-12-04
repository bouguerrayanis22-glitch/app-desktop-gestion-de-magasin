import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { CreateExpenseInput, ExpenseView } from '../electron/main/expenses'

type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CHECK' | 'OTHER'

const paymentMethods: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', label: 'Espèces' },
  { value: 'BANK_TRANSFER', label: 'Virement' },
  { value: 'CHECK', label: 'Chèque' },
  { value: 'OTHER', label: 'Autre' },
]

function currentMonthKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function todayKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))} DA`
}

function formatDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' })
    .format(new Date(year, month - 1, day))
}

function toCents(value: string): bigint {
  const [whole, fraction = '00'] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
}

function formatCents(value: bigint): string {
  return formatMoney(`${value / 100n}.${String(value % 100n).padStart(2, '0')}`)
}

function ExpensesPage() {
  const [month, setMonth] = useState(currentMonthKey)
  const [expenses, setExpenses] = useState<ExpenseView[]>([])
  const [date, setDate] = useState(todayKey)
  const [category, setCategory] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('CASH')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    window.magasin.expenses.list(month)
      .then((result) => {
        if (!active) return
        if (result.success) {
          setExpenses(result.data)
          setError('')
        } else {
          setExpenses([])
          setError(result.message)
        }
      })
      .catch(() => {
        if (active) {
          setExpenses([])
          setError('Impossible de charger les dépenses de la base locale.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [month, reloadKey])

  const total = expenses.reduce((sum, expense) => sum + toCents(expense.amount), 0n)
  const cashTotal = expenses
    .filter((expense) => expense.method === 'CASH')
    .reduce((sum, expense) => sum + toCents(expense.amount), 0n)

  async function saveExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setSubmitting(true)
    const input: CreateExpenseInput = {
      date,
      category,
      amount,
      method,
      description: description.trim() || undefined,
    }
    try {
      const result = await window.magasin.expenses.create(input)
      if (!result.success) {
        setError(result.message)
        return
      }
      setCategory('')
      setAmount('')
      setDescription('')
      if (result.data.date.slice(0, 7) === month) {
        setNotice(`Dépense de ${formatMoney(result.data.amount)} enregistrée.`)
        setLoading(true)
        setReloadKey((key) => key + 1)
      } else {
        setNotice(`Dépense enregistrée pour ${formatDate(result.data.date)}.`)
      }
    } catch {
      setError('Impossible d’enregistrer cette dépense.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="expenses-page">
      <header className="expenses-header">
        <div>
          <span className="eyebrow">SUIVI FINANCIER</span>
          <h1>Dépenses</h1>
          <p>Enregistrez les charges et suivez leur effet sur le bénéfice net.</p>
        </div>
        <label className="statistics-month">
          Mois
          <input
            aria-label="Mois des dépenses"
            onChange={(event) => {
              setLoading(true)
              setMonth(event.target.value)
              setError('')
            }}
            type="month"
            value={month}
          />
        </label>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="expenses-notice" role="status">{notice}</p>}

      <div className="expenses-summary">
        <article className="expenses-card">
          <span>Total des dépenses du mois</span>
          <strong>{formatCents(total)}</strong>
        </article>
        <article className="expenses-card">
          <span>Sorties payées en espèces</span>
          <strong>{formatCents(cashTotal)}</strong>
        </article>
      </div>

      <section className="expenses-panel">
        <div className="section-heading">
          <div><h2>Nouvelle dépense</h2><p>Une dépense enregistrée ne peut pas être supprimée; vérifiez les informations.</p></div>
        </div>
        <form className="expense-form" onSubmit={saveExpense}>
          <label>
            Date
            <input
              max={todayKey()}
              onChange={(event) => setDate(event.target.value)}
              required
              type="date"
              value={date}
            />
          </label>
          <label>
            Catégorie
            <input
              maxLength={80}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="Ex. loyer, transport, électricité"
              required
              value={category}
            />
          </label>
          <label>
            Montant (DA)
            <input
              min="0.01"
              onChange={(event) => setAmount(event.target.value)}
              required
              step="0.01"
              type="number"
              value={amount}
            />
          </label>
          <label>
            Mode de paiement
            <select onChange={(event) => setMethod(event.target.value as PaymentMethod)} value={method}>
              {paymentMethods.map((payment) => (
                <option key={payment.value} value={payment.value}>{payment.label}</option>
              ))}
            </select>
          </label>
          <label className="expense-description-field">
            Détail <span className="optional-label">Optionnel</span>
            <input
              maxLength={500}
              onChange={(event) => setDescription(event.target.value)}
              value={description}
            />
          </label>
          <div className="expense-form-actions">
            <button className="primary-action" disabled={submitting} type="submit">
              {submitting ? 'Enregistrement…' : 'Enregistrer la dépense'}
            </button>
          </div>
        </form>
      </section>

      <section className="expenses-panel">
        <div className="section-heading">
          <div><h2>Journal des dépenses</h2><p>Les 500 dernières dépenses du mois sélectionné.</p></div>
        </div>
        {loading ? (
          <p className="statistics-empty">Chargement des dépenses…</p>
        ) : expenses.length ? (
          <div className="expenses-table-wrap">
            <table className="expenses-table">
              <thead><tr><th>Date</th><th>Catégorie</th><th>Détail</th><th>Mode</th><th>Montant</th><th>Saisi par</th></tr></thead>
              <tbody>{expenses.map((expense) => (
                <tr key={expense.id}>
                  <td>{formatDate(expense.date)}</td>
                  <td><strong>{expense.category}</strong></td>
                  <td>{expense.description || '—'}</td>
                  <td>{paymentMethods.find((payment) => payment.value === expense.method)?.label ?? expense.method}</td>
                  <td>{formatMoney(expense.amount)}</td>
                  <td>{expense.createdBy}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="statistics-empty">Aucune dépense enregistrée pour ce mois.</p>}
      </section>
    </section>
  )
}

export default ExpensesPage
