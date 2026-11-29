import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { env, tenantPath, accountId, privateJson, savePrivateJson } from "./storage";
import { issueGrant, grantExists, revokeGrant } from "./auth";
import { googleStatus } from "./google";
import { pushStatus } from "./notifications";
import { insurerIds, insurers, revenueIcon, revenuePortal, type Insurer } from "./insurers";
import { browserAvailable, hasSavedProviderSession } from "./provider-browser";
import { photosIcon, renderButton, salusBrand, salusSignOut, walletIcon } from "./salus-html";
import { publicOrigin } from "./origin";
import { photoConnection } from "./photo-receipts";

const setupSteps=["sources","insurer","revenue"] as const;
type SetupStep=typeof setupSteps[number];
type Profile = { insurer?: Insurer; wallet?: { verified?: boolean }; setupComplete?: boolean; skippedSetup?: SetupStep[] };
const setupLink=(step:SetupStep)=>"/inbox/connections?step="+step;
function read(): Profile {
  const protectedProfile = privateJson<Profile>("connection.vd");
  if (protectedProfile) return protectedProfile;
  const old=join(tenantPath(),"connections.json");
  return existsSync(old) ? JSON.parse(readFileSync(old,"utf8")) : {};
}
function write(profile: Profile) { savePrivateJson("connection.vd",profile); }
export function getConnections() {
  const profile = read();
  const walletTest = env.DB.prepare("SELECT COUNT(*) AS count FROM events WHERE owner = 'owner' AND source = 'apple-wallet'").bind().first<{count: number}>();
  const matchedPayments=walletTest?.count ?? 0;
  const wallet=profile.wallet && grantExists(accountId(),"wallet")
    ? {matchedPayments, verified:profile.wallet.verified ?? matchedPayments>0}
    : null;
  const google=googleStatus();
  const photos=photoConnection();
  const privateLinks=browserAvailable(accountId());
  const portal=insurerPortal(profile.insurer,privateLinks);
  const revenueSaved=privateLinks && hasSavedProviderSession("revenue");
  const ready:Record<SetupStep,boolean>={
    sources:photos.connected || Object.values(google).every(connection=>!connection.enabled || connection.status==="connected"),
    insurer:Boolean(profile.insurer && (!privateLinks || profile.insurer==="other" || portal.saved)),
    revenue:!privateLinks || revenueSaved,
  };
  const skipped=profile.skippedSetup ?? [];
  const setup={source:ready.sources,insurer:ready.insurer,revenue:ready.revenue,skipped,complete:profile.setupComplete===true};
  return {push:pushStatus(),google,photos,insurer:profile.insurer ?? null,wallet,setup,revenueSaved,insurerPortal:portal};
}
export const setupComplete = () => read().setupComplete===true;
export function skipSetup(value:unknown) {
  const step=setupSteps.find(item=>item===value);
  if (!step) return false;
  const {setup}=getConnections();
  if (setup.complete || setup.skipped.includes(step)) return true;
  if (availableSetupStep(setup,step)!==step) return false;
  write({...read(),skippedSetup:[...setup.skipped,step]});
  return true;
}
export function finishSetup() {
  if (setupComplete()) return true;
  const {setup}=getConnections();
  if (!setupSteps.every(step=>stepReady(setup,step))) return false;
  write({...read(),setupComplete:true});
  return true;
}
export function saveInsurer(insurer: unknown) {
  if (typeof insurer !== "string" || !insurerIds.includes(insurer as Insurer)) return false;
  write({ ...read(), insurer: insurer as Insurer });
  return true;
}
export function setWallet() {
  write({...read(),wallet:{verified:false}});
  return issueGrant(accountId(),"wallet");
}
export function disconnectWallet() { revokeGrant(accountId(),"wallet"); }
export function verifyWallet() {
  const profile=read();
  if (profile.wallet && !profile.wallet.verified) write({...profile,wallet:{...profile.wallet,verified:true}});
}
function revenueButton(privateLinks:boolean) {
  const link=privateLinks ? 'href="/inbox/private-browser?provider=revenue&amp;open=1"' :
    `href="${revenuePortal.replace("&","&amp;")}" target="_blank" rel="noopener noreferrer"`;
  return `<a class="connector-icon" ${link} aria-label="Open Revenue myAccount" title="Revenue myAccount"><img src="${revenueIcon}" alt="" width="32" height="32"></a>`;
}
function insurerPortal(id:Insurer|undefined,privateLinks:boolean) {
  if (!id || id==="other") return {href:"#insurer-connection",label:"Choose your health insurer",external:false,saved:false};
  const insurer=insurers[id];
  return {href:privateLinks ? "/inbox/private-browser?provider="+id+"&open=1" : insurer.portal,
    label:"Open "+insurer.name,external:!privateLinks,saved:privateLinks && hasSavedProviderSession(id)};
}

