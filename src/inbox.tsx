import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Text";
import { SalusNavigation } from "./salus-ui";
import { insurers, type Insurer } from "./insurers";
import type { CopilotTrace } from "./copilot-session";
import type { ClaimApproval } from "./claim-approval";
import type { AgentActivityItem } from "./agent-activity";
import type { ClaimAgentAction } from "./provider-browser";

export type Visit = {
  id: string;
  provider: string;
  occurred_at: string;
  amount: number | null;
  status: string;
  reference: string | null;
  insurer: Insurer | null;
  reimbursed: number | null;
  tax_eligible: number | null;
  revenue_state: "running" | "saving" | "saved" | "sign_in" | "review" | "unknown" | "unavailable" | null;
};
export type Attachment = { id: string; visit_id: string; name: string; mime: string };
export type InboxData = {
  visits: Visit[];
  files: Attachment[];
  billing?: {taxTotal: number};
  claims?: {browser: boolean; agent: boolean; insurer: Insurer | null; runs: {visit_id: string; state: string; insurer: Exclude<Insurer,"other">}[]};
  copilot?: {read: CopilotTrace | null} | null;
  approvals?: ClaimApproval[];
  agentActions?: ClaimAgentAction[];
  activity?: AgentActivityItem[];
  revenue?: {state: "running" | "saving" | "saved" | "sign_in" | "review" | "unknown" | "unavailable"} | null;
};

export const date = new Intl.DateTimeFormat("en-IE", {dateStyle:"medium",timeZone:"Europe/Dublin"});
export const day = new Intl.DateTimeFormat("en-CA", {year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Europe/Dublin"});
const euro = new Intl.NumberFormat("en-IE", {style:"currency",currency:"EUR"});
export const money = (cents:number) => euro.format(cents / 100);
export const toCents = (value:FormDataEntryValue | null) => value === null || value === "" ? undefined : Math.round(Number(value) * 100);
export function unreimbursed(visit:Visit) {
  return ["settled", "no_reimbursement"].includes(visit.status) && visit.reimbursed !== null && visit.amount !== null
    ? Math.max(0, visit.amount - visit.reimbursed) : null;
}

export function insurerPaid(visit:Visit) {
  if (visit.status === "no_reimbursement") return 0;
  return visit.status === "settled" || visit.status === "reimbursement_pending" ? visit.reimbursed : null;
}

export function insuranceStatus(visit:Visit, state?:string) {
  if (state === "running") return "Preparing claim";
  if (state === "submitting") return "Submitting";
  if (visit.status === "submission_unknown") return "Check submission";
  if (visit.status === "settled") return "Settled";
  if (visit.status === "no_reimbursement") return "No reimbursement";
  if (visit.status === "reimbursement_pending" && (visit.reimbursed ?? 0) > 0) return "Partially reimbursed";
  if (visit.reference || visit.status === "submitted" || visit.status === "reimbursement_pending") return "Awaiting payout";
  if (["sign_in", "review", "unavailable"].includes(state ?? "")) return "Action needed";
  if (visit.status === "receipt_received") return "Ready for review";
  return "Receipt needed";
}

export async function request<T = unknown>(path = "", body?: object): Promise<T> {
  const options: RequestInit = {cache:"no-store"};
  if (body) {
    options.method = "POST";
    if (body instanceof FormData) {
      options.body = body;
    } else {
      options.headers = {"Content-Type":"application/json"};
      options.body = JSON.stringify(body);
    }
  }
  const res = await fetch(`/inbox/api${path}`, options);
  const data = await res.json().catch(() => ({})) as {error?: string};
  if (!res.ok) throw new Error(data.error || "Could not complete the request. Try again.");
  return data as T;
}

function taxStatus(visit:Visit) {
  switch(visit.revenue_state) {
    case "saved": return "Receipt added to Revenue";
    case "running": return "Preparing Revenue receipt";
    case "saving": return "Sending to Revenue";
    case "sign_in":
    case "review":
    case "unknown":
    case "unavailable": return "Check Revenue";
  }
  const balance=unreimbursed(visit);
  return balance===null ? null : balance>0 ? "Ready for tax review" : "No remaining expense";
}

export function ReceiptImage({file,thumbnail=false}:{file:Attachment;thumbnail?:boolean}) {
  const [failed,setFailed]=useState(false);
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.mime)) return null;
  if (failed) return thumbnail ? null : <p className="meta">This browser can’t preview the image. Download the original below.</p>;
  return <img className={thumbnail ? "receipt-thumbnail" : "receipt-original"}
    src={`/inbox/api?attachment=${file.id}&preview=1`} alt={thumbnail ? "" : file.name}
    loading="lazy" decoding="async" onError={()=>setFailed(true)}/>;
}

