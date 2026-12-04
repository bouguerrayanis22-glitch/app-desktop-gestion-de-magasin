import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import type {
  InventoryLineView,
  InventorySessionSummary,
  InventorySessionView,
} from '../electron/main/inventory'

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function statusLabel(status: string): string {
  if (status === 'OPEN') return 'En cours'
  if (status === 'APPLIED') return 'Validé'
  return 'Annulé'
}

function InventoryPage() {
  const [sessions, setSessions] = useState<InventorySessionSummary[]>([])
  const [selected, setSelected] = useState<InventorySessionView | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [scanCode, setScanCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const result = await window.magasin.inventory.list()
        if (!active) return
        if (!result.success) {
          setError(result.message)
          setSessions([])
          return
        }
        setSessions(result.data)
        const openSession = result.data.find((item) => item.status === 'OPEN')
        const targetId = selectedId ?? openSession?.id
        if (targetId) {
          const detail = await window.magasin.inventory.get(targetId)
          if (!active) return
          if (detail.success) {
            setSelected(detail.data)
            setSelectedId(detail.data.id)
          }
          else setError(detail.message)
        } else {
          setSelected(null)
        }
        setError('')
      } catch {
        if (active) setError('Impossible de charger les inventaires de la base locale.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [reloadKey, selectedId])

  const visibleLines = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('fr')
    if (!selected || !query) return selected?.lines ?? []
    return selected.lines.filter((line) =>
      [line.productName, line.sku, line.barcode, line.size, line.color]
        .filter(Boolean)
        .some((value) => value?.toLocaleLowerCase('fr').includes(query)),
    )
  }, [search, selected])

  const countedLines = selected?.lines.filter((line) => line.countedQty !== null).length ?? 0
  const adjustedLines =
    selected?.lines.filter((line) => line.difference !== null && line.difference !== 0).length ?? 0

  function applyUpdatedSession(session: InventorySessionView, message: string) {
    setSelected(session)
    setSelectedId(session.id)
    setNotice(message)
    setError('')
    setReloadKey((key) => key + 1)
  }

  async function createInventory() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.inventory.create()
      if (!result.success) {
        setError(result.message)
        return
      }
      setSelected(result.data)
      setSelectedId(result.data.id)
      setSearch('')
      setNotice(`Inventaire #${result.data.id} démarré avec ${result.data.lines.length} variantes.`)
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible de démarrer cet inventaire.')
    } finally {
      setBusy(false)
    }
  }

  async function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected || !scanCode.trim()) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.inventory.scan({
        sessionId: selected.id,
        code: scanCode.trim(),
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setSelected(result.data)
      setScanCode('')
      setNotice('Article scanné : la quantité comptée a été incrémentée.')
    } catch {
      setError('Impossible d’enregistrer ce scan.')
    } finally {
      setBusy(false)
    }
  }

  async function saveCount(line: InventoryLineView, value: string) {
    if (!selected || value.trim() === '') return
    const countedQty = Number(value)
    if (!Number.isSafeInteger(countedQty) || countedQty < 0 || countedQty > 10_000_000) {
      setError('La quantité comptée doit être un nombre entier positif.')
      return
    }
    if (line.countedQty === countedQty) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.inventory.setCount({
        sessionId: selected.id,
        variantId: line.variantId,
        countedQty,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setSelected(result.data)
    } catch {
      setError('Impossible d’enregistrer la quantité comptée.')
    } finally {
      setBusy(false)
    }
  }

  async function finishInventory(action: 'apply' | 'cancel') {
    if (!selected) return
    if (
      !window.confirm(
        action === 'apply'
          ? 'Valider cet inventaire et appliquer les écarts au stock ? Cette opération est définitive.'
          : 'Annuler cet inventaire ? Aucun stock ne sera modifié.',
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result =
        action === 'apply'
          ? await window.magasin.inventory.apply(selected.id)
          : await window.magasin.inventory.cancel(selected.id)
      if (!result.success) {
        setError(result.message)
        return
      }
      applyUpdatedSession(
        result.data,
        action === 'apply'
          ? `Inventaire #${result.data.id} validé. Les écarts ont été journalisés.`
          : `Inventaire #${result.data.id} annulé sans modifier le stock.`,
      )
    } catch {
      setError('Impossible de terminer cet inventaire.')
    } finally {
      setBusy(false)
    }
  }

  async function openSession(id: number) {
    setLoading(true)
    setError('')
    try {
      const result = await window.magasin.inventory.get(id)
      if (result.success) {
        setSelected(result.data)
        setSelectedId(result.data.id)
      }
      else setError(result.message)
    } catch {
      setError('Impossible d’ouvrir cet inventaire.')
    } finally {
      setLoading(false)
    }
  }

  function handleCountKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') event.currentTarget.blur()
  }

  return (
    <section className="inventory-page">
      <header className="inventory-header">
        <div>
          <span className="eyebrow">GESTION DU STOCK</span>
          <h1>Inventaire physique</h1>
          <p>Comptez les articles par scan ou saisissez les quantités, puis contrôlez les écarts.</p>
        </div>
        <button
          className="primary-action"
          disabled={busy || sessions.some((session) => session.status === 'OPEN')}
          onClick={() => void createInventory()}
          type="button"
        >
          Démarrer un inventaire
        </button>
      </header>

      {error && <p className="error-message" role="alert">{error}</p>}
      {notice && <p className="expenses-notice" role="status">{notice}</p>}

      <section className="inventory-panel">
        <div className="inventory-toolbar">
          <form className="inventory-scan-form" onSubmit={(event) => void scan(event)}>
            <label htmlFor="inventory-scan">Scanner un code-barres ou saisir un SKU</label>
            <div>
              <input
                autoComplete="off"
                autoFocus
                disabled={!selected || selected.status !== 'OPEN' || busy}
                id="inventory-scan"
                onChange={(event) => setScanCode(event.target.value)}
                placeholder="Scannez puis appuyez sur Entrée"
                value={scanCode}
              />
              <button
                className="primary-action"
                disabled={!selected || selected.status !== 'OPEN' || busy || !scanCode.trim()}
                type="submit"
              >
                Compter
              </button>
            </div>
          </form>
          <label className="inventory-search">
            Filtrer la liste
            <input
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Nom, SKU, taille ou couleur"
              value={search}
            />
          </label>
        </div>

        {selected ? (
          <>
            <div className="inventory-session-heading">
              <div>
                <h2>Inventaire #{selected.id} <span className={`inventory-status inventory-status-${selected.status.toLowerCase()}`}>{statusLabel(selected.status)}</span></h2>
                <p>Démarré le {formatDate(selected.createdAt)} par {selected.createdBy}</p>
              </div>
              <div className="inventory-progress">
                <strong>{countedLines} / {selected.lines.length}</strong>
                <span>variantes comptées · {adjustedLines} écart(s)</span>
              </div>
            </div>

            {selected.status === 'OPEN' && (
              <p className="inventory-safety-note">
                Si un mouvement de stock survient pendant le comptage, la validation sera refusée afin d’éviter un écrasement.
              </p>
            )}

            {loading ? (
              <p className="inventory-empty">Chargement de l’inventaire…</p>
            ) : visibleLines.length === 0 ? (
              <p className="inventory-empty">
                {search ? 'Aucune variante ne correspond à la recherche.' : 'Aucune variante à afficher.'}
              </p>
            ) : (
              <div className="inventory-table-wrap">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <th>Produit / variante</th>
                      <th>Code / SKU</th>
                      <th>Stock théorique</th>
                      <th>Quantité comptée</th>
                      <th>Écart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLines.map((line) => (
                      <tr key={line.id}>
                        <td>
                          <strong>{line.productName}</strong>
                          <small>{line.size} · {line.color}</small>
                        </td>
                        <td>
                          <strong>{line.sku}</strong>
                          <small>{line.barcode ?? 'Sans code-barres'}</small>
                        </td>
                        <td>{line.expectedQty}</td>
                        <td>
                          {selected.status === 'OPEN' ? (
                            <input
                              aria-label={`Quantité comptée pour ${line.productName} ${line.size} ${line.color}`}
                              className="inventory-count-input"
                              defaultValue={line.countedQty ?? ''}
                              disabled={busy}
                              inputMode="numeric"
                              min="0"
                              onBlur={(event) => void saveCount(line, event.currentTarget.value)}
                              onKeyDown={handleCountKeyDown}
                              type="number"
                            />
                          ) : (
                            line.countedQty ?? 'Non compté'
                          )}
                        </td>
                        <td className={line.difference === null ? '' : line.difference < 0 ? 'inventory-difference-negative' : line.difference > 0 ? 'inventory-difference-positive' : ''}>
                          {line.difference === null ? '—' : line.difference > 0 ? `+${line.difference}` : line.difference}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {selected.status === 'OPEN' && (
              <div className="inventory-actions">
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => void finishInventory('cancel')}
                  type="button"
                >
                  Annuler l’inventaire
                </button>
                <button
                  className="primary-action"
                  disabled={busy || countedLines === 0}
                  onClick={() => void finishInventory('apply')}
                  type="button"
                >
                  {busy ? 'Validation…' : 'Valider les écarts'}
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="inventory-empty">
            {loading ? 'Chargement des inventaires…' : 'Démarrez un inventaire pour commencer le comptage.'}
          </p>
        )}
      </section>

      {sessions.length > 0 && (
        <section className="inventory-panel">
          <div className="inventory-session-heading">
            <div>
              <h2>Historique des inventaires</h2>
              <p>Les ajustements validés restent traçables dans les mouvements de stock.</p>
            </div>
          </div>
          <div className="inventory-history">
            {sessions.map((session) => (
              <button
                className={selected?.id === session.id ? 'inventory-history-active' : ''}
                key={session.id}
                onClick={() => void openSession(session.id)}
                type="button"
              >
                <strong>#{session.id} · {statusLabel(session.status)}</strong>
                <span>{formatDate(session.createdAt)}</span>
                <small>{session.countedLines}/{session.totalLines} comptées · {session.changedLines} écart(s)</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </section>
  )
}

export default InventoryPage
