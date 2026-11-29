import { renderButton, salusBrand } from "./salus-html";

export const privacyVersion = "2026-11-28.5";

function privacyDetails() {
  return `
<p>Valetodo uses the receipts you add, detected appointment and payment signals, and claim details you enter to organise expenses, prepare drafts and send reminders you enable.</p>
<p>See <a href="/inbox/google/privacy#salus">how Salus Health handles data from Gmail and Google Calendar</a>.</p>
<section><h3>Security today</h3>
<p>The app server is hosted in Frankfurt, Germany. Valetodo uses HTTPS and encrypts receipt files and connector credentials with keys derived separately for each account. Each account has its own visit database. Sign-in uses a one-time email code delivered by Resend.</p></section>
<section><h3>Private provider browser</h3>
<p>You enter your provider login in its sign-in form. If you choose Save and close, Valetodo keeps eligible portal cookies encrypted for your account for up to 30 days, subject to the provider’s expiry. You can remove the saved cookies for a portal with Forget saved session.</p></section>
<section><h3>Claim activity</h3><p>Confirmation screenshots captured after a claim submission or Revenue receipt upload are encrypted with your account key.</p></section>
<section><h3>Reading screenshots with Codex</h3>
<p>If you choose Codex receipt reading or approve an automated claim, Valetodo sends the receipt image and the information needed for that task to Codex. Valetodo encrypts the session summary with your account key. Your insurer or Revenue receives the receipt only when you approve the upload.</p></section>
<section><h3>Apple Photos Shortcut</h3>
<p>If you connect Apple Photos, the Shortcut reads text in recent photos on your iPhone and sends possible healthcare receipts to Valetodo for Codex to check. Valetodo keeps confirmed receipts and a digest of each checked image to avoid repeat checks. You can stop future imports by disconnecting Apple Photos in Connections.</p></section>
<section><h3>Safeguards planned before wider launch</h3>
<p>Extend encryption at rest to the remaining record data, add an independent second sign-in factor, limit staff access and log every staff access to personal records. Complete a data protection impact assessment, maintain the Article 30 record of processing and appoint a data protection officer where Article 37 requires one.</p>
<p>Irish law sets out examples of suitable and specific safeguards in <a href="https://revisedacts.lawreform.ie/eli/2018/act/7/section/36/revised/en/html" target="_blank" rel="noopener noreferrer">section 36 of the Data Protection Act 2018</a>. The <a href="https://www.dataprotection.ie/en/organisations/know-your-obligations/data-protection-impact-assessments" target="_blank" rel="noopener noreferrer">DPC’s DPIA guidance</a> covers high-risk processing, including large-scale use of health data. Under Articles 33–34, report qualifying breaches to the DPC within 72 hours where feasible and notify affected people without undue delay when there is a high risk.</p></section>
<section><h3>Your data rights and receipts</h3>
<p>You can request access to, correction of, or erasure of personal data. The GDPR generally requires a response within one month. The demo shows export, correction and erasure controls with sample data. Those self-service controls and the six-year receipt retention setting are planned for the live inbox.</p>
<p><a href="https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/health-and-age/health-expenses/how-do-you-claim-health-expenses.aspx" target="_blank" rel="noopener noreferrer">Revenue’s health-expense guidance</a> explains the taxpayer’s responsibility to keep receipts for six years. Save your own copy before erasing any records needed for a claim. You may also <a href="https://www.dataprotection.ie/en/individuals/exercising-your-rights/raising-concern-commission" target="_blank" rel="noopener noreferrer">raise a concern with the DPC</a>.</p></section>
<section><h3>How drafts are reviewed</h3>
<p>Valetodo prepares drafts for you to review and approve. Your insurer or Revenue decides the outcome. The demo shows the rule and sample evidence behind a draft line.</p>
<p><a href="https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng" target="_blank" rel="noopener noreferrer">Read the GDPR</a></p></section>`;
}

