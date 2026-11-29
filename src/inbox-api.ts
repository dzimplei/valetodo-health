import { accountId, env, withTenant } from "./storage";
import { accessGrant, signedIn } from "./auth";
import { setupComplete, verifyWallet } from "./connections";
import { saveAppointment } from "./appointments";
import { healthcareAppointment, healthcarePayment } from "./health-signals";
import { z } from "zod";
import { claimBusy, claimOverview, readSavedReceipt, startClaim } from "./claims";
import { revenueBusy, revenueOverview, sampleRevenueFor, startRevenue } from "./revenue-claims";
import { maximumBytes, mimeOf, uploadedScreenshot } from "./receipt-file";
import { readReceiptWithAgent } from "./claim-agent";
import { getAgentActivity, getAgentScreenshot } from "./agent-activity";
import { copilotTrace } from "./copilot-session";
import { claimAgentActions } from "./provider-browser";
import { insurerIds, type Insurer } from "./insurers";
import { billingOverview, cancelFeeCheckout, reconcileFeeCheckout, recordTaxRelief, startFeeCheckout } from "./billing";
import { decideClaimApproval, visitClaimApprovals } from "./claim-approval";

const statuses = ["check_visit", "needs_receipt", "receipt_received", "submission_unknown", "submitted", "reimbursement_pending", "settled", "no_reimbursement", "dismissed"] as const;
type Status = typeof statuses[number];
const transitions: Record<Status, readonly Status[]> = {
  check_visit: ["needs_receipt", "dismissed"],
  needs_receipt: ["dismissed"],
  receipt_received: ["submission_unknown", "submitted", "no_reimbursement", "dismissed"],
  submission_unknown: ["submitted", "receipt_received"],
  submitted: ["reimbursement_pending", "settled", "no_reimbursement"],
  reimbursement_pending: ["reimbursement_pending", "settled", "no_reimbursement"],
  settled: [],
  no_reimbursement: [],
  dismissed: [],
};
const visitId = z.string().uuid();
const money = z.number().int().min(0).max(10_000_000);
const signal = z.object({
  source: z.enum(["manual", "gmail", "calendar", "apple-wallet", "open-banking", "google-wallet"]),
  externalId: z.string().trim().min(1).max(200),
  provider: z.string().trim().min(1).max(120),
  occurredAt: z.string().datetime({offset: true}),
  amount: money.nullish(),
  currency: z.literal("EUR").default("EUR"),
  confirmed: z.boolean().default(false),
});
const change = z.object({
  id: visitId,
  status: z.enum(statuses),
  insurer: z.enum(insurerIds).optional(),
  reference: z.string().trim().min(1).max(120).optional(),
  amount: money.optional(),
  reimbursed: money.optional(),
  pendingAmount: money.optional(),
  reason: z.string().trim().min(1).max(240).optional(),
});
type Visit = {
  id: string;
  status: Status;
  amount: number | null;
  reference: string | null;
  insurer: Insurer | null;
  reimbursed: number | null;
  updated_at: string;
};

const responseHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const json = (body: object, status = 200) => Response.json(body, { status, headers: responseHeaders });
const failure = (error: string, status = 400) => json({ error }, status);
const db = () => env.DB;
const key = (value: string) => value.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const getVisit = (id: string, user: string) => db().prepare("SELECT * FROM visits WHERE id = ? AND owner = ?").bind(id, user).first<Visit>();
const eventVisit = (user: string, source: string, id: string) => db()
  .prepare("SELECT visit_id FROM events WHERE owner = ? AND source = ? AND external_id = ?")
  .bind(user, source, id).first<{visit_id: string}>();

export async function GET(request: Request) {
  const account = signedIn(request);
  if (!account) return failure("Sign in to open the inbox.", 401);
  return withTenant(account.id, () => setupComplete() ? readInbox(request) : failure("Finish connecting your accounts first.",403));
}

