// Irish health insurers, plan prices, published benefit tables and the switching comparison.
// Prices: HIA Q4 2025 Market Bulletin, adult prices as at 1 March 2026.
// Benefits: each plan's own table of cover / benefits where one could be read on 28 Nov 2026 (source and date per plan).
// Plans with no `benefits` have not been loaded: Salus shows their price only and never estimates their refunds.
import { type BenefitKey, type Expense, type PlanBenefits, type Policy, CATEGORIES, simulateRefunds } from './rules'

export interface Insurer { id: string; name: string; share: string; claimHow: string; claimMonths: number | null; claimDeadline: string; coolingOff: string; midTerm: string }

export const INSURERS: Record<string, Insurer> = {
  vhi: { id: 'vhi', name: 'Vhi Healthcare', share: '48.3%', claimHow: 'Snap & Send in MyVhi or the Vhi App', claimMonths: 36, claimDeadline: 'Within 3 years of the end of the policy year', coolingOff: '14 days from the policy start (or 2 days after documents issue, if later); at renewal, up to 14 days after the renewal date', midTerm: 'Outside those windows, changes are generally not possible until next renewal' },
  laya: { id: 'laya', name: 'Laya Healthcare', share: '27.1%', claimHow: 'Laya App or Member Area', claimMonths: 12, claimDeadline: 'Within 12 months of the end of the policy year', coolingOff: '14 days from joining or renewal', midTerm: 'Switching insurer mid-contract carries a penalty; cancelling mid-contract means paying the full 12-month cost' },
  ilh: { id: 'ilh', name: 'Irish Life Health', share: '20.6%', claimHow: 'Online Claiming in your Irish Life Health account', claimMonths: 6, claimDeadline: 'Within 6 months of the end of the policy year', coolingOff: '14 days from joining or renewal', midTerm: 'Mid-contract charge: pro-rata levy for the remaining term plus EUR 25 admin fee' },
  level: { id: 'level', name: 'Level Health', share: '1.4%', claimHow: 'See your Level Health policy documents', claimMonths: null, claimDeadline: 'Not published by HIA: check your policy rules', coolingOff: '14 days from joining or renewal, or receipt of documents if later', midTerm: 'Mid-contract charge: pro-rata levy for the remaining term plus EUR 25 admin fee' },
}
export const PRICE_SOURCE = { label: 'HIA Q4 2025 Market Bulletin, adult prices as at 1 Mar 2026', url: 'https://www.hia.ie/sites/default/files/2026-07/2025%20Q4%20Bulletin.pdf' }

export interface Plan { id: string; insurerId: string; name: string; price: number; benefits?: PlanBenefits; tob?: { url: string; effective: string; note?: string } }
const p = (insurerId: string, name: string, price: number, benefits?: Omit<PlanBenefits, 'sourced'>, tob?: Plan['tob']): Plan => ({ id: `${insurerId}:${name}`, insurerId, name, price, benefits: benefits && { ...benefits, sourced: true }, tob })

