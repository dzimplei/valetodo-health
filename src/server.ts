import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { normalizeEmail, verifyEmailCode, signedIn, sessionCookie, signOut, createInvite, listAccounts } from "./auth";
import { GET as inboxGet, POST as inboxPost } from "./inbox-api";
import { connectionsPage, getConnections, saveInsurer, setWallet, disconnectWallet, finishSetup, setupComplete, portalsPage } from "./connections";
import { withTenant } from "./storage";
import { processAppointments } from "./appointments";
import { disconnectGoogle, googleCallback, googleStart, isSource, processGoogle } from "./google";
import { processNotices, removePushDevice, setPushDevice, testNotification } from "./notifications";
import { emailSignInReady, requestEmailCode } from "./resend";
import { privacyDemoPage, privacyDialog, privacyPage } from "./privacy";
import { browserAvailable, browserCommand, browserFrame, expireProviderSessions, isBrowserProvider, privateBrowserPage } from "./provider-browser";
import { receiveStripeWebhook, reconcileFeeCheckout } from "./billing";

const origin = process.env.VALETODO_ORIGIN || "https://valetodo.dzimplei.com";
const port = Number(process.env.PORT || 5292);
const prefix = "/inbox";
const assetRoot = new URL("./public/", import.meta.url);
const assets = new Map([
  ["/app.css", "text/css; charset=utf-8"],
  ["/app.js", "application/javascript; charset=utf-8"],
  ["/auth.js", "application/javascript; charset=utf-8"],
  ["/privacy-dialog.js", "application/javascript; charset=utf-8"],
  ["/privacy-demo.js", "application/javascript; charset=utf-8"],
  ["/private-browser.js", "application/javascript; charset=utf-8"],
  ["/signout.js", "application/javascript; charset=utf-8"],
  ["/connections.js", "application/javascript; charset=utf-8"],
  ["/favicon.svg", "image/svg+xml"],
  ["/connector-icons/gmail.svg", "image/svg+xml"],
  ["/connector-icons/calendar.svg", "image/svg+xml"],
  ["/connector-icons/revenue.png", "image/png"],
  ["/icon-192.png","image/png"],
  ["/icon-512.png","image/png"],
  ["/sw.js","application/javascript; charset=utf-8"],
  ["/manifest.webmanifest","application/manifest+json"],
]);
const security = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; worker-src 'self'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const limits = new Map<string, { attempts: number; expires: number }>();
const globalLimit = { attempts: 0, expires: 0 };
const limitWindow = 15 * 60_000;

function allowAttempt(req: IncomingMessage) {
  const now = Date.now();
  for (const [key, entry] of limits) if (entry.expires <= now) limits.delete(key);
  if (globalLimit.expires <= now) Object.assign(globalLimit, { attempts: 0, expires: now + limitWindow });
  const key = String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "");
  const entry = limits.get(key) ?? { attempts: 0, expires: now + limitWindow };
  if (entry.attempts >= 8 || globalLimit.attempts >= 60) return false;
  entry.attempts++;
  globalLimit.attempts++;
  limits.set(key, entry);
  return true;
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8", headers: Record<string, string> = {}) {
  res.writeHead(status, { ...security, "Content-Type": type, ...headers });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: object, headers: Record<string, string> = {}) {
  send(res, status, JSON.stringify(body), "application/json; charset=utf-8", headers);
}

function html(content: string, scripts = "") {
  return `<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Valetodo Health</title><link rel="manifest" href="/inbox/manifest.webmanifest"><link rel="apple-touch-icon" href="/inbox/icon-192.png"><link rel="icon" href="/inbox/favicon.svg"><link rel="stylesheet" href="/inbox/app.css"></head><body>${content}${scripts}</body></html>`;
}

