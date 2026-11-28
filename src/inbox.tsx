"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { insurers, insurerIds, revenueIcon, revenuePortal, type Insurer } from "./insurers";
import { SalusBrand, SalusSettings, SalusTabs } from "./salus-ui";
import { AgentActivity } from "./activity-feed";
import type { AgentActivityItem } from "./agent-activity";
import type { CopilotTrace } from "./copilot-session";

export type Visit = { id: string; provider: string; occurred_at: string; amount: number | null; status: string; reference: string | null; insurer: Insurer | null; reimbursed: number | null; pending_amount: number | null; tax_year: number | null; tax_eligible: number | null; reason: string | null; seen_at: string | null };
export type Attachment = { id: string; visit_id: string; name: string; mime?:string };
type Signal = { visit_id: string; source: string };
type Billing = {ready:boolean;live:boolean;minimum:number;insurer:number;tax:{year:number;amount:number}[];taxTotal:number;paid:number;due:number;pending:number|null};
type Claims = {browser:boolean;agent:boolean;insurer:Insurer|null;runs:{visit_id:string;state:string}[]};
export type InboxData = { visits: Visit[]; files: Attachment[]; signals: Signal[]; billing?:Billing;claims?:Claims;
  activity?:AgentActivityItem[];
  copilot?:{read:CopilotTrace|null;claim:CopilotTrace|null}|null;
  revenue?:{state:"running"|"saving"|"saved"|"sign_in"|"review"|"unknown"|"unavailable"}|null };
const statuses: Record<string, string> = {
  check_visit: "Confirm visit",
  needs_receipt: "Receipt needed",
  receipt_received: "Receipt received",
  submission_unknown: "Check claim submission",
  submitted: "Claim submitted",
  reimbursement_pending: "Reimbursement pending",
  settled: "Settled",
  no_reimbursement: "No reimbursement",
  dismissed: "Dismissed",
};
const sources: Record<string, string> = { manual: "Added manually", gmail: "Email", calendar: "Calendar", "apple-wallet": "Apple Wallet", "open-banking": "Bank feed", "google-wallet": "Google Wallet" };
const attention = new Set(["check_visit", "needs_receipt"]);
const euro = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
export const date = new Intl.DateTimeFormat("en-IE", { dateStyle: "medium", timeZone: "Europe/Dublin" });
const localDate = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Dublin" });
export const money = (cents: number) => euro.format(cents / 100);
export const toCents = (value: FormDataEntryValue | null) => String(value ?? "").trim() === "" ? undefined : Math.round(Number(value) * 100);
export function unreimbursed(item:Visit) {
  return ["settled","no_reimbursement"].includes(item.status) && item.reimbursed !== null && item.amount !== null
    ? Math.max(0,item.amount-item.reimbursed) : null;
}
export const claimMessages:Record<string,string> = {
  running:"Preparing the claim in your private browser.",
  submitting:"Waiting for your insurer’s confirmation.",
  submitted:"The insurer confirmed the claim.",
  sign_in:"Sign in inside the private insurer browser, then try again.",
  review:"Review the claim in your private browser before continuing.",
  unavailable:"The private browser could not open. Close any other provider browser and try again.",
  unknown:"Check your insurer for a reference before submitting again.",
};

