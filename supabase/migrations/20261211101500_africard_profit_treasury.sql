-- AfriCard profit ledger, reservations and Monerails settlement workflow.
create table if not exists public.africard_profit_ledger (
 id uuid primary key default gen_random_uuid(),
 source_type text not null check (source_type in ('card_margin','virtual_number_margin','crypto_margin','manual_adjustment','withdrawal_fee')),
 source_id uuid not null,
 entry_type text not null check (entry_type in ('credit','reversal','debit')),
 amount_xof bigint not null check (amount_xof > 0),
 currency text not null default 'XOF' check (currency='XOF'),
 description text not null,
 metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),
 unique(source_type,source_id,entry_type)
);
create index if not exists africard_profit_ledger_created_idx on public.africard_profit_ledger(created_at desc);
alter table public.africard_profit_ledger enable row level security;
drop policy if exists "Admins read profit ledger" on public.africard_profit_ledger;
create policy "Admins read profit ledger" on public.africard_profit_ledger for select to authenticated
 using (exists(select 1 from public.admin_roles ar where ar.user_id=auth.uid() and ar.role='admin'));

create table if not exists public.africard_profit_withdrawals (
 id uuid primary key default gen_random_uuid(),
 amount_xof bigint not null check (amount_xof > 0),
 fee_reserve_xof bigint not null default 0 check (fee_reserve_xof>=0),
 status text not null default 'requested' check (status in ('requested','processing','succeeded','failed','cancelled')),
 requested_by uuid not null references auth.users(id),
 approved_by uuid references auth.users(id),
 provider text not null default 'monerails',
 provider_settlement_id text,
 provider_fee_xof bigint,
 idempotency_key text not null unique,
 failure_code text,
 failure_message text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 completed_at timestamptz
);
alter table public.africard_profit_withdrawals add column if not exists fee_reserve_xof bigint not null default 0 check (fee_reserve_xof>=0);
create index if not exists africard_profit_withdrawals_created_idx on public.africard_profit_withdrawals(created_at desc);
alter table public.africard_profit_withdrawals enable row level security;
drop policy if exists "Admins read profit withdrawals" on public.africard_profit_withdrawals;
create policy "Admins read profit withdrawals" on public.africard_profit_withdrawals for select to authenticated
 using (exists(select 1 from public.admin_roles ar where ar.user_id=auth.uid() and ar.role='admin'));

create or replace function public.africard_record_card_profit()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_fx numeric; v_xof bigint;
begin
 if new.status='earned' and coalesce(new.gross_margin_usd,0)>0 then
  select fx_rate_xof_per_usd into v_fx from public.card_orders where id=new.order_id;
  if v_fx is not null and v_fx>0 then
   v_xof:=round(new.gross_margin_usd*v_fx)::bigint;
   if v_xof>0 then
    insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
    values('card_margin',new.id,'credit',v_xof,'Marge carte virtuelle confirmée',jsonb_build_object('order_id',new.order_id,'gross_margin_usd',new.gross_margin_usd,'fx_rate_xof_per_usd',v_fx))
    on conflict(source_type,source_id,entry_type) do nothing;
   end if;
  end if;
 elsif new.status='refunded' then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  select 'card_margin',l.source_id,'reversal',l.amount_xof,'Annulation de marge carte après remboursement',jsonb_build_object('margin_record_id',new.id)
  from public.africard_profit_ledger l where l.source_type='card_margin' and l.source_id=new.id and l.entry_type='credit'
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_card_profit on public.card_margin_records;
create trigger trg_africard_card_profit after insert or update of status,gross_margin_usd on public.card_margin_records
for each row execute function public.africard_record_card_profit();

create or replace function public.africard_record_virtual_number_profit()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='finished' and coalesce(new.gross_margin_xof,0)>0 then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  values('virtual_number_margin',new.id,'credit',new.gross_margin_xof,'Marge numéro virtuel après finalisation',jsonb_build_object('provider',new.provider,'provider_cost_xof',new.provider_cost_xof,'charged_xof',new.charged_xof))
  on conflict(source_type,source_id,entry_type) do nothing;
 elsif new.status='refunded' then
  insert into public.africard_profit_ledger(source_type,source_id,entry_type,amount_xof,description,metadata)
  select 'virtual_number_margin',l.source_id,'reversal',l.amount_xof,'Annulation marge numéro après remboursement',jsonb_build_object('order_id',new.id)
  from public.africard_profit_ledger l where l.source_type='virtual_number_margin' and l.source_id=new.id and l.entry_type='credit'
  on conflict(source_type,source_id,entry_type) do nothing;
 end if;
 return new;
end $$;
drop trigger if exists trg_africard_virtual_number_profit on public.virtual_number_orders;
create trigger trg_africard_virtual_number_profit after insert or update of status,gross_margin_xof on public.virtual_number_orders
for each row execute function public.africard_record_virtual_number_profit();

