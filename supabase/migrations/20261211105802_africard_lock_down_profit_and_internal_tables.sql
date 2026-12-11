-- Lock down internal AfriCard profit and webhook tables.
REVOKE ALL PRIVILEGES ON TABLE public.africard_profit_ledger FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.africard_profit_withdrawals FROM anon, authenticated;

-- These SECURITY DEFINER functions are trigger-only, not public RPC endpoints.
REVOKE ALL PRIVILEGES ON FUNCTION public.africard_record_card_profit() FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.africard_record_card_transaction_fee_profit() FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.africard_record_crypto_profit() FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON FUNCTION public.africard_record_virtual_number_profit() FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS africard_profit_withdrawals_requested_by_idx
  ON public.africard_profit_withdrawals (requested_by);
CREATE INDEX IF NOT EXISTS africard_profit_withdrawals_approved_by_idx
  ON public.africard_profit_withdrawals (approved_by);

-- Internal event/audit queues are server-only; RLS remains enabled.
REVOKE ALL PRIVILEGES ON TABLE public.audit_logs FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.didit_webhook_events FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.monerails_webhook_events FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.provider_events FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.quidax_ramp_webhook_events FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.yellowcard_customer_kyc FROM anon, authenticated;
