import { pushSupported, registerPushWorker, pushRequest, subscribeDevice } from "./device-push.js";

const insurer = document.querySelector("#insurer-form");
const walletStatus = document.querySelector("#wallet-status");
const photosStatus = document.querySelector("#photos-status");
const photosMessage = document.querySelector("#photos-message");
const pushStatus = document.querySelector("#push-status");
const googleOutcome = document.querySelector("#google-outcome");
const googleDisconnect = document.querySelector("#google-disconnect");
const setupStatus = document.querySelector("#setup-status");
const googleLinks = document.querySelectorAll("[data-google]");
const insurerTile = document.querySelector("#insurer-tile");
const setupPage = document.querySelector(".setup-app");
const nextSources = document.querySelector("#continue-sources");
const setupReturnKey="valetodo-setup-return";
let publicKey = "";

function pendingDestination() {
  const query=new URLSearchParams(location.search);
  const stage=query.get("next");
  const visit=query.get("visit");
  if (stage==="history" || stage==="notifications" || stage==="insurance") return "/inbox/"+stage;
  if (stage==="receipt" && !visit) return "/inbox/receipt";
  return ["receipt","claim","tax-claim"].includes(stage) && /^[0-9a-f-]{36}$/i.test(visit ?? "") ?
    `/inbox/${stage}?visit=${visit}` : "";
}
let returnTo=pendingDestination();
try {
  if (returnTo) sessionStorage.setItem(setupReturnKey,returnTo);
  else returnTo=sessionStorage.getItem(setupReturnKey) ?? "";
} catch {}

function showGoogle(message, canDisconnect = false) {
  if (googleOutcome) {
    googleOutcome.hidden = !message;
    googleOutcome.textContent = message;
  }
  if (googleDisconnect && googleLinks.length) googleDisconnect.hidden = !canDisconnect;
}