function insurerButton(privateLinks:boolean) {
  const tile=insurerPortal(read().insurer,privateLinks);
  return `<a id="insurer-tile" class="connector-icon" href="${tile.href.replace("&","&amp;")}" title="${tile.label}" aria-label="${tile.label}" data-state="${tile.saved?"connected":"ready"}"${tile.external?' target="_blank" rel="noopener noreferrer"':""}><img src="/inbox/connector-icons/insurer.svg" alt="" width="32" height="32"></a>`;
}

function connectorButtons(privateLinks:boolean, showWallet=false, showSelectedInsurer=true) {
  const google=googleStatus();
  return `<section class="connector-launcher" id="google-connection" aria-label="Connections">
<div class="connector-tiles">
${(["gmail","calendar"] as const).map(source=>{
  const name=source==="gmail" ? "Gmail" : "Google Calendar";
  const state=google[source].enabled ? google[source].status : "unavailable";
  const label=state==="connected" ? name+" connected" : (state==="reconnect" ? "Reconnect " : "Connect ")+name;
  return `<a class="connector-icon" data-google="${source}" data-state="${state}" href="/inbox/google/start?source=${source}" aria-label="${label}" title="${name}"><img src="/inbox/connector-icons/${source}.svg" alt="" width="32" height="32"></a>`;
}).join("")}
${revenueButton(privateLinks)}
${showSelectedInsurer?insurerButton(privateLinks):""}
${showWallet?'<button class="connector-icon" id="wallet-tile" type="button" aria-label="Connect Apple Pay" title="Apple Pay"><svg width="29" height="29" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true"><path d="M3 6h15a2 2 0 0 1 2 2v2m0 5v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11"/><path d="M15 10h6v5h-6a2.5 2.5 0 0 1 0-5z"/></svg></button>':""}
</div>
<button id="google-disconnect" class="secondary" hidden>Disconnect Google</button>
<p id="google-outcome" role="status" class="meta" hidden></p>
</section>`;
}

export function portalSection(showRevenue = true, privateLinks = false) {
  return `<section class="detail connection-card" id="provider-portals">
<h2>Provider portals</h2>
<div class="actions">${insurerIds.map(id => {
  const provider=insurers[id];
  const link=privateLinks ? `href="/inbox/private-browser?provider=${id}&amp;manage=1"` :
    `href="${provider.portal}" target="_blank" rel="noopener noreferrer"`;
  return provider.portal ? `<a class="secondary portal-link" ${link}>${provider.name}</a>` : "";
}).join("")}${showRevenue ? revenueButton(privateLinks) : ""}</div>
</section>`;
}

function availableSetupStep(setup:ConnectionSettings["setup"],requested:string | null) {
  const requestedStep=setupSteps.find(step=>step===requested);
  if (setup.complete) return requestedStep ?? "sources";
  const next=setupSteps.find(step=>!stepReady(setup,step)) ?? "revenue";
  return requestedStep && setupSteps.indexOf(requestedStep)<=setupSteps.indexOf(next) ? requestedStep : next;
}

function stepReady(setup:ConnectionSettings["setup"],step:SetupStep) {
  return setup.skipped.includes(step) || (step==="sources" ? setup.source : setup[step]);
}

