-- Complete the profit ledger for card, virtual-number and crypto revenue.
alter table public.africard_profit_ledger drop constraint if exists africard_profit_ledger_source_type_check;
alter table public.africard_profit_ledger add constraint africard_profit_ledger_source_type_check
 check (source_type in ('card_margin','card_transaction_fee','virtual_number_margin','crypto_margin','manual_adjustment','withdrawal_fee'));

create or replace function public.africard_record_card_profit()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_fx numeric; v_wallet_debit bigint; v_payment_intent uuid; v_provider_fee bigint:=0; v_net_xof bigint;
begin
 select o.fx_rate_xof_per_usd,o.wallet_debit_xof,o.payment_intent_id into v_fx,v_wallet_debit,v_payment_intent from public.card_orders o where o.id=new.order_id;
 if new.status='earned' and coalesce(new.gross_margin_usd,0)>0 and coalesce(v_fx,0)>0 then
  if coalesce(v_wallet_debit,0)=0 and v_payment_intent is not null then
   select coalesce(provider_fee,0) into v_provider_fee from public.payment_intents where id=v_payment_intent;
  end if;
  v_net_xof:=round((new.gross_margin_usd-coalesce(new.other_costs_usd,0))*v_fx)::bigint-coalesce(v_provider_fee,0);
  if v_net_xof>0 then
   insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
   values('card_margin',new.id,'credit',v_net_xof,'Marge nette carte après coûts connus',jsonb_build_object('order_id',new.order_id,'gross_margin_usd',new.gross_margin_usd,'other_costs_usd',new.other_costs_usd,'fx_rate_xof_per_usd',v_fx,'direct_collection_provider_fee_xof',v_provider_fee))
   on conflict(source_type,source_id,entry_type) do nothing;
  end if;
 elsif new.status in ('refunded','reversed') then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  select 'card_margin',l.source_id,'reversal',l.amount_xof,'Annulation de marge carte après remboursement ou reversal',jsonb_build_object('margin_record_id',new.id)
  from public.africard_profit_ledger l where l.source_type='card_margin' and l.source_id=new.id and l.entry_type='credit'
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_card_profit on public.card_margin_records;
create trigger trg_africard_card_profit after insert or update of status,gross_margin_usd,other_costs_usd on public.card_margin_records for each row execute function public.africard_record_card_profit();

create or replace function public.africard_record_virtual_number_profit()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='finished' and coalesce(new.gross_margin_xof,0)>0 then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  values('virtual_number_margin',new.id,'credit',new.gross_margin_xof,'Marge numéro virtuel après finalisation',jsonb_build_object('provider',new.provider,'provider_cost_xof',new.provider_cost_xof,'charged_xof',new.charged_xof))
  on conflict(source_type,source_id,entry_type) do nothing;
 elsif new.status in ('refunded','cancelled') then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  select 'virtual_number_margin',l.source_id,'reversal',l.amount_xof,'Annulation marge numéro après remboursement',jsonb_build_object('order_id',new.id)
  from public.africard_profit_ledger l where l.source_type='virtual_number_margin' and l.source_id=new.id and l.entry_type='credit'
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_virtual_number_profit on public.virtual_number_orders;
create trigger trg_africard_virtual_number_profit after insert or update of status,gross_margin_xof on public.virtual_number_orders for each row execute function public.africard_record_virtual_number_profit();

create or replace function public.africard_record_card_transaction_fee_profit()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='collected' and coalesce(new.fee_xof,0)>0 then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  values('card_transaction_fee',new.id,'credit',new.fee_xof,'Commission carte effectivement prélevée sur le portefeuille',jsonb_build_object('provider_transaction_id',new.provider_transaction_id,'card_id',new.card_id,'fee_percent',new.fee_percent))
  on conflict(source_type,source_id,entry_type) do nothing;
 elsif new.status='reversed' then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  select 'card_transaction_fee',l.source_id,'reversal',l.amount_xof,'Annulation commission carte après reversal',jsonb_build_object('provider_transaction_id',new.provider_transaction_id)
  from public.africard_profit_ledger l where l.source_type='card_transaction_fee' and l.source_id=new.id and l.entry_type='credit'
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_card_transaction_fee_profit on public.card_transaction_fee_accruals;
create trigger trg_africard_card_transaction_fee_profit after insert or update of status,fee_xof on public.card_transaction_fee_accruals for each row execute function public.africard_record_card_transaction_fee_profit();

