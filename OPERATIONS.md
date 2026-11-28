# Valetodo operation

Run the Node service under a dedicated account behind an HTTPS reverse proxy. Forward `/inbox` and its subpaths to the app and set `VALETODO_ORIGIN` to the public HTTPS origin. Serve `onboarding/index.html` at `/onboarding/`. `GET /inbox/healthz` returns the service health status.

Keep service credentials in the deployment environment. `VALETODO_STATE` sets the private runtime directory. On systemd, `STATE_DIRECTORY` takes precedence. The control database stores code proofs and session, invite, and device-token digests. Account data uses separate SQLite files and receipt directories. Receipt files, private settings, OAuth refresh tokens, and web push subscriptions use authenticated encryption with an account-derived key. The SQLite records and control metadata rely on storage-level protections. Back up the state directory and encryption keys together with restricted access.

## Sign-in and source connections

- **Resend** requires `VALETODO_RESEND_API_KEY`, restricted to sending on the verified domain, and `VALETODO_RESEND_FROM`. Set `VALETODO_OWNER_EMAIL` for first owner sign-in. The owner can invite other accounts from Connections.
- **Google** uses `VALETODO_GOOGLE_CLIENT_ID` and `VALETODO_GOOGLE_CLIENT_SECRET`. Register the two callback paths, `/inbox/google/callback/calendar` and `/inbox/google/callback/gmail`, on the configured public origin. Enable the Calendar API for calendar detection. Enable the Gmail API, meet the applicable Google restricted-scope requirements, and set `VALETODO_GMAIL_ENABLED=1` to offer Gmail. Use `VALETODO_GOOGLE_OWNER_ONLY=1` to limit OAuth during a pilot.
- **Apple Pay** uses the iPhone Shortcuts Transaction trigger and a scoped token created in Connections. Use the connection's test signal before finishing setup. Web push devices subscribe individually. On iPhone, add Valetodo to the Home Screen before subscribing.
- **Provider portals** are linked from Connections and `/inbox/portals`. The optional `VALETODO_PRIVATE_BROWSER=1` owner pilot also requires the separate Linux browser broker under `provider-browser/`. Direct Revolut Open Banking, WhatsApp ingestion, and automatic portal submissions are pending.

## Fee payments

Configure `VALETODO_STRIPE_KEY` with a restricted Stripe key that can create, read, and expire Checkout Sessions. Use Stripe test credentials for local testing. Set `VALETODO_STRIPE_WEBHOOK_SECRET` to the signing secret of the same-mode endpoint at `POST /inbox/stripe/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.expired`.

The service computes 5% of recorded final insurer reimbursement and user-confirmed tax relief, with a €0.50 minimum checkout balance. The account holder starts checkout from the inbox. Stripe receives the fee amount and opaque checkout reference.
