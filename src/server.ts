import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { accessGrant, normalizeEmail, verifyEmailCode, signedIn, sessionCookie, signOut, createInvite, listAccounts } from "./auth";
import { GET as inboxGet, POST as inboxPost } from "./inbox-api";
import { connectionsPage, getConnections, saveInsurer, setWallet, disconnectWallet, finishSetup, setupComplete, skipSetup } from "./connections";
import { withTenant } from "./storage";
import { processAppointments } from "./appointments";
import { disconnectGoogle, googleCallback, googleStart, isSource, processGoogle } from "./google";
import { hasPushDevice, processNotices, removePushDevice, setPushDevice, testNotification } from "./notifications";
import { notificationsPage } from "./notifications-page";
import { emailSignInReady, requestEmailCode } from "./resend";
import { privacyDemoPage, privacyDialog, privacyPage } from "./privacy";
import { googleReviewHome, googleReviewPrivacy } from "./google-review";
import { browserAvailable, browserCommand, browserFrame, browserStream, claimViewSignal, expireProviderSessions, isBrowserProvider, isTestBrowser, privateBrowserPage, puterBrowserPage } from "./provider-browser";
import { openPuter, puterOrigin, puterSession, revokePuter, servePuter, upgradePuter } from "./puter";
import { receiveStripeWebhook, reconcileFeeCheckout } from "./billing";
import { attachClaimReceipt, demoAvailable, runClaimDemo, sampleReceipt, sampleReceiptDetails } from "./claims";
import { runRevenueDemo, sampleRevenueFor, saveSampleRevenue } from "./revenue-claims";
import { saveDemoActivity } from "./agent-activity";
import { maximumBytes, uploadedScreenshot } from "./receipt-file";
import { mailIcon, salusBrand, receiptNavigation, testSetupIcon, renderButton, renderTextInput } from "./salus-html";
import { publicOrigin as origin } from "./origin";
import { clearGoogleSignIn, finishGoogleSignIn, googleSignInReady, startGoogleSignIn } from "./google-signin";
import { ClaimApprovalStopped, decideClaimApproval, waitForClaimApproval, type ApproveClaim } from "./claim-approval";
import { connectPhotos, disconnectPhotos, importPhotoReceipt, photoCheck, photoUploadLimit, photoConnection } from "./photo-receipts";

const port = Number(process.env.PORT || 5292);
const prefix = "/inbox";
const assetRoot = new URL("./public/", import.meta.url);
const assets = new Map([
  ["/astryx.css", "text/css; charset=utf-8"],
  ["/fonts/figtree.LICENSE.txt", "text/plain; charset=utf-8"],
  ["/app.css", "text/css; charset=utf-8"],
  ["/app.js", "application/javascript; charset=utf-8"],
  ["/auth.js", "application/javascript; charset=utf-8"],
  ["/privacy-dialog.js", "application/javascript; charset=utf-8"],
  ["/privacy-demo.js", "application/javascript; charset=utf-8"],
  ["/puter-browser.js", "application/javascript; charset=utf-8"],
  ["/private-browser.js", "application/javascript; charset=utf-8"],
  ["/portal-stream.js", "application/javascript; charset=utf-8"],
  ["/claim-demo.js", "application/javascript; charset=utf-8"],
  ["/signout.js", "application/javascript; charset=utf-8"],
  ["/connections.js", "application/javascript; charset=utf-8"],
  ["/notifications-page.js", "application/javascript; charset=utf-8"],
  ["/device-push.js", "application/javascript; charset=utf-8"],
  ["/favicon.svg", "image/svg+xml"],
  ["/connector-icons/gmail.svg", "image/svg+xml"],
  ["/connector-icons/google.png", "image/png"],
  ["/connector-icons/calendar.svg", "image/svg+xml"],
  ["/connector-icons/revenue.png", "image/png"],
  ["/connector-icons/insurer.svg", "image/svg+xml"],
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
const guestLimits = new Map<string, { attempts: number; expires: number }>();
const guestLimit = { attempts: 0, expires: 0 };
const demoBudget = { remaining: 20, expires: 0 };
let guestDemoRunning=false;
const limitWindow = 15 * 60_000;

function allowAttempt(req: IncomingMessage, guest = false) {
  const attempts=guest ? guestLimits : limits;
  const total=guest ? guestLimit : globalLimit;
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key);
  if (total.expires <= now) Object.assign(total, { attempts: 0, expires: now + limitWindow });
  const key = String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "");
  const entry = attempts.get(key) ?? { attempts: 0, expires: now + limitWindow };
  if (entry.attempts >= 8 || total.attempts >= 60) return false;
  entry.attempts++;
  total.attempts++;
  attempts.set(key, entry);
  return true;
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8", headers: Record<string, string> = {}) {
  res.writeHead(status, { ...security, "Content-Type": type, ...headers });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: object, headers: Record<string, string> = {}) {
  send(res, status, JSON.stringify(body), "application/json; charset=utf-8", headers);
}