export async function request<T = unknown>(path = "", body?: object): Promise<T> {
  const options: RequestInit = { cache: "no-store" };
  if (body) {
    options.method = "POST";
    if (body instanceof FormData) {
      options.body = body;
    } else {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
  }
  const res = await fetch(`/inbox/api${path}`, options);
  const data = await res.json().catch(() => ({})) as {error?: string};
  if (!res.ok) throw new Error(data.error || "The inbox is unavailable. Try again.");
  return data as T;
}

export default function Inbox({ signOut }: {signOut: string}) {
  const params=new URLSearchParams(location.search);
  const tab=params.get("tab") ?? "home";
  const managed=params.get("manage")==="1" || params.has("payment") || location.hash==="#fees";
  const [data, setData] = useState<InboxData>({ visits: [], files: [], signals: [] });
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState(tab==="claims" ? "claims" : "all");
  const [adding, setAdding] = useState(tab==="add");
  const [updating, setUpdating] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    try {
      const next = await request<InboxData>();
      setData(next);
      const id = new URLSearchParams(location.search).get("visit");
      setSelected(previous => previous || (next.visits.some(item => item.id === id) ? id! : next.visits[0]?.id || ""));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not load the inbox.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const url=new URL(location.href);
    if (url.searchParams.has("payment")) {
      url.searchParams.delete("payment");
      history.replaceState(null,"",url.pathname+url.search+"#fees");
      void request("?action=checkout-status",{}).catch(()=>{}).then(refresh);
    } else {
      void refresh();
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 45000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const visible = data.visits.filter(visit => filter === "all" || (filter === "attention" && attention.has(visit.status)) || (filter === "claims" && ["receipt_received", "submission_unknown", "submitted", "reimbursement_pending", "settled", "no_reimbursement"].includes(visit.status)));
  const visit = visible.find(item => item.id === selected) ?? visible[0];
  const insurer = visit?.insurer ? insurers[visit.insurer] : null;
  const files = data.files.filter(file => file.visit_id === visit?.id);
  const signals = data.signals.filter(signal => signal.visit_id === visit?.id);
  const taxLines = data.visits.filter(item => item.tax_year !== null && item.tax_eligible !== null);
  const taxYears = Array.from(new Set(taxLines.map(item => item.tax_year!))).sort((a,b) => b-a);
  const unread = data.visits.filter(item => !item.seen_at && item.status !== "dismissed").length;
  const remaining = visit ? unreimbursed(visit) : null;
  const taxCandidates = data.visits.filter(item => item.tax_eligible===null && (unreimbursed(item) ?? 0)>0);
  const billing=data.billing;
  const claimState=data.claims?.runs.find(run=>run.visit_id===visit?.id)?.state;
  const claimRunning=data.claims?.runs.some(run=>run.state==="running" || run.state==="submitting") ?? false;
  const claimedReceipt=files[0];

  useEffect(()=>{
    if (!claimRunning) return;
    const timer=window.setInterval(()=>void refresh(),2500);
    return ()=>window.clearInterval(timer);
  },[claimRunning,refresh]);

  async function mutate(action: () => Promise<unknown>, result: string) {
    setError(""); setNotice(""); setPending(true);
    try {
      await action();
      await refresh();
      setNotice(result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the change.");
    } finally {
      setPending(false);
    }
  }

  function show(id: string) {
    setSelected(id); setAdding(false); setUpdating("");
    if (data.visits.some(item => item.id === id && !item.seen_at)) {
      void request("?action=seen", { id }).then(refresh).catch(() => {});
    }
  }

  function addVisit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutate(async () => {
      const result = await request<{id: string}>("?action=signal", {
        source: "manual",
        externalId: crypto.randomUUID(),
        provider: form.get("provider"),
        occurredAt: `${form.get("date")}T00:00:00.000Z`,
        amount: toCents(form.get("amount")),
        confirmed: true,
      });
      if (tab==="add") location.assign(`/inbox/receipt?visit=${result.id}`);
      setFilter("all"); setSelected(result.id); setAdding(false);
    }, "Visit added.");
  }

  function update(status: string, values = {}) {
    if (!visit) return;
    void mutate(async () => {
      await request("?action=update", { id: visit.id, status, ...values });
      setUpdating("");
    }, "Visit updated.");
  }

  function submitUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    update(updating, {
      amount: toCents(form.get("amount")),
      reimbursed: toCents(form.get("reimbursed")),
      pendingAmount: toCents(form.get("pendingAmount")),
      reference: String(form.get("reference") ?? "") || undefined,
      insurer: String(form.get("insurer") ?? "") || undefined,
      reason: String(form.get("reason") ?? "") || undefined,
    });
  }

  function saveRelief(event:FormEvent<HTMLFormElement>,year:number) {
    event.preventDefault();
    const amount=toCents(new FormData(event.currentTarget).get("amount"));
    void mutate(()=>request("?action=record-tax-relief",{year,amount}),"Tax relief received saved.");
  }

  async function payFee() {
    setError(""); setNotice(""); setPending(true);
    try {
      const {url}=await request<{url:string}>("?action=checkout",{});
      location.assign(url);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not open checkout.");
      await refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="app salus-shell salus-dashboard">
      <header className="topbar">
        <SalusBrand/>
        {managed ? <nav className="top-links"><a href="/inbox/portals">Provider portals</a><a className="signout" href={signOut}>Sign out</a></nav> : <SalusSettings/>}
      </header>
      {tab==="home" && !managed && <section className="salus-summary" aria-label="Health expenses summary">
        <span>Total reimbursed</span><strong>{money(data.visits.reduce((sum,item)=>sum+(item.reimbursed ?? 0),0))}</strong>
        <div><span>Visits <b>{data.visits.length}</b></span><span>Revenue draft <b>{money(taxLines.reduce((sum,item)=>sum+item.tax_eligible!,0))}</b></span></div>
      </section>}
      <section className="intro">
        <div><h1>{tab==="claims"?"Claims":tab==="expenses"?"Expenses":tab==="add"?"Add a receipt":"Health inbox"}</h1></div>
        {data.claims?.browser && tab!=="add" && <a className="secondary flow-button" href="/inbox/claim-demo">Try test claim</a>}
        {managed && <button className="primary" onClick={() => { setAdding(true); setUpdating(""); }}>Add a visit</button>}
      </section>
      <div className="feedback" aria-live="polite">{error && <p className="error">{error}</p>}{notice && !error && <p className="notice">{notice}</p>}</div>
      <div className="workspace">
        <section className="queue" aria-labelledby="visits-heading">
          <div className="queue-title"><h2 id="visits-heading">Visits</h2>{unread > 0 && <span className="new">{unread} new</span>}</div>
          {managed && <div className="filters" aria-label="Filter visits">
            {[["all", "All"], ["attention", "Needs action"], ["claims", "Claims"]].map(([key, label]) => <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setUpdating(""); }}>{label}</button>)}
          </div>}
          {loading ? <p className="empty">Loading visits…</p> : visible.length ? (
            <ul className="visit-list">{visible.map(item => <li key={item.id}>
              <button onClick={() => show(item.id)} aria-current={item.id === visit?.id && !adding ? "true" : undefined}>
                <span className="visit-title">{item.provider}{!item.seen_at && item.status !== "dismissed" && <span className="dot" aria-label="New visit" />}</span>
                <span className="visit-date">{date.format(new Date(item.occurred_at))}</span>
                <span className={`status status-${item.status}`}>{statuses[item.status]}</span>
              </button>
            </li>)}</ul>
          ) : <p className="empty">{filter === "all" ? "No visits yet." : "No visits in this view."}</p>}
        </section>
        <section className="detail" aria-labelledby="detail-title">
          {adding ? <>
            <h2 id="detail-title">Add a visit</h2>
            <form onSubmit={addVisit} className="form">
              <label>Clinic or provider<input name="provider" required maxLength={120} autoFocus /></label>
              <label>Visit date<input name="date" type="date" required defaultValue={localDate.format(new Date())} max={localDate.format(new Date())} /></label>
              <label>Amount paid (€)<input name="amount" type="number" min="0" max="100000" step="0.01" inputMode="decimal" /></label>
              <div className="actions"><button className="primary" disabled={pending}>Save visit</button><button type="button" className="secondary" onClick={() => setAdding(false)}>Cancel</button></div>
            </form>
          </> : visit ? <>
            <div className="detail-title"><div><p className="meta">{date.format(new Date(visit.occurred_at))}</p><h2 id="detail-title">{visit.provider}</h2></div><span className={`status status-${visit.status}`}>{statuses[visit.status]}</span></div>
            <dl className="facts">
              {visit.amount !== null && <div><dt>Amount paid</dt><dd>{money(visit.amount)}</dd></div>}
              {visit.reimbursed !== null && <div><dt>Insurer paid</dt><dd>{money(visit.reimbursed)}</dd></div>}
              {visit.pending_amount !== null && <div><dt>Still expected</dt><dd>{money(visit.pending_amount)}</dd></div>}
              {remaining !== null && <div><dt>For tax review</dt><dd>{money(remaining)}</dd></div>}
              {insurer && <div><dt>Insurer</dt><dd>{insurer.claims ? <a href={insurer.claims} target="_blank" rel="noreferrer">{insurer.name}</a> : insurer.name}</dd></div>}
              {visit.reference && <div><dt>Claim reference</dt><dd>{visit.reference}</dd></div>}
              {signals.length > 0 && <div><dt>Detected by</dt><dd>{signals.map(signal => sources[signal.source] || signal.source).join(", ")}</dd></div>}
            </dl>
            {visit.reason && <p className="meta">{visit.reason.replace(/^Jim attempted submission\./,"Submission was attempted.")}</p>}
            {managed && visit.status === "check_visit" && <div className="actions"><button className="primary" disabled={pending} onClick={() => update("needs_receipt")}>Confirm visit</button><button className="secondary" disabled={pending} onClick={() => update("dismissed")}>Dismiss</button></div>}
            {visit.status !== "dismissed" && <section className="receipts" aria-labelledby="receipts-heading">
              <h3 id="receipts-heading">Receipts</h3>
              {files.length > 0 && <ul className="attachments">{files.map(file => <li key={file.id}><a href={`/inbox/api?attachment=${file.id}`}>{file.name}</a></li>)}</ul>}
              {["check_visit","needs_receipt","receipt_received"].includes(visit.status) && <a className="flow-button secondary" href={`/inbox/receipt?visit=${visit.id}`}>Add a receipt</a>}
            </section>}
            {(["receipt_received","submitted","reimbursement_pending","submission_unknown"].includes(visit.status) || !!visit.reference) && claimedReceipt && <div className="actions">
              <a className="flow-button primary" href={`/inbox/claim?visit=${visit.id}`}>{visit.status==="receipt_received"?"Review insurance claim":"View insurance claim"}</a>
            </div>}
            {claimState && (visit.status==="receipt_received" || visit.status==="submission_unknown" || claimState==="submitted") &&
              <p className="meta" role="status">{claimMessages[claimState]}</p>}
            {updating ? <form onSubmit={submitUpdate} className="form settlement">
              {updating === "submitted" && <>
                <label>Insurer<select name="insurer" defaultValue={visit.insurer ?? ""} required autoFocus>
                  <option value="" disabled>Choose your insurer</option>
                  {insurerIds.map(id => <option value={id} key={id}>{insurers[id].name}</option>)}
                </select></label>
                <label>Insurer claim reference<input name="reference" required maxLength={120} /></label>
              </>}
              {updating === "submission_unknown" && <label>Insurer<select name="insurer" defaultValue={visit.insurer ?? ""}>
                <option value="">Choose your insurer if known</option>
                {insurerIds.map(id => <option value={id} key={id}>{insurers[id].name}</option>)}
              </select></label>}
              {["no_reimbursement","settled","reimbursement_pending"].includes(updating) &&
                <label>Amount paid (€)<input name="amount" type="number" min="0" max="100000" step="0.01" required defaultValue={visit.amount === null ? "" : visit.amount / 100} /></label>}
              {["settled","reimbursement_pending"].includes(updating) &&
                <label>{updating === "settled" ? "Final insurer reimbursement (€)" : "Insurer reimbursement so far (€)"}<input name="reimbursed" type="number" min="0" max="100000" step="0.01" required defaultValue={visit.reimbursed === null ? "" : visit.reimbursed / 100} /></label>}
              {updating === "reimbursement_pending" && <label>Further payment expected (€)<input name="pendingAmount" type="number" min="0" max="100000" step="0.01" defaultValue={visit.pending_amount === null ? "" : visit.pending_amount / 100} /></label>}
              {["no_reimbursement","submission_unknown","receipt_received"].includes(updating) &&
                <label>{updating === "no_reimbursement" ? "Reason no payment is due" : "What did you verify in the insurer portal?"}<input name="reason" required maxLength={240} /></label>}
              <div className="actions"><button className="primary" disabled={pending}>Save outcome</button><button type="button" className="secondary" onClick={() => setUpdating("")}>Cancel</button></div>
            </form> : <div className="actions">
              {remaining !== null && remaining>0 && <a className="flow-button primary" href={`/inbox/tax-claim?visit=${visit.id}`}>Review Revenue claim</a>}
              {managed && ["receipt_received","submission_unknown"].includes(visit.status) && <button className="secondary" onClick={() => setUpdating("submitted")}>Record claim reference</button>}
              {managed && visit.status === "receipt_received" && <button className="secondary" onClick={() => setUpdating("submission_unknown")}>Flag uncertain submission</button>}
              {managed && visit.status === "submission_unknown" && <button className="secondary" onClick={() => setUpdating("receipt_received")}>Confirm claim was never sent</button>}
              {managed && ["submitted","reimbursement_pending"].includes(visit.status) && <button className="secondary" onClick={() => setUpdating("reimbursement_pending")}>Record pending reimbursement</button>}
              {managed && ["submitted","reimbursement_pending"].includes(visit.status) && <button className="secondary" onClick={() => setUpdating("settled")}>Record settlement</button>}
              {managed && ["receipt_received","submitted","reimbursement_pending"].includes(visit.status) && (visit.reimbursed ?? 0) === 0 && <button className="secondary" onClick={() => setUpdating("no_reimbursement")}>Record no reimbursement</button>}
            </div>}
            {tab==="expenses" && <AgentActivity items={data.activity?.filter(item=>item.visit_id===visit.id)??[]}/>}
          </> : <div className="empty-detail"><span className="mark" aria-hidden="true">+</span><h2 id="detail-title">{loading ? "Loading inbox" : "No visit selected"}</h2><p>{loading ? "Getting your visits." : "Add a visit or pick one from the inbox to attach a receipt."}</p></div>}
        </section>
      </div>
      {(tab==="home" || tab==="claims") && !loading && !error && <AgentActivity items={data.activity??[]} panel linkClaims showEmpty={tab==="home"}/>}
      {(managed || tab==="claims") && taxCandidates.length>0 && <section className="tax-summary detail" aria-labelledby="unreimbursed-heading">
        <h2 id="unreimbursed-heading">Unreimbursed expenses</h2>
        <p className="meta">Review which expenses qualify before adding them to your Revenue draft.</p>
        <ul>{taxCandidates.map(item=><li key={item.id}><a href={`/inbox/tax-claim?visit=${item.id}`}>
          {item.provider} · {date.format(new Date(item.occurred_at))} · {money(unreimbursed(item) ?? 0)}
        </a></li>)}</ul>
      </section>}
      {(managed || tab==="claims") && taxYears.length > 0 && <section className="tax-summary detail" aria-labelledby="tax-heading">
        <h2 id="tax-heading">Revenue health-expense draft</h2>
        <p className="meta">Qualifying expense amounts to review for filing. <a className="connector-icon connector-icon--inline" href={data.claims?.browser ? "/inbox/private-browser?provider=revenue" : revenuePortal} target="_blank" rel="noopener noreferrer" aria-label="Open Revenue myAccount in a new tab" title="Revenue myAccount"><img src={revenueIcon} alt="" width="24" height="24" /></a></p>
        {taxYears.map(year => {
          const lines = taxLines.filter(item => item.tax_year === year);
          const total=lines.reduce((sum,item)=>sum+item.tax_eligible!,0);
          const amount=billing?.tax.find(row=>row.year===year)?.amount;
          return <section key={year}><h3>{year} · {money(total)}</h3>
            <ul>{lines.map(item => <li key={item.id}>{item.provider} · {date.format(new Date(item.occurred_at))} · {money(item.tax_eligible!)}</li>)}</ul>
            <form className="form" key={amount ?? "new"} onSubmit={event=>saveRelief(event,year)}>
              <label>Health-expense tax relief received (€)<input name="amount" type="number" inputMode="decimal" min="0" max={Math.min(total/100,100_000)} step="0.01" required defaultValue={amount===undefined?"":amount/100} /></label>
              <button className="secondary" disabled={pending || billing?.pending!=null}>Save tax relief received</button>
            </form>
          </section>;
        })}
      </section>}
      {managed && billing && <section className="tax-summary detail" id="fees" aria-labelledby="fee-heading">
        <h2 id="fee-heading">Valetodo service fee</h2>
        <p className="meta">5% of final insurer payouts and health-expense tax relief you received. Payment is a one-time charge you approve in Stripe.</p>
        <dl className="facts">
          <div><dt>Insurer payouts</dt><dd>{money(billing.insurer)}</dd></div>
          <div><dt>Tax relief received</dt><dd>{money(billing.taxTotal)}</dd></div>
          <div><dt>Fees paid</dt><dd>{money(billing.paid)}</dd></div>
          <div><dt>Fee balance</dt><dd>{money(billing.due)}</dd></div>
        </dl>
        {billing.ready && !billing.live && <p className="meta">Stripe test mode. No real charges.</p>}
        {billing.pending!=null && <p className="meta">Checkout started for {money(billing.pending)}.</p>}
        {!billing.ready && billing.due>0 && <p className="meta">Online payment is awaiting setup.</p>}
        {billing.ready && billing.due>0 && billing.due<billing.minimum && <p className="meta">You can pay once your balance reaches {money(billing.minimum)}.</p>}
        {billing.ready && (billing.pending!=null || billing.due>=billing.minimum) && <div className="actions">
          <button className="primary" disabled={pending} onClick={()=>void payFee()}>{billing.pending!=null?`Resume Stripe checkout · ${money(billing.pending)}`:`Pay ${money(billing.due)} with Stripe`}</button>
          {billing.pending!=null && <button className="secondary" disabled={pending} onClick={()=>void mutate(()=>request("?action=cancel-checkout",{}),"Checkout status updated.")}>Cancel checkout</button>}
        </div>}
      </section>}
      <SalusTabs active={tab}/>
    </main>
  );
}
