-- Set the administrator-configured minimum crypto platform fee to 100 XOF.
-- This changes only the stored fee floor; live provider pricing remains disabled.
update public.crypto_exchange_margin_policy
set minimum_fee_xof = 100,
    updated_at = now()
where policy_key = 'default';
