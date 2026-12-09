create table if not exists public.quidax_ramp_webhook_events (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  event_name text not null,
  provider_reference text,
  transaction_status text,
  payload_digest text not null,
  received_at timestamptz not null default now()
);

alter table public.quidax_ramp_webhook_events enable row level security;
revoke all on table public.quidax_ramp_webhook_events from public, anon, authenticated;
grant select, insert on table public.quidax_ramp_webhook_events to service_role;
grant usage, select on sequence public.quidax_ramp_webhook_events_id_seq to service_role;