# AfriCart — SasPay LIVE deposits

The AfriCart wallet deposit form is wired to the isolated `africard-saspay` Edge Function. The production provider mode is LIVE; do not configure a test API key.

## Required Supabase Edge Function secrets

Set these in Supabase Dashboard → Edge Functions → Secrets:

- `SASPAY_API_KEY`: production key beginning with `sk_live_`
- `SASPAY_WEBHOOK_SECRET`: signing secret generated when the webhook is created in the SasPay merchant dashboard

Never commit secrets to GitHub or expose them in browser code. `APP_URL` is not required by this function.

## SasPay webhook

Configure the webhook in the LIVE SasPay merchant dashboard:

`https://hytgdeihbaqmgynojmrk.supabase.co/functions/v1/africard-saspay?webhook=1`

Subscribe to `transaction.success`. The endpoint acknowledges provider registration probes without financial side effects. Actual transaction notifications require a valid timestamp and HMAC-SHA256 signature over `timestamp + "." + raw_body`; the handler then independently verifies the payment with SasPay before crediting the wallet.

## Edge Function actions

Call with an authenticated AfriCart user session:

- `health` — reports whether the API key and webhook secret are configured and detects LIVE mode from the key prefix.
- `countries`
- `rates`
- `create_deposit` with `amount_xof`, `country`, `network`, `phone`, `customer_name`, and `idempotency_key`
- `verify_payment` with `payment_intent_id`

The UI only offers networks discovered from the merchant rates response and does not redirect to a hosted checkout. If SasPay returns a non-empty `checkout_url`, the UI warns that the selected rail is incompatible with the no-redirect flow.

## Wallet credit safeguards

Only a provider-verified `SUCCESS` in XOF can credit the wallet. The charged amount must match the original payment intent; the net amount and provider fee must reconcile. The SQL routine is idempotent, locks the payment intent, writes a unique ledger reference, and is executable only by `service_role`. Duplicate notifications cannot create duplicate credits.

## Production validation

The Edge Function is deployed. The frontend changes are intended for the production `main` branch. Before announcing full payment readiness, perform one small, controlled LIVE Mobile Money payment with the account owner's explicit approval and verify the provider status, webhook signature, payment intent, and wallet ledger entry. Never simulate a successful payment or credit a wallet manually.
