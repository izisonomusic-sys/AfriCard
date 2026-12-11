-- Admin-only analytics for card orders, Mobile Money deposits, crypto exchange,
-- virtual numbers, provider performance and country targets.
-- This function reads aggregated operational data only; it does not change user
-- balances, payment states, provider orders, or any customer-facing workflow.

create or replace function public.admin_performance_analytics(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_from timestamptz := coalesce(p_from, now() - interval '30 days');
  v_to timestamptz := coalesce(p_to, now());
  v_result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.admin_roles ar
    where ar.user_id = auth.uid()
      and ar.role = 'admin'
  ) then
    raise exception 'Accès réservé aux administrateurs' using errcode = '42501';
  end if;

  if v_to <= v_from then
    raise exception 'La date de fin doit être postérieure à la date de début'
      using errcode = '22007';
  end if;

  if v_to - v_from > interval '731 days' then
    raise exception 'La période sélectionnée ne peut pas dépasser 731 jours'
      using errcode = '22023';
  end if;

  with
  card_rows as (
    select co.id, co.user_id, co.provider, co.status::text as status,
           co.amount_due, co.currency, co.created_at,
           coalesce(nullif(upper(trim(p.country_code)), ''), '—') as country
    from public.card_orders co
    left join public.profiles p on p.id = co.user_id
    where co.created_at >= v_from and co.created_at < v_to
  ),
  deposit_rows as (
    select pi.id, pi.user_id, pi.provider, pi.provider_country,
           pi.provider_operator, pi.status::text as status,
           pi.amount, pi.currency, pi.provider_fee, pi.created_at,
           coalesce(
             nullif(upper(trim(pi.provider_country)), ''),
             nullif(upper(trim(p.country_code)), ''),
             '—'
           ) as country
    from public.payment_intents pi
    left join public.profiles p on p.id = pi.user_id
    where pi.purpose = 'wallet_deposit'
      and pi.created_at >= v_from and pi.created_at < v_to
  ),
  crypto_rows as (
    select ce.id, ce.user_id, ce.direction, ce.status,
           ce.provider_name, ce.country_code, ce.input_currency,
           ce.output_asset, ce.created_at,
           coalesce(nullif(upper(trim(ce.country_code)), ''), '—') as country
    from public.crypto_exchange_orders ce
    where ce.created_at >= v_from and ce.created_at < v_to
  ),
  number_rows as (
    select no.id, no.user_id, no.provider, no.country, no.operator,
           no.status, no.charged_xof, no.provider_cost_xof,
           no.gross_margin_xof, no.created_at,
           case
             when length(trim(coalesce(no.country, ''))) = 2
               then upper(trim(no.country))
             else coalesce(
               nullif(upper(trim(p.country_code)), ''),
               nullif(trim(no.country), ''),
               '—'
             )
           end as target_country
    from public.virtual_number_orders no
    left join public.profiles p on p.id = no.user_id
    where no.created_at >= v_from and no.created_at < v_to
  ),
  card_transaction_rows as (
    select ct.id, ct.user_id, ct.provider, ct.status,
           ct.transaction_type, ct.amount_usd_cents, ct.currency,
           ct.created_at,
           coalesce(nullif(upper(trim(p.country_code)), ''), '—') as country
    from public.card_provider_transactions ct
    left join public.profiles p on p.id = ct.user_id
    where ct.created_at >= v_from and ct.created_at < v_to
  ),
  provider_operation_rows as (
    select mo.id, mo.user_id, mo.operation_type, mo.status,
           mo.amount_xof, mo.created_at,
           coalesce(nullif(upper(trim(p.country_code)), ''), '—') as country
    from public.monerails_provider_operations mo
    left join public.profiles p on p.id = mo.user_id
    where mo.created_at >= v_from and mo.created_at < v_to
  ),
  provider_events as (
    select lower(coalesce(nullif(trim(d.provider), ''), 'inconnu')) as provider,
           'Dépôt Mobile Money'::text as service,
           coalesce(nullif(upper(trim(d.provider_country)), ''), d.country) as country,
           d.status,
           d.created_at
    from deposit_rows d

    union all

    select lower(coalesce(nullif(trim(c.provider), ''), 'inconnu')),
           'Carte virtuelle'::text,
           c.country,
           c.status,
           c.created_at
    from card_rows c

    union all

    select lower(coalesce(nullif(trim(x.provider_name), ''), 'non_attribue')),
           case x.direction
             when 'buy_crypto' then 'Achat crypto'
             when 'sell_crypto' then 'Vente crypto'
             else coalesce(x.direction, 'Échange crypto')
           end::text,
           x.country,
           x.status,
           x.created_at
    from crypto_rows x

    union all

    select lower(coalesce(nullif(trim(n.provider), ''), 'inconnu')),
           'Numéro virtuel'::text,
           coalesce(nullif(upper(trim(n.target_country)), ''), '—'),
           n.status,
           n.created_at
    from number_rows n

    union all

    select lower(coalesce(nullif(trim(t.provider), ''), 'inconnu')),
           'Transaction carte'::text,
           t.country,
           t.status,
           t.created_at
    from card_transaction_rows t

    union all

    select 'monerails'::text,
           coalesce(nullif(trim(o.operation_type), ''), 'Opération carte')::text,
           o.country,
           o.status,
           o.created_at
    from provider_operation_rows o
  ),
  country_events as (
    select c.country, 'card_orders'::text as category from card_rows c
    union all
    select d.country, 'deposits'::text from deposit_rows d
    union all
    select x.country, 'crypto_buys'::text from crypto_rows x where x.direction = 'buy_crypto'
    union all
    select x.country, 'crypto_sells'::text from crypto_rows x where x.direction = 'sell_crypto'
    union all
    select n.target_country, 'number_orders'::text from number_rows n
    union all
    select t.country, 'card_transactions'::text from card_transaction_rows t
  ),
  daily_events as (
    select (c.created_at at time zone 'UTC')::date as day, 'card_orders'::text as category
    from card_rows c
    union all
    select (d.created_at at time zone 'UTC')::date, 'deposits'::text from deposit_rows d
    union all
    select (x.created_at at time zone 'UTC')::date, 'crypto_buys'::text
    from crypto_rows x where x.direction = 'buy_crypto'
    union all
    select (x.created_at at time zone 'UTC')::date, 'crypto_sells'::text
    from crypto_rows x where x.direction = 'sell_crypto'
    union all
    select (n.created_at at time zone 'UTC')::date, 'number_orders'::text from number_rows n
    union all
    select (t.created_at at time zone 'UTC')::date, 'card_transactions'::text from card_transaction_rows t
  )
  select jsonb_build_object(
    'period_from', v_from,
    'period_to', v_to,
    'users_total', (select count(*) from public.profiles),
    'users_new_period', (
      select count(*) from public.profiles
      where created_at >= v_from and created_at < v_to
    ),
    'operations_total',
      (select count(*) from card_rows)
      + (select count(*) from deposit_rows)
      + (select count(*) from crypto_rows)
      + (select count(*) from number_rows)
      + (select count(*) from card_transaction_rows)
      + (select count(*) from provider_operation_rows),

    'cards', (
      select jsonb_build_object(
        'total', count(*),
        'completed', count(*) filter (where lower(status) in ('completed')),
        'pending', count(*) filter (where lower(status) in (
          'draft','pending_payment','payment_processing','payment_confirmed','card_processing'
        )),
        'failed', count(*) filter (where lower(status) in (
          'payment_failed','card_issue_failed','cancelled','canceled','refunded','refund_pending'
        ))
      )
      from card_rows
    ),

    'deposits', (
      select jsonb_build_object(
        'total', count(*),
        'succeeded', count(*) filter (where lower(status) = 'succeeded'),
        'pending', count(*) filter (where lower(status) in ('created','processing')),
        'failed', count(*) filter (where lower(status) in ('failed','cancelled','canceled','expired','refunded')),
        'amount_succeeded_xof', coalesce(sum(amount) filter (
          where lower(status) = 'succeeded' and upper(currency) = 'XOF'
        ), 0),
        'amount_pending_xof', coalesce(sum(amount) filter (
          where lower(status) in ('created','processing') and upper(currency) = 'XOF'
        ), 0)
      )
      from deposit_rows
    ),

    'crypto_buy', (
      select jsonb_build_object(
        'total', count(*),
        'completed', count(*) filter (where lower(status) in (
          'completed','succeeded','success','successful','settled','confirmed'
        )),
        'pending', count(*) filter (where lower(status) in (
          'pending','processing','created','in_review','pending_kyc','queued'
        )),
        'failed', count(*) filter (where lower(status) in (
          'failed','error','cancelled','canceled','expired','rejected'
        )),
        'draft', count(*) filter (where lower(status) = 'draft')
      )
      from crypto_rows where direction = 'buy_crypto'
    ),

    'crypto_sell', (
      select jsonb_build_object(
        'total', count(*),
        'completed', count(*) filter (where lower(status) in (
          'completed','succeeded','success','successful','settled','confirmed'
        )),
        'pending', count(*) filter (where lower(status) in (
          'pending','processing','created','in_review','pending_kyc','queued'
        )),
        'failed', count(*) filter (where lower(status) in (
          'failed','error','cancelled','canceled','expired','rejected'
        )),
        'draft', count(*) filter (where lower(status) = 'draft')
      )
      from crypto_rows where direction = 'sell_crypto'
    ),

    'numbers', (
      select jsonb_build_object(
        'total', count(*),
        'completed', count(*) filter (where lower(status) in (
          'received','finished','completed','success','successful'
        )),
        'pending', count(*) filter (where lower(status) in (
          'pending','created','processing','active','waiting_sms','waiting','in_progress'
        )),
        'failed', count(*) filter (where lower(status) in (
          'failed','error','cancelled','canceled','expired','refunded'
        )),
        'charged_xof', coalesce(sum(charged_xof) filter (where lower(status) not in (
          'failed','error','cancelled','canceled','expired','refunded'
        )), 0),
        'provider_cost_xof', coalesce(sum(provider_cost_xof) filter (where lower(status) not in (
          'failed','error','cancelled','canceled','expired','refunded'
        )), 0),
        'gross_margin_xof', coalesce(sum(gross_margin_xof) filter (where lower(status) not in (
          'failed','error','cancelled','canceled','expired','refunded'
        )), 0)
      )
      from number_rows
    ),

    'card_transactions', (
      select jsonb_build_object(
        'total', count(*),
        'succeeded', count(*) filter (where lower(status) in (
          'succeeded','success','successful','approved','settled','completed','cleared'
        )),
        'pending', count(*) filter (where lower(status) in (
          'created','processing','pending','authorized'
        )),
        'failed', count(*) filter (where lower(status) in (
          'failed','declined','reversed','cancelled','canceled','refunded'
        ))
      )
      from card_transaction_rows
    ),

    'provider_operations', (
      select jsonb_build_object(
        'total', count(*),
        'pending', count(*) filter (where lower(status) in ('pending','created','processing')),
        'failed', count(*) filter (where lower(status) in ('failed','error','rejected','cancelled','canceled'))
      )
      from provider_operation_rows
    ),

    'providers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'provider', case
          when provider = 'non_attribue' then 'Non attribué (brouillon)'
          when provider = 'saspay' then 'SasPay'
          when provider = 'monerails' then 'Monerails'
          when provider = 'yellowcard' then 'Yellow Card'
          else initcap(replace(provider, '_', ' '))
        end,
        'service', service,
        'country', country,
        'total', total,
        'succeeded', succeeded,
        'pending', pending,
        'failed', failed,
        'draft', draft,
        'other', other
      ) order by total desc, provider, service, country)
      from (
        select provider, service, country,
               count(*)::bigint as total,
               count(*) filter (where lower(status) in (
                 'completed','succeeded','success','successful','approved','settled','confirmed','received','finished'
               ))::bigint as succeeded,
               count(*) filter (where lower(status) in (
                 'created','processing','pending','pending_payment','payment_processing',
                 'payment_confirmed','card_processing','waiting_sms','active','in_review',
                 'pending_kyc','queued','initiated'
               ))::bigint as pending,
               count(*) filter (where lower(status) in (
                 'failed','error','payment_failed','card_issue_failed','cancelled','canceled',
                 'expired','rejected','declined','refunded','refund_pending'
               ))::bigint as failed,
               count(*) filter (where lower(status) = 'draft')::bigint as draft,
               count(*) filter (where lower(status) not in (
                 'completed','succeeded','success','successful','approved','settled','confirmed',
                 'received','finished','created','processing','pending','pending_payment',
                 'payment_processing','payment_confirmed','card_processing','waiting_sms','active',
                 'in_review','pending_kyc','queued','initiated','failed','error','payment_failed',
                 'card_issue_failed','cancelled','canceled','expired','rejected','declined',
                 'refunded','refund_pending','draft'
               ))::bigint as other
        from provider_events
        group by provider, service, country
      ) grouped
    ), '[]'::jsonb),

    'countries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'country', country,
        'card_orders', card_orders,
        'deposits', deposits,
        'crypto_buys', crypto_buys,
        'crypto_sells', crypto_sells,
        'number_orders', number_orders,
        'card_transactions', card_transactions,
        'total', total
      ) order by total desc, country)
      from (
        select country,
          count(*) filter (where category = 'card_orders')::bigint as card_orders,
          count(*) filter (where category = 'deposits')::bigint as deposits,
          count(*) filter (where category = 'crypto_buys')::bigint as crypto_buys,
          count(*) filter (where category = 'crypto_sells')::bigint as crypto_sells,
          count(*) filter (where category = 'number_orders')::bigint as number_orders,
          count(*) filter (where category = 'card_transactions')::bigint as card_transactions,
          count(*)::bigint as total
        from country_events
        group by country
      ) grouped
    ), '[]'::jsonb),

    'daily', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', day,
        'card_orders', card_orders,
        'deposits', deposits,
        'crypto_buys', crypto_buys,
        'crypto_sells', crypto_sells,
        'number_orders', number_orders,
        'card_transactions', card_transactions
      ) order by day)
      from (
        select g.day::date as day,
          count(*) filter (where e.category = 'card_orders')::bigint as card_orders,
          count(*) filter (where e.category = 'deposits')::bigint as deposits,
          count(*) filter (where e.category = 'crypto_buys')::bigint as crypto_buys,
          count(*) filter (where e.category = 'crypto_sells')::bigint as crypto_sells,
          count(*) filter (where e.category = 'number_orders')::bigint as number_orders,
          count(*) filter (where e.category = 'card_transactions')::bigint as card_transactions
        from generate_series(
          v_from::date,
          (v_to - interval '1 microsecond')::date,
          interval '1 day'
        ) as g(day)
        left join daily_events e on e.day = g.day::date
        group by g.day::date
      ) daily_rows
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;

revoke all on function public.admin_performance_analytics(timestamptz, timestamptz) from public;
revoke all on function public.admin_performance_analytics(timestamptz, timestamptz) from anon;
revoke all on function public.admin_performance_analytics(timestamptz, timestamptz) from authenticated;
grant execute on function public.admin_performance_analytics(timestamptz, timestamptz) to authenticated;

create index if not exists payment_intents_admin_created_idx
  on public.payment_intents (created_at desc);
create index if not exists card_orders_admin_created_idx
  on public.card_orders (created_at desc);
create index if not exists virtual_number_orders_admin_created_idx
  on public.virtual_number_orders (created_at desc);
create index if not exists card_provider_transactions_admin_created_idx
  on public.card_provider_transactions (created_at desc);
create index if not exists monerails_provider_operations_admin_created_idx
  on public.monerails_provider_operations (created_at desc);
