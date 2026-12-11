-- Yellow Card-only metadata. No wallet, card, Monerails or Quidax tables are changed.
-- KYC values are stored AES-GCM encrypted and accessible only to service_role.
create table if not exists public.yellowcard_customer_kyc (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_payload text not null,
  encryption_version integer not null default 1,
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.yellowcard_customer_kyc enable row level security;
revoke all on table public.yellowcard_customer_kyc from anon, authenticated;
grant all on table public.yellowcard_customer_kyc to service_role;

-- Provider instructions are specific to the customer's own crypto order.
alter table public.crypto_exchange_orders
  add column if not exists provider_channel_id text,
  add column if not exists provider_network_id text,
  add column if not exists provider_deposit_address text,
  add column if not exists provider_deposit_tag text,
  add column if not exists provider_payment_details jsonb,
  add column if not exists provider_expires_at timestamptz,
  add column if not exists provider_last_status text;

create index if not exists yellowcard_customer_kyc_updated_idx
  on public.yellowcard_customer_kyc (updated_at desc);