function authPage(signingOut = false) {
  const title = signingOut ? "Sign out" : "Sign in";
  const content = signingOut
    ? '<form id="logout" method="post" action="/inbox/signout" class="form"><button class="primary">Sign out</button><a href="/inbox">Cancel</a></form>'
    : `<p>We’ll email you a six-digit sign-in code.</p>
<form id="request-code" method="post" action="/inbox/signin/code" class="form"><label>Email<input name="email" type="email" autocomplete="username" maxlength="254" required></label><button class="primary">Email me a code</button></form>
<form id="verify-code" method="post" action="/inbox/signin/verify" class="form" hidden><label>Sign-in code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="primary">Verify code</button><button type="button" id="change-email" class="secondary">Use another email or request a new code</button></form>
<p id="auth-status" role="status" class="meta"></p><nav class="auth-privacy-links" aria-label="Privacy and demo"><a id="privacy-review" href="/inbox/privacy">Privacy and consent</a><a href="/inbox/privacy-demo">Try the synthetic demo</a></nav>${privacyDialog()}`;
  return html(`<main class="app auth"><header class="topbar"><a class="brand" href="/inbox"><span class="mark" aria-hidden="true">+</span> Valetodo Health</a></header><section class="detail auth-card"><h1>${title}</h1>${content}</section></main>`, `<script type="module" src="/inbox/${signingOut ? "signout" : "auth"}.js"></script>`);
}