function setupPage(requested:string | null,privateLinks:boolean) {
  const settings=getConnections();
  const step=availableSetupStep(settings.setup,requested);
  const index=setupSteps.indexOf(step);
  const back=index===0 ? settings.setup.complete ? '/inbox?view=notifications' : null : setupLink(setupSteps[index-1]);
  const title={sources:"Connect receipt sources",insurer:"Add your health insurer",revenue:"Connect Revenue"}[step];
  const ready=stepReady(settings.setup,step) || settings.setup.complete;
  const label=step==="revenue" ? "Go to receipts" : "Continue";
  const next=ready
    ? renderButton({label,variant:"primary",...(step==="revenue" ? {id:"finish-setup"} : {href:setupLink(setupSteps[index+1])}),
      ...(step==="sources" && {id:"continue-sources","data-push-key":settings.push.key})})
    : renderButton({label,variant:"primary",isDisabled:true,...(step==="sources" && {id:"continue-sources","data-push-key":settings.push.key})});
  const skip=renderButton({label:"Skip",id:"skip-setup",variant:"secondary",
    ...{"data-setup-step":step,"data-setup-next":step==="revenue" ? "" : setupLink(setupSteps[index+1])}});
  const content=step==="sources" ? setupSources(settings) : step==="insurer" ? setupInsurers(settings,privateLinks) : setupRevenue(settings,privateLinks);
  return `<main class="app receipt-app setup-app">
<header class="receipt-header">${salusBrand}<div class="receipt-header-actions">${back ? `<a href="${back}">Back</a>` : ""}${salusSignOut}</div></header>
<section class="receipt-panel">
<p class="meta">Step ${index+1} of ${setupSteps.length}</p><h1>${title}</h1>
${content}
<footer class="receipt-actions">${next}${skip}</footer>
<p class="meta" id="setup-status" role="status"></p>
</section></main>`;
}

type ConnectionSettings=ReturnType<typeof getConnections>;
function photosSetup(photos:ConnectionSettings["photos"]) {
  return `<section id="photos-setup" aria-label="Apple Photos setup" hidden>
<p>The Shortcut checks your 40 most recent photos and screenshots on your iPhone. It sends likely medical receipts to Salus for verification. Confirmed receipts appear in History for review.</p>
<p id="photos-message" class="meta" role="status"></p>
<div class="receipt-actions">
${renderButton({label:photos.connected?"Replace Shortcut token":"Create Shortcut token",id:"photos-connect",size:"md",isDisabled:!photos.enabled})}
${renderButton({label:"Disconnect Apple Photos",id:"photos-disconnect",size:"md",hidden:!photos.connected})}
</div>
<div id="photos-install" hidden>
<label>Shortcut token<input id="photos-token" type="text" readonly autocomplete="off" spellcheck="false"></label>
<div class="receipt-actions">
${renderButton({label:"Copy token",id:"photos-copy",size:"md"})}
${renderButton({label:"Download Shortcut",href:"/inbox/shortcuts/salus-photos.shortcut",size:"md"})}
</div>
<p>On your iPhone, open the downloaded file in Shortcuts and paste the token when asked. Run Salus Photos once to allow Photos and Salus access.</p>
<p>In Shortcuts, add a Time of Day automation, choose Salus Photos and select Run Immediately for a daily scan. <a href="https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios">Apple’s automation guide</a></p>
</div></section>`;
}

