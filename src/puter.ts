import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { BlockList, createConnection, type Socket } from "node:net";
import { extname, join } from "node:path";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import { signedIn } from "./auth";
import { accountId } from "./storage";
import { publicOrigin } from "./origin";
import { readProviderCookies, replaceProviderCookies, type Provider } from "./provider-browser";
import { allowsHost, allowsNetwork, providers } from "../provider-browser/providers.mjs";

const appOrigin=new URL(publicOrigin);
const root=process.env.VALETODO_PUTER_ASSETS || "/srv/valetodo-health/puter";
const shell=process.env.VALETODO_PUTER_ORIGIN ? new URL(process.env.VALETODO_PUTER_ORIGIN) : null;
const sandbox=process.env.VALETODO_PUTER_SANDBOX ? new URL(process.env.VALETODO_PUTER_SANDBOX) : null;
const testTarget=appOrigin.protocol==="http:" && appOrigin.hostname==="localhost" && process.env.VALETODO_PUTER_TEST_TARGET ?
  new URL(process.env.VALETODO_PUTER_TEST_TARGET) : null;
const sandboxSeparator=sandbox?.host.indexOf(".")??-1;
const sandboxSuffix=sandboxSeparator>0 ? "-"+sandbox!.host : null;
const sandboxDomain=sandboxSeparator>0 ? sandbox!.host.slice(sandboxSeparator+1) : null;
const assetBridge="/inbox/puter-assets/";
function verifyBundle() {
  if (!shell && !sandbox) return false;
  try {
    if (!shell || !sandbox || !sandboxDomain || shell.origin===appOrigin.origin || shell.origin===sandbox.origin) {
      throw new Error("Configure separate Puter shell and sandbox origins");
    }
    const manifest=JSON.parse(readFileSync(join(root,"manifest.json"),"utf8"));
    const required=["index.html","sandbox/controller.html","sandbox/sw.js","sandbox/controller.sw.js"];
    if (manifest.appOrigin!==appOrigin.origin || manifest.sandboxOrigin!==sandbox.origin ||
        typeof manifest.entry!=="string" || !/^assets\/index-[A-Za-z0-9_-]+\.js$/.test(manifest.entry) ||
        ![...required,manifest.entry].every(file=>existsSync(join(root,file)))) {
      throw new Error("Install the Puter bundle built for this application and sandbox");
    }
    return true;
  } catch (error) {
    console.warn("Puter Browser.js disabled:",error instanceof Error ? error.message : "Bundle unavailable");
    return false;
  }
}
const available=verifyBundle();
export const puterOrigin=()=>available && process.env.VALETODO_PUTER_ENABLED==="1" ? shell!.origin : null;
const sandboxPath="/__salus_puter/";
const relays=new Map<string,Grant>();
const partitions=new Map<string,Grant>();
const lifetime=30*60_000;
type Grant={account:string; provider:Provider; expires:number; namespace:string; connections:Set<WebSocket>; confirm:()=>boolean};
const wsServer=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
Object.assign(wisp.options,{allow_udp_streams:false,wisp_version:1,stream_limit_total:36,parse_real_ip:false,
  allow_direct_ip:Boolean(testTarget),allow_loopback_ips:Boolean(testTarget)});

function revoke(token:string,grant:Grant) {
  relays.delete(token);
  partitions.delete(grant.namespace);
  for (const socket of grant.connections) socket.close(1000,"Browser session ended");
}
export function revokePuter(account:string,provider?:Provider) {
  for (const [token,grant] of relays) if (grant.account===account && (!provider || grant.provider===provider)) revoke(token,grant);
}
setInterval(()=>{
  for (const [token,grant] of relays) if (grant.expires<=Date.now() || !grant.confirm()) revoke(token,grant);
},30_000).unref();

