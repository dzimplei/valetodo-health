import { pushSupported, registerPushWorker, pushRequest, subscribeDevice } from "./device-push.js";

const status = document.querySelector("#device-notification-status");
const enable = document.querySelector("#device-notification-enable");
const disable = document.querySelector("#device-notification-disable");
const test = document.querySelector("#device-notification-test");
const key = document.querySelector("[data-notification-key]").dataset.notificationKey;
const worker = registerPushWorker();

async function refresh(message) {
  if (!pushSupported) {
    status.textContent = "Push is unavailable here. On iPhone, open Salus from your Home Screen.";
    return;
  }
  const registration = await worker;
  if (!registration) {
    status.textContent = "Couldn’t start notifications. Reload to try again.";
    return;
  }
  const subscription = await registration.pushManager.getSubscription();
  const active = subscription && (await pushRequest("push-device", {endpoint:subscription.endpoint})).enabled;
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
  await subscribeDevice(await worker, key);
});

async function withDevice(action) {
  const registration = await worker;
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription || !(await pushRequest("push-device",{endpoint:subscription.endpoint})).enabled) {
    throw new Error("Enable notifications on this device first.");
  }
  return action(subscription);
}

bind(test, () => withDevice(async subscription => {
  await pushRequest("push-test", {endpoint:subscription.endpoint});
  return "Test notification sent.";
}));

bind(disable, () => withDevice(async subscription => {
  await pushRequest("push-unsubscribe", {endpoint:subscription.endpoint});
  await subscription.unsubscribe();
}));

refresh().catch(problem => { status.textContent = problem.message; });
