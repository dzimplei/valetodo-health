import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountId, env, withTenant } from "./storage";
import { claimProviderReady, readReceiptWithAgent, runClaimAgent, type ReceiptFile } from "./claim-agent";
import { browserAvailable, browserCommand, browserFrame, claimBrowser, isBrowserProvider, withClaimBrowser, type Provider } from "./provider-browser";
import { getConnections } from "./connections";
import { treatments } from "./insurers";
import { activityStatement, type ActivityImage } from "./agent-activity";
import { waitForClaimApproval, type ApproveClaim } from "./claim-approval";

type Insurer = Exclude<Provider,"revenue">;
type State = "running" | "submitting" | "submitted" | "sign_in" | "review" | "unknown" | "unavailable";
type Run = {visit_id:string;run_id:string;insurer:Insurer;state:State};
type Visit = {id:string;provider:string;occurred_at:string;amount:number|null;status:string;insurer:Insurer|null;updated_at:string};
type Portal = {controls:{index:number;kind:string;label:string}[];actions:{index:number;op:string;field?:string;label?:string}[];
  login:boolean;requiresReview:boolean;reference:string|null;settlement?:number};
const db=()=>env.DB;
const active=new Set<string>();
const dateFormat=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Dublin",year:"numeric",month:"2-digit",day:"2-digit"});
const extensions: Record<string,string>={"application/pdf":"pdf","image/png":"png","image/jpeg":"jpg","image/webp":"webp","image/heic":"heic"};
const input=z.object({
  id:z.string().uuid(), receipt:z.string().uuid(), amount:z.number().int().positive().max(10_000_000),
  treatment:z.enum(treatments), approved:z.literal(true),
  date:z.string().date().optional(), practitioner:z.string().trim().min(1).max(120).optional(),
  insurer:z.enum(["vhi","laya","irish-life-health"]).optional(),
});
const runState=(run:Run,state:State)=>db().prepare("UPDATE claim_runs SET state=?, updated_at=? WHERE visit_id=? AND run_id=?")
  .bind(state,new Date().toISOString(),run.visit_id,run.run_id).run();

function markUnknown(run:Run, insurer:Insurer) {
  db().batch([
    db().prepare("UPDATE claim_runs SET state='unknown',updated_at=? WHERE visit_id=? AND run_id=? AND state='submitting'")
      .bind(new Date().toISOString(),run.visit_id,run.run_id),
    db().prepare("UPDATE visits SET status='submission_unknown',insurer=?,reason=?,updated_at=?,seen_at=NULL WHERE id=? AND owner='owner' AND status='receipt_received' AND EXISTS (SELECT 1 FROM claim_runs WHERE visit_id=? AND run_id=? AND state='unknown')")
      .bind(insurer,"Submission was attempted. Check your insurer for a reference before trying again.",new Date().toISOString(),run.visit_id,run.visit_id,run.run_id),
  ]);
}

export function claimOverview() {
  const account=accountId();
  const browser=browserAvailable(account);
  if (!browser) return {browser,agent:false,insurer:null,runs:[]};
  const insurer=getConnections().insurer;
  const runs=db().prepare("SELECT r.visit_id,r.run_id,r.state,r.insurer FROM claim_runs r JOIN visits v ON v.id=r.visit_id WHERE v.owner='owner'").bind()
    .all<Run>().results;
  if (!active.has(account)) for (const run of runs) {
    if (run.state==="running") {
      runState(run,"review");
      run.state="review";
    } else if (run.state==="submitting") {
      markUnknown(run,run.insurer);
      run.state="unknown";
    }
  }
  return {browser,agent:claimProviderReady(),insurer,runs:runs.map(({visit_id,state,insurer})=>({visit_id,state,insurer}))};
}

export const claimBusy=()=>active.has(accountId());

export async function loadReceipt(id:string,visit:string):Promise<ReceiptFile|null> {
  const metadata=db().prepare("SELECT a.mime FROM attachments a JOIN visits v ON v.id=a.visit_id WHERE a.id=? AND v.id=? AND v.owner='owner'")
    .bind(id,visit).first<{mime:string}>();
  if (!metadata || !extensions[metadata.mime]) return null;
  const object=await env.BUCKET.get("receipts/owner/"+id);
  return object ? {name:"receipt."+extensions[metadata.mime],mime:metadata.mime,data:Buffer.from(object.body).toString("base64"),id} : null;
}

