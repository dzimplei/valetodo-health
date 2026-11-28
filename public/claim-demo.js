const form = document.querySelector("#sample-claim");
const status = document.querySelector("#sample-status");
const outcome = document.querySelector("#sample-outcome");
const revenueOutcome = document.querySelector("#sample-revenue-outcome");
const money = new Intl.NumberFormat("en-IE", {style:"currency",currency:"EUR"});

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (form.elements.file.files[0]?.size > 10 * 1024 * 1024) {
    status.textContent = "Choose an image under 10 MB.";
    return;
  }

  const button = form.querySelector("button");
  button.disabled = true;
  outcome.hidden = true;
  revenueOutcome.hidden = true;
  status.textContent = "Running test claim…";
  try {
    const response = await fetch("/inbox/claim-demo", {method:"POST",body:new FormData(form)});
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
    outcome.hidden = false;
    status.textContent = result.tax?.reference ? "Both test claims submitted." : "Insurer test submitted. Revenue test unconfirmed.";
  } catch (error) {
    status.textContent = error.message || "The test claim could not run.";
  } finally {
    button.disabled = false;
  }
});
