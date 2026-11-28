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
const forgetDialog = document.querySelector("#private-forget-confirm");
let active = false;
let refresh;
let imageURL;
let fetching = false;
let queue = Promise.resolve();

function setActive(state) {
  active = state;
  openButton.hidden = state;
  view.hidden = !state;
  saveButton.hidden = !state;
  closeButton.hidden = !state;
  if (!state) {
    clearInterval(refresh);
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
  if (!response.ok) throw new Error(result.error || "Private browser action failed.");
  return result;
}
async function showFrame() {
  if (!active || fetching || document.hidden) return;
  fetching = true;
  try {
    const response = await fetch("/inbox/private-browser/frame?provider="+provider);
    if (response.status===409 || response.status===401) {
      setActive(false);
      status.textContent = "Private browser closed. Open it again to continue.";
      return;
    }
    if (!response.ok) throw new Error("The provider screen is unavailable.");
    const bytes = await response.blob();
    if (!active) return;
    host.textContent = response.headers.get("X-Valetodo-Portal") || "";
    const old = imageURL;
    imageURL = URL.createObjectURL(bytes);
    image.src = imageURL;
    if (old) URL.revokeObjectURL(old);
  } catch (error) { status.textContent = error.message; }
  finally { fetching = false; }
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
  status.textContent = "Opening private browser…";
  await command("open");
  setActive(true);
  status.textContent = "Click the provider’s form to sign in.";
  refresh = setInterval(showFrame,1000);
  await showFrame();
});
bind(saveButton,async()=>{
  const result = await command("save");
  setActive(false);
  forgetButton.hidden = !result.saved;
  openButton.textContent = result.saved ? "Open saved session" : "Open private browser";
  status.textContent = result.saved
    ? "Portal cookies saved. The provider may still ask you to sign in again."
    : "The provider did not leave persistent cookies. Sign in again next time.";
});
bind(closeButton,async()=>{
  await command("close");
  setActive(false);
  status.textContent = "Private browser closed.";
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
