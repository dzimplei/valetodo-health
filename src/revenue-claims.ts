import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountId, env, privateJson, savePrivateJson, withTenant } from "./storage";
import { browserAvailable, browserFrame, claimBrowser, hasSavedProviderSession, withClaimBrowser } from "./provider-browser";
import { claimProviderReady, runClaimAgent, type ReceiptFile } from "./claim-agent";
import { receiptForRevenue } from "./receipt-file";
import { loadReceipt } from "./claims";
import { activityStatement, type ActivityImage } from "./agent-activity";
import { ClaimApprovalStopped, waitForClaimApproval, type ApproveClaim } from "./claim-approval";

type Provider="revenue"|"demo-revenue";
type State="running"|"saving"|"saved"|"sign_in"|"review"|"unknown"|"unavailable";
type Portal={actions:{index:number;op:string;field?:string;label?:string}[];login:boolean;requiresReview:boolean;receiptSaved:boolean;reference:string|null};
type Totals={paid:number;reimbursed:number;date:string};
const db=()=>env.DB;
const active=new Set<string>();
export const revenueBusy=()=>active.has(accountId());
const dateToday=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Dublin",year:"numeric",month:"2-digit",day:"2-digit"});

export function revenueOverview(visit?:string) {
  if (!revenueBusy()) {
    db().prepare("UPDATE revenue_runs SET state=CASE state WHEN 'saving' THEN 'unknown' ELSE 'review' END,updated_at=? WHERE state IN ('running','saving')")
      .bind(new Date().toISOString()).run();
  }
  return visit ? db().prepare("SELECT state FROM revenue_runs WHERE visit_id=?").bind(visit).first<{state:State}>() : null;
}

export function sampleRevenueFor(visit:string) {
  if (!z.string().uuid().safeParse(visit).success || !browserAvailable(accountId()) ||
    !claimProviderReady() || hasSavedProviderSession("revenue")) return null;
  const eligible=db().prepare(`SELECT v.id FROM visits v LEFT JOIN revenue_runs r ON r.visit_id=v.id
    WHERE v.id=? AND v.owner='owner' AND v.status IN ('submitted','reimbursement_pending','settled','no_reimbursement')
    AND (r.state IS NULL OR r.state IN ('sign_in','review','unavailable'))
    AND EXISTS(SELECT 1 FROM attachments a WHERE a.visit_id=v.id)`).bind(visit).first();
  return eligible ? privateJson<{reference:string}>(`sample-revenue-${visit}.vd`) ?? {reference:null} : null;
}

export function saveSampleRevenue(visit:string,reference:string) {
  savePrivateJson(`sample-revenue-${visit}.vd`,{reference});
}

