import { request, type IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import { accountId, deletePrivateJson, privateJson, savePrivateJson } from "./storage";
import { insurerIds, insurers, revenuePortal, type Insurer } from "./insurers";
import { renderButton, salusBrand } from "./salus-html";

export type Provider = Exclude<Insurer,"other"> | "revenue";
type BrowserTarget = Provider | "demo" | "demo-revenue";
export const isTestBrowser=(value:unknown):value is "demo"|"demo-revenue"=>value==="demo" || value==="demo-revenue";
type BrokerReply = { status: number; body: Buffer; host: string; cursor:string };
type SessionState = { cookies: {expires?:number}[]; savedAt: number };
type BrowserStatus = {status:number; image?: Buffer; host?:string; type?:string; cursor?:string; state?: object};
const lifetime=30*86400_000;
const sessionCookieLifetime=24*60*60_000;
const inProgress=new Set<string>();
export type ClaimAgentAction = "inspect" | "fill" | "upload";
const activityViews=new Map<string,{visit:string;provider:BrowserTarget;controller:AbortController;actions:Set<ClaimAgentAction>}>();
export function claimViewSignal(visit:string,provider:BrowserTarget) {
  const view=activityViews.get(accountId());
  return view?.visit===visit && view.provider===provider ? view.controller.signal : undefined;
}
export function claimAgentActions(visit:string) {
  const view=activityViews.get(accountId());
  return view?.visit===visit ? [...view.actions] : [];
}
export function recordClaimAgentAction(visit:string,action:ClaimAgentAction) {
  const view=activityViews.get(accountId());
  if (view?.visit===visit) view.actions.add(action);
}
export const browserAvailable=(account:string)=>process.env.VALETODO_PRIVATE_BROWSER==="1" &&
  (account==="owner" || process.env.VALETODO_PRIVATE_BROWSER_USERS==="1");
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
  if (!value) return null;
  const now=Date.now();
  const cookies=value.cookies.filter(cookie=>typeof cookie?.expires==="number" &&
    (cookie.expires===-1 ? value.savedAt+sessionCookieLifetime>now : cookie.expires>now/1000));
  if (!cookies.length) {
    deletePrivateJson(filename(provider));
    return null;
  }
  return {...value,cookies};
}
export const hasSavedProviderSession=(provider:Provider)=>Boolean(savedState(provider));
export const readProviderCookies=(provider:Provider)=>savedState(provider)?.cookies??[];
export function saveProviderCookies(provider:Provider,cookies:SessionState["cookies"]) {
  if (cookies.length) savePrivateJson(filename(provider),{cookies,savedAt:Date.now()});
}
export function expireProviderSessions() {
  for (const provider of [...insurerIds,"revenue"]) if (isBrowserProvider(provider)) savedState(provider);
}
function brokerQuery(provider:BrowserTarget) {
  const account=accountId();
  if (!isTestBrowser(provider)) return new URLSearchParams({account,provider});
  const hex=createHash("sha256").update("valetodo-sample-portal\0"+provider+"\0"+account).digest("hex");
  const sandbox=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
  return new URLSearchParams({account:sandbox,provider});
}
function broker(provider:BrowserTarget, path:string, body?:object):Promise<BrokerReply> {
  const query=brokerQuery(provider);
  return new Promise((resolve,reject)=>{
    const req=request({socketPath:process.env.VALETODO_BROWSER_SOCKET || "/run/valetodo-browser/broker.sock",path:path+"?"+query,
      method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json"}},res=>{
      const chunks:Buffer[]=[]; let size=0;
      res.on("data",(chunk:Buffer)=>{
        size+=chunk.length;
        if (size>(path==="/frame" ? 4_000_000 : 1_800_000)) req.destroy(new Error("Response limit"));
        else chunks.push(chunk);
      });
      res.on("error",reject);
      res.on("end",()=>{
        const host=res.headers["x-portal-host"];
        const cursor=res.headers["x-portal-cursor"];
        resolve({status:res.statusCode??503,body:Buffer.concat(chunks),host:typeof host==="string"?host:"",cursor:typeof cursor==="string" && /^\d{1,3}(\.\d)?,\d{1,3}(\.\d)?$/.test(cursor)?cursor:""});
      });
    });
    req.on("error",reject);
    req.setTimeout(29000,()=>req.destroy(new Error("Private browser timed out")));
    req.end(body===undefined?undefined:JSON.stringify(body));
  });
}
export async function withClaimBrowser<T>(provider:BrowserTarget, task:(showActivity:(visible:boolean)=>void)=>Promise<T>,
  onOpen?:()=>()=>void, visit?:string) {
  const sandbox=isTestBrowser(provider);
  const account=sandbox ? provider+":"+accountId() : accountId();
  if (inProgress.has(account)) throw new Error("The private browser is busy.");
  inProgress.add(account);
  let opened=false;
  let stopWatching:(()=>void)|undefined;
  function showActivity(visible:boolean) {
    if (!visit || sandbox) return;
    const view=activityViews.get(account);
    if (visible && !view) activityViews.set(account,{visit,provider,controller:new AbortController(),actions:new Set()});
    if (!visible && view) {
      activityViews.delete(account);
      view.controller.abort();
    }
  }
  try {
    const existing=sandbox ? null : savedState(provider);
    const response=await broker(provider,"/open",{cookies:existing?.cookies??[]});
    if (response.status!==200) throw new Error("Close the other private browser and try again.");
    opened=true;
    stopWatching=onOpen?.();
    return await task(showActivity);
  } finally {
    showActivity(false);
    stopWatching?.();
    if (sandbox && opened) await broker(provider,"/close",{}).catch(()=>{});
    inProgress.delete(account);
  }
}
export async function replaceProviderCookies(provider:Provider,cookies:SessionState["cookies"]) {
  const account=accountId();
  if (inProgress.has(account)) return false;
  inProgress.add(account);
  try {
    const result=await broker(provider,"/close",{});
    if (result.status!==200 && result.status!==409) return false;
    saveProviderCookies(provider,cookies);
    return true;
  } finally { inProgress.delete(account); }
}
export async function claimBrowser<T>(provider:BrowserTarget, command:object):Promise<T> {
  const reply=await broker(provider,"/claim",command);
  if (reply.status!==200) throw new Error("The portal control was unavailable.");
  return JSON.parse(reply.body.toString()) as T;
}
export async function browserFrame(provider:BrowserTarget):Promise<BrowserStatus> {
  const result=await broker(provider,"/frame");
  if (result.status!==200) return {status:result.status};
  const bytes=result.body;
  // An already-running broker may still label every frame as JPEG.
  const type=bytes.length>=8 && bytes.readBigUInt64BE(0)===0x89504e470d0a1a0an ? "image/png" :
    bytes.length>=3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255 ? "image/jpeg" : undefined;
  return {status:type?200:503,image:bytes,host:result.host,type,cursor:result.cursor};
}
export function browserStream(provider:BrowserTarget,signal:AbortSignal):Promise<IncomingMessage> {
  const query=brokerQuery(provider);
  return new Promise((resolve,reject)=>{
    const req=request({socketPath:process.env.VALETODO_BROWSER_SOCKET || "/run/valetodo-browser/broker.sock",
      path:"/stream?"+query,signal},resolve);
    req.on("error",reject);
    req.setTimeout(25_000,()=>req.destroy(new Error("Private browser stream timed out")));
    req.end();
  });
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
    if (action==="open") {
      const {status}=await broker(provider,"/open",{cookies:savedState(provider)?.cookies??[]});
      if (status!==409) return {status};
      const current=await broker(provider,"/active");
      const other=current.status===200 ? JSON.parse(current.body.toString()).provider : null;
      if (!isBrowserProvider(other) || other===provider) return {status,state:{error:"The private browser is busy. Try again in a moment."}};
      const name=other==="revenue"?"Revenue myAccount":insurers[other].name;
      return {status,state:{error:`${name} is open in your private browser. Save and close it to switch providers.`,
        openBrowserHref:"/inbox/private-browser?"+new URLSearchParams({provider:other,open:"1",manage:"1"}),openBrowserName:name}};
    }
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
      if (stored.cookies.length) saveProviderCookies(provider,stored.cookies);
      else deletePrivateJson(filename(provider));
      return {status:200,state:{saved:stored.cookies.length>0}};
    }
    return {status:400};
  } finally { inProgress.delete(account); }
}
const providerSetupPath=(provider:Provider)=>"/inbox/connections?step="+(provider==="revenue"?"revenue":"insurer");
const visitPath=(visit:string,receipt?:string)=>"/inbox?"+new URLSearchParams(receipt ? {visit,receipt} : {visit}).toString().replaceAll("&","&amp;");

