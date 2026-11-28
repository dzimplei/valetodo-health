import { createServer } from "node:http";
import { createConnection } from "node:net";
import { chromium } from "playwright-core";
import { providers, allowsHost, allowsNetwork } from "./providers.mjs";

const provider = providers[process.env.VALETODO_PROVIDER];
if (!provider) throw new Error("Unknown browser provider");
const proxy = createServer((_req, res) => { res.writeHead(403); res.end(); });
proxy.on("connect", (request, client, initial) => {
  const upstream = createConnection("/io/egress.sock");
  upstream.on("error", () => client.destroy());
  client.on("error", () => upstream.destroy());
  upstream.once("connect", () => {
    upstream.write("CONNECT " + request.url + " HTTP/1.1\r\nHost: " + request.url + "\r\n\r\n");
    if (initial.length) upstream.write(initial);
    client.pipe(upstream).pipe(client);
  });
});
await new Promise(resolve => proxy.listen(9121, "127.0.0.1", resolve));

let browser;
let context;
let page;
const allowed = value => {
  try {
    const target = new URL(value);
    return target.protocol==="https:" && allowsHost(provider,target.hostname);
  } catch { return false; }
};

function persistentCookies(value) {
  const now = Date.now()/1000;
  return Array.isArray(value) ? value.filter(cookie =>
    cookie && typeof cookie.domain==="string" && allowsHost(provider,cookie.domain.replace(/^\./,"")) &&
    typeof cookie.expires==="number" && cookie.expires>now
  ).slice(0,250) : [];
}

async function begin(saved) {
  if (page) return;
  browser = await chromium.launch({
    executablePath:"/usr/bin/chromium", chromiumSandbox:true,
    proxy:{server:"http://127.0.0.1:9121",bypass:"<-loopback>"},
    args:["--disable-quic","--no-default-browser-check"],
  });
  context = await browser.newContext({
    viewport:{width:1280,height:800}, acceptDownloads:false, serviceWorkers:"block",
    storageState:{cookies:persistentCookies(saved),origins:[]},
  });
  await context.route("**/*", route => {
    const target=new URL(route.request().url());
    return target.protocol==="https:" && allowsNetwork(provider,target.hostname) ? route.continue() : route.abort();
  });
  page = await context.newPage();
  context.on("page", next => { page = next; });
  await page.goto(provider.url,{waitUntil:"domcontentloaded",timeout:14000}).catch(()=>{});
  if (!allowed(page.url())) throw new Error("Provider sign-in could not be reached");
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
async function read(req) {
  const parts=[]; let size=0;
  for await (const part of req) {
    size+=part.length;
    if (size>200000) throw new Error("Request too large");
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
    if (req.method==="GET" && req.url==="/frame") {
      const image=await page.screenshot({type:"jpeg",quality:65,timeout:3000});
      res.writeHead(200,{"Content-Type":"image/jpeg","x-portal-host":allowed(page.url())?new URL(page.url()).hostname:""});
      res.end(image);
    } else if (req.method==="POST" && req.url==="/input") {
      await input(await read(req));
      res.end("{}");
    } else if (req.method==="POST" && req.url==="/snapshot") {
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify({cookies:persistentCookies(await context.cookies())}));
    } else { res.writeHead(404); res.end(); }
  } catch { if (!res.headersSent) res.writeHead(503); res.end(); }
});
control.listen("/io/control.sock");
