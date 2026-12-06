create table if not exists public.crypto_exchange_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('buy_crypto','sell_crypto')),
  input_amount numeric(30,12) not null check (input_amount > 0),
  input_currency text not null,
  input_network text,
  output_asset text not null,
  output_network text not null,
  output_address text,
  country_code text not null,
  mobile_money_operator text,
  mobile_money_phone text,
  status text not null default 'draft'
    check (status in ('draft','awaiting_quote','quoted','awaiting_payment','payment_pending','processing','completed','failed','expired','cancelled')),
  quote_rate numeric(38,18),
  provider_fee numeric(30,12),
  platform_fee numeric(30,12),
  output_amount numeric(30,12),
  provider_name text,
  provider_reference text,
  payment_reference text,
  blockchain_tx_hash text,
  quote_expires_at timestamptz,
  failure_reason text,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crypto_exchange_order_idempotency_unique unique (user_id, idempotency_key)
);
create index if not exists crypto_exchange_orders_user_created_idx
  on public.crypto_exchange_orders (user_id, created_at desc);
create index if not exists crypto_exchange_orders_status_created_idx
  on public.crypto_exchange_orders (status, created_at desc);
alter table public.crypto_exchange_orders enable row level security;
drop policy if exists "Users can read their own crypto exchange orders" on public.crypto_exchange_orders;
create policy "Users can read their own crypto exchange orders"
  on public.crypto_exchange_orders for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Users can create their own crypto exchange drafts" on public.crypto_exchange_orders;
create policy "Users can create their own crypto exchange drafts"
  on public.crypto_exchange_orders for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'draft');
revoke all on public.crypto_exchange_orders from anon;
grant select, insert on public.crypto_exchange_orders to authenticated;
