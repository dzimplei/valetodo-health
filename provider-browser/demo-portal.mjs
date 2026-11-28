export const demoPortal = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sample insurer</title><style>
*{box-sizing:border-box}body{margin:0;background:#fbf9fd;color:#392649;font:20px system-ui,sans-serif}
header{background:white;border-bottom:1px solid #ede6f0;padding:19px 35px;display:flex;justify-content:space-between;font-size:22px}header span{font-size:17px;color:#675975}
main{max-width:880px;margin:38px auto;padding:0 22px}h1{letter-spacing:-.045em;font-size:43px;margin:0 0 12px}
form,section{background:#fff;border:1px solid #ece3f0;border-radius:13px;padding:22px}form{display:grid;grid-template-columns:1fr 1fr;gap:15px}label{display:grid;gap:7px;font-size:17px;font-weight:650}input,select{min-height:44px;padding:7px 10px;border:1px solid #ded2e5;border-radius:8px;font:inherit;color:#392649;background:#fff}label:last-of-type{grid-column:1/-1}button{justify-self:start;border:0;border-radius:8px;color:white;background:#6b4488;font:650 18px system-ui;padding:12px 17px;cursor:pointer}dl{margin:0 0 16px}dl div{display:flex;justify-content:space-between;border-bottom:1px solid #efe9f1;padding:10px 0}dd{margin:0;font-weight:700}[hidden]{display:none!important}
</style></head><body><header><strong>Sample insurer</strong><span>Member claims · demo portal</span></header><main>
<h1 id="heading">Everyday claims</h1>
<button type="button" id="start">Make a claim</button>
<form id="claim" hidden>
  <label>Practitioner name <input name="practitioner" required></label>
  <label>Treatment date <input type="date" name="date" required></label>
  <label>Amount paid <input type="number" step=".01" min=".01" name="amount" required></label>
  <label>Treatment type <select name="treatment" required><option value="">Choose</option><option>GP consultation</option><option>Consultant consultation</option><option>Physiotherapy</option><option>Dental</option><option>Optical</option><option>Diagnostic test</option><option>Prescription</option><option>Other</option></select></label>
  <label>Receipt <input type="file" name="receipt" accept="image/png,image/jpeg,image/webp,application/pdf" required></label>
  <button type="submit">Review claim</button>
</form>
<section id="review" hidden><dl><div><dt>Practitioner</dt><dd id="clinic"></dd></div><div><dt>Treatment</dt><dd id="treatment-summary"></dd></div><div><dt>Amount paid</dt><dd id="cost"></dd></div><div><dt>Receipt</dt><dd id="receipt-name"></dd></div></dl><button type="button" id="submit">Submit claim</button></section>
<section id="outcome" hidden><p id="reference"></p><p id="settlement"></p></section></main>
<script>
const form = document.querySelector("#claim");
const heading = document.querySelector("#heading");
const start = document.querySelector("#start");
const review = document.querySelector("#review");
let reimbursement=0;
start.onclick = () => { start.hidden = true; heading.textContent="New everyday claim"; form.hidden = false; };
form.onsubmit = async event => {
  event.preventDefault();
  const { practitioner, date, amount, treatment, receipt } = form.elements;
  const file=receipt.files[0];
  if (!file || !practitioner.value.trim() || !date.value || Number(amount.value)<=0 || !treatment.value) return;
  if (file.type==="application/pdf") {
    const documentBytes = await file.text();
    if (!documentBytes.startsWith("%PDF-") || !documentBytes.includes("VALETODO-SAMPLE-RECEIPT")) return;
  }
  reimbursement=Math.round(Number(amount.value)*60)/100;
  document.querySelector("#clinic").textContent=practitioner.value;
  document.querySelector("#treatment-summary").textContent=treatment.value+" · "+date.value;
  document.querySelector("#cost").textContent="€"+Number(amount.value).toFixed(2);
  document.querySelector("#receipt-name").textContent=file.name;
  form.hidden=true;
  heading.textContent="Review your claim";
  review.hidden=false;
};
document.querySelector("#submit").onclick = () => {
  const reference = Array.from(crypto.getRandomValues(new Uint32Array(1)), n => n.toString(16).toUpperCase())[0];
  document.querySelector("#reference").textContent = "Claim reference: SAMPLE-1" + reference;
  document.querySelector("#settlement").textContent = "Settlement: €"+reimbursement.toFixed(2)+" paid.";
  heading.textContent="Claim submitted";
  review.hidden=true;
  document.querySelector("#outcome").hidden = false;
};
</script></body></html>`;