async function send(type, fields={}) {
  const response = await fetch("/inbox/connections/data", {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({type,...fields}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function refreshSettings() {
  const response = await fetch("/inbox/connections/data");
  if (!response.ok) throw new Error("Could not load connections.");
  const settings = await response.json();
  if (document.querySelector("#onboarding")) {
    document.querySelector("#setup-insurer").textContent = settings.setup.insurer ? "Saved" : "Required";
    document.querySelector("#setup-source").textContent = settings.setup.source ? "Connected" : "Required";
    const finish=document.querySelector("#finish-setup");
    if (finish) finish.disabled = !settings.setup.complete && (!settings.setup.insurer || !settings.setup.source || !settings.setup.revenue);
  }
  if (settings.insurer && insurer) insurer.elements.insurer.value = settings.insurer;
  for (const status of document.querySelectorAll("[data-insurer-selected]")) status.hidden=status.dataset.insurerSelected!==settings.insurer;
  const walletDisconnect=document.querySelector("#wallet-disconnect");
  if (walletDisconnect) walletDisconnect.hidden = !settings.wallet;
  const walletConnect=document.querySelector("#wallet-connect");
  if (walletConnect && !setupPage) walletConnect.textContent = settings.wallet ? "Replace Shortcut token" : "Set up iPhone Shortcut";
  if (walletStatus) walletStatus.textContent = settings.wallet
    ? settings.wallet.verified ? "Connected" : "Waiting for your Shortcut"
    : setupPage ? "Optional" : "Apple Pay is available through Shortcuts.";
  const photosConnect=document.querySelector("#photos-connect");
  const photosDisconnect=document.querySelector("#photos-disconnect");
  if (photosConnect) photosConnect.textContent=settings.photos.connected ? "Replace Shortcut token" : "Create Shortcut token";
  if (photosDisconnect) photosDisconnect.hidden=!settings.photos.connected;
  if (photosStatus) photosStatus.textContent=!settings.photos.enabled ? "Temporarily unavailable" :
    !settings.photos.connected ? "Optional" : settings.photos.lastChecked ? "Connected" : "Shortcut token ready";
  if (nextSources instanceof HTMLButtonElement) nextSources.disabled=!settings.setup.source;
  for (const link of googleLinks) {
    const name = link.title;
    const status = settings.google[link.dataset.google];
    link.dataset.state = status.enabled ? status.status : "unavailable";
    link.setAttribute("aria-label", status.status==="connected" && status.enabled ? name+" connected"
      : (status.status==="reconnect" ? "Reconnect " : "Connect ")+name);
  }
  publicKey = settings.push.key;
  if (pushStatus) pushStatus.textContent = settings.push.devices ? "Device notifications enabled." : "Device notifications are off.";
  if (insurerTile && settings.insurerPortal) {
    const {href,label,external,saved}=settings.insurerPortal;
    insurerTile.setAttribute("href",href);
    insurerTile.title=label;
    insurerTile.setAttribute("aria-label",label);
    insurerTile.dataset.state=saved ? "connected" : "ready";
    if (external) {
      insurerTile.target="_blank";
      insurerTile.rel="noopener noreferrer";
    } else {
      insurerTile.removeAttribute("target");
      insurerTile.removeAttribute("rel");
    }
  }
  return settings;
}

for (const link of googleLinks) {
  link.addEventListener("click", event=>{
    if (link.dataset.state==="unavailable") {
      event.preventDefault();
      showGoogle(link.dataset.google==="gmail" ? "Gmail is awaiting Google verification." : "Google Calendar is unavailable for this account.");
    } else if (link.dataset.state==="connected") {
      event.preventDefault();
      showGoogle(link.title+" is connected.", true);
    }
  });
}

refreshSettings().catch(error=>showGoogle(error.message));
if (nextSources && pushSupported && Notification.permission==="default") {
  const worker=registerPushWorker();
  nextSources.addEventListener("click",async event=>{
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (nextSources.getAttribute("aria-disabled")==="true") return;
    nextSources.setAttribute("aria-disabled","true");
    try {
      if (await Notification.requestPermission()==="granted") {
        await subscribeDevice(await worker,nextSources.dataset.pushKey);
      }
    } catch { /* Notifications can also be enabled from their tab. */ }
    finally {
      nextSources.removeAttribute("aria-disabled");
      location.assign(nextSources.href || "/inbox/connections?step=insurer");
    }
  });
} else if (nextSources instanceof HTMLButtonElement) {
  nextSources.addEventListener("click",()=>location.assign("/inbox/connections?step=insurer"));
}
const outcome = new URLSearchParams(location.search).get("google");
if (outcome && googleOutcome) {
  if (outcome!=="connected") showGoogle("Google could not connect. Try again.");
  const current=new URL(location.href);
  current.searchParams.delete("google");
  history.replaceState(null,"",current);
}

function button(selector, status, action) {
  document.querySelector(selector)?.addEventListener("click", async event=>{
    const control = event.currentTarget;
    control.disabled = true;
    try { await action(control); }
    catch (error) { if (status) status.textContent = error.message; }
    finally { control.disabled = false; }
  });
}

insurer?.addEventListener("submit", async event=>{
  event.preventDefault();
  const status = insurer.querySelector('[role="status"]');
  try {
    await send("insurer",{insurer:insurer.elements.insurer.value});
    await refreshSettings();
    status.textContent = "Insurer saved.";
  } catch (error) { status.textContent = error.message; }
});

const insurerStatus=document.querySelector("#insurer-status");
for (const link of document.querySelectorAll("[data-insurer-connect]")) {
  link.addEventListener("click",async event=>{
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.getAttribute("aria-disabled")==="true") return;
    link.setAttribute("aria-disabled","true");
    try {
      await send("insurer",{insurer:link.dataset.insurerConnect});
      if (link.dataset.selectOnly==="true") location.reload();
      else location.assign(link.href);
    } catch (error) {
      insurerStatus.textContent=error.message;
      link.removeAttribute("aria-disabled");
    }
  });
}

async function finishSetup() {
  await send("finish-setup");
  try { sessionStorage.removeItem(setupReturnKey); } catch {}
  const safe=/^\/inbox\/(?:(?:receipt|claim|tax-claim)\?visit=[0-9a-f-]{36}|receipt|history|notifications|insurance)$/i.test(returnTo);
  location.assign(safe ? returnTo : "/inbox");
}
button("#finish-setup",setupStatus,finishSetup);
button("#skip-setup",setupStatus,async control=>{
  await send("skip-setup",{step:control.dataset.setupStep});
  if (control.dataset.setupNext) location.assign(control.dataset.setupNext);
  else await finishSetup();
});
button("#refresh-setup",setupStatus,async()=>{
  const {setup} = await refreshSettings();
  setupStatus.textContent = setup.insurer && setup.source ? "Ready to open your inbox." : "Finish the items marked Required.";
});
button("#wallet-connect",walletStatus,async()=>{
  const {token} = await send("apple-wallet");
  document.querySelector("#wallet-token").value = "Bearer "+token;
  document.querySelector("#wallet-details").hidden = false;
  await refreshSettings();
});
button("#wallet-disconnect",walletStatus,async()=>{
  await send("disconnect-wallet");
  document.querySelector("#wallet-token").value = "";
  document.querySelector("#wallet-details").hidden = true;
  await refreshSettings();
});
document.querySelector("#photos-open")?.addEventListener("click",event=>{
  const setup=document.querySelector("#photos-setup");
  setup.hidden=!setup.hidden;
  event.currentTarget.setAttribute("aria-expanded",String(!setup.hidden));
});
button("#photos-connect",photosMessage,async()=>{
  const {token}=await send("apple-photos");
  document.querySelector("#photos-token").value=token;
  document.querySelector("#photos-install").hidden=false;
  photosMessage.textContent="Copy this token before leaving the page.";
  await refreshSettings();
});
button("#photos-copy",photosMessage,async()=>{
  const input=document.querySelector("#photos-token");
  try {
    await navigator.clipboard.writeText(input.value);
    photosMessage.textContent="Token copied.";
  } catch {
    input.select();
    photosMessage.textContent="The token is selected. Copy it to paste into Shortcuts.";
  }
});
button("#photos-disconnect",photosMessage,async()=>{
  await send("disconnect-photos");
  document.querySelector("#photos-token").value="";
  document.querySelector("#photos-install").hidden=true;
  photosMessage.textContent="Apple Photos disconnected.";
  await refreshSettings();
});
button("#google-disconnect",googleOutcome,async()=>{
  await send("disconnect-google");
  location.reload();
});

const invite = document.querySelector("#invite-form");
invite?.addEventListener("submit",async event=>{
  event.preventDefault();
  const status = invite.querySelector('[role="status"]');
  try {
    await send("invite",{email:invite.elements.email.value});
    status.textContent = "They can request a sign-in code with this address for the next 24 hours.";
  } catch (error) { status.textContent = error.message; }
});

const registration = pushStatus ? registerPushWorker() : null;
button("#push-enable",pushStatus,async()=>{
  if (!pushSupported || !registration) throw new Error("On iPhone, open Salus from your Home Screen.");
  if (!publicKey) throw new Error("Still loading device settings. Try again.");
  if (await Notification.requestPermission()!=="granted") throw new Error("Notifications were not allowed on this device.");
  await subscribeDevice(await registration,publicKey);
  pushStatus.textContent = "Receipt notifications enabled on this device.";
});
button("#push-disable",pushStatus,async()=>{
  const worker = await registration;
  const device = await worker?.pushManager.getSubscription();
  if (device) {
    await pushRequest("push-unsubscribe",{endpoint:device.endpoint});
    await device.unsubscribe();
  }
  pushStatus.textContent = "Receipt notifications disabled on this device.";
});