const attributes={
  name:z.string().min(1).max(256).regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/),
  value:z.string().max(8192).regex(/^[\x20-\x7e]*$/).refine(value=>!value.includes(";")),
  domain:z.string().max(254).regex(/^\.?[a-z0-9.-]+$/i),
  path:z.string().startsWith("/").max(1024).regex(/^[^\x00-\x1f;\x7f]+$/),
  expires:z.number().finite().optional(),
  secure:z.boolean().optional(),httpOnly:z.boolean().optional(),sameSite:z.string().max(8).optional(),
};
const puterCookie=z.object({...attributes,hostOnly:z.boolean().optional(),partitioned:z.boolean().optional()});
const chromiumCookie=z.object(attributes);
function cookieDomain(provider:Provider,domain:string) {
  const host=domain.replace(/^\./,"").toLowerCase();
  return allowsHost(providers[provider],host) || testTarget?.hostname===host ? host : null;
}
function previousCookies(provider:Provider) {
  return readProviderCookies(provider).flatMap(value=>{
    const result=chromiumCookie.safeParse(value);
    if (!result.success) return [];
    const cookie=result.data;
    const host=cookieDomain(provider,cookie.domain);
    if (!host) return [];
    return [{...cookie,domain:"."+host,hostOnly:!cookie.domain.startsWith("."),
      expires:cookie.expires===undefined || cookie.expires<0 ? undefined : cookie.expires*1000}];
  });
}
export function openPuter(provider:Provider,session:Request) {
  const account=accountId();
  revokePuter(account,provider);
  if (relays.size>=24) return null;
  const ticket=randomBytes(32).toString("hex");
  const namespace=randomBytes(8).toString("hex");
  const grant={account,provider,expires:Date.now()+lifetime,namespace,connections:new Set<WebSocket>(),confirm:()=>signedIn(session)?.id===account};
  relays.set(ticket,grant);
  partitions.set(namespace,grant);
  const relay=new URL("/inbox/puter/relay/"+ticket+"/",appOrigin);
  relay.protocol=appOrigin.protocol==="https:" ? "wss:" : "ws:";
  return {ticket,config:{start:testTarget?.href??providers[provider].url,relay:relay.href,namespace,cookies:previousCookies(provider)}};
}
export async function puterSession(provider:Provider,ticket:unknown,cookies?:unknown) {
  const grant=typeof ticket==="string" ? relays.get(ticket) : undefined;
  if (!grant || grant.account!==accountId() || grant.provider!==provider || grant.expires<=Date.now()) return "expired";
  if (cookies!==undefined) {
    if (!Array.isArray(cookies) || cookies.length>250) return "invalid";
    const parsed=z.array(puterCookie).max(250).safeParse(cookies);
    if (!parsed.success) return "invalid";
    const records=parsed.data.flatMap(cookie=>{
      const host=cookieDomain(provider,cookie.domain);
      if (!host || cookie.partitioned || (cookie.expires!==undefined && cookie.expires<=Date.now())) return [];
      const sameSite=cookie.sameSite?.toLowerCase();
      return [{name:cookie.name,value:cookie.value,domain:cookie.hostOnly===false ? "."+host : host,path:cookie.path,
        httpOnly:cookie.httpOnly===true,secure:cookie.secure===true,expires:cookie.expires===undefined ? -1 : Math.floor(cookie.expires/1000),
        sameSite:sameSite==="strict"?"Strict":sameSite==="none"?"None":"Lax"}];
    });
    if (!records.length) return "empty";
    if (!await replaceProviderCookies(provider,records)) return "busy";
  }
  revoke(ticket as string,grant);
  return "ok";
}

