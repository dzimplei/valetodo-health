import { createHash, randomUUID } from "node:crypto";
import { accessGrant, grantExists, issueGrant, revokeGrant } from "./auth";
import { checkPhotoWithAgent, claimProviderReady } from "./claim-agent";
import { saveCopilotTrace } from "./copilot-session";
import { mimeOf } from "./receipt-file";
import { accountId, env } from "./storage";

export const photoUploadLimit = 4 * 1024 * 1024;
const processing = new Set<string>();
const db = env.DB;
const today = new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Dublin",year:"numeric",month:"2-digit",day:"2-digit"});
const checked = (digest:string) => db.prepare("SELECT 1 FROM photo_checks WHERE digest=?").bind(digest).first();
const remember = (digest:string, time:string) => db.prepare("INSERT INTO photo_checks VALUES (?,?)").bind(digest,time);

export function photoConnection() {
  return {
    enabled:claimProviderReady(),
    connected:grantExists(accountId(),"photos"),
    lastChecked:db.prepare("SELECT MAX(checked_at) as last FROM photo_checks").bind().first<{last:string|null}>()?.last ?? null,
  };
}
export const connectPhotos = () => issueGrant(accountId(),"photos");
export const disconnectPhotos = () => revokeGrant(accountId(),"photos");

export function photoCheck(fileHash:string | null) {
  if (!fileHash || !/^[a-f0-9]{64}$/i.test(fileHash)) return {status:400,body:{error:"Send the photo’s SHA-256 digest."}};
  return {status:200,body:{action:checked(fileHash.toLowerCase()) ? "skip" : "upload"}};
}

async function saveReceipt(bytes:ArrayBuffer, digest:string, mime:string, details:{date:string;practitioner:string;amount:number}) {
  const receipt = randomUUID();
  const path = "receipts/owner/" + receipt;
  await env.BUCKET.put(path,bytes,{httpMetadata:{contentType:mime}});
  try {
    const {practitioner, date, amount} = details;
    const providerKey = practitioner.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu," ").trim();
    const matches = db.prepare(`SELECT v.id FROM visits v WHERE v.owner='owner' AND v.provider_key=?
      AND substr(v.occurred_at,1,10)=? AND v.status IN ('check_visit','needs_receipt')
      AND (v.amount IS NULL OR v.amount=?) AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.visit_id=v.id) LIMIT 2`)
      .bind(providerKey,date,amount).all<{id:string}>().results;
    const existing = matches.length===1 ? matches[0].id : null;
    const visit = existing ?? randomUUID();
    const now = new Date().toISOString();
    const visitChange = existing
      ? db.prepare("UPDATE visits SET status='receipt_received',amount=?,updated_at=?,seen_at=NULL WHERE id=? AND owner='owner'").bind(amount,now,visit)
      : db.prepare(`INSERT INTO visits(id,owner,provider,provider_key,occurred_at,amount,status,updated_at)
         VALUES (?,'owner',?,?,?,?,'receipt_received',?)`).bind(visit,practitioner,providerKey,date+"T00:00:00.000Z",amount,now);
    db.batch([
      remember(digest,now),
      visitChange,
      db.prepare("INSERT INTO events (owner,source,external_id,visit_id) VALUES ('owner','apple-photos',?,?)").bind(digest,visit),
      db.prepare("INSERT INTO attachments (id,visit_id,name,mime,bytes,uploaded_at) VALUES (?,?, 'Apple Photos receipt.jpg',?,?,?)")
        .bind(receipt,visit,mime,bytes.byteLength,now),
    ]);
    return {visit,receipt};
  } catch (error) {
    await env.BUCKET.delete(path).catch(()=>{});
    throw error;
  }
}

export async function importPhotoReceipt(request:Request) {
  const account = accountId();
  if (!claimProviderReady()) return {status:503,body:{error:"The receipt agent is temporarily unavailable."}};
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength===0 || bytes.byteLength>photoUploadLimit) return {status:413,body:{error:"Send a JPEG under 4 MB."}};
  const mime = mimeOf(bytes);
  if (mime!=="image/jpeg") return {status:415,body:{error:"Convert the photo to JPEG before uploading."}};
  const digest = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  if (checked(digest)) return {status:200,body:{result:"duplicate"}};
  if (processing.has(account)) return {status:429,body:{error:"Salus is checking another photo. Try again in a moment."}};
  processing.add(account);
  try {
    const result = await checkPhotoWithAgent({name:"receipt.jpg",mime,data:Buffer.from(bytes).toString("base64")}).catch(()=>undefined);
    const grant = accessGrant(request);
    if (grant?.scope!=="photos" || grant.account!==account) return {status:401,body:{error:"Connect Apple Photos again."}};
    if (result===undefined) return {status:503,body:{error:"The receipt agent could not check this photo. Try again later."}};
    const fields = result?.reading;
    if (!result || !fields?.date || !fields.practitioner || !fields.amount || fields.date>today.format(new Date())) {
      remember(digest,new Date().toISOString()).run();
      return {status:200,body:{result:"ignored"}};
    }
    const {date,practitioner,amount} = fields;
    const saved = await saveReceipt(bytes,digest,mime,{date,practitioner,amount});
    try { saveCopilotTrace(saved.visit,"read",{...result.trace,receiptId:saved.receipt}); }
    catch { console.warn("Could not save the Photos receipt reading"); }
    return {status:201,body:{result:"imported"}};
  } finally {
    processing.delete(account);
  }
}