async function bufferBody(req: IncomingMessage, byteLimit: number) {
  if (Number(req.headers["content-length"]) > byteLimit) throw new RangeError("body too large");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const bytesChunk of req) {
    const chunk = Buffer.isBuffer(bytesChunk) ? bytesChunk : Buffer.from(bytesChunk);
    bytes += chunk.length;
    if (bytes > byteLimit) throw new RangeError("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", origin);
    if (url.origin !== origin || !["GET", "HEAD", "POST"].includes(req.method || "")) return send(res, 404, "Not found.");
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return send(res, 404, "Not found.");
    const path = url.pathname.slice(prefix.length) || "/";
    if (path === "/healthz" && req.method === "GET") return send(res, 200, "ok");
    if (path === "/stripe/webhook" && req.method === "POST") {
      const signature=req.headers["stripe-signature"];
      const raw=await bufferBody(req,256*1024);
      const valid=receiveStripeWebhook(raw,typeof signature==="string"?signature:undefined);
      return json(res,valid?200:400,valid?{received:true}:{error:"Invalid Stripe signature."});
    }
    const type = assets.get(path);
    if (type && (req.method === "GET" || req.method === "HEAD")) {
      return send(res, 200, req.method === "HEAD" ? "" : readFileSync(new URL(path.slice(1), assetRoot)), type);
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    if (req.method === "POST" && ((headers.has("Origin") && headers.get("Origin") !== origin) || headers.get("Sec-Fetch-Site") === "cross-site")) return json(res, 403, { error: "Request origin does not match." });
    const isApi = path === "/api";
    const body = req.method === "POST" ? await bufferBody(req, isApi ? 10 * 1024 * 1024 + 65_536 : 4096) : undefined;
    const request = new Request(url, { method: req.method, headers, body });

    if (isApi && (req.method === "GET" || req.method === "POST")) {
      const answer = await (req.method === "POST" ? inboxPost(request) : inboxGet(request));
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...security });
      return res.end(Buffer.from(await answer.arrayBuffer()));
    }
    if (path === "/signout" && req.method === "POST") {
      res.writeHead(303, { ...security, Location: "/inbox", "Set-Cookie": signOut(request) });
      return res.end();
    }
    if ((path === "/signin/code" || path === "/signin/verify") && req.method === "POST") {
      if (!headers.get("Content-Type")?.startsWith("application/json")) return json(res, 415, { error: "Send JSON." });
      const data = await request.json();
      if (path === "/signin/code") {
        const email=normalizeEmail(data?.email);
        if (!email) return json(res,400,{error:"Enter a valid email address."});
        if (!emailSignInReady) return json(res,503,{error:"Sign-in email is temporarily unavailable."});
        if (!allowAttempt(req)) return json(res,429,{error:"Too many code requests. Try again in 15 minutes."});
        return json(res,202,{challenge:requestEmailCode(email)});
      }
      const verified=verifyEmailCode(data?.challenge,data?.code,data?.consent);
      if (!verified) return json(res,401,{error:"That code is invalid or expired. Check the code or request another."});
      if ("consentRequired" in verified) return json(res,200,verified);
      return json(res,200,{onboarding:!withTenant(verified.account.id,setupComplete)},{"Set-Cookie":sessionCookie(verified.account)});
    }
    const account=signedIn(request);
    if (path==="/private-browser" || path==="/private-browser/frame" || path==="/private-browser/action") {
      if (!account) {
        if (path!=="/private-browser") return json(res,401,{error:"Sign in to open your private browser."});
        res.writeHead(303,{...security,Location:"/inbox?next=portals"});
        return res.end();
      }
      if (!browserAvailable(account.id)) return json(res,404,{error:"Private browser is unavailable on this account."});
      return await withTenant(account.id,async()=>{
        if (path==="/private-browser/action" && req.method==="POST") {
          if (headers.get("Origin")!==origin || !headers.get("Content-Type")?.startsWith("application/json")) {
            return json(res,403,{error:"Open this action from Valetodo."});
          }
          const data=await request.json();
          if (!isBrowserProvider(data?.provider)) return json(res,400,{error:"Choose a provider."});
          const result=await browserCommand(data.provider,data).catch(()=>({status:503,state:undefined}));
          return json(res,result.status,result.state??(result.status===200 ? {} : {error:result.status===409
            ? "A private browser is already open, or this session closed." : "Valetodo could not complete the browser action."}));
        }
        const provider=url.searchParams.get("provider");
        if (!isBrowserProvider(provider) || req.method!=="GET") return send(res,404,"Not found.");
        if (path==="/private-browser") {
          const policy=security["Content-Security-Policy"]+"; img-src 'self' blob:";
          return send(res,200,html(privateBrowserPage(provider),'<script type="module" src="/inbox/private-browser.js"></script>'),
            "text/html; charset=utf-8",{"Content-Security-Policy":policy});
        }
        if (path!=="/private-browser/frame") return send(res,404,"Not found.");
        const frame=await browserFrame(provider).catch(()=>({status:503,image:undefined,host:undefined}));
        if (frame.status!==200 || !frame.image) return send(res,frame.status,"Private browser is unavailable.");
        return send(res,200,frame.image,"image/jpeg",{"X-Valetodo-Portal":frame.host??""});
      });
    }
    if (path === "/connections/data" && req.method === "GET") {
      if (!account) return json(res,401,{error:"Sign in to manage connections."});
      return withTenant(account.id,()=>json(res,200,getConnections()));
    }
    if (path === "/connections/data" && req.method === "POST") {
      if (!account) return json(res,401,{error:"Sign in to manage connections."});
      if (!headers.get("Content-Type")?.startsWith("application/json")) return json(res,415,{error:"Send JSON."});
      const data=await request.json();
      return withTenant(account.id,async()=>{
        const ok=()=>json(res,200,{ok:true});
        const bad=(error:string)=>json(res,400,{error});
        switch (data?.type) {
          case "insurer": return saveInsurer(data.insurer) ? ok() : bad("Choose an insurer.");
          case "finish-setup": return finishSetup() ? ok() : bad("Choose an insurer and connect a source before continuing.");
          case "apple-wallet": return json(res,200,{token:setWallet()});
          case "disconnect-wallet": disconnectWallet(); return ok();
          case "disconnect-google": await disconnectGoogle(); return ok();
          case "push-subscribe": return setPushDevice(data.subscription) ? ok() : bad("Invalid subscription, or this browser belongs to another Valetodo account.");
          case "push-unsubscribe": return removePushDevice(data.endpoint) ? ok() : bad("Invalid subscription.");
          case "push-test":
            if (!allowAttempt(req)) return json(res,429,{error:"Try again later."});
            return await testNotification() ? ok() : bad("Enable notifications on a device first, or check the device subscription.");
          case "invite": {
            if (!account.admin) return json(res,403,{error:"An administrator must invite new users."});
            return createInvite(data.email) ? ok() : bad("Use an email that does not already have an account.");
          }
          default: return json(res,404,{error:"Unknown connection."});
        }
      });
    }
    if (path === "/google/start" && req.method === "GET") {
      if (!account) return send(res,401,"Sign in first.");
      if (headers.get("Sec-Fetch-Site")==="cross-site") return send(res,403,"Open Google setup from Valetodo.");
      const source=url.searchParams.get("source");
      const target=isSource(source) ? withTenant(account.id,()=>googleStart(source)) : null;
      if (!target) return send(res,503,"This Google connection is not configured.");
      res.writeHead(303,{...security,Location:target}); return res.end();
    }
    if (path.startsWith("/google/callback/") && req.method === "GET") {
      if (!account) return send(res,401,"Sign in to Valetodo, then start the Google connection again.");
      const source=path.split("/")[3];
      const success=isSource(source) && await withTenant(account.id,()=>googleCallback(source,url.searchParams)).catch(()=>false);
      res.writeHead(303,{...security,Location:"/inbox/connections?google="+(success?"connected":"error")}); return res.end();
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const loggedIn = Boolean(account);
      if (path === "/privacy") return send(res,200,html(privacyPage()),"text/html; charset=utf-8");
      if (path === "/privacy-demo") return send(res,200,html(privacyDemoPage(),'<script type="module" src="/inbox/privacy-demo.js"></script>'),"text/html; charset=utf-8");
      if (path === "/connections") {
        if (!loggedIn) {
          res.writeHead(303, { ...security, Location: "/inbox?next=connections" });
          return res.end();
        }
        return withTenant(account.id,()=>send(res,200,html(connectionsPage(Boolean(account.admin),!setupComplete()),
          '<script type="module" src="/inbox/connections.js"></script>'),"text/html; charset=utf-8"));
      }
      if (path === "/portals") {
        if (!account) {
          res.writeHead(303,{...security,Location:"/inbox?next=portals"});
          return res.end();
        }
        return send(res,200,html(portalsPage(browserAvailable(account.id))),"text/html; charset=utf-8");
      }
      if (path === "/") {
        if (!account) return send(res,401,authPage(),"text/html; charset=utf-8");
        if (!withTenant(account.id,setupComplete)) {
          res.writeHead(303,{...security,Location:"/inbox/connections"});
          return res.end();
        }
        return send(res, 200, html('<div id="root"></div>', '<script type="module" src="/inbox/app.js"></script>'), "text/html; charset=utf-8");
      }
      if (path === "/setup") {
        res.writeHead(303,{...security,Location:"/inbox#"});
        return res.end();
      }
      if (path === "/signout" && loggedIn) return send(res, 200, authPage(true), "text/html; charset=utf-8");
    }
    return send(res, 404, "Not found.");
  } catch (error) {
    if (res.headersSent) return res.destroy();
    if (error instanceof RangeError) return json(res, 413, { error: "Request is too large." });
    if (error instanceof SyntaxError) return json(res, 400, { error: "Invalid request." });
    console.error("Valetodo request failed", error instanceof Error ? error.name : "unknown");
    return json(res, 503, { error: "The inbox is temporarily unavailable." });
  }
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(port,"127.0.0.1",()=>console.log(`Valetodo listening on 127.0.0.1:${port}`));
let working=false;
let lastGoogle=0;
let lastBilling=0;
async function tick() {
  if (working) return;
  working=true;
  const googleDue=lastGoogle+5*60_000<=Date.now();
  if (googleDue) lastGoogle=Date.now();
  const billingDue=lastBilling+60_000<=Date.now();
  if (billingDue) lastBilling=Date.now();
  try {
    const accounts=listAccounts();
    for (let i=0;i<accounts.length;i+=6) {
      await Promise.allSettled(accounts.slice(i,i+6).map(account=>withTenant(account.id,async()=>{
        if (googleDue) {
          if (browserAvailable(account.id)) expireProviderSessions();
          await processGoogle().catch(()=>{});
        }
        await processAppointments();
        await processNotices();
        if (billingDue) await reconcileFeeCheckout().catch(()=>{});
      })));
    }
  } finally { working=false; }
}
setInterval(()=>void tick().catch(error=>console.error("Background job failed",error instanceof Error ? error.name : "unknown")),20000).unref();