function setupSources(settings:ConnectionSettings) {
  const names={gmail:"Gmail",calendar:"Google Calendar"} as const;
  const rows=(["gmail","calendar"] as const).map(source=>{
    const connection=settings.google[source];
    const unavailable=source==="gmail" && settings.google.gmail.pilotOnly
      ? "Limited pilot pending Google verification" : "Temporarily unavailable";
    const status=!connection.enabled ? unavailable : connection.status==="connected" ? "Connected"
      : connection.status==="reconnect" ? "Reconnect needed" : "";
    const control=connection.enabled && connection.status!=="connected"
      ? renderButton({label:(connection.status==="reconnect" ? "Reconnect " : "Connect ")+names[source],
        href:"/inbox/google/start?source="+source,size:"md"}) : "";
    return `<li class="setup-row"><img src="/inbox/connector-icons/${source}.svg" width="24" height="24" alt="">
<strong>${names[source]}</strong>${control || `<span class="meta">${status}</span>`}</li>`;
  }).join("");
  return `<ul class="setup-rows">${rows}
<li class="setup-row"><span class="setup-icon setup-icon-photos" aria-hidden="true">${photosIcon}</span>
<span><strong>Apple Photos</strong><small class="meta" id="photos-status">${settings.photos.connected ? "Shortcut token ready" : "Optional"}</small></span>
${renderButton({label:"Set up Photos",id:"photos-open",size:"md","aria-expanded":false,"aria-controls":"photos-setup"})}
${photosSetup(settings.photos)}
</li>
<li class="setup-row"><span class="setup-icon setup-icon-wallet" aria-hidden="true">${walletIcon}</span>
<span><strong>Apple Wallet</strong><small class="meta" id="wallet-status" role="status">${settings.wallet?.verified ? "Connected" : settings.wallet ? "Waiting for your Shortcut" : "Optional"}</small></span>
${renderButton({label:"Set up iPhone Shortcut",id:"wallet-connect",size:"md"})}
</li></ul>
<p id="google-outcome" role="status" class="meta" hidden></p>
${settings.setup.complete && Object.values(settings.google).some(connection=>connection.status==="connected")
    ? '<button type="button" class="secondary" id="google-disconnect">Disconnect Gmail and Calendar</button>' : ""}
${renderButton({label:"Disconnect Apple Wallet",id:"wallet-disconnect",hidden:!settings.wallet})}
<div id="wallet-details" hidden>
<label>Authorization header<input id="wallet-token" type="text" readonly></label>
<p>In Shortcuts, add a Transaction automation and choose your card. Use Get Contents of URL to send a POST to <code>${publicOrigin}/inbox/api?action=signal</code>.</p>
<p>Add the Authorization header above. Send <code>source</code> as <code>apple-wallet</code>, <code>provider</code> as the merchant, a unique <code>externalId</code> and an ISO 8601 <code>occurredAt</code>. The optional <code>amount</code> is in cents.</p>
<p>Append <code>&amp;test=1</code> to try the Shortcut without creating a receipt reminder.</p>
</div>`;
}

function setupInsurers(settings:ConnectionSettings,privateLinks:boolean) {
  const providers=insurerIds.filter(id=>id!=="other").map(id=>{
    const portal=insurerPortal(id,privateLinks);
    const selected=settings.insurer===id;
    const href=portal.href+(privateLinks ? "&setup=1" : "");
    const label=portal.saved ? "Open" : privateLinks ? "Connect" : "Select";
    return `<li class="setup-row"><img src="/inbox/connector-icons/insurer.svg" width="24" height="24" alt="">
<span><strong>${insurers[id].name}</strong>${selected ? `<small class="meta">${privateLinks ? portal.saved ? "Session saved" : "Sign in and save your session" : "Selected"}</small>` : ""}</span>
${renderButton({label,href,size:"md","aria-label":label+" "+insurers[id].name,
  ...{"data-insurer-connect":id,"data-select-only":privateLinks?"false":"true"}})}</li>`;
  }).join("");
  return `<ul class="setup-rows">${providers}</ul>
<p id="insurer-status" class="meta" role="status"></p>`;
}

function setupRevenue(settings:ConnectionSettings,privateLinks:boolean) {
  const control=privateLinks
    ? renderButton({label:settings.revenueSaved?"Open myAccount":"Connect myAccount",href:"/inbox/private-browser?provider=revenue&open=1&setup=1",size:"md"})
    : renderButton({label:"Open myAccount",href:revenuePortal,target:"_blank",rel:"noopener noreferrer",size:"md"});
  return `<ul class="setup-rows"><li class="setup-row"><img src="${revenueIcon}" width="24" height="24" alt="">
<strong>Revenue myAccount</strong>${control}</li></ul>
<p class="meta">${settings.revenueSaved ? "Session saved." : privateLinks ?
    "Sign in to myAccount, then choose Save and close." : "You can open myAccount directly."}</p>`;
}