async function readInbox(request: Request) {
  const user = "owner";
  const params = new URL(request.url).searchParams;
  const screenshot=params.get("agentScreenshot");
  if (screenshot!==null) {
    const image=visitId.safeParse(screenshot).success ? getAgentScreenshot(screenshot) : null;
    if (!image) return failure("Screenshot not found.",404);
    return new Response(new Uint8Array(image.data),{headers:{...responseHeaders,"Content-Type":image.type,
      "Content-Disposition":"inline","Cross-Origin-Resource-Policy":"same-origin"}});
  }
  const attachment = params.get("attachment");
  if (attachment) {
    if (!visitId.safeParse(attachment).success) return failure("Attachment not found.", 404);
    const match = await db().prepare("SELECT a.id, a.name, a.mime FROM attachments a JOIN visits v ON v.id = a.visit_id WHERE a.id = ? AND v.owner = ?")
      .bind(attachment, user).first<{id: string; name: string; mime: string}>();
    if (!match) return failure("Attachment not found.", 404);
    const preview = params.get("preview") === "1";
    if (preview && !/^image\/(jpeg|png|webp|heic|heif)$/.test(match.mime)) return failure("Image preview unavailable.", 415);
    const object = await env.BUCKET.get(`receipts/${user}/${match.id}`);
    if (!object) return failure("Attachment not found.", 404);
    return new Response(object.body, { headers: {
      ...responseHeaders,
      "Content-Type": match.mime,
      "Content-Disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(match.name)}`,
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cross-Origin-Resource-Policy": "same-origin",
    }});
  }
  const [visits, files, signals] = await db().batch([
    db().prepare(`SELECT v.id,v.provider,v.occurred_at,v.amount,v.status,v.reference,v.insurer,v.reimbursed,
      v.pending_amount,v.reason,v.tax_year,v.tax_eligible,v.updated_at,v.seen_at,r.state AS revenue_state
      FROM visits v LEFT JOIN revenue_runs r ON r.visit_id=v.id WHERE v.owner=?
      ORDER BY v.updated_at DESC,v.id DESC`).bind(user),
    db().prepare("SELECT a.* FROM attachments a JOIN visits v ON v.id = a.visit_id WHERE v.owner = ? ORDER BY a.uploaded_at DESC").bind(user),
    db().prepare("SELECT e.visit_id, e.source FROM events e JOIN visits v ON v.id = e.visit_id WHERE v.owner = ? GROUP BY e.visit_id, e.source").bind(user),
  ]);
  const selected=visitId.safeParse(params.get("visit"));
  const revenue=selected.success ? revenueOverview(selected.data) : null;
  return json({ visits: visits.results, files: files.results, signals: signals.results, billing:billingOverview(), claims:claimOverview(),revenue,
    sampleRevenue:selected.success ? sampleRevenueFor(selected.data) : null,
    approvals:selected.success ? visitClaimApprovals(selected.data) : [],
    agentActions:selected.success ? claimAgentActions(selected.data) : [],
    activity:getAgentActivity(selected.success?selected.data:undefined),copilot:selected.success?copilotTrace(selected.data):null });
}

