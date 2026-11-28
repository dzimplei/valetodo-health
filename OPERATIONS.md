# Valetodo operation

Run the Node service under a dedicated account behind an HTTPS reverse proxy. Forward `/inbox` and its subpaths to the app and set `VALETODO_ORIGIN` to the public HTTPS origin. Serve `onboarding/index.html` at `/onboarding/`. `GET /inbox/healthz` returns the service health status.

Keep service credentials in the deployment environment. `VALETODO_STATE` sets the private runtime directory. On systemd, `STATE_DIRECTORY` takes precedence. The control database stores code proofs and session, invite, and device-token digests. Account data uses separate SQLite files and receipt directories. Receipt files, private settings, OAuth refresh tokens, and web push subscriptions use authenticated encryption with an account-derived key. The SQLite records and control metadata rely on storage-level protections. Back up the state directory and encryption keys together with restricted access.

## Sign-in and source connections

- **Resend** requires `VALETODO_RESEND_API_KEY`, restricted to sending on the verified domain, and `VALETODO_RESEND_FROM`. Set `VALETODO_PUBLIC_SIGNUP=1` to let anyone create a separate account after verifying their email and accepting the privacy notice. `VALETODO_OWNER_EMAIL` optionally grants administrator access to a specific verified address. An administrator can invite accounts when public signup is disabled.
- **Google** uses `VALETODO_GOOGLE_CLIENT_ID` and `VALETODO_GOOGLE_CLIENT_SECRET`. Register the two callback paths, `/inbox/google/callback/calendar` and `/inbox/google/callback/gmail`, on the configured public origin. Enable the Calendar API for calendar detection. Enable the Gmail API, meet the applicable Google restricted-scope requirements, and set `VALETODO_GMAIL_ENABLED=1` to offer Gmail. Use `VALETODO_GOOGLE_OWNER_ONLY=1` to limit OAuth during a pilot.
- **Google sign-in** uses the same web client. Register `/inbox/signin/google/callback` on the public origin and set `VALETODO_GOOGLE_SIGNIN=1`. Sign-in requests identity and email scopes. Use email-code sign-in for Google accounts created with a third-party address that Google does not manage.
- **Test setup** at `/inbox/test-setup` loads the original Salus sample household. The demo works without an account or connectors, uses sample receipts, runs in browser memory, and cannot call the production API. Run `npm run build` to produce both the service bundle and the demo assets under `public/test-setup/`.
- **Apple Pay** uses the iPhone Shortcuts Transaction trigger and a scoped token created in Connections. Use the connection's test signal before finishing setup. Web push devices subscribe individually. On iPhone, add Valetodo to the Home Screen before subscribing.
- **Provider portals** for Vhi, Laya, Irish Life Health and Revenue are linked from Connections and `/inbox/portals`. The optional `VALETODO_PRIVATE_BROWSER=1` owner pilot requires the Linux browser broker under `provider-browser/`. Saving a browser stores its approved-domain cookies under the account key. Session cookies are reusable for up to 24 hours, subject to the provider’s own expiry. Direct Revolut Open Banking and WhatsApp ingestion are pending.

On Oracle Linux, prepare the broker’s Chromium seccomp profile from Podman’s installed profile. Chromium uses `chroot` inside its own user namespace to start its sandbox. The worker continues to run with all container capabilities dropped.

```sh
jq '(.syscalls[] | select(.names | index("chroot")) | .names) |= map(select(. != "chroot"))
  | .syscalls |= map(select(.names | length > 0))
  | .syscalls += [{"names":["chroot"],"action":"SCMP_ACT_ALLOW","args":[]}]' \
  /usr/share/containers/seccomp.json > chromium-seccomp.json
sudo install -m 0644 chromium-seccomp.json /srv/valetodo-browser/chromium-seccomp.json
```

## Puter Browser.js on Salus

Build the shell from Browser.js commit `75282df8fafc4b741d49125b5806703ceb0cc0b7`. Use Node 24 and pnpm 10.12.1. In a fresh upstream checkout at that commit, run:

```sh
python3 /path/to/salus/puter-browser/prepare.py .
VITE_SALUS_PARENT_ORIGIN=https://salus.dzimplei.com \
  VITE_ISOLATION_ORIGIN=https://salus-frame.dzimplei.com \
  ./cv build chrome
python3 /path/to/salus/puter-browser/package.py . /tmp/salus-puter \
  https://salus.dzimplei.com https://salus-frame.dzimplei.com
```

Install the packaged directory at `/srv/valetodo-health/puter` or set `VALETODO_PUTER_ASSETS`. Set `VALETODO_PUTER_ORIGIN=https://salus-browser.dzimplei.com` and `VALETODO_PUTER_SANDBOX=https://salus-frame.dzimplei.com`. The application checks the package manifest against its configured public URL and sandbox origin.