async function runRevenueBrowser(provider:Provider, totals:Totals, file:ReceiptFile, approve:ApproveClaim,beforeSave:()=>boolean,onOpen?:()=>()=>void,visit?:string) {
  const sandbox=provider==="demo-revenue";
  const account=accountId();
  const [year,month,day]=totals.date.split("-");
  const values={date:totals.date,day,month,year,amount:(totals.paid/100).toFixed(2),
    reimbursed:(totals.reimbursed/100).toFixed(2),category:"Health",subcategory:"General",refundChoice:totals.reimbursed>0?"Yes":"No"};
  const filled=new Set<string>();
  let page:Portal|undefined;
  let opened=false;
  let attached=false;
  let attempted=false;
  let submitIndex:number|undefined;
  let capture:ActivityImage|null=null;
  let login=false;
  let lastAction: string | undefined;
  let availableActions: string[] = [];
  try {
    await withClaimBrowser(provider,async showActivity=>{
      opened=true;
      await claimBrowser(provider,{op:"reset"});
      const inspect=async()=>{
        page=await claimBrowser<Portal>(provider,{op:"inspect"});
        showActivity(!page.login);
        login=page.login && !attempted;
        let actions=page.actions.filter(action=>action.field!=="refundChoice" || !/^(yes|no)$/i.test(action.label??"") || action.label!.toLowerCase()===values.refundChoice.toLowerCase());
        if (sandbox && !page.receiptSaved) {
          const ready=attached && ["date","amount","category","subcategory","refundChoice","reimbursed"].every(field=>filled.has(field));
          actions=actions.filter(action=>{
            if (action.op==="fill") return action.field && !filled.has(action.field);
            if (action.op==="upload") return !attached;
            return action.op!=="submit" || ready;
          });
        }
        if (sandbox) {
          availableActions=actions.map(action=>action.field??action.op);
          const confirmation=page.receiptSaved && actions.find(action=>action.op==="submit" && action.label==="Submit test tax credit");
          if (confirmation) {
            submitIndex=confirmation.index;
            return {awaitingApproval:true};
          }
        }
        return {actions,login,requiresReview:page.requiresReview,confirmed:sandbox?Boolean(page.reference):page.receiptSaved,
          completedFields:[...filled],receiptAttached:attached,receiptSaved:page.receiptSaved,attempted:!sandbox && attempted};
      };
      await runClaimAgent(command=>withTenant(account,async()=>{
        const {op,index,field}=command;
        if (sandbox && op!=="inspect") lastAction=field??op;
        if (op==="case") return {category:"Health",subcategory:"General",refundChoice:values.refundChoice,sandbox};
        if (op==="inspect") return inspect();
        if (!page || page.login || page.requiresReview || !Number.isInteger(index)) return {error:"Review the current Revenue page."};
        const action=page.actions.find(action=>action.index===index && action.op===op && action.field===field);
        if (!action) return {error:"Choose a control from this inspection."};
        if (attempted) return {error:"The receipt has already been sent."};
        if (op==="click") return claimBrowser(provider,{op,index});
        if (op==="fill" && field && Object.hasOwn(values,field)) {
          const result=await claimBrowser<object>(provider,{op,index,field,value:values[field as keyof typeof values]});
          filled.add(field);
          return result;
        }
        if (op==="upload") {
          const result=await claimBrowser<object>(provider,{op,index,file});
          attached=true;
          return result;
        }
        const dateFilled=filled.has("date") || ["day","month","year"].every(part=>filled.has(part));
        if (op==="submit" && dateFilled && attached && ["amount","category","subcategory","refundChoice"].every(part=>filled.has(part)) &&
          (totals.reimbursed===0 || filled.has("reimbursed"))) {
          if (!sandbox) {
            submitIndex=index;
            return {awaitingApproval:true};
          }
          attempted=true;
          await claimBrowser(provider,{op,index});
          return inspect();
        }
        return {error:"Complete the paid date, category, amount, reimbursement and receipt first."};
      }),"revenue",{receipt:file,sandbox,visit}).catch(error=>{
        if (!sandbox || submitIndex===undefined) throw error;
      });
      if (sandbox && attempted && submitIndex===undefined) await inspect();
      if (submitIndex!==undefined) {
        await approve({kind:"revenue",amount:totals.paid-totals.reimbursed,date:totals.date});
        if (!beforeSave()) return;
        attempted=true;
        await claimBrowser(provider,{op:"submit",index:submitIndex});
      }
      if (attempted) for (let check=0;check<7;check++) {
        await inspect();
        if (sandbox ? page?.reference : page?.receiptSaved) break;
        await new Promise(resolve=>setTimeout(resolve,300));
      }
      if (page && !page.login && !page.requiresReview && (sandbox ? page.reference : page.receiptSaved)) {
        const frame=await browserFrame(provider).catch(()=>null);
        const confirmation=await claimBrowser<Portal>(provider,{op:"inspect"}).catch(()=>null);
        if (confirmation && !confirmation.login && !confirmation.requiresReview &&
          (sandbox ? confirmation.reference===page.reference : confirmation.receiptSaved)) capture=frame;
      }
    },onOpen,visit);
  } catch (error) {
    if (sandbox && error instanceof ClaimApprovalStopped) throw error;
    if (attempted) page=await claimBrowser<Portal>(provider,{op:"inspect"}).catch(()=>page);
  }
  const state:State=attempted ? page?.receiptSaved ? "saved" : "unknown" : login ? "sign_in" : opened ? "review" : "unavailable";
  if (sandbox && !page?.reference) {
    console.warn("Sample Revenue confirmation missing",JSON.stringify({
      state,filled:[...filled],attached,attempted,lastAction,availableActions,
    }));
  }
  return {state,reference:page?.reference,capture};
}