create or replace function public.africard_record_crypto_profit()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_currency text;
begin
 v_currency:=case when new.direction='buy_crypto' then upper(coalesce(new.input_currency,'')) when new.direction='sell_crypto' then upper(coalesce(new.output_asset,'')) else '' end;
 if new.status='completed' and v_currency='XOF' and coalesce(new.platform_fee,0)>0 then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  values('crypto_margin',new.id,'credit',round(new.platform_fee)::bigint,'Commission crypto réellement enregistrée après finalisation',jsonb_build_object('direction',new.direction,'provider',new.provider_name,'provider_fee',new.provider_fee,'platform_fee',new.platform_fee,'currency',v_currency,'provider_reference',new.provider_reference))
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_crypto_profit on public.crypto_exchange_orders;
create trigger trg_africard_crypto_profit after insert or update of status,platform_fee on public.crypto_exchange_orders for each row execute function public.africard_record_crypto_profit();

create or replace function public.admin_profit_treasury_summary_for(p_admin_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_credits bigint; v_reversals bigint; v_debits bigint; v_paid bigint; v_held bigint; v_ledger jsonb; v_withdrawals jsonb; v_breakdown jsonb; v_deposits jsonb;
begin
 if not exists(select 1 from public.admin_roles where user_id=p_admin_id and role='admin') then raise exception 'ADMIN_ONLY'; end if;
 select coalesce(sum(amount_xof) filter(where entry_type='credit'),0),coalesce(sum(amount_xof) filter(where entry_type='reversal'),0),coalesce(sum(amount_xof) filter(where entry_type='debit'),0) into v_credits,v_reversals,v_debits from public.africard_profit_ledger;
 select coalesce(sum(amount_xof),0) into v_paid from public.africard_profit_withdrawals where status='succeeded';
 select coalesce(sum(amount_xof+fee_reserve_xof),0) into v_held from public.africard_profit_withdrawals where status in ('requested','processing');
 select coalesce(jsonb_agg(to_jsonb(x) order by x.net_xof desc),'[]'::jsonb) into v_breakdown from (
  select source_type,coalesce(sum(amount_xof) filter(where entry_type='credit'),0)::bigint credits_xof,
   coalesce(sum(amount_xof) filter(where entry_type='reversal'),0)::bigint reversals_xof,
   coalesce(sum(amount_xof) filter(where entry_type='debit'),0)::bigint debits_xof,
   (coalesce(sum(amount_xof) filter(where entry_type='credit'),0)-coalesce(sum(amount_xof) filter(where entry_type='reversal'),0)-coalesce(sum(amount_xof) filter(where entry_type='debit'),0))::bigint net_xof
  from public.africard_profit_ledger group by source_type) x;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_ledger from (select source_type,source_id,entry_type,amount_xof,description,created_at from public.africard_profit_ledger order by created_at desc limit 100) x;
 select coalesce(jsonb_agg(to_jsonb(w) order by w.created_at desc),'[]'::jsonb) into v_withdrawals from (select id,amount_xof,fee_reserve_xof,status,provider_settlement_id,provider_fee_xof,failure_code,failure_message,created_at,updated_at from public.africard_profit_withdrawals order by created_at desc limit 50) w;
 select jsonb_build_object('succeeded_count',count(*) filter(where status='succeeded'),'gross_collected_xof',coalesce(sum(amount) filter(where status='succeeded'),0),'provider_fees_xof',coalesce(sum(provider_fee) filter(where status='succeeded'),0),'customer_wallet_credits_xof',coalesce(sum(credited_amount) filter(where status='succeeded' and purpose='wallet_deposit'),0),'pending_deposit_count',count(*) filter(where purpose='wallet_deposit' and status='processing'),'pending_deposit_reserve_xof',coalesce(sum(amount) filter(where purpose='wallet_deposit' and status='processing'),0)) into v_deposits from public.payment_intents;
 return jsonb_build_object('gross_credits_xof',v_credits,'reversals_xof',v_reversals,'ledger_debits_xof',v_debits,'withdrawn_xof',v_paid,'reserved_xof',v_held,'available_xof',v_credits-v_reversals-v_debits-v_paid-v_held,'breakdown',v_breakdown,'deposits',v_deposits,'ledger',v_ledger,'withdrawals',v_withdrawals);
end $$;
revoke all on function public.admin_profit_treasury_summary_for(uuid) from public,anon,authenticated;
grant execute on function public.admin_profit_treasury_summary_for(uuid) to service_role;
