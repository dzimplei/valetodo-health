import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { checkoutAccount, registerCheckout } from "./auth";
import { accountId, env, withTenant } from "./storage";

const stripeKey=process.env.VALETODO_STRIPE_KEY;
const signingSecret=process.env.VALETODO_STRIPE_WEBHOOK_SECRET;
const live=stripeKey ? /^(?:rk|sk)_live_/.test(stripeKey) : true;
const minimum=50;
const origin=process.env.VALETODO_ORIGIN || "https://valetodo.dzimplei.com";
const ready=Boolean(stripeKey && /^(?:rk|sk)_(?:live|test)_/.test(stripeKey) && signingSecret?.startsWith("whsec_"));
const modes=Number(live);
const checkouts=()=>env.DB;

type Checkout = {id:string;amount:number;state:"creating"|"open"|"paid"|"expired";live:number;expires_at:number;stripe_session:string|null};
type StripeSession = {
  id:string; object:string; url?:string|null; client_reference_id:string|null; mode:string; currency:string|null;
  amount_total:number|null; livemode:boolean; status:string; payment_status:string;
};
type AmountRow={amount:number};
class StripeError extends Error {
  constructor(public status:number,public param?:string) { super("Stripe could not complete the request."); }
}

function activeCheckout() {
  return checkouts().prepare("SELECT * FROM fee_checkouts WHERE live=? AND state IN ('creating','open')").bind(modes).first<Checkout>();
}

function totals() {
  const db=checkouts();
  const insurer=db.prepare("SELECT coalesce(sum(reimbursed),0) AS amount FROM visits WHERE status='settled'").bind().first<AmountRow>()!.amount;
  const tax=db.prepare("SELECT year,amount FROM tax_relief_received ORDER BY year DESC").bind().all<{year:number;amount:number}>().results;
  const paid=db.prepare("SELECT coalesce(sum(amount),0) AS amount FROM fee_checkouts WHERE live=? AND state='paid'").bind(modes).first<AmountRow>()!.amount;
  return {insurer,tax,paid};
}

function fee(basis:number) { return Math.floor((basis+10)/20); }

export function billingOverview() {
  const {insurer,tax,paid}=totals();
  const taxTotal=tax.reduce((sum,row)=>sum+row.amount,0);
  const pending=activeCheckout();
  return {ready,live,minimum,insurer,tax,taxTotal,paid,due:Math.max(0,fee(insurer+taxTotal)-paid),pending:pending?.amount ?? null};
}

export function recordTaxRelief(year:number,amount:number) {
  if (activeCheckout()) return "Finish or cancel the open checkout before editing tax relief.";
  const limit=checkouts().prepare(
    "SELECT coalesce(sum(tax_eligible),0) AS amount FROM visits WHERE tax_year=? AND status IN ('settled','no_reimbursement')"
  ).bind(year).first<AmountRow>()!.amount;
  if (amount>limit) return "Enter the health-expense relief actually received for this year. It cannot exceed the qualifying expenses in your draft.";
  const {insurer,tax,paid}=totals();
  const other=tax.filter(row=>row.year!==year).reduce((sum,row)=>sum+row.amount,0);
  if (fee(insurer+other+amount)<paid) return "This correction would reduce a fee you already paid. Contact Valetodo before changing the amount.";
  checkouts().prepare(
    "INSERT INTO tax_relief_received VALUES (?,?,?) ON CONFLICT(year) DO UPDATE SET amount=excluded.amount, recorded_at=excluded.recorded_at"
  ).bind(year,amount,Date.now()).run();
  return null;
}

async function stripe(path:string, body?:URLSearchParams, idempotency?:string) {
  const headers:Record<string,string>={Authorization:"Bearer "+stripeKey,"Stripe-Version":"2025-09-30.clover"};
  if (body) headers["Content-Type"]="application/x-www-form-urlencoded";
  if (idempotency) headers["Idempotency-Key"]=idempotency;
  const response=await fetch("https://api.stripe.com/v1"+path,{
    method:body?"POST":"GET",headers,body,signal:AbortSignal.timeout(10_000),redirect:"error",
  });
  const result=await response.json();
  if (!response.ok) throw new StripeError(response.status,result?.error?.param);
  return result as StripeSession;
}

function validSession(checkout:Checkout,session:StripeSession) {
  return session.object==="checkout.session" &&
    new RegExp("^cs_"+(checkout.live?"live":"test")+"_[a-zA-Z0-9]+$").test(session.id) &&
    (!checkout.stripe_session || session.id===checkout.stripe_session) &&
    session.client_reference_id===checkout.id && session.amount_total===checkout.amount &&
    session.currency==="eur" && session.mode==="payment" && session.livemode===Boolean(checkout.live);
}