export function privacyDialog(demo = false, testSetup = false) {
  const permission = demo
    ? "I agree to use this demo with sample data."
    : "I explicitly consent to Valetodo processing my health-related receipts and appointment and payment signals to organise expenses, prepare claim and tax drafts, and send reminders I enable.";
  return `<dialog id="privacy-dialog" class="privacy-dialog flow-privacy" aria-labelledby="privacy-title" data-version="${privacyVersion}">
<header class="privacy-header"><div><p class="flow-kicker">GDPR &amp; health data</p><h2 id="privacy-title">Privacy and consent</h2></div><button class="flow-text-button" type="button" id="privacy-close" aria-label="Close privacy notice">×</button></header>
<div class="privacy-scroll"><p>Valetodo uses appointment and payment signals, receipts and claim details to organise your expenses, prepare drafts and send reminders you enable.</p>
<div class="flow-privacy-grid">
<section><h3>How your data is protected</h3><p>EU-hosted over HTTPS. Receipt files and connector credentials use account-specific encryption keys.</p></section>
<section><h3>Private provider sessions</h3><p>Your insurer and Revenue open in a private browser. You can save eligible sessions to your account or forget them.</p></section>
<section><h3>Optional screenshot reading</h3><p>When you choose to read a screenshot with Codex, Valetodo sends the image to Codex. You can enter the details yourself.</p></section>
<section><h3>Your rights and receipts</h3><p>Request access, correction or erasure. You can keep copies of the receipts you need for your claims.</p></section>
<section><h3>Safeguards before wider launch</h3><p>Complete a DPIA and put staff access logging, processing records and breach procedures in place.</p></section>
</div></div>
<form id="privacy-agreement" class="privacy-agreement" hidden>
<label for="privacy-accept"><input type="checkbox" id="privacy-accept" required><span>${permission}</span></label>
<div class="actions"><button type="submit" class="primary" id="privacy-continue" disabled>Accept and continue</button>${renderButton({label:"Decline",id:"privacy-decline"})}</div>
<p id="privacy-feedback" role="status" class="meta"></p>
</form>
<a class="flow-privacy-link" href="/inbox/privacy" target="_blank" rel="noopener">Read the full privacy notice</a>
${testSetup ? '<a class="flow-privacy-link" href="/inbox?view=test">Skip and load test setup</a>' : ""}
</dialog>`;
}

export function privacyPage(browserOrigin:string | null) {
  const source=browserOrigin ? `<p><a href="${browserOrigin}/source.tar.gz">Download the private browser’s source code</a></p>` : "";
  return `<main class="app auth privacy-page"><header class="topbar">${salusBrand}</header><section class="detail auth-card"><h1>Privacy and consent</h1><div class="privacy-scroll">${privacyDetails()}</div>${source}</section></main>`;
}

export function privacyDemoPage() {
  return `<main class="app privacy-demo"><header class="topbar">${salusBrand}<a href="/inbox/privacy">Privacy notice</a></header>
<section class="intro"><div><h1>Privacy demo</h1><p>Uses sample receipts and appointments. Changes last until you leave or reload the page.</p></div></section>
<section id="demo-start" class="detail connection-card">${renderButton({label:"Review consent and start",id:"demo-privacy",variant:"primary"})}</section>
<section id="demo-records" class="detail connection-card" hidden aria-labelledby="sample-title"><h2 id="sample-title">Sample expense records</h2>
<label class="demo-toggle"><input type="checkbox" id="demo-family"> Covered family members</label>
<article class="demo-line"><h3>Sample GP visit</h3><p id="demo-gp"></p><p class="meta">Rule: TCA 1997, section 469. Evidence: sample receipt and insurer settlement.</p>
<form id="demo-correct" class="form" hidden><label>Sample reimbursement received (€)<input name="reimbursed" type="number" min="0" max="100" step="0.01" required></label><button class="primary">Save correction</button></form>
</article>
<article class="demo-line" id="demo-family-line" hidden><h3>Sample family member</h3><p>Sample physiotherapy receipt €60. Sample insurer reimbursement €20. Unreimbursed amount €40.</p></article>
<label class="demo-toggle">Receipt retention (demo) <select id="demo-retention"><option value="six-years">Keep for 6 years</option><option value="export-then-delete">Export and delete when ready</option></select></label>
<div class="actions"><button id="demo-export" type="button" class="secondary">Download my data</button><button id="demo-edit" type="button" class="secondary">Correct a line</button><button id="demo-erase" type="button" class="secondary">Delete my data</button></div></section>
<p id="demo-status" role="status" class="meta"></p>
${privacyDialog(true)}
<dialog id="demo-delete-dialog" class="privacy-dialog" aria-labelledby="demo-delete-title"><h2 id="demo-delete-title">Delete sample data?</h2><p>This clears the sample records and family setting for this demo session.</p><form method="dialog" class="actions"><button value="cancel" class="secondary" autofocus>Cancel</button><button value="delete" class="primary">Delete sample data</button></form></dialog>
</main>`;
}
