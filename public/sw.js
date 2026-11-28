self.addEventListener("push", event => {
  let data={};
  try { data=event.data?.json()||{}; } catch {}
  const id=typeof data.id==="string"&&/^[0-9a-f-]{36}$/.test(data.id)?data.id:null;
  event.waitUntil(self.registration.showNotification("Valetodo",{
    body:data.test?"Notifications are working.":"A receipt may be needed. Open Valetodo to add it.",
    data:{path:id?"/inbox/receipt?visit="+id:"/inbox"},
    tag:id||"valetodo-test", icon:"/inbox/icon-192.png",
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const path=event.notification.data?.path;
  const target=typeof path==="string"&&path.startsWith("/inbox")?path:"/inbox";
  event.waitUntil(clients.openWindow(target));
});