export default function History({insurance=false}:{insurance?:boolean}) {
  const [data, setData] = useState<InboxData>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const next = await request<InboxData>();
        if (active) {
          setData(next);
          setError("");
        }
      } catch (problem) {
        if (active) setError(problem instanceof Error ? problem.message : "Could not load history.");
      }
    }
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const receipts = data?.visits.filter(visit => visit.status !== "dismissed") ?? [];
  const firstFile = new Map<string,Attachment>();
  for (const file of data?.files ?? []) {
    if (!firstFile.has(file.visit_id)) firstFile.set(file.visit_id,file);
  }
  const runs = new Map(data?.claims?.runs.map(run=>[run.visit_id,run]));
  const claims = insurance ? receipts.filter(visit=>visit.insurer || visit.reference || runs.has(visit.id) || insurerPaid(visit)!==null) : receipts;
  const insuranceTotal = receipts.reduce((total,visit)=>total+(insurerPaid(visit) ?? 0),0);
  const taxTotal = data?.billing?.taxTotal ?? 0;
  return <main className="app receipt-app receipt-workspace">
    <SalusNavigation active={insurance ? "insurance" : "history"}/>
    <header className="receipt-heading">
      <Heading level={1}>{insurance ? "Insurance" : "History"}</Heading>
      {!insurance && <Button label="Add receipt" variant="primary" size="lg" href="/inbox"/>}
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p className="meta" role="status">Loading {insurance ? "insurance" : "history"}…</p>}
    {data && <Card className="receipt-panel savings-summary">
      <Heading level={2}>{insurance ? "Insurance paid back" : "Total savings"}</Heading>
      <strong className="savings-total">{money(insurance ? insuranceTotal : insuranceTotal+taxTotal)}</strong>
      {insurance ? <p className="meta">Reimbursements recorded for your claims.</p> : <dl className="savings-breakdown">
        <div><dt>Insurer payments</dt><dd>{money(insuranceTotal)}</dd></div>
        <div><dt>Tax relief received</dt><dd>{money(taxTotal)}</dd></div>
      </dl>}
    </Card>}
    {data && claims.length === 0 && <p className="meta">{insurance ? "No insurer claims yet." : "No receipt history yet."}</p>}
    {claims.length > 0 && <ul className="receipt-list">
      {claims.map(visit => {
        const file = firstFile.get(visit.id);
        const run = runs.get(visit.id);
        const provider = visit.insurer ?? run?.insurer;
        const paid = insurerPaid(visit);
        const tax = !insurance && taxStatus(visit);
        return <li key={visit.id}><a href={`/inbox?visit=${visit.id}${file ? "" : "&upload=1"}`}>
          {file && <ReceiptImage key={file.id} file={file} thumbnail/>}
          <span className="receipt-list-details"><strong>{visit.provider}</strong>
            <small className="meta">{date.format(new Date(visit.occurred_at))} · {insuranceStatus(visit, run?.state)}</small>
            {insurance && provider && <small className="meta">{insurers[provider].name}</small>}
            {tax && <small className="meta">{tax}</small>}</span>
          <span className="receipt-list-amounts">
            {visit.amount !== null && <strong>{insurance ? "Paid " : ""}{money(visit.amount)}</strong>}
            {paid !== null && <small className="receipt-list-reimbursement">Insurer paid {money(paid)}</small>}
            {insurance && paid !== null && visit.amount !== null && visit.amount > 0 &&
              <small className="meta">{Math.round(100*paid/visit.amount)}% covered{visit.status === "reimbursement_pending" ? " so far" : ""}</small>}
          </span>
        </a></li>;
      })}
    </ul>}
  </main>;
}
