import { bindPrivacyDialog } from "./privacy-dialog.js";

const emailForm = document.querySelector("#request-code");
const codeForm = document.querySelector("#verify-code");
const status = document.querySelector("#auth-status");
let challenge;

async function submit(path, body) {
  const response = await fetch("/inbox/signin/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

if (location.hash) history.replaceState(null, "", location.pathname + location.search);

function finishSignIn(result) {
  const query = new URLSearchParams(location.search);
  if (result.onboarding || query.get("next") === "connections") {
    location.replace("/inbox/connections");
  } else if (query.get("next") === "portals") {
    location.replace("/inbox/portals");
  } else {
    const visit = query.get("visit");
    location.replace(visit ? "/inbox?visit=" + encodeURIComponent(visit) : "/inbox");
  }
}
const verify = consent => submit("verify", {challenge,code:codeForm.elements.code.value,consent});
const openPrivacy = bindPrivacyDialog(async version => {
  const result = await verify(version);
  if (result.consentRequired) throw new Error("The privacy notice changed. Reload and request a new code.");
  finishSignIn(result);
}, () => {
  status.textContent = "Sign-in paused. You can review the notice again or try the synthetic demo.";
});

document.querySelector("#privacy-review").addEventListener("click", event => {
  event.preventDefault();
  openPrivacy(false);
});

emailForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = emailForm.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const result = await submit("code", { email: emailForm.elements.email.value });
    challenge = result.challenge;
    emailForm.hidden = true;
    codeForm.hidden = false;
    codeForm.elements.code.focus();
    status.textContent = "If this address has access, a code will arrive shortly. Check your spam folder if you don’t see it.";
  } catch (error) {
    status.textContent = error.message || "Could not request a code. Try again.";
  } finally {
    button.disabled = false;
  }
});

codeForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = codeForm.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const result = await verify();
    if (result.consentRequired) {
      openPrivacy(true);
      return;
    }
    finishSignIn(result);
  } catch (error) {
    status.textContent = error.message || "Could not verify the code. Try again.";
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#change-email").addEventListener("click", () => {
  challenge = undefined;
  codeForm.reset();
  codeForm.hidden = true;
  emailForm.hidden = false;
  status.textContent = "Wait at least a minute between code requests.";
  emailForm.elements.email.focus();
});
