// Salus rules engine. Deterministic: the model reads receipts, this code decides.
// Every decision carries a rule ID that maps to RULES below (source + verification level).
// Rules verified against Revenue, HSE and HIA pages on 28 Nov 2026.

export type Verif = 'official' | 'derived' | 'plan'
export interface Rule { id: string; title: string; detail: string; source: string; url: string; verif: Verif }

const REV_Q = 'https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/health-and-age/health-expenses/what-are-qualifying-expenses.aspx'
const REV_C = 'https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/health-and-age/health-expenses/how-do-you-claim-health-expenses.aspx'
const REV_O = 'https://www.revenue.ie/en/life-events-and-personal-circumstances/illness-and-injury/health-expenses.aspx'
const REV_D = 'https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/health-and-age/health-expenses/dental-expenses.aspx'
const HIA_C = 'https://www.hia.ie/information/claims-and-excesses'
const HIA_S = 'https://www.hia.ie/node/1044'

export const RULES: Record<string, Rule> = {
  T1: { id: 'T1', title: 'Relief rate', detail: 'Health expenses get relief at the standard rate (20%). Nursing home expenses get relief at your highest rate (up to 40%).', source: 'Revenue', url: REV_O, verif: 'official' },
  T2: { id: 'T2', title: 'Registered practitioner', detail: 'Care must be carried out, or advised, by a registered practitioner.', source: 'Revenue', url: REV_Q, verif: 'official' },
  T3: { id: 'T3', title: 'Qualifying care', detail: 'Doctor and consultant fees, maternity care, diagnostic procedures, hospital services, ambulance, IVF, psychologist or psychotherapist treatment and nursing home care qualify.', source: 'Revenue', url: REV_Q, verif: 'official' },
  T4: { id: 'T4', title: 'Needs prescription, referral or advice', detail: 'Drugs and medicines, physiotherapy and similar treatment, podiatry, orthoptic treatment, coeliac and diabetic diet costs and medical appliances qualify only if prescribed, referred or advised by a practitioner.', source: 'Revenue', url: REV_Q, verif: 'official' },
  T5: { id: 'T5', title: 'Common Conditions Service', detail: 'Pharmacist consultations and medicines under the Common Conditions Service qualify (Revenue practice since March 2026).', source: 'Revenue', url: REV_Q, verif: 'official' },
  T6: { id: 'T6', title: 'Excluded expenses', detail: 'Routine dental care (fillings, cleaning, extractions, dentures), routine eye care (such as eye tests) and cosmetic procedures do not qualify.', source: 'Revenue', url: REV_D, verif: 'official' },
  T7: { id: 'T7', title: 'Non-routine dental needs a Med 2', detail: 'Crowns, veneers, orthodontics, bridgework and surgical wisdom tooth extraction qualify. Your dentist must complete a Form Med 2.', source: 'Revenue', url: REV_D, verif: 'official' },
  T8: { id: 'T8', title: 'Net of insurer and State refunds', detail: 'No relief on amounts received, or due, from an insurance policy, the HSE or compensation. Claim your insurer first, then tax relief on the rest.', source: 'Revenue', url: REV_O, verif: 'official' },
  T9: { id: 'T9', title: 'The payer claims', detail: 'You can claim for your own expenses, a family member\'s or any individual\'s, as long as you paid for them.', source: 'Revenue', url: REV_O, verif: 'official' },
  T10: { id: 'T10', title: 'Refund limited to tax paid', detail: 'Relief is given as a tax refund. To benefit, you must have paid tax in the relevant year.', source: 'Revenue', url: REV_C, verif: 'official' },
  T11: { id: 'T11', title: 'Four-year time limit', detail: 'You can claim for the last four years. Expenses from year Y must be claimed by 31 December of year Y+4.', source: 'Revenue', url: REV_C, verif: 'official' },
  T12: { id: 'T12', title: 'Keep receipts six years', detail: 'Keep original receipts for six years. You do not submit them unless Revenue asks.', source: 'Revenue', url: REV_C, verif: 'official' },
  T13: { id: 'T13', title: 'How to claim', detail: 'Form Med 1 no longer exists. PAYE taxpayers claim in myAccount (Income Tax Return or in real time). Self-assessed taxpayers claim through ROS.', source: 'Revenue', url: REV_C, verif: 'official' },
  P1: { id: 'P1', title: 'Premium tax relief is automatic', detail: 'Health insurance premium relief is given at source: 20% of the lesser of the premium or EUR 1,000 per adult (EUR 500 per child). Nothing to claim.', source: 'Revenue', url: 'https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/health-and-age/medical-insurance-premiums/trs-from-010126.aspx', verif: 'official' },
  P2: { id: 'P2', title: 'Drugs Payment Scheme cap', detail: 'Under the DPS you or your family pay no more than EUR 80 per calendar month for approved prescribed medicines.', source: 'HSE', url: 'https://www2.hse.ie/services/schemes-allowances/drugs-payment-scheme/drugs-payment-scheme', verif: 'official' },
  P4: { id: 'P4', title: 'Outpatient excess and limits', detail: 'You pay outpatient costs upfront and claim back. Most plans apply an annual outpatient excess and a yearly outpatient limit. Exact amounts come from your plan\'s table of benefits.', source: 'HIA', url: HIA_C, verif: 'official' },
  P5: { id: 'P5', title: 'Insurer claim deadlines', detail: 'Outpatient claims: Vhi within 3 years of the end of the policy year, Laya within 12 months, Irish Life Health within 6 months.', source: 'HIA', url: HIA_C, verif: 'official' },
  S1: { id: 'S1', title: 'Community rating', detail: 'Insurers must charge everyone the same for a given plan regardless of age, gender, health status or medical history, whether joining, renewing or switching.', source: 'HIA', url: HIA_S, verif: 'official' },
  S2: { id: 'S2', title: 'Waiting periods carry over', detail: 'With continuous cover, waiting periods already served are protected when you move to a plan with similar benefits. Higher benefits can bring upgrade waiting periods.', source: 'HIA', url: 'https://www.hia.ie/sites/default/files/2025-02/hia-health-insurance-explained.pdf', verif: 'official' },
  S3: { id: 'S3', title: 'Never leave a gap over 13 weeks', detail: 'A break in cover of more than 13 weeks restarts new-customer waiting periods and, from age 35, can add a Lifetime Community Rating loading.', source: 'HIA', url: 'https://www.hia.ie/sites/default/files/2025-02/hia-health-insurance-explained.pdf', verif: 'official' },
  S4: { id: 'S4', title: '14-day cooling-off', detail: 'All four insurers give a 14-day cooling-off period around joining or renewal. Switching insurer mid-contract usually carries a penalty.', source: 'HIA', url: HIA_S, verif: 'official' },
  R1: { id: 'R1', title: 'Regulated advice boundary', detail: 'A personal recommendation on an insurance contract is regulated advice (S.I. 229/2018). Salus shows comparisons and refers you to an authorised broker.', source: 'Irish Statute Book', url: 'https://www.irishstatutebook.ie/2018/en/si/0229.html', verif: 'official' },
}

