import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { z } from "zod";
import { accountId, privateJson, savePrivateJson } from "./storage";

const socket = process.env.VALETODO_CODEX_SOCKET || process.env.VALETODO_COPILOT_SOCKET;
const token = process.env.VALETODO_CODEX_API_KEY;
const useServerLogin = process.env.VALETODO_CODEX_USE_SERVER_LOGIN === "1";
const endpoint = new URL(process.env.VALETODO_CODEX_BASE_URL || "https://api.openai.com/v1");
const jimply = endpoint.href === "https://dzimplei.app/router/v1";
const openAI = endpoint.href === "https://api.openai.com/v1";
const loopback = endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1" && endpoint.pathname === "/v1";
const model = jimply && !useServerLogin ? "codex/gpt-6.1-sol" : "gpt-6.1-sol";
export const nativeCodexReady = () => Boolean(socket && (useServerLogin || token && (jimply || openAI || loopback)));

type Mode = "read" | "insurance" | "revenue";
type Receipt = {name:string;mime:string;data:string;id?:string};
type Tool = (args:unknown)=>Promise<object>;
export type CopilotTrace = { session:string; attachment:boolean; receiptId?:string; actions:string[]; reply:string };
type Options = {mode:Mode; prompt?:string; receipt?:Receipt; schema?:object; handle?:Tool};
const op = z.enum(["case","inspect","click","fill","upload","submit","stop"]);

export async function runNativeCodex(options:Options) {
  if (!socket || !nativeCodexReady()) throw Error("Codex is unavailable.");
  const connection = createConnection({path:socket});
  const lines = createInterface({input:connection,crlfDelay:Infinity});
  const timeout = setTimeout(()=>connection.destroy(),options.mode==="read"?65_000:182_000);
  const actions:string[] = [];
  let session="", count=0;
  connection.on("error",()=>{});
  try {
    const {handle,receipt,...input}=options;
    const attachment=receipt && {name:receipt.name,mime:receipt.mime,data:receipt.data};
    connection.write(JSON.stringify({type:"start",account:accountId(),useServerLogin,
      token:useServerLogin?undefined:token,model,endpoint:useServerLogin?undefined:endpoint.href,...input,receipt:attachment})+"\n");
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
      } else if (frame.type==="result" && typeof frame.answer==="string" && session) {
        return {session,attachment:Boolean(receipt && /^image\/(?:png|jpeg|webp)$/.test(receipt.mime)),
          receiptId:receipt?.id,actions,reply:frame.answer.slice(0,4000)};
      } else break;
    }
    throw Error("Codex did not complete the session.");
  } finally {
    clearTimeout(timeout);
    lines.close();
    connection.destroy();
  }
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