function saveSession(checkout:Checkout,session:StripeSession) {
  if (!validSession(checkout,session)) throw new Error("Stripe Checkout response did not match its payment record.");
  const state=session.status==="complete" && session.payment_status==="paid" ? "paid"
    : session.status==="expired" ? "expired" : "open";
  checkouts().prepare(
    "UPDATE fee_checkouts SET stripe_session=?, state=?, paid_at=? WHERE id=? AND state IN ('creating','open') AND (stripe_session IS NULL OR stripe_session=?)"
  ).bind(session.id,state,state==="paid"?Date.now():null,checkout.id,session.id).run();
}

async function syncSession(checkout:Checkout) {
  if (checkout.stripe_session) {
    const session=await stripe("/checkout/sessions/"+checkout.stripe_session);
    saveSession(checkout,session);
    return session;
  }
  registerCheckout(checkout.id,accountId());
  const body=new URLSearchParams({
    mode:"payment",
    "payment_method_types[0]":"card",
    client_reference_id:checkout.id,
    expires_at:String(checkout.expires_at),
    success_url:origin+"/inbox?payment=return",
    cancel_url:origin+"/inbox?payment=cancel",
    "line_items[0][quantity]":"1",
    "line_items[0][price_data][currency]":"eur",
    "line_items[0][price_data][unit_amount]":String(checkout.amount),
    "line_items[0][price_data][product_data][name]":"Valetodo service fee",
  });
  try {
    const session=await stripe("/checkout/sessions",body,"valetodo-fee-"+checkout.id);
    saveSession(checkout,session);
    return session;
  } catch (error) {
    const now=Date.now()/1000;
    if (error instanceof StripeError && error.status===400 && error.param==="expires_at" &&
        now>=checkout.expires_at && now-checkout.expires_at<22*3600) {
      checkouts().prepare("UPDATE fee_checkouts SET state='expired' WHERE id=? AND state='creating' AND stripe_session IS NULL").bind(checkout.id).run();
      return null;
    }
    throw error;
  }
}

export async function startFeeCheckout() {
  if (!ready) return {error:"Stripe payments are unavailable right now.",status:503};
  let checkout=activeCheckout();
  if (!checkout) {
    const {due}=billingOverview();
    if (due<minimum) return {error:"The balance must reach €0.50 before checkout.",status:409};
    checkouts().prepare("INSERT OR IGNORE INTO fee_checkouts VALUES (?,?,'creating',?,?,NULL,NULL)")
      .bind(randomUUID(),Math.min(due,99_999_999),modes,Math.floor(Date.now()/1000)+3600).run();
    checkout=activeCheckout();
  }
  if (!checkout) return {error:"Please check your payment balance again.",status:409};
  const session=await syncSession(checkout);
  if (session?.status==="open" && session.url) {
    const target=new URL(session.url);
    if (target.origin==="https://checkout.stripe.com" && !target.username && !target.password) return {url:target.href};
  }
  return {error:"Your checkout has ended. Refresh the balance before continuing.",status:409};
}

export async function reconcileFeeCheckout() {
  if (!ready) return;
  const checkout=activeCheckout();
  if (checkout) await syncSession(checkout);
}

export async function cancelFeeCheckout() {
  if (!ready) return;
  const checkout=activeCheckout();
  if (!checkout) return;
  const session=await syncSession(checkout);
  if (session?.status!=="open") return;
  try {
    saveSession(checkout,await stripe("/checkout/sessions/"+session.id+"/expire",new URLSearchParams()));
  } catch (error) {
    if (!(error instanceof StripeError && error.status===400)) throw error;
    await reconcileFeeCheckout();
  }
}

export function receiveStripeWebhook(body:Buffer,header:string|undefined) {
  if (!ready || !header) return false;
  const fields=header.split(",").map(part=>part.trim().split("="));
  const stamp=fields.find(([key])=>key==="t")?.[1];
  if (!stamp || !/^\d+$/.test(stamp) || Math.abs(Date.now()/1000-Number(stamp))>300) return false;
  const mac=createHmac("sha256",signingSecret!).update(stamp+".").update(body).digest();
  if (!fields.some(([key,value])=>key==="v1" && /^[a-f0-9]{64}$/.test(value ?? "") &&
    timingSafeEqual(mac,Buffer.from(value,"hex")))) return false;
  const event=JSON.parse(body.toString("utf8"));
  if (event?.livemode!==live || !["checkout.session.completed","checkout.session.expired"].includes(event.type)) return true;
  const session=event.data?.object as StripeSession|undefined;
  const id=session?.client_reference_id;
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) return true;
  const tenant=checkoutAccount(id);
  if (!tenant) return true;
  withTenant(tenant,()=>{
    const checkout=checkouts().prepare("SELECT * FROM fee_checkouts WHERE id=?").bind(id).first<Checkout>();
    if (checkout && session && validSession(checkout,session)) saveSession(checkout,session);
  });
  return true;
}
