import { watchPortal } from "./portal-stream.js";

const browser = document.querySelector("#private-browser");
const provider = browser.dataset.provider;
const view = document.querySelector("#private-view");
const frame = document.querySelector("#private-frame");
const image = document.querySelector("#private-image");
const keyboard = document.querySelector("#private-keyboard");
const status = document.querySelector("#private-status");
const host = document.querySelector("#private-host");
const openButton = document.querySelector("#private-open");
const saveButton = document.querySelector("#private-save");
const closeButton = document.querySelector("#private-close");
const forgetButton = document.querySelector("#private-forget");
const attachButton = document.querySelector("#private-attach");
const forgetDialog = document.querySelector("#private-forget-confirm");
const existingBrowser = document.querySelector("#private-existing");
let active = false;
let stopViewer;
let imageURL;
let queue = Promise.resolve();

function setActive(state) {
  active = state;
  openButton.hidden = state;
  view.hidden = !state;
  saveButton.hidden = !state;
  closeButton.hidden = !state;
  if (attachButton) attachButton.hidden=!state;
  if (!state) {
    stopViewer?.();
    stopViewer=undefined;
    if (imageURL) URL.revokeObjectURL(imageURL);
    imageURL = undefined;
    image.removeAttribute("src");
    keyboard.value = "";
    host.textContent = "";
  }
}
async function command(action, details={}) {
  const response = await fetch("/inbox/private-browser/action",{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({provider,action,...details}),
  });
  const result = await response.json().catch(()=>({}));
  if (!response.ok) {
    if (result.openBrowserHref && result.openBrowserName) {
      existingBrowser.href=result.openBrowserHref;
      existingBrowser.textContent="Return to "+result.openBrowserName;
      existingBrowser.hidden=false;
    }
    throw new Error(result.error || "Private browser action failed.");
  }
  return result;
}
function showBrowser() {
  stopViewer?.();
  stopViewer=watchPortal(provider,{
    onFrame(bytes,meta) {
      const old=imageURL;
      imageURL=URL.createObjectURL(bytes);
      image.src=imageURL;
      host.textContent=meta.host;
      frame.dataset.delivery=meta.mode;
      if (old) URL.revokeObjectURL(old);
    },
    onClosed(){
      setActive(false);
      status.textContent = "Private browser closed. Open it again to continue.";
    },
    onUnavailable(){if (!imageURL) status.textContent="Reconnecting to the private browser…";},
  });
}
function bind(button, action) {
  button.addEventListener("click", async()=>{
    button.disabled = true;
    try { await action(); }
    catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
}
bind(openButton,async()=>{
  existingBrowser.hidden=true;
  status.textContent = "Opening private browser…";
  await command("open");
  setActive(true);
  status.textContent = "Click the provider’s form to sign in.";
  showBrowser();
});
bind(saveButton,async()=>{
  const result = await command("save");
  setActive(false);
  forgetButton.hidden = !result.saved;
  openButton.textContent = result.saved ? "Open saved session" : "Open private browser";
  status.textContent = result.saved
    ? "Portal cookies saved. The provider may still ask you to sign in again."
    : "The provider did not leave a reusable session. Sign in again next time.";
  if (result.saved && browser.dataset.return) location.assign(browser.dataset.return);
});
bind(closeButton,async()=>{
  await command("close");
  setActive(false);
  status.textContent = "Private browser closed.";
});
document.querySelector("#private-return").addEventListener("click",async event=>{
  if (!active || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link=event.currentTarget.href;
  event.preventDefault();
  try {
    await command("close");
    location.assign(link);
  } catch (error) { status.textContent=error.message; }
});
if (attachButton) bind(attachButton,async()=>{
  status.textContent = "Attaching the saved receipt…";
  await command("attach",{visit:browser.dataset.visit,receipt:browser.dataset.receipt});
  status.textContent = "Receipt attached in the insurer’s browser.";
});
bind(forgetButton,async()=>{
  forgetDialog.returnValue = "cancel";
  forgetDialog.showModal();
});
forgetDialog.addEventListener("close", async()=>{
  if (forgetDialog.returnValue!=="forget") return;
  try {
    await command("forget");
    setActive(false);
    forgetButton.hidden = true;
    openButton.textContent = "Open private browser";
    status.textContent = "Saved session removed.";
  } catch(error) { status.textContent = error.message; }
});
function relay(details) {
  queue = queue.then(async()=>{
    if (active) await command("input",details);
  }).catch(error=>{ status.textContent = error.message; });
}
image.addEventListener("click",event=>{
  const rect = image.getBoundingClientRect();
  keyboard.focus({preventScroll:true});
  relay({kind:"click",x:1280*(event.clientX-rect.left)/rect.width,y:800*(event.clientY-rect.top)/rect.height});
});
frame.addEventListener("wheel",event=>{
  event.preventDefault();
  relay({kind:"scroll",y:event.deltaY});
},{passive:false});
keyboard.addEventListener("input",()=>{
  const text = keyboard.value;
  keyboard.value = "";
  if (text) relay({kind:"text",text});
});
const keys = new Set(["Backspace","Delete","Enter","Tab","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"]);
keyboard.addEventListener("keydown",event=>{
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==="a") {
    event.preventDefault();
    relay({kind:"key",key:"Control+a"});
  } else if (keys.has(event.key)) {
    event.preventDefault();
    relay({kind:"key",key:event.shiftKey && event.key==="Tab" ? "Shift+Tab" : event.key});
  } else if (event.key==="Escape") frame.focus({preventScroll:true});
});
frame.addEventListener("keydown",event=>{
  if (event.target===frame && event.key==="Enter") keyboard.focus({preventScroll:true});
});
if (new URLSearchParams(location.search).get("open")==="1") openButton.click();
