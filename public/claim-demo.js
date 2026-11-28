const form = document.querySelector("#sample-claim");
const status = document.querySelector("#sample-status");
const outcome = document.querySelector("#sample-outcome");
const revenueOutcome = document.querySelector("#sample-revenue-outcome");
const copilotOutcome = document.querySelector("#sample-copilot-outcome");
const confirmation = document.querySelector("#sample-confirmation");
const guest = form.hasAttribute("data-guest");
const money = new Intl.NumberFormat("en-IE", {style:"currency",currency:"EUR"});
let confirmationUrl;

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
  status.textContent = "Starting the Copilot receipt agent…";
  try {
    const body = guest ? JSON.stringify({token:form.elements.token?.value.trim()}) : new FormData(form);
    if (form.elements.token) form.elements.token.value = "";
    const response = await fetch("/inbox/claim-demo", {method:"POST",body,
      headers:guest ? {"Content-Type":"application/json"} : undefined});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    document.querySelector("#sample-reference").textContent = result.reference;
    for (const field of ["paid", "settlement", "unreimbursed"]) {
      document.querySelector("#sample-" + field).textContent = money.format(result[field] / 100);
    }
    if (result.tax?.reference) {
      document.querySelector("#sample-revenue-reference").textContent = result.tax.reference;
      revenueOutcome.hidden = false;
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
    status.textContent = guest ? "Copilot submitted the sample claim." :
      result.tax?.reference ? "Both test claims submitted." : "Insurer test submitted. Revenue test unconfirmed.";
  } catch (error) {
    status.textContent = error.message || "The test claim could not run.";
  } finally {
    button.disabled = false;
  }
});
