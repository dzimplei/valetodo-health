import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Users, Home, Plus, List, FileText, Repeat, Settings, Mail, Image as ImageIcon, Upload, Check, X, Shield, Clock, ChevronRight, Trash2, Info, Heart, Sparkles, ExternalLink, Printer } from 'lucide-react'
import { buildLedger, summarise, routingAdvice, CATEGORIES, RULES, eur, fmtDate, daysBetween, describeBenefit, BENEFIT_NAME, today as todayIso, type BenefitKey, type Expense, type Household, type Line, type Person, type Summary, policyOf, type Policy } from './engine/rules'
import { INSURERS, PLANS, PRICE_SOURCE, BAND_LABEL, SOURCED, EMPTY_BENEFITS, compareSwitch } from './engine/insurers'
import physioUrl from './assets/physio.png?inline'
import { FAMILY_HH, FAMILY_EMAIL, FAMILY_CAMERA, FAMILY_ALL, CACHED_EXTRACTION, SIM, isDuplicate } from './data/family'

const CLAIM_MONTHS = Object.fromEntries(Object.values(INSURERS).map(i => [i.id, i.claimMonths]))
const first = (n: string) => n.split(' ')[0]
type Tab = 'home' | 'add' | 'ledger' | 'claims' | 'renew' | 'more'
interface Sources { email: boolean; upload: boolean; camera: boolean }
interface Activity { key: string; text: string; kind: 'scan' | 'read' | 'insurer' | 'tax' | 'hold'; at: number }
interface State { onboarded: boolean; demo: boolean; hh: Household; expenses: Expense[]; sources: Sources; approved: Record<string, boolean>; autopilot: boolean; activity: Activity[]; scanned: { email: boolean; camera: boolean }; account: { name: string; email: string } | null; conn: { rev: Record<string, boolean>; ins: Record<string, boolean> } }
const EMPTY: State = { onboarded: false, demo: false, hh: { people: [], policies: [] }, expenses: [], sources: { email: false, upload: false, camera: false }, approved: {}, autopilot: true, activity: [], scanned: { email: false, camera: false }, account: null, conn: { rev: {}, ins: {} } }
/** Demo start point: signed in, test family entered, accounts connected, no receipts yet. */
const demoState = (): State => ({ ...EMPTY, onboarded: true, demo: true, hh: FAMILY_HH, sources: { email: true, upload: true, camera: true }, account: { name: 'Sarah Murphy', email: 'sarah.murphy@example.com' }, conn: { rev: { sarah: true, david: true }, ins: { laya: true, ilh: true } } })
// ---------- small UI atoms ----------
const Card = ({ children, className = '', onClick }: { children: ReactNode; className?: string; onClick?: () => void }) =>
  <div onClick={onClick} className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200/70 ${onClick ? 'cursor-pointer active:scale-[.99] transition' : ''} ${className}`}>{children}</div>
const Btn = ({ children, onClick, kind = 'primary', disabled, testid, className = '' }: { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'ghost' | 'soft'; disabled?: boolean; testid?: string; className?: string }) =>
  <button data-testid={testid} disabled={disabled} onClick={onClick} className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-[15px] font-semibold transition disabled:opacity-40 ${kind === 'primary' ? 'bg-teal-800 text-white hover:bg-teal-900' : kind === 'soft' ? 'bg-teal-50 text-teal-900 hover:bg-teal-100' : 'text-stone-600 hover:bg-stone-100'} ${className}`}>{children}</button>
const Chip = ({ tone, children }: { tone: 'good' | 'warn' | 'mute' | 'info'; children: ReactNode }) =>
  <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${{ good: 'bg-emerald-50 text-emerald-800', warn: 'bg-amber-50 text-amber-800', mute: 'bg-stone-100 text-stone-500', info: 'bg-sky-50 text-sky-800' }[tone]}`}>{children}</span>
const H = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => <div className="mb-3 mt-1"><h2 className="text-xl font-bold tracking-tight text-stone-900">{children}</h2>{sub && <p className="mt-0.5 text-sm text-stone-500">{sub}</p>}</div>
const RuleLink = ({ id }: { id: string }) => { const r = RULES[id]; return r ? <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 underline decoration-teal-800/30">{r.source} rule {r.id}<ExternalLink size={11} /></a> : null }
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm"><span className="mb-1 block font-medium text-stone-600">{label}</span>{children}</label>
const inputCls = 'w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-[15px] outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20'
const Toggle = ({ on, onChange, label, sub, testid }: { on: boolean; onChange: (v: boolean) => void; label: string; sub?: string; testid?: string }) =>
  <button data-testid={testid} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-3 py-2 text-left">
    <span><span className="block text-[15px] font-medium text-stone-800">{label}</span>{sub && <span className="block text-xs text-stone-500">{sub}</span>}</span>
    <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-teal-700' : 'bg-stone-300'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} /></span>
  </button>

// ---------- receipt extraction (AI when a key is configured, cached demo otherwise) ----------
type Draft = { fields: Partial<Expense>; mode: 'ai' | 'demo' | 'manual'; preview?: string; source: Expense['source'] }
function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(blob) })
}
async function shrink(dataUrl: string): Promise<string> {
  try {
    const img = new Image(); img.src = dataUrl; await img.decode()
    const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const c = document.createElement('canvas')
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.85)
  } catch { return dataUrl }
}
async function extract(blob: Blob, name: string, people: Person[], source: Expense['source']): Promise<Draft> {
  const isImg = blob.type.startsWith('image/')
  const preview = isImg ? await shrink(await toDataUrl(blob)) : undefined
  const payer = (people.find(p => p.taxStatus !== 'none') ?? people[0])?.id
  const hit = Object.keys(CACHED_EXTRACTION).find(k => name.toLowerCase().includes(k))
  const own = (id?: string) => people.some(p => p.id === id) ? id : undefined
  if (hit) { const f = CACHED_EXTRACTION[hit]; return { mode: 'demo', preview, source, fields: { ...f, patientId: own(f.patientId) ?? people[0]?.id, payerId: own(f.payerId) ?? payer } } }
  return { mode: 'manual', preview, source, fields: { date: todayIso(), category: 'gp', patientId: people[0]?.id, payerId: payer } }
}

// ---------- app ----------
export default function App() {
  const [st, setSt] = useState<State>(demoState)
  const [tab, setTab] = useState<Tab>('home')
  const [toast, setToast] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [journey, setJourney] = useState<string | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [review, setReview] = useState(false)
  const [samplePreview, setSamplePreview] = useState(() => new URLSearchParams(location.search).get('receipt') === 'physio')
  const now = todayIso(); const thisYear = +now.slice(0, 4)
  const [year, setYear] = useState(thisYear)
  const [who, setWho] = useState<string | null>(null)
  const lines = useMemo(() => buildLedger(st.expenses, st.hh, { today: now, claimMonths: CLAIM_MONTHS }), [st.expenses, st.hh, now])
  const years = useMemo(() => [...new Set([thisYear, ...lines.map(l => l.year)])].sort((a, b) => b - a), [lines, thisYear])
  const summary = useMemo(() => summarise(lines, st.hh, year, who), [lines, st.hh, year, who])
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(''), 2600) }
  const up = (f: (s: State) => State) => setSt(f)
  const addExpenses = (es: Expense[]) => up(s => ({ ...s, expenses: [...s.expenses, ...es.filter(e => !s.expenses.some(x => x.id === e.id))] }))
  const patch = (id: string, p: Partial<Expense>) => up(s => ({ ...s, expenses: s.expenses.map(e => e.id === id ? { ...e, ...p } : e) }))
  const patchMany = (ids: string[], p: Partial<Expense>) => up(s => ({ ...s, expenses: s.expenses.map(e => ids.includes(e.id) ? { ...e, ...p } : e) }))
  const log = (key: string, text: string, kind: Activity['kind']) => up(s => s.activity.some(a => a.key === key) ? s : ({ ...s, activity: [{ key, text, kind, at: Date.now() }, ...s.activity].slice(0, 60) }))
  const linesRef = useRef(lines); linesRef.current = lines
  const stRef = useRef(st); stRef.current = st
  // Autopilot: one action per tick. Insurer first, then Revenue on what is left, holding anything that lacks a required document.
  useEffect(() => {
    if (!st.onboarded || !st.autopilot) return
    const t = setInterval(() => {
      const cur = stRef.current; const ls = linesRef.current; const nameOf = (id: string) => first(cur.hh.people.find(p => p.id === id)?.name ?? '')
      const ready = ls.filter(l => l.insurerBasis === 'expected' && !l.e.claim)
      for (const l0 of ready) {
        const pol = cur.hh.policies.find(p => p.id === l0.policyId); if (!pol) continue
        const ins = INSURERS[pol.insurerId]
        if (!cur.conn.ins[pol.insurerId]) { log(`wait-ins-${pol.insurerId}`, `Waiting: connect ${ins.name} so claims can be sent`, 'hold'); continue }
        const grp = ready.filter(l => l.policyId === pol.id && l.e.patientId === l0.e.patientId); const ref = mkRef(pol.insurerId)
        patchMany(grp.map(l => l.e.id), { claim: 'submitted', claimRef: ref })
        log(ref, `Insurer claim sent to ${ins.name} for ${nameOf(l0.e.patientId)}: ${grp.length} receipt${grp.length > 1 ? 's' : ''}, ${eur(grp.reduce((a, l) => a + l.insurerRefund, 0))} expected`, 'insurer'); return
      }
      const open = ls.filter(l => l.status === 'qualifies' && !l.e.taxRef && l.net > 0)
      for (const l0 of open) {
        const payer = cur.hh.people.find(p => p.id === l0.e.payerId); if (!payer) continue
        if (payer.taxPaid <= 0) { log(`strand-${payer.id}-${l0.year}`, `Not filed for ${first(payer.name)} (${l0.year}): no income tax paid, so Revenue has nothing to refund`, 'hold'); continue }
        if (!cur.conn.rev[payer.id]) { log(`wait-rev-${payer.id}`, `Waiting: link Revenue for ${first(payer.name)} so tax relief can be filed`, 'hold'); continue }
        const group = open.filter(l => l.e.payerId === payer.id && l.year === l0.year); const ref = mkRef('rev')
        const net = group.reduce((a, l) => a + l.net, 0); const relief = group.reduce((a, l) => a + l.net * (l.nursing ? payer.marginal : 0.2), 0)
        patchMany(group.map(l => l.e.id), { taxRef: ref })
        log(ref, `Filed with Revenue for ${first(payer.name)} (${l0.year}): ${eur(net)} claimed, ${eur(relief)} refund`, 'tax'); return
      }
      for (const g of flagGroups(ls)) log(`hold-${g.key}`, `Held: ${g.lines.length} receipt${g.lines.length > 1 ? 's' : ''} from ${g.lines[0].e.provider} need${g.lines.length > 1 ? '' : 's'} a ${CATEGORIES[g.lines[0].e.category]?.evidence ?? 'document'} before tax filing`, 'hold')
    }, tickMs())
    return () => clearInterval(t)
  }, [st.onboarded, st.autopilot])
  const loadBatch = (k: 'email' | 'camera') => {
    const cur = stRef.current; const list = k === 'email' ? FAMILY_EMAIL : FAMILY_CAMERA; const name = k === 'email' ? 'email inbox' : 'camera roll'
    const pool = [...cur.expenses, ...list]; const dups = list.filter((e, i) => isDuplicate(e, pool.slice(0, cur.expenses.length + i))); const fresh = list.filter(e => !dups.includes(e))
    up(s => ({ ...s, scanned: { ...s.scanned, [k]: true }, expenses: [...s.expenses, ...fresh.filter(e => !s.expenses.some(x => x.id === e.id))] }))
    log(`scan-${k}`, `Checked ${name}: ${fresh.length} medical receipts found, ${eur(fresh.reduce((a, e) => a + e.amount, 0))}`, 'scan')
    dups.forEach(e => log(`dup-${e.id}`, `Duplicate ignored: ${e.provider}, ${eur(e.amount)} is already on file`, 'hold'))
  }
  const attach = (l: Line, doc: string) => {
    const same = (e: Expense) => e.patientId === l.e.patientId && e.category === l.e.category && e.provider === l.e.provider && !e.evidence
    const n = stRef.current.expenses.filter(same).length
    up(s => ({ ...s, expenses: s.expenses.map(e => same(e) ? { ...e, evidence: true, evidenceDoc: doc } : e) }))
    log(`doc-${l.e.id}-${Date.now()}`, `Document received for ${l.e.provider}: ${n} receipt${n > 1 ? 's' : ''} released for filing`, 'read')
  }
  const c: Ctx = { setReview, loadBatch, who, setWho, attach, log, st, up, lines, summary, year, setYear, years, now, thisYear, go: setTab, say, addExpenses, patch, patchMany, setOpen, setDrafts, setJourney, run: setRun, showSample: () => setSamplePreview(true) }

  if (!st.onboarded) return <Shell><Onboarding onDone={s => setSt(s)} /></Shell>
  const openLine = lines.find(l => l.e.id === open); const journeyLine = lines.find(l => l.e.id === journey)
  return (
    <Shell>
      <header className="no-print flex items-center justify-between px-5 pb-2 pt-5">
        <div className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-xl bg-teal-800 text-white"><Heart size={16} fill="currentColor" /></span><span className="text-lg font-bold tracking-tight text-stone-900">Salus</span>{st.demo && <Chip tone="info">Demo data</Chip>}{st.autopilot && <Chip tone="good">Autopilot</Chip>}</div>
        <div className="flex items-center gap-2"><a href="/inbox/setup" className="text-sm font-semibold text-teal-800 underline">Exit test setup</a><button aria-label="More" onClick={() => setTab('more')} className="rounded-full p-2 text-stone-500 hover:bg-stone-200/60"><Settings size={20} /></button></div>
      </header>
      <main key={tab} className="rise flex-1 overflow-y-auto px-5 pb-28">
        {tab === 'home' && <a href="/inbox/claim-demo" className="no-print mb-3 inline-flex items-center gap-2 rounded-xl bg-teal-50 px-4 py-2.5 text-sm font-semibold text-teal-900 hover:bg-teal-100"><FileText size={16} aria-hidden="true" />Try a claim with Copilot</a>}
        {tab === 'home' && <HomeView c={c} />}
        {tab === 'add' && <AddView c={c} />}
        {tab === 'ledger' && <LedgerView c={c} />}
        {tab === 'claims' && <ClaimsView c={c} />}
        {tab === 'renew' && <RenewView c={c} />}
        {tab === 'more' && <MoreView c={c} reset={() => { setSt(demoState()); setTab('home') }} />}
      </main>
      <nav className="no-print absolute inset-x-0 bottom-0 flex justify-around border-t border-stone-200 bg-white/95 px-2 pb-4 pt-2 backdrop-blur">
        {([['home', Home, 'Home'], ['ledger', List, 'Expenses'], ['add', Plus, 'Add'], ['claims', FileText, 'Claims'], ['renew', Repeat, 'Renewal']] as const).map(([id, Icon, label]) =>
          <button key={id} aria-label={label} onClick={() => setTab(id)} className={`flex w-16 flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-medium ${tab === id ? 'text-teal-800' : 'text-stone-400'}`}>
            {id === 'add' ? <span className="-mt-6 grid h-12 w-12 place-items-center rounded-full bg-teal-800 text-white shadow-lg shadow-teal-900/30"><Icon size={24} /></span> : <Icon size={22} />}{label}
          </button>)}
      </nav>
      {openLine && <Sheet onClose={() => setOpen(null)}><Detail l={openLine} c={c} /></Sheet>}
      {drafts[0] && <Sheet onClose={() => setDrafts(d => d.slice(1))}><Review key={drafts.length} d={drafts[0]} c={c} left={drafts.length} done={() => setDrafts(d => d.slice(1))} /></Sheet>}
      {journeyLine && !drafts[0] && <Sheet onClose={() => setJourney(null)}><Journey l={journeyLine} c={c} /></Sheet>}
      {review && <Sheet onClose={() => setReview(false)}><Recap c={c} /></Sheet>}
      {samplePreview && <Sheet onClose={() => {
        setSamplePreview(false)
        if (new URLSearchParams(location.search).has('receipt')) history.replaceState(null, '', location.pathname)
      }}><SampleReceipt /></Sheet>}
      {run && <Runner run={run} onClose={() => setRun(null)} />}
      {toast && <div className="no-print absolute inset-x-5 bottom-24 z-50 rounded-xl bg-stone-900 px-4 py-3 text-center text-sm font-medium text-white shadow-lg rise">{toast}</div>}
    </Shell>
  )
}
interface Ctx {
  showSample: () => void
  st: State; up: (f: (s: State) => State) => void; lines: Line[]; summary: Summary; year: number; setYear: (y: number) => void; years: number[]; now: string; thisYear: number
  setReview: (v: boolean) => void; loadBatch: (k: 'email' | 'camera') => void; who: string | null; setWho: (w: string | null) => void; attach: (l: Line, doc: string) => void; log: (key: string, text: string, kind: Activity['kind']) => void; go: (t: Tab) => void; say: (m: string) => void; addExpenses: (e: Expense[]) => void; patch: (id: string, p: Partial<Expense>) => void; setOpen: (id: string | null) => void; setDrafts: (f: (d: Draft[]) => Draft[]) => void; patchMany: (ids: string[], p: Partial<Expense>) => void; setJourney: (id: string | null) => void; run: (r: Run) => void
}
const Shell = ({ children }: { children: ReactNode }) => <div className="mx-auto flex w-full max-w-[110rem] items-stretch sm:px-5 sm:py-6" style={{ height: '100dvh', minHeight: 560 }}><div className="shell relative flex w-full flex-col overflow-hidden bg-stone-50 sm:rounded-[2rem] sm:shadow-2xl sm:ring-1 sm:ring-stone-300">{children}</div></div>
const Sheet = ({ children, onClose }: { children: ReactNode; onClose: () => void }) =>
  <div className="absolute inset-0 z-40 flex items-end bg-stone-900/40" onClick={onClose}>
    <div className="rise max-h-[88%] w-full overflow-y-auto rounded-t-3xl bg-white p-5 pb-8" onClick={e => e.stopPropagation()}>
      <button aria-label="Close" onClick={onClose} className="float-right rounded-full p-1.5 text-stone-400 hover:bg-stone-100"><X size={20} /></button>{children}
    </div>
  </div>
function SampleReceipt() {
  const { provider, amount, date } = CACHED_EXTRACTION.physio
  return <div className="mx-auto max-w-2xl space-y-3">
    <h2 className="text-xl font-bold text-stone-900">Sample receipt</h2>
    <p className="text-sm text-stone-600">Salus loaded the image and prefilled fields from the test setup.</p>
    <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
      <div><dt className="text-stone-500">Provider</dt><dd className="font-medium">{provider}</dd></div>
      <div><dt className="text-stone-500">Date</dt><dd className="font-medium">{date && fmtDate(date)}</dd></div>
      <div><dt className="text-stone-500">Paid</dt><dd className="font-medium">{amount !== undefined && eur(amount)}</dd></div>
    </dl>
    <img src={physioUrl} alt="Synthetic physiotherapy receipt" className="max-h-[50vh] max-w-full rounded-xl object-contain ring-1 ring-stone-200" />
  </div>
}
interface FlagGroup { key: string; lines: Line[] }
function flagGroups(ls: Line[]): FlagGroup[] {
  const m = new Map<string, Line[]>()
  for (const l of ls) if (l.status === 'needs_evidence') { const k = `${l.e.patientId}|${l.e.provider}|${l.e.category}`; m.set(k, [...(m.get(k) ?? []), l]) }
  return [...m].map(([key, lines]) => ({ key, lines }))
}
const WhoTabs = ({ c }: { c: Ctx }) => c.st.hh.people.length < 2 ? null : <div className="no-print mb-2 flex gap-1.5 overflow-x-auto pb-1">{[null, ...c.st.hh.people].map(p => <button key={p?.id ?? 'all'} data-testid={`who-${p?.id ?? 'all'}`} onClick={() => c.setWho(p?.id ?? null)} className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold ${(p?.id ?? null) === c.who ? 'bg-teal-800 text-white' : 'bg-white text-stone-600 ring-1 ring-stone-200'}`}>{p ? first(p.name) : <><Users size={14} />Family</>}</button>)}</div>
function Evidence({ l, c, n }: { l: Line; c: Ctx; n?: number }) {
  const cat = CATEGORIES[l.e.category]
  if (cat?.gate !== 'evidence') return null
  if (l.e.evidence) return <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-emerald-700"><Check size={15} />{cat.evidence} on file{l.e.evidenceDoc ? `: ${l.e.evidenceDoc}` : ''}</p>
  return <div className="mt-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
    <div className="text-sm font-semibold text-amber-900">Needs a {cat.evidence}{n && n > 1 ? ` (covers all ${n} receipts)` : ''}</div>
    <p className="mt-0.5 text-xs text-amber-800">Revenue requires it before this can be filed. Your insurer claim is not affected. <RuleLink id={cat.rule} /></p>
    <div className="mt-2 grid grid-cols-2 gap-2"><Btn testid={`testdoc-${l.e.id}`} className="!py-2 !text-sm" kind="soft" onClick={() => c.attach(l, `Sample ${cat.evidence} (test document)`)}>Use test document</Btn></div>
  </div>
}
const YearTabs = ({ c }: { c: Ctx }) => <div className="mb-3 flex gap-1.5 overflow-x-auto">{c.years.map(y => <button key={y} onClick={() => c.setYear(y)} className={`rounded-full px-3 py-1 text-sm font-semibold ${y === c.year ? 'bg-stone-900 text-white' : 'bg-stone-200/70 text-stone-600'}`}>{y}</button>)}</div>

