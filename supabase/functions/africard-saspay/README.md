# AfriCart SasPay deposits

This function is the isolated first phase of the SasPay integration. It does not replace the existing Monerails function and is not yet wired into the public deposit form.

## Supabase secrets

Set these in Supabase Dashboard → Edge Functions → Secrets:

- `SASPAY_API_KEY`: start with `sk_test_...`
- `SASPAY_WEBHOOK_SECRET`: signing secret created in the SasPay merchant dashboard
- `APP_URL`: public AfriCart URL (reserved for subsequent checkout/return wiring)

Never put secrets in GitHub or the browser.

## SasPay webhook

Create the webhook in the SasPay dashboard with the event `transaction.success` and this URL:

`https://hytgdeihbaqmgynojmrk.supabase.co/functions/v1/africard-saspay?webhook=1`

The handler checks the timestamp (±300 seconds) and HMAC-SHA256 signature over the raw request body before verifying the payment through SasPay.

## Actions

Call the Edge Function with a signed-in AfriCart user's JWT:

- `health`
- `countries`
- `rates`
- `create_deposit` with `amount_xof`, `country`, `network`, `phone`, `customer_name`, `idempotency_key`
- `verify_payment` with `payment_intent_id`

Only a verified `SUCCESS` status can credit the wallet. Pending, failed, duplicate and uncertain outcomes do not create another credit.

## Database

Apply `credit_wallet_deposit.sql` in the project database. The function is restricted to `service_role`; it inserts a unique ledger reference and updates the payment intent atomically.

## Not yet enabled in the UI

The existing deposit form still calls `africard-monerails`. Do not switch the UI until the SasPay test key has been added, the actual Togo network codes have been read from `rates`, and a sandbox payment + webhook + wallet-ledger test has passed.
