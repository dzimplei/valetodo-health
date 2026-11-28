export const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function registerPushWorker() {
  if (!pushSupported) return null;
  let timeout;
  try {
    const registration = await navigator.serviceWorker.register("/inbox/sw.js", {scope:"/inbox/"});
    if (registration.active) return registration;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 8000); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function pushRequest(type, fields = {}) {
  const response = await fetch("/inbox/connections/data", {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({type,...fields}),
    signal:AbortSignal.timeout?.(8000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not update notifications.");
  return result;
}

export async function subscribeDevice(registration, key) {
  if (!registration) throw new Error("Couldn’t start notifications.");
  const existing = await registration.pushManager.getSubscription();
  const normalized = key.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(key.length/4)*4,"=");
  const applicationServerKey = Uint8Array.from(atob(normalized), byte => byte.charCodeAt(0));
  const subscription = existing || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  try { await pushRequest("push-subscribe", {subscription:subscription.toJSON()}); }
  catch (problem) { if (!existing) await subscription.unsubscribe().catch(()=>{}); throw problem; }
}