// ---------- legal, connections, family editor ----------
const GDPR_URL = 'https://eur-lex.europa.eu/eli/reg/2016/679/oj'; const DPC_URL = 'https://www.dataprotection.ie'
const AGENT_URL = 'https://www.revenue.ie/en/jobs-and-pensions/tax-agent-tax-service/inform-revenue-agent.aspx'
const Ext = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-teal-800 underline decoration-teal-800/30">{children}</a>
const LEGAL: Record<'terms' | 'privacy', { title: string; body: [string, string][] }> = {
  terms: { title: 'Terms of Service', body: [
    ['What Salus does', 'Salus reads the medical receipts you provide, prepares and submits health insurance claims, and prepares and files health expenses tax relief claims with Revenue on your instruction.'],
    ['Your authority', 'You confirm the information you give is accurate, that you hold the receipts, and that you have authority to act for each person you add. A tax claim is made in the name of the person who paid, who remains responsible for it.'],
    ['Autopilot', 'If you switch Autopilot on, you instruct Salus to submit claims without asking each time. Receipts that need a supporting document are held until you provide it. You can switch Autopilot off at any time.'],
    ['Not advice', 'Salus does not give tax, legal, medical or insurance advice. Plan comparisons are information only, not a recommendation.'],
    ['Demo status', 'This is a demonstration build. Insurer and Revenue submissions run in a sandbox and nothing is sent to either.'],
  ] },
  privacy: { title: 'Privacy Notice', body: [
    ['Who is responsible', 'Salus is the data controller for the information you provide. Contact: privacy@salus.example (placeholder).'],
    ['What we process', 'Account details, family members and their relationship to you, health insurance plan and membership numbers, tax status, and medical receipts. Receipts contain data concerning health, a special category under Article 9 GDPR.'],
    ['Why, and our legal basis', 'To provide the service you ask for (Article 6(1)(b), contract). Health data is processed only with your explicit consent (Article 9(2)(a)). Where you add another adult, you confirm you have their permission; for children you act as parent or guardian.'],
    ['Who receives it', 'Your insurer and Revenue, only for claims you instruct. Service providers acting on our instructions for hosting and for reading receipts. We do not sell data or use it for advertising.'],
    ['How long we keep it', 'Receipts and claim records are kept for six years, matching the period Revenue requires you to keep receipts, then deleted. You can delete your account and data sooner.'],
    ['Your rights', 'You can access, correct, delete, restrict or export your data, object to processing, and withdraw consent at any time without affecting earlier processing. You can complain to the Data Protection Commission.'],
    ['Only what is needed', 'Salus keeps receipts and insurer notices. Other emails and photos are ignored and not stored.'],
  ] },
}
const LegalSheet = ({ k, onClose }: { k: 'terms' | 'privacy'; onClose: () => void }) => <Sheet onClose={onClose}>
  <h3 className="pr-8 text-lg font-bold">{LEGAL[k].title}</h3><p className="text-xs text-amber-700">Draft for the demo. To be reviewed by a solicitor before any launch.</p>
  <div className="mt-3 space-y-3">{LEGAL[k].body.map(([h, t]) => <div key={h}><div className="text-sm font-semibold text-stone-900">{h}</div><p className="text-sm leading-snug text-stone-600">{t}</p></div>)}</div>
  <p className="mt-4 text-sm text-stone-600">Read the <Ext href={GDPR_URL}>General Data Protection Regulation</Ext> and your rights at the <Ext href={DPC_URL}>Data Protection Commission</Ext>.</p>
</Sheet>

