-- Admin-only crypto margin policy and realized-profit reporting.
-- This migration deliberately does not change customer quotes or enable Yellow Card transactions.

create table if not exists public.crypto_exchange_margin_policy (
  policy_key text primary key default 'default' check (policy_key = 'default'),
  buy_margin_bps integer not null default 200 check (buy_margin_bps between 0 and 5000),
  sell_margin_bps integer not null default 150 check (sell_margin_bps between 0 and 5000),
  minimum_fee_xof bigint not null default 200 check (minimum_fee_xof >= 0),
  live_pricing_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.crypto_exchange_margin_policy (
  policy_key, buy_margin_bps, sell_margin_bps, minimum_fee_xof, live_pricing_enabled
)
values ('default', 200, 150, 200, false)
on conflict (policy_key) do nothing;

alter table public.crypto_exchange_margin_policy enable row level security;
revoke all on table public.crypto_exchange_margin_policy from anon, authenticated;
grant select on table public.crypto_exchange_margin_policy to authenticated;

drop policy if exists "Admins can read crypto margin policy" on public.crypto_exchange_margin_policy;
create policy "Admins can read crypto margin policy"
on public.crypto_exchange_margin_policy
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = (select auth.uid())
      and ar.role = 'admin'
  )
);

create or replace function public.admin_crypto_margin_summary(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security invoker
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_from timestamptz := coalesce(p_from, now() - interval '30 days');
  v_to timestamptz := coalesce(p_to, now());
  v_policy public.crypto_exchange_margin_policy%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.admin_roles ar
    where ar.user_id = auth.uid() and ar.role = 'admin'
  ) then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  if v_to <= v_from then
    raise exception 'La date de fin doit être postérieure à la date de début' using errcode = '22007';
  end if;

  select *
  into v_policy
  from public.crypto_exchange_margin_policy
  where policy_key = 'default';

  if not found then
    raise exception 'Barème de marge crypto introuvable';
  end if;

  with normalized as (
    select
      o.id,
      o.user_id,
      o.direction,
      o.status,
      o.created_at,
      case
        when o.direction = 'buy_crypto' then upper(coalesce(o.input_currency, ''))
        when o.direction = 'sell_crypto' then upper(coalesce(o.output_asset, ''))
        else ''
      end as local_currency,
      case
        when o.direction = 'buy_crypto' then o.input_amount
        when o.direction = 'sell_crypto' then o.output_amount
        else null
      end::numeric as local_amount,
      o.provider_fee,
      o.platform_fee,
      o.provider_name,
      o.provider_reference
    from public.crypto_exchange_orders o
  ),
  period_rows as (
    select *
    from normalized
    where created_at >= v_from and created_at < v_to
  ),
  totals as (
    select
      coalesce(sum(platform_fee) filter (
        where status = 'completed' and local_currency = 'XOF' and platform_fee is not null
      ), 0)::numeric as period_earned_xof,
      coalesce(sum(platform_fee) filter (
        where status = 'completed' and direction = 'buy_crypto' and local_currency = 'XOF' and platform_fee is not null
      ), 0)::numeric as period_buy_earned_xof,
      coalesce(sum(platform_fee) filter (
        where status = 'completed' and direction = 'sell_crypto' and local_currency = 'XOF' and platform_fee is not null
      ), 0)::numeric as period_sell_earned_xof,
      count(*) filter (where status = 'completed')::integer as period_completed_count,
      count(*) filter (where status = 'completed' and platform_fee is null)::integer as period_completed_missing_margin_count,
      count(*) filter (where status = 'completed' and local_currency <> 'XOF')::integer as period_completed_non_xof_count,
      coalesce(sum(
        case
          when status not in ('completed','failed','cancelled','canceled','expired','refunded','reversed')
            and local_currency = 'XOF' and local_amount > 0
          then greatest(round(local_amount * case when direction = 'buy_crypto'
                  then v_policy.buy_margin_bps else v_policy.sell_margin_bps end / 10000.0),
                v_policy.minimum_fee_xof)
          else 0
        end
      ), 0)::numeric as estimated_pending_xof
    from period_rows
  ),
  lifetime_totals as (
    select
      coalesce(sum(platform_fee) filter (
        where status = 'completed' and local_currency = 'XOF' and platform_fee is not null
      ), 0)::numeric as lifetime_earned_xof
    from normalized
  ),
  daily as (
    select
      created_at::date as day,
      sum(platform_fee)::numeric as amount_xof
    from period_rows
    where status = 'completed'
      and local_currency = 'XOF'
      and platform_fee is not null
    group by created_at::date
  ),
  recent_orders as (
    select
      id,
      user_id,
      direction,
      status,
      created_at,
      local_currency,
      local_amount,
      provider_fee,
      platform_fee,
      provider_name,
      provider_reference,
      case
        when status not in ('completed','failed','cancelled','canceled','expired','refunded','reversed')
          and local_currency = 'XOF' and local_amount > 0
        then greatest(round(local_amount * case when direction = 'buy_crypto'
                then v_policy.buy_margin_bps else v_policy.sell_margin_bps end / 10000.0),
              v_policy.minimum_fee_xof)
        else null
      end as estimated_platform_fee_xof
    from period_rows
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  )
  select jsonb_build_object(
    'period_from', v_from,
    'period_to', v_to,
    'policy', jsonb_build_object(
      'buy_margin_bps', v_policy.buy_margin_bps,
      'sell_margin_bps', v_policy.sell_margin_bps,
      'minimum_fee_xof', v_policy.minimum_fee_xof,
      'live_pricing_enabled', v_policy.live_pricing_enabled,
      'updated_at', v_policy.updated_at
    ),
    'period_earned_xof', (select period_earned_xof from totals),
    'period_buy_earned_xof', (select period_buy_earned_xof from totals),
    'period_sell_earned_xof', (select period_sell_earned_xof from totals),
    'lifetime_earned_xof', (select lifetime_earned_xof from lifetime_totals),
    'period_completed_count', (select period_completed_count from totals),
    'period_completed_missing_margin_count', (select period_completed_missing_margin_count from totals),
    'period_completed_non_xof_count', (select period_completed_non_xof_count from totals),
    'estimated_pending_xof', (select estimated_pending_xof from totals),
    'daily_margin', coalesce((
      select jsonb_agg(jsonb_build_object('day', day, 'amount_xof', amount_xof) order by day)
      from daily
    ), '[]'::jsonb),
    'orders', coalesce((
      select jsonb_agg(to_jsonb(recent_orders) order by created_at desc)
      from recent_orders
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;

revoke all on function public.admin_crypto_margin_summary(timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.admin_crypto_margin_summary(timestamptz, timestamptz, integer) to authenticated;
