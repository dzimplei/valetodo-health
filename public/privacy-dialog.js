export function bindPrivacyDialog(onAccept, onDecline) {
  const dialog = document.querySelector("#privacy-dialog");
  const form = document.querySelector("#privacy-agreement");
  const checkbox = document.querySelector("#privacy-accept");
  const continueButton = document.querySelector("#privacy-continue");
  const feedback = document.querySelector("#privacy-feedback");
  const closeButton = document.querySelector("#privacy-close");
  const declineButton = document.querySelector("#privacy-decline");
  let working = false;

  closeButton.addEventListener("click", () => dialog.close("close"));
  declineButton.addEventListener("click", () => dialog.close("decline"));
  checkbox.addEventListener("change", () => { continueButton.disabled = !checkbox.checked; });
  dialog.addEventListener("close", () => {
    if (!form.hidden && dialog.returnValue !== "accepted") onDecline();
  });
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (!working) dialog.close("decline");
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (working || !checkbox.checked) return;
    working = true;
    checkbox.disabled = true;
    continueButton.disabled = true;
    closeButton.disabled = true;
    declineButton.disabled = true;
    feedback.textContent = "";
    try {
      await onAccept(dialog.dataset.version);
      if (dialog.open) dialog.close("accepted");
    } catch (error) {
      feedback.textContent = error.message || "Could not record your choice. Try again.";
    } finally {
      working = false;
      checkbox.disabled = false;
      continueButton.disabled = !checkbox.checked;
      closeButton.disabled = false;
      declineButton.disabled = false;
    }
  });

  return function openPrivacy(needsConsent) {
    form.hidden = !needsConsent;
    checkbox.checked = false;
    continueButton.disabled = true;
    feedback.textContent = "";
    dialog.returnValue = "";
    dialog.querySelector(".privacy-scroll").scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    closeButton.focus();
  };
}
