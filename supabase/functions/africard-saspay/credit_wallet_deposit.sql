create or replace function public.saspay_credit_wallet_deposit(
  p_payment_intent_id uuid,
  p_provider_payment_id text,
  p_charged_xof bigint,
  p_provider_fee_xof bigint,
  p_net_xof bigint,
  p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.payment_intents%rowtype;
  v_wallet public.wallets%rowtype;
  v_balance bigint;
  v_fee record;
  v_collected bigint := 0;
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;

  select * into v_intent from public.payment_intents where id = p_payment_intent_id for update;
  if not found then raise exception 'payment_intent_not_found'; end if;
  if v_intent.provider <> 'saspay' or v_intent.purpose <> 'wallet_deposit' or v_intent.currency <> 'XOF' then
    raise exception 'invalid_saspay_payment_intent';
  end if;

  if v_intent.status = 'succeeded' then
    select coalesce(sum(l.amount), 0)::bigint into v_balance
    from public.wallet_ledger l
    where l.wallet_id = (select id from public.wallets where user_id = v_intent.user_id and currency = 'XOF' limit 1);
    return jsonb_build_object('duplicate', true, 'balance_xof', v_balance);
  end if;

  if p_charged_xof <= 0 or p_charged_xof <> v_intent.amount or p_provider_fee_xof < 0 or p_net_xof <= 0 or p_charged_xof - p_provider_fee_xof <> p_net_xof then
    raise exception 'invalid_saspay_amounts';
  end if;

  select * into v_wallet from public.wallets where user_id = v_intent.user_id and currency = 'XOF' for update;
  if not found then raise exception 'wallet_not_found'; end if;

  insert into public.wallet_ledger(wallet_id,user_id,kind,amount,currency,reference,description,metadata)
  values(v_wallet.id,v_intent.user_id,'deposit',p_net_xof,'XOF','saspay-deposit:' || p_payment_intent_id::text,
    'Dépôt Mobile Money SasPay confirmé (net après frais fournisseur)',
    jsonb_build_object('provider','saspay','payment_id',p_provider_payment_id,'charged_xof',p_charged_xof,'provider_fee_xof',p_provider_fee_xof,'net_xof',p_net_xof))
  on conflict(reference) do nothing;

  update public.payment_intents
  set status='succeeded',provider_reference=p_provider_payment_id,credited_amount=p_net_xof,provider_fee=p_provider_fee_xof,
      callback_verified_at=now(),metadata=coalesce(metadata,'{}'::jsonb) || coalesce(p_payload,'{}'::jsonb) ||
      jsonb_build_object('provider','saspay','charged_xof',p_charged_xof,'provider_fee_xof',p_provider_fee_xof,'net_xof',p_net_xof),
      updated_at=now()
  where id=p_payment_intent_id;

  select coalesce(sum(amount),0)::bigint into v_balance from public.wallet_ledger where wallet_id=v_wallet.id;

  for v_fee in
    select id,provider_transaction_id,fee_xof
    from public.card_transaction_fee_accruals
    where user_id=v_intent.user_id and status='pending' and fee_xof>0
    order by created_at
    for update
  loop
    exit when v_balance < v_fee.fee_xof;
    insert into public.wallet_ledger(wallet_id,user_id,kind,amount,currency,reference,description,metadata)
    values(v_wallet.id,v_intent.user_id,'card_transaction_fee',-v_fee.fee_xof,'XOF',
      'card-fee:'||v_fee.provider_transaction_id,
      'Frais fixe AfriCart de 0,50 USD pour tentative de paiement refusée',
      jsonb_build_object('provider_transaction_id',v_fee.provider_transaction_id,'settled_from_deposit',p_payment_intent_id,'fee_type','declined_authorization'))
    on conflict(reference) do nothing;
    update public.card_transaction_fee_accruals
    set status='collected',collected_at=now()
    where id=v_fee.id and status='pending';
    v_balance:=v_balance-v_fee.fee_xof;
    v_collected:=v_collected+v_fee.fee_xof;
  end loop;

  return jsonb_build_object('duplicate',false,'credited_xof',p_net_xof,'fees_collected_xof',v_collected,'balance_xof',v_balance);
end;
$$;
revoke all on function public.saspay_credit_wallet_deposit(uuid,text,bigint,bigint,bigint,jsonb) from public;
revoke all on function public.saspay_credit_wallet_deposit(uuid,text,bigint,bigint,bigint,jsonb) from anon;
revoke all on function public.saspay_credit_wallet_deposit(uuid,text,bigint,bigint,bigint,jsonb) from authenticated;
grant execute on function public.saspay_credit_wallet_deposit(uuid,text,bigint,bigint,bigint,jsonb) to service_role;
