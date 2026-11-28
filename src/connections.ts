import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { env, tenantPath, accountId, privateJson, savePrivateJson } from "./storage";
import { issueGrant, grantExists, revokeGrant } from "./auth";
import { googleStatus } from "./google";
import { pushStatus } from "./notifications";
import { insurerIds, insurers, revenueIcon, revenuePortal, type Insurer } from "./insurers";
import { browserAvailable, hasSavedProviderSession } from "./provider-browser";
import { salusBrand } from "./salus-html";
import { publicOrigin } from "./origin";
import { nativeCopilotStatus } from "./copilot-session";

type Profile = { insurer?: Insurer; wallet?: { verified?: boolean }; setupComplete?: boolean };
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
  const source=Boolean(wallet?.verified || google.calendar.enabled && google.calendar.status==="connected" ||
    google.gmail.enabled && google.gmail.status==="connected");
  const setup={insurer:Boolean(profile.insurer),source,complete:profile.setupComplete===true};
  return {push:pushStatus(),google,insurer:profile.insurer ?? null,wallet,setup,
    insurerPortal:insurerPortal(profile.insurer,browserAvailable(accountId()))};
}
export const setupComplete = () => read().setupComplete===true;
export function finishSetup() {
  if (setupComplete()) return true;
  const {setup}=getConnections();
  if (!setup.insurer || !setup.source) return false;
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

export function portalsPage(privateLinks = false) {
  return `<main class="app salus-shell salus-narrow"><header class="topbar">${salusBrand}<a href="/inbox/connections">Connections</a></header>${portalSection(true,privateLinks)}${privateLinks ? '<p><a class="secondary flow-button" href="/inbox/claim-demo">Try test claim</a></p>' : ""}</main>`;
}

function insurerOptions(privateLinks:boolean) {
  const selected=read().insurer;
  return `<div class="salus-insurers">${(["vhi","laya","irish-life-health"] as const).map(id=>{
    const item=insurerPortal(id,privateLinks);
    return `<div class="salus-provider"><span class="salus-provider-icon"><img src="/inbox/connector-icons/insurer.svg" alt="" width="21" height="21"></span><div><strong>${insurers[id].name}</strong><span data-insurer-selected="${id}"${selected===id?"":" hidden"}>Selected for claims</span></div><a class="${item.saved?"secondary":"primary"} flow-button" data-insurer-connect="${id}" href="${item.href.replace("&","&amp;")}"${item.external?' target="_blank" rel="noopener noreferrer"':""} aria-label="${item.saved?"Open saved session for":"Connect"} ${insurers[id].name}">${item.saved?"Open":"Connect"}</a></div>`;
  }).join("")}<p id="insurer-status" class="meta" role="status"></p></div>`;
}

function simpleConnections(onboarding:boolean,privateLinks:boolean) {
  const copilot=nativeCopilotStatus();
  return `<main class="app salus-shell salus-narrow flow-connections" data-connection-flow>
<header class="topbar">${salusBrand}${onboarding?'<a href="/inbox/connections?manage=1">Manage</a>':'<nav class="top-links"><a href="/inbox">Receipts</a><a href="/inbox/signout">Sign out</a></nav>'}</header>
<div class="salus-intro"><h1 id="connections-heading">Connections</h1></div>
<section class="detail flow-card salus-connection-card"><h2>Accounts and payments</h2>
${connectorButtons(privateLinks,true,false)}
<div class="flow-connection-status" id="onboarding"><span>Health insurer <strong id="setup-insurer">Required</strong></span><span>Appointment or payment source <strong id="setup-source">Required</strong></span></div>
${onboarding?'<button class="primary" id="finish-setup" type="button" disabled hidden>Continue to inbox</button><p id="setup-status" role="status" class="meta"></p>':""}</section>
<section class="detail flow-card salus-connection-card" id="insurer-connection"><h2>Health insurers</h2>${insurerOptions(privateLinks)}</section>
<section class="detail flow-card salus-connection-card" id="wallet-connection" data-connection-panel hidden><h2>iPhone Shortcut</h2><p class="meta" id="wallet-status">Choose your card in Shortcuts, then verify the connection.</p>
<ul class="flow-connector-list"><li>Choose your card</li><li>Use the Transaction trigger</li><li>Enable Valetodo notifications</li></ul>
<button type="button" id="wallet-connect" class="primary">Set up iPhone Shortcut</button><div id="wallet-details" hidden><label>Authorization header<input id="wallet-token" type="text" readonly></label><p class="meta">Send a POST with JSON to <code>${publicOrigin}/inbox/api?action=signal</code>.</p><p class="meta">Use source <code>apple-wallet</code>, the merchant as <code>provider</code>, a unique <code>externalId</code>, the <code>occurredAt</code> timestamp and the optional <code>amount</code> in cents. Add <code>&amp;test=1</code> to verify the connection.</p></div>
</section>
<section class="detail flow-card salus-connection-card"><h2>Receipt reminders</h2><button id="push-enable" class="secondary" type="button" hidden>Enable notifications</button><p id="push-status" role="status" class="meta"></p></section>
${copilot.enabled ? `<section class="detail flow-card salus-connection-card" id="copilot-connection"><h2>GitHub Copilot</h2>
<form id="copilot-form" class="form"><label>GitHub token<input name="token" type="password" autocomplete="off" maxlength="270" required></label>
<p class="meta">Use a fine-grained token from your personal GitHub account with Copilot Requests permission.</p>
<button class="primary" type="submit">${copilot.connected ? "Replace Copilot connection" : "Connect Copilot"}</button>
${copilot.connected ? '<button id="copilot-disconnect" class="secondary" type="button">Disconnect</button>' : ""}<p class="meta" role="status">${copilot.connected ? "Connected" : ""}</p></form></section>` : ""}
${onboarding?'<a class="secondary flow-button salus-test-link" href="/inbox/test-setup">Skip and load test setup</a>':""}
${onboarding&&privateLinks?'<a class="secondary flow-button salus-test-link" href="/inbox/claim-demo">Try test claim</a>':""}
</main>`;
}

export function connectionsPage(admin: boolean, onboarding: boolean, manage=false) {
  const privateLinks=browserAvailable(accountId());
  if (!manage) return simpleConnections(onboarding,privateLinks);
  return `<main class="app salus-shell"><header class="topbar">${salusBrand}<nav class="top-links">${onboarding ? "" : '<a href="/inbox">Inbox</a>'}<a href="#provider-portals">Provider portals</a><a href="/inbox/privacy">Privacy</a><a href="/inbox/signout">Sign out</a></nav></header>
<section class="intro"><h1>${onboarding ? "Set up connections" : "Connections"}</h1></section>
${connectorButtons(privateLinks)}
${onboarding ? `<section class="detail connection-card" id="onboarding" aria-labelledby="onboarding-title"><h2 id="onboarding-title">Before you open the inbox</h2><ul class="setup-checklist"><li><a href="#insurer-connection">Choose your health insurer</a><span id="setup-insurer">Checking…</span></li><li><span>Connect <a href="#google-connection">Google Calendar</a> or <a href="#wallet-connection">Apple Pay</a></span><span id="setup-source">Checking…</span></li></ul><div class="actions"><button class="primary" id="finish-setup" type="button" disabled>Continue to inbox</button><button class="secondary" id="refresh-setup" type="button">Check connections</button></div><p id="setup-status" role="status" class="meta"></p></section>` : ""}
<section class="detail connection-card" id="insurer-connection"><h2>Health insurer</h2><form id="insurer-form" class="form"><label>Your insurer<select name="insurer" required><option value="" disabled selected>Choose your insurer</option>${insurerIds.map(id => `<option value="${id}">${insurers[id].name}</option>`).join("")}</select></label><button class="primary">Save insurer</button><p role="status" class="meta"></p></form></section>
${portalSection(false,privateLinks)}
<section class="detail connection-card" id="wallet-connection"><h2>Apple Pay</h2><p id="wallet-status" class="meta" role="status">Checking setup status…</p><p>Valetodo recognises common healthcare merchants. Pharmacy purchases appear in the inbox for review without a device alert.</p><div class="actions"><button type="button" id="wallet-connect" class="primary">Set up iPhone Shortcut</button><button type="button" id="wallet-disconnect" class="secondary" hidden>Disconnect Apple Pay</button></div><div id="wallet-details" hidden><p>Copy this token into Shortcuts. Creating a new one replaces the previous token.</p><label>Authorization header<input id="wallet-token" type="text" readonly></label><p>In Shortcuts, add a <strong>Transaction</strong> automation for your card and set it to <strong>Run Immediately</strong>. In <strong>Get Contents of URL</strong>, choose POST with JSON and use this URL and the Authorization header above.</p><code>${publicOrigin}/inbox/api?action=signal</code><ul><li>source: apple-wallet</li><li>externalId: a UUID generated once per transaction</li><li>provider: the transaction merchant</li><li>occurredAt: transaction time in ISO 8601</li><li>amount: optional amount in euro cents</li></ul><p>To test without a purchase, run a request with <code>provider</code> set to <code>Test Pharmacy</code>, a current timestamp and <code>&amp;test=1</code> at the end of the URL. Then check your connection status. Use the URL above for real transactions. <a href="https://support.apple.com/en-ie/guide/shortcuts/apd65c67538a/ios">Apple’s setup guide</a></p></div></section>
<section class="detail connection-card"><h2>Receipt notifications</h2><p>Enable device alerts for automatic reminders. On iPhone, add Valetodo to your Home Screen from Safari and open it there.</p><button id="push-enable" class="primary">Enable on this device</button> <button id="push-disable" class="secondary">Disable on this device</button><p id="push-status" role="status" class="meta"></p></section>
<section class="detail connection-card"><h2>Revolut</h2><p>The direct bank feed is pending. Use the Apple Pay Shortcut for payments made with your Revolut card in Apple Wallet.</p></section>
${admin ? '<section class="detail connection-card"><h2>Invite a user</h2><form id="invite-form" class="form"><label>Email<input name="email" type="email" required></label><button class="primary">Allow sign-in for 24 hours</button><p role="status" class="meta"></p></form></section>' : ""}
</main>`;
}