export function connectionsPage(admin: boolean, onboarding: boolean, requested: string | null, manage=false) {
  const privateLinks=browserAvailable(accountId());
  if (!manage || !admin || onboarding) return setupPage(requested,privateLinks);
  return `<main class="app salus-shell"><header class="topbar">${salusBrand}<nav class="top-links">${onboarding ? "" : '<a href="/inbox">Inbox</a>'}<a href="#provider-portals">Provider portals</a><a href="/inbox/privacy">Privacy</a><a href="/inbox/signout">Sign out</a></nav></header>
<section class="intro"><h1>${onboarding ? "Set up connections" : "Connections"}</h1></section>
${connectorButtons(privateLinks)}
${onboarding ? `<section class="detail connection-card" id="onboarding" aria-labelledby="onboarding-title"><h2 id="onboarding-title">Before you open the inbox</h2><ul class="setup-checklist"><li><a href="#insurer-connection">Choose your health insurer</a><span id="setup-insurer">Checking…</span></li><li><span>Connect <a href="#google-connection">Google Calendar</a> or <a href="#wallet-connection">Apple Pay</a></span><span id="setup-source">Checking…</span></li></ul><div class="actions"><button class="primary" id="finish-setup" type="button" disabled>Continue to inbox</button><button class="secondary" id="refresh-setup" type="button">Check connections</button></div><p id="setup-status" role="status" class="meta"></p></section>` : ""}
<section class="detail connection-card" id="insurer-connection"><h2>Health insurer</h2><form id="insurer-form" class="form"><label>Your insurer<select name="insurer" required><option value="" disabled selected>Choose your insurer</option>${insurerIds.map(id => `<option value="${id}">${insurers[id].name}</option>`).join("")}</select></label><button class="primary">Save insurer</button><p role="status" class="meta"></p></form></section>
${portalSection(false,privateLinks)}
${photosSetup(photoConnection())}
<section class="detail connection-card" id="wallet-connection"><h2>Apple Pay</h2><p id="wallet-status" class="meta" role="status">Checking setup status…</p><p>Valetodo recognises common healthcare merchants. Pharmacy purchases appear in the inbox for review without a device alert.</p><div class="actions"><button type="button" id="wallet-connect" class="primary">Set up iPhone Shortcut</button><button type="button" id="wallet-disconnect" class="secondary" hidden>Disconnect Apple Pay</button></div><div id="wallet-details" hidden><p>Copy this token into Shortcuts. Creating a new one replaces the previous token.</p><label>Authorization header<input id="wallet-token" type="text" readonly></label><p>In Shortcuts, add a <strong>Transaction</strong> automation for your card and set it to <strong>Run Immediately</strong>. In <strong>Get Contents of URL</strong>, choose POST with JSON and use this URL and the Authorization header above.</p><code>${publicOrigin}/inbox/api?action=signal</code><ul><li>source: apple-wallet</li><li>externalId: a UUID generated once per transaction</li><li>provider: the transaction merchant</li><li>occurredAt: transaction time in ISO 8601</li><li>amount: optional amount in euro cents</li></ul><p>To test without a purchase, run a request with <code>provider</code> set to <code>Test Pharmacy</code>, a current timestamp and <code>&amp;test=1</code> at the end of the URL. Then check your connection status. Use the URL above for real transactions. <a href="https://support.apple.com/en-ie/guide/shortcuts/apd65c67538a/ios">Apple’s setup guide</a></p></div></section>
<section class="detail connection-card"><h2>Receipt notifications</h2><p>Enable device alerts for automatic reminders. On iPhone, add Valetodo to your Home Screen from Safari and open it there.</p><button id="push-enable" class="primary">Enable on this device</button> <button id="push-disable" class="secondary">Disable on this device</button><p id="push-status" role="status" class="meta"></p></section>
<section class="detail connection-card"><h2>Revolut</h2><p>The direct bank feed is pending. Use the Apple Pay Shortcut for payments made with your Revolut card in Apple Wallet.</p></section>
${admin ? '<section class="detail connection-card"><h2>Invite a user</h2><form id="invite-form" class="form"><label>Email<input name="email" type="email" required></label><button class="primary">Allow sign-in for 24 hours</button><p role="status" class="meta"></p></form></section>' : ""}
</main>`;
}
