import * as webPush from "web-push";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { accountId, env, openSealed, seal, statePath } from "./storage";
import { claimPushDevice, digest, releasePushDevice } from "./auth";
import { publicOrigin } from "./origin";

const keyPath=join(statePath,"vapid.json");
if (!existsSync(keyPath)) {
  try { writeFileSync(keyPath,JSON.stringify(webPush.generateVAPIDKeys()),{flag:"wx",mode:0o600}); }
  catch (error) { if ((error as NodeJS.ErrnoException).code!=="EEXIST") throw error; }
}
const keys=JSON.parse(readFileSync(keyPath,"utf8"));
const validSubscription=z.object({
  endpoint:z.string().url().max(1500),
  keys:z.object({
    p256dh:z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    auth:z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  }),
});
function subscription(value:unknown) {
  const parsed=validSubscription.safeParse(value);
  if (!parsed.success) return null;
  const endpoint = new URL(parsed.data.endpoint);
  const host=endpoint.hostname;
  const allowed=host==="fcm.googleapis.com" || host==="updates.push.services.mozilla.com" ||
    host.endsWith(".push.apple.com") || host==="push.apple.com" || host.endsWith(".notify.windows.com");
  return allowed && endpoint.protocol==="https:" && !endpoint.username && !endpoint.password && !endpoint.port && !endpoint.hash ? parsed.data : null;
}
export const pushStatus=()=>({key:keys.publicKey,devices:env.DB.prepare("SELECT COUNT(*) AS count FROM push_devices").bind().first<{count:number}>()?.count ?? 0});
const endpointHash=(endpoint:unknown)=>typeof endpoint==="string" && endpoint.length<=1500 ? digest(endpoint) : null;
export function hasPushDevice(endpoint:unknown) {
  const hash=endpointHash(endpoint);
  return Boolean(hash && env.DB.prepare("SELECT 1 FROM push_devices WHERE endpoint_hash=?").bind(hash).first());
}
export function setPushDevice(value:unknown) {
  const device=subscription(value);
  if (!device) return false;
  const hash=digest(device.endpoint);
  if (!claimPushDevice(hash,accountId())) return false;
  env.DB.prepare("INSERT INTO push_devices VALUES (?,?) ON CONFLICT(endpoint_hash) DO UPDATE SET protected=excluded.protected")
    .bind(hash,seal(Buffer.from(JSON.stringify(device)),"push:"+hash).toString("base64")).run();
  return true;
}
export function removePushDevice(endpoint:unknown) {
  const hash=endpointHash(endpoint);
  if (!hash) return false;
  removeStored(hash);
  return true;
}
function removeStored(hash:string) {
  env.DB.prepare("DELETE FROM push_devices WHERE endpoint_hash=?").bind(hash).run();
  releasePushDevice(hash,accountId());
}
const devices=()=>env.DB.prepare("SELECT endpoint_hash,protected FROM push_devices").bind().all<{endpoint_hash:string;protected:string}>().results;
async function send(device:ReturnType<typeof devices>[number], id?:string) {
  const data=JSON.parse(openSealed(Buffer.from(device.protected,"base64"),"push:"+device.endpoint_hash).toString("utf8"));
  const safe=subscription(data);
  if (!safe) return false;
  try {
    await webPush.sendNotification(safe,JSON.stringify(id ? {id} : {test:true}),{
      TTL:1800, timeout:7000,
      topic:id?.replaceAll("-","").slice(0,32),
      vapidDetails:{subject:publicOrigin,...keys},
    });
    return true;
  } catch(error) {
    if ([404,410].includes((error as {statusCode?:number}).statusCode ?? 0)) removeStored(device.endpoint_hash);
    return false;
  }
}
export async function testNotification(endpoint?:unknown) {
  const hash=endpointHash(endpoint);
  const targets=endpoint===undefined ? devices() : devices().filter(device=>device.endpoint_hash===hash);
  const result=await Promise.all(targets.map(device=>send(device)));
  return result.some(Boolean);
}

export function receiptReminders() {
  return env.DB.prepare(`SELECT v.id,v.provider,v.occurred_at,v.status,n.delivered_at,n.attempts
    FROM notices n JOIN visits v ON v.id=n.visit_id
    WHERE v.owner='owner' AND v.status!='dismissed'
    ORDER BY v.occurred_at DESC,v.id DESC LIMIT 30`).bind().all<{
      id:string;provider:string;occurred_at:string;status:string;delivered_at:number|null;attempts:number;
    }>().results;
}
export async function processNotices() {
  if (!devices().length) return;
  const now=Date.now();
  const rows=env.DB.prepare(`SELECT n.visit_id,n.attempts FROM notices n JOIN visits v ON v.id=n.visit_id
    WHERE n.delivered_at IS NULL AND n.due_at<=? AND n.attempts<10
      AND v.status IN ('check_visit','needs_receipt') ORDER BY n.due_at LIMIT 10`).bind(now).all<{visit_id:string;attempts:number}>().results;
  for (const row of rows) {
    const results=await Promise.all(devices().map(device=>send(device,row.visit_id)));
    if (results.some(Boolean)) env.DB.prepare("UPDATE notices SET delivered_at=? WHERE visit_id=?").bind(now,row.visit_id).run();
    else env.DB.prepare("UPDATE notices SET attempts=attempts+1,due_at=? WHERE visit_id=?").bind(now+Math.min(60, 2**row.attempts)*60_000,row.visit_id).run();
  }
}