function streamDemoBrowser(target:"demo"|"demo-revenue",res:ServerResponse) {
  const abort=new AbortController();
  const stop=()=>abort.abort();
  res.once("close",stop);
  const portal=target==="demo"?"insurer":"revenue";
  void (async()=>{
    const upstream=await browserStream(target,abort.signal);
    if (upstream.statusCode!==200 || upstream.headers["content-type"]!=="text/event-stream") {
      upstream.resume();
      return;
    }
    const lines=createInterface({input:upstream,crlfDelay:Infinity});
    upstream.on("error",()=>lines.close());
    try {
      for await (const line of lines) {
        if (res.destroyed || abort.signal.aborted) break;
        if (line.startsWith("data: ") && line.length<=2_270_000 && !res.writableNeedDrain) {
          res.write(`{"stage":"frame","portal":"${portal}","frame":${line.slice(6)}}\n`);
        }
      }
    } finally { lines.close(); upstream.destroy(); }
  })().catch(()=>{});
  return ()=>{ res.off("close",stop); stop(); };
}

function html(content: string, scripts = "") {
  return `<!doctype html><html lang="en-IE" data-astryx-theme="neutral" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Salus Health</title><link rel="manifest" href="/inbox/manifest.webmanifest"><link rel="apple-touch-icon" href="/inbox/icon-192.png?v=salus"><link rel="icon" href="/inbox/favicon.svg?v=salus" type="image/svg+xml"><link rel="stylesheet" href="/inbox/astryx.css"><link rel="stylesheet" href="/inbox/app.css"></head><body>${content}${scripts}</body></html>`;
}

