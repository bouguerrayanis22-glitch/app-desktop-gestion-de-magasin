import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type {
  AttendanceView,
  EmployeeInput,
  EmployeePayrollView,
  EmployeeView,
  RecordPayrollInput,
  SalaryPaymentView,
} from '../electron/main/employees'

type Section = 'employees' | 'attendance' | 'payroll'
type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LEAVE' | ''
type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CHECK' | 'OTHER'
type AttendanceDraft = { status: AttendanceStatus; checkIn: string; checkOut: string; note: string }
type EmployeeFormState = Omit<ReturnType<typeof emptyEmployee>, 'accountRole'> & {
  accountRole: 'CASHIER' | 'STOCK_MANAGER'
}

const paymentMethods: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', label: 'Espèces' },
  { value: 'BANK_TRANSFER', label: 'Virement' },
  { value: 'CHECK', label: 'Chèque' },
  { value: 'OTHER', label: 'Autre' },
]

function todayKey(): string {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function currentMonthKey(): string {
  return todayKey().slice(0, 7)
}

function formatMoney(value: string): string {
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value))} DA`
}

function formatTime(value: string | null): string {
  return value
    ? new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(value))
    : ''
}

function emptyEmployee() {
  return {
    firstName: '',
    lastName: '',
    phone: '',
    address: '',
    position: '',
    hireDate: todayKey(),
    baseSalary: '0.00',
    commissionRate: '0',
    username: '',
    password: '',
    accountRole: 'CASHIER' as const,
  }
}

function defaultPayrollDraft() {
  return { bonus: '0.00', deductions: '0.00', advancesDeducted: '0.00', method: 'CASH' as PaymentMethod }
}

function EmployeesPage() {
  const [section, setSection] = useState<Section>('employees')
  const [employees, setEmployees] = useState<EmployeeView[]>([])
  const [attendance, setAttendance] = useState<AttendanceView[]>([])
  const [attendanceDrafts, setAttendanceDrafts] = useState<Record<number, AttendanceDraft>>({})
  const [payroll, setPayroll] = useState<EmployeePayrollView[]>([])
  const [payrollDrafts, setPayrollDrafts] = useState<Record<number, ReturnType<typeof defaultPayrollDraft>>>({})
  const [month, setMonth] = useState(currentMonthKey)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<EmployeeFormState>(emptyEmployee)
  const [editingEmployeeId, setEditingEmployeeId] = useState<number | null>(null)
  const [advanceEmployeeId, setAdvanceEmployeeId] = useState<number | null>(null)
  const [advanceAmount, setAdvanceAmount] = useState('0.00')
  const [advanceMethod, setAdvanceMethod] = useState<PaymentMethod>('CASH')
  const [printing, setPrinting] = useState<SalaryPaymentView | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const workDate = todayKey()

  useEffect(() => {
    let active = true
    window.magasin.employees.list()
      .then((result) => {
        if (!active) return
        if (result.success) setEmployees(result.data)
        else setError(result.message)
      })
      .catch(() => {
        if (active) setError('Impossible de charger les employés de la base locale.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadKey])

  useEffect(() => {
    if (section !== 'attendance') return
    let active = true
    window.magasin.attendance.list(workDate)
      .then((result) => {
        if (!active) return
        if (!result.success) {
          setError(result.message)
          return
        }
        setAttendance(result.data)
        setAttendanceDrafts(
          Object.fromEntries(
            result.data.map((record) => [
              record.employeeId,
              {
                status: (record.status ?? '') as AttendanceStatus,
                checkIn: formatTime(record.checkIn),
                checkOut: formatTime(record.checkOut),
                note: record.note ?? '',
              },
            ]),
          ),
        )
      })
      .catch(() => {
        if (active) setError('Impossible de charger les présences.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [section, workDate, reloadKey])

  useEffect(() => {
    if (section !== 'payroll') return
    let active = true
    window.magasin.payroll.list(month)
      .then((result) => {
        if (!active) return
        if (result.success) setPayroll(result.data)
        else {
          setPayroll([])
          setError(result.message)
        }
      })
      .catch(() => {
        if (active) {
          setPayroll([])
          setError('Impossible de calculer la paie depuis la base locale.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [section, month, reloadKey])

  useEffect(() => {
    if (printing) window.setTimeout(() => window.print(), 100)
  }, [printing])

  function startCreate() {
    setEditingEmployeeId(null)
    setForm(emptyEmployee())
    setShowForm(true)
    setError('')
  }

  function startEdit(employee: EmployeeView) {
    setEditingEmployeeId(employee.id)
    setForm({
      ...emptyEmployee(),
      firstName: employee.firstName,
      lastName: employee.lastName,
      phone: employee.phone ?? '',
      address: employee.address ?? '',
      position: employee.position ?? '',
      hireDate: employee.hireDate,
      baseSalary: employee.baseSalary,
      commissionRate: employee.commissionRate,
    })
    setShowForm(true)
    setError('')
  }

  async function saveEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const { username, password, accountRole, ...profile } = form
      const result = editingEmployeeId
        ? await window.magasin.employees.update({ employeeId: editingEmployeeId, employee: profile })
        : await window.magasin.employees.create({
            ...profile,
            username: username.trim() || undefined,
            password: password || undefined,
            accountRole,
          } satisfies EmployeeInput)
      if (!result.success) {
        setError(result.message)
        return
      }
      setShowForm(false)
      setNotice(editingEmployeeId ? 'Les informations de l’employé ont été mises à jour.' : 'Employé ajouté avec succès.')
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible d’enregistrer cet employé.')
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleEmployee(employee: EmployeeView) {
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.employees.setActive({
        employeeId: employee.id,
        active: !employee.active,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setNotice(employee.active ? 'Employé désactivé; son historique est conservé.' : 'Employé réactivé.')
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible de modifier le statut de cet employé.')
    }
  }

  function updateAttendance(employeeId: number, field: keyof AttendanceDraft, value: string) {
    setAttendanceDrafts((drafts) => ({
      ...drafts,
      [employeeId]: { ...(drafts[employeeId] ?? { status: '', checkIn: '', checkOut: '', note: '' }), [field]: value },
    }))
  }

  async function saveAttendance(employee: AttendanceView) {
    const draft = attendanceDrafts[employee.employeeId]
    if (!draft || !draft.status) {
      setError('Choisissez un statut de présence avant d’enregistrer.')
      return
    }
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.attendance.save({
        employeeId: employee.employeeId,
        workDate,
        status: draft.status,
        checkIn: draft.checkIn,
        checkOut: draft.checkOut,
        note: draft.note,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setNotice(`Présence enregistrée pour ${employee.employeeName}.`)
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible d’enregistrer cette présence.')
    } finally {
      setSubmitting(false)
    }
  }

  function updatePayrollDraft(
    employeeId: number,
    field: keyof ReturnType<typeof defaultPayrollDraft>,
    value: string,
  ) {
    setPayrollDrafts((drafts) => ({
      ...drafts,
      [employeeId]: { ...(drafts[employeeId] ?? defaultPayrollDraft()), [field]: value },
    }))
  }

  async function paySalary(employee: EmployeePayrollView) {
    const draft = payrollDrafts[employee.employeeId] ?? defaultPayrollDraft()
    const input: RecordPayrollInput = {
      employeeId: employee.employeeId,
      periodMonth: month,
      ...draft,
    }
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.payroll.record(input)
      if (!result.success) {
        setError(result.message)
        return
      }
      setNotice(`Paie de ${employee.name} enregistrée : ${formatMoney(result.data.net)}.`)
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible d’enregistrer cette paie.')
    } finally {
      setSubmitting(false)
    }
  }

  async function saveAdvance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (advanceEmployeeId === null) return
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const result = await window.magasin.payroll.addAdvance({
        employeeId: advanceEmployeeId,
        amount: advanceAmount,
        method: advanceMethod,
      })
      if (!result.success) {
        setError(result.message)
        return
      }
      setAdvanceEmployeeId(null)
      setNotice('Avance enregistrée; elle sera disponible pour la prochaine retenue de paie.')
      setReloadKey((key) => key + 1)
    } catch {
      setError('Impossible d’enregistrer cette avance.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="employees-page">
      {printing && (
        <article className="salary-slip-print">
          <div className="salary-slip-brand">Maison Magasin · Fiche de paie</div>
          <h1>Fiche de paie</h1>
          <p>Période : {printing.periodMonth}</p>
          <p>Employé : {payroll.find((employee) => employee.employeeId === printing.employeeId)?.name ?? ''}</p>
          <p>Poste : {payroll.find((employee) => employee.employeeId === printing.employeeId)?.position ?? '—'}</p>
          <hr />
          <div><span>Salaire de base</span><strong>{formatMoney(printing.base)}</strong></div>
          <div><span>Commission</span><strong>{formatMoney(printing.commission)}</strong></div>
          <div><span>Prime</span><strong>{formatMoney(printing.bonus)}</strong></div>
          <div><span>Retenues</span><strong>− {formatMoney(printing.deductions)}</strong></div>
          <div><span>Avances remboursées</span><strong>− {formatMoney(printing.advancesDeducted)}</strong></div>
          <hr />
          <div className="salary-slip-total"><span>Net payé · {paymentMethods.find((item) => item.value === printing.method)?.label}</span><strong>{formatMoney(printing.net)}</strong></div>
          <p>Payé le {new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(new Date(printing.paidAt))}</p>
          <p>Enregistré par : {printing.paidBy}</p>
          <button className="secondary-action" onClick={() => setPrinting(null)} type="button">Fermer la fiche</button>
        </article>
      )}

      <header className="employees-header">
        <div>
          <span className="eyebrow">ÉQUIPE ET RÉMUNÉRATION</span>
          <h1>Gestion des employés</h1>
          <p>Employés, pointage quotidien, avances et paie mensuelle.</p>
        </div>
        {section === 'employees' && (
          <button className="primary-action" onClick={startCreate} type="button">＋ Ajouter un employé</button>
        )}
      </header>

      <nav aria-label="Sections employés" className="employees-tabs">
        <button aria-pressed={section === 'employees'} className={section === 'employees' ? 'employees-tab-active' : ''} onClick={() => setSection('employees')} type="button">Employés</button>
        <button aria-pressed={section === 'attendance'} className={section === 'attendance' ? 'employees-tab-active' : ''} onClick={() => { setLoading(true); setSection('attendance') }} type="button">Présences du jour</button>
        <button aria-pressed={section === 'payroll'} className={section === 'payroll' ? 'employees-tab-active' : ''} onClick={() => { setLoading(true); setSection('payroll') }} type="button">Paie et avances</button>
      </nav>

      {notice && <p className="employees-notice" role="status">{notice}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}

      {showForm && section === 'employees' && (
        <section className="employees-panel">
          <div className="section-heading">
            <div><h2>{editingEmployeeId ? 'Modifier l’employé' : 'Nouvel employé'}</h2><p>Les mots de passe de compte sont protégés par hachage.</p></div>
          </div>
          <form className="employee-form" onSubmit={saveEmployee}>
            <label>Prénom<input autoComplete="given-name" maxLength={80} onChange={(event) => setForm({ ...form, firstName: event.target.value })} required value={form.firstName} /></label>
            <label>Nom<input autoComplete="family-name" maxLength={80} onChange={(event) => setForm({ ...form, lastName: event.target.value })} required value={form.lastName} /></label>
            <label>Poste<input maxLength={100} onChange={(event) => setForm({ ...form, position: event.target.value })} value={form.position} /></label>
            <label>Téléphone<input autoComplete="tel" maxLength={40} onChange={(event) => setForm({ ...form, phone: event.target.value })} value={form.phone} /></label>
            <label>Date d’embauche<input onChange={(event) => setForm({ ...form, hireDate: event.target.value })} required type="date" value={form.hireDate} /></label>
            <label>Salaire de base (DA)<input min="0" onChange={(event) => setForm({ ...form, baseSalary: event.target.value })} required step="0.01" type="number" value={form.baseSalary} /></label>
            <label>Commission (%)<input min="0" max="100" onChange={(event) => setForm({ ...form, commissionRate: event.target.value })} required step="0.01" type="number" value={form.commissionRate} /></label>
            <label className="employee-wide-field">Adresse<input maxLength={300} onChange={(event) => setForm({ ...form, address: event.target.value })} value={form.address} /></label>
            {!editingEmployeeId && (
              <>
                <label>Compte utilisateur <span className="optional-label">Optionnel</span><input autoComplete="username" maxLength={32} minLength={3} onChange={(event) => setForm({ ...form, username: event.target.value })} pattern="[A-Za-z0-9._-]+" value={form.username} /></label>
                <label>Mot de passe du compte<input autoComplete="new-password" maxLength={72} minLength={6} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="6 caractères minimum" type="password" value={form.password} /></label>
                <label>Rôle du compte<select onChange={(event) => setForm({ ...form, accountRole: event.target.value as 'CASHIER' | 'STOCK_MANAGER' })} value={form.accountRole}><option value="CASHIER">Vendeur / Caissier</option><option value="STOCK_MANAGER">Magasinier</option></select></label>
              </>
            )}
            <div className="employee-form-actions">
              <button className="primary-action" disabled={submitting} type="submit">{submitting ? 'Enregistrement…' : 'Enregistrer'}</button>
              <button className="secondary-action" onClick={() => setShowForm(false)} type="button">Annuler</button>
            </div>
          </form>
        </section>
      )}

      {section === 'employees' && (
        <section className="employees-panel">
          <div className="section-heading"><div><h2>Équipe</h2><p>{employees.filter((employee) => employee.active).length} employé(s) actif(s)</p></div></div>
          {loading ? <p className="statistics-empty">Chargement des employés…</p> : employees.length ? (
            <div className="employees-table-wrap"><table className="employees-table">
              <thead><tr><th>Employé</th><th>Poste</th><th>Salaire de base</th><th>Commission</th><th>Compte</th><th>Statut</th><th>Actions</th></tr></thead>
              <tbody>{employees.map((employee) => (
                <tr key={employee.id}>
                  <td><strong>{employee.fullName}</strong><small>Depuis le {employee.hireDate}</small></td>
                  <td>{employee.position || '—'}</td>
                  <td>{formatMoney(employee.baseSalary)}</td>
                  <td>{employee.commissionRate} %</td>
                  <td>{employee.account?.username ?? 'Aucun'}</td>
                  <td><span className={employee.active ? 'employee-status-active' : 'employee-status-inactive'}>{employee.active ? 'Actif' : 'Inactif'}</span></td>
                  <td className="employee-actions">
                    <button className="secondary-action" onClick={() => startEdit(employee)} type="button">Modifier</button>
                    <button className="text-button" onClick={() => void toggleEmployee(employee)} type="button">{employee.active ? 'Désactiver' : 'Réactiver'}</button>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <p className="statistics-empty">Aucun employé enregistré. Ajoutez votre premier employé.</p>}
        </section>
      )}

      {section === 'attendance' && (
        <section className="employees-panel">
          <div className="section-heading"><div><h2>Pointage du jour</h2><p>{workDate} · arrivée, départ, absences et congés</p></div></div>
          {loading ? <p className="statistics-empty">Chargement des présences…</p> : attendance.length ? (
            <div className="employees-table-wrap"><table className="employees-table attendance-table">
              <thead><tr><th>Employé</th><th>Statut</th><th>Arrivée</th><th>Départ</th><th>Note</th><th></th></tr></thead>
              <tbody>{attendance.map((employee) => {
                const draft = attendanceDrafts[employee.employeeId] ?? { status: '', checkIn: '', checkOut: '', note: '' }
                return <tr key={employee.employeeId}>
                  <td><strong>{employee.employeeName}</strong><small>{employee.position ?? ''}</small></td>
                  <td><select aria-label={`Statut de ${employee.employeeName}`} onChange={(event) => updateAttendance(employee.employeeId, 'status', event.target.value)} value={draft.status}><option value="">À pointer</option><option value="PRESENT">Présent</option><option value="ABSENT">Absent</option><option value="LEAVE">Congé</option></select></td>
                  <td><input aria-label={`Arrivée de ${employee.employeeName}`} disabled={draft.status !== 'PRESENT'} onChange={(event) => updateAttendance(employee.employeeId, 'checkIn', event.target.value)} type="time" value={draft.checkIn} /></td>
                  <td><input aria-label={`Départ de ${employee.employeeName}`} disabled={draft.status !== 'PRESENT'} onChange={(event) => updateAttendance(employee.employeeId, 'checkOut', event.target.value)} type="time" value={draft.checkOut} /></td>
                  <td><input aria-label={`Note de ${employee.employeeName}`} maxLength={500} onChange={(event) => updateAttendance(employee.employeeId, 'note', event.target.value)} value={draft.note} /></td>
                  <td><button className="secondary-action" disabled={submitting || !draft.status} onClick={() => void saveAttendance(employee)} type="button">Enregistrer</button></td>
                </tr>
              })}</tbody>
            </table></div>
          ) : <p className="statistics-empty">Aucun employé actif à pointer.</p>}
        </section>
      )}

      {section === 'payroll' && (
        <>
          <header className="employees-payroll-header">
            <label className="statistics-month">Mois de paie<input aria-label="Mois de paie" onChange={(event) => { setLoading(true); setMonth(event.target.value); setError('') }} type="month" value={month} /></label>
          </header>
          {advanceEmployeeId !== null && (
            <section className="employees-panel">
              <form className="employee-form" onSubmit={saveAdvance}>
                <h2>Nouvelle avance — {employees.find((employee) => employee.id === advanceEmployeeId)?.fullName}</h2>
                <label>Montant (DA)<input min="0.01" onChange={(event) => setAdvanceAmount(event.target.value)} required step="0.01" type="number" value={advanceAmount} /></label>
                <label>Mode de versement<select onChange={(event) => setAdvanceMethod(event.target.value as PaymentMethod)} value={advanceMethod}>{paymentMethods.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}</select></label>
                <div className="employee-form-actions"><button className="primary-action" disabled={submitting} type="submit">Enregistrer l’avance</button><button className="secondary-action" onClick={() => setAdvanceEmployeeId(null)} type="button">Annuler</button></div>
              </form>
            </section>
          )}
          {loading ? <p className="statistics-empty">Calcul des commissions et avances…</p> : payroll.length ? (
            <section className="employees-panel">
              <div className="section-heading"><div><h2>Calcul mensuel</h2><p>Commission calculée sur les ventes nettes des retours · taux appliqué selon la fiche employé</p></div></div>
              <div className="employees-table-wrap"><table className="employees-table payroll-table">
                <thead><tr><th>Employé</th><th>Base</th><th>Ventes nettes</th><th>Commission</th><th>Avances dues</th><th>Prime</th><th>Retenues</th><th>Avances déduites</th><th>Mode</th><th>Paie</th></tr></thead>
                <tbody>{payroll.map((employee) => {
                  const draft = payrollDrafts[employee.employeeId] ?? defaultPayrollDraft()
                  return <tr key={employee.employeeId}>
                    <td><strong>{employee.name}</strong><small>{employee.position ?? ''} · {employee.commissionRate} %</small></td>
                    <td>{formatMoney(employee.baseSalary)}</td>
                    <td>{formatMoney(employee.salesRevenue)}<small>Retours : {formatMoney(employee.returns)}</small></td>
                    <td>{formatMoney(employee.commission)}</td>
                    <td>{formatMoney(employee.outstandingAdvances)}<button className="text-button" onClick={() => { setAdvanceEmployeeId(employee.employeeId); setAdvanceAmount('0.00') }} type="button">＋ Avance</button></td>
                    <td><input aria-label={`Prime ${employee.name}`} disabled={Boolean(employee.paid)} min="0" onChange={(event) => updatePayrollDraft(employee.employeeId, 'bonus', event.target.value)} step="0.01" type="number" value={draft.bonus} /></td>
                    <td><input aria-label={`Retenues ${employee.name}`} disabled={Boolean(employee.paid)} min="0" onChange={(event) => updatePayrollDraft(employee.employeeId, 'deductions', event.target.value)} step="0.01" type="number" value={draft.deductions} /></td>
                    <td><input aria-label={`Avances déduites ${employee.name}`} disabled={Boolean(employee.paid)} max={employee.outstandingAdvances} min="0" onChange={(event) => updatePayrollDraft(employee.employeeId, 'advancesDeducted', event.target.value)} step="0.01" type="number" value={draft.advancesDeducted} /></td>
                    <td><select aria-label={`Mode de paiement ${employee.name}`} disabled={Boolean(employee.paid)} onChange={(event) => updatePayrollDraft(employee.employeeId, 'method', event.target.value)} value={draft.method}>{paymentMethods.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}</select></td>
                    <td>{employee.paid ? <div className="payroll-paid"><strong>{formatMoney(employee.paid.net)}</strong><small>Payé</small><button className="text-button" onClick={() => setPrinting(employee.paid)} type="button">Fiche de paie</button></div> : <button className="primary-action" disabled={submitting} onClick={() => void paySalary(employee)} type="button">Payer</button>}</td>
                  </tr>
                })}</tbody>
              </table></div>
            </section>
          ) : <section className="employees-panel"><p className="statistics-empty">Aucun employé actif pour cette période.</p></section>}
        </>
      )}
    </section>
  )
}

export default EmployeesPage
