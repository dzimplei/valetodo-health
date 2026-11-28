const status = document.querySelector("#device-notification-status");
const enable = document.querySelector("#device-notification-enable");
const disable = document.querySelector("#device-notification-disable");
const test = document.querySelector("#device-notification-test");
const key = document.querySelector("[data-notification-key]").dataset.notificationKey;
const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const worker = supported ? register() : Promise.resolve(null);

async function register() {
  try {
    const registration = await navigator.serviceWorker.register("/inbox/sw.js", {scope:"/inbox/"});
    if (registration.active) return registration;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => setTimeout(() => resolve(null), 8000)),
    ]);
  } catch {
    return null;
  }
}

async function send(type, fields = {}) {
  const response = await fetch("/inbox/connections/data", {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({type,...fields}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not update notifications.");
  return result;
}

async function refresh(message) {
  if (!supported) {
    status.textContent = "Push is unavailable here. On iPhone, open Salus from your Home Screen.";
    return;
  }
  const registration = await worker;
  if (!registration) {
    status.textContent = "Couldn’t start notifications. Reload to try again.";
    return;
  }
  const subscription = await registration.pushManager.getSubscription();
  const active = subscription && (await send("push-device", {endpoint:subscription.endpoint})).enabled;
  enable.hidden = Boolean(active) || Notification.permission === "denied";
  disable.hidden = !active;
  test.hidden = !active;
  status.textContent = message || (active ? "Notifications are on for this device." : Notification.permission === "denied"
    ? "Notifications are blocked in your browser settings." : "Notifications are off for this device.");
}

function bind(control, action) {
  control.addEventListener("click", async () => {
    for (const button of [enable,disable,test]) button.disabled = true;
    try { await refresh(await action()); }
    catch (problem) { await refresh(problem.message).catch(() => { status.textContent = problem.message; }); }
    finally { for (const button of [enable,disable,test]) button.disabled = false; }
  });
}

bind(enable, async () => {
  if (await Notification.requestPermission() !== "granted") throw new Error("Notifications were not allowed on this device.");
  const registration = await worker;
  if (!registration) throw new Error("Couldn’t start notifications.");
  const applicationServerKey = Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(key.length/4)*4,"=")), byte => byte.charCodeAt(0));
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  try { await send("push-subscribe", {subscription:subscription.toJSON()}); }
  catch (problem) { if (!existing) await subscription.unsubscribe(); throw problem; }
});

async function withDevice(action) {
  const registration = await worker;
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription || !(await send("push-device",{endpoint:subscription.endpoint})).enabled) {
    throw new Error("Enable notifications on this device first.");
  }
  return action(subscription);
}

bind(test, () => withDevice(async subscription => {
  await send("push-test", {endpoint:subscription.endpoint});
  return "Test notification sent.";
}));

bind(disable, () => withDevice(async subscription => {
  await send("push-unsubscribe", {endpoint:subscription.endpoint});
  await subscription.unsubscribe();
}));

refresh().catch(problem => { status.textContent = problem.message; });
