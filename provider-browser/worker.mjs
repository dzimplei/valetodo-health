import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { providers, allowsHost, allowsNetwork } from "./providers.mjs";
import { createClaimTools } from "./claim-tools.mjs";
import { demoPortal } from "./demo-portal.mjs";
import { demoRevenuePortal } from "./revenue-portal.mjs";
import { createRevenueTools } from "./revenue-tools.mjs";
import { createScreencast } from "./screencast.mjs";

const provider = providers[process.env.VALETODO_PROVIDER];
if (!provider) throw new Error("Unknown browser provider");
const demo=provider.domains.length===0;
const revenueDemo=provider===providers["demo-revenue"];
let browser;
let context;
let page;
let startupStage="launch";
let navigationFailure="";
let frameCapture;
let cursor="";
const allowed = value => {
  try {
    const target = new URL(value);
    return target.protocol==="https:" && allowsHost(provider,target.hostname);
  } catch { return false; }
};
const showCursor=(x,y)=>{
  cursor=Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<=1280&&y>=0&&y<=800 ?
    (x/12.8).toFixed(1)+","+(y/8).toFixed(1) : "";
};
const claim=provider===providers.revenue || revenueDemo
  ? createRevenueTools(()=>page,value=>allowed(value) && /^(?:[a-z\d-]+\.)*ros\.ie$/i.test(new URL(value).hostname),revenueDemo,showCursor)
  : createClaimTools(()=>page,allowed,demo,showCursor);
const video=createScreencast({
  getPage:()=>page,getContext:()=>context,
  canShow:current=>current && (demo ? current.url()==="about:blank" : allowed(current.url())),
  metadata:(current,type)=>({type,host:allowed(current.url())?new URL(current.url()).hostname:"",cursor}),
  initialFrame:captureFrame,
});

function selectPage(next) {
  page=next;
  video.pageChanged();
  next?.once("close",()=>{
    if (page===next) selectPage(context.pages().findLast(candidate=>!candidate.isClosed()));
  });
}

function portalCookies(value) {
  const now = Date.now()/1000;
  return Array.isArray(value) ? value.filter(cookie =>
    cookie && typeof cookie.domain==="string" && allowsHost(provider,cookie.domain.replace(/^\./,"")) &&
    typeof cookie.expires==="number" && (cookie.expires===-1 || cookie.expires>now)
  ).slice(0,250) : [];
}

async function begin(saved) {
  if (page) return;
  browser = await chromium.launch({
    executablePath:"/usr/bin/chromium", chromiumSandbox:true,
    proxy:{server:"http://127.0.0.1:9122",bypass:"<-loopback>"},
    args:["--disable-quic","--no-default-browser-check"],
  });
  startupStage="context";
  context = await browser.newContext({
    viewport:{width:1280,height:800}, deviceScaleFactor:2, acceptDownloads:false, serviceWorkers:"block",
    storageState:{cookies:portalCookies(saved),origins:[]},
  });
  await context.route("**/*", route => {
    const target=new URL(route.request().url());
    return target.protocol==="https:" && allowsNetwork(provider,target.hostname) ? route.continue() : route.abort();
  });
  selectPage(await context.newPage());
  context.on("page", selectPage);
  startupStage="navigation";
  if (demo) {
    await page.setContent(revenueDemo?demoRevenuePortal:demoPortal);
    await page.addStyleTag({content:await readFile(new URL("./demo-theme.css",import.meta.url),"utf8")});
    startupStage="ready";
    return;
  }
  await page.goto(provider.url,{waitUntil:"domcontentloaded",timeout:14000}).catch(error=>{
    navigationFailure=/net::(ERR_[A-Z0-9_]+)/.exec(error.message)?.[1]??"TIMEOUT";
  });
  if (!allowed(page.url())) throw new Error("Provider sign-in could not be reached");
  startupStage="ready";
}

async function captureFrame(current=page) {
  const frameLimit=1_700_000;
  const png=await current.screenshot({type:"png",scale:"device",timeout:4500});
  const type=png.length<=frameLimit ? "image/png" : "image/jpeg";
  let image=type==="image/png" ? png : await current.screenshot({type:"jpeg",quality:92,scale:"device",timeout:4500});
  if (image.length>frameLimit) image=await current.screenshot({type:"jpeg",quality:82,scale:"css",timeout:4500});
  return {image,type,host:allowed(current.url())?new URL(current.url()).hostname:""};
}

const keys = new Set(["Backspace","Delete","Enter","Tab","Shift+Tab","Escape","ArrowLeft",
  "ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown","Space","Control+a","Meta+a"]);
async function input(data) {
  if (data.kind==="click" && Number.isFinite(data.x) && Number.isFinite(data.y) &&
      data.x>=0 && data.x<1280 && data.y>=0 && data.y<800) {
    await page.mouse.click(data.x,data.y);
  } else if (data.kind==="scroll" && Number.isFinite(data.y)) {
    await page.mouse.wheel(0, Math.max(-800,Math.min(data.y,800)));
  } else if (data.kind==="text" && typeof data.text==="string" && data.text.length<=1000) {
    await page.keyboard.insertText(data.text);
  } else if (data.kind==="key" && keys.has(data.key)) {
    await page.keyboard.press(data.key);
  } else throw new Error("Invalid browser input");
}
async function read(req, maximum=200000) {
  const parts=[]; let size=0;
  for await (const part of req) {
    size+=part.length;
    if (size>maximum) throw new Error("Request too large");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString() || "{}");
}
const control = createServer(async (req,res) => {
  try {
    if (req.method==="POST" && req.url==="/open") {
      await begin((await read(req)).cookies);
      res.end("{}");
      return;
    }
    if (!page) { res.writeHead(409); res.end(); return; }
    if (req.method==="GET" && req.url==="/stream") {
      video.attach(res);
    } else if (req.method==="GET" && req.url==="/frame") {
      frameCapture??=captureFrame().finally(()=>{frameCapture=undefined;});
      const {image,type,host}=await frameCapture;
      res.writeHead(200,{"Content-Type":type,"x-portal-host":host,"x-portal-cursor":cursor});
      res.end(image);
    } else if (req.method==="POST" && req.url==="/input") {
      await input(await read(req));
      res.end("{}");
    } else if (req.method==="POST" && req.url==="/claim") {
      const data=await read(req,14_100_000);
      try {
        const result=await claim(data);
        res.writeHead(200,{"Content-Type":"application/json"});
        res.end(JSON.stringify(result));
      } catch {
        res.writeHead(422,{"Content-Type":"application/json"});
        res.end(JSON.stringify({error:"The portal control was unavailable or outside the supported claim flow."}));
      }
    } else if (req.method==="POST" && req.url==="/snapshot") {
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify({cookies:portalCookies(await context.cookies())}));
    } else { res.writeHead(404); res.end(); }
  } catch {
    if (!res.headersSent) res.writeHead(503,{"Content-Type":"application/json"});
    res.end(req.url==="/open"?JSON.stringify({stage:startupStage,navigationFailure}):"");
  }
});
control.listen("/io/control.sock");
process.on("SIGTERM",async()=>{
  try { await browser?.close(); }
  finally { process.exit(0); }
});
