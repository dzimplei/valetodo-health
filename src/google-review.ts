import { renderButton } from "./salus-html";

const home = "/inbox/google/about";
const privacy = "/inbox/google/privacy";
const jimply = "https://dzimplei.app/dzimplei/";
const shell = (content:string) => `<main class="app auth privacy-page">
<header class="topbar"><a href="${home}">dzimplei</a><a href="${privacy}">Google data privacy</a></header>
<section class="detail auth-card">${content}</section></main>`;

export function googleReviewHome() {
  return shell(`<h1>dzimplei</h1>
<p>dzimplei operates Jimply and Salus Health. Connecting Google is optional in both apps.</p>
<div class="privacy-scroll">
<section><h2>Jimply</h2>
<p>Jimply is an assistant for everyday work. When you connect Google Workspace, Jimply can work with Gmail, Google Calendar and documents you create with it in Drive.</p>
${renderButton({label:"Open Jimply",href:jimply})}</section>
<section><h2>Salus Health</h2>
<p>Salus helps you organise healthcare receipts, track expenses and prepare insurer claims for review. An optional Google connection can find healthcare appointments and remind you to add a receipt after the appointment.</p>
${renderButton({label:"Open Salus Health",href:"/inbox"})}</section>
<section><h2>Privacy</h2>
<p>Read how both apps access, use and store <a href="${privacy}">Google user data</a>.</p></section>
</div>`);
}

export function googleReviewPrivacy() {
  return shell(`<h1>Google user data privacy</h1>
<p>This notice covers how dzimplei handles Google user data in Jimply and Salus Health. Google sign-in uses your Google account identifier and verified email to authenticate your account. You authorise Gmail, Calendar or Drive access separately in Google’s consent screen.</p>
<div class="privacy-scroll">
<section id="jimply"><h2>Jimply</h2>
<p>Jimply uses <code>gmail.modify</code> to read, search, label and send email on your behalf. Its optional mail triage reads message details to identify items that need your attention. Jimply uses <code>calendar</code> to list and create events and <code>drive.file</code> to open files that it creates in your Drive.</p>
<p>When you ask an agent to work with Google content, the content it reads can enter the conversation and be sent to the model provider configured for that chat. If you enable AI mail triage, the sender, subject and a short snippet can go to its triage model via OpenRouter. You can switch off triage in Jimply settings.</p>
<p>Jimply retains your Google address and credentials while the connection is active. Google content can remain in conversations, notes or to-dos you create. Disconnect Google in Settings under Plugins to remove its saved credentials and stop future access. You can delete saved conversations or notes in Jimply.</p>
</section>
<section id="salus"><h2>Salus Health</h2>
<p>Salus uses <code>gmail.readonly</code> to search recent Gmail messages with calendar invitation attachments. It checks the sender and invitation details to identify healthcare appointments and cancellations. Salus uses <code>calendar.events.readonly</code> to check event titles, times and statuses on your primary calendar.</p>
<p>Salus retains the appointment time, healthcare category and a hashed event identifier to avoid duplicate reminders. It processes Gmail messages and calendar attachments on the Salus server and keeps the Google refresh credential encrypted for your account. Raw Gmail messages and invitation attachments are used for appointment detection and are excluded from the Codex receipt workflow.</p>
<p>Disconnect Gmail and Calendar in <a href="/inbox/connections?step=sources">Salus Connections</a> to stop new reads and remove saved Google credentials. You can request removal of previously imported data. Read the <a href="/inbox/privacy">Salus privacy notice</a> for details about receipts and claims.</p>
</section>
<section><h2>Your choices</h2>
<p>Manage or revoke either connection from your <a href="https://myaccount.google.com/permissions" rel="noopener noreferrer">Google Account permissions</a>. Contact <a href="mailto:mail@dzimplei.com">mail@dzimplei.com</a> to request access, correction or deletion of data relating to your account.</p>
<p>Our use of information received from Google Workspace scopes adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer">Google API Services User Data Policy</a>, including its <a href="https://developers.google.com/terms/api-services-user-data-policy#additional_requirements_for_specific_api_scopes" rel="noopener noreferrer">Limited Use requirements</a>.</p>
</section>
</div>`);
}