drop function if exists public.admin_create_profit_withdrawal(uuid,bigint);
create or replace function public.admin_create_profit_withdrawal(p_admin_id uuid,p_amount_xof bigint,p_fee_reserve_xof bigint default 0)
returns uuid language plpgsql security definer set search_path=public as $$
declare v_balance bigint; v_held bigint; v_id uuid;
begin
 if not exists(select 1 from public.admin_roles where user_id=p_admin_id and role='admin') then raise exception 'ADMIN_ONLY'; end if;
 if p_amount_xof is null or p_amount_xof<1000 or p_fee_reserve_xof is null or p_fee_reserve_xof<0 then raise exception 'INVALID_WITHDRAWAL_AMOUNT'; end if;
 perform pg_advisory_xact_lock(hashtext('africard_profit_withdrawal_lock'));
 select coalesce(sum(case when entry_type='credit' then amount_xof when entry_type in ('reversal','debit') then -amount_xof else 0 end),0) into v_balance from public.africard_profit_ledger;
 select coalesce(sum(amount_xof+fee_reserve_xof),0) into v_held from public.africard_profit_withdrawals where status in ('requested','processing');
 if p_amount_xof+p_fee_reserve_xof>v_balance-v_held then raise exception 'INSUFFICIENT_PROFIT_BALANCE'; end if;
 v_id:=gen_random_uuid();
 insert into public.africard_profit_withdrawals(id,amount_xof,fee_reserve_xof,status,requested_by,idempotency_key)
 values(v_id,p_amount_xof,p_fee_reserve_xof,'requested',p_admin_id,'africard-profit-'||v_id::text);
 return v_id;
end $$;
revoke all on function public.admin_create_profit_withdrawal(uuid,bigint,bigint) from public,anon,authenticated;
grant execute on function public.admin_create_profit_withdrawal(uuid,bigint,bigint) to service_role;

create or replace function public.admin_start_profit_withdrawal(p_admin_id uuid,p_withdrawal_id uuid,p_fee_reserve_xof bigint)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_w public.africard_profit_withdrawals%rowtype; v_balance bigint; v_held bigint;
begin
 if not exists(select 1 from public.admin_roles where user_id=p_admin_id and role='admin') then raise exception 'ADMIN_ONLY'; end if;
 if p_fee_reserve_xof is null or p_fee_reserve_xof<0 then raise exception 'INVALID_FEE_RESERVE'; end if;
 perform pg_advisory_xact_lock(hashtext('africard_profit_withdrawal_lock'));
 select * into v_w from public.africard_profit_withdrawals where id=p_withdrawal_id for update;
 if not found or v_w.status<>'requested' then raise exception 'WITHDRAWAL_NOT_REQUESTED'; end if;
 select coalesce(sum(case when entry_type='credit' then amount_xof when entry_type in ('reversal','debit') then -amount_xof else 0 end),0) into v_balance from public.africard_profit_ledger;
 select coalesce(sum(amount_xof+fee_reserve_xof),0) into v_held from public.africard_profit_withdrawals where status in ('requested','processing');
 if v_w.amount_xof+p_fee_reserve_xof>v_balance-v_held+v_w.amount_xof+v_w.fee_reserve_xof then raise exception 'INSUFFICIENT_PROFIT_BALANCE'; end if;
 update public.africard_profit_withdrawals set status='processing',approved_by=p_admin_id,fee_reserve_xof=p_fee_reserve_xof,updated_at=now() where id=p_withdrawal_id;
 return true;
end $$;
revoke all on function public.admin_start_profit_withdrawal(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.admin_start_profit_withdrawal(uuid,uuid,bigint) to service_role;

create or replace function public.admin_profit_treasury_summary_for(p_admin_id uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_credits bigint; v_reversals bigint; v_debits bigint; v_paid bigint; v_held bigint; v_ledger jsonb; v_withdrawals jsonb;
begin
 if not exists(select 1 from public.admin_roles where user_id=p_admin_id and role='admin') then raise exception 'ADMIN_ONLY'; end if;
 select coalesce(sum(amount_xof) filter(where entry_type='credit'),0),coalesce(sum(amount_xof) filter(where entry_type='reversal'),0),coalesce(sum(amount_xof) filter(where entry_type='debit'),0)
 into v_credits,v_reversals,v_debits from public.africard_profit_ledger;
 select coalesce(sum(amount_xof),0) into v_paid from public.africard_profit_withdrawals where status='succeeded';
 select coalesce(sum(amount_xof+fee_reserve_xof),0) into v_held from public.africard_profit_withdrawals where status in ('requested','processing');
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_ledger from (select source_type,source_id,entry_type,amount_xof,description,created_at from public.africard_profit_ledger order by created_at desc limit 100) x;
 select coalesce(jsonb_agg(to_jsonb(w) order by w.created_at desc),'[]'::jsonb) into v_withdrawals from (select id,amount_xof,fee_reserve_xof,status,provider_settlement_id,provider_fee_xof,failure_code,failure_message,created_at,updated_at from public.africard_profit_withdrawals order by created_at desc limit 50) w;
 return jsonb_build_object('gross_credits_xof',v_credits,'reversals_xof',v_reversals,'ledger_debits_xof',v_debits,'withdrawn_xof',v_paid,'reserved_xof',v_held,'available_xof',v_credits-v_reversals-v_debits-v_paid-v_held,'ledger',v_ledger,'withdrawals',v_withdrawals);
end $$;
revoke all on function public.admin_profit_treasury_summary_for(uuid) from public,anon,authenticated;
grant execute on function public.admin_profit_treasury_summary_for(uuid) to service_role;
