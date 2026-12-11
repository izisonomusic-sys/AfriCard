-- Keep Monerails as the default collection provider and make wallet refunds
-- explicitly idempotent. Do not modify existing payment intents or balances.
ALTER TABLE public.payment_intents
  ALTER COLUMN provider SET DEFAULT 'monerails';

CREATE OR REPLACE FUNCTION public.refund_virtual_number_wallet(
  p_user_id uuid,
  p_amount_xof bigint,
  p_reference text,
  p_description text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_wallet public.wallets%rowtype;
  v_balance bigint;
  v_existing bigint;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING errcode='42501';
  END IF;

  IF p_amount_xof <= 0 OR p_reference IS NULL OR length(p_reference) < 8 THEN
    RAISE EXCEPTION 'invalid_refund_request';
  END IF;

  SELECT * INTO v_wallet
  FROM public.wallets
  WHERE user_id=p_user_id AND currency='XOF'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;

  SELECT amount INTO v_existing
  FROM public.wallet_ledger
  WHERE reference=p_reference;

  IF FOUND THEN
    IF v_existing <> p_amount_xof THEN
      RAISE EXCEPTION 'idempotency_conflict';
    END IF;
  ELSE
    INSERT INTO public.wallet_ledger(
      wallet_id,user_id,kind,amount,currency,reference,description,metadata
    )
    VALUES(
      v_wallet.id,p_user_id,'refund',p_amount_xof,'XOF',
      p_reference,p_description,coalesce(p_metadata,'{}'::jsonb)
    );
  END IF;

  SELECT coalesce(sum(amount),0)::bigint INTO v_balance
  FROM public.wallet_ledger
  WHERE wallet_id=v_wallet.id;

  RETURN v_balance;
END;
$function$;

REVOKE ALL ON FUNCTION public.refund_virtual_number_wallet(uuid,bigint,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_virtual_number_wallet(uuid,bigint,text,text,jsonb) TO service_role;

-- Keep a card order in the one-at-a-time guard while a refund is unresolved.
DROP INDEX IF EXISTS public.card_orders_one_inflight_per_user_uidx;
CREATE UNIQUE INDEX card_orders_one_inflight_per_user_uidx
ON public.card_orders(user_id)
WHERE status IN ('pending_payment','payment_processing','payment_confirmed','card_processing','refund_pending');