export function privateBrowserPage(provider:Provider, attachment?:{visit:string;receipt:string}, taxVisit?:string, manage=false, setup=false) {
  const name=provider==="revenue" ? "Revenue myAccount" : insurers[provider].name;
  const official=provider==="revenue" ? revenuePortal.replace("&","&amp;") : insurers[provider].portal;
  const saved=Boolean(savedState(provider));
  const back=attachment?visitPath(attachment.visit,attachment.receipt):taxVisit?visitPath(taxVisit):
    setup?providerSetupPath(provider):"/inbox/connections";
  return `<main class="app private-browser app-flow salus-shell" id="private-browser" data-browser-engine="chromium" data-provider="${provider}" data-return="${back}"${attachment ? ` data-visit="${attachment.visit}" data-receipt="${attachment.receipt}"` : ""}>
<header class="topbar">${salusBrand}<a id="private-return" href="${back}">${attachment||taxVisit?"Back to review":setup?"Back to setup":"Connections"}</a></header>
<div class="flow-columns portal-columns">
  <section id="private-view" class="flow-portal" hidden aria-label="Remote provider browser"><header><p id="private-host"></p><span>Chromium</span></header>
  <div class="private-frame" id="private-frame" tabindex="0" aria-label="Interact with the remote browser"><img id="private-image" alt="Your private provider browser" width="1280" height="800" draggable="false"><textarea id="private-keyboard" aria-label="Type into the selected provider field" autocomplete="off" autocapitalize="off" spellcheck="false" rows="1"></textarea></div></section>
  <aside class="detail flow-card portal-actions"><h1>${name}</h1><p class="meta">${taxVisit?"Review and submit your health-expense claim in myAccount.":"Sign in inside this private browser. Complete any verification requested by the provider."}</p>
  <div class="actions" id="private-browser-actions">${renderButton({variant:"primary",id:"private-open",label:saved?"Open saved session":"Open private browser"})}${renderButton({variant:"primary",id:"private-save",label:"Save and close",hidden:true})}</div>
  ${attachment ? '<div class="actions"><button class="primary" id="private-attach" type="button" hidden>Attach Valetodo receipt</button></div>' : ""}
  <div ${manage?"":"hidden"}><button type="button" class="secondary" id="private-close" hidden>Close without saving</button><button type="button" class="secondary" id="private-forget" ${saved?"":"hidden"}>Forget saved session</button><p><a href="${official}" target="_blank" rel="noopener noreferrer">Open official site</a></p></div>
  <p role="status" id="private-status" class="meta"></p><a id="private-existing" class="secondary flow-button" hidden></a></aside>
</div>
<dialog id="private-forget-confirm" class="privacy-dialog" aria-labelledby="private-forget-title"><h2 id="private-forget-title">Forget this portal session?</h2><p>Valetodo will remove its saved browser session. You can connect again whenever you need it.</p><form method="dialog" class="actions"><button class="secondary" value="cancel" autofocus>Cancel</button><button class="primary" value="forget">Forget session</button></form></dialog>
</main>`;
}

