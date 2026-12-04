import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import ProductsPage from './ProductsPage'
import PurchasesPage from './PurchasesPage'
import SalesPage from './SalesPage'
import DashboardPage from './DashboardPage'
import StatisticsPage from './StatisticsPage'
import EmployeesPage from './EmployeesPage'
import ContactsPage from './ContactsPage'
import ExpensesPage from './ExpensesPage'
import InventoryPage from './InventoryPage'
import SettingsPage from './SettingsPage'
import CreditsPage from './CreditsPage'
import flashShopLogo from './assets/flashshop-logo.png'
import './App.css'

type User = {
  id: number
  username: string
  role: 'ADMIN' | 'CASHIER' | 'STOCK_MANAGER'
  employeeName: string | null
}

const roleLabels: Record<User['role'], string> = {
  ADMIN: 'Administrateur',
  CASHIER: 'Vendeur / Caissier',
  STOCK_MANAGER: 'Magasinier',
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirmation, setPasswordConfirmation] = useState('')
  const [requiresSetup, setRequiresSetup] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [activePage, setActivePage] = useState<
    | 'dashboard'
    | 'sales'
    | 'products'
    | 'purchases'
    | 'statistics'
    | 'employees'
    | 'contacts'
    | 'expenses'
    | 'inventory'
    | 'settings'
    | 'credits'
  >('sales')
  const [storeName, setStoreName] = useState('Maison Magasin')
  const [storeLogo, setStoreLogo] = useState<string | null>(null)
  const [cashOpeningRequired, setCashOpeningRequired] = useState(false)
  const [cashOpeningAmount, setCashOpeningAmount] = useState('')
  const [cashOpeningNote, setCashOpeningNote] = useState('')
  const [cashOpeningSubmitting, setCashOpeningSubmitting] = useState(false)
  const [cashOpeningError, setCashOpeningError] = useState('')

  useEffect(() => {
    if (!user) return
    const today = new Intl.DateTimeFormat('fr-FR', { year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date())
      .split('/')
      .reverse()
      .join('-')
    window.magasin.dashboard.daily(today).then((result) => {
      if (result.success) setCashOpeningRequired(result.data.opening === null)
    }).catch(() => setCashOpeningRequired(false))
  }, [user])

  useEffect(() => {
    const exitPos = () => setActivePage('dashboard')
    window.addEventListener('flashshop:exit-pos', exitPos)
    return () => window.removeEventListener('flashshop:exit-pos', exitPos)
  }, [])

  useEffect(() => {
    if (!user) return
    let active = true
    window.magasin.sales.configuration().then((result) => {
      if (active && result.success) {
        setStoreName(result.data.storeName)
        setStoreLogo(result.data.logoDataUrl)
      } else if (active && !result.success) {
        console.error('Impossible de charger l’identité du magasin.', result.message)
      }
    }).catch((error: unknown) => {
      console.error('Impossible de charger le nom du magasin.', error)
    })
    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    Promise.all([
      window.magasin.auth.currentUser(),
      window.magasin.auth.requiresInitialAdmin(),
    ])
      .then(([activeUser, initialSetupRequired]) => {
        setUser(activeUser)
        setRequiresSetup(initialSetupRequired)
      })
      .catch(() => {
        setError('Impossible de préparer la base locale. Relancez l’application.')
        setRequiresSetup(false)
      })
      .finally(() => setLoading(false))
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setSubmitting(true)

    try {
      const result = requiresSetup
        ? await window.magasin.auth.createFirstAdmin({
            username,
            password,
            passwordConfirmation,
          })
        : await window.magasin.auth.login({ username, password })
      if (result.success) {
        setUser(result.data)
        setRequiresSetup(false)
        setPassword('')
        setPasswordConfirmation('')
      } else {
        setError(result.message)
      }
    } catch {
      setError('Impossible d’enregistrer votre demande dans la base locale.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLogout() {
    await window.magasin.auth.logout()
    setUser(null)
    setUsername('')
  }

  async function handleCashOpening(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCashOpeningError('')
    setCashOpeningSubmitting(true)
    const today = (() => {
      const date = new Date()
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    })()
    try {
      const result = await window.magasin.dashboard.openCash({
        date: today,
        amount: cashOpeningAmount,
        note: cashOpeningNote,
      })
      if (result.success) setCashOpeningRequired(false)
      else setCashOpeningError(result.message)
    } catch {
      setCashOpeningError('Impossible d’enregistrer le fonds d’ouverture.')
    } finally {
      setCashOpeningSubmitting(false)
    }
  }

  if (loading) {
    return <main className="loading-screen">Chargement…</main>
  }

  if (user) {
    return (
      <>
      {cashOpeningRequired && (
        <div className="modal-backdrop" role="presentation">
          <section className="cash-opening-modal" role="dialog" aria-modal="true" aria-labelledby="cash-opening-title">
            <span className="eyebrow">OUVERTURE DE CAISSE</span>
            <h2 id="cash-opening-title">Fonds de caisse du jour</h2>
            <p>Saisissez l’argent disponible avant toute vente.</p>
            {cashOpeningError && <p className="error-message" role="alert">{cashOpeningError}</p>}
            <form onSubmit={handleCashOpening}>
              <label>
                Montant en DA
                <input
                  autoFocus
                  inputMode="decimal"
                  onChange={(event) => setCashOpeningAmount(event.target.value)}
                  pattern="\d{1,10}(\.\d{1,2})?"
                  required
                  value={cashOpeningAmount}
                />
              </label>
              <label>
                Note facultative
                <textarea
                  onChange={(event) => setCashOpeningNote(event.target.value)}
                  value={cashOpeningNote}
                />
              </label>
              <button className="submit-button" disabled={cashOpeningSubmitting} type="submit">
                {cashOpeningSubmitting ? 'Enregistrement…' : 'Ouvrir la caisse'}
              </button>
            </form>
          </section>
        </div>
      )}
      <main
        className={`workspace${activePage === 'sales' ? ' workspace-pos-active' : ''}`}
        aria-hidden={cashOpeningRequired}
      >
        <header className="workspace-header">
          <div className="brand-lockup">
            <img alt="FlashSHOP" className="workspace-app-logo" src={flashShopLogo} />
            {storeLogo && (
              <img alt="" className="workspace-store-logo" src={storeLogo} />
            )}
            <span>{storeName}</span>
          </div>
          <div className="account">
            <div>
              <strong>{user.employeeName ?? user.username}</strong>
              <span>{roleLabels[user.role]}</span>
            </div>
            <button className="text-button" onClick={handleLogout} type="button">
              Déconnexion
            </button>
          </div>
        </header>
        <nav aria-label="Navigation principale" className="workspace-nav">
          {(user.role === 'ADMIN' || user.role === 'CASHIER') && (
            <button
              aria-current={activePage === 'dashboard' ? 'page' : undefined}
              className={activePage === 'dashboard' ? 'workspace-nav-active' : ''}
              onClick={() => setActivePage('dashboard')}
              type="button"
            >
              Tableau de bord
            </button>
          )}
          {user.role === 'ADMIN' && (
            <>
              <button
                aria-current={activePage === 'settings' ? 'page' : undefined}
                className={activePage === 'settings' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('settings')}
                type="button"
              >
                Paramètres
              </button>
              <button
                aria-current={activePage === 'statistics' ? 'page' : undefined}
                className={activePage === 'statistics' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('statistics')}
                type="button"
              >
                Statistiques
              </button>
              <button
                aria-current={activePage === 'employees' ? 'page' : undefined}
                className={activePage === 'employees' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('employees')}
                type="button"
              >
                Employés
              </button>
              <button
                aria-current={activePage === 'credits' ? 'page' : undefined}
                className={activePage === 'credits' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('credits')}
                type="button"
              >
                Crédits
              </button>
              <button
                aria-current={activePage === 'contacts' ? 'page' : undefined}
                className={activePage === 'contacts' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('contacts')}
                type="button"
              >
                Clients / Fournisseurs
              </button>
              <button
                aria-current={activePage === 'expenses' ? 'page' : undefined}
                className={activePage === 'expenses' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('expenses')}
                type="button"
              >
                Dépenses
              </button>
            </>
          )}
          <button
            aria-current={activePage === 'sales' ? 'page' : undefined}
            className={activePage === 'sales' ? 'workspace-nav-active' : ''}
            onClick={() => setActivePage('sales')}
            type="button"
          >
            Caisse
          </button>
          <button
            aria-current={activePage === 'products' ? 'page' : undefined}
            className={activePage === 'products' ? 'workspace-nav-active' : ''}
            onClick={() => setActivePage('products')}
            type="button"
          >
            Produits
          </button>
          {(user.role === 'ADMIN' || user.role === 'STOCK_MANAGER') && (
            <>
              <button
                aria-current={activePage === 'purchases' ? 'page' : undefined}
                className={activePage === 'purchases' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('purchases')}
                type="button"
              >
                Achats
              </button>
              <button
                aria-current={activePage === 'inventory' ? 'page' : undefined}
                className={activePage === 'inventory' ? 'workspace-nav-active' : ''}
                onClick={() => setActivePage('inventory')}
                type="button"
              >
                Inventaire
              </button>
            </>
          )}
        </nav>
        {activePage === 'dashboard' && (user.role === 'ADMIN' || user.role === 'CASHIER') ? (
          <DashboardPage isAdmin={user.role === 'ADMIN'} />
        ) : activePage === 'employees' && user.role === 'ADMIN' ? (
          <EmployeesPage />
        ) : activePage === 'contacts' && user.role === 'ADMIN' ? (
          <ContactsPage />
        ) : activePage === 'credits' && user.role === 'ADMIN' ? (
          <CreditsPage />
        ) : activePage === 'expenses' && user.role === 'ADMIN' ? (
          <ExpensesPage />
        ) : activePage === 'statistics' && user.role === 'ADMIN' ? (
          <StatisticsPage />
        ) : activePage === 'settings' && user.role === 'ADMIN' ? (
          <SettingsPage onStoreNameChange={setStoreName} onLogoChange={setStoreLogo} />
        ) : activePage === 'inventory' &&
          (user.role === 'ADMIN' || user.role === 'STOCK_MANAGER') ? (
          <InventoryPage />
        ) : activePage === 'sales' ? (
          <SalesPage />
        ) : activePage === 'purchases' &&
          (user.role === 'ADMIN' || user.role === 'STOCK_MANAGER') ? (
          <PurchasesPage role={user.role} />
        ) : (
          <ProductsPage role={user.role} />
        )}
      </main>
      </>
    )
  }

  return (
    <main className="login-layout">
      <section className="brand-panel">
        <div className="brand-intro">
          <span className="eyebrow">VOTRE MAGASIN, EN MIEUX</span>
          <img alt="FlashSHOP" className="login-brand-logo" src={flashShopLogo} />
          <div className="brand-message">
            <h1>Une gestion simple. Un magasin qui avance.</h1>
            <p>
              Gérez vos ventes, vos produits et votre stock depuis un seul endroit.
            </p>
          </div>
        </div>
        <span className="brand-footer">FlashSHOP · Algérie</span>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <span className="eyebrow">
            {requiresSetup ? 'PREMIÈRE UTILISATION' : 'ESPACE SÉCURISÉ'}
          </span>
          <h2>{requiresSetup ? 'Créer le compte gérant' : 'Bon retour parmi nous'}</h2>
          <p className="subheading">
            {requiresSetup
              ? 'Choisissez vos identifiants. Votre base locale est prête sur cet ordinateur.'
              : 'Connectez-vous pour accéder à votre magasin.'}
          </p>

          <form onSubmit={handleSubmit}>
            <label htmlFor="username">
              {requiresSetup ? 'Nom du compte gérant' : 'Nom d’utilisateur'}
            </label>
            <input
              autoComplete="username"
              autoFocus
              id="username"
              maxLength={32}
              minLength={requiresSetup ? 3 : 1}
              onChange={(event) => setUsername(event.target.value)}
              pattern={requiresSetup ? '[A-Za-z0-9._-]+' : undefined}
              placeholder="Ex. gestionnaire"
              required
              value={username}
            />

            <label htmlFor="password">Mot de passe</label>
            <input
              autoComplete="current-password"
              id="password"
              onChange={(event) => setPassword(event.target.value)}
              minLength={requiresSetup ? 6 : 1}
              placeholder={requiresSetup ? '6 caractères minimum' : 'Votre mot de passe'}
              required
              type="password"
              value={password}
            />

            {requiresSetup && (
              <>
                <label htmlFor="password-confirmation">Confirmer le mot de passe</label>
                <input
                  autoComplete="new-password"
                  id="password-confirmation"
                  onChange={(event) => setPasswordConfirmation(event.target.value)}
                  placeholder="Répétez le mot de passe"
                  required
                  type="password"
                  value={passwordConfirmation}
                />
              </>
            )}

            {error && <p className="error-message" role="alert">{error}</p>}

            <button className="submit-button" disabled={submitting} type="submit">
              {submitting
                ? 'Veuillez patienter…'
                : requiresSetup
                  ? 'Créer mon compte gérant'
                  : 'Se connecter'}
            </button>
          </form>

          <p className="login-footnote">
            Vos identifiants sont protégés et ne sont jamais enregistrés en clair.
          </p>
        </div>
      </section>
    </main>
  )
}

export default App
