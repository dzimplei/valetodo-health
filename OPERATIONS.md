# Valetodo operation

Run the Node service under a dedicated account behind an HTTPS reverse proxy. Forward `/inbox` and its subpaths to the app and set `VALETODO_ORIGIN` to the public HTTPS origin. Serve `onboarding/index.html` at `/onboarding/`. `GET /inbox/healthz` returns the service health status.

Keep service credentials in the deployment environment. `VALETODO_STATE` sets the private runtime directory. On systemd, `STATE_DIRECTORY` takes precedence. The control database stores code proofs and session, invite, and device-token digests. Account data uses separate SQLite files and receipt directories. Receipt files, private settings, OAuth refresh tokens, and web push subscriptions use authenticated encryption with an account-derived key. The SQLite records and control metadata rely on storage-level protections. Back up the state directory and encryption keys together with restricted access.

## Sign-in and source connections

- **Resend** requires `VALETODO_RESEND_API_KEY`, restricted to sending on the verified domain, and `VALETODO_RESEND_FROM`. Set `VALETODO_PUBLIC_SIGNUP=1` to let anyone create a separate account after verifying their email and accepting the privacy notice. `VALETODO_OWNER_EMAIL` optionally grants administrator access to a specific verified address. An administrator can invite accounts when public signup is disabled.
- **Google** uses `VALETODO_GOOGLE_CLIENT_ID` and `VALETODO_GOOGLE_CLIENT_SECRET`. Register the two callback paths, `/inbox/google/callback/calendar` and `/inbox/google/callback/gmail`, on the configured public origin. Enable the Calendar API for calendar detection. Enable the Gmail API, meet the applicable Google restricted-scope requirements, and set `VALETODO_GMAIL_ENABLED=1` to offer Gmail. For a private Gmail pilot, set `VALETODO_GMAIL_ENABLED=pilot` and `VALETODO_GMAIL_PILOT_ACCOUNT` to the Salus account ID. Use `VALETODO_GOOGLE_OWNER_ONLY=1` to limit both connectors to the owner.
- **Google sign-in** uses the same web client. Register `/inbox/signin/google/callback` on the public origin and set `VALETODO_GOOGLE_SIGNIN=1`. Sign-in requests identity and email scopes. Use email-code sign-in for Google accounts created with a third-party address that Google does not manage.
- **Test setup** at `/inbox/test-setup` loads the original Salus sample household. The demo works without an account or connectors, uses sample receipts, runs in browser memory, and cannot call the production API. Run `npm run build` to produce both the service bundle and the demo assets under `public/test-setup/`.
- **Apple Pay** uses the iPhone Shortcuts Transaction trigger and a scoped token created in Connections. Use the connection's test signal before finishing setup. Web push devices subscribe individually. On iPhone, add Valetodo to the Home Screen before subscribing.
- **Provider portals** for Vhi, Laya, Irish Life Health and Revenue are linked from Connections and `/inbox/portals`. The optional `VALETODO_PRIVATE_BROWSER=1` owner pilot requires the Linux browser broker under `provider-browser/`. Saving a browser stores its approved-domain cookies under the account key. Session cookies are reusable for up to 24 hours, subject to the provider’s own expiry. Direct Revolut Open Banking and WhatsApp ingestion are pending.

Run `npm run build` before packaging the app or building the Chromium worker image. Deploy `public/astryx.css` and `public/fonts/` with the app bundle. Build the worker from `provider-browser/`, including the generated `demo-theme.css` and font license.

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

Install the sources from `copilot-worker/` at `/srv/salus-copilot`. Install the Codex CLI at `/usr/local/bin/codex` and start `salus-copilot.service`. Set `VALETODO_CODEX_SOCKET=/run/salus-copilot/agent.sock`. Set `VALETODO_CODEX_API_KEY` to a dedicated service credential authorized for the GPT-6.1 Sol model. The default Responses gateway is `https://api.openai.com/v1`. Set `VALETODO_CODEX_BASE_URL=https://dzimplei.app/router/v1` to use the Jimply gateway with its service credential. Codex starts an ephemeral thread with medium reasoning effort. Keep the key out of source and logs. For the server’s existing Codex login, set `VALETODO_CODEX_USE_SERVER_LOGIN=1` and set the broker’s `SALUS_CODEX_AUTH_FILE` to that login’s protected auth.json path. The broker gives each run a temporary access-only copy. Renew the server login when its access token expires.

The supervisor starts a separate systemd Linux identity for each active account. The agent uses the receipt skill and the account's private browser. PNG, JPEG and WebP images can be sent to the model. Browser.js provider sign-ins continue in headless Chromium using the encrypted account-scoped session.

Guests can run the built-in sample receipt at `/inbox/claim-demo`. The page streams the sample insurer and Revenue browser tabs as the agent works, including for signed-in users who upload a test receipt. The server uses a fresh sandbox per guest run, keeps guest results out of account storage and allows one concurrent guest claim. The deployment limits public usage to 20 runs every 24 hours while the service is running. The page shows confirmed sample references and the Codex session ID for the insurer step.

For a real visit, the browser fills approved values and transfers the original receipt into the insurer's upload field. Resolve an uncertain submission in the insurer portal before retrying. After an approved Revenue receipt upload, the account holder reviews and signs the return in myAccount. Install `/usr/bin/convert` for oversized receipt images.

## Fee payments

Configure `VALETODO_STRIPE_KEY` with a restricted Stripe key that can create, read, and expire Checkout Sessions. Use Stripe test credentials for local testing. Set `VALETODO_STRIPE_WEBHOOK_SECRET` to the signing secret of the same-mode endpoint at `POST /inbox/stripe/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.expired`.

The service computes 5% of recorded final insurer reimbursement and user-confirmed tax relief, with a €0.50 minimum checkout balance. The account holder starts checkout from the inbox. Stripe receives the fee amount and opaque checkout reference.