const blocked=new BlockList();
for (const [network,prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],
  ["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],
  ["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]] as const) blocked.addSubnet(network,prefix,"ipv4");
function portalSocket(grant:Grant) {
  return class PortalSocket {
    private socket?:Socket;
    private iterator?:AsyncIterator<Buffer>;
    private closed=false;
    constructor(readonly hostname:string,readonly port:number) {}
    async connect() {
      const host=this.hostname.toLowerCase();
      const test=testTarget?.hostname===host && Number(testTarget.port)===this.port;
      if (!test && (this.port!==443 || !allowsNetwork(providers[grant.provider],host))) throw new Error("Portal destination unavailable");
      const endpoints=await lookup(host,{family:4,all:true});
      const address=endpoints.find(row=>test ? row.address==="127.0.0.1" : !blocked.check(row.address,"ipv4"))?.address;
      if (!address || this.closed) throw new Error("Portal destination unavailable");
      const socket=createConnection({host:address,port:this.port,family:4});
      this.socket=socket;
      this.iterator=socket[Symbol.asyncIterator]();
      socket.setTimeout(60_000,()=>socket.destroy());
      await new Promise<void>((resolve,reject)=>{socket.once("connect",resolve);socket.once("error",reject);socket.once("close",()=>reject(new Error("Portal connection closed")));});
    }
    async recv() { const packet=await this.iterator?.next(); return packet?.done ? null : packet?.value??null; }
    async send(data:Uint8Array) {
      const socket=this.socket;
      if (!socket || socket.destroyed) throw new Error("Portal connection closed");
      await new Promise<void>((resolve,reject)=>socket.write(data,error=>error ? reject(error) : resolve()));
    }
    pause() { this.socket?.pause(); }
    resume() { this.socket?.resume(); }
    close() { this.closed=true; this.socket?.destroy(); }
  };
}
export function upgradePuter(req:IncomingMessage,socket:Socket,head:Buffer) {
  const ticket=/^\/inbox\/puter\/relay\/([a-f0-9]{64})\/$/.exec(req.url??"")?.[1];
  const grant=ticket ? relays.get(ticket) : undefined;
  if (!grant || grant.connections.size>=2 || grant.expires<=Date.now() || req.headers.origin!==puterOrigin() || !grant.confirm()) return socket.destroy();
  const requestingAccount=signedIn(new Request(appOrigin,{headers:{Cookie:req.headers.cookie??""}}));
  if (!testTarget && requestingAccount?.id!==grant.account) return socket.destroy();
  wsServer.handleUpgrade(req,socket,head,ws=>{
    grant.connections.add(ws);
    ws.binaryType="arraybuffer";
    ws.once("close",()=>grant.connections.delete(ws));
    const connection=new wisp.ServerConnection(ws,"/",{TCPSocket:portalSocket(grant),wisp_version:1});
    void connection.setup().then(()=>connection.run()).catch(()=>ws.close());
  });
}

const types:Record<string,string>={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",
  ".png":"image/png",".svg":"image/svg+xml",".wasm":"application/wasm",".txt":"text/plain; charset=utf-8",".gz":"application/gzip"};
export function servePuter(req:IncomingMessage,res:ServerResponse) {
  if (!shell || !sandbox || !sandboxDomain || !sandboxSuffix || !available) return false;
  const authority=req.headers.host?.toLowerCase()??"";
  const url=new URL(req.url??"/",shell);
  const bridge=authority===appOrigin.host && url.pathname.startsWith(assetBridge);
  const source=bridge ? /^([^/]+)(\/.*)$/.exec(url.pathname.slice(assetBridge.length)) : null;
  const host=bridge ? source?.[1]??"" : authority;
  const route=bridge ? source?.[2]??"" : url.pathname;
  const part=host.endsWith(sandboxSuffix) ? /^slb-([a-f0-9]{16})-[a-z0-9]{1,8}$/.exec(host.slice(0,-sandboxSuffix.length))?.[1] : null;
  if (!bridge && host!==shell.host && !part) return false;
  const pathname=part ? route.slice(sandboxPath.length) : route.slice(1)||"index.html";
  const allowed=req.method==="GET" || req.method==="HEAD";
  const allowedFile=allowed && (part ? route.startsWith(sandboxPath) && (partitions.get(part)?.expires??0)>Date.now() &&
    ["controller.html","sw.js","controller.sw.js"].includes(pathname) : host===shell.host &&
    /^(?:index\.html|icon\.png|defaultfavicon\.png|source\.tar\.gz|LICENSE\.txt|assets\/[A-Za-z0-9_.-]+\.(?:js|css|wasm|png|svg))$/.test(pathname));
  if (!allowedFile) {res.writeHead(404,{"Cache-Control":"no-store"}).end(); return true;}
  const filename=join(root,part?"sandbox":"",pathname);
  if (!existsSync(filename)) {res.writeHead(404,{"Cache-Control":"no-store"}).end(); return true;}
  const headers:Record<string,string>={"Content-Type":types[extname(filename)]??"application/octet-stream","X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","Cache-Control":pathname.startsWith("assets/")?"public, max-age=86400":"no-store"};
  if (!part) {
    const sandboxFrames=sandbox.protocol+"//*."+sandboxDomain;
    headers["Content-Security-Policy"]=`default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob: ${appOrigin.origin.replace(/^http/,"ws")}; frame-src ${sandboxFrames}; frame-ancestors ${appOrigin.origin}; base-uri 'none'; form-action 'none'; object-src 'none'`;
  }
  if (bridge) {
    headers["X-Salus-Puter-Type"]=headers["Content-Type"];
    if (headers["Content-Security-Policy"]) headers["X-Salus-Puter-Policy"]=headers["Content-Security-Policy"];
    headers["Content-Type"]="application/octet-stream";
    headers["Content-Disposition"]="attachment";
    headers["Content-Security-Policy"]="sandbox; default-src 'none'; frame-ancestors 'none'";
  }
  res.writeHead(200,headers);
  if (req.method==="HEAD") res.end(); else createReadStream(filename).on("error",()=>res.destroy()).pipe(res);
  return true;
}