export type Gate = 'direct' | 'evidence' | 'excluded'
export type BenefitKey = 'gp' | 'consultant' | 'physio' | 'diagnostic' | 'psych' | 'dental' | 'optical' | 'appliance'
export interface CatMeta { label: string; gate: Gate; rule: string; benefit?: BenefitKey; dps?: boolean; nursing?: boolean; evidence?: string }

export const CATEGORIES: Record<string, CatMeta> = {
  gp: { label: 'GP visit', gate: 'direct', rule: 'T3', benefit: 'gp' },
  consultant: { label: 'Consultant', gate: 'direct', rule: 'T3', benefit: 'consultant' },
  diagnostic: { label: 'Scan or test', gate: 'direct', rule: 'T3', benefit: 'diagnostic' },
  hospital: { label: 'Hospital or clinic', gate: 'direct', rule: 'T3' },
  maternity: { label: 'Maternity care', gate: 'direct', rule: 'T3' },
  psych: { label: 'Psychologist or psychotherapist', gate: 'direct', rule: 'T3', benefit: 'psych' },
  rx: { label: 'Prescription medicines', gate: 'direct', rule: 'T4', dps: true },
  ccs: { label: 'Pharmacist consultation (Common Conditions)', gate: 'direct', rule: 'T5' },
  otc: { label: 'Non-prescription pharmacy items', gate: 'excluded', rule: 'T4' },
  physio: { label: 'Physio, chiropractor or osteopath', gate: 'evidence', rule: 'T4', benefit: 'physio', evidence: 'GP referral' },
  podiatry: { label: 'Podiatry or chiropody', gate: 'evidence', rule: 'T4', evidence: 'GP referral' },
  appliance: { label: 'Medical appliance (e.g. hearing aid)', gate: 'evidence', rule: 'T4', benefit: 'appliance', evidence: 'Practitioner advice' },
  diet: { label: 'Coeliac or diabetic diet', gate: 'evidence', rule: 'T4', evidence: 'Practitioner advice' },
  dental_nonroutine: { label: 'Dental: crown, braces, bridge', gate: 'evidence', rule: 'T7', evidence: 'Form Med 2' },
  dental_routine: { label: 'Dental: check-up, cleaning, filling', gate: 'excluded', rule: 'T6', benefit: 'dental' },
  optical_routine: { label: 'Eye test or glasses', gate: 'excluded', rule: 'T6', benefit: 'optical' },
  cosmetic: { label: 'Cosmetic procedure', gate: 'excluded', rule: 'T6' },
  child_therapy: { label: 'Child speech therapy or educational psychology', gate: 'direct', rule: 'T3' },
  nursing_home: { label: 'Nursing home', gate: 'direct', rule: 'T1', nursing: true },
}