export async function runRevenueDemo(totals:Totals,receipt:ReceiptFile,approve:ApproveClaim,onOpen?:()=>()=>void) {
  const file=await receiptForRevenue(receipt);
  const result=await runRevenueBrowser("demo-revenue",totals,file,approve,()=>true,onOpen);
  if (!result.reference || !/^TAX-SAMPLE-[A-F0-9]+$/.test(result.reference)) throw new Error("The test Revenue portal did not confirm the claim.");
  const {image,type}=result.capture??{};
  return {reference:result.reference,preview:image && type ? {type,image:image.toString("base64")} : undefined};
}

const request=z.object({id:z.string().uuid(),receipt:z.string().uuid(),date:z.string().date(),
  year:z.number().int(),eligible:z.number().int().positive(),category:z.literal("general"),approved:z.literal(true)});

export async function startRevenue(body:unknown) {
  const account=accountId();
  if (!browserAvailable(account) || !claimProviderReady()) return {status:503,error:"The Revenue browser is unavailable."};
  const parsed=request.safeParse(body);
  if (!parsed.success) return {status:400,error:"Confirm the general health category, paid date, qualifying amount and receipt before continuing."};
  const {id,receipt,date,year,eligible}=parsed.data;
  const today=dateToday.format(new Date());
  if (date>today || Number(date.slice(0,4))!==year || year<Number(today.slice(0,4))-4) return {status:400,error:"Use the matching date paid and tax year."};
  if (active.has(account)) return {status:409,error:"A Revenue receipt is already processing."};
  const previous=revenueOverview(id);
  if (previous?.state==="saved" || previous?.state==="unknown") return {status:409,error:"Check the Receipts Tracker before adding this expense again."};
  active.add(account);
  let started=false;
  try {
    const row=db().prepare("SELECT amount,reimbursed,updated_at FROM visits WHERE id=? AND owner='owner' AND status IN ('settled','no_reimbursement')")
      .bind(id).first<{amount:number;reimbursed:number;updated_at:string}>();
    if (!row || row.amount-row.reimbursed!==eligible) return {status:409,error:"Browser entry needs the full unreimbursed amount for this receipt. Use myAccount to review a partial expense."};
    const original=await loadReceipt(receipt,id);
    if (!original) return {status:404,error:"Choose a receipt attached to this visit."};
    const file=await receiptForRevenue(original).catch(()=>null);
    if (!file) return {status:415,error:"Revenue needs a readable PNG, JPEG or PDF under 2 MB. Try a smaller screenshot."};
    const run=randomUUID();
    const now=()=>new Date().toISOString();
    db().batch([
      db().prepare("UPDATE visits SET tax_year=?,tax_eligible=? WHERE id=? AND owner='owner'").bind(year,eligible,id),
      db().prepare("INSERT INTO revenue_runs VALUES(?,?,'running',?) ON CONFLICT(visit_id) DO UPDATE SET run_id=excluded.run_id,state='running',updated_at=excluded.updated_at").bind(id,run,now()),
    ]);
    const update=(state:State)=>db().prepare("UPDATE revenue_runs SET state=?,updated_at=? WHERE visit_id=? AND run_id=?").bind(state,now(),id,run);
    started=true;
    void runRevenueBrowser("revenue",{date,paid:row.amount,reimbursed:row.reimbursed},file,
      details=>waitForClaimApproval(details,{owner:account,visit:id}),()=>{
      const unchanged=db().prepare("SELECT id FROM visits WHERE id=? AND owner='owner' AND updated_at=? AND tax_year=? AND tax_eligible=?")
        .bind(id,row.updated_at,year,eligible).first();
      return Boolean(unchanged) && update("saving").run().meta.changes===1;
    },undefined,id).then(result=>{
      if (result.state!=="saved") return update(result.state).run();
      return db().batch([update("saved"),activityStatement({id:run,visit:id,kind:"revenue_receipt_added",provider:"revenue",
        amount:eligible,reference:result.reference,frame:result.capture})]);
    }).catch(()=>{
      // A crash after a portal action must leave enough information to prevent a second upload.
      db().prepare("UPDATE revenue_runs SET state=CASE state WHEN 'saving' THEN 'unknown' ELSE 'review' END WHERE visit_id=? AND run_id=?").bind(id,run).run();
    }).finally(()=>active.delete(account)).catch(()=>{});
    return {status:202};
  } finally { if (!started) active.delete(account); }
}