function authPage(signingOut = false, setup = false) {
  if (signingOut) return html(`<main class="app auth"><section class="detail auth-card"><h1>Sign out</h1><form id="logout" method="post" action="/inbox/signout" class="form">${renderButton({label:"Sign out",variant:"primary",type:"submit"})}<a href="/inbox">Cancel</a></form></section></main>`,
    '<script type="module" src="/inbox/signout.js"></script>');
  const content=`<h1 id="signin-heading">Sign in</h1>
<form id="request-code" method="post" action="/inbox/signin/code" class="form">${renderTextInput({label:"Email",id:"sign-in-email",htmlName:"email",type:"email",autoComplete:"username",maxLength:254,required:true})}${renderButton({label:"Email me a code",icon:mailIcon,variant:"primary",type:"submit"})}</form>
<form id="verify-code" method="post" action="/inbox/signin/verify" class="form" hidden>${renderTextInput({label:"Sign-in code",id:"sign-in-code",htmlName:"code",inputMode:"numeric",autoComplete:"one-time-code",controlClassName:"auth-code-control",pattern:"[0-9]{6}",maxLength:6,required:true})}${renderButton({label:"Verify code",variant:"primary",type:"submit"})}<button type="button" id="change-email" class="flow-text-button">Use another email or request a new code</button></form>
<p id="auth-status" role="status" class="meta"></p>
${googleSignInReady ? '<button type="button" class="secondary auth-action" id="google-signin"><img src="/inbox/connector-icons/google.png" width="18" alt="">Sign in with Google</button>' : ""}
${renderButton({label:"Skip and load test setup",href:"/inbox?view=test",icon:testSetupIcon})}
<a id="privacy-review" href="/inbox/privacy">Privacy and consent</a>`;
  return html(`<main class="app salus-shell flow-auth"${setup?' data-auth-next="connections"':""}><header class="topbar">${salusBrand}</header>
<section class="detail flow-card auth-card" aria-labelledby="signin-heading">${content}</section></main>${privacyDialog(false,true)}`, '<script type="module" src="/inbox/auth.js"></script>');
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
    if (servePuter(req,res)) return;
    const url = new URL(req.url || "/", origin);
    if (url.origin !== origin || !["GET", "HEAD", "POST"].includes(req.method || "")) return send(res, 404, "Not found.");
    if (req.method === "GET" || req.method === "HEAD") {
      if (url.pathname === "/") return send(res, 302, "", "text/plain", {Location: prefix});
      if (url.pathname === "/onboarding" || url.pathname === "/onboarding/") {
        return send(res, 302, "", "text/plain", {Location: prefix + "/setup"});
      }
    }
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return send(res, 404, "Not found.");
    const path = url.pathname.slice(prefix.length) || "/";
    if (path === "/healthz" && req.method === "GET") return send(res, 200, "ok");
    if ((path==="/google/about" || path==="/google/privacy") && (req.method==="GET" || req.method==="HEAD")) {
      const page=path==="/google/about" ? googleReviewHome : googleReviewPrivacy;
      return send(res,200,req.method==="HEAD" ? "" : html(page()),"text/html; charset=utf-8",{"X-Robots-Tag":"index, follow"});
    }
    if (path==="/shortcuts/salus-photos.shortcut" && req.method==="GET") {
      return send(res,200,readFileSync(new URL("shortcuts/salus-photos.shortcut",assetRoot)),"application/x-shortcut",
        {"Content-Disposition":'attachment; filename="Salus Photos.shortcut"'});
    }
    if (path==="/test-setup" && req.method==="GET") {
      return send(res,303,"","text/plain",{Location:"/inbox?view=test"});
    }
    const demoAsset=path.match(/^\/test-setup-assets\/assets\/([\w-]+\.(js|css))$/);
    if (demoAsset && (req.method==="GET" || req.method==="HEAD")) {
      return send(res,200,req.method==="HEAD" ? "" : readFileSync(new URL("test-setup/assets/"+demoAsset[1],assetRoot)),
        demoAsset[2]==="js" ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8");
    }
    if (path === "/stripe/webhook" && req.method === "POST") {
      const signature=req.headers["stripe-signature"];
      const raw=await bufferBody(req,256*1024);
      const valid=receiveStripeWebhook(raw,typeof signature==="string"?signature:undefined);
      return json(res,valid?200:400,valid?{received:true}:{error:"Invalid Stripe signature."});
    }
    const font = /^\/fonts\/figtree-latin(?:-ext)?-(?:400|500|600|700)-normal-[A-Z0-9]{8}\.woff2$/.test(path);
    const type = font ? "font/woff2" : assets.get(path);
    if (type && (req.method === "GET" || req.method === "HEAD")) {
      try {
        const data = readFileSync(new URL(path.slice(1), assetRoot));
        return send(res, 200, req.method === "HEAD" ? "" : data, type, font ? {"Cache-Control":"public, max-age=31536000, immutable"} : {});
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return send(res, 404, "Not found.");
      }
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    if (req.method === "POST" && ((headers.has("Origin") && headers.get("Origin") !== origin) || headers.get("Sec-Fetch-Site") === "cross-site")) return json(res, 403, { error: "Request origin does not match." });
    const photoCheckRequest=path==="/photos/check" && req.method==="GET";
    const photoUpload=path==="/photos/receipt" && req.method==="POST";
    if (photoCheckRequest || photoUpload) {
      const grant=accessGrant(new Request(url,{headers}));
      if (grant?.scope!=="photos") return json(res,401,{error:"Connect Apple Photos from Salus first."});
      if (photoUpload && Number(headers.get("Content-Length"))>photoUploadLimit) return json(res,413,{error:"Send a JPEG under 4 MB."});
      const request=photoUpload ? new Request(url,{method:"POST",headers,body:await bufferBody(req,photoUploadLimit)}) : null;
      const result=await withTenant(grant.account,()=>request ? importPhotoReceipt(request) : photoCheck(url.searchParams.get("sha256")));
      return json(res,result.status,result.body);
    }
    const isApi = path === "/api";
    const receiptDemo=path==="/claim-demo" && headers.get("Content-Type")?.startsWith("multipart/form-data");
    const body = req.method === "POST" ? await bufferBody(req, isApi || receiptDemo ? maximumBytes + 65_536 : path==="/puter/session" ? 200_000 : 4096) : undefined;
    const request = new Request(url, { method: req.method, headers, body });

    if (isApi && (req.method === "GET" || req.method === "POST")) {
      const answer = await (req.method === "POST" ? inboxPost(request) : inboxGet(request));
      res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...security });
      return res.end(Buffer.from(await answer.arrayBuffer()));
    }
    if (path === "/signout" && req.method === "POST") {
      const account=signedIn(request);
      if (account) revokePuter(account.id);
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
        const result=await requestEmailCode(email);
        if ("limited" in result) return json(res,429,{error:"Use the most recent code or wait a minute before requesting another."});
        if ("unavailable" in result) return json(res,503,{error:"We couldn’t send a code. Try again in a minute."});
        return json(res,202,result);
      }
      const verified=verifyEmailCode(data?.challenge,data?.code,data?.consent);
      if (!verified) return json(res,401,{error:"That code is invalid or expired. Check the code or request another."});
      if ("consentRequired" in verified) return json(res,200,verified);
      return json(res,200,{onboarding:!withTenant(verified.account.id,setupComplete)},{"Set-Cookie":sessionCookie(verified.account)});
    }
    if (path==="/signin/google/start" && req.method==="POST") {
      if (headers.get("Origin")!==origin || !headers.get("Content-Type")?.startsWith("application/json")) return json(res,403,{error:"Start Google sign-in from Salus."});
      const data=await request.json();
      const login=startGoogleSignIn(data?.consent,data?.next);
      return login ? json(res,200,{target:login.target},{"Set-Cookie":login.cookie}) : json(res,409,{error:"Review the privacy notice before signing in with Google."});
    }
    if (path==="/signin/google/callback" && req.method==="GET") {
      const login=await finishGoogleSignIn(request).catch(()=>{
        console.warn("Google sign-in rejected: callback could not complete");
        return {problem:"retry"} as const;
      });
      const account="account" in login ? login.account : undefined;
      const destination="afterSignIn" in login ? login.afterSignIn : undefined;
      const next=destination==="claim-demo" ? "/inbox?view=test" : account
        ? withTenant(account.id,setupComplete) ? destination ? "/inbox?view="+destination : "/inbox"
          : "/inbox/connections"+(destination ? "?next="+destination : "")
        : "/inbox/setup?google=signin-error&reason="+("problem" in login ? login.problem : "retry");
      res.writeHead(303,{...security,Location:next,"Set-Cookie":account ? [clearGoogleSignIn,sessionCookie(account)] : clearGoogleSignIn});
      return res.end();
    }
    const account=signedIn(request);
    if (path==="/puter/session" && req.method==="POST") {
      if (!account) return json(res,401,{error:"Sign in to open your private browser."});
      if (!puterOrigin() || !browserAvailable(account.id)) return json(res,404,{error:"Puter is unavailable for this account."});
      if (headers.get("Origin")!==origin || !headers.get("Content-Type")?.startsWith("application/json")) return json(res,403,{error:"Open the browser from Salus."});
      const data=await request.json();
      if (!isBrowserProvider(data?.provider)) return json(res,400,{error:"Choose a provider."});
      const provider=data.provider;
      return withTenant(account.id,async()=>{
        if (data.action==="open") {
          const opened=openPuter(provider,request);
          return opened?json(res,200,opened):json(res,429,{error:"The browser is busy. Try again in a moment."});
        }
        if (data.action!=="close" && data.action!=="save") return json(res,400,{error:"Choose a browser action."});
        if (data.action==="save" && !Array.isArray(data.cookies)) return json(res,400,{error:"The browser did not return session cookies."});
        const result=await puterSession(provider,data.ticket,data.action==="save"?data.cookies:undefined);
        if (result==="ok") return json(res,200,{saved:data.action==="save"});
        if (result==="empty") return json(res,422,{error:"No eligible session cookies to save. Finish signing in and try again."});
        if (result==="invalid") return json(res,400,{error:"These session cookies could not be saved."});
        if (result==="busy") return json(res,409,{error:"A claim is using your private browser. Try saving again when it finishes."});
        return json(res,409,{error:"This browser connection expired. Open it again."});
      });
    }
    if (path==="/claim-demo/approval" && req.method==="POST") {
      if (headers.get("Origin")!==origin) return json(res,403,{error:"Respond to the approval from Salus."});
      if (!headers.get("Content-Type")?.startsWith("application/json")) return json(res,415,{error:"Send JSON."});
      const body=await request.json().catch(()=>null);
      return decideClaimApproval(body,account?.id ?? null,"demo")
        ? json(res,200,{ok:true}) : json(res,409,{error:"This approval request is no longer active."});
    }
    if (path==="/claim-demo" && req.method==="GET") return send(res,303,"","text/plain",{Location:"/inbox?view=test"});
    if ((path==="/claim-demo" && req.method==="POST") ||
        (path==="/" && req.method==="GET" && url.searchParams.get("view")==="test")) {
      const guest=!account;
      const tenant=account?.id ?? randomUUID();
      return withTenant(tenant,async()=>{
        const available=demoAvailable();
        const navigation=guest ? `<header class="receipt-header">${salusBrand}<a href="/inbox">Sign in</a></header>` : receiptNavigation;
        if (!available) {
          if (req.method==="POST") return json(res,503,{error:"The Salus test claim is unavailable."});
          return send(res,200,html(`<main class="app receipt-app claim-demo">${navigation}<section class="receipt-panel"><h1>Test receipt</h1><p>The Salus test claim is temporarily unavailable.</p></section></main>`),"text/html; charset=utf-8");
        }
        if (req.method==="GET") return send(res,200,html(`
<main class="app receipt-app claim-demo">${navigation}
<div class="claim-demo-layout"><section class="receipt-panel"><h1>Try a test claim</h1>
<form id="sample-claim" class="form" method="post" action="/inbox/claim-demo"${guest?' data-guest':' enctype="multipart/form-data"'}>
${guest ? '<p class="meta">Use a built-in test receipt to try the sample insurer and Revenue.</p>'
  : '<label>Receipt image <input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label><p class="meta">Use the sample receipt or add a synthetic test image.</p>'}
${renderButton({label:"Run test claim",variant:"primary",type:"submit"})}</form>
<p id="sample-status" role="status" class="meta"></p>
<section id="sample-approval" aria-labelledby="sample-approval-title" hidden>
<h2 id="sample-approval-title"></h2><p id="sample-approval-details"></p><div class="receipt-actions">
${renderButton({label:"Approve submission",variant:"primary",type:"button",id:"sample-approve"})}
${renderButton({label:"Stop here",type:"button",id:"sample-decline"})}
</div></section>
<div id="sample-outcome" hidden><dl class="facts">
<div><dt>Sample claim reference</dt><dd id="sample-reference"></dd></div>
<div><dt>Receipt amount</dt><dd id="sample-paid"></dd></div>
<div><dt>Sample insurer settlement</dt><dd id="sample-settlement"></dd></div>
<div><dt>Why this amount</dt><dd id="sample-coverage"></dd></div>
<div><dt>Expense for Revenue review</dt><dd id="sample-unreimbursed"></dd></div>
<div id="sample-revenue-outcome" hidden><dt>Revenue test reference</dt><dd id="sample-revenue-reference"></dd></div>
</dl></div></section>
<figure id="sample-browser" class="receipt-panel claim-demo-viewer" hidden>
<figcaption id="sample-browser-title">Browser</figcaption>
<div class="claim-demo-screen"><img id="sample-confirmation" class="receipt-demo-confirmation" alt="" hidden><span id="sample-cursor" class="claim-demo-cursor" aria-hidden="true" hidden></span></div>
</figure></div></main>`,'<script type="module" src="/inbox/claim-demo.js"></script>'),"text/html; charset=utf-8",{"Content-Security-Policy":security["Content-Security-Policy"]+"; img-src 'self' blob:"});
        if (headers.get("Origin")!==origin) return json(res,403,{error:"Run the sample from Valetodo."});
        if (headers.get("Accept")!=="application/x-ndjson") return json(res,406,{error:"Open the Salus claim page to approve each submission."});
        const taxVisit=url.searchParams.get("taxVisit");
        if (taxVisit!==null) {
          if (!account) return json(res,401,{error:"Sign in to run the Revenue sample."});
          const sample=setupComplete() && sampleRevenueFor(taxVisit);
          if (!sample) return json(res,409,{error:"The Revenue sample is unavailable for this receipt."});
          if (sample.reference) {
            return json(res,409,{error:"This receipt already has a Revenue sample confirmation. Refresh to see it."});
          }
        }
        let upload;
        if (guest) {
          if (!headers.get("Content-Type")?.startsWith("application/json")) return json(res,415,{error:"The guest demo uses the built-in sample receipt."});
          if (guestDemoRunning) return json(res,429,{error:"A guest claim is running. Try again shortly."});
          if (!allowAttempt(req,true)) return json(res,429,{error:"The guest demo has reached its request limit. Try again later."});
          if (demoBudget.expires<=Date.now()) Object.assign(demoBudget,{remaining:20,expires:Date.now()+24*60*60_000});
          if (demoBudget.remaining<=0) return json(res,429,{error:"Today's guest claims have all been used."});
          demoBudget.remaining--;
          guestDemoRunning=true;
        } else if (taxVisit===null && headers.get("Content-Type")?.startsWith("multipart/form-data")) {
          try { upload=await uploadedScreenshot((await request.formData()).get("file")); }
          catch { return json(res,415,{error:"Choose a PNG, JPEG or WebP screenshot under 10 MB."}); }
        }
        const update=(message:object)=>{
          if (!res.destroyed) res.write(JSON.stringify(message)+"\n");
        };
        res.writeHead(200,{...security,"Content-Type":"application/x-ndjson","Cache-Control":"private, no-store, no-transform","X-Accel-Buffering":"no"});
        update({stage:upload?"reading":"starting"});
        const controller=new AbortController();
        const disconnected=()=>controller.abort();
        res.once("close",disconnected);
        const heartbeat=setInterval(()=>update({stage:"running"}),10_000);
        const approve:ApproveClaim=details=>waitForClaimApproval(details,{owner:account?.id ?? null,signal:controller.signal,
          onPending:approval=>update({stage:"approval",approval})});
        const watch=(portal:"demo"|"demo-revenue")=>()=>{
          if (portal==="demo") update({stage:"insurer-open"});
          return streamDemoBrowser(portal,res);
        };
        const frame=(preview?:{type:string;image:string})=>preview && {type:preview.type,image:Buffer.from(preview.image,"base64")};
        const saveActivity=(entry:Parameters<typeof saveDemoActivity>[0])=>{
          if (!guest) try { saveDemoActivity(entry); }
          catch { console.warn("Could not save demo claim activity"); }
        };
        try {
          if (taxVisit!==null) {
            const tax=await runRevenueDemo(sampleReceiptDetails,sampleReceipt(),approve,watch("demo-revenue"));
            saveSampleRevenue(taxVisit,tax.reference);
            update({stage:"finished",result:{tax}});
            return;
          }
          const {values,receipt,...result}=await runClaimDemo(approve,upload,watch("demo"));
          saveActivity({kind:"demo_insurer_submitted",provider:"demo",amount:result.paid,reference:result.reference,frame:frame(result.preview)});
          update({stage:"insurer",result});
          const tax=await runRevenueDemo({date:values.date,paid:result.paid,reimbursed:result.settlement},receipt,approve,watch("demo-revenue"))
            .catch(error=>{ if (error instanceof ClaimApprovalStopped) throw error; return null; });
          if (tax) saveActivity({kind:"demo_revenue_filed",provider:"demo-revenue",amount:result.unreimbursed,reference:tax.reference,frame:frame(tax.preview)});
          update({stage:"finished",result:{...result,tax}});
        } catch (error) {
          if (error instanceof ClaimApprovalStopped) update({stage:"stopped",reason:error.reason});
          else update({stage:"error",error:taxVisit!==null ? "The Revenue sample could not be confirmed. Try again in a moment." : upload ? "The screenshot test could not complete. Check that the provider, paid date and total are readable." :
            "The test insurer did not confirm the claim. Try again in a moment."});
        } finally {
          clearInterval(heartbeat);
          res.off("close",disconnected);
          if (!res.destroyed) res.end();
          if (guest) guestDemoRunning=false;
        }
        return;
      });
    }
    if (path==="/private-browser" || path==="/private-browser/frame" || path==="/private-browser/action" || path==="/private-browser/stream") {
      if (!account) {
        if (path!=="/private-browser") return json(res,401,{error:"Sign in to open your private browser."});
        const provider=url.searchParams.get("provider");
        const next=isBrowserProvider(provider)?"next=provider&provider="+provider:"next=portals";
        res.writeHead(303,{...security,Location:"/inbox?"+next});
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
          if (data.action==="attach") {
            const attached=await attachClaimReceipt(data.provider,data.visit,data.receipt).catch(()=>false);
            return attached ? json(res,200,{attached:true}) : json(res,409,{error:"Open the insurer’s claim page with its receipt upload field, then try again."});
          }
          if (data.action==="forget") revokePuter(account.id,data.provider);
          const result=await browserCommand(data.provider,data).catch(()=>({status:503,state:undefined}));
          return json(res,result.status,result.state??(result.status===200 ? {} : {error:result.status===409
            ? "A private browser is already open, or this session closed." : "Valetodo could not complete the browser action."}));
        }
        const provider=url.searchParams.get("provider");
        if (req.method!=="GET" || (!isBrowserProvider(provider) && !(isTestBrowser(provider) && path!=="/private-browser"))) return send(res,404,"Not found.");
        if (path==="/private-browser") {
          if (!isBrowserProvider(provider)) return send(res,404,"Not found.");
          const policy=security["Content-Security-Policy"]+"; img-src 'self' blob:";
          const visit=url.searchParams.get("visit") ?? "";
          const receipt=url.searchParams.get("receipt") ?? "";
          const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
          const attachment=provider!=="revenue" && uuid.test(visit) && uuid.test(receipt) ? {visit,receipt} : undefined;
          const taxVisit=url.searchParams.get("taxVisit") ?? "";
          const usePuter=puterOrigin();
          const engine=url.searchParams.get("engine");
          const setup=url.searchParams.get("setup")==="1";
          const signingIn=url.searchParams.get("signin")==="1";
          const returnVisit=attachment?.visit ?? (provider==="revenue" && uuid.test(taxVisit) ? taxVisit : undefined);
          if (usePuter && (signingIn || !attachment && !taxVisit) && engine!=="chromium" &&
              (provider!=="irish-life-health" || engine==="puter")) {
            return send(res,200,html(puterBrowserPage(provider,usePuter,setup,returnVisit,attachment?.receipt),'<script type="module" src="/inbox/puter-browser.js"></script>'),
              "text/html; charset=utf-8",{"Content-Security-Policy":security["Content-Security-Policy"]+"; frame-src "+usePuter});
          }
          return send(res,200,html(privateBrowserPage(provider,attachment,provider==="revenue" && uuid.test(taxVisit) ? taxVisit : undefined,url.searchParams.get("manage")==="1",setup),'<script type="module" src="/inbox/private-browser.js"></script>'),
            "text/html; charset=utf-8",{"Content-Security-Policy":policy});
        }
        const activityVisit=url.searchParams.get("activityVisit");
        const activity=activityVisit===null ? undefined : claimViewSignal(activityVisit,provider);
        if (activityVisit!==null && !activity) return send(res,409,"Salus is not showing this browser.");
        if (path==="/private-browser/stream") {
          if (headers.get("Sec-Fetch-Site")==="cross-site") return send(res,403,"Open the stream from Valetodo.");
          const abort=new AbortController();
          const check=setInterval(()=>{if (!signedIn(request)) res.destroy();},10_000);
          check.unref();
          res.once("close",()=>{clearInterval(check);abort.abort();});
          const signal=activity ? AbortSignal.any([abort.signal,activity]) : abort.signal;
          const stream=await browserStream(provider,signal).catch(()=>undefined);
          if (res.destroyed) { stream?.destroy(); return; }
          if (stream?.statusCode!==200 || stream.headers["content-type"]!=="text/event-stream") {
            stream?.resume();
            return send(res,stream?.statusCode && stream.statusCode!==200?stream.statusCode:503,"Private browser stream is unavailable.");
          }
          res.writeHead(200,{...security,"Content-Type":"text/event-stream","Cache-Control":"private, no-store, no-transform",
            "X-Accel-Buffering":"no","Cross-Origin-Resource-Policy":"same-origin"});
          res.flushHeaders();
          stream.once("error",()=>res.destroy());
          stream.pipe(res);
          return;
        }
        if (path!=="/private-browser/frame") return send(res,404,"Not found.");
        const frame=await browserFrame(provider).catch(()=>({status:503,image:undefined,host:undefined,type:undefined,cursor:undefined}));
        if (activity?.aborted) return send(res,409,"Salus is not showing this browser.");
        if (frame.status!==200 || !frame.image || !frame.type) return send(res,frame.status===200?503:frame.status,"Private browser is unavailable.");
        return send(res,200,frame.image,frame.type,{"X-Valetodo-Portal":frame.host??"","X-Valetodo-Cursor":frame.cursor??"","Cross-Origin-Resource-Policy":"same-origin"});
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
          case "skip-setup": return skipSetup(data.step) ? ok() : bad("Go back to your current setup step.");
          case "finish-setup": return finishSetup() ? ok() : bad("Finish connecting your sources, insurer and Revenue first.");
          case "apple-wallet": return json(res,200,{token:setWallet()});
          case "disconnect-wallet": disconnectWallet(); return ok();
          case "apple-photos":
            if (headers.get("Origin")!==origin) return json(res,403,{error:"Connect Apple Photos from Salus."});
            return photoConnection().enabled ? json(res,200,{token:connectPhotos()}) : json(res,503,{error:"Codex is temporarily unavailable."});
          case "disconnect-photos":
            if (headers.get("Origin")!==origin) return json(res,403,{error:"Disconnect Apple Photos from Salus."});
            disconnectPhotos(); return ok();
          case "disconnect-google": await disconnectGoogle(); return ok();
          case "push-subscribe": return setPushDevice(data.subscription) ? ok() : bad("Invalid subscription, or this browser belongs to another Valetodo account.");
          case "push-device": return json(res,200,{enabled:hasPushDevice(data.endpoint)});
          case "push-unsubscribe": return removePushDevice(data.endpoint) ? ok() : bad("Invalid subscription.");
          case "push-test":
            if (!allowAttempt(req)) return json(res,429,{error:"Try again later."});
            return await testNotification(data.endpoint) ? ok() : bad("Enable notifications on a device first, or check the device subscription.");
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
      res.writeHead(303,{...security,Location:"/inbox/connections?step=sources&google="+(success?"connected":"error")}); return res.end();
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const loggedIn = Boolean(account);
      if (path === "/privacy") return send(res,200,html(privacyPage(puterOrigin())),"text/html; charset=utf-8");
      if (path === "/privacy-demo") return send(res,200,html(privacyDemoPage(),'<script type="module" src="/inbox/privacy-demo.js"></script>'),"text/html; charset=utf-8");
      const view=url.searchParams.get("view");
      const next=path==="/" ? view : path.slice(1);
      if (next==="insurance") return send(res,303,"","text/plain",{Location:"/inbox?view=history"});
      if (next==="history" || next==="notifications") {
        if (!account || !withTenant(account.id,setupComplete)) {
          return send(res,303,"","text/plain",{Location:(account ? "/inbox/connections" : "/inbox")+"?next="+next});
        }
        if (path!=="/") return send(res,303,"","text/plain",{Location:"/inbox?view="+next});
        return next === "notifications"
          ? withTenant(account.id,()=>send(res,200,html(notificationsPage(),'<script type="module" src="/inbox/notifications-page.js"></script>'),"text/html; charset=utf-8"))
          : send(res,200,html('<div id="root"></div>','<script type="module" src="/inbox/app.js"></script>'),"text/html; charset=utf-8");
      }
      if (path === "/connections") {
        if (!loggedIn) {
          res.writeHead(303, { ...security, Location: "/inbox?next=connections" });
          return res.end();
        }
        return withTenant(account.id,()=>send(res,200,html(connectionsPage(Boolean(account.admin),!setupComplete(),url.searchParams.get("step"),url.searchParams.get("manage")==="1"),
          '<script type="module" src="/inbox/connections.js"></script>'),"text/html; charset=utf-8"));
      }
      if (["/receipt","/claim","/tax-claim"].includes(path)) {
        const visit=url.searchParams.get("visit") ?? "";
        if ((path!=="/receipt" || visit) && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(visit)) return send(res,404,"Visit unavailable.");
        const next=new URLSearchParams({next:path.slice(1),visit});
        if (!account || !withTenant(account.id,setupComplete)) {
          res.writeHead(303,{...security,Location:(account?"/inbox/connections":"/inbox")+"?"+next});
          return res.end();
        }
        const receipt=new URLSearchParams(url.searchParams);
        if (path==="/receipt" && visit) receipt.set("upload","1");
        return send(res,303,"","text/plain",{Location:"/inbox"+(receipt.size?"?"+receipt:"")});
      }
      if (path === "/portals") {
        return send(res,303,"","text/plain",{Location:"/inbox/connections"});
      }
      if (path === "/") {
        if (!account) return send(res,200,authPage(),"text/html; charset=utf-8");
        if (!withTenant(account.id,setupComplete)) {
          res.writeHead(303,{...security,Location:"/inbox/connections"});
          return res.end();
        }
        return send(res,200,html('<div id="root"></div>','<script type="module" src="/inbox/app.js"></script>'),"text/html; charset=utf-8",
          {"Content-Security-Policy":security["Content-Security-Policy"]+"; img-src 'self' blob:"});
      }
      if (path === "/setup") {
        if (account) return send(res,303,"","text/plain",{Location:withTenant(account.id,setupComplete) ? "/inbox" : "/inbox/connections"});
        return send(res,200,authPage(false,true),"text/html; charset=utf-8");
      }
      if (path === "/signout" && loggedIn) {
        return send(res,200,authPage(true),"text/html; charset=utf-8",{"Referrer-Policy":"same-origin"});
      }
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

server.on("upgrade",upgradePuter);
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
