import { bindPrivacyDialog } from "./privacy-dialog.js";

const start = document.querySelector("#demo-start");
const startButton = document.querySelector("#demo-privacy");
const records = document.querySelector("#demo-records");
const family = document.querySelector("#demo-family");
const retention = document.querySelector("#demo-retention");
const editor = document.querySelector("#demo-correct");
const status = document.querySelector("#demo-status");
const deleteDialog = document.querySelector("#demo-delete-dialog");
const currency = new Intl.NumberFormat("en-IE", { style:"currency", currency:"EUR" });
const amount = cents => currency.format(cents/100);
let sample = null;

function render() {
  start.hidden = Boolean(sample);
  records.hidden = !sample;
  if (!sample) return;
  document.querySelector("#demo-gp").textContent = "Sample receipt " + amount(sample.paid) +
    ". Sample insurer reimbursement " + amount(sample.reimbursed) +
    ". Unreimbursed amount " + amount(sample.paid-sample.reimbursed) + ".";
  family.checked = sample.family;
  retention.value = sample.retention;
  document.querySelector("#demo-family-line").hidden = !sample.family;
}

const openPrivacy = bindPrivacyDialog(() => {
  sample = { paid:10000, reimbursed:3000, family:false, retention:"six-years" };
  editor.hidden = true;
  render();
  status.textContent = "Sample records loaded.";
}, () => {
  status.textContent = "Demo consent declined.";
});
startButton.addEventListener("click", () => openPrivacy(true));
family.addEventListener("change", () => {
  if (!sample) return;
  sample.family = family.checked;
  render();
});
retention.addEventListener("change", () => {
  if (sample) sample.retention = retention.value;
});
document.querySelector("#demo-edit").addEventListener("click", () => {
  if (!sample) return;
  editor.hidden = false;
  editor.elements.reimbursed.value = (sample.reimbursed/100).toFixed(2);
  editor.elements.reimbursed.focus();
});
editor.addEventListener("submit", event => {
  event.preventDefault();
  if (!sample) return;
  sample.reimbursed = Math.round(Number(editor.elements.reimbursed.value)*100);
  editor.hidden = true;
  render();
  status.textContent = "Sample line corrected.";
});
document.querySelector("#demo-export").addEventListener("click", () => {
  if (!sample) return;
  const rows = [{ description:"Sample GP visit", paidCents:sample.paid, reimbursedCents:sample.reimbursed,
    rule:"Taxes Consolidation Act 1997, section 469", evidence:"Sample receipt and insurer settlement" }];
  if (sample.family) rows.push({description:"Sample family member physiotherapy",paidCents:6000,reimbursedCents:2000,
    rule:"Taxes Consolidation Act 1997, section 469",evidence:"Sample receipt and insurer settlement"});
  const json = JSON.stringify({synthetic:true, retention:sample.retention, rows}, null, 2);
  const url = URL.createObjectURL(new Blob([json],{type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "valetodo-sample-data.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status.textContent = "Sample export downloaded.";
});
document.querySelector("#demo-erase").addEventListener("click", () => {
  deleteDialog.returnValue = "cancel";
  deleteDialog.showModal();
});
deleteDialog.addEventListener("close", () => {
  if (deleteDialog.returnValue !== "delete") return;
  sample = null;
  editor.reset();
  family.checked = false;
  retention.selectedIndex = 0;
  editor.hidden = true;
  document.querySelector("#demo-gp").textContent = "";
  document.querySelector("#demo-family-line").hidden = true;
  render();
  status.textContent = "Sample data cleared.";
  startButton.focus();
});
