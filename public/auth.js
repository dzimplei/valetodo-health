import { bindPrivacyDialog } from "./privacy-dialog.js";

const emailForm = document.querySelector("#request-code");
const codeForm = document.querySelector("#verify-code");
const status = document.querySelector("#auth-status");
const pendingCode = "salus-email-challenge";
function rememberChallenge(value) {
  try {
    if (value) sessionStorage.setItem(pendingCode, value);
    else sessionStorage.removeItem(pendingCode);
  } catch { /* storage is optional */ }
}
let challenge;
try { challenge = sessionStorage.getItem(pendingCode) || undefined; } catch { /* storage is optional */ }
let consent;
let afterConsent;
const heading=document.querySelector("#signin-heading");
const googleButton=document.querySelector("#google-signin");

function showCode() {
  emailForm.hidden = true;
  codeForm.hidden = false;
  heading.textContent = "Check your email";
}

async function submit(path, body) {
  const response = await fetch("/inbox/signin/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "Salus couldn’t complete the request. Try again.");
  return result;
}

if (location.hash) history.replaceState(null, "", location.pathname + location.search);

function finishSignIn(result) {
  rememberChallenge();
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
    location.replace("/inbox?view=test");
  } else if (destination === "provider" && ["vhi","laya","irish-life-health","revenue"].includes(query.get("provider"))) {
    location.replace("/inbox/private-browser?"+new URLSearchParams({provider:query.get("provider"),open:"1"}));
  } else if (["notifications","history","insurance"].includes(destination)) {
    location.replace(result.onboarding ? "/inbox/connections?next="+destination : "/inbox?view="+destination);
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
  if (afterConsent) {
    const action=afterConsent;
    afterConsent=undefined;
    await action();
    return;
  }
  if (!challenge || !codeForm.elements.code.checkValidity()) {
    (challenge ? codeForm.elements.code : emailForm.elements.email).focus();
    status.textContent="";
    return;
  }
  const result = await verify(version);
  if (result.consentRequired) throw new Error("The privacy notice changed. Reload and request a new code.");
  finishSignIn(result);
}, () => {
  afterConsent=undefined;
  status.textContent = "Review and accept the privacy notice to continue.";
});
function withConsent(action) {
  if (consent) void action();
  else {
    afterConsent=action;
    openPrivacy(true);
  }
}

document.querySelector("#privacy-review").addEventListener("click", event => {
  event.preventDefault();
  openPrivacy(!consent);
});
if (challenge) showCode();
const signInQuery=new URLSearchParams(location.search);
if (signInQuery.get("google")==="signin-error") {
  switch (signInQuery.get("reason")) {
    case "restart": status.textContent="This sign-in attempt expired or opened in another browser. Start again from this tab."; break;
    case "cancelled": status.textContent="Google sign-in was cancelled. You can try again here."; break;
    case "external-email": status.textContent="This Google Account uses an email address hosted elsewhere. Use Email me a code to sign in with that address."; break;
    case "email-code": status.textContent="Salus needs to verify your email address directly. Enter it above to get a sign-in code."; break;
    default: status.textContent="Google sign-in didn’t complete. Try again or use an email code.";
  }
}

async function googleSignIn() {
  googleButton.disabled=true;
  status.textContent="";
  try {
    const next=new URLSearchParams(location.search).get("next");
    const {target}=await submit("google/start",{consent,next});
    location.assign(target);
  } catch (error) {
    status.textContent=error.message;
    googleButton.disabled=false;
  }
}
googleButton?.addEventListener("click", () => withConsent(googleSignIn));

async function requestCode() {
  const button = emailForm.querySelector("button");
  button.disabled = true;
  status.textContent = "";
  try {
    const result = await submit("code", { email: emailForm.elements.email.value });
    challenge = result.challenge;
    rememberChallenge(challenge);
    showCode();
    codeForm.elements.code.focus();
    status.textContent = "Enter the most recent six-digit code. Check spam if it hasn’t arrived.";
  } catch (error) {
    status.textContent = error.message || "Could not request a code. Try again.";
  } finally {
    button.disabled = false;
  }
}
emailForm.addEventListener("submit", event => {
  event.preventDefault();
  withConsent(requestCode);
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
  rememberChallenge();
  codeForm.reset();
  codeForm.hidden = true;
  emailForm.hidden = false;
  heading.textContent="Sign in";
  status.textContent = "Wait at least a minute between code requests.";
  emailForm.elements.email.focus();
});