export async function readSavedReceipt(body:unknown) {
  const parsed=z.object({id:z.string().uuid(),receipt:z.string().uuid()}).safeParse(body);
  if (!parsed.success) throw new Error("Choose a receipt attached to this visit.");
  const file=await loadReceipt(parsed.data.receipt,parsed.data.id);
  if (!file) throw new Error("Choose a receipt attached to this visit.");
  return readReceiptWithAgent(file,parsed.data.id);
}

export async function attachClaimReceipt(provider:Provider,visit:string,receipt:string) {
  if (provider==="revenue" || !z.string().uuid().safeParse(visit).success || !z.string().uuid().safeParse(receipt).success) return false;
  const selected=db().prepare("SELECT insurer FROM visits WHERE id=? AND owner='owner' AND status='receipt_received'")
    .bind(visit).first<{insurer:Insurer|null}>();
  if (!selected || (selected.insurer ?? getConnections().insurer)!==provider) return false;
  const file=await loadReceipt(receipt,visit);
  if (!file) return false;
  return withClaimBrowser(provider,async()=>{
    const screen=await claimBrowser<Portal>(provider,{op:"inspect"});
    const controls=screen.controls.filter(control=>control.kind==="file");
    if (screen.login || controls.length!==1) return false;
    await claimBrowser(provider,{op:"upload",index:controls[0].index,file});
    return true;
  });
}

export async function startClaim(body:unknown) {
  const account=accountId();
  if (!browserAvailable(account) || !claimProviderReady()) return {status:503,error:"Automated claim submission is unavailable right now."};
  const parsed=input.safeParse(body);
  if (!parsed.success) return {status:400,error:"Choose a receipt and treatment, then confirm the amount to prepare the claim."};
  const claim=parsed.data;
  if (claim.date && claim.date>dateFormat.format(new Date())) return {status:400,error:"Enter the treatment date from your receipt."};
  if (active.has(account)) return {status:409,error:"A claim is already running for this account."};
  claimOverview();
  active.add(account);
  let started=false;
  try {
    const visit=db().prepare("SELECT id,provider,occurred_at,amount,status,insurer,updated_at FROM visits WHERE id=? AND owner='owner' AND reference IS NULL")
      .bind(claim.id).first<Visit>();
    if (!visit || visit.status!=="receipt_received") return {status:409,error:"This visit already has a claim, or needs a receipt first."};
    const insurer=visit.insurer ?? getConnections().insurer;
    if (!isBrowserProvider(insurer) || insurer==="revenue") return {status:400,error:"Choose a supported insurer in Connections."};
    if (claim.insurer && claim.insurer!==insurer) return {status:409,error:"The selected insurer changed. Review it before submitting."};
    const file=await loadReceipt(claim.receipt,visit.id);
    if (!file) return {status:400,error:"Choose a receipt attached to this visit."};
    const run={visit_id:visit.id,run_id:randomUUID(),insurer,state:"running"} as const;
    db().prepare("INSERT INTO claim_runs VALUES (?,?,?,?,?) ON CONFLICT(visit_id) DO UPDATE SET run_id=excluded.run_id,insurer=excluded.insurer,state=excluded.state,updated_at=excluded.updated_at")
      .bind(run.visit_id,run.run_id,run.insurer,run.state,new Date().toISOString()).run();
    started=true;
    void executeClaim(account,run,visit,insurer,claim,file).finally(()=>active.delete(account)).catch(()=>{});
    return {status:202};
  } finally {
    if (!started) active.delete(account);
  }
}

