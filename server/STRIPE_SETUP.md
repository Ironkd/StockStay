# Stripe Billing Setup (Stock Stay Starter and Pro)

This guide walks you through configuring Stripe so "Upgrade to Pro" and subscription management work.

## 1. Stripe account and keys

1. Create or sign in at [Stripe Dashboard](https://dashboard.stripe.com).
2. Get your **Secret key**: Developers → API keys → Secret key (`sk_test_...` for test, `sk_live_...` for production).
3. Add to `server/.env`:
   ```env
   STRIPE_SECRET_KEY=sk_test_xxxx
   ```

## 2. Create the Pro product and price

1. In Stripe: **Products** → **Add product**.
2. Name: e.g. **StockStay Pro**.
3. Add a **Price**:
   - Type: **Recurring**.
   - Billing period: **Monthly** (or Annual if you prefer).
   - Amount: e.g. **$29** (or match your pricing page).
4. Save. Copy the **Price ID** (starts with `price_`).
5. Add to `server/.env`:
   ```env
   STRIPE_PRO_PRICE_ID=price_xxxx
   ```

## 3. Webhook (required for subscription sync)

Stripe will call your server when a subscription is created, updated, or canceled so the app can update the team’s plan and warehouse limits.

### Local development (Stripe CLI)

1. Install [Stripe CLI](https://stripe.com/docs/stripe-cli).
2. Login: `stripe login`.
3. Forward webhooks to your local server:
   ```bash
   stripe listen --forward-to localhost:3000/api/billing/webhook
   ```
4. The CLI will print a **webhook signing secret** (`whsec_...`). Add it to `server/.env`:
   ```env
   STRIPE_WEBHOOK_SECRET=whsec_xxxx
   ```
5. Restart your server and trigger a test checkout; the CLI will forward the event to `localhost:3000/api/billing/webhook`.

### Production

1. Stripe Dashboard → **Developers** → **Webhooks** → **Add endpoint**.
2. Endpoint URL: `https://your-api-domain.com/api/billing/webhook`.
3. Events to send:  
   - `customer.subscription.created`  
   - `customer.subscription.updated`  
   - `customer.subscription.deleted`
4. After creating the endpoint, open it and reveal the **Signing secret** (`whsec_...`).
5. Set in your production environment:
   ```env
   STRIPE_WEBHOOK_SECRET=whsec_xxxx
   ```

## 4. Price IDs: one per plan and billing period

Create a recurring price in Stripe for each option you sell (amounts must match `plan-limits.json`: Starter $18/month, $180/year; Pro $39/month, $390/year) and set:

- `STRIPE_STARTER_PRICE_ID` – Starter monthly
- `STRIPE_STARTER_ANNUAL_PRICE_ID` – Starter yearly
- `STRIPE_PRO_PRICE_ID` – Pro monthly
- `STRIPE_PRO_ANNUAL_PRICE_ID` – Pro yearly

The customer chooses the plan and Monthly/Yearly in **Settings → Billing & Plan** before Checkout. There is **no fallback**: an option with no price is shown as "Not available yet" and the API refuses it (it never quietly bills monthly instead of yearly, or Pro instead of Starter). Set only the ones you want to sell. Test mode and live mode have different price ids, so each environment needs its own.

## 4b. Extra user add-on ($5/user/month)

Starter (3 users) and Pro (5 users) can add extra user slots at **$5/month per slot** (Starter: max 2 extra, Pro: max 3 extra). To enable this:

1. In Stripe: **Products** → **Add product**.
2. Name: e.g. **StockStay Extra User**.
3. Add a **Price**:
   - Type: **Recurring**.
   - Billing period: **Monthly**.
   - Amount: **$5** (or your chosen amount).
4. Save. Copy the **Price ID** (starts with `price_`).
5. Add to `server/.env`:
   ```env
   STRIPE_EXTRA_USER_PRICE_ID=price_xxxx
   ```
6. The app will add this as a **subscription item** when an owner changes extra user slots (e.g. in Settings). The webhook already syncs `extraUserSlots` from the subscription’s extra-user line item.

**API:** Team owners can set the number of extra slots with `PATCH /api/billing/extra-user` and body `{ "quantity": 0 }` (0, 1, or 2 for Starter; 0, 1, 2, or 3 for Pro). The server updates the Stripe subscription and the DB.

## 5. Free trial (Pro and Starter) → then auto-charge

**Default behavior:** a customer's first subscription (Pro or Starter) gets a free trial whose length is `trialDays` in `plan-limits.json` (14 days). The customer enters their card at checkout; Stripe does not charge until the trial ends, then bills monthly (or yearly) as usual.

The trial length is decided **on the server**, never by the browser: someone who has had a Stripe subscription before gets no second trial, and someone partway through an app trial gets only the days they have left.

**Optional – app-only trial (no card):** the API also supports `POST /api/team/start-trial` (no Stripe, no card). That is independent of the Stripe trial above.

## 6. Environment summary

In `server/.env` you should have:

| Variable | Required | Description |
|----------|----------|-------------|
| `APP_ENV` | Yes (deployed) | `local`, `staging` or `production`. Decides which Stripe mode is allowed (below). |
| `STRIPE_SECRET_KEY` | Yes (for billing) | `sk_test_…` for local/staging, `sk_live_…` for production. **A key of the wrong mode stops the server at startup.** |
| `STRIPE_WEBHOOK_SECRET` | Yes (for sync) | Webhook signing secret of the same mode (CLI for dev, Dashboard for staging/prod). |
| `STRIPE_STARTER_PRICE_ID` | For Starter | Starter monthly. |
| `STRIPE_STARTER_ANNUAL_PRICE_ID` | For yearly Starter | Starter yearly. |
| `STRIPE_PRO_PRICE_ID` | For Pro | Pro monthly. |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | For yearly Pro | Pro yearly. |
| `STRIPE_EXTRA_USER_PRICE_ID` | No | Extra user add-on ($5/mo per slot). Required for add/remove extra user slots in Settings. |

**Stripe mode follows `APP_ENV`** (`stripeConfig.js`): `production` accepts only live keys; `staging`/`local` accept only test keys. On a mismatch the server prints `FATAL: …` (never the key) and exits; as a second guard the Stripe client is not created, so checkout/portal/plan changes return 503. On staging and local the app shows "Test mode: … card 4242 4242 4242 4242" above the plan picker (`GET /api/billing/config` → `testMode`).

Without the key and at least one price, the plan picker shows "Not available yet" and the billing endpoints return a "Billing is not configured" 503. Without `STRIPE_EXTRA_USER_PRICE_ID`, extra user slot changes will fail with a configuration error.

## 7. Database migration

After adding the Stripe fields to the Prisma schema, run:

```bash
cd server
npx prisma migrate deploy
```

(Or `npx prisma migrate dev` for a new migration in development.)

## 8. Flow overview

- **Choose a plan**: every upgrade prompt opens Settings → Billing & Plan (`/settings?tab=billing&plan=pro&period=annual`). The owner picks Starter or Pro and Monthly or Yearly.
  - **No subscription yet** → `POST /api/billing/create-checkout-session` `{ plan, billingPeriod }` → Stripe Checkout (with the trial) → back to Settings.
  - **Already subscribed** → `POST /api/billing/change-plan` `{ plan, billingPeriod }` swaps the plan price on the same subscription (prorated). Going from Pro to Starter trims extra users above Starter's maximum. Nothing to enter on Stripe, no second subscription.
  - **Back to Free** → cancel in **Manage subscription** (Stripe customer portal).
- **Manage subscription**: opens Stripe's Customer Portal (payment method, invoices, cancel). Portal settings are per mode: save a configuration in Test mode for staging and in Live mode for production.
- **Webhook**: Stripe sends `customer.subscription.created/updated/deleted` to `/api/billing/webhook`. The server updates the organization's `plan`, `maxProperties`, `extraUserSlots`, `billingInterval` and Stripe fields. The plan is read from the price on the subscription (so a change made in the portal is correct), with the `plan` metadata as fallback.

## 8b. Customer Portal configuration (monthly/yearly, cancel, downgrade)

So that "Manage subscription" shows **monthly and yearly** options and allows **cancel** and **downgrade**:

1. Stripe Dashboard → **Settings** → **Billing** → **Customer portal**.
2. Under **Products**, add the products/prices you want customers to see (e.g. Pro monthly, Pro annual, Starter monthly, Starter annual). Customers can then subscribe or switch between them.
3. Enable **Customers can cancel their subscriptions** (and optional cancellation reasons).
4. Optionally configure a **Cancellation** flow (e.g. downgrade to Free or Starter before canceling).

After saving, opening "Manage subscription" from the app will show these options on the Stripe-hosted page.

## 9. Testing

- Use **test mode** keys (`sk_test_...`, `price_...` from test mode) and Stripe test cards (e.g. `4242 4242 4242 4242`).
- After a test subscription is created, check the Organization row in the DB: `plan` should be the plan you picked, `maxProperties` 3 (Starter) or 10 (Pro), `billingInterval` `month` or `year`, `stripeCustomerId` and `stripeSubscriptionId` set.
- Change plan in Settings (upgrade, downgrade, Monthly ↔ Yearly) and check the same subscription id now has the new price in the Stripe Dashboard.
- Cancel the subscription in the Customer Portal or in the Stripe Dashboard; the webhook should set the organization back to `plan: free`, `maxProperties: 1`.
- Test cards: `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` declines, `4000 0025 0000 3155` asks for 3-D Secure (any future expiry, any CVC).
