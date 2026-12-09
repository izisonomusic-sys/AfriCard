alter table public.crypto_exchange_orders
  add column if not exists customer_first_name text,
  add column if not exists customer_last_name text;

revoke update on public.crypto_exchange_orders from authenticated;
grant update (payment_method, mobile_money_operator, mobile_money_phone, customer_first_name, customer_last_name)
  on public.crypto_exchange_orders to authenticated;
