import { AsyncLocalStorage } from "node:async_hooks";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { z } from "zod";
import { accountId, deletePrivateJson, privateJson, savePrivateJson } from "./storage";

const connector = "copilot-connection.vd";
const connecting=new Set<string>();
const socket = process.env.VALETODO_COPILOT_SOCKET;
const model = process.env.VALETODO_COPILOT_MODEL;
const tokenPattern=/^github_pat_[A-Za-z0-9_]{25,255}$/;
const guestCopilot=new AsyncLocalStorage<{token:string;model?:string}>();
const demoToken=process.env.VALETODO_DEMO_COPILOT_TOKEN;
export const hasDemoCopilotToken=Boolean(demoToken && tokenPattern.test(demoToken));
const connected = () => privateJson<{token:string;model?:string}>(connector);
export const nativeCopilotEnabled = () => Boolean(socket);
export const nativeCopilotReady = () => Boolean(socket && (guestCopilot.getStore() || connected()));
export const nativeCopilotStatus = () => ({enabled:nativeCopilotEnabled(), connected:nativeCopilotReady()});

type Mode = "read" | "insurance" | "revenue" | "check";
type Receipt = {name:string;mime:string;data:string;id?:string};
type Tool = (args:unknown)=>Promise<object>;
export type CopilotTrace = { session:string; attachment:boolean; receiptId?:string; actions:string[]; reply:string };
type Options = {mode:Mode; prompt?:string; receipt?:Receipt; schema?:object; handle?:Tool};
const op = z.enum(["case","inspect","click","fill","upload","submit","stop"]);

async function run(options:Options, token:string, selectedModel=model) {
  if (!socket) throw Error("Copilot is unavailable.");
  const connection = createConnection({path:socket});
  const lines = createInterface({input:connection,crlfDelay:Infinity});
  const timeout = setTimeout(()=>connection.destroy(),options.mode==="check"?25_000:options.mode==="read"?65_000:182_000);
  const actions:string[] = [];
  let session="", count=0;
  connection.on("error",()=>{});
  try {
    const {handle,receipt,...input}=options;
    const attachment=receipt && {name:receipt.name,mime:receipt.mime,data:receipt.data};
    connection.write(JSON.stringify({type:"start",account:accountId(),token,model:selectedModel,...input,receipt:attachment})+"\n");
    for await (const line of lines) {
      if (line.length>96_000) break;
      const frame=JSON.parse(line);
      if (frame.type==="session" && typeof frame.id==="string" && /^[\w-]{1,80}$/.test(frame.id)) {
        session=frame.id;
      } else if (frame.type==="tool" && handle && typeof frame.id==="string" && /^[\w-]{1,80}$/.test(frame.id) && ++count<=45) {
        const action=op.safeParse(frame.args?.op);
        const output=await handle(frame.args).catch(()=>({error:"The portal action was unavailable."}));
        if (action.success) actions.push(action.data);
        if (!connection.destroyed) connection.write(JSON.stringify({type:"tool-result",id:frame.id,output})+"\n");
      } else if (frame.type==="result" && typeof frame.answer==="string" && (session || options.mode==="check")) {
        return {session,attachment:Boolean(receipt && /^image\/(?:png|jpeg|webp)$/.test(receipt.mime)),
          receiptId:receipt?.id,actions,reply:frame.answer.slice(0,4000)};
      } else break;
    }
    throw Error("Copilot did not complete the session.");
  } finally {
    clearTimeout(timeout);
    lines.close();
    connection.destroy();
  }
}

export async function runNativeCopilot(options:Options) {
  const guest=guestCopilot.getStore();
  if (guest && options.mode!=="insurance") throw Error("Guests can run one sample insurance claim.");
  const auth=guest ?? connected();
  if (!auth) throw Error("Connect GitHub Copilot in Settings.");
  return run(options,auth.token,model || auth.model);
}

export async function withGuestCopilot<T>(provided:unknown, task:()=>Promise<T>) {
  const token=hasDemoCopilotToken ? demoToken : provided;
  if (typeof token!=="string" || !tokenPattern.test(token)) throw Error("Enter a fine-grained GitHub token with Copilot Requests permission.");
  const checked=await run({mode:"check"},token).catch(()=>null);
  if (!checked?.reply || checked.reply.length>120) throw Error("GitHub Copilot did not accept the demo connection.");
  return guestCopilot.run({token,model:checked.reply},task);
}

export async function connectNativeCopilot(token:unknown) {
  const account=accountId();
  if (typeof token!=="string" || !tokenPattern.test(token)) return false;
  if (connecting.has(account)) return false;
  connecting.add(account);
  try {
    const check=await run({mode:"check"},token);
    if (!check.reply || check.reply.length>120) return false;
    savePrivateJson(connector,{token,model:check.reply});
    return true;
  } catch { return false; }
  finally { connecting.delete(account); }
}

export function disconnectNativeCopilot() {
  if (connecting.has(accountId())) return false;
  deletePrivateJson(connector);
  return true;
}

export function saveCopilotTrace(visit:string, phase:"read"|"claim", trace:CopilotTrace) {
  if (z.string().uuid().safeParse(visit).success) savePrivateJson("copilot-"+visit+"-"+phase+".vd",trace);
}

export function copilotTrace(visit:string) {
  if (!z.string().uuid().safeParse(visit).success) return null;
  const read=privateJson<CopilotTrace>("copilot-"+visit+"-read.vd");
  const claim=privateJson<CopilotTrace>("copilot-"+visit+"-claim.vd");
  return read || claim ? {read,claim} : null;
}
