const insurer = document.querySelector("#insurer-form");
const walletStatus = document.querySelector("#wallet-status");
const pushStatus = document.querySelector("#push-status");
const googleOutcome = document.querySelector("#google-outcome");
const googleDisconnect = document.querySelector("#google-disconnect");
const setupStatus = document.querySelector("#setup-status");
const googleLinks = document.querySelectorAll("[data-google]");
const insurerTile = document.querySelector("#insurer-tile");
const setupPage = document.querySelector(".setup-app");
const setupReturnKey="valetodo-setup-return";
let publicKey = "";

function pendingDestination() {
  const query=new URLSearchParams(location.search);
  const stage=query.get("next");
  const visit=query.get("visit");
  if (stage==="history" || stage==="notifications") return "/inbox/"+stage;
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
  const safe=/^\/inbox\/(?:(?:receipt|claim|tax-claim)\?visit=[0-9a-f-]{36}|receipt|history|notifications)$/i.test(returnTo);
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

const decodeKey=value=>Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(value.length/4)*4,"=")),x=>x.charCodeAt(0));
let registration = null;
if (pushStatus && "serviceWorker" in navigator) registration = navigator.serviceWorker.register("/inbox/sw.js",{scope:"/inbox/"}).then(()=>navigator.serviceWorker.ready).catch(()=>null);
button("#push-enable",pushStatus,async()=>{
  if (!("PushManager" in window) || !("Notification" in window) || !registration) throw new Error("On iPhone, add Valetodo to your Home Screen and open it there.");
  if (!publicKey) throw new Error("Still loading device settings. Try again.");
  if (await Notification.requestPermission()!=="granted") throw new Error("Notifications were not allowed on this device.");
  const worker = await registration;
  if (!worker) throw new Error("Could not start device reminders.");
  const existing = await worker.pushManager.getSubscription();
  const device = existing || await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(publicKey)});
  try { await send("push-subscribe",{subscription:device.toJSON()}); }
  catch (error) { if (!existing) await device.unsubscribe(); throw error; }
  pushStatus.textContent = "Receipt notifications enabled on this device.";
});
button("#push-disable",pushStatus,async()=>{
  const worker = await registration;
  const device = await worker?.pushManager.getSubscription();
  if (device) {
    await send("push-unsubscribe",{endpoint:device.endpoint});
    await device.unsubscribe();
  }
  pushStatus.textContent = "Receipt notifications disabled on this device.";
});
