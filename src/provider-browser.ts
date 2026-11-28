import { request } from "node:http";
import { accountId, deletePrivateJson, privateJson, savePrivateJson } from "./storage";
import { insurerIds, insurers, revenuePortal, type Insurer } from "./insurers";

type Provider = Exclude<Insurer,"other"> | "revenue";
type BrokerReply = { status: number; body: Buffer; host: string };
type SessionState = { cookies: unknown[]; savedAt: number };
type BrowserStatus = {status:number; image?: Buffer; host?:string; state?: object};
const lifetime=30*86400_000;
const inProgress=new Set<string>();
export const browserAvailable=(account:string)=>process.env.VALETODO_PRIVATE_BROWSER==="1" && account==="owner";
export function isBrowserProvider(value:unknown): value is Provider {
  return value==="revenue" || typeof value==="string" && value!=="other" && insurerIds.includes(value as Insurer);
}
const filename=(provider:Provider)=>"provider-session-"+provider+".vd";
function savedState(provider:Provider) {
  const value=privateJson<SessionState>(filename(provider));
  if (value && value.savedAt+lifetime<=Date.now()) {
    deletePrivateJson(filename(provider));
    return null;
  }
  return value;
}
export function expireProviderSessions() {
  for (const provider of [...insurerIds,"revenue"]) if (isBrowserProvider(provider)) savedState(provider);
}
function broker(provider:Provider, path:string, body?:object):Promise<BrokerReply> {
  const query=new URLSearchParams({account:accountId(),provider});
  return new Promise((resolve,reject)=>{
    const req=request({socketPath:"/run/valetodo-browser/broker.sock",path:path+"?"+query,
      method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json"}},res=>{
      const chunks:Buffer[]=[]; let size=0;
      res.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if (size>1_800_000) req.destroy(new Error("Response limit"));
        else chunks.push(chunk);
      });
      res.on("error",reject);
      res.on("end",()=>{
        const host=res.headers["x-portal-host"];
        resolve({status:res.statusCode??503,body:Buffer.concat(chunks),host:typeof host==="string"?host:""});
      });
    });
    req.on("error",reject);
    req.setTimeout(29000,()=>req.destroy(new Error("Private browser timed out")));
    req.end(body===undefined?undefined:JSON.stringify(body));
  });
}
export async function browserFrame(provider:Provider):Promise<BrowserStatus> {
  const result=await broker(provider,"/frame");
  return {status:result.status,image:result.body,host:result.host};
}
export async function browserCommand(provider:Provider, data:Record<string,unknown>):Promise<BrowserStatus> {
  const action=data.action;
  const account=accountId();
  if (inProgress.has(account)) return {status:409};
  if (action==="input") {
    const response=await broker(provider,"/input",{kind:data.kind,x:data.x,y:data.y,text:data.text,key:data.key});
    return {status:response.status};
  }
  inProgress.add(account);
  try {
    if (action==="open") return {status:(await broker(provider,"/open",{cookies:savedState(provider)?.cookies??[]})).status};
    if (action==="close") return {status:(await broker(provider,"/close",{})).status};
    if (action==="forget") {
      const closed=await broker(provider,"/close",{});
      if (closed.status!==200 && closed.status!==409) return {status:closed.status};
      deletePrivateJson(filename(provider));
      return {status:200,state:{saved:false}};
    }
    if (action==="save") {
      const response=await broker(provider,"/save",{});
      if (response.status!==200) return {status:response.status};
      const stored=JSON.parse(response.body.toString()) as {cookies?:unknown[]};
      if (!Array.isArray(stored.cookies) || response.body.length>200000) return {status:503};
      if (stored.cookies.length) savePrivateJson(filename(provider),{cookies:stored.cookies,savedAt:Date.now()});
      else deletePrivateJson(filename(provider));
      return {status:200,state:{saved:stored.cookies.length>0}};
    }
    return {status:400};
  } finally { inProgress.delete(account); }
}
export function privateBrowserPage(provider:Provider) {
  const name=provider==="revenue" ? "Revenue myAccount" : insurers[provider].name;
  const official=provider==="revenue" ? revenuePortal.replace("&","&amp;") : insurers[provider].portal;
  const saved=Boolean(savedState(provider));
  return `<main class="app private-browser" id="private-browser" data-provider="${provider}">
<header class="topbar"><a class="brand" href="/inbox"><span class="mark" aria-hidden="true">+</span> Valetodo Health</a><a href="/inbox/portals">Provider portals</a></header>
<section class="intro"><div><h1>${name}</h1><p>Sign in yourself in this private browser. Save and close keeps eligible portal cookies encrypted with your Valetodo account.</p></div></section>
<div class="actions" id="private-browser-actions"><button type="button" class="primary" id="private-open">${saved?"Open saved session":"Open private browser"}</button><button type="button" class="secondary" id="private-save" hidden>Save and close</button><button type="button" class="secondary" id="private-close" hidden>Close without saving</button><button type="button" class="secondary" id="private-forget" ${saved?"":"hidden"}>Forget saved session</button></div>
<section id="private-view" hidden aria-label="Remote provider browser">
<p id="private-host" class="meta"></p>
<div class="private-frame" id="private-frame" tabindex="0" aria-label="Interact with the remote browser"><img id="private-image" alt="Your private provider browser" width="1280" height="800" draggable="false"><textarea id="private-keyboard" aria-label="Type into the selected provider field" autocomplete="off" autocapitalize="off" spellcheck="false" rows="1"></textarea></div>
</section>
<p role="status" id="private-status" class="meta"></p>
<p><a href="${official}" target="_blank" rel="noopener noreferrer">Open official site in your own browser</a></p>
<dialog id="private-forget-confirm" class="privacy-dialog" aria-labelledby="private-forget-title"><h2 id="private-forget-title">Forget this portal session?</h2><p>Valetodo will remove its saved browser session. You can connect again whenever you need it.</p><form method="dialog" class="actions"><button class="secondary" value="cancel" autofocus>Cancel</button><button class="primary" value="forget">Forget session</button></form></dialog>
</main>`;
}