interface Conn { rev: Record<string, boolean>; ins: Record<string, boolean> }
function Connections({ hh, conn, setConn }: { hh: Household; conn: Conn; setConn: (c: Conn) => void }) {
  const [open, setOpen] = useState<null | { kind: 'rev' | 'ins'; id: string }>(null)
  const payers = hh.people.filter(p => !p.child && p.taxPaid > 0); const insIds = [...new Set(hh.policies.map(p => p.insurerId))]
  const link = (kind: 'rev' | 'ins', id: string) => setConn(kind === 'rev' ? { ...conn, rev: { ...conn.rev, [id]: true } } : { ...conn, ins: { ...conn.ins, [id]: true } })
  const all = payers.every(p => conn.rev[p.id]) && insIds.every(i => conn.ins[i])
  const Item = ({ kind, id, title, sub, on }: { kind: 'rev' | 'ins'; id: string; title: string; sub: string; on: boolean }) => <div className="flex items-center gap-3 py-2.5">
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${kind === 'rev' ? 'bg-emerald-50 text-emerald-800' : 'bg-sky-50 text-sky-700'}`}>{kind === 'rev' ? <FileText size={18} /> : <Shield size={18} />}</span>
    <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-semibold">{title}</div><div className="truncate text-xs text-stone-500">{sub}</div></div>
    {on ? <Chip tone="good">Connected</Chip> : <button data-testid={`connect-${kind}-${id}`} onClick={() => setOpen({ kind, id })} className="rounded-lg bg-teal-800 px-3 py-1.5 text-sm font-semibold text-white">Connect</button>}
  </div>
  const p = open?.kind === 'rev' ? hh.people.find(x => x.id === open.id) : undefined; const ins = open?.kind === 'ins' ? INSURERS[open.id] : undefined
  const pols = ins ? hh.policies.filter(x => x.insurerId === ins.id) : []
  return <>
    {!payers.length && !insIds.length && <p className="text-sm text-stone-500">Add a taxpayer or an insurance plan first.</p>}
    <div className="divide-y divide-stone-100">
      {payers.map(x => <Item key={x.id} kind="rev" id={x.id} title={`Revenue myAccount · ${first(x.name)}`} sub="Files health expenses tax relief" on={!!conn.rev[x.id]} />)}
      {insIds.map(i => <Item key={i} kind="ins" id={i} title={INSURERS[i].name} sub={hh.policies.filter(x => x.insurerId === i).map(x => x.planName).join(', ')} on={!!conn.ins[i]} />)}
    </div>
    {!all && (payers.length > 0 || insIds.length > 0) && <div className="mt-2"><Btn testid="connect-all" kind="soft" onClick={() => setConn({ rev: Object.fromEntries(payers.map(x => [x.id, true])), ins: Object.fromEntries(insIds.map(i => [i, true])) })}>Connect all with test accounts</Btn></div>}
    {open && <Sheet onClose={() => setOpen(null)}>
      <h3 className="pr-8 text-lg font-bold">{p ? `Link Revenue for ${first(p.name)}` : `Connect ${ins?.name}`}</h3>
      {p ? <div className="mt-2 space-y-2 text-sm leading-snug text-stone-600">
        <p>Salus files with Revenue as {first(p.name)}'s tax agent. Salus never asks for a Revenue password.</p>
        <ol className="list-decimal space-y-1 pl-5"><li>Salus sends an agent link request to Revenue.</li><li>{first(p.name)} signs in to their own myAccount and approves it.</li><li>Salus can then file health expenses claims for {first(p.name)}.</li></ol>
        <p><Ext href={AGENT_URL}>How agent links work on revenue.ie</Ext></p>
      </div> : <div className="mt-2 space-y-2 text-sm leading-snug text-stone-600">
        <p>You authorise Salus to submit day-to-day claims on {pols.length > 1 ? 'these policies' : 'this policy'}. You sign in on {ins?.name}'s own site; Salus never sees that password.</p>
        {pols.map(x => <div key={x.id} className="rounded-xl bg-stone-50 p-3"><div className="font-semibold text-stone-800">{x.planName}</div><div className="text-xs">Membership {x.memberNo || 'number not entered'} · {hh.people.filter(m => x.memberIds.includes(m.id)).map(m => first(m.name)).join(', ')}</div></div>)}
      </div>}
      <p className="mt-3 flex gap-1.5 text-[11px] leading-snug text-stone-400"><Shield size={13} className="mt-0.5 shrink-0" />Sandbox: this demo does not contact Revenue or any insurer. Approving here simulates the authorisation.</p>
      <div className="mt-3"><Btn testid="connect-approve" onClick={() => { link(open.kind, open.id); setOpen(null) }}>Approve in sandbox</Btn></div>
    </Sheet>}
  </>
}

function FamilyEditor({ hh, setHh, thisYear }: { hh: Household; setHh: (h: Household) => void; thisYear: number }) {
  const setP = (id: string, p: Partial<Person>) => setHh({ ...hh, people: hh.people.map(x => x.id === id ? { ...x, ...p } : x) })
  const kind = (p: Person) => p.child ? 'child' : p.taxStatus === 'none' ? 'none' : 'PAYE'
  const setKind = (p: Person, k: string) => setP(p.id, k === 'child' ? { child: true, taxStatus: 'none', taxPaid: 0 } : k === 'none' ? { child: false, taxStatus: 'none', taxPaid: 0 } : { child: false, taxStatus: 'PAYE' })
  const setPlan = (pid: string, planId: string) => {
    const pols = hh.policies.map(p => ({ ...p, memberIds: p.memberIds.filter(m => m !== pid) })); const plan = PLANS.find(p => p.id === planId)
    if (plan) { const ex = pols.find(p => p.planId === planId); if (ex) ex.memberIds = [...ex.memberIds, pid]; else pols.push({ id: `pol-${Date.now()}`, insurerId: plan.insurerId, planId: plan.id, planName: plan.name, memberNo: '', renewal: `${thisYear + 1}-01-01`, memberIds: [pid], premium: plan.price, benefits: plan.benefits ?? EMPTY_BENEFITS }) }
    setHh({ ...hh, policies: pols.filter(p => p.memberIds.length) })
  }
  const setPol = (id: string, p: Partial<Policy>) => setHh({ ...hh, policies: hh.policies.map(x => x.id === id ? { ...x, ...p } : x) })
  const remove = (id: string) => setHh({ people: hh.people.filter(p => p.id !== id), policies: hh.policies.map(p => ({ ...p, memberIds: p.memberIds.filter(m => m !== id) })).filter(p => p.memberIds.length) })
  const sm = 'w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-sm outline-none focus:border-teal-700'
  return <div className="space-y-3">
    {hh.people.map((p, i) => { const pol = policyOf(hh, p.id); return <Card key={p.id} className="space-y-2">
      <div className="flex items-center justify-between"><span className="text-xs font-semibold uppercase tracking-wide text-stone-400">{i === 0 ? 'You' : `Family member ${i + 1}`}</span>{i > 0 && <button aria-label={`Remove ${p.name}`} onClick={() => remove(p.id)} className="rounded-full p-1 text-stone-400 hover:bg-stone-100"><Trash2 size={15} /></button>}</div>
      <div className="grid grid-cols-2 gap-2"><input aria-label="Full name" className={sm} placeholder="Full name" value={p.name} onChange={e => setP(p.id, { name: e.target.value })} /><input aria-label="Relationship" className={sm} placeholder="Relationship or age" value={p.note ?? ''} onChange={e => setP(p.id, { note: e.target.value })} /></div>
      <div className="grid grid-cols-2 gap-2"><select aria-label="Tax status" className={sm} value={kind(p)} onChange={e => setKind(p, e.target.value)}><option value="PAYE">Adult, pays income tax</option><option value="none">Adult, no income tax</option><option value="child">Child</option></select>
        {kind(p) === 'PAYE' ? <input aria-label="Income tax paid per year" className={sm} inputMode="numeric" placeholder="Income tax paid / yr (EUR)" value={p.taxPaid || ''} onChange={e => setP(p.id, { taxPaid: Number(e.target.value) || 0 })} /> : <label className="flex items-center gap-2 text-sm text-stone-600"><input type="checkbox" className="h-4 w-4 accent-teal-800" checked={p.dps} onChange={e => setP(p.id, { dps: e.target.checked })} />DPS card</label>}</div>
      <select aria-label={`Health plan for ${p.name || 'this person'}`} className={sm} value={pol?.planId ?? ''} onChange={e => setPlan(p.id, e.target.value)}><option value="">No health insurance</option>{Object.values(INSURERS).map(x => <optgroup key={x.id} label={x.name}>{PLANS.filter(y => y.insurerId === x.id).map(y => <option key={y.id} value={y.id}>{y.name}{y.benefits ? '' : ' (benefits not loaded)'}</option>)}</optgroup>)}</select>
      {pol && <div className="grid grid-cols-2 gap-2"><input aria-label="Membership number" className={sm} placeholder="Membership number" value={pol.memberNo ?? ''} onChange={e => setPol(pol.id, { memberNo: e.target.value })} /><input aria-label="Renewal date" type="date" className={sm} value={pol.renewal} onChange={e => setPol(pol.id, { renewal: e.target.value })} /></div>}
    </Card> })}
    <Btn testid="add-person" kind="soft" onClick={() => setHh({ ...hh, people: [...hh.people, { id: `p${Date.now()}`, name: '', taxStatus: 'PAYE', taxPaid: 0, marginal: 0.2, dps: false }] })}><Plus size={16} />Add a family member</Btn>
  </div>
}

// ---------- onboarding ----------
function Onboarding({ onDone }: { onDone: (s: State) => void }) {
  const [step, setStep] = useState(0); const [d, setD] = useState<State>(EMPTY)
  const [acc, setAcc] = useState({ name: '', email: '', pw: '' }); const [tc, setTc] = useState({ terms: false, privacy: false, health: false }); const [perm, setPerm] = useState(false); const [legal, setLegal] = useState<null | 'terms' | 'privacy'>(null)
  const names = ['Account', 'Privacy', 'Receipts', 'Family', 'Connect']
  const okAcc = acc.name.trim().length > 1 && /.+@.+\..+/.test(acc.email) && acc.pw.length >= 8
  const okFam = d.hh.people.length > 0 && d.hh.people.every(p => p.name.trim()) && perm
  const toFamily = () => { if (!d.hh.people.length) setD({ ...d, hh: { ...d.hh, people: [{ id: 'me', name: acc.name.trim(), note: 'Account holder', taxStatus: 'PAYE', taxPaid: 0, marginal: 0.2, dps: false }] } }); setStep(4) }
  const Check = ({ id, on, set, children }: { id: string; on: boolean; set: (v: boolean) => void; children: ReactNode }) => <label className="flex items-start gap-3 rounded-xl bg-white p-3 text-sm leading-snug text-stone-600 ring-1 ring-stone-200"><input data-testid={id} type="checkbox" checked={on} onChange={e => set(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-teal-800" /><span>{children}</span></label>
  const Fill = ({ id, onClick, children }: { id: string; onClick: () => void; children: ReactNode }) => <button data-testid={id} onClick={onClick} className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-stone-300 py-2 text-sm font-medium text-stone-500 hover:bg-white"><Sparkles size={15} />{children}</button>
  const lnk = 'font-medium text-teal-800 underline decoration-teal-800/30'
  return (
    <div className="rise flex flex-1 flex-col overflow-y-auto px-6 pb-8 pt-8">
      {step > 0 && <div className="mb-5"><div className="flex items-center justify-between"><button data-testid="back" onClick={() => setStep(step - 1)} className="text-sm font-medium text-stone-500">Back</button><span className="text-xs font-semibold text-stone-400">Step {step} of 5 · {names[step - 1]}</span></div><div className="mt-2 flex gap-1">{names.map((n, i) => <span key={n} className={`h-1 flex-1 rounded-full ${i < step ? 'bg-teal-700' : 'bg-stone-200'}`} />)}</div></div>}
      {step === 0 && <>
        <span className="mt-4 grid h-14 w-14 place-items-center rounded-2xl bg-teal-800 text-white shadow-lg shadow-teal-900/30"><Heart size={26} fill="currentColor" /></span>
        <h1 className="mt-6 text-[32px] font-bold leading-tight tracking-tight text-stone-900">Medical admin,<br />handled.</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-stone-600">Photograph a receipt, or let it land in your inbox. Salus claims your insurer first, then files your tax relief on what is left, for you and everyone you look after.</p>
        <div className="mt-6 space-y-3">
          {[[Sparkles, 'Reads receipts for you', 'From email, photos or your camera roll'], [Users, 'One place for the whole family', 'Children, partners and parents you care for'], [Shield, 'Built on Irish rules', 'Every decision cites Revenue, the HSE or the HIA']].map(([I, t, s]: any) =>
            <div key={t} className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-800"><I size={18} /></span><div><div className="text-[15px] font-semibold text-stone-800">{t}</div><div className="text-sm text-stone-500">{s}</div></div></div>)}
        </div>
        <div className="mt-8 space-y-2"><Btn testid="get-started" onClick={() => setStep(1)}>Create your account</Btn><Btn testid="skip-demo" kind="ghost" onClick={() => onDone(demoState())}>Skip to demo: signed in, family and accounts ready</Btn></div>
      </>}
      {step === 1 && <>
        <H sub="One account for you and the people you look after.">Create your account</H>
        <Fill id="fill-signup" onClick={() => setAcc({ name: 'Sarah Murphy', email: 'sarah.murphy@example.com', pw: 'demo-password' })}>Fill with test details</Fill>
        <div className="space-y-3">
          <Field label="Full name"><input data-testid="acc-name" className={inputCls} autoComplete="off" value={acc.name} onChange={e => setAcc({ ...acc, name: e.target.value })} /></Field>
          <Field label="Email"><input className={inputCls} type="email" autoComplete="off" value={acc.email} onChange={e => setAcc({ ...acc, email: e.target.value })} /></Field>
          <Field label="Password (8 characters or more)"><input className={inputCls} type="password" autoComplete="new-password" value={acc.pw} onChange={e => setAcc({ ...acc, pw: e.target.value })} /></Field>
        </div>
        <p className="mt-3 text-xs text-stone-400">Demo build: no account is created on a server and the password is not stored.</p>
        <div className="mt-5"><Btn testid="signup-next" disabled={!okAcc} onClick={() => setStep(2)}>Continue</Btn></div>
      </>}
      {step === 2 && <>
        <H sub="Medical receipts are health data. The law gives it special protection, and so do we.">Your privacy</H>
        <Card className="space-y-2 text-sm leading-snug text-stone-600">
          <p><span className="font-semibold text-stone-800">What we use:</span> receipts, family members, insurance plans and tax status.</p>
          <p><span className="font-semibold text-stone-800">Why:</span> only to claim from your insurer and file tax relief with Revenue.</p>
          <p><span className="font-semibold text-stone-800">Kept for:</span> six years, the period Revenue requires, then deleted. Delete sooner at any time.</p>
          <p><span className="font-semibold text-stone-800">Your rights:</span> access, correct, delete, export, and withdraw consent. See the <Ext href={GDPR_URL}>GDPR</Ext> and the <Ext href={DPC_URL}>Data Protection Commission</Ext>.</p>
        </Card>
        <div className="mt-3 space-y-2">
          <Check id="tc-terms" on={tc.terms} set={v => setTc({ ...tc, terms: v })}>I agree to the <button type="button" className={lnk} onClick={e => { e.preventDefault(); setLegal('terms') }}>Terms of Service</button>.</Check>
          <Check id="tc-privacy" on={tc.privacy} set={v => setTc({ ...tc, privacy: v })}>I have read the <button type="button" className={lnk} onClick={e => { e.preventDefault(); setLegal('privacy') }}>Privacy Notice</button>.</Check>
          <Check id="tc-health" on={tc.health} set={v => setTc({ ...tc, health: v })}>I give explicit consent for Salus to process health data in the receipts I provide, to make insurance and tax claims (GDPR Article 9(2)(a)). I can withdraw this at any time.</Check>
        </div>
        <div className="mt-5"><Btn testid="terms-next" disabled={!(tc.terms && tc.privacy && tc.health)} onClick={() => setStep(3)}>Agree and continue</Btn></div>
      </>}
      {step === 3 && <>
        <H sub="Choose any or all. Nothing is read until you switch it on.">How should Salus get receipts?</H>
        <Card className="divide-y divide-stone-100">
          <Toggle testid="src-email" on={d.sources.email} onChange={v => setD({ ...d, sources: { ...d.sources, email: v } })} label="Read my email" sub="Finds e-receipts and insurer payment notices" />
          <Toggle testid="src-camera" on={d.sources.camera} onChange={v => setD({ ...d, sources: { ...d.sources, camera: v } })} label="Scan my camera roll" sub="Spots receipt photos as you take them" />
          <Toggle testid="src-upload" on={d.sources.upload} onChange={v => setD({ ...d, sources: { ...d.sources, upload: v } })} label="I will add receipts myself" sub="Take a photo or upload a file in the app" />
        </Card>
        <Card className="mt-3"><Toggle testid="src-autopilot" on={d.autopilot} onChange={v => setD({ ...d, autopilot: v })} label="Autopilot" sub="I authorise Salus to submit insurer claims and Revenue health expense claims automatically as receipts arrive. I can switch this off at any time." /></Card>
        <p className="mt-3 flex gap-2 text-xs text-stone-500"><Shield size={14} className="mt-0.5 shrink-0" />Salus keeps only receipts and insurer notices. Everything else is ignored.</p>
        <div className="mt-5"><Btn testid="sources-next" disabled={!(d.sources.email || d.sources.camera || d.sources.upload)} onClick={toFamily}>Continue</Btn></div>
      </>}
      {step === 4 && <>
        <H sub="Add everyone whose receipts you handle, and the plan each person is on.">Your family</H>
        <Fill id="fill-family" onClick={() => setD({ ...d, demo: true, hh: FAMILY_HH })}>Fill with the test family</Fill>
        <FamilyEditor hh={d.hh} setHh={hh => setD({ ...d, hh })} thisYear={new Date().getFullYear()} />
        <div className="mt-3"><Check id="tc-perm" on={perm} set={setPerm}>I have permission from every adult listed to manage their health admin, and I am the parent or guardian of each child.</Check></div>
        <div className="mt-5"><Btn testid="family-next" disabled={!okFam} onClick={() => setStep(5)}>Continue</Btn></div>
      </>}
      {step === 5 && <>
        <H sub="So Salus can claim and file for you. You can also do this later.">Connect your accounts</H>
        <Card><Connections hh={d.hh} conn={d.conn} setConn={conn => setD({ ...d, conn })} /></Card>
        <div className="mt-5 space-y-2"><Btn testid="finish" onClick={() => onDone({ ...d, onboarded: true, account: { name: acc.name.trim(), email: acc.email.trim() } })}>Finish setup</Btn></div>
      </>}
      {legal && <LegalSheet k={legal} onClose={() => setLegal(null)} />}
    </div>
  )
}

// ---------- home ----------
function Alert({ icon: Icon, title, body, onClick, tone = 'warn' }: { icon: any; title: string; body: ReactNode; onClick?: () => void; tone?: 'warn' | 'info' }) {
  return <Card onClick={onClick} className="flex items-start gap-3"><span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tone === 'warn' ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}><Icon size={18} /></span><div className="min-w-0 flex-1"><div className="text-[15px] font-semibold text-stone-900">{title}</div><div className="text-sm leading-snug text-stone-600">{body}</div></div>{onClick && <ChevronRight size={18} className="mt-2 shrink-0 text-stone-300" />}</Card>
}
function HomeView({ c }: { c: Ctx }) {
  const s = c.summary; const hh = c.st.hh
  const feed = c.st.autopilot ? <Card className="mt-3">
    <div className="flex items-center justify-between"><div className="flex items-center gap-2 text-[15px] font-semibold"><span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" /></span>Autopilot is on</div><span className="text-[11px] text-stone-400">acts as receipts arrive</span></div>
    <div data-testid="feed" className="mt-2 max-h-56 space-y-2 overflow-y-auto">{c.st.activity.length ? c.st.activity.slice(0, 40).map(a => <div key={a.key} className="rise flex items-start gap-2.5 text-sm"><span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${a.kind === 'hold' ? 'bg-amber-100 text-amber-700' : a.kind === 'tax' ? 'bg-teal-100 text-teal-800' : a.kind === 'insurer' ? 'bg-sky-100 text-sky-700' : 'bg-stone-100 text-stone-500'}`}>{a.kind === 'hold' ? <Clock size={12} /> : a.kind === 'scan' ? <Mail size={12} /> : a.kind === 'read' ? <Sparkles size={12} /> : <Check size={12} />}</span><span className="leading-snug text-stone-700">{a.text}{a.key.startsWith('sample-receipt-') && <button type="button" onClick={c.showSample} className="ml-2 font-semibold text-teal-800 underline">View sample receipt</button>}</span></div>) : <div className="text-sm text-stone-500">Nothing yet. Each claim and filing will appear here as it happens.</div>}</div>
    <p className="mt-2 text-[11px] text-stone-400">Sandbox: insurer and Revenue submissions are simulated in this demo.</p>
  </Card> : null
  const tests = c.st.demo ? <Card className="mt-3 !bg-stone-100 !shadow-none">
    <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">Demo controls</div>
    <p className="mt-1 text-sm text-stone-600">Stand-ins for receipts arriving on a real phone.</p>
    <div className="mt-2"><Btn testid="load-tests" disabled={c.st.scanned.email && c.st.scanned.camera} onClick={() => { if (!c.st.scanned.email) c.loadBatch('email'); if (!c.st.scanned.camera) c.loadBatch('camera') }}><Sparkles size={16} />{c.st.scanned.email && c.st.scanned.camera ? 'Test receipts loaded' : `Load all test receipts (${FAMILY_EMAIL.length + FAMILY_CAMERA.length})`}</Btn></div>
    <div className="mt-2 grid grid-cols-2 gap-2">
      <Btn testid="load-email" kind="soft" disabled={c.st.scanned.email || !c.st.sources.email} onClick={() => c.loadBatch('email')}><Mail size={16} />{c.st.scanned.email ? 'Inbox loaded' : `Test inbox (${FAMILY_EMAIL.length})`}</Btn>
      <Btn testid="load-camera" kind="soft" disabled={c.st.scanned.camera || !c.st.sources.camera} onClick={() => c.loadBatch('camera')}><ImageIcon size={16} />{c.st.scanned.camera ? 'Photos loaded' : `Test photos (${FAMILY_CAMERA.length})`}</Btn>
    </div>
  </Card> : null
  const missing = hh.people.some(p => !p.child && p.taxPaid > 0 && !c.st.conn.rev[p.id]) || hh.policies.some(p => !c.st.conn.ins[p.insurerId])
  const connect = missing ? <Card className="mt-3"><div className="mb-1 text-[15px] font-semibold">Connect accounts to finish claims</div><Connections hh={hh} conn={c.st.conn} setConn={conn => c.up(s => ({ ...s, conn }))} /></Card> : null
  if (!c.st.expenses.length) return <div className="pt-4"><div className="text-center"><span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-teal-50 text-teal-800"><Sparkles size={28} /></span><h2 className="mt-5 text-2xl font-bold tracking-tight">You're all set{c.st.account ? `, ${first(c.st.account.name)}` : ''}</h2><p className="mx-auto mt-2 max-w-[300px] text-[15px] text-stone-500">Load test receipts to see Salus organize expenses and simulate claims.</p><div className="mx-auto mt-5 max-w-[240px]"><Btn testid="go-add" onClick={() => c.go('add')}>Add a receipt</Btn></div></div>{tests}{connect}{feed}</div>
  const person = hh.people.find(p => p.id === c.who)
  const fam = summarise(c.lines, hh, c.year); const ratio = (id: string) => { const p = fam.payers.find(x => x.person.id === id); return p && p.reliefGross > 0 ? p.relief / p.reliefGross : 0 }
  const scope = c.lines.filter(l => l.year === c.year && (!c.who || l.e.patientId === c.who))
  const claimed = scope.filter(l => l.e.claim || l.insurerBasis === 'actual').reduce((a, l) => a + l.insurerRefund, 0)
  const filed = scope.filter(l => l.e.taxRef).reduce((a, l) => a + l.net * (l.nursing ? hh.people.find(p => p.id === l.e.payerId)?.marginal ?? 0.2 : 0.2) * ratio(l.e.payerId), 0)
  const more = s.insurer + s.relief - claimed - filed
  const busy = c.st.autopilot && c.lines.some(l => (l.insurerBasis === 'expected' && !l.e.claim && c.st.conn.ins[hh.policies.find(p => p.id === l.policyId)?.insurerId ?? '']) || (l.status === 'qualifies' && !l.e.taxRef && l.net > 0 && c.st.conn.rev[l.e.payerId]))
  const oldYear = c.thisYear - 4; const old = summarise(c.lines, hh, oldYear, c.who)
  const flags = flagGroups(c.lines.filter(l => !c.who || l.e.patientId === c.who))
  const route = c.who ? null : routingAdvice(s, hh)
  const soon = hh.policies.map(p => ({ p, d: daysBetween(c.now, p.renewal) })).filter(x => x.d <= 60 && x.d >= -14 && (!c.who || x.p.memberIds.includes(c.who)))
  const per = hh.people.map(p => ({ p, s: summarise(c.lines, hh, c.year, p.id) }))
  const e0 = (n: number) => eur(Math.round(n)); const cols = 'grid grid-cols-[1fr_64px_64px_70px] gap-1 px-4'
  const dps = c.lines.filter(l => l.year === c.year && l.dpsOver > 0).reduce((a, l) => a + l.dpsOver, 0)
  return <>
    <WhoTabs c={c} /><YearTabs c={c} />
    <div className="rounded-3xl bg-gradient-to-br from-teal-800 to-teal-950 p-5 text-white shadow-lg shadow-teal-900/20">
      <div className="text-sm font-medium text-teal-100/90">{person ? `Claimed and filed for ${first(person.name)}'s care, ${c.year}` : `Claimed and filed for the family, ${c.year}`}</div>
      <div data-testid="hero" className="mt-1 text-[44px] font-bold leading-none tracking-tight">{eur(Math.round((claimed + filed) * 100) / 100)}</div>
      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-white/10 p-3"><div className="text-teal-100/80">Insurer claims</div><div data-testid="hero-ins" className="text-lg font-semibold">{eur(claimed)}</div></div>
        <div className="rounded-xl bg-white/10 p-3"><div className="text-teal-100/80">Tax relief filed</div><div data-testid="hero-tax" className="text-lg font-semibold">{eur(Math.round(filed * 100) / 100)}</div></div>
      </div>
      {more > 0.5 && <div data-testid="hero-more" className="mt-3 text-xs text-teal-100/90">{eur(Math.round(more * 100) / 100)} more identified, not yet claimed or filed</div>}
    </div>
    <div className="mt-3"><Btn testid="review" kind={busy ? 'soft' : 'primary'} onClick={() => c.setReview(true)}><FileText size={17} />{busy ? 'Salus is working... see progress so far' : 'See what Salus did for you'}</Btn></div>
    {connect}
    {feed}
    {tests}
    {!c.who && hh.people.length > 1 && <Card className="mt-3 !p-0">
      <div className={`${cols} pt-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-stone-400`}><span>By person</span><span className="text-right">Paid</span><span className="text-right">Insurer</span><span className="text-right">Tax relief</span></div>
      {per.map(({ p, s: x }) => <button key={p.id} data-testid={`per-${p.id}`} onClick={() => c.setWho(p.id)} className={`${cols} w-full items-center border-t border-stone-100 py-2.5 text-left text-sm hover:bg-stone-50`}><span className="min-w-0"><span className="block font-medium text-stone-900">{first(p.name)}</span><span className="block truncate text-[11px] text-stone-400">{p.note}</span></span><span className="text-right tabular-nums">{e0(x.paid)}</span><span className="text-right tabular-nums text-sky-700">{e0(x.insurer)}</span><span className="text-right tabular-nums text-teal-800">{e0(x.relief)}</span></button>)}
      <div className={`${cols} border-t-2 border-stone-200 py-2.5 text-sm font-bold`}><span>Family</span><span className="text-right tabular-nums">{e0(s.paid)}</span><span className="text-right tabular-nums">{e0(s.insurer)}</span><span className="text-right tabular-nums">{e0(s.relief)}</span></div>
      <p className="px-4 pb-3 text-[11px] leading-snug text-stone-400">Tax relief is shown against the person whose care earned it. Revenue pays it to whoever paid the bill.</p>
    </Card>}
    {flags.length > 0 && <Card className="mt-3">
      <div className="flex items-center gap-2 text-[15px] font-semibold"><span className="grid h-6 w-6 place-items-center rounded-full bg-amber-100 text-amber-700"><FileText size={14} /></span>Action needed ({flags.length})</div>
      {flags.map(g => { const l = g.lines[0]; const pt = hh.people.find(p => p.id === l.e.patientId); return <div key={g.key} data-testid="flag" className="mt-3 border-t border-stone-100 pt-3">
        <div className="text-sm font-semibold text-stone-900">{pt ? first(pt.name) : ''} · {l.e.provider}</div>
        <div className="text-xs text-stone-500">{g.lines.length} receipt{g.lines.length > 1 ? 's' : ''} · {eur(g.lines.reduce((a, x) => a + x.potential, 0))} waiting to be filed</div>
        <Evidence l={l} c={c} n={g.lines.length} />
      </div> })}
    </Card>}
    <Card className="mt-3">
      {[['You paid', s.paid], ['Insurer pays back', -s.insurer], ['Not eligible for tax relief', -s.excluded], ...(s.pending ? [['Waiting on a document', -s.pending] as [string, number]] : []), ...(dps ? [['Over the DPS cap (reclaim from HSE)', -dps] as [string, number]] : [])].map(([k, v]: any) =>
        <div key={k} className="flex justify-between py-1.5 text-[15px]"><span className="text-stone-600">{k}</span><span className="font-medium tabular-nums text-stone-900">{v < 0 ? '- ' : ''}{eur(Math.abs(v))}</span></div>)}
      <div className="mt-1 flex justify-between border-t border-stone-100 pt-2.5 text-[15px] font-semibold"><span>Claimable for tax relief</span><span className="tabular-nums">{eur(s.claimable)}</span></div>
    </Card>
    <div className="mt-3 space-y-3">
      {old.claimable > 0 && <Alert icon={Clock} title={`${oldYear} claims expire ${fmtDate(old.expires)}`} body={<>{eur(old.relief)} of tax relief on {eur(old.claimable)} of {oldYear} expenses is lost after that date ({daysBetween(c.now, old.expires)} days). <RuleLink id="T11" /></>} onClick={() => { c.setYear(oldYear); c.go('claims') }} />}
      {route && <Alert icon={Info} title={`${eur(s.stranded)} of relief is stranded`} body={<>{route.from.name.split(' ')[0]} paid these bills but pays too little tax to get relief. If {route.to.name.split(' ')[0]} pays from now on, that relief becomes claimable. <RuleLink id="T10" /></>} />}
      {soon.map(({ p, d }) => <Alert key={p.id} tone="info" icon={Repeat} title={d >= 0 ? `${INSURERS[p.insurerId].name} ${p.planName} renews in ${d} days` : 'You are in your cooling-off window'} body="See how other plans would have treated the last 12 months." onClick={() => c.go('renew')} />)}
    </div>
  </>
}

