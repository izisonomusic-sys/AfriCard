create table if not exists public.user_provider_kyc (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('monerails','crypto')),
  status text not null default 'not_started' check (status in ('not_started','pending','in_review','verified','rejected','needs_review','not_supported')),
  provider_reference text,
  provider_reason text,
  consent_at timestamptz,
  verified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider)
);
alter table public.user_provider_kyc enable row level security;
revoke all on table public.user_provider_kyc from anon, authenticated;
grant all on table public.user_provider_kyc to service_role;
create index if not exists user_provider_kyc_user_status_idx on public.user_provider_kyc(user_id,status);
