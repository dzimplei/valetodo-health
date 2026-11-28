import { createServer, request } from "node:http";
import { createConnection, BlockList } from "node:net";
import { lookup } from "node:dns/promises";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, chmod, chown, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { providers, allowsNetwork } from "./providers.mjs";

const root="/run/valetodo-browser";
const podman=promisify(execFile);
const running=new Map();
const blocked=new BlockList();
for (const [network, prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
  ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],
  ["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]]) {
  blocked.addSubnet(network,prefix);
}
function deny(socket) { socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); }
function makeEgress(provider) {
  const sockets=new Set();
  const proxy=createServer((_req,res)=>{ res.writeHead(403); res.end(); });
  proxy.on("connection",socket=>{
    sockets.add(socket);
    socket.once("close",()=>sockets.delete(socket));
  });
  proxy.on("connect",async (incoming,client,initial)=>{
    const hostname=/^([a-z0-9.-]+):443$/i.exec(incoming.url??"")?.[1]?.toLowerCase();
    client.on("error",()=>{});
    if (!hostname || !allowsNetwork(provider,hostname)) { deny(client); return; }
    try {
      const endpoints=await lookup(hostname,{family:4,all:true});
      const address=endpoints.find(item=>!blocked.check(item.address,"ipv4"))?.address;
      if (!address || client.destroyed) { deny(client); return; }
      const target=createConnection({host:address,port:443, family:4});
      client.once("close",()=>target.destroy());
      target.once("error",()=>client.destroy());
      target.setTimeout(60000,()=>target.destroy());
      target.once("connect",()=>{
        client.write("HTTP/1.1 200 Connection established\r\n\r\n");
        if (initial.length) target.write(initial);
        target.pipe(client).pipe(target);
      });
    } catch { deny(client); }
  });
  return {proxy,sockets};
}
async function body(req,maximum=215000) {
  let size=0; const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>maximum) throw new Error("Payload too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}
function internal(session,path,data) {
  return new Promise((resolve,reject)=>{
    const req=request({socketPath:join(session.dir,"control.sock"),path,method:data===undefined?"GET":"POST",
      headers:{"Content-Type":"application/json"}},response=>{
      const chunks=[]; let size=0;
      response.on("data",chunk=>{
        size+=chunk.length;
        if (size>1_800_000) req.destroy(new Error("Worker response too large"));
        else chunks.push(chunk);
      });
      response.on("error",reject);
      response.on("end",()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks)}));
    });
    req.on("error",reject);
    req.setTimeout(18000,()=>req.destroy(new Error("Worker timeout")));
    req.end(data===undefined ? undefined : JSON.stringify(data));
  });
}
async function stop(account,session) {
  if (session.stopping) return session.stopping;
  session.stopping=(async()=>{
    try {
      await podman("/usr/bin/podman",["rm","--force","--ignore",session.name],{timeout:10000});
    } finally {
      for(const socket of session.sockets) socket.destroy();
      session.proxy.close();
      if (running.get(account)===session) running.delete(account);
      if (session.dir) await rm(session.dir,{recursive:true,force:true});
    }
  })();
  return session.stopping;
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const workerBase=join(root,"workers");
await mkdir(workerBase,{mode:0o700,recursive:true});
const stale=await podman("/usr/bin/podman",["ps","-a","--filter","label=io.valetodo.provider-browser=1","--format","{{.Names}}"],{timeout:10000});
const leftovers=stale.stdout.trim().split("\n").filter(name=>/^valetodo-provider-[a-f0-9-]{36}$/.test(name));
if (leftovers.length) await podman("/usr/bin/podman",["rm","--force","--ignore",...leftovers],{timeout:15000});
async function open(account,providerId, cookies) {
  const existing=running.get(account);
  if (existing?.providerId===providerId && existing.ready && !existing.stopping) return 200;
  if (existing || running.size>=3) return 409;
  const {proxy,sockets}=makeEgress(providers[providerId]);
  const name="valetodo-provider-"+randomUUID();
  const session={providerId,name,proxy,sockets,dir:null,ready:false,created:Date.now(),lastInput:Date.now()};
  running.set(account,session);
  try {
    session.dir=await mkdtemp(join(workerBase,"worker-"));
    await chown(session.dir,1000,1000);
    const egress=join(session.dir,"egress.sock");
    await new Promise((resolve,reject)=>proxy.once("error",reject).listen(egress,resolve));
    await chown(egress,1000,1000);
    await chmod(egress,0o600);
    await podman("/usr/bin/podman",["run","--detach","--rm","--pull=never","--name",name,
      "--label","io.valetodo.provider-browser=1","--network","none","--read-only","--cap-drop","all",
      "--security-opt","no-new-privileges","--pids-limit","180","--memory","950m","--cpus","1.5","--shm-size","256m",
      "--tmpfs","/tmp:rw,nosuid,nodev,size=512m","--log-driver","none",
      "--env","VALETODO_PROVIDER="+providerId,"--volume",session.dir+":/io:Z","localhost/valetodo-provider-worker:1"],
      {timeout:12000});
    for (let i=0;i<28;i++) {
      if (await stat(join(session.dir,"control.sock")).catch(()=>null)) {
        const result=await internal(session,"/open",{cookies});
        if (result.status!==200) throw new Error("Worker refused provider");
        session.ready=true;
        return 200;
      }
      await delay(150);
    }
    throw new Error("Worker did not start");
  } catch {
    await stop(account,session).catch(()=>{});
    return 503;
  }
}
function output(res,status,bodyValue={}) {
  res.writeHead(status,{"Content-Type":"application/json"});
  res.end(JSON.stringify(bodyValue));
}
const server=createServer(async(req,res)=>{
  try {
    const path=new URL(req.url,"http://localhost");
    const account=path.searchParams.get("account")??"";
    const provider=path.searchParams.get("provider")??"";
    if (req.method==="GET" && path.pathname==="/health") { output(res,200); return; }
    if (!/^(?:owner|[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(account) ||
        !Object.hasOwn(providers,provider)) { output(res,400); return; }
    if (req.method==="POST" && path.pathname==="/open") {
      const state=await body(req);
      output(res,await open(account,provider,state.cookies));
      return;
    }
    const session=running.get(account);
    if (!session || session.providerId!==provider || !session.ready || session.stopping) { output(res,409); return; }
    if (req.method==="POST" && path.pathname==="/close") {
      await stop(account,session);
      output(res,200);
    } else if (req.method==="POST" && path.pathname==="/save") {
      const result=await internal(session,"/snapshot",{});
      if (result.status===200) {
        await stop(account,session);
        res.writeHead(200,{"Content-Type":"application/json"});
        res.end(result.body);
      } else output(res,503);
    } else if (req.method==="GET" && path.pathname==="/frame") {
      const result=await internal(session,"/frame");
      const host=result.headers["x-portal-host"];
      res.writeHead(result.status,{"Content-Type":"image/jpeg","x-portal-host":typeof host==="string"?host:""});
      res.end(result.body);
    } else if (req.method==="POST" && path.pathname==="/input") {
      if (Date.now()-session.lastInput<20) { output(res,429); return; }
      session.lastInput=Date.now();
      const result=await internal(session,"/input",await body(req,6000));
      output(res,result.status);
    } else output(res,404);
  } catch { if (!res.headersSent) output(res,503); else res.end(); }
});
const endpoint=join(root,"broker.sock");
await rm(endpoint,{force:true});
server.listen(endpoint,()=>void chmod(endpoint,0o660));
setInterval(()=>{
  for (const [account,session] of running) {
    if (session.ready && (Date.now()-session.lastInput>10*60_000 || Date.now()-session.created>60*60_000)) {
      void stop(account,session).catch(()=>{});
    }
  }
},20000).unref();
async function shutdown() {
  await Promise.allSettled([...running].map(([id,session])=>stop(id,session)));
  process.exit(0);
}
process.on("SIGTERM",()=>void shutdown());