// ---------- add ----------
function Scan({ title, sub, icon: Icon, c, kind }: { title: string; sub: string; icon: any; c: Ctx; kind: 'email' | 'camera' }) {
  const done = c.st.scanned[kind]
  return <Card>
    <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-800"><Icon size={20} /></span><div className="flex-1"><div className="text-[15px] font-semibold">{title}</div><div className="text-sm text-stone-500">{sub}</div></div><Chip tone="good">On</Chip></div>
    {c.st.demo ? <div className="mt-3">{done ? <div className="flex items-center gap-2 text-sm font-medium text-emerald-700"><Check size={16} />Checked. Watching for new receipts</div> : <Btn testid={`scan-${kind}`} kind="soft" onClick={() => { c.loadBatch(kind); c.go('home') }}>Run a test scan</Btn>}</div>
      : <p className="mt-2 text-xs text-stone-500">Automatic reading needs the Salus phone app and your sign-in approval. Use photo or upload for now.</p>}
  </Card>
}
function AddView({ c }: { c: Ctx }) {
  const src = c.st.sources
  const [busy, setBusy] = useState(false)
  const run = async (items: { blob: Blob; name: string }[], source: Expense['source']) => {
    setBusy(true)
    try {
      const ds: Draft[] = []; for (const it of items.slice(0, 10)) ds.push(await extract(it.blob, it.name, c.st.hh.people, source))
      const full = (d: Draft) => c.st.autopilot && d.mode !== 'manual' && !!d.fields.provider && !!d.fields.date && (d.fields.amount ?? 0) > 0
      const auto = ds.filter(full).map((d, i) => ({ id: `u-${Date.now()}-${i}`, source: d.source, provider: d.fields.provider!, date: d.fields.date!, amount: d.fields.amount!, category: d.fields.category ?? 'gp', patientId: d.fields.patientId ?? c.st.hh.people[0].id, payerId: d.fields.payerId ?? c.st.hh.people[0].id } as Expense))
      if (auto.length) { c.addExpenses(auto); auto.forEach(e => c.log(`sample-receipt-${e.id}`, `Sample receipt loaded: ${e.provider}, ${eur(e.amount)}`, 'read')); c.say('Sample receipt loaded'); c.go('home') }
      c.setDrafts(() => ds.filter(d => !full(d)))
    } finally { setBusy(false) }
  }
  const sample = async () => {
    let blob = new Blob([])
    try { const bin = atob(physioUrl.split(',')[1]); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); blob = new Blob([u8], { type: 'image/png' }) } catch { /* fall back to the stored reading */ }
    await run([{ blob, name: 'physio.png' }], 'upload')
  }
  return <>
    <H sub="Pick whichever suits you. Salus reads the receipt and you confirm.">Add receipts</H>
    <div className="space-y-3">
      {src.upload && <Card>
        <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-800"><Upload size={20} /></span><div className="flex-1"><div className="text-[15px] font-semibold">Sample receipt</div><div className="text-sm text-stone-500">Try the flow with a synthetic receipt</div></div></div>
        <div className="mt-2"><Btn testid="sample" kind="ghost" disabled={busy} onClick={sample}>{busy ? 'Reading receipt...' : 'Try a sample receipt'}</Btn></div>
      </Card>}
      {src.email && <Scan kind="email" icon={Mail} title="Email" sub="E-receipts and insurer payment notices" c={c} />}
      {src.camera && <Scan kind="camera" icon={ImageIcon} title="Camera roll" sub="Receipt photos already on your phone" c={c} />}
      {c.st.demo && c.st.autopilot && <Card className="!bg-stone-100 !shadow-none">
        <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">Demo controls</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(['email', 'photo'] as const).map(k => <Btn key={k} testid={`sim-${k}`} kind="soft" onClick={() => { const e = { id: `sim-${Date.now()}`, source: k === 'email' ? 'email' : 'camera', date: c.now, ...SIM[k] } as Expense; c.addExpenses([e]); c.log(`read-${e.id}`, `New ${k === 'email' ? 'email receipt' : 'photo'} read: ${e.provider}, ${eur(e.amount)}`, 'read'); c.go('home') }}>{k === 'email' ? 'Email arrives' : 'Photo taken'}</Btn>)}
        </div>
        <p className="mt-2 text-[11px] text-stone-400">Stand-ins for a real email or photo arriving on the phone.</p>
      </Card>}
      <Btn kind="ghost" onClick={() => c.setDrafts(() => [{ mode: 'manual', source: 'manual', fields: { date: c.now, category: 'gp', patientId: c.st.hh.people[0]?.id, payerId: c.st.hh.people[0]?.id } }])}>Enter one by hand</Btn>
    </div>
  </>
}
function Review({ d, c, done, left }: { d: Draft; c: Ctx; done: () => void; left: number }) {
  const [f, setF] = useState<Partial<Expense>>(d.fields); const people = c.st.hh.people
  const cat = CATEGORIES[f.category ?? 'gp']
  const ok = !!f.provider && !!f.date && (f.amount ?? 0) > 0
  return <>
    <div className="flex items-center gap-2"><h3 className="text-lg font-bold">Check the details</h3>{d.mode === 'ai' ? <Chip tone="good">Read by AI</Chip> : d.mode === 'demo' ? <Chip tone="info">Demo reading</Chip> : <Chip tone="mute">Enter details</Chip>}{left > 1 && <Chip tone="mute">{left} left</Chip>}</div>
    {d.preview && <img src={d.preview} alt="Receipt" className="mt-3 max-h-40 w-full rounded-xl object-cover object-top ring-1 ring-stone-200" />}
    <div className="mt-3 space-y-3">
      <Field label="Provider"><input className={inputCls} value={f.provider ?? ''} onChange={e => setF({ ...f, provider: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-2"><Field label="Date paid"><input type="date" className={inputCls} value={f.date ?? ''} onChange={e => setF({ ...f, date: e.target.value })} /></Field><Field label="Amount (EUR)"><input className={inputCls} inputMode="decimal" value={f.amount ?? ''} onChange={e => setF({ ...f, amount: Number(e.target.value) || 0 })} /></Field></div>
      <Field label="Type of care"><select className={inputCls} value={f.category} onChange={e => setF({ ...f, category: e.target.value })}>{Object.entries(CATEGORIES).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</select></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Patient"><select className={inputCls} value={f.patientId} onChange={e => setF({ ...f, patientId: e.target.value })}>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Who paid"><select className={inputCls} value={f.payerId} onChange={e => setF({ ...f, payerId: e.target.value })}>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      </div>
      {cat?.gate === 'evidence' && <Card className="!bg-amber-50 !ring-amber-200"><Toggle on={!!f.evidence} onChange={v => setF({ ...f, evidence: v })} label={`I have the ${cat.evidence}`} sub="Needed before this can be claimed for tax relief" /><RuleLink id={cat.rule} /></Card>}
      {cat?.gate === 'excluded' && <p className="flex gap-2 rounded-xl bg-stone-100 p-3 text-sm text-stone-600"><Info size={16} className="mt-0.5 shrink-0" />No tax relief on this type, but your insurer may still pay part of it.</p>}
    </div>
    <div className="mt-4"><Btn testid="save-receipt" disabled={!ok} onClick={() => { const id = `u-${Date.now()}-${left}`; c.addExpenses([{ id, source: d.source, provider: f.provider!, date: f.date!, amount: f.amount!, category: f.category ?? 'gp', patientId: f.patientId ?? people[0].id, payerId: f.payerId ?? people[0].id, evidence: f.evidence }]); if (left === 1) c.setJourney(id); else c.say('Receipt added'); done() }}>Save receipt</Btn></div>
  </>
}

// ---------- review: what Salus did, how, and what it was worth ----------
function Recap({ c }: { c: Ctx }) {
  const hh = c.st.hh; const ls = c.lines; const person = (id: string) => hh.people.find(p => p.id === id)
  const years = [...new Set(ls.map(l => l.year))]; const sums = years.map(y => summarise(ls, hh, y))
  const ratio = (l: Line) => { const p = sums.find(x => x.year === l.year)?.payers.find(x => x.person.id === l.e.payerId); return p && p.reliefGross > 0 ? p.relief / p.reliefGross : 0 }
  const rel = (l: Line) => l.net * (l.nursing ? person(l.e.payerId)?.marginal ?? 0.2 : 0.2) * ratio(l)
  const sum = (xs: Line[], f: (l: Line) => number) => Math.round(xs.reduce((a, l) => a + f(l), 0) * 100) / 100
  const claimedLs = ls.filter(l => l.e.claim || l.insurerBasis === 'actual'); const filedLs = ls.filter(l => l.e.taxRef)
  const claimed = sum(claimedLs, l => l.insurerRefund); const filed = sum(filedLs, rel)
  const forOthers = sum(filedLs.filter(l => l.e.payerId !== l.e.patientId && (person(l.e.patientId)?.taxPaid ?? 0) <= 0), rel)
  const excluded = ls.filter(l => l.status === 'excluded'); const old = filedLs.filter(l => l.year === c.thisYear - 4)
  const held = flagGroups(ls); const heldRelief = sum(held.flatMap(g => g.lines), l => l.potential * 0.2)
  const stranded = Math.round(sums.reduce((a, x) => a + x.stranded, 0) * 100) / 100
  const src = (k: string) => c.st.expenses.filter(e => e.source === k).length; const dups = c.st.activity.filter(a => a.key.startsWith('dup-')).length
  const claims = new Set(claimedLs.map(l => l.e.claimRef).filter(Boolean)).size; const filings = new Set(filedLs.map(l => l.e.taxRef)).size
  const insurers = new Set(claimedLs.map(l => hh.policies.find(p => p.id === l.policyId)?.insurerId).filter(Boolean)).size; const payers = new Set(filedLs.map(l => l.e.payerId)).size
  const Stat = ({ v, k }: { v: string; k: string }) => <div className="rounded-xl bg-stone-50 p-3"><div className="text-xl font-bold tabular-nums text-stone-900">{v}</div><div className="text-xs leading-snug text-stone-500">{k}</div></div>
  const Why = ({ rule, title, children }: { rule: string; title: string; children: ReactNode }) => <div className="flex gap-3 py-2.5"><span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-teal-50 text-teal-800"><Check size={14} /></span><div className="min-w-0 text-sm leading-snug"><div className="font-semibold text-stone-900">{title}</div><div className="text-stone-600">{children} <RuleLink id={rule} /></div></div></div>
  return <div data-testid="review-body">
    <h3 className="pr-8 text-lg font-bold">What Salus did for you</h3>
    <div className="mt-3 rounded-2xl bg-gradient-to-br from-teal-800 to-teal-950 p-4 text-white">
      <div className="text-sm text-teal-100/90">Money back to your family</div>
      <div data-testid="review-total" className="text-4xl font-bold tracking-tight">{eur(Math.round((claimed + filed) * 100) / 100)}</div>
      <div className="mt-1 text-sm text-teal-100/90">{eur(claimed)} from insurers + {eur(filed)} tax relief</div>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-2">
      <Stat v={String(c.st.expenses.length)} k={`receipts read: ${src('email')} from email, ${src('camera')} photos, ${src('upload') + src('manual')} uploaded`} />
      <Stat v={String(claims)} k={`insurer claims sent to ${insurers} insurer${insurers === 1 ? '' : 's'}`} />
      <Stat v={String(filings)} k={`Revenue filings for ${payers} taxpayer${payers === 1 ? '' : 's'}`} />
      <Stat v={String(hh.people.length)} k="family members covered from one account" />
    </div>
    <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">How it worked it out</div>
    <div className="divide-y divide-stone-100">
      <Why rule="T8" title="Insurer first, then tax">Each receipt was matched to that person's own plan and claimed there first. Tax relief was then filed only on what the insurer does not pay back.</Why>
      {forOthers > 0 && <Why rule="T9" title={`${eur(forOthers)} claimed for people who could not claim it`}>Relief goes to whoever paid. Bills paid for children and for a parent with no income tax were filed under the adult who paid them.</Why>}
      {excluded.length > 0 && <Why rule="T6" title={`${excluded.length} receipts kept out of the tax claim`}>{eur(sum(excluded, l => l.e.amount))} of eye tests, routine dental and non-prescription items do not qualify, so they were not filed. Insurers were still claimed where the plan covers them.</Why>}
      {old.length > 0 && <Why rule="T11" title={`${eur(sum(old, rel))} rescued before it expired`}>{c.thisYear - 4} expenses can only be claimed until 31 December {c.thisYear}. Salus found and filed them.</Why>}
      {dups > 0 && <Why rule="T12" title={`${dups} duplicate receipt${dups > 1 ? 's' : ''} ignored`}>A second photo of the same receipt was recognised and not claimed twice. Every receipt is stored for the six years Revenue requires.</Why>}
    </div>
    {(held.length > 0 || stranded > 0) && <>
      <div className="mt-3 text-xs font-semibold uppercase tracking-wide text-stone-400">Still on the table</div>
      <div className="mt-1 space-y-2 text-sm leading-snug text-stone-600">
        {held.length > 0 && <p className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200"><span className="font-semibold text-amber-900">{eur(heldRelief)} more tax relief</span> is waiting on {held.length} document{held.length > 1 ? 's' : ''} (a GP referral or dental Med 2). Add them on the home screen and Salus files the rest.</p>}
        {stranded > 0 && <p className="rounded-xl bg-stone-50 p-3"><span className="font-semibold text-stone-900">{eur(stranded)} could not be claimed</span> because the person who paid has no income tax to refund. Paying those bills from a taxpayer's account fixes this from now on. <RuleLink id="T10" /></p>}
      </div></>}
    <p className="mt-3 text-[11px] leading-snug text-stone-400">Demo figures on synthetic receipts. Insurer and Revenue submissions are simulated; insurer amounts come from each plan's published table of cover.</p>
  </div>
}

// ---------- ledger ----------
const statusChip = (l: Line) => l.status === 'qualifies' ? <Chip tone="good">Qualifies</Chip> : l.status === 'needs_evidence' ? <Chip tone="warn">{l.reason}</Chip> : <Chip tone="mute">No tax relief</Chip>
function LedgerView({ c }: { c: Ctx }) {
  const ls = c.lines.filter(l => l.year === c.year && (!c.who || l.e.patientId === c.who)); const nm = (id: string) => first(c.st.hh.people.find(p => p.id === id)?.name ?? '')
  const groups: [string, Line[]][] = [['Needs a document', ls.filter(l => l.status === 'needs_evidence')], ['Qualifies for tax relief', ls.filter(l => l.status === 'qualifies')], ['No tax relief', ls.filter(l => l.status === 'excluded')]]
  return <>
    <H sub={`${ls.length} receipts · ${eur(c.summary.paid)} paid`}>Expenses</H><WhoTabs c={c} /><YearTabs c={c} />
    {!ls.length && <Card className="text-center text-sm text-stone-500">No receipts for {c.year} yet.</Card>}
    {groups.filter(g => g[1].length).map(([title, items]) => <div key={title} className="mb-4">
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-stone-400">{title} ({items.length})</div>
      <Card className="divide-y divide-stone-100 !p-0">{[...items].reverse().map(l => <button key={l.e.id} data-testid={`row-${l.e.id}`} onClick={() => c.setOpen(l.e.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-stone-50">
        <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-medium text-stone-900">{l.e.provider}</div><div className="truncate text-xs text-stone-500">{nm(l.e.patientId)} · {fmtDate(l.e.date)} · {CATEGORIES[l.e.category]?.label}</div></div>
        <div className="text-right"><div className="text-[15px] font-semibold tabular-nums">{eur(l.e.amount)}</div>{l.insurerRefund > 0 && <div className="text-[11px] text-teal-700">insurer {eur(l.insurerRefund)}</div>}</div>
      </button>)}</Card>
    </div>)}
  </>
}
function Detail({ l, c }: { l: Line; c: Ctx }) {
  const people = c.st.hh.people; const name = (id: string) => people.find(p => p.id === id)?.name ?? id
  const cat = CATEGORIES[l.e.category]; const payer = people.find(p => p.id === l.e.payerId)
  const rate = l.nursing ? payer?.marginal ?? 0.2 : 0.2
  const rows: [string, string][] = [['Paid', eur(l.e.amount)], ['Insurer pays back', l.insurerBasis === 'closed' ? 'Claim window closed' : l.insurerBasis === 'none' ? 'Not covered' : `${eur(l.insurerRefund)} (${l.insurerBasis})`], ...(l.dpsOver ? [['Over DPS cap', eur(l.dpsOver)] as [string, string]] : []), ['Claimable for tax relief', eur(l.net)], [`Relief at ${rate * 100}% to ${name(l.e.payerId).split(' ')[0]}`, eur(l.net * rate)]]
  return <>
    <h3 className="pr-8 text-lg font-bold leading-snug">{l.e.provider}</h3>
    <div className="mt-1 text-sm text-stone-500">{fmtDate(l.e.date)} · {cat?.label} · patient {name(l.e.patientId).split(' ')[0]}</div>
    <div className="mt-2">{statusChip(l)}</div>
    <div className="mt-4 rounded-2xl bg-stone-50 p-3">{rows.map(([k, v]) => <div key={k} className="flex justify-between py-1 text-[15px]"><span className="text-stone-600">{k}</span><span className="font-medium tabular-nums">{v}</span></div>)}</div>
    <div className="mt-3 rounded-2xl border border-stone-200 p-3"><div className="text-sm font-semibold text-stone-800">Why: {RULES[l.ruleId]?.title}</div><p className="mt-1 text-sm leading-snug text-stone-600">{RULES[l.ruleId]?.detail}</p><div className="mt-1.5"><RuleLink id={l.ruleId} /></div></div>
    <Evidence l={l} c={c} />
    {policyOf(c.st.hh, l.e.patientId) && cat?.benefit && <p className="mt-3 text-xs text-stone-500">Your plan, {BENEFIT_NAME[cat.benefit as BenefitKey].toLowerCase()}: {describeBenefit(policyOf(c.st.hh, l.e.patientId)!.benefits.items[cat.benefit as BenefitKey])}.</p>}
    <div className="mt-3"><Btn testid="open-journey" onClick={() => { c.setOpen(null); c.setJourney(l.e.id) }}><Sparkles size={18} />Claim and file this for me</Btn></div>
    {l.insurerDeadline && l.insurerBasis === 'expected' && <p className="mt-3 text-xs text-stone-500">Insurer claim deadline: {fmtDate(l.insurerDeadline)}. <RuleLink id="P5" /></p>}
    <p className="mt-2 text-xs text-stone-500">Tax claim deadline: {fmtDate(l.expires)}. Receipt kept until {l.year + 6}. <RuleLink id="T12" /></p>
    <div className="mt-4"><Btn kind="ghost" onClick={() => { c.up(s => ({ ...s, expenses: s.expenses.filter(e => e.id !== l.e.id) })); c.setOpen(null) }}><Trash2 size={16} />Delete receipt</Btn></div>
  </>
}

// ---------- automation runner (sandbox) ----------
export interface Run { title: string; steps: string[]; finish: () => string }
const tickMs = () => ((globalThis as any).__SALUS_FAST__ ? 10 : 1000)
const scanMs = () => ((globalThis as any).__SALUS_FAST__ ? 40 : 10000)
const stepMs = () => ((globalThis as any).__SALUS_FAST__ ? 0 : 700)
const mkRef = (prefix: string) => `${prefix.toUpperCase()}-${Date.now().toString(36).toUpperCase().slice(-6)}`
function Runner({ run, onClose }: { run: Run; onClose: () => void }) {
  const [i, setI] = useState(0); const [result, setResult] = useState(''); const fired = useRef(false)
  useEffect(() => {
    if (i < run.steps.length) { const t = setTimeout(() => setI(i + 1), stepMs()); return () => clearTimeout(t) }
    if (!fired.current) { fired.current = true; setResult(run.finish()) }
  }, [i, run])
  return <div className="no-print absolute inset-0 z-50 flex items-end bg-stone-900/50">
    <div className="rise w-full rounded-t-3xl bg-white p-5 pb-8">
      <div className="flex items-center gap-2"><Sparkles size={18} className="text-teal-800" /><h3 className="text-lg font-bold">{run.title}</h3></div>
      <div className="mt-4 space-y-2.5">{run.steps.map((s, k) => <div key={s} className={`flex items-start gap-3 text-[15px] transition ${k > i ? 'opacity-30' : ''}`}>
        <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${k < i ? 'bg-emerald-600 text-white' : k === i ? 'border-2 border-teal-700 border-t-transparent animate-spin' : 'border-2 border-stone-300'}`}>{k < i && <Check size={13} />}</span>
        <span className={k < i ? 'text-stone-800' : 'text-stone-600'}>{s}</span></div>)}</div>
      {result && <div data-testid="run-result" className="rise mt-4 rounded-2xl bg-emerald-50 p-4 text-[15px] font-medium text-emerald-900 ring-1 ring-emerald-200">{result}</div>}
      <p className="mt-3 flex gap-1.5 text-[11px] leading-snug text-stone-400"><Shield size={13} className="mt-0.5 shrink-0" />Sandbox run. Insurer and Revenue systems are simulated in this demo; live submission needs an insurer connection and registered tax agent status.</p>
      <div className="mt-3"><Btn testid="run-close" disabled={!result} onClick={onClose}>{result ? 'Done' : 'Working...'}</Btn></div>
    </div>
  </div>
}
function insurerRun(c: Ctx, ls: Line[]): Run {
  const pol = c.st.hh.policies.find(p => p.id === ls[0].policyId)!; const ins = INSURERS[pol.insurerId]; const total = ls.reduce((a, l) => a + l.insurerRefund, 0)
  return { title: `Claiming from ${ins.name}`, steps: [`Opening ${ins.claimHow}`, `Member ${pol.memberNo || 'on file'} · ${pol.planName}`, `Uploading ${ls.length} receipt${ls.length > 1 ? 's' : ''}`, 'Entering provider, date, amount and benefit type', 'Submitting claim'],
    finish: () => { const ref = mkRef(pol.insurerId); c.patchMany(ls.map(l => l.e.id), { claim: 'submitted', claimRef: ref }); return `Claim submitted. Reference ${ref}. Expected payment ${eur(total)}.` } }
}
function revenueRun(c: Ctx, person: Person, year: number, ls: Line[]): Run {
  const gross = ls.reduce((a, l) => a + l.e.amount, 0); const back = ls.reduce((a, l) => a + l.insurerRefund + l.dpsOver, 0); const net = ls.reduce((a, l) => a + l.net, 0)
  const rate = (l: Line) => l.nursing ? person.marginal : 0.2; const relief = Math.min(ls.reduce((a, l) => a + l.net * rate(l), 0), person.taxPaid)
  return { title: `Filing with Revenue for ${person.name.split(' ')[0]}`, steps: ['Connecting to Revenue as your tax agent', `Opening ${year} ${year === c.thisYear ? 'real-time credits' : 'Income Tax Return'}: Health Expenses`, `Entering health expenses of ${eur(gross)}`, `Declaring ${eur(back)} received or receivable from insurer and State`, `Saving ${ls.length} receipt${ls.length > 1 ? 's' : ''} to Receipts Tracker`, 'Signing declaration and submitting'],
    finish: () => { const ref = mkRef('rev'); c.patchMany(ls.map(l => l.e.id), { taxRef: ref }); return `Filed. Acknowledgement ${ref}. Claimed ${eur(net)}; estimated refund ${eur(relief)}.` } }
}

// ---------- one receipt, end to end ----------
function Journey({ l, c }: { l: Line; c: Ctx }) {
  const hh = c.st.hh; const pol = policyOf(hh, l.e.patientId); const ins = pol ? INSURERS[pol.insurerId] : undefined
  const cat = CATEGORIES[l.e.category]; const ben = pol && cat?.benefit ? pol.benefits.items[cat.benefit] : undefined
  const plan = PLANS.find(p => p.id === pol?.planId)
  const payer = hh.people.find(p => p.id === l.e.payerId) ?? hh.people[0]; const first = payer.name.split(' ')[0]
  const rate = l.nursing ? payer.marginal : 0.2; const relief = l.potential * rate; const noTax = payer.taxPaid <= 0
  const Step = ({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) => <div className="mt-3 rounded-2xl border border-stone-200 p-4"><div className="flex items-center gap-2"><span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold ${done ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'}`}>{done ? <Check size={14} /> : n}</span><span className="text-[15px] font-semibold">{title}</span></div><div className="mt-2">{children}</div></div>
  return <>
    <h3 className="pr-8 text-lg font-bold leading-snug">{l.e.provider}</h3>
    <div className="text-sm text-stone-500">{fmtDate(l.e.date)} · {cat?.label} · paid {eur(l.e.amount)}</div>
    <Step n={1} title="Your insurer" done={!!l.e.claim}>
      {!pol || !ins ? <p className="text-sm text-stone-600">No health insurance on file, so this goes straight to tax relief.</p>
        : l.insurerBasis === 'closed' ? <p className="text-sm text-stone-600">Past the {ins.name} claim deadline. The full amount goes to tax relief. <RuleLink id="P5" /></p>
        : l.insurerRefund > 0 ? <>
          <div data-testid="j-insurer" className="text-2xl font-bold tracking-tight text-teal-800">{eur(l.insurerRefund)} back</div>
          <p className="mt-1 text-sm text-stone-600">{pol.planName} pays {cat?.benefit ? BENEFIT_NAME[cat.benefit].toLowerCase() : ''}: {describeBenefit(ben)}.{plan?.tob && <> <a className="text-teal-800 underline decoration-teal-800/30" href={plan.tob.url} target="_blank" rel="noreferrer">Table of cover, {plan.tob.effective}</a></>}</p>
          {l.e.claim ? <p className="mt-2 text-sm font-medium text-emerald-700">{l.e.claim === 'paid' ? 'Paid by insurer' : `Submitted · ${l.e.claimRef}`}</p>
            : <div className="mt-3"><Btn testid="j-claim" onClick={() => c.run(insurerRun(c, [l]))}>Claim it for me</Btn></div>}
        </> : <p className="text-sm text-stone-600">{ben ? `Your ${pol.planName} limit for this benefit is used up or under the excess (${describeBenefit(ben)}).` : `${pol.planName} has no benefit for this type of care.`}</p>}
    </Step>
    <Step n={2} title="Tax relief" done={!!l.e.taxRef}>
      {l.status === 'excluded' ? <p className="text-sm text-stone-600">{l.reason}. <RuleLink id={l.ruleId} /></p> : <>
        <div data-testid="j-relief" className="text-2xl font-bold tracking-tight text-teal-800">{eur(noTax ? 0 : relief)} refund{l.status === 'needs_evidence' && !noTax ? <span className="ml-2 align-middle text-xs font-semibold text-amber-700">once the document is on file</span> : null}</div>
        <p className="mt-1 text-sm text-stone-600">{eur(l.e.amount)} paid, less {eur(l.insurerRefund + l.dpsOver)} from insurer and State, leaves {eur(l.potential)} at {rate * 100}% for {first}. <RuleLink id={l.ruleId} /></p>
        <Evidence l={l} c={c} />
        {noTax && <p className="mt-2 flex gap-1.5 text-sm text-amber-800"><Info size={15} className="mt-0.5 shrink-0" /><span>{first} pays no income tax, so Revenue has nothing to refund. Relief follows whoever pays the bill. <RuleLink id="T10" /></span></p>}
        {l.e.taxRef ? <p className="mt-2 text-sm font-medium text-emerald-700">Filed · {l.e.taxRef}</p>
          : <div className="mt-3"><Btn testid="j-file" disabled={l.status !== 'qualifies' || noTax || l.net <= 0} onClick={() => c.run(revenueRun(c, payer, l.year, [l]))}>File it for me</Btn></div>}
      </>}
    </Step>
    <div className="mt-3"><Btn kind="ghost" onClick={() => c.setJourney(null)}>Close</Btn></div>
  </>
}

// ---------- claims ----------
function ClaimsView({ c }: { c: Ctx }) {
  const [mode, setMode] = useState<'insurer' | 'tax'>('insurer')
  const hh = c.st.hh; const scope = (l: Line) => !c.who || l.e.patientId === c.who
  const pols = hh.policies.filter(p => !c.who || p.memberIds.includes(c.who))
  const total = (ls: Line[]) => ls.reduce((a, l) => a + l.insurerRefund, 0)
  const yr = c.lines.filter(l => l.year === c.year && scope(l))
  const s = c.summary
  const Row = ({ k, v, bold }: { k: string; v: string; bold?: boolean }) => <div className={`flex justify-between gap-3 py-1 ${bold ? 'border-t border-stone-200 pt-2 font-semibold' : ''}`}><span className={bold ? '' : 'text-stone-600'}>{k}</span><span className="tabular-nums">{v}</span></div>
  return <>
    <H sub="Insurer first, then tax relief on what is left.">Claims</H>
    <WhoTabs c={c} />
    <div className="no-print mb-4 grid grid-cols-2 rounded-xl bg-stone-200/70 p-1 text-sm font-semibold">{(['insurer', 'tax'] as const).map(m => <button key={m} data-testid={`tab-${m}`} onClick={() => setMode(m)} className={`rounded-lg py-2 ${mode === m ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'}`}>{m === 'insurer' ? '1. Insurer' : '2. Revenue'}</button>)}</div>
    {mode === 'insurer' && <div className="space-y-3"><div className="no-print"><YearTabs c={c} /></div>
      <Card className="grid grid-cols-3 gap-2 text-center">{([['Claimed', total(yr.filter(l => l.e.claim))], ['Still to claim', total(yr.filter(l => l.insurerBasis === 'expected' && !l.e.claim))], ['Total back', total(yr)]] as [string, number][]).map(([k, v]) => <div key={k}><div className="text-xs text-stone-500">{k}</div><div data-testid={`ins-${k[0]}`} className="text-lg font-bold tabular-nums">{eur(v)}</div></div>)}</Card>
      {!pols.length && <Card className="text-sm text-stone-600">No health insurance on file. Choose a plan for each family member in settings and Salus will work out what it should pay back.</Card>}
      {pols.map(pol => { const ins = INSURERS[pol.insurerId]; const mine = yr.filter(l => l.policyId === pol.id)
        const ready = c.lines.filter(l => l.policyId === pol.id && scope(l) && l.insurerBasis === 'expected' && !l.e.claim); const closed = c.lines.filter(l => l.policyId === pol.id && scope(l) && l.insurerBasis === 'closed')
        const refs = [...new Set(mine.map(l => l.e.claimRef).filter(Boolean))]; const members = hh.people.filter(p => pol.memberIds.includes(p.id) && scope({ e: { patientId: p.id } } as Line))
        return <Card key={pol.id}>
          <div className="flex items-start justify-between gap-2"><div><div className="text-sm text-stone-500">{ins.name} · {pol.planName}</div><div className="text-xs text-stone-400">{pol.memberNo}</div></div>{ready.length ? <Chip tone="warn">{ready.length} to claim</Chip> : refs.length ? <Chip tone="good">All claimed</Chip> : null}</div>
          <div className="mt-2 text-3xl font-bold tracking-tight">{eur(total(mine))}</div><div className="text-sm text-stone-500">back for {c.year} across {mine.filter(l => l.insurerRefund > 0).length} receipts</div>
          {members.length > 1 && <div className="mt-3 rounded-xl bg-stone-50 p-3">{members.map(p => <div key={p.id} className="flex justify-between py-0.5 text-sm"><span className="text-stone-600">{first(p.name)}</span><span className="font-medium tabular-nums">{eur(total(mine.filter(l => l.e.patientId === p.id)))}</span></div>)}</div>}
          {!pol.benefits.sourced && <p className="mt-2 flex gap-1.5 text-xs text-amber-700"><Info size={14} className="mt-0.5 shrink-0" />The benefits table for this plan is not loaded, so its refunds show as zero.</p>}
          {refs.length > 0 && <p className="mt-2 text-sm font-medium text-emerald-700">Submitted: {refs.join(', ')}</p>}
          <div className="mt-2 space-y-1 text-sm text-stone-600"><div><span className="font-semibold text-stone-800">Where:</span> {ins.claimHow}</div><div><span className="font-semibold text-stone-800">Deadline:</span> {ins.claimDeadline} <RuleLink id="P5" /></div></div>
          {ready.length > 0 && <div className="mt-3"><Btn testid={`approve-insurer-${pol.id}`} onClick={() => c.run(insurerRun(c, ready))}><Sparkles size={18} />Submit {ready.length} for me</Btn></div>}
          {closed.length > 0 && <p className="mt-2 text-xs text-stone-500">{closed.length} older receipts are past this insurer's claim deadline and go to tax relief in full.</p>}
        </Card> })}
    </div>}
    {mode === 'tax' && <div className="space-y-3"><div className="no-print"><YearTabs c={c} /></div>
      {c.who && <p className="text-xs text-stone-500">Showing claims that arise from {first(hh.people.find(p => p.id === c.who)?.name ?? '')}'s care. Each is filed by whoever paid.</p>}
      {!s.payers.length && <Card className="text-sm text-stone-500">Nothing claimable for {c.year} yet.</Card>}
      {s.payers.map(p => { const open = p.lines.filter(l => !l.e.taxRef); const filed = p.lines.filter(l => l.e.taxRef); const f = p.form; const refs = [...new Set(filed.map(l => l.e.taxRef))]
        return <Card key={p.person.id}>
          <div className="flex items-center justify-between"><div><div className="text-[15px] font-semibold">{p.person.name}</div><div className="text-sm text-stone-500">Tax year {c.year} · {p.person.taxStatus === 'self' ? 'ROS Form 11' : 'myAccount'}</div></div>{filed.length > 0 && <Chip tone="good">{open.length ? 'Part filed' : 'Filed'}</Chip>}</div>
          <div className="mt-3 rounded-xl border border-stone-200 p-3 text-sm">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">Health expenses claim, completed for you</div>
            <Row k="1. Nursing home" v={eur(f.nursing)} /><Row k="2. Non-routine dental (Med 2 held)" v={eur(f.dental)} /><Row k="3. Other qualifying expenses" v={eur(f.other)} />
            <Row bold k="Total health expenses" v={eur(f.total)} />
            <Row k="Less: received or receivable from insurer" v={`- ${eur(f.insurer)}`} /><Row k="Less: from HSE or other State source" v={`- ${eur(f.state)}`} />
            <Row bold k="Amount claimed" v={eur(f.net)} />
            <div className="mt-1 flex justify-between rounded-lg bg-teal-50 px-2 py-1.5 font-semibold text-teal-900"><span>Estimated refund</span><span data-testid={`relief-${p.person.id}`} className="tabular-nums">{eur(p.relief)}</span></div>
          </div>
          <p className="mt-1.5 text-[11px] text-stone-400">{p.lines.length} receipts behind these figures. Layout follows the health expenses panel of Revenue's paper return.</p>
          {p.stranded > 0 && <p className="mt-2 flex gap-1.5 text-sm text-amber-800"><Info size={15} className="mt-0.5 shrink-0" /><span>{eur(p.stranded)} cannot be refunded because {p.person.name.split(' ')[0]} did not pay enough tax in {c.year}. <RuleLink id="T10" /></span></p>}
          {refs.length > 0 && <p className="mt-2 text-sm font-medium text-emerald-700">Filed: {refs.join(', ')}{open.length ? ` · ${open.length} new receipt${open.length > 1 ? 's' : ''} since` : ''}</p>}
          <p className="mt-2 text-xs text-stone-500">Claim by {fmtDate(s.expires)}. Receipts kept six years, sent only if Revenue asks. <RuleLink id="T13" /></p>
          {p.relief > 0 && <div className="no-print mt-3 grid grid-cols-[1fr_auto] gap-2"><Btn testid={`approve-${p.person.id}`} disabled={!open.length} onClick={() => c.run(revenueRun(c, p.person, c.year, open))}><Sparkles size={18} />{open.length ? `File ${filed.length ? 'update' : 'it'} for me` : 'All filed'}</Btn><Btn kind="soft" className="!w-auto" onClick={() => { try { window.print() } catch { c.say('Printing is not available here') } }}><Printer size={16} /></Btn></div>}
        </Card> })}
    </div>}
  </>
}

// ---------- renewal ----------
function RenewView({ c }: { c: Ctx }) {
  const pols = c.st.hh.policies; const [pid, setPid] = useState<string | null>(null); const [all, setAll] = useState(false)
  const pol: Policy | undefined = pols.find(p => p.id === pid) ?? pols.find(p => c.who && p.memberIds.includes(c.who)) ?? pols[0]
  const adults = pol ? Math.max(1, pol.memberIds.filter(id => !c.st.hh.people.find(p => p.id === id)?.child).length) : 1
  const rows = useMemo(() => pol ? compareSwitch(pol, c.st.expenses, c.now, adults) : [], [pol, c.st.expenses, c.now, adults])
  if (!pol) return <><H>Renewal</H><Card className="text-sm text-stone-600">Add your health insurance plan in settings to compare the market at renewal.</Card></>
  const ins = INSURERS[pol.insurerId]; const days = daysBetween(c.now, pol.renewal); const cur = rows.find(r => r.current)
  const shown = all ? rows : rows.filter(r => r.current || (r.refunds != null && r.band === cur?.band)).slice(0, 6)
  return <>
    <H sub="Your last 12 months of care, run through each plan's published benefits.">Renewal check</H>
    {pols.length > 1 && <div className="mb-3 flex gap-1.5 overflow-x-auto">{pols.map(p => <button key={p.id} onClick={() => setPid(p.id)} className={`shrink-0 rounded-full px-3 py-1 text-sm font-semibold ${p.id === pol.id ? 'bg-teal-800 text-white' : 'bg-white text-stone-600 ring-1 ring-stone-200'}`}>{p.planName} ({p.memberIds.length})</button>)}</div>}
    <Card>
      <div className="flex items-center justify-between"><div><div className="text-sm text-stone-500">{ins.name}</div><div className="text-[17px] font-semibold">{pol.planName}</div></div><Chip tone={days <= 30 ? 'warn' : 'info'}>{days >= 0 ? `Renews in ${days} days` : 'Renewed'}</Chip></div>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">{[['Premium', cur?.premium], ['Paid back', cur?.refunds], ['Net cost', cur?.netCost]].map(([k, v]: any) => <div key={k} className="rounded-xl bg-stone-50 p-2"><div className="text-xs text-stone-500">{k}</div><div className="font-semibold tabular-nums">{eur(v ?? 0)}</div></div>)}</div>
      <p className="mt-2 text-xs text-stone-500">Covers {c.st.hh.people.filter(p => pol.memberIds.includes(p.id)).map(p => first(p.name)).join(', ')}.{pol.memberIds.length > adults ? ` Premiums shown are for the ${adults} adult${adults > 1 ? 's' : ''} only; child prices are not in the HIA bulletin.` : ''} Premium tax relief is already in your price. <RuleLink id="P1" /></p>
    </Card>
    <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">{all ? 'All plans' : 'Plans in your price band'}</div>
    <div className="space-y-2">{shown.map(r => <Card key={r.plan.id} className={r.current ? '!ring-2 !ring-teal-700' : ''}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="text-xs text-stone-500">{r.insurer.name} · {BAND_LABEL[r.band]}</div><div className="truncate text-[15px] font-semibold">{r.plan.name}</div></div>{r.current ? <Chip tone="info">Your plan</Chip> : r.diff == null ? <Chip tone="mute">Price only</Chip> : <Chip tone={r.diff < 0 ? 'good' : 'mute'}>{r.diff < 0 ? `${eur(-r.diff)} lower` : `${eur(r.diff)} higher`}</Chip>}</div>
      {r.refunds == null ? <div className="mt-2 text-sm text-stone-600">Premium {eur(r.premium)} · benefits table not loaded yet</div>
        : <div className="mt-2 flex justify-between text-sm text-stone-600"><span>Premium {eur(r.premium)}</span><span>Paid back {eur(r.refunds)}</span><span className="font-semibold text-stone-900">Net {eur(r.netCost!)}</span></div>}
      {r.plan.tob && <a className="mt-1 inline-flex items-center gap-1 text-[11px] text-teal-800 underline decoration-teal-800/30" href={r.plan.tob.url} target="_blank" rel="noreferrer">Benefits source: {r.plan.tob.effective}<ExternalLink size={10} /></a>}
      {r.flags.map(f => <p key={f} className="mt-1.5 flex gap-1.5 text-xs leading-snug text-stone-500"><Info size={13} className="mt-0.5 shrink-0" />{f}</p>)}
    </Card>)}</div>
    <div className="mt-2"><Btn kind="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length} plans`}</Btn></div>
    <Card className="mt-2 space-y-2 text-sm text-stone-600">
      <div className="text-[15px] font-semibold text-stone-900">Before you switch</div>
      <p>Price is the same whatever your age or health. <RuleLink id="S1" /></p>
      <p>Waiting periods you have served carry over to a plan with similar benefits. <RuleLink id="S2" /></p>
      <p>Never leave a gap in cover of more than 13 weeks. <RuleLink id="S3" /></p>
      <p>{ins.name} cooling-off: {ins.coolingOff}. {ins.midTerm}. <RuleLink id="S4" /></p>
    </Card>
    <div className="mt-3"><Btn testid="broker" onClick={() => c.say('Demo: this would refer you to an authorised broker')}>Talk to an authorised broker</Btn></div>
    <p className="mt-3 text-[11px] leading-snug text-stone-400">A comparison of day-to-day refunds only, not advice or a recommendation, and not a comparison of hospital cover. Premiums: <a className="underline" href={PRICE_SOURCE.url} target="_blank" rel="noreferrer">{PRICE_SOURCE.label}</a>, per adult. "Paid back" uses each plan's own published table ({SOURCED} of {PLANS.length} loaded; some are older editions, dates shown). Appliance lists and direct-pay scans are not modelled. Check hia.ie before acting.</p>
  </>
}

// ---------- settings ----------
function MoreView({ c, reset }: { c: Ctx; reset: () => void }) {
  const hh = c.st.hh
  const setPerson = (id: string, p: Partial<Person>) => c.up(s => ({ ...s, hh: { ...s.hh, people: s.hh.people.map(x => x.id === id ? { ...x, ...p } : x) } }))
  const setPlan = (pid: string, planId: string) => c.up(s => {
    const pols = s.hh.policies.map(p => ({ ...p, memberIds: p.memberIds.filter(m => m !== pid) })); const plan = PLANS.find(p => p.id === planId)
    if (plan) { const ex = pols.find(p => p.planId === planId); if (ex) ex.memberIds = [...ex.memberIds, pid]; else pols.push({ id: `pol-${Date.now()}`, insurerId: plan.insurerId, planId: plan.id, planName: plan.name, renewal: `${c.thisYear + 1}-01-01`, memberIds: [pid], premium: plan.price, benefits: plan.benefits ?? EMPTY_BENEFITS }) }
    return { ...s, hh: { ...s.hh, policies: pols.filter(p => p.memberIds.length) } }
  })
  const [nm, setNm] = useState('')
  return <>
    <H>Settings</H>
    {c.st.account && <Card className="mb-4"><div className="text-[15px] font-semibold">{c.st.account.name}</div><div className="text-sm text-stone-500">{c.st.account.email}</div></Card>}
    <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-stone-400">Family and cover</div>
    <FamilyEditor hh={hh} setHh={h => c.up(s => ({ ...s, hh: h }))} thisYear={c.thisYear} />
    <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">Connected accounts</div>
    <Card><Connections hh={hh} conn={c.st.conn} setConn={conn => c.up(s => ({ ...s, conn }))} /></Card>
    {hh.policies.length > 0 && <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">What each plan pays back</div>}
    {hh.policies.map(pol => { const tob = PLANS.find(p => p.id === pol.planId)?.tob; return <Card key={pol.id} className="mb-2">
      <div className="text-sm font-semibold text-stone-800">{INSURERS[pol.insurerId].name} · {pol.planName}</div><div className="text-xs text-stone-500">{hh.people.filter(p => pol.memberIds.includes(p.id)).map(p => first(p.name)).join(', ')}</div>
      {pol.benefits.sourced ? <>
        <div className="mt-2 divide-y divide-stone-100">{(Object.entries(pol.benefits.items) as [BenefitKey, any][]).map(([k, b]) => <div key={k} className="flex justify-between gap-3 py-1.5 text-sm"><span className="font-medium text-stone-800">{BENEFIT_NAME[k]}</span><span className="text-right text-stone-600">{describeBenefit(b)}</span></div>)}</div>
        <p className="mt-2 text-xs text-stone-500">Annual excess per member: EUR {pol.benefits.d2d.excess} day-to-day{pol.benefits.op ? `, EUR ${pol.benefits.op.excess} out-patient` : ''}.{tob && <> Source: <a className="text-teal-800 underline" href={tob.url} target="_blank" rel="noreferrer">{tob.effective}</a>.{tob.note ? ` ${tob.note}.` : ''}</>}</p>
      </> : <p className="mt-1 text-sm text-amber-700">This plan's benefits table is not loaded yet, so its refunds show as zero.</p>}
    </Card> })}
    <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">Automation</div>
    <Card><Toggle on={c.st.autopilot} onChange={v => c.up(s => ({ ...s, autopilot: v }))} label="Autopilot" sub="Claim my insurer and file my tax relief automatically as receipts arrive" /></Card>
    <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">Receipt sources</div>
    <Card className="divide-y divide-stone-100">{([['email', 'Read my email'], ['camera', 'Scan my camera roll'], ['upload', 'Add receipts myself']] as const).map(([k, label]) => <Toggle key={k} on={c.st.sources[k]} onChange={v => c.up(s => ({ ...s, sources: { ...s.sources, [k]: v } }))} label={label} />)}</Card>
    <div className="mb-1.5 mt-4 text-xs font-semibold uppercase tracking-wide text-stone-400">The rules Salus applies ({Object.keys(RULES).length})</div>
    <Card className="divide-y divide-stone-100 !p-0">{Object.values(RULES).map(r => <div key={r.id} className="px-4 py-3"><div className="flex items-center justify-between gap-2"><div className="text-sm font-semibold text-stone-800">{r.id} · {r.title}</div><RuleLink id={r.id} /></div><p className="mt-0.5 text-[13px] leading-snug text-stone-500">{r.detail}</p></div>)}</Card>
    <p className="mt-2 text-[11px] text-stone-400">Rules checked against official sources on 28 Nov 2026. Filing and claim submission run in a sandbox. Salus is a demo and does not give tax, legal or insurance advice.</p>
    <div className="mt-4 space-y-2">{c.st.demo && <Btn testid="load-all" kind="soft" onClick={() => { c.addExpenses(FAMILY_ALL); c.say('Demo receipts loaded'); c.go('home') }}>Load all demo receipts</Btn>}{c.st.demo && <Btn testid="demo-restart" kind="soft" onClick={() => { c.up(() => demoState()); c.setWho(null); c.go('home') }}>Restart demo: signed in, no receipts</Btn>}<Btn testid="reset" kind="ghost" onClick={reset}>Reset and delete everything</Btn></div>
  </>
}
