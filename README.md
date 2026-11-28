# Valetodo Health

Valetodo helps people in Ireland collect medical receipts, track health insurance claims, and prepare health-expense records for Revenue. It uses email-code sign-in, account-scoped storage, and an inbox for visits, receipts, settlements, and Stripe fee payments. [Open Valetodo](https://valetodo.dzimplei.com/inbox) · [Connection guide](https://valetodo.dzimplei.com/onboarding/)

## Run locally

Use Node.js 22.13 or later. The server uses Node's built-in SQLite module.

```sh
npm ci
npm run build
cp .env.example .env
npm start
```

Open [the local inbox](http://localhost:5292/inbox) or [the synthetic demo](http://localhost:5292/inbox/privacy-demo). Set the Resend and owner variables from [the operations guide](OPERATIONS.md) to sign in by email. The demo needs no external accounts.

Run `npm test` with Python 3 installed to check sign-in, receipt upload, account isolation, fee calculation, duplicate checkout handling, and Stripe webhook reconciliation. The test uses temporary data and mocks Resend and Stripe.

## Source layout

| Path | Contents |
| --- | --- |
| `src/` | Inbox, authentication, connections, receipt and claim records, notifications, tax drafts, and billing |
| `migrations/` | SQLite migrations applied when the app opens an account database |
| `public/` | Static inbox assets and web push service worker |
| `onboarding/` | Static connection guide served separately at `/onboarding/` |
| `provider-browser/` | Optional owner-pilot browser broker for user-operated provider sign-in |

The build generates `server.mjs` and `public/app.js`. The app serves `/inbox` on loopback. A deployment serves the onboarding guide separately and forwards `/inbox` routes to the Node process.
