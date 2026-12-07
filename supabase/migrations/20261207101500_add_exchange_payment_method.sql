alter table public.crypto_exchange_orders
  add column if not exists payment_method text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'crypto_exchange_orders_payment_method_check'
      and conrelid = 'public.crypto_exchange_orders'::regclass
  ) then
    alter table public.crypto_exchange_orders
      add constraint crypto_exchange_orders_payment_method_check
      check (payment_method is null or payment_method in ('mobile_money','wallet'));
  end if;
end $$;

drop policy if exists "Users can update payment method on their own exchange drafts"
  on public.crypto_exchange_orders;
create policy "Users can update payment method on their own exchange drafts"
  on public.crypto_exchange_orders
  for update to authenticated
  using ((select auth.uid()) = user_id and status = 'draft')
  with check ((select auth.uid()) = user_id and status = 'draft');

grant update (payment_method) on public.crypto_exchange_orders to authenticated;
