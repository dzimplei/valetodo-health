import { bindPrivacyDialog } from "./privacy-dialog.js";

const emailForm = document.querySelector("#request-code");
const codeForm = document.querySelector("#verify-code");
const status = document.querySelector("#auth-status");
let challenge;
let consent;
const heading=document.querySelector("#signin-heading");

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
  const destination=document.querySelector("[data-auth-next]")?.dataset.authNext ?? query.get("next");
  const visit=query.get("visit");
  if (destination==="receipt" && !visit) {
    location.replace(result.onboarding ? "/inbox/connections?next=receipt" : "/inbox/receipt");
    return;
  }
  if (["receipt","claim","tax-claim"].includes(destination) && visit) {
    location.replace(result.onboarding ? "/inbox/connections?"+new URLSearchParams({next:destination,visit}) :
      "/inbox/"+destination+"?visit="+encodeURIComponent(visit));
    return;
  }
  if (destination === "claim-demo") {
    location.replace("/inbox/claim-demo");
  } else if (destination === "provider" && ["vhi","laya","irish-life-health","revenue"].includes(query.get("provider"))) {
    location.replace("/inbox/private-browser?"+new URLSearchParams({provider:query.get("provider"),open:"1"}));
  } else if (result.onboarding || destination === "connections") {
    location.replace("/inbox/connections");
  } else if (destination === "portals") {
    location.replace("/inbox/portals");
  } else {
    const visit = query.get("visit");
    location.replace(visit ? "/inbox?visit=" + encodeURIComponent(visit) : "/inbox");
  }
}
const verify = consent => submit("verify", {challenge,code:codeForm.elements.code.value,consent});
const openPrivacy = bindPrivacyDialog(async version => {
  consent=version;
  if (!challenge || !codeForm.elements.code.checkValidity()) {
    emailForm.elements.email.focus();
    status.textContent="";
    return;
  }
  const result = await verify(version);
  if (result.consentRequired) throw new Error("The privacy notice changed. Reload and request a new code.");
  finishSignIn(result);
}, () => {
  status.textContent = "Review and accept the privacy notice to continue.";
});

document.querySelector("#privacy-review").addEventListener("click", event => {
  event.preventDefault();
  openPrivacy(!consent);
});
openPrivacy(true);

emailForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!consent) { openPrivacy(true); return; }
  const button = emailForm.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const result = await submit("code", { email: emailForm.elements.email.value });
    challenge = result.challenge;
    emailForm.hidden = true;
    codeForm.hidden = false;
    heading.textContent="Check your email";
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
    const result = await verify(consent);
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
  heading.textContent="Sign in";
  status.textContent = "Wait at least a minute between code requests.";
  emailForm.elements.email.focus();
});
