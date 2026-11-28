const form = document.querySelector("#sample-claim");
const status = document.querySelector("#sample-status");
const outcome = document.querySelector("#sample-outcome");
const revenueOutcome = document.querySelector("#sample-revenue-outcome");
const copilotOutcome = document.querySelector("#sample-copilot-outcome");
const confirmation = document.querySelector("#sample-confirmation");
const guest = form.hasAttribute("data-guest");
const money = new Intl.NumberFormat("en-IE", {style:"currency",currency:"EUR"});
let confirmationUrl;

function showInsurer(result) {
  document.querySelector("#sample-reference").textContent = result.reference;
  for (const field of ["paid", "settlement", "unreimbursed"]) {
    document.querySelector("#sample-" + field).textContent = money.format(result[field] / 100);
  }
  if (result.copilot) {
    document.querySelector("#sample-copilot").textContent = result.copilot;
    copilotOutcome.hidden = false;
  }
  if (result.preview && ["image/png","image/jpeg"].includes(result.preview.type)) {
    const bytes = Uint8Array.from(atob(result.preview.image), character => character.charCodeAt(0));
    confirmationUrl = URL.createObjectURL(new Blob([bytes], {type:result.preview.type}));
    confirmation.src = confirmationUrl;
    confirmation.hidden = false;
  }
  outcome.hidden = false;
}

function showRevenue(result) {
  if (result.tax?.reference) {
    document.querySelector("#sample-revenue-reference").textContent = result.tax.reference;
    revenueOutcome.hidden = false;
  }
  status.textContent = result.tax?.reference ?
    "Codex completed the insurer and Revenue tests." : "Insurer test submitted. Revenue test unconfirmed.";
}

async function watchGuestRun(response) {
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
        if (update.stage === "insurer") {
          showInsurer(update.result);
          status.textContent = "Sample insurer confirmed. Running the Revenue test…";
        } else if (update.stage === "finished") {
          showRevenue(update.result);
          return;
        } else if (update.stage === "error") {
          throw new Error(update.error);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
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
  outcome.hidden = true;
  revenueOutcome.hidden = true;
  copilotOutcome.hidden = true;
  confirmation.hidden = true;
  if (confirmationUrl) URL.revokeObjectURL(confirmationUrl);
  confirmationUrl = undefined;
  status.textContent = "Starting the Codex receipt agent…";
  try {
    const response = await fetch("/inbox/claim-demo", {
      method:"POST", body:guest ? "{}" : new FormData(form),
      headers:guest ? {"Content-Type":"application/json","Accept":"application/x-ndjson"} : undefined,
    });
    if (response.ok && response.headers.get("Content-Type")?.startsWith("application/x-ndjson")) {
      await watchGuestRun(response);
      return;
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    showInsurer(result);
    showRevenue(result);
  } catch (error) {
    status.textContent = error.message || "The test claim could not run.";
  } finally {
    button.disabled = false;
  }
});