export function puterBrowserPage(provider:Provider,origin:string,setup=false,visit?:string,receipt?:string) {
  const name=provider==="revenue" ? "Revenue myAccount" : insurers[provider].name;
  const saved=hasSavedProviderSession(provider);
  const back=visit?visitPath(visit,receipt):setup?providerSetupPath(provider):"/inbox/connections";
  return `<main class="app app-flow salus-shell puter-page" id="puter-browser" data-browser-engine="puter" data-provider="${provider}" data-shell="${origin}" data-return="${back}">
<header class="topbar">${salusBrand}<a href="${back}">${visit?"Back to receipt":setup?"Back to setup":"Connections"}</a></header>
<div class="flow-columns portal-columns">
  <section class="flow-portal puter-view" id="puter-view" hidden aria-label="Provider sign-in page"><div id="puter-frame"></div></section>
  <aside class="detail flow-card portal-actions"><h1>${name}</h1><p class="meta">Sign in and choose Save and close. Salus can use the saved session to continue on your behalf.</p>
  <div class="actions">${renderButton({variant:"primary",id:"puter-open",label:saved?"Open saved session":"Open provider sign-in"})}
  ${renderButton({variant:"primary",id:"puter-save",label:"Save and close",hidden:true})}${renderButton({id:"puter-close",label:"Close without saving",hidden:true})}</div>
  <p role="status" id="puter-status" class="meta"></p>
  </aside>
</div></main>`;
}
