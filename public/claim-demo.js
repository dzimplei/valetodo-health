export function bindClaimDemo(root, {receipt,taxOnly=false} = {}) {
  const form = root.querySelector("#sample-claim");
  if (!form) return;
  const lifecycle = new AbortController();
  const {signal} = lifecycle;
  const status = root.querySelector("#sample-status");
  const outcome = root.querySelector("#sample-outcome");
  const revenueOutcome = root.querySelector("#sample-revenue-outcome");
  const confirmation = root.querySelector("#sample-confirmation");
  const viewer = root.querySelector("#sample-browser");
  const browserTitle = root.querySelector("#sample-browser-title");
  const cursor = root.querySelector("#sample-cursor");
  const approvalPanel = root.querySelector("#sample-approval");
  const approvalTitle = root.querySelector("#sample-approval-title");
  const approvalDetails = root.querySelector("#sample-approval-details");
  const approveButton = root.querySelector("#sample-approve");
  const approveLabel = document.createTreeWalker(approveButton, NodeFilter.SHOW_TEXT).nextNode();
  const declineButton = root.querySelector("#sample-decline");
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
    if (approveLabel) approveLabel.textContent = insurer ? "Approve insurer test" : "Approve Revenue test";
    approvalDetails.textContent = (insurer ? "Receipt total " : "Unreimbursed expense ") +
      money.format(approval.amount / 100) + " · " + approval.date;
    approveButton.disabled = false;
    declineButton.disabled = false;
    approvalPanel.hidden = false;
    status.textContent = insurer ? "The insurer test is ready for approval." :
      taxOnly ? "The Revenue test is ready for approval." : "The Revenue test needs a separate approval.";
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
        body:JSON.stringify({id:current.id,approve}),signal,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      if (activeApproval !== current) return;
      clearApproval();
      const destination = current.kind === "insurer" ? "insurer" : "Revenue";
      status.textContent = approve ? `Submitting the ${destination} test…` : "Stopping the test…";
    } catch (error) {
      if (activeApproval !== current) return;
      status.textContent = error.message || "Could not send your decision.";
      approveButton.disabled = false;
      declineButton.disabled = false;
    }
  }

  approveButton.addEventListener("click", () => void respond(true), {signal});
  declineButton.addEventListener("click", () => void respond(false), {signal});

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
    root.querySelector("#sample-reference").textContent = result.reference;
    for (const field of ["paid", "settlement", "unreimbursed"]) {
      root.querySelector("#sample-" + field).textContent = money.format(result[field] / 100);
    }
    const coverage = root.querySelector("#sample-coverage");
    if (coverage) coverage.textContent = `The sample plan covers 60% of the receipt. ${money.format(result.unreimbursed / 100)} is left after insurance.`;
    showBrowser(result.preview,"insurer");
    outcome.hidden = false;
  }

  function showRevenue(result) {
    if (result.tax?.reference) {
      root.querySelector("#sample-revenue-reference").textContent = result.tax.reference;
      revenueOutcome.hidden = false;
      outcome.hidden = false;
    }
    if (result.tax?.preview) showBrowser(result.tax.preview,"revenue");
    else if (result.preview) showBrowser(result.preview,"insurer");
    cursor.hidden = true;
    status.textContent = result.tax?.reference ?
      taxOnly ? "Salus completed the Revenue test." : "Salus completed the insurer and Revenue tests." :
      "Insurer test submitted. Revenue test unconfirmed.";
  }

  async function watchRun(response) {
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let revenueOpened = false;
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
            if (update.portal === "revenue" && !revenueOpened) {
              revenueOpened = true;
              if (!activeApproval) status.textContent = "Codex is preparing the Revenue test for your approval…";
            }
          } else if (update.stage === "reading") {
            status.textContent = "Salus is reading your receipt…";
          } else if (update.stage === "insurer-open") {
            status.textContent = "Salus is handling the sample insurer claim…";
          } else if (update.stage === "approval") {
            showApproval(update.approval);
          } else if (update.stage === "insurer") {
            clearApproval();
            insurerSubmitted = true;
            showInsurer(update.result);
            status.textContent = "Insurer test submitted. Codex is opening Revenue for the remaining expense…";
          } else if (update.stage === "stopped") {
            const message = update.reason === "expired" ? "Approval expired." : "Test stopped.";
            status.textContent = taxOnly ? message : message + (insurerSubmitted ? " The insurer test was submitted. Revenue was skipped." : " The insurer test is still a draft.");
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
    if (button.disabled) return;
    button.disabled = true;
    insurerSubmitted = false;
    outcome.hidden = true;
    revenueOutcome.hidden = true;
    confirmation.hidden = true;
    viewer.hidden = true;
    cursor.hidden = true;
    if (confirmationUrl) URL.revokeObjectURL(confirmationUrl);
    confirmationUrl = undefined;
    status.textContent = taxOnly ? "Codex is opening the Revenue sandbox…" : "Salus is handling this…";
    try {
      const payload=guest ? "{}" : new FormData(form);
      if (receipt && payload instanceof FormData) payload.set("file",receipt);
      const response = await fetch(form.action, {
        method:"POST", body:payload, signal,
        headers:{Accept:"application/x-ndjson",...(guest?{"Content-Type":"application/json"}:{})},
      });
      if (response.ok && response.headers.get("Content-Type")?.startsWith("application/x-ndjson")) {
        await watchRun(response);
        return;
      }
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || "Could not open the test claim stream.");
    } catch (error) {
      status.textContent = insurerSubmitted
        ? "Insurer test submitted. This run ended before Revenue confirmed its test."
        : error.message || "The test claim could not run.";
    } finally {
      clearApproval();
      if (browserTitle.textContent.endsWith(" · Live browser")) {
        browserTitle.textContent = browserTitle.textContent.replace(" · Live browser"," · Last frame");
        confirmation.alt = browserTitle.textContent;
      }
      cursor.hidden = true;
      button.disabled = taxOnly && !revenueOutcome.hidden;
    }
  }, {signal});
  return () => {
    lifecycle.abort();
    if (confirmationUrl) URL.revokeObjectURL(confirmationUrl);
  };
}

bindClaimDemo(document);
