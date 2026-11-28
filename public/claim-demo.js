import { watchPortal } from "./portal-stream.js";

const form=document.querySelector("#sample-claim");
const status=document.querySelector("#sample-status");
const outcome=document.querySelector("#sample-outcome");
const revenueOutcome=document.querySelector("#sample-revenue-outcome");
const money=new Intl.NumberFormat("en-IE",{style:"currency",currency:"EUR"});

function viewer(id,provider) {
  const section=document.querySelector(`#${id}-browser`);
  const image=document.querySelector(`#${id}-frame`);
  const cursor=document.querySelector(`#${id}-cursor`);
  let imageURL;
  const hideCursor=()=>cursor.setAttribute("hidden", "");
  function show(bytes) {
    if (imageURL) URL.revokeObjectURL(imageURL);
    imageURL=URL.createObjectURL(bytes);
    image.src=imageURL;
    image.hidden=false;
    section.hidden=false;
  }
  return {
    start(){
      section.hidden=true;
      image.hidden=true;
      hideCursor();
      if (imageURL) URL.revokeObjectURL(imageURL);
      imageURL=undefined;
      return watchPortal(provider,{waitForOpen:true,onFrame(bytes,meta){
        show(bytes);
        const [x,y]=meta.cursor.split(",").map(Number);
        const located=Number.isFinite(x) && Number.isFinite(y) && x>=0 && y>=0 && x<=100 && y<=100;
        cursor.toggleAttribute("hidden",!located);
        if (located) { cursor.style.left=x+"%"; cursor.style.top=y+"%"; }
      }});
    },
    finish(preview){
      hideCursor();
      if (!preview || !["image/png","image/jpeg"].includes(preview.type)) return;
      const bytes=Uint8Array.from(atob(preview.image),character=>character.charCodeAt(0));
      show(new Blob([bytes],{type:preview.type}));
    },
  };
}

const insurer=viewer("sample","demo");
const revenue=viewer("sample-revenue","demo-revenue");
form.addEventListener("submit",async event=>{
  event.preventDefault();
  const file=form.elements.file.files[0];
  if (file?.size>10*1024*1024) {status.textContent="Choose a screenshot under 10 MB.";return;}
  const button=form.querySelector("button");
  const body=new FormData(form);
  button.disabled=true;
  outcome.hidden=true;
  revenueOutcome.hidden=true;
  status.textContent=file?"Sending the screenshot to Copilot, then opening the test insurer…":"Opening the test insurer and Revenue sandbox for Copilot…";
  const stops=[insurer.start(),revenue.start()];
  const stop=()=>stops.forEach(close=>close());
  try {
    const response=await fetch("/inbox/claim-demo",{method:"POST",body});
    const result=await response.json();
    if (!response.ok) throw new Error(result.error);
    stop();
    insurer.finish(result.preview);
    revenue.finish(result.tax?.preview);
    document.querySelector("#sample-reference").textContent=result.reference;
    for (const field of ["paid","settlement","unreimbursed"]) document.querySelector("#sample-"+field).textContent=money.format(result[field]/100);
    if (result.tax?.reference) {
      document.querySelector("#sample-revenue-reference").textContent=result.tax.reference;
      revenueOutcome.hidden=false;
    }
    outcome.hidden=false;
    status.textContent=result.tax?.reference?"Copilot submitted both tests in Chromium.":"The insurer test was submitted. The Revenue sandbox did not confirm its test claim.";
  } catch(error) { status.textContent=error.message || "The sample claim could not run."; }
  finally { stop(); button.disabled=false; }
});
