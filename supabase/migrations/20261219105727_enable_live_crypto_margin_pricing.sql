-- AfriCard's agreed server-side crypto pricing: 2% buy, 1.5% sell, 100 XOF minimum.
-- This enables fee calculation only. Actual Yellow Card order creation remains separately
-- gated by YELLOWCARD_TRANSACTIONS_ENABLED until Production/KYB/webhooks are ready.
update public.crypto_exchange_margin_policy
set buy_margin_bps = 200,
    sell_margin_bps = 150,
    minimum_fee_xof = 100,
    live_pricing_enabled = true,
    updated_at = now()
where policy_key = 'default';