export async function receiveSignal(body: unknown, user = "owner", notify = true) {
  const parsed = signal.safeParse(body);
  if (!parsed.success) return failure("Provide a source, event ID, provider, valid date and optional EUR amount in cents.");
  const incoming = parsed.data;
  const when = new Date(incoming.occurredAt);
  const now = new Date().toISOString();
  if (when.getTime() > Date.now() + 120_000) return failure("Send an appointment event after the appointment ends.");
  const previous = await eventVisit(user, incoming.source, incoming.externalId);
  if (previous) return json({ id: previous.visit_id, duplicate: true });
  const normalized = key(incoming.provider);
  if (!normalized) return failure("Enter a provider name.");
  const payment = ["apple-wallet", "open-banking", "google-wallet"].includes(incoming.source);
  const window = payment ? 24 * 60 * 60_000 : 3 * 60 * 60_000;
  const from = new Date(when.getTime() - window).toISOString();
  const to = new Date(when.getTime() + window).toISOString();
  let matches = incoming.source === "manual" ? [] : (await db().prepare(
    "SELECT v.id FROM visits v WHERE v.owner = ? AND v.provider_key = ? AND v.occurred_at BETWEEN ? AND ? AND v.status != 'dismissed' AND (v.amount IS NULL OR ? IS NULL OR v.amount = ?) AND NOT EXISTS (SELECT 1 FROM events e WHERE e.visit_id = v.id AND e.source = ?) LIMIT 2",
  ).bind(user, normalized, from, to, incoming.amount ?? null, incoming.amount ?? null, incoming.source).all<{id: string}>()).results;
  const appointment=incoming.source==="calendar" || incoming.source==="gmail";
  const category=payment ? healthcarePayment(incoming.provider)?.kind : appointment ? healthcareAppointment(incoming.provider)?.kind : undefined;
  if (!matches.length && category && category!=="clinic" && category!=="pharmacy") {
    const tolerance=90*60_000;
    const targetSources=payment ? "'calendar','gmail'" : "'apple-wallet','open-banking','google-wallet'";
    const known=db().prepare(`SELECT v.id,v.provider FROM visits v WHERE v.owner=? AND v.occurred_at BETWEEN ? AND ?
      AND v.status IN ('check_visit','needs_receipt','receipt_received') AND (v.amount IS NULL OR ? IS NULL OR v.amount=?)
      AND EXISTS (SELECT 1 FROM events e WHERE e.visit_id=v.id AND e.source IN (${targetSources}))
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.visit_id=v.id AND e.source=?) LIMIT 40`)
      .bind(user,new Date(when.getTime()-tolerance).toISOString(),new Date(when.getTime()+tolerance).toISOString(),
        incoming.amount??null,incoming.amount??null,incoming.source).all<{id:string;provider:string}>().results;
    if (known.length<40) matches=known.filter(visit=>(payment ? healthcareAppointment(visit.provider) : healthcarePayment(visit.provider))?.kind===category);
  }
  const existing = matches.length === 1 ? matches[0].id : null;
  const id = existing ?? crypto.randomUUID();
  const confirmed = incoming.confirmed && matches.length < 2;
  const statement = existing
    ? db().prepare("UPDATE visits SET amount = COALESCE(amount, ?), status = CASE WHEN status = 'check_visit' AND ? = 1 THEN 'needs_receipt' ELSE status END, seen_at = CASE WHEN status = 'check_visit' AND ? = 1 THEN NULL ELSE seen_at END, updated_at = ? WHERE id = ? AND owner = ?")
        .bind(incoming.amount ?? null, Number(confirmed), Number(confirmed), now, id, user)
    : db().prepare("INSERT INTO visits (id, owner, provider, provider_key, occurred_at, amount, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, user, incoming.provider, normalized, when.toISOString(), incoming.amount ?? null, confirmed ? "needs_receipt" : "check_visit", now);
  try {
    await db().batch([
      statement,
      db().prepare("INSERT INTO events (owner, source, external_id, visit_id) VALUES (?, ?, ?, ?)").bind(user, incoming.source, incoming.externalId, id),
      db().prepare("INSERT OR IGNORE INTO notices (visit_id,due_at) SELECT id,? FROM visits WHERE id=? AND owner=? AND status IN ('check_visit','needs_receipt') AND ? = 1")
        .bind(Date.now(),id,user,Number(notify && incoming.source!=="manual")),
    ]);
  } catch (error) {
    const duplicate = await eventVisit(user, incoming.source, incoming.externalId);
    if (duplicate) return json({ id: duplicate.visit_id, duplicate: true });
    throw error;
  }
  return json({ id, linked: Boolean(existing) }, existing ? 200 : 201);
}

async function attach(request: Request, user: string) {
  if (Number(request.headers.get("Content-Length")) > maximumBytes + 65_536) return failure("Use a file under 10 MB.", 413);
  const form = await request.formData();
  const id = form.get("visit");
  const file = form.get("file");
  if (typeof id !== "string" || !visitId.safeParse(id).success || !(file instanceof File)) return failure("Choose an image or PDF.");
  if (file.size === 0 || file.size > maximumBytes) return failure("Use a non-empty file under 10 MB.", 413);
  const visit = await getVisit(id, user);
  if (!visit || visit.status === "dismissed") return failure("Visit not available.", 404);
  const buffer = await file.arrayBuffer();
  const mime = mimeOf(buffer);
  if (!mime) return failure("Use a JPG, PNG, WebP, HEIC or PDF file.", 415);
  const fileId = crypto.randomUUID();
  const path = `receipts/${user}/${fileId}`;
  const now = new Date().toISOString();
  const name = file.name.replace(/[\x00-\x1f\x7f/\\]/g, "_").slice(0, 180) || "receipt";
  await env.BUCKET.put(path, buffer, { httpMetadata: { contentType: mime } });
  try {
    await db().batch([
      db().prepare("INSERT INTO attachments (id, visit_id, name, mime, bytes, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)").bind(fileId, id, name, mime, file.size, now),
      db().prepare("UPDATE visits SET status = CASE WHEN status IN ('check_visit','needs_receipt') THEN 'receipt_received' ELSE status END, updated_at = ? WHERE id = ? AND owner = ?").bind(now, id, user),
    ]);
  } catch (error) {
    await env.BUCKET.delete(path).catch(() => {});
    throw error;
  }
  return json({ id: fileId }, 201);
}

async function updateVisit(body: unknown, user: string) {
  if (claimBusy() || revenueBusy()) return failure("Claim processing is in progress. Check its status before recording a change.",409);
  const parsed = change.safeParse(body);
  if (!parsed.success) return failure("Check the visit details and amounts.");
  const next = parsed.data;
  const current = await getVisit(next.id, user);
  if (!current) return failure("Visit not found.", 404);
  if (!transitions[current.status].includes(next.status)) return failure("This visit has already changed or is missing a receipt.", 409);
  const amount = next.amount ?? current.amount;
  const reference = next.reference ?? current.reference;
  const insurer = next.insurer ?? current.insurer;
  const final = next.status === "settled" || next.status === "no_reimbursement";
  const partial = next.status === "reimbursement_pending";
  const reimbursed = next.status === "no_reimbursement" ? 0 : next.reimbursed ?? null;
  if (next.status === "submitted" && (!next.reference || !insurer)) return failure("Choose the insurer and enter the confirmed claim reference.");
  if (current.reference && next.insurer && next.insurer !== current.insurer && current.insurer) return failure("The recorded claim is tied to a different insurer.", 409);
  if (final && (amount === null || reimbursed === null || reimbursed > amount)) return failure("Enter the amount paid and the final reimbursement.");
  if (partial && (amount === null || reimbursed === null || (next.pendingAmount ?? 0) + reimbursed > amount)) return failure("Enter the amount paid and the insurer payment so far.");
  if (next.status === "no_reimbursement" && (!next.reason || (current.reimbursed ?? 0) > 0)) return failure("Enter the reason no reimbursement is due, or record the actual settlement.");
  if ((next.status === "submission_unknown" || current.status === "submission_unknown" && next.status === "receipt_received") && !next.reason) return failure("Record what you verified in the insurer portal.");
  const result = await db().prepare("UPDATE visits SET status = ?, amount = ?, reference = ?, insurer = ?, reimbursed = ?, pending_amount = ?, reason = ?, updated_at = ?, seen_at = NULL WHERE id = ? AND owner = ? AND status = ? AND updated_at = ?")
    .bind(next.status, amount, reference, insurer, reimbursed, partial ? next.pendingAmount ?? null : null, next.reason ?? null, new Date().toISOString(), next.id, user, current.status, current.updated_at).run();
  if (result.meta.changes !== 1) return failure("The visit changed. Reload and try again.", 409);
  return json({ id: next.id });
}

export async function POST(request: Request) {
  const action = new URL(request.url).searchParams.get("action");
  const session = signedIn(request);
  const grant = session ? null : accessGrant(request);
  if (!session && (!grant || !(grant.scope === "wallet" && action === "signal" || grant.scope === "appointments" && action === "appointment"))) return failure("Sign in to change the inbox.", 401);
  const origin = request.headers.get("Origin");
  if (request.headers.get("Sec-Fetch-Site") === "cross-site" || (origin && origin !== new URL(request.url).origin)) return failure("Request origin does not match.", 403);
  return withTenant(session?.id ?? grant!.account, () => session && !setupComplete()
    ? failure("Finish connecting your accounts first.",403) : changeInbox(request,action,grant?.scope));
}

async function changeInbox(request: Request, action: string | null, scope?: string) {
  const user="owner";
  try {
    if (action === "attach") return await attach(request, user);
    if (action === "read-upload") {
      if (request.headers.get("Origin")!==new URL(request.url).origin) return failure("Start from Valetodo.",403);
      const details=await (async()=>{
        const file=await uploadedScreenshot((await request.formData()).get("file"));
        return file ? readReceiptWithAgent(file) : null;
      })().catch(()=>null);
      return details ? json(details) : failure("Codex couldn't read the screenshot. Enter the receipt details to continue.",422);
    }
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return failure("Send JSON.", 415);
    const body = await request.json();
    if (action === "appointment") {
      if (!saveAppointment(body)) return failure("Provide a source, external ID, provider and appointment end time.");
      return json({scheduled:true},202);
    }
    if (action === "signal") {
      if (scope !== "wallet") return await receiveSignal(body, user);
      const event = signal.safeParse(body);
      if (!event.success || event.data.source !== "apple-wallet") return failure("Send a valid Apple Pay event.");
      if (accessGrant(request)?.scope!=="wallet") return failure("Apple Pay is disconnected.",401);
      verifyWallet();
      if (new URL(request.url).searchParams.get("test")==="1") {
        return json({verified:true});
      }
      const category=healthcarePayment(event.data.provider);
      if (!category) return json({ignored:true});
      return await receiveSignal({...event.data,confirmed:!category.quiet},user,!category.quiet);
    }
    if (action === "update") return await updateVisit(body, user);
    if (action === "payout-reason") {
      if (request.headers.get("Origin")!==new URL(request.url).origin) return failure("Record the reason from Salus.",403);
      const parsed = z.object({id:visitId,reason:z.string().trim().max(240)}).safeParse(body);
      if (!parsed.success) return failure("Enter the insurer’s reason in 240 characters or fewer.");
      const {id,reason}=parsed.data;
      const result=await db().prepare("UPDATE visits SET reason=? WHERE id=? AND owner=? AND status IN ('settled','no_reimbursement')")
        .bind(reason || null,id,user).run();
      return result.meta.changes ? json({id}) : failure("Recorded payout not found.",404);
    }
    if (action === "claim-approval") {
      if (request.headers.get("Origin")!==new URL(request.url).origin) return failure("Respond to the approval from Salus.",403);
      return decideClaimApproval(body,accountId(),"visit")
        ? json({ok:true}) : failure("This approval request is no longer active.",409);
    }
    if (action === "submit-claim") {
      if (request.headers.get("Origin")!==new URL(request.url).origin) return failure("Start the claim from Valetodo.",403);
      const result=await startClaim(body);
      return result.status===202 ? json({started:true},202) : failure(result.error ?? "The claim could not start.",result.status);
    }
    if (action === "read-receipt" || action === "record-revenue") {
      if (request.headers.get("Origin")!==new URL(request.url).origin) return failure("Start from Valetodo.",403);
      if (action==="read-receipt") {
        const details=await readSavedReceipt(body).catch(()=>null);
        return details ? json(details) : failure("Codex couldn't read this screenshot. You can still enter the details yourself.",422);
      }
      const result=await startRevenue(body);
      return result.status===202 ? json({started:true},202) : failure(result.error ?? "The Revenue receipt could not start.",result.status);
    }
    if (action === "record-tax-relief") {
      const input=z.object({year:z.number().int().min(2000).max(new Date().getFullYear()),amount:money}).safeParse(body);
      if (!input.success) return failure("Enter a tax year and the relief amount you received.");
      const error=recordTaxRelief(input.data.year,input.data.amount);
      return error ? failure(error,409) : json({ok:true});
    }
    if (action === "checkout") {
      const result=await startFeeCheckout();
      return result.url ? json({url:result.url}) : failure(result.error ?? "Checkout is unavailable.",result.status ?? 503);
    }
    if (action === "checkout-status" || action === "cancel-checkout") {
      if (action==="cancel-checkout") await cancelFeeCheckout();
      else await reconcileFeeCheckout();
      return json(billingOverview());
    }
    if (action === "tax") {
      const parsed = z.object({id: visitId, year: z.number().int().min(2000).max(new Date().getFullYear()), eligible: money}).safeParse(body);
      if (!parsed.success) return failure("Enter a tax year and qualifying amount.");
      const { id, year, eligible } = parsed.data;
      const result = await db().prepare("UPDATE visits SET tax_year = ?, tax_eligible = ? WHERE id = ? AND owner = ? AND status IN ('settled','no_reimbursement') AND amount - reimbursed >= ?")
        .bind(year, eligible, id, user, eligible).run();
      return result.meta.changes ? json({ id }) : failure("The amount must be within the final unreimbursed balance.", 409);
    }
    if (action === "seen") {
      const parsed = visitId.safeParse((body as {id?: unknown} | null)?.id);
      if (!parsed.success) return failure("Visit not found.", 404);
      const result = await db().prepare("UPDATE visits SET seen_at = ? WHERE id = ? AND owner = ?")
        .bind(new Date().toISOString(), parsed.data, user).run();
      return result.meta.changes ? json({ id: parsed.data }) : failure("Visit not found.", 404);
    }
    return failure("Unknown action.", 404);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return failure("The request could not be read.");
    return failure("The inbox is temporarily unavailable. Try again.", 503);
  }
}
