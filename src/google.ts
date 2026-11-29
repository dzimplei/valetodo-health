import { createHash } from "node:crypto";
import { secret } from "./auth";
import { saveAppointment } from "./appointments";
import { healthcareAppointment } from "./health-signals";
import { publicOrigin } from "./origin";
import { accountId, deletePrivateJson, privateJson, savePrivateJson } from "./storage";

type Source="calendar"|"gmail";
type Connection={refresh:string;status:"connected"|"reconnect"};
type State={state:string;verifier:string;expires:number};
const scopes={calendar:"https://www.googleapis.com/auth/calendar.events.readonly",gmail:"https://www.googleapis.com/auth/gmail.readonly"};
const client=()=>process.env.VALETODO_GOOGLE_CLIENT_ID;
const clientSecret=()=>process.env.VALETODO_GOOGLE_CLIENT_SECRET;
const gmailEnabled=()=>process.env.VALETODO_GMAIL_ENABLED==="1" ||
  (process.env.VALETODO_GMAIL_ENABLED==="pilot" && accountId()===process.env.VALETODO_GMAIL_PILOT_ACCOUNT);
const enabled=(source:Source)=>Boolean(
  client() && clientSecret() &&
  (process.env.VALETODO_GOOGLE_OWNER_ONLY!=="1" || accountId()==="owner") &&
  (source!=="gmail" || gmailEnabled())
);
const redirects=(source:Source)=>publicOrigin+"/inbox/google/callback/"+source;
const dataFile=(source:Source)=>"google-"+source+".vd";
const stateFile=(source:Source)=>"oauth-"+source+".vd";
const shortId=(value:string)=>createHash("sha256").update(value).digest("hex");
const signal=(milliseconds:number)=>AbortSignal.timeout(milliseconds);
export function googleStatus() {
  return {
    calendar:{enabled:enabled("calendar"),status:privateJson<Connection>(dataFile("calendar"))?.status??"inactive"},
    gmail:{
      enabled:enabled("gmail"),
      status:privateJson<Connection>(dataFile("gmail"))?.status??"inactive",
      pilotOnly:process.env.VALETODO_GMAIL_ENABLED==="pilot",
    },
  };
}
export function isSource(source:string|null): source is Source { return source==="calendar"||source==="gmail"; }
export function googleStart(source:Source) {
  if (!enabled(source)) return null;
  const state=secret(), verifier=secret();
  savePrivateJson(stateFile(source),{state,verifier,expires:Date.now()+10*60_000});
  const params=new URLSearchParams({
    client_id:client()!, redirect_uri:redirects(source), response_type:"code", scope:scopes[source], access_type:"offline", prompt:"consent",
    state, code_challenge:createHash("sha256").update(verifier).digest("base64url"), code_challenge_method:"S256",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?"+params;
}
async function token(data:Record<string,string>) {
  const response=await fetch("https://oauth2.googleapis.com/token",{
    method:"POST",redirect:"error",body:new URLSearchParams({client_id:client()!,client_secret:clientSecret()!,...data}),signal:signal(10000),
  });
  const body=await response.json() as {refresh_token?:string;access_token?:string;scope?:string;error?:string};
  return {response,body};
}
export async function googleCallback(source:Source,params:URLSearchParams) {
  if (!enabled(source)) return false;
  const saved=privateJson<State>(stateFile(source));
  if (!saved || saved.expires<Date.now() || params.get("state")!==saved.state) return false;
  deletePrivateJson(stateFile(source));
  const code=params.get("code");
  if (!code || code.length>2000) return false;
  const {response,body}=await token({code,code_verifier:saved.verifier,redirect_uri:redirects(source),grant_type:"authorization_code"});
  if (!response.ok || !body.refresh_token || !body.scope?.split(/\s+/).includes(scopes[source])) return false;
  savePrivateJson(dataFile(source),{refresh:body.refresh_token,status:"connected"});
  return true;
}
export async function disconnectGoogle() {
  for (const source of ["calendar","gmail"] as const) {
    const old=privateJson<Connection>(dataFile(source));
    deletePrivateJson(dataFile(source));
    deletePrivateJson(stateFile(source));
    if (old) await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",redirect:"error",body:new URLSearchParams({token:old.refresh}),signal:signal(5000)}).catch(()=>{});
  }
}
async function access(source:Source) {
  if (!enabled(source)) return null;
  const current=privateJson<Connection>(dataFile(source));
  if (!current || current.status!=="connected") return null;
  const {response,body}=await token({refresh_token:current.refresh,grant_type:"refresh_token"});
  const updated=privateJson<Connection>(dataFile(source));
  if (updated?.refresh!==current.refresh) return null;
  if (response.ok && body.access_token) return body.access_token;
  if (body.error==="invalid_grant") savePrivateJson(dataFile(source),{...current,status:"reconnect"});
  return null;
}
async function request<T>(url:string, accessToken:string):Promise<T|null> {
  const response=await fetch(url,{headers:{Authorization:"Bearer "+accessToken},redirect:"error",signal:signal(10000)});
  return response.ok ? await response.json() as T : null;
}
async function calendar(accessToken:string) {
  type Event={id:string;status:string;summary?:string;end?:{dateTime?:string};attendees?:{self?:boolean;responseStatus?:string}[]};
  type Result={items?:Event[];nextPageToken?:string};
  const q=new URLSearchParams({timeMin:new Date(Date.now()-86400_000).toISOString(),timeMax:new Date(Date.now()+45*86400_000).toISOString(),singleEvents:"true",showDeleted:"true",maxResults:"250",fields:"nextPageToken,items(id,status,summary,end(dateTime),attendees(self,responseStatus))"});
  for (let page=0;page<12;page++) {
    const batch=await request<Result>("https://www.googleapis.com/calendar/v3/calendars/primary/events?"+q,accessToken);
    if (!batch) return;
    for (const event of batch.items??[]) {
      if (typeof event.id!=="string") continue;
      const externalId=shortId(event.id);
      const category=healthcareAppointment(event.summary??"");
      const awaitingReply=event.attendees?.some(a=>a.self&&a.responseStatus!==undefined&&a.responseStatus!=="accepted");
      if (category && event.status==="confirmed" && event.end?.dateTime && !awaitingReply) {
        saveAppointment({source:"calendar",externalId,provider:category.label,endsAt:event.end.dateTime});
      } else saveAppointment({source:"calendar",externalId,cancelled:true});
    }
    if (!batch.nextPageToken) return;
    q.set("pageToken",batch.nextPageToken);
  }
}
type Body={data?:string;attachmentId?:string;size?:number};
type Part={mimeType?:string;filename?:string;headers?:{name:string;value:string}[];body?:Body;parts?:Part[]};
function calendarParts(part:Part):Part[] {
  return [...(part.mimeType==="text/calendar"||part.filename?.toLowerCase().endsWith(".ics") ? [part] : []),...(part.parts??[]).flatMap(calendarParts)];
}
function utcDate(value:string|undefined) {
  const parts=value?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!parts) return null;
  const [,year,month,day,hour,min,sec]=parts;
  return `${year}-${month}-${day}T${hour}:${min}:${sec}Z`;
}
async function gmail(accessToken:string) {
  const q=new URLSearchParams({q:"newer_than:14d has:attachment filename:ics {appointment clinic dental dentist physiotherapy hospital medical doctor cancellation cancelled}",maxResults:"50",fields:"messages(id)"});
  const api="https://gmail.googleapis.com/gmail/v1/users/me/messages";
  const messages=await request<{messages?:{id:string}[]}>(api+"?"+q,accessToken);
  for (const row of [...(messages?.messages??[])].reverse()) {
    const path=api+"/"+encodeURIComponent(row.id);
    const message=await request<{payload?:Part}>(path+"?format=full",accessToken);
    if (!message?.payload) continue;
    const from=message.payload.headers?.find(x=>x.name.toLowerCase()==="from")?.value??"";
    const address=from.match(/<([^<>]+)>\s*$/)?.[1]??from;
    if (!address.includes("@")) continue;
    for (const part of calendarParts(message.payload)) {
      if ((part.body?.size??0)>60000) continue;
      const id=part.body?.attachmentId;
      const body=part.body?.data || (id ? (await request<Body>(path+"/attachments/"+encodeURIComponent(id),accessToken))?.data : null);
      if (!body || body.length>90000) continue;
      const lines=Buffer.from(body,"base64url").toString("utf8").replace(/\r?\n[ \t]/g,"").split(/\r?\n/);
      const uid=lines.find(line=>line.startsWith("UID:"))?.slice(4);
      if (!uid) continue;
      const externalId=shortId(address.toLowerCase()+"|"+uid);
      if (lines.includes("METHOD:CANCEL")||lines.includes("STATUS:CANCELLED")) saveAppointment({source:"gmail",externalId,cancelled:true});
      else {
        const endsAt=utcDate(lines.find(line=>line.startsWith("DTEND:"))?.slice(6));
        const title=lines.find(line=>line.startsWith("SUMMARY:"))?.slice(8)??"";
        const category=healthcareAppointment(title);
        if (category && endsAt && lines.includes("STATUS:CONFIRMED")) saveAppointment({source:"gmail",externalId,provider:category.label,endsAt});
      }
    }
  }
}
export async function processGoogle() {
  const calendarToken=await access("calendar");
  if (calendarToken) await calendar(calendarToken);
  const gmailToken=await access("gmail");
  if (gmailToken) await gmail(gmailToken);
}
