-- Secure administrator controls for crypto margin configuration.
drop policy if exists "Admins can update crypto margin policy" on public.crypto_exchange_margin_policy;
create policy "Admins can update crypto margin policy"
  on public.crypto_exchange_margin_policy for update to authenticated
  using (exists (select 1 from public.admin_roles ar where ar.user_id=(select auth.uid()) and ar.role='admin'))
  with check (exists (select 1 from public.admin_roles ar where ar.user_id=(select auth.uid()) and ar.role='admin'));
grant update (buy_margin_bps,sell_margin_bps,minimum_fee_xof) on public.crypto_exchange_margin_policy to authenticated;
create or replace function public.admin_update_crypto_margin_policy(p_buy_margin_bps integer,p_sell_margin_bps integer,p_minimum_fee_xof bigint)
returns jsonb language plpgsql security invoker
set search_path to 'pg_catalog','public','auth'
as $function$
declare v_row public.crypto_exchange_margin_policy%rowtype;
begin
 if auth.uid() is null or not exists(select 1 from public.admin_roles ar where ar.user_id=auth.uid() and ar.role='admin') then
  raise exception 'Accès réservé aux administrateurs' using errcode='42501';
 end if;
 if p_buy_margin_bps is null or p_sell_margin_bps is null or p_buy_margin_bps<0 or p_sell_margin_bps<0 or p_buy_margin_bps>5000 or p_sell_margin_bps>5000 then
  raise exception 'Les marges doivent être comprises entre 0 et 50 %%' using errcode='22023';
 end if;
 if p_buy_margin_bps<=p_sell_margin_bps then
  raise exception 'La marge achat doit être strictement supérieure à la marge vente' using errcode='22023';
 end if;
 if p_minimum_fee_xof is null or p_minimum_fee_xof<0 or p_minimum_fee_xof>10000000 then
  raise exception 'Les frais minimum doivent être compris entre 0 et 10 000 000 FCFA' using errcode='22023';
 end if;
 update public.crypto_exchange_margin_policy set buy_margin_bps=p_buy_margin_bps,sell_margin_bps=p_sell_margin_bps,minimum_fee_xof=p_minimum_fee_xof,updated_at=now()
 where policy_key='default' returning * into v_row;
 if not found then raise exception 'Barème de marge crypto introuvable'; end if;
 return jsonb_build_object('buy_margin_bps',v_row.buy_margin_bps,'sell_margin_bps',v_row.sell_margin_bps,'minimum_fee_xof',v_row.minimum_fee_xof,'live_pricing_enabled',v_row.live_pricing_enabled,'updated_at',v_row.updated_at);
end;$function$;
revoke all on function public.admin_update_crypto_margin_policy(integer,integer,bigint) from public,anon;
grant execute on function public.admin_update_crypto_margin_policy(integer,integer,bigint) to authenticated;