export interface Person { id: string; name: string; taxStatus: 'PAYE' | 'self' | 'none'; taxPaid: number; marginal: 0.2 | 0.4; dps: boolean; medicalCard?: boolean; child?: boolean; note?: string; /** people sharing one Drugs Payment Scheme family cap */ dpsGroup?: string }
/** One line of a table of cover. pct with perVisit = "50% up to EUR 40 per visit"; annualMax = yearly limit for this benefit. */
export interface Benefit { perVisit?: number; pct?: number; maxVisits?: number; annualMax?: number; pool?: 'op' | 'd2d'; group?: string }
export interface Pool { excess: number; cap?: number }
/** d2d = day-to-day section; op = separate out-patient section where the plan has one (own excess and limit). */
export interface PlanBenefits { d2d: Pool; op?: Pool; items: Partial<Record<BenefitKey, Benefit>>; sourced: boolean }
export const BENEFIT_NAME: Record<BenefitKey, string> = { gp: 'GP visit', consultant: 'Consultant', physio: 'Physiotherapist', diagnostic: 'Scans and tests', psych: 'Psychologist', dental: 'Dentist (routine)', optical: 'Optical', appliance: 'Hearing benefit' }
export function describeBenefit(b?: Benefit): string {
  if (!b) return 'Not covered'
  const e = (n: number) => `EUR ${n}`
  let t = b.pct != null ? `${Math.round(b.pct * 100)}% of the cost${b.perVisit != null ? ` up to ${e(b.perVisit)} per visit` : ''}` : `${e(b.perVisit ?? 0)} per visit`
  if (b.maxVisits != null) t += `, ${b.maxVisits} visit${b.maxVisits > 1 ? 's' : ''} a year`
  if (b.annualMax != null) t += `, up to ${e(b.annualMax)} a year`
  return t
}
export interface Policy { id: string; insurerId: string; planId: string; planName: string; memberNo?: string; renewal: string; memberIds: string[]; premium: number; benefits: PlanBenefits }
export interface Household { people: Person[]; policies: Policy[] }
export const policyOf = (hh: Household, personId: string) => hh.policies.find(p => p.memberIds.includes(personId))
export interface Expense {
  id: string; date: string; provider: string; category: string; amount: number
  patientId: string; payerId: string; evidence?: boolean; evidenceDoc?: string; registered?: boolean
  insurerRefundActual?: number; claim?: 'submitted' | 'paid'; claimRef?: string; taxRef?: string; source: 'email' | 'upload' | 'camera' | 'manual'
}
export type Status = 'qualifies' | 'needs_evidence' | 'excluded'
export interface Line {
  e: Expense; year: number; status: Status; ruleId: string; reason: string
  insurerRefund: number; insurerBasis: 'actual' | 'expected' | 'none' | 'closed'; insurerDeadline?: string
  dpsOver: number; net: number; potential: number; nursing: boolean; expires: string; policyId?: string
}

const r2 = (n: number) => Math.round(n * 100) / 100
export const DPS_CAP = 80
export const STANDARD_RATE = 0.2
export const today = () => new Date().toISOString().slice(0, 10)

export function addMonths(iso: string, m: number) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10)
}
/** End of the policy year an expense falls in: first renewal anniversary after the expense date. */
export function policyYearEnd(date: string, renewal: string) {
  const md = renewal.slice(4); let y = +date.slice(0, 4)
  if (`${y}${md}` <= date) y += 1
  return `${y}${md}`
}