export const PLANS: Plan[] = [
  p('vhi', 'AdvancedCare Extra Day-to-Day Select', 4013),
  p('vhi', 'Company Plan Plus Level 1.3', 1835),
  p('vhi', 'One + Plan', 1697, { d2d: { excess: 0 }, op: { excess: 100 }, items: { consultant: { perVisit: 60, pool: 'op' }, diagnostic: { perVisit: 40, pool: 'op' }, psych: { perVisit: 25, maxVisits: 6 } } },
    { url: 'https://vhi.ie/downloads/table-of-benefits/LIFOPP', effective: '1 Jan 2025', note: 'No pay-and-claim GP or physio benefit listed' }),
  p('vhi', 'PMI 35 13', 1931),
  p('vhi', 'PublicPlus Care Day-to-Day', 596, { d2d: { excess: 1, cap: 970 }, op: { excess: 100, cap: 970 }, items: { gp: { perVisit: 20, maxVisits: 3 }, physio: { perVisit: 20, maxVisits: 3 }, dental: { perVisit: 20, maxVisits: 3 }, consultant: { perVisit: 60, maxVisits: 3, pool: 'op' } } },
    { url: 'https://www.vhi.ie/pdf/myvhi/TOBPPC%20D2D%20V2%20Oct19.pdf', effective: 'Oct 2019 table; GP and physio amounts match the current Vhi plan page', note: 'EUR 970 maximum is combined across both sections' }),
  p('laya', 'Connect Choice', 1825),
  p('laya', 'Essential Health 300', 1775),
  p('laya', 'Inspire', 1642, { d2d: { excess: 10, cap: 1000 }, items: { gp: { pct: 0.5 }, consultant: { pct: 0.5 }, physio: { pct: 0.5, maxVisits: 10 }, dental: { pct: 0.5, annualMax: 200 }, optical: { pct: 0.5, annualMax: 150 }, diagnostic: { pct: 0.5 }, psych: { pct: 0.5, maxVisits: 10 }, appliance: { pct: 0.5, annualMax: 150 } } },
    { url: 'https://www.layahealthcare.ie/plans/ipid/inspire/index.html', effective: 'Current product document, read 28 Nov 2026' }),
  p('laya', 'Inspire Plus', 1776, { d2d: { excess: 10, cap: 1000 }, items: { gp: { pct: 0.5 }, consultant: { pct: 0.5 }, physio: { pct: 0.5 }, dental: { pct: 0.5 }, optical: { pct: 0.5 }, diagnostic: { pct: 0.5 }, psych: { pct: 0.5, maxVisits: 10 }, appliance: { pct: 0.5, annualMax: 150 } } },
    { url: 'https://www.layahealthcare.ie/plans/ipid/inspire-plus/index.html', effective: 'Current product document, read 28 Nov 2026' }),
  p('laya', 'Simply Connect', 2473),
  p('ilh', '4D Health 2', 2289, { d2d: { excess: 10 }, op: { excess: 1, cap: 4000 }, items: { gp: { pct: 0.5, perVisit: 40 }, consultant: { pct: 0.5, perVisit: 125, pool: 'op' }, physio: { perVisit: 30, maxVisits: 10 }, dental: { pct: 0.5, annualMax: 50 }, optical: { pct: 0.5, annualMax: 75 }, diagnostic: { pct: 0.5, pool: 'op' }, psych: { perVisit: 25, maxVisits: 10 } } },
    { url: 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/4D-Health-2-TOC.pdf', effective: '31 Oct 2026' }),
  p('ilh', 'Benefit', 1450, { d2d: { excess: 0 }, op: { excess: 250, cap: 2000 }, items: { consultant: { perVisit: 60, pool: 'op' }, diagnostic: { perVisit: 20, pool: 'op' } } },
    { url: 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Benefit-TOC.pdf', effective: '1 Jul 2026', note: 'No GP or physio benefit listed' }),
  p('ilh', 'HealthGuide 2', 1768, { d2d: { excess: 1 }, op: { excess: 1, cap: 4000 }, items: { gp: { pct: 0.5 }, consultant: { pct: 0.5, pool: 'op' }, physio: { perVisit: 30, maxVisits: 15 }, dental: { pct: 0.5, annualMax: 175 }, optical: { pct: 0.5, annualMax: 75 }, diagnostic: { pct: 0.5, pool: 'op' }, psych: { perVisit: 50, maxVisits: 10 } } },
    { url: 'https://www.hia.ie/sites/default/files/HealthGuide%202.pdf', effective: '1 Feb 2022', note: 'Older edition held by HIA; check your renewal documents' }),
  p('ilh', 'HealthGuide 3', 2085, { d2d: { excess: 1 }, op: { excess: 1, cap: 4000 }, items: { gp: { pct: 0.75 }, consultant: { perVisit: 75, pool: 'op' }, physio: { perVisit: 40, maxVisits: 15 }, dental: { pct: 0.75, annualMax: 300 }, optical: { pct: 0.75, annualMax: 150 }, diagnostic: { pct: 0.75, pool: 'op' }, psych: { perVisit: 75, maxVisits: 10 } } },
    { url: 'https://www.hia.ie/sites/default/files/HealthGuide%203.pdf', effective: '1 Feb 2022', note: 'Older edition held by HIA; check your renewal documents' }),
  p('ilh', 'Horizon 2', 1876),
  p('level', 'Plan A', 548),
  p('level', 'Plan B 300', 1211, { d2d: { excess: 0 }, op: { excess: 125 }, items: { gp: { perVisit: 30, maxVisits: 1, group: 'one-visit' }, physio: { perVisit: 30, maxVisits: 1, group: 'one-visit' }, psych: { perVisit: 30, maxVisits: 1, group: 'one-visit' }, consultant: { perVisit: 50, pool: 'op' } } },
    { url: 'https://levelhealth.ie/plan-b', effective: 'Plan page, read 28 Nov 2026', note: 'One GP, physio or counselling visit a year in total' }),
  p('level', 'Plan B 300 Day to Day', 1476),
  p('level', 'Plan C', 1743),
  p('level', 'Plan C Day to Day', 2009),
]
export const SOURCED = PLANS.filter(x => x.benefits).length
export const EMPTY_BENEFITS: PlanBenefits = { d2d: { excess: 0 }, items: {}, sourced: false }

/** Indicative band from price only. It does not describe hospital cover. */
export const band = (price: number) => price < 700 ? 1 : price <= 2200 ? 2 : 3
export const BAND_LABEL = ['', 'Entry price band', 'Mid price band', 'Top price band']

export interface SwitchRow { plan: Plan; insurer: Insurer; current: boolean; premium: number; refunds: number | null; netCost: number | null; diff: number | null; band: number; flags: string[] }

/** Runs the member's own last 12 months of care through each plan's published benefits. A comparison, not a recommendation (R1). */
export function compareSwitch(policy: Policy, expenses: Expense[], todayIso: string, adults?: number): SwitchRow[] {
  const from = `${+todayIso.slice(0, 4) - 1}${todayIso.slice(4)}`
  const usage = expenses.filter(e => policy.memberIds.includes(e.patientId) && e.date > from && e.date <= todayIso)
  const members = Math.max(1, adults ?? policy.memberIds.length)
  const run = (b: PlanBenefits) => {
    const out = simulateRefunds(usage.map(e => ({ id: e.id, date: `2000${e.date.slice(4)}`, amount: e.amount, key: CATEGORIES[e.category]?.benefit as BenefitKey | undefined, covered: true, member: e.patientId })), b)
    return Math.round(Object.values(out).reduce((s, n) => s + n, 0))
  }
  const curNet = policy.premium * members - run(policy.benefits)
  const curBand = band(policy.premium)
  return PLANS.map(plan => {
    const current = plan.id === policy.planId
    const premium = (current ? policy.premium : plan.price) * members
    const ben = current ? policy.benefits : plan.benefits
    const refunds = ben ? run(ben) : null
    const b = band(plan.price); const flags: string[] = []
    if (!current) {
      if (plan.insurerId !== policy.insurerId) flags.push('Different insurer: switch at renewal or inside the 14-day cooling-off to avoid a mid-contract penalty (S4)')
      else flags.push('Same insurer: change plan at renewal')
      if (b > curBand) flags.push('Higher price band: upgrade waiting periods can apply to added benefits (S2)')
      if (b < curBand) flags.push('Lower price band: check hospital cover before moving')
      if (plan.tob?.note) flags.push(plan.tob.note)
    }
    return { plan, insurer: INSURERS[plan.insurerId], current, premium, refunds, netCost: refunds == null ? null : premium - refunds, diff: refunds == null ? null : premium - refunds - curNet, band: b, flags }
  }).sort((a, c) => (a.netCost ?? 1e9) - (c.netCost ?? 1e9) || a.premium - c.premium)
}
