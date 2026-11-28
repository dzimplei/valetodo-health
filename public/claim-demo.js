const form = document.querySelector("#sample-claim");
const status = document.querySelector("#sample-status");
const outcome = document.querySelector("#sample-outcome");
const revenueOutcome = document.querySelector("#sample-revenue-outcome");
const copilotOutcome = document.querySelector("#sample-copilot-outcome");
const confirmation = document.querySelector("#sample-confirmation");
const viewer = document.querySelector("#sample-browser");
const browserTitle = document.querySelector("#sample-browser-title");
const cursor = document.querySelector("#sample-cursor");
const approvalPanel = document.querySelector("#sample-approval");
const approvalTitle = document.querySelector("#sample-approval-title");
const approvalDetails = document.querySelector("#sample-approval-details");
const approveButton = document.querySelector("#sample-approve");
const declineButton = document.querySelector("#sample-decline");
const guest = form.hasAttribute("data-guest");
const money = new Intl.NumberFormat("en-IE", {style:"currency",currency:"EUR"});
let confirmationUrl;
let activeApproval;
let insurerSubmitted = false;

function clearApproval() {
  activeApproval = undefined;
  approvalPanel.hidden = true;
}

function showApproval(approval) {
  activeApproval = approval;
  const insurer = approval.kind === "insurer";
  approvalTitle.textContent = insurer ? "Submit the test insurer claim?" : "Submit the Revenue test claim?";
  approvalDetails.textContent = (insurer ? "Receipt total " : "Unreimbursed expense ") +
    money.format(approval.amount / 100) + " · " + approval.date;
  approveButton.disabled = false;
  declineButton.disabled = false;
  approvalPanel.hidden = false;
  status.textContent = "Codex is waiting for your approval.";
  approvalTitle.tabIndex = -1;
  approvalTitle.focus();
}

async function respond(approve) {
  const current = activeApproval;
  if (!current) return;
  approveButton.disabled = true;
  declineButton.disabled = true;
  try {
    const response = await fetch("/inbox/claim-demo/approval", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id:current.id,approve}),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    if (activeApproval !== current) return;
    clearApproval();
    status.textContent = approve ? "Submitting the approved test claim…" : "Stopping the test…";
  } catch (error) {
    if (activeApproval !== current) return;
    status.textContent = error.message || "Could not send your decision.";
    approveButton.disabled = false;
    declineButton.disabled = false;
  }
}

approveButton.addEventListener("click", () => void respond(true));
declineButton.addEventListener("click", () => void respond(false));

function showBrowser(frame, portal, live = false) {
  if (!frame?.image || !["image/png","image/jpeg"].includes(frame.type)) return;
  const bytes = typeof Uint8Array.fromBase64 === "function" ? Uint8Array.fromBase64(frame.image) :
    Uint8Array.from(atob(frame.image), character => character.charCodeAt(0));
  const next = URL.createObjectURL(new Blob([bytes], {type:frame.type}));
  const name = portal === "revenue" ? "Revenue sandbox" : "Sample insurer";
  const title = live ? name + " · Live browser" : name + " confirmation";
  if (browserTitle.textContent !== title) browserTitle.textContent = title;
  confirmation.alt = title;
  confirmation.src = next;
  confirmation.hidden = false;
  if (confirmationUrl) URL.revokeObjectURL(confirmationUrl);
  confirmationUrl = next;
  const point = live && /^\d{1,3}(?:\.\d+)?,\d{1,3}(?:\.\d+)?$/.test(frame.cursor || "") ?
    frame.cursor.split(",").map(Number) : null;
  cursor.hidden = !point || point.some(value=>value>100);
  if (!cursor.hidden) {
    cursor.style.left = point[0] + "%";
    cursor.style.top = point[1] + "%";
  }
  viewer.hidden = false;
}

function showInsurer(result) {
  document.querySelector("#sample-reference").textContent = result.reference;
  for (const field of ["paid", "settlement", "unreimbursed"]) {
    document.querySelector("#sample-" + field).textContent = money.format(result[field] / 100);
  }
  if (result.copilot) {
    document.querySelector("#sample-copilot").textContent = result.copilot;
    copilotOutcome.hidden = false;
  }
  showBrowser(result.preview,"insurer");
  outcome.hidden = false;
}

function showRevenue(result) {
  if (result.tax?.reference) {
    document.querySelector("#sample-revenue-reference").textContent = result.tax.reference;
    revenueOutcome.hidden = false;
  }
  if (result.tax?.preview) showBrowser(result.tax.preview,"revenue");
  else if (result.preview) showBrowser(result.preview,"insurer");
  cursor.hidden = true;
  status.textContent = result.tax?.reference ?
    "Codex completed the insurer and Revenue tests." : "Insurer test submitted. Revenue test unconfirmed.";
}

async function watchRun(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) throw new Error("The connection closed before the test finished.");
      const lines = (buffer + value).split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const update = JSON.parse(line);
        if (update.stage === "frame") {
          showBrowser(update.frame,update.portal,true);
        } else if (update.stage === "reading") {
          status.textContent = "Codex is reading your receipt…";
        } else if (update.stage === "insurer-open") {
          status.textContent = "Codex is working in the sample insurer’s browser…";
        } else if (update.stage === "approval") {
          showApproval(update.approval);
        } else if (update.stage === "insurer") {
          clearApproval();
          insurerSubmitted = true;
          showInsurer(update.result);
          status.textContent = "Sample insurer confirmed. Codex is preparing the Revenue test…";
        } else if (update.stage === "stopped") {
          const message = update.reason === "expired" ? "Approval expired." : "Test stopped.";
          status.textContent = message + (insurerSubmitted ? " The insurer test was submitted. Revenue was skipped." : " The insurer test is still a draft.");
          return;
        } else if (update.stage === "finished") {
          showRevenue(update.result);
          return;
        } else if (update.stage === "error") {
          throw new Error(update.error);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (form.elements.file?.files[0]?.size > 10 * 1024 * 1024) {
    status.textContent = "Choose an image under 10 MB.";
    return;
  }

  const button = form.querySelector("button");
  button.disabled = true;
  insurerSubmitted = false;
  outcome.hidden = true;
  revenueOutcome.hidden = true;
  copilotOutcome.hidden = true;
  confirmation.hidden = true;
  viewer.hidden = true;
  cursor.hidden = true;
  if (confirmationUrl) URL.revokeObjectURL(confirmationUrl);
  confirmationUrl = undefined;
  status.textContent = "Starting the Codex receipt agent…";
  try {
    const response = await fetch("/inbox/claim-demo", {
      method:"POST", body:guest ? "{}" : new FormData(form),
      headers:{Accept:"application/x-ndjson",...(guest?{"Content-Type":"application/json"}:{})},
    });
    if (response.ok && response.headers.get("Content-Type")?.startsWith("application/x-ndjson")) {
      await watchRun(response);
      return;
    }
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || "Could not open the test claim stream.");
  } catch (error) {
    status.textContent = error.message || "The test claim could not run.";
  } finally {
    clearApproval();
    if (browserTitle.textContent.endsWith(" · Live browser")) {
      browserTitle.textContent = browserTitle.textContent.replace(" · Live browser"," · Last frame");
      confirmation.alt = browserTitle.textContent;
    }
    cursor.hidden = true;
    button.disabled = false;
  }
});