export interface RefundItem { id: string; date: string; amount: number; key?: BenefitKey; actual?: number; covered: boolean; /** excess, visit counts and limits are per member, per year */ member?: string }
/** Runs outpatient items through a plan: benefit amount, visit and yearly limits, then the pool's annual excess and cap (HIA method, P4). */
export function simulateRefunds(items: RefundItem[], b: PlanBenefits): Record<string, number> {
  const out: Record<string, number> = {}
  const years: Record<string, { visits: Record<string, number>; used: Record<string, number>; pools: Record<string, { raw: number; paid: number }> }> = {}
  for (const it of [...items].sort((a, c) => a.date.localeCompare(c.date))) {
    if (it.actual != null) { out[it.id] = r2(it.actual); continue }
    const ben = it.key ? b.items[it.key] : undefined
    if (!it.covered || !ben) { out[it.id] = 0; continue }
    const st = (years[`${it.date.slice(0, 4)}:${it.member ?? ''}`] ??= { visits: {}, used: {}, pools: {} })
    const g = ben.group ?? it.key!
    const n = st.visits[g] ?? 0
    if (ben.maxVisits != null && n >= ben.maxVisits) { out[it.id] = 0; continue }
    let raw = ben.pct != null ? Math.min(it.amount * ben.pct, ben.perVisit ?? Infinity) : Math.min(ben.perVisit ?? 0, it.amount)
    if (ben.annualMax != null) raw = Math.min(raw, Math.max(0, ben.annualMax - (st.used[g] ?? 0)))
    if (raw <= 0) { out[it.id] = 0; continue }
    st.visits[g] = n + 1; st.used[g] = (st.used[g] ?? 0) + raw
    const key = ben.pool === 'op' && b.op ? 'op' : 'd2d'; const cfg = key === 'op' ? b.op! : b.d2d
    const pl = (st.pools[key] ??= { raw: 0, paid: 0 })
    pl.raw += raw
    let pay = Math.max(0, pl.raw - cfg.excess) - pl.paid
    pay = Math.max(0, Math.min(pay, (cfg.cap ?? Infinity) - pl.paid))
    pl.paid += pay; out[it.id] = r2(pay)
  }
  return out
}

export interface LedgerOpts { today: string; /** insurer id -> months after policy year end to claim */ claimMonths?: Record<string, number | null> }

export function buildLedger(expenses: Expense[], hh: Household, opts: LedgerOpts): Line[] {
  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date))
  const meta = (e: Expense) => CATEGORIES[e.category] ?? CATEGORIES.gp
  const deadline = (e: Expense) => { const pol = policyOf(hh, e.patientId); const m = pol ? opts.claimMonths?.[pol.insurerId] : null; return pol && m != null ? addMonths(policyYearEnd(e.date, pol.renewal), m) : undefined }
  const closed = (e: Expense) => { const d = deadline(e); return !!d && d < opts.today && e.insurerRefundActual == null && !e.claim }
  const refunds: Record<string, number> = {}
  for (const pol of hh.policies) Object.assign(refunds, simulateRefunds(sorted.filter(e => pol.memberIds.includes(e.patientId)).map(e => ({
    id: e.id, date: e.date, amount: e.amount, key: meta(e).benefit, actual: e.insurerRefundActual, covered: !closed(e), member: e.patientId,
  })), pol.benefits))
  const dpsMonth: Record<string, number> = {}
  return sorted.map(e => {
    const m = meta(e); const year = +e.date.slice(0, 4)
    const patient = hh.people.find(p => p.id === e.patientId); const pol = policyOf(hh, e.patientId)
    let dpsOver = 0
    if (m.dps && patient?.dps) {
      const k = `${patient.dpsGroup ?? e.patientId}:${e.date.slice(0, 7)}`; const before = dpsMonth[k] ?? 0
      dpsOver = r2(Math.max(0, e.amount - Math.max(0, DPS_CAP - before))); dpsMonth[k] = before + e.amount
    }
    const insurerRefund = refunds[e.id] ?? 0
    const insurerBasis: Line['insurerBasis'] = e.insurerRefundActual != null ? 'actual' : pol && m.benefit && pol.benefits.items[m.benefit] ? (closed(e) ? 'closed' : insurerRefund > 0 ? 'expected' : 'none') : 'none'
    let status: Status = 'qualifies'; let ruleId = m.rule; let reason = RULES[m.rule].title
    if (e.registered === false) { status = 'excluded'; ruleId = 'T2'; reason = 'Provider is not a registered practitioner' }
    else if (m.gate === 'excluded') { status = 'excluded'; reason = `${m.label} does not qualify for tax relief` }
    else if (m.gate === 'evidence' && !e.evidence) { status = 'needs_evidence'; reason = `Needs: ${m.evidence}` }
    const potential = r2(Math.max(0, e.amount - insurerRefund - dpsOver))
    return {
      e, year, status, ruleId, reason, insurerRefund, insurerBasis, insurerDeadline: deadline(e), dpsOver,
      net: status === 'qualifies' ? potential : 0, potential: status === 'excluded' ? 0 : potential,
      nursing: !!m.nursing, expires: `${year + 4}-12-31`, policyId: pol?.id,
    }
  })
}