Deploy `puter-browser/wrangler.toml` in the Cloudflare account for `dzimplei.com`. The routes require proxied DNS for the shell and one-level generated sandbox hostnames. They serve static assets only. The authenticated WebSocket relay connects directly to Salus. Browser sessions use distinct sandbox hostnames, and **Save and close** keeps allowed provider cookies encrypted with the Salus account for use by the claim runner.

With `VALETODO_PUTER_ENABLED=0`, verify the deployed shell over HTTPS and check its CSP for the configured Salus origin. Set `VALETODO_PUTER_ENABLED=1` once the public routes are reachable and confirm that a signed-in Salus account sees the provider page directly. Vhi, Laya and Revenue use Puter for sign-in. Irish Life Health opens in Chromium while its login compatibility is unresolved. Receipt uploads and tax-return review continue in Chromium.

## Claim runner

Install the `copilot-worker/` package at `/srv/salus-copilot` with `npm ci`, then install and start `salus-copilot.service`. Set `VALETODO_COPILOT_SOCKET=/run/salus-copilot/agent.sock`. Connections accepts an account-specific fine-grained personal GitHub token with Copilot Requests permission. Connections checks the token, selects an available Copilot model with vision and saves both under the account key. `VALETODO_COPILOT_MODEL` overrides model selection. Never place a token in the source or logs.

The supervisor uses a separate systemd Linux identity derived from the authenticated Salus account for each active worker. The worker's runtime directory lasts for the run. It starts a native GitHub Copilot session, selects the Salus Receipt Agent, and preloads the receipt skill. PNG, JPEG and WebP images can be sent as Copilot attachments. The agent's only claim tool delegates to the already-open private browser using the app's approval and portal guards. Browser.js sign-ins are saved via the existing account-scoped cookie handoff and rehydrated in headless Chromium for the claim. The receipt, token and session are scoped to that account, and its case view shows the session ID, action names and reply.

Guests can open `/inbox/claim-demo` and run a claim with the built-in receipt and sample insurer. Use `VALETODO_DEMO_COPILOT_TOKEN` for a dedicated GitHub token authorised for guest use. With no deployment token, the guest can use their own token for one run without creating a Salus account. Each run uses a fresh sandbox, and guest tokens and results are kept out of account storage. The server limits guests to one concurrent claim and limits the shared token to 20 runs per process uptime day.

Signed-in users with access to the private browser and model can run a synthetic browser claim at `/inbox/claim-demo`. The configured model operates the bundled sample insurer in a separate Linux Chromium worker. The page shows the live browser and its confirmation, settlement, and balance. The worker uses an empty network allowlist and writes no real visit, claim, or tax record.

For a real visit, **Open insurer with receipt** opens the account's private browser. **Attach Valetodo receipt** transfers the selected original to the provider's upload field. The transfer reads the encrypted account-scoped receipt and hands Chromium the bytes in memory. The visit and selected receipt must belong to the signed-in account.

**Submit claim** uses the shared Jimply model gateway. GitHub Copilot connects over the loopback Chat Completions endpoint. Other configured models use the loopback Responses endpoint. Provision a dedicated inference key in `VALETODO_PROVIDER_KEY` restricted to the selected model in `VALETODO_PROVIDER_MODEL` and connection in `VALETODO_PROVIDER_CONNECTION`. The model receives the treatment category and a limited list of supported portal actions. The browser fills the member’s approved values and attaches the retained receipt locally. Set `VALETODO_PRIVATE_BROWSER_USERS=1` to enable private browsers for invited accounts.

Resolve an uncertain submission in the insurer portal before retrying. Once a final insurer outcome is entered, any unreimbursed balance appears for eligibility review. The Revenue draft records reviewed amounts.

**Read with Copilot** sends an explicitly selected PNG, JPEG or WebP image to the configured GitHub Copilot model through Jimply. The user confirms or edits the extracted details and the browser uploads the original attachment. The test claim can use that same screenshot in the synthetic insurer and Revenue sandboxes.

**Add receipt to Revenue with Copilot** records one approved general health expense and its reimbursement in myAccount’s Receipts Tracker. It uses the same private Chromium session, pauses for sign-in or unfamiliar controls, and records confirmed and uncertain upload outcomes separately to guard against duplicate receipts. The account holder completes the final declaration and signature in myAccount. Install `/usr/bin/convert` (ImageMagick) for browser-compatible downsizing of oversized receipt images.

## Fee payments

Configure `VALETODO_STRIPE_KEY` with a restricted Stripe key that can create, read, and expire Checkout Sessions. Use Stripe test credentials for local testing. Set `VALETODO_STRIPE_WEBHOOK_SECRET` to the signing secret of the same-mode endpoint at `POST /inbox/stripe/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.expired`.

The service computes 5% of recorded final insurer reimbursement and user-confirmed tax relief, with a €0.50 minimum checkout balance. The account holder starts checkout from the inbox. Stripe receives the fee amount and opaque checkout reference.
