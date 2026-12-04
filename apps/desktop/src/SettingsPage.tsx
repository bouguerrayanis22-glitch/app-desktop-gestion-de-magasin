import { useEffect, useState } from 'react'
import type { BackupFileView } from '../electron/main/backups'
import type {
  SettingsInput,
  StoreSettingsView,
} from '../electron/main/settings'

type SettingsPageProps = {
  onStoreNameChange: (name: string) => void
  onLogoChange: (logoDataUrl: string | null) => void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
    .format(new Date(value))
}

function SettingsPage({ onStoreNameChange, onLogoChange }: SettingsPageProps) {
  const [settings, setSettings] = useState<StoreSettingsView | null>(null)
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null)
  const [backups, setBackups] = useState<BackupFileView[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const [settingsResult, backupsResult, logoResult] = await Promise.all([
          window.magasin.settings.get(),
          window.magasin.backups.list(),
          window.magasin.settings.logo(),
        ])
        if (!active) return
        if (!settingsResult.success) {
          setError(settingsResult.message)
          return
        }
        setSettings(settingsResult.data)
        if (backupsResult.success) setBackups(backupsResult.data)
        else setError(backupsResult.message)
        if (logoResult.success) {
          setLogoDataUrl(logoResult.data)
          onLogoChange(logoResult.data)
        }
        else setError(logoResult.message)
      } catch {
        if (active) setError('Impossible de charger les paramètres locaux.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [onLogoChange, reloadKey])

  function update<K extends keyof StoreSettingsView>(key: K, value: StoreSettingsView[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current))
  }

  async function saveSettings() {
    if (!settings) return
    setSaving(true)
    setError('')
    setNotice('')
    const input: SettingsInput = {
      storeName: settings.storeName,
      address: settings.address,
      phone: settings.phone,
      nif: settings.nif,
      rc: settings.rc,
      ai: settings.ai,
      receiptFooter: settings.receiptFooter,
      automaticBackupEnabled: settings.automaticBackupEnabled,
      backupRetentionDays: settings.backupRetentionDays,
      vatEnabled: settings.vatEnabled,
      vatRate: settings.vatRate,
      vatIncludedInPrice: settings.vatIncludedInPrice,
      receiptWidthMm: settings.receiptWidthMm,
      paymentMethods: settings.paymentMethods,
    }
    try {
      const result = await window.magasin.settings.save(input)
      if (!result.success) {
        setError(result.message)
        return
      }
      setSettings(result.data)
      onStoreNameChange(result.data.storeName)
      setNotice('Paramètres enregistrés.')
    } catch {
      setError('Impossible d’enregistrer les paramètres.')
    } finally {
      setSaving(false)
    }
  }

  async function chooseBackupDirectory() {
    setBackupBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.backups.chooseDirectory()
      if (!result.success) {
        setError(result.message)
        return
      }
      if (result.data) {
        setSettings(result.data)
        setNotice('Dossier de sauvegarde modifié.')
        setReloadKey((key) => key + 1)
      }
    } catch {
      setError('Impossible de modifier le dossier de sauvegarde.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function chooseLogo() {
    setBackupBusy(true)
    setError('')
    try {
      const result = await window.magasin.settings.chooseLogo()
      if (!result.success) {
        setError(result.message)
        return
      }
      if (result.data) {
        setSettings(result.data)
        const image = await window.magasin.settings.logo()
        if (!image.success) {
          setError(image.message)
          return
        }
        setLogoDataUrl(image.data)
        onLogoChange(image.data)
        setNotice('Logo du magasin mis à jour.')
      }
    } catch {
      setError('Impossible de modifier le logo du magasin.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function removeLogo() {
    setBackupBusy(true)
    setError('')
    try {
      const result = await window.magasin.settings.removeLogo()
      if (!result.success) {
        setError(result.message)
        return
      }
      setSettings(result.data)
      setLogoDataUrl(null)
      onLogoChange(null)
      setNotice('Logo du magasin supprimé.')
    } catch {
      setError('Impossible de supprimer le logo du magasin.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function createBackup() {
    setBackupBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.backups.create()
      if (!result.success) {
        setError(result.message)
        return
      }
      if (result.data) {
        setNotice(`Sauvegarde créée : ${result.data.name}`)
        setReloadKey((key) => key + 1)
      }
    } catch {
      setError('Impossible de créer la sauvegarde.')
    } finally {
      setBackupBusy(false)
    }
  }

  async function restoreBackup() {
    setBackupBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.backups.restore()
      if (!result.success) {
        setError(result.message)
        return
      }
      if (result.data) setNotice('Restauration démarrée. L’application va redémarrer.')
    } catch {
      setError('Impossible de restaurer cette sauvegarde.')
    } finally {
      setBackupBusy(false)
    }
  }

  if (loading) {
    return <section className="settings-page"><p>Chargement des paramètres…</p></section>
  }

  if (!settings) {
    return (
      <section className="settings-page">
        <p className="error-message" role="alert">{error || 'Les paramètres sont indisponibles.'}</p>
      </section>
    )
  }

  return (
    <section className="settings-page">
      <header className="settings-header">
        <div>
          <span className="eyebrow">CONFIGURATION</span>
          <h1>Paramètres</h1>
          <p>Identité du magasin et protection des données de votre caisse.</p>
        </div>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="expenses-notice" role="status">{notice}</p>}

      <form
        className="settings-panel"
        onSubmit={(event) => {
          event.preventDefault()
          void saveSettings()
        }}
      >
        <div className="settings-section-heading">
          <div>
            <h2>Informations du magasin</h2>
            <p>Ces coordonnées sont conservées sur cet ordinateur.</p>
          </div>
        </div>
        <div className="settings-form">
          <label>
            Nom du magasin
            <input
              maxLength={120}
              onChange={(event) => update('storeName', event.target.value)}
              required
              value={settings.storeName}
            />
          </label>
          <label>
            Téléphone
            <input
              maxLength={40}
              onChange={(event) => update('phone', event.target.value)}
              value={settings.phone}
            />
          </label>
          <label className="settings-wide">
            Adresse
            <input
              maxLength={250}
              onChange={(event) => update('address', event.target.value)}
              value={settings.address}
            />
          </label>
          <label>
            NIF
            <input maxLength={40} onChange={(event) => update('nif', event.target.value)} value={settings.nif} />
          </label>
          <label>
            Registre de commerce (RC)
            <input maxLength={40} onChange={(event) => update('rc', event.target.value)} value={settings.rc} />
          </label>
          <label>
            Article d’imposition (AI)
            <input maxLength={40} onChange={(event) => update('ai', event.target.value)} value={settings.ai} />
          </label>
          <label className="settings-wide">
            Pied de ticket
            <input
              maxLength={300}
              onChange={(event) => update('receiptFooter', event.target.value)}
              value={settings.receiptFooter}
            />
          </label>
          <div className="settings-logo-field">
            <span>Logo du magasin</span>
            <div className="settings-logo-preview">
              {settings.logoPath && logoDataUrl ? (
                <img
                  alt={`Logo ${settings.storeName}`}
                  src={logoDataUrl}
                />
              ) : (
                <span>{settings.logoPath ? 'Aperçu indisponible' : 'Aucun logo'}</span>
              )}
            </div>
            <div className="settings-logo-actions">
              <button className="secondary-action" disabled={backupBusy} onClick={() => void chooseLogo()} type="button">
                Choisir une image
              </button>
              {settings.logoPath && (
                <button className="text-button" disabled={backupBusy} onClick={() => void removeLogo()} type="button">
                  Supprimer le logo
                </button>
              )}
              <small>PNG, JPEG ou WebP · 2 Mo maximum</small>
            </div>
          </div>
          <div className="settings-subsection-heading">
            <h3>TVA et ticket</h3>
            <p>La TVA est désactivée par défaut. Vérifiez le taux applicable à votre activité avant de l’activer.</p>
          </div>
          <label className="settings-checkbox">
            <input
              checked={settings.vatEnabled}
              onChange={(event) => update('vatEnabled', event.target.checked)}
              type="checkbox"
            />
            <span>Appliquer la TVA aux ventes</span>
          </label>
          <label>
            Taux global de TVA (%)
            <input
              max="100"
              min="0"
              onChange={(event) => update('vatRate', event.target.value)}
              step="0.01"
              type="number"
              value={settings.vatRate}
            />
          </label>
          <label className="settings-checkbox">
            <input
              checked={settings.vatIncludedInPrice}
              onChange={(event) => update('vatIncludedInPrice', event.target.checked)}
              type="checkbox"
            />
            <span>TVA comprise dans les prix de vente saisis</span>
          </label>
          <label>
            Format du ticket de caisse
            <select
              onChange={(event) => update('receiptWidthMm', event.target.value as StoreSettingsView['receiptWidthMm'])}
              value={settings.receiptWidthMm}
            >
              <option value="58">Thermique · 58 mm</option>
              <option value="80">Thermique · 80 mm</option>
              <option value="A4">A4</option>
            </select>
          </label>
          <div className="settings-subsection-heading">
            <h3>Modes de paiement de la caisse</h3>
            <p>Les modes désactivés ne peuvent plus être choisis pour les nouvelles ventes, retours ou versements.</p>
          </div>
          {settings.paymentMethods.map((method) => (
            <div className="settings-payment-method" key={method.value}>
              <label className="settings-checkbox">
                <input
                  checked={method.enabled}
                  disabled={method.value === 'CASH'}
                  onChange={(event) => update('paymentMethods', settings.paymentMethods.map((item) =>
                    item.value === method.value ? { ...item, enabled: event.target.checked } : item,
                  ))}
                  type="checkbox"
                />
                <span>{method.value === 'CASH' ? 'Espèces (obligatoire)' : method.value}</span>
              </label>
              <input
                aria-label={`Libellé du mode ${method.value}`}
                maxLength={40}
                onChange={(event) => update('paymentMethods', settings.paymentMethods.map((item) =>
                  item.value === method.value ? { ...item, label: event.target.value } : item,
                ))}
                value={method.label}
              />
            </div>
          ))}
          <div className="settings-form-actions">
            <button className="primary-action" disabled={saving} type="submit">
              {saving ? 'Enregistrement…' : 'Enregistrer les paramètres'}
            </button>
          </div>
        </div>
      </form>

      <section className="settings-panel">
        <div className="settings-section-heading">
          <div>
            <h2>Sauvegardes SQLite</h2>
            <p>Les sauvegardes sont réalisées à chaud sans interrompre les ventes.</p>
          </div>
        </div>
        <div className="backup-options">
          <label className="settings-checkbox">
            <input
              checked={settings.automaticBackupEnabled}
              onChange={(event) => update('automaticBackupEnabled', event.target.checked)}
              type="checkbox"
            />
            <span>Sauvegarde automatique quotidienne au démarrage et pendant l’utilisation</span>
          </label>
          <label>
            Conservation des sauvegardes automatiques (jours)
            <input
              max="365"
              min="1"
              onChange={(event) => update('backupRetentionDays', Number(event.target.value))}
              type="number"
              value={settings.backupRetentionDays}
            />
          </label>
          <div className="backup-directory">
            <span>Dossier des sauvegardes</span>
            <code>{settings.backupDirectory}</code>
            <button className="text-button" disabled={backupBusy} onClick={() => void chooseBackupDirectory()} type="button">
              Choisir un dossier
            </button>
          </div>
          <div className="settings-form-actions">
            <button className="primary-action" disabled={saving} onClick={() => void saveSettings()} type="button">
              Enregistrer les options de sauvegarde
            </button>
            <button className="secondary-action" disabled={backupBusy} onClick={() => void createBackup()} type="button">
              {backupBusy ? 'Veuillez patienter…' : 'Créer une sauvegarde maintenant'}
            </button>
            <button className="text-button backup-restore-button" disabled={backupBusy} onClick={() => void restoreBackup()} type="button">
              Restaurer une sauvegarde…
            </button>
          </div>
        </div>
        <p className="backup-last-run">
          Dernière sauvegarde automatique : {settings.lastAutomaticBackupDate ?? 'pas encore effectuée'}.
          {' '}La restauration remplace les données actuelles après confirmation et crée d’abord une copie de sécurité.
        </p>
        <div className="backup-list">
          <h3>Sauvegardes présentes dans le dossier</h3>
          {backups.length === 0 ? (
            <p>Aucune sauvegarde dans ce dossier pour le moment.</p>
          ) : (
            <ul>
              {backups.map((backup) => (
                <li key={backup.path}>
                  <strong>{backup.name}</strong>
                  <span>{formatDate(backup.createdAt)} · {formatBytes(backup.sizeBytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </section>
  )
}

export default SettingsPage