/** Mirrors the health expenses panel of Revenue's Form 12: (1) nursing home, (2) non-routine dental, (3) other, less sums received or receivable. */
export interface HealthForm { nursing: number; dental: number; other: number; total: number; insurer: number; state: number; net: number }
export interface PayerSummary { person: Person; claimable: number; nursing: number; reliefGross: number; relief: number; stranded: number; form: HealthForm; lines: Line[] }
export interface Summary { year: number; paid: number; insurer: number; excluded: number; pending: number; claimable: number; relief: number; stranded: number; payers: PayerSummary[]; expires: string }

/** Whole household for a year, or (with patientId) only the care of one person. Relief always goes to whoever paid. */
export function summarise(lines: Line[], hh: Household, year: number, patientId?: string | null): Summary {
  const all = lines.filter(l => l.year === year); const ls = patientId ? all.filter(l => l.e.patientId === patientId) : all
  const sum = (f: (l: Line) => number) => r2(ls.reduce((s, l) => s + f(l), 0))
  const gross = (person: Person, src: Line[]) => src.reduce((s, l) => s + l.net * (l.nursing ? person.marginal : STANDARD_RATE), 0) // T1
  const payers = hh.people.map(person => {
    const full = gross(person, all.filter(l => l.e.payerId === person.id))
    const ratio = full > 0 ? Math.min(full, Math.max(0, person.taxPaid)) / full : 0 // T10, shared pro rata across the people cared for
    const mine = ls.filter(l => l.e.payerId === person.id)
    const std = r2(mine.filter(l => !l.nursing).reduce((s, l) => s + l.net, 0))
    const nursing = r2(mine.filter(l => l.nursing).reduce((s, l) => s + l.net, 0))
    const reliefGross = r2(gross(person, mine)); const relief = r2(reliefGross * ratio)
    const q = mine.filter(l => l.status === 'qualifies'); const g = (f: (l: Line) => boolean) => r2(q.filter(f).reduce((s, l) => s + l.e.amount, 0))
    const form: HealthForm = { nursing: g(l => l.nursing), dental: g(l => l.e.category === 'dental_nonroutine'), other: g(l => !l.nursing && l.e.category !== 'dental_nonroutine'), total: g(() => true), insurer: r2(q.reduce((s, l) => s + l.insurerRefund, 0)), state: r2(q.reduce((s, l) => s + l.dpsOver, 0)), net: r2(std + nursing) }
    return { person, claimable: r2(std + nursing), nursing, reliefGross, relief, stranded: r2(reliefGross - relief), form, lines: q }
  }).filter(p => p.claimable > 0)
  return {
    year, paid: sum(l => l.e.amount), insurer: sum(l => l.insurerRefund),
    excluded: sum(l => l.status === 'excluded' ? l.e.amount : 0), pending: sum(l => l.status === 'needs_evidence' ? l.potential : 0),
    claimable: sum(l => l.net), relief: r2(payers.reduce((s, p) => s + p.relief, 0)), stranded: r2(payers.reduce((s, p) => s + p.stranded, 0)),
    payers, expires: `${year + 4}-12-31`,
  }
}

/** T9 + T10: relief follows whoever pays. Suggest routing future payments to a household member with unused tax capacity. */
export function routingAdvice(s: Summary, hh: Household): { from: Person; to: Person; amount: number } | null {
  const stuck = s.payers.filter(p => p.stranded > 0).sort((a, b) => b.stranded - a.stranded)[0]
  if (!stuck) return null
  const cap = (p: Person) => p.taxPaid - (s.payers.find(x => x.person.id === p.id)?.relief ?? 0)
  const to = hh.people.filter(p => p.id !== stuck.person.id && cap(p) > 0).sort((a, b) => cap(b) - cap(a))[0]
  return to ? { from: stuck.person, to, amount: r2(Math.min(stuck.stranded, cap(to))) } : null
}

export const eur = (n: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n)
export const fmtDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)
