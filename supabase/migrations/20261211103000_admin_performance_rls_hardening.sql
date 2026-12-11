-- Harden the admin analytics RPC: use the caller's privileges and grant read-only
-- access to admin rows only. Existing user ownership policies remain unchanged.

alter function public.admin_performance_analytics(timestamptz, timestamptz)
  security invoker;

drop policy if exists "Admins can read payment intents for analytics" on public.payment_intents;
create policy "Admins can read payment intents for analytics"
  on public.payment_intents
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

drop policy if exists "Admins can read card orders for analytics" on public.card_orders;
create policy "Admins can read card orders for analytics"
  on public.card_orders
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

drop policy if exists "Admins can read crypto exchange orders for analytics" on public.crypto_exchange_orders;
create policy "Admins can read crypto exchange orders for analytics"
  on public.crypto_exchange_orders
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
