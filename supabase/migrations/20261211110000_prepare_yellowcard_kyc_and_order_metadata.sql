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

-- Users may read only their own provider statuses. All writes remain server-only.
grant select on public.user_provider_kyc to authenticated;
revoke insert, update, delete on public.user_provider_kyc from anon, authenticated;
drop policy if exists user_provider_kyc_read_own on public.user_provider_kyc;
create policy user_provider_kyc_read_own
  on public.user_provider_kyc
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- Generate the dedicated KYC encryption key once and keep it inside Supabase Vault.
do $africard_kyc$
begin
  if not exists (
    select 1 from vault.secrets
    where name = 'africard_yellowcard_kyc_aes256'
  ) then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'base64'),
      'africard_yellowcard_kyc_aes256',
      'AfriCard Yellow Card customer KYC encryption key (AES-256-GCM)'
    );
  end if;
end;
$africard_kyc$;

-- The Edge Function can retrieve the key; browser roles cannot execute this function.
create or replace function public.africard_get_yellowcard_kyc_key()
returns text
language plpgsql
security definer
set search_path = ''
as $africard_key$
declare
  caller_role text := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '');
  secret_value text;
begin
  if coalesce(caller_role, '') <> 'service_role' then
    raise exception 'service_role required';
  end if;
  select decrypted_secret into secret_value
  from vault.decrypted_secrets
  where name = 'africard_yellowcard_kyc_aes256'
  limit 1;
  if secret_value is null then
    raise exception 'Yellow Card KYC encryption key unavailable';
  end if;
  return secret_value;
end;
$africard_key$;
revoke all on function public.africard_get_yellowcard_kyc_key() from public, anon, authenticated;
grant execute on function public.africard_get_yellowcard_kyc_key() to service_role;