async function executeClaim(account:string,run:Run,visit:Visit,insurer:Insurer,claim:z.infer<typeof input>,file:NonNullable<Awaited<ReturnType<typeof loadReceipt>>>) {
  let state:State="review";
  let attempted=false;
  let attached=false;
  let portalOpened=false;
  let reference:string|null=null;
  let submitIndex:number|undefined;
  let screenshot:ActivityImage|null=null;
  const details={practitioner:claim.practitioner ?? visit.provider,date:claim.date ?? dateFormat.format(new Date(visit.occurred_at)),
    amount:(claim.amount/100).toFixed(2),treatment:claim.treatment};
  const checked=new Set<string>();
  let requiresReview=false;
  try {
    await withClaimBrowser(insurer,async showActivity=>{
      portalOpened=true;
      await claimBrowser(insurer,{op:"reset"});
      const inspect=async()=>{
        const result=await claimBrowser<Portal>(insurer,{op:"inspect"});
        showActivity(!result.login);
        if (result.login && !attempted) state="sign_in";
        if (result.reference && attempted) reference=result.reference;
        requiresReview=result.requiresReview;
        return {login:result.login,requiresReview,confirmed:Boolean(reference),actions:result.actions,
          completedFields:[...checked],receiptAttached:attached,attempted};
      };
      if ((await inspect()).login) return;
      await runClaimAgent(command=>withTenant(account,async()=>{
        const {op,index,field,dateStyle}=command;
        if (op==="case") return {treatment:details.treatment};
        if (op==="inspect") return inspect();
        if (attempted || !Number.isInteger(index)) return {error:"Inspect the portal for confirmation or current controls."};
        if (op==="click") return claimBrowser(insurer,{op,index});
        if (op==="fill" && (field==="practitioner" || field==="date" || field==="amount" || field==="treatment")) {
          const result=await claimBrowser<object>(insurer,{op,index,field,value:details[field],dateStyle});
          checked.add(field);
          return result;
        }
        if (op==="upload") {
          const result=await claimBrowser<object>(insurer,{op,index,file});
          attached=true;
          return result;
        }
        if (op==="submit" && !requiresReview && attached && checked.has("date") && checked.has("amount") && checked.has("treatment")) {
          const page=await inspect();
          if (!page.login && !page.requiresReview && page.actions.some(action=>action.op==="submit" && action.index===index)) {
            submitIndex=index;
            return {awaitingApproval:true};
          }
        }
        return {error:"The submission needs a receipt, amount, date and matching treatment."};
      }),"insurance",{receipt:file,visit:visit.id});
      if (submitIndex!==undefined) {
        await waitForClaimApproval({kind:"insurer",provider:insurer,amount:claim.amount,date:details.date},{owner:account,visit:visit.id});
        const current=db().prepare("SELECT id FROM visits WHERE id=? AND owner='owner' AND status='receipt_received' AND reference IS NULL AND updated_at=?")
          .bind(visit.id,visit.updated_at).first();
        if (!current || runState(run,"submitting").meta.changes!==1) return;
        attempted=true;
        await claimBrowser(insurer,{op:"submit",index:submitIndex});
      }
      if (attempted && !reference) await inspect();
      if (reference) {
        const frame=await browserFrame(insurer).catch(()=>null);
        const confirmation=await claimBrowser<Portal>(insurer,{op:"inspect"}).catch(()=>null);
        if (confirmation?.reference===reference && !confirmation.login && !confirmation.requiresReview) screenshot=frame;
      }
    },undefined,visit.id);
  } catch {
    if (!attempted && state!=="sign_in") state=portalOpened ? "review" : "unavailable";
    if (attempted && !reference) {
      const screen=await claimBrowser<Portal>(insurer,{op:"inspect"}).catch(()=>null);
      reference=screen?.reference ?? null;
    }
  }
  if (!attempted) {
    runState(run,state);
    return;
  }
  if (!reference) {
    markUnknown(run,insurer);
    return;
  }
  await browserCommand(insurer,{action:"save"}).catch(()=>{});
  const now=new Date().toISOString();
  db().batch([
    db().prepare("UPDATE visits SET status='submitted',amount=?,reference=?,insurer=?,reason=NULL,updated_at=?,seen_at=NULL WHERE id=? AND owner='owner' AND status='receipt_received' AND reference IS NULL")
      .bind(claim.amount,reference,insurer,now,visit.id),
    db().prepare("UPDATE claim_runs SET state=CASE WHEN EXISTS (SELECT 1 FROM visits WHERE id=? AND reference=?) THEN 'submitted' ELSE 'unknown' END,updated_at=? WHERE visit_id=? AND run_id=?")
      .bind(visit.id,reference,now,run.visit_id,run.run_id),
    activityStatement({id:run.run_id,visit:visit.id,kind:"insurer_submitted",provider:insurer,amount:claim.amount,reference,frame:screenshot}),
  ]);
}

export const sampleReceiptDetails = {date:"2025-10-08", paid:7500, reimbursed:4500};

