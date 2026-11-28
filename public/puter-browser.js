const root=document.querySelector("#puter-browser");
const provider=root.dataset.provider;
const shell=root.dataset.shell;
const view=document.querySelector("#puter-view");
const viewport=document.querySelector("#puter-frame");
const open=document.querySelector("#puter-open");
const save=document.querySelector("#puter-save");
const close=document.querySelector("#puter-close");
const status=document.querySelector("#puter-status");
let frame;
let config;
let ticket;
let bootTimer;
let snapshot;

async function request(action,fields={}) {
  const reply=await fetch("/inbox/puter/session",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action,provider,...fields})});
  const data=await reply.json();
  if (!reply.ok) throw new Error(data.error || "Could not open the provider browser.");
  return data;
}
function clear() {
  clearTimeout(bootTimer);
  config=undefined;
  frame?.remove();
  frame=undefined;
  ticket=undefined;
  view.hidden=true;
  save.hidden=true;
  close.hidden=true;
  open.hidden=false;
}
window.addEventListener("message",event=>{
  if (!frame || event.source!==frame.contentWindow || event.origin!==shell) return;
  if (event.data?.type==="salus:ready" && config) {
    frame.contentWindow.postMessage({type:"salus:open",config},shell);
    config=undefined;
    return;
  }
  if (event.data?.type==="salus:loaded") {
    clearTimeout(bootTimer);
    save.hidden=false;
    status.textContent="";
  }
  if (event.data?.type==="salus:cookies" && snapshot?.id===event.data.request) snapshot.resolve(event.data.cookies);
});
function bind(button,handler) {
  button.addEventListener("click",async()=>{
    button.disabled=true;
    try { await handler(); } catch(error) { status.textContent=error.message; }
    finally { button.disabled=false; }
  });
}
bind(open,async()=>{
  status.textContent="Opening the provider sign-in page…";
  const result=await request("open");
  ticket=result.ticket;
  config=result.config;
  frame=document.createElement("iframe");
  frame.title="Provider sign-in";
  frame.referrerPolicy="no-referrer";
  frame.src=shell;
  viewport.replaceChildren(frame);
  view.hidden=false;
  open.hidden=true;
  close.hidden=false;
  bootTimer=setTimeout(()=>{status.textContent="The sign-in page is taking longer than expected. You can reopen it or try another sign-in method.";},18000);
});
bind(save,async()=>{
  if (!frame || !ticket) return;
  const activeTicket=ticket;
  close.disabled=true;
  const id=crypto.randomUUID();
  let expiry;
  try {
    status.textContent="Saving your browser session…";
    const cookies=await new Promise((resolve,reject)=>{
      snapshot={id,resolve};
      expiry=setTimeout(()=>reject(new Error("The browser did not return your session. Try again.")),5000);
      frame.contentWindow.postMessage({type:"salus:snapshot",request:id},shell);
    });
    await request("save",{ticket:activeTicket,cookies});
    clear();
    location.assign(root.dataset.return || "/inbox/connections");
  } finally {clearTimeout(expiry);snapshot=undefined;close.disabled=false;}
});
bind(close,async()=>{
  const activeTicket=ticket;
  clear();
  status.textContent="";
  if (activeTicket) await request("close",{ticket:activeTicket}).catch(()=>{});
});
window.addEventListener("pagehide",()=>{
  if (!ticket) return;
  void fetch("/inbox/puter/session",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({action:"close",provider,ticket})}).catch(()=>{});
  clear();
});
if (new URLSearchParams(location.search).get("open")==="1") open.click();