export function sampleReceipt() {
  const stream="BT /F1 12 Tf 40 740 Td (VALETODO-SAMPLE-RECEIPT) Tj 0 -22 Td (Oak Clinic - GP consultation - 8 October 2025 - EUR 75.00) Tj ET\n";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let pdf="%PDF-1.4\n";
  const entries=["0000000000 65535 f \n"];
  for (const [index,object] of objects.entries()) {
    entries.push(String(pdf.length).padStart(10,"0")+" 00000 n \n");
    pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;
  }
  const xref=pdf.length;
  pdf+=`xref\n0 ${entries.length}\n${entries.join("")}trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return {name:"receipt.pdf",mime:"application/pdf",data:Buffer.from(pdf).toString("base64")};
}

export const demoAvailable=()=>browserAvailable(accountId()) && claimProviderReady();
export async function runClaimDemo(approve:ApproveClaim,upload?:ReceiptFile|null,onOpen?:()=>()=>void) {
  const demo="demo";
  const receipt=upload ?? sampleReceipt();
  const extracted=upload ? await readReceiptWithAgent(upload) : null;
  if (extracted && (!extracted.practitioner || !extracted.date || !extracted.amount)) {
    throw new Error("Salus needs a readable provider, date and amount on the screenshot.");
  }
  const paid=extracted?.amount ?? sampleReceiptDetails.paid;
  const values={practitioner:extracted?.practitioner ?? "Oak Clinic (sample)",date:extracted?.date ?? sampleReceiptDetails.date,
    amount:(paid/100).toFixed(2),treatment:extracted?.treatment ?? "GP consultation"};
  return withClaimBrowser(demo,async()=>{
    const filled=new Set<string>();
    let receiptAttached=false;
    let submitIndex:number|undefined;
    await runClaimAgent(async({op,index,field,dateStyle})=>{
      if (op==="case") return {treatment:values.treatment,sandbox:true};
      if (op==="inspect") {
        const page=await claimBrowser<Portal>(demo,{op});
        const filling=page.actions.some(action=>action.op==="fill");
        const ready=receiptAttached && filled.size===4;
        const actions=page.actions.filter(action=>{
          if (action.op==="fill") return action.field && !filled.has(action.field);
          if (action.op==="upload") return filling && !receiptAttached;
          if (action.op==="submit") return ready;
          return action.op==="click" && (!filling || ready) && action.label!=="Back";
        });
        return {actions,requiresReview:page.requiresReview,login:page.login,confirmed:Boolean(page.reference),
          completedFields:[...filled],receiptAttached};
      }
      if (!Number.isInteger(index)) return {error:"Inspect for current controls or confirmation."};
      if (op==="click") {
        const result=await claimBrowser<object>(demo,{op,index});
        // The sample form reads its uploaded file before opening the review screen.
        await new Promise(resolve=>setTimeout(resolve,100));
        return result;
      }
      if (op==="fill" && (field==="practitioner" || field==="date" || field==="amount" || field==="treatment")) {
        const result=await claimBrowser<object>(demo,{op,index,field,dateStyle,value:values[field]});
        filled.add(field);
        return result;
      }
      if (op==="upload") {
        const result=await claimBrowser<object>(demo,{op,index,file:receipt});
        receiptAttached=true;
        return result;
      }
      if (op==="submit" && receiptAttached && filled.size===4) {
        const page=await claimBrowser<Portal>(demo,{op:"inspect"});
        if (!page.login && !page.requiresReview && page.actions.some(action=>action.op==="submit" && action.index===index)) {
          submitIndex=index;
          return {awaitingApproval:true};
        }
      }
      return {error:"Use the sample form and attach its receipt before submitting."};
    },"insurance",{receipt});
    if (submitIndex===undefined) throw new Error("The sample claim did not reach the review step.");
    await approve({kind:"insurer",amount:paid,date:values.date});
    await claimBrowser(demo,{op:"submit",index:submitIndex});
    const {reference,settlement}=await claimBrowser<Portal>(demo,{op:"inspect"});
    if (!reference || !/^SAMPLE-1[A-F0-9]+$/.test(reference) || settlement===undefined || settlement>paid) {
      throw new Error("The sample portal did not confirm submission.");
    }
    const frame=await browserFrame(demo).catch(()=>null);
    const preview=frame?.image && frame.type ? {type:frame.type,image:frame.image.toString("base64")} : undefined;
    return {reference,paid,settlement,unreimbursed:paid-settlement,preview,values,receipt};
  },onOpen);
}
