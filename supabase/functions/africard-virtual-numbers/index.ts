import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const PROVIDER = "https://5sim.net/v1";
const BASE_RETAIL_PRICE_XOF = 500;
const MIN_MARGIN_ABOVE_BASE_XOF = 100;
function retailPriceXof(providerCostXof:number){return providerCostXof>BASE_RETAIL_PRICE_XOF?providerCostXof+MIN_MARGIN_ABOVE_BASE_XOF:BASE_RETAIL_PRICE_XOF;}
const labels: Record<string,string> = {whatsapp:"WhatsApp",facebook:"Facebook",telegram:"Telegram",instagram:"Instagram",tiktok:"TikTok",google:"Google / YouTube",amazon:"Amazon",microsoft:"Microsoft",openai:"OpenAI / ChatGPT",twitter:"X",x:"X",uber:"Uber",airbnb:"Airbnb",yahoo:"Yahoo",discord:"Discord",snapchat:"Snapchat",netflix:"Netflix",steam:"Steam",spotify:"Spotify",tinder:"Tinder",viber:"Viber",wechat:"WeChat",line:"LINE",linkedin:"LinkedIn",paypal:"PayPal",binance:"Binance",coinbase:"Coinbase",ebay:"eBay",apple:"Apple",twitch:"Twitch",reddit:"Reddit",pinterest:"Pinterest",yandex:"Yandex",vk:"VK",imo:"imo",signal:"Signal"};
function serviceLabel(id:string){return labels[id]||id.replace(/[-_]/g," ").replace(/\\b\\w/g,c=>c.toUpperCase());}
function isoValue(v:any){return v&&typeof v==="object"?String(Object.keys(v)[0]||""):String(v||"");}
function offersFor(data:any,country:string,service:string){const branch=data?.[country]?.[service]||data?.[service]||{};return Object.entries(branch).map(([operator,v]:[string,any])=>({operator,cost:Number(v?.cost),count:Number(v?.count||0),rate:Number(v?.rate)||null})).filter(o=>Number.isFinite(o.cost)&&o.cost>0&&o.count>0).sort((a,b)=>a.cost-b.cost);}
const json = (body: unknown, status=200) => new Response(JSON.stringify(body), {
  status, headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}
});
async function provider(path:string, token?:string) {
  const headers:Record<string,string>={Accept:"application/json"};
  if(token) headers.Authorization="Bearer "+token;
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),9000);let res:Response;try{res=await fetch(PROVIDER+path,{headers,signal:controller.signal})}catch(error){if(controller.signal.aborted)throw new Error('5SIM ne répond pas dans le délai de 9 secondes. Réessayez.');throw error}finally{clearTimeout(timer)}
  const raw=await res.text();
  let data:any; try{data=raw?JSON.parse(raw):{};}catch{data={message:raw};}
  if(!res.ok) throw new Error(data?.message || data?.error || "Fournisseur indisponible ("+res.status+").");
  return data;
}
async function fxRate() {
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),8000);let res:Response;try{res=await fetch("https://open.er-api.com/v6/latest/USD",{headers:{Accept:"application/json"},signal:controller.signal})}catch(error){if(controller.signal.aborted)throw new Error("Taux USD/XOF trop lent à répondre.");throw error}finally{clearTimeout(timer)}
  if(!res.ok) throw new Error("Taux USD/XOF indisponible.");
  const f=await res.json(); const rate=Number(f?.rates?.XOF);
  const updated=Number(f?.time_last_update_unix);
  const age=Date.now()/1000-updated;
  if(f?.result!=="success"||!Number.isFinite(rate)||rate<=0||!Number.isFinite(updated)||age< -3600||age>72*3600)
    throw new Error("Taux USD/XOF absent ou trop ancien.");
  return {rate,updatedAt:new Date(updated*1000).toISOString()};
}
function bestOffer(data:any) {
  const root=data && typeof data==="object" ? data : {};
  const offers:any[]=[];
  const walk=(v:any)=>{
    if(!v||typeof v!=="object") return;
    if("cost" in v) {
      const cost=Number(v.cost), count=Number(v.count ?? 0);
      if(Number.isFinite(cost)&&cost>0&&Number.isFinite(count)&&count>0) offers.push({cost,count,rate:Number(v.rate)||null,operator:"any"});
      return;
    }
    for(const [k,val] of Object.entries(v)) walk(val);
  };
  walk(root);
  offers.sort((a,b)=>a.cost-b.cost);
  return offers[0]||null;
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors});
  if(req.method!=="POST") return json({error:"Méthode non autorisée."},405);
  try{
    const auth=req.headers.get("Authorization")||"";
    if(!auth.startsWith("Bearer ")) return json({error:"Connexion requise."},401);
    const url=Deno.env.get("SUPABASE_URL")!;
    const anon=Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false}});
    const {data:userData,error:userErr}=await userClient.auth.getUser();
    const user=userData?.user;
    if(userErr||!user) return json({error:"Session invalide. Reconnectez-vous."},401);
    const admin=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    const body=await req.json().catch(()=>({}));
    const action=String(body.action||"");
    const apiKey=Deno.env.get("FIVESIM_API_KEY")||"";

    if(action==="provider-health"){
      const {data:role,error:roleErr}=await admin.from("admin_roles").select("role").eq("user_id",user.id).eq("role","admin").maybeSingle();
      if(roleErr) throw roleErr;
      if(!role) return json({error:"Accès administrateur requis."},403);
      if(!apiKey) return json({connected:false,key_configured:false,error:"Secret FIVESIM_API_KEY absent. Vérifiez le nom exact du secret dans Supabase."});
      try {
        const profile=await provider("/user/profile",apiKey);
        return json({connected:true,key_configured:true,balance:Number(profile.balance),currency:"5SIM credits",provider_user_id:profile.id,account_email:profile.email||null});
      } catch(providerError) {
        return json({connected:false,key_configured:true,error:"La clé FIVESIM_API_KEY est présente, mais 5SIM refuse la vérification : "+String(providerError?.message||providerError)});
      }
    }

    if(action==="catalog"){
      const unwrap=(value:any)=>value?.data&&typeof value.data==="object"?value.data:value;
      if(!body.country){
        const raw=unwrap(await provider("/guest/countries"));
        const entries=Array.isArray(raw)?raw.map((value:any,index:number)=>[String(value?.slug||value?.code||value?.iso||index),value]):Object.entries(raw||{});
        const rows=entries.map(([slug,value]:[string,any])=>({slug:String(value?.slug||slug),name:String(value?.text_en||value?.name||value?.country||slug),iso:isoValue(value?.iso).toUpperCase(),prefix:isoValue(value?.prefix)})).filter(row=>/^[a-z0-9-]+$/i.test(row.slug)&&row.name).sort((a,b)=>a.name.localeCompare(b.name));
        if(!rows.length)throw new Error("5SIM n’a retourné aucun pays disponible.");
        return json({countries:rows,provider:"5SIM"});
      }
      const country=String(body.country).toLowerCase();
      if(!/^[a-z0-9-]+$/.test(country)) return json({error:"Pays invalide."},400);
      const rawProducts=unwrap(await provider("/guest/products/"+encodeURIComponent(country)+"/any"));
      const entries=Array.isArray(rawProducts)?rawProducts.map((value:any,index:number)=>[String(value?.id||value?.code||value?.slug||index),value]):Object.entries(rawProducts||{});
      const services=entries.filter(([id,value]:[string,any])=>String(value?.Category??value?.category??value?.type??"").toLowerCase()==="activation").map(([id,value]:[string,any])=>({id:String(value?.id||id),label:serviceLabel(String(value?.id||id)),logo:String(value?.id||id).toLowerCase(),available:Number(value?.Qty??value?.qty??value?.available??0)||0,price_usd:Number(value?.Price??value?.price??0)||0})).filter(service=>service.id).sort((a,b)=>a.label.localeCompare(b.label));
      return json({country,services,provider:"5SIM"});
    }
    if(action==="offers"){
      const country=String(body.country||"").toLowerCase(),service=String(body.service||"").toLowerCase();
      if(!/^[a-z0-9]+$/.test(country)||!/^[a-z0-9]+$/.test(service)) return json({error:"Pays ou plateforme invalide."},400);
      const [prices,fx]=await Promise.all([provider("/guest/prices?country="+encodeURIComponent(country)+"&product="+encodeURIComponent(service)),fxRate()]);
      const offers=offersFor(prices,country,service).map(o=>{const providerCostXof=Math.ceil((o.cost/100)*fx.rate);return {operator:o.operator,provider_price_usd:o.cost/100,provider_cost_xof:providerCostXof,available:o.count,delivery_rate:o.rate,amount_xof:retailPriceXof(providerCostXof),gross_margin_xof:retailPriceXof(providerCostXof)-providerCostXof};});
      return offers.length?json({offers,base_retail_price_xof:BASE_RETAIL_PRICE_XOF,margin_above_base_xof:MIN_MARGIN_ABOVE_BASE_XOF,rate:fx.rate,rate_updated_at:fx.updatedAt,provider:"5SIM"}):json({error:"Aucune offre disponible pour ce pays et cette plateforme."},409);
    }
    if(action==="quote"){
      const country=String(body.country||"").toLowerCase(),service=String(body.service||"").toLowerCase(),operator=String(body.operator||"").toLowerCase();
      if(!/^[a-z0-9]+$/.test(country)||!/^[a-z0-9]+$/.test(service)||!/^[a-z0-9]+$/.test(operator)) return json({error:"Pays, plateforme ou opérateur invalide."},400);
      const [prices,fx]=await Promise.all([provider("/guest/prices?country="+encodeURIComponent(country)+"&product="+encodeURIComponent(service)),fxRate()]);
      const offer=offersFor(prices,country,service).find(o=>o.operator===operator);
      if(!offer) return json({error:"Cette offre n’est plus disponible. Vérifiez à nouveau les disponibilités."},409);
      const priceUsd=offer.cost/100,providerCostXof=Math.ceil(priceUsd*fx.rate),amountXof=retailPriceXof(providerCostXof);
      const {data:quote,error}=await admin.from("virtual_number_quotes").insert({user_id:user.id,country,service,provider_operator:operator,provider_price_usd:priceUsd,provider_cost_xof:providerCostXof,fx_rate_xof_per_usd:fx.rate,amount_xof:amountXof,expires_at:new Date(Date.now()+120000).toISOString()}).select("id,country,service,provider_operator,provider_price_usd,provider_cost_xof,fx_rate_xof_per_usd,amount_xof,expires_at").single();
      if(error) throw error;
      return json({quote,available:offer.count,delivery_rate:offer.rate,provider:"5SIM"});
    }
    if(action==="buy"){
      if(!apiKey) return json({error:"Le fournisseur 5SIM n'est pas encore connecté. La clé API doit être ajoutée aux secrets Supabase avant tout achat."},503);
      const quoteId=String(body.quote_id||"");
      const {data:q,error:qe}=await admin.from("virtual_number_quotes").select("*").eq("id",quoteId).eq("user_id",user.id).maybeSingle();
      if(qe) throw qe;
      if(!q||q.consumed_at||new Date(q.expires_at).getTime()<Date.now()) return json({error:"Ce devis a expiré ou a déjà été utilisé. Vérifiez à nouveau le prix."},409);
      const latestPrices=await provider("/guest/prices?country="+encodeURIComponent(q.country)+"&product="+encodeURIComponent(q.service));
      const currentOffer=offersFor(latestPrices,q.country,q.service).find(o=>o.operator===q.provider_operator);
      if(!currentOffer||Math.abs(currentOffer.cost/100-Number(q.provider_price_usd))>0.000001)
        return json({error:"Le tarif fournisseur a changé. Aucun débit n’a été effectué. Vérifiez à nouveau les offres."},409);
      const liveProviderCostXof=Math.ceil((currentOffer.cost/100)*Number(q.fx_rate_xof_per_usd));
      const liveRetailPriceXof=retailPriceXof(liveProviderCostXof);
      if(liveRetailPriceXof!==Number(q.amount_xof)) return json({error:"Le prix final a changé depuis le devis. Aucun débit n’a été effectué. Vérifiez à nouveau les offres."},409);
      const idem="vnum-"+q.id;
      const {data:order,error:oe}=await admin.from("virtual_number_orders").insert({
        user_id:user.id,provider:"5sim",idempotency_key:idem,country:q.country,service:q.service,
        provider_price_usd:q.provider_price_usd,provider_cost_xof:liveProviderCostXof,gross_margin_xof:liveRetailPriceXof-liveProviderCostXof,fx_rate_xof_per_usd:q.fx_rate_xof_per_usd,
        charged_xof:liveRetailPriceXof,status:"pending"
      }).select("*").single();
      if(oe) throw oe;
      const {error:debitErr}=await admin.rpc("debit_virtual_number_wallet",{
        p_user_id:user.id,p_amount_xof:liveRetailPriceXof,p_reference:"vnum-debit:"+order.id,
        p_description:"Achat numéro virtuel "+q.service+" ("+q.country+")",
        p_metadata:{order_id:order.id,provider:"5sim"}
      });
      if(debitErr){
        await admin.from("virtual_number_orders").update({status:"failed"}).eq("id",order.id);
        return json({error:debitErr.message.includes("insufficient_wallet_balance")?"Solde du portefeuille insuffisant.": "Impossible de débiter le portefeuille."},409);
      }
      await admin.from("virtual_number_quotes").update({consumed_at:new Date().toISOString()}).eq("id",q.id);
      const buyUrl=PROVIDER+"/user/buy/activation/"+encodeURIComponent(q.country)+"/"+encodeURIComponent(q.provider_operator||"any")+"/"+encodeURIComponent(q.service);
      let response:Response;
      try{
        response=await fetch(buyUrl,{headers:{Authorization:"Bearer "+apiKey,Accept:"application/json"}});
      }catch(e){
        await admin.from("virtual_number_orders").update({status:"pending",provider_payload:{uncertain_provider_response:true,reason:String(e)}}).eq("id",order.id);
        return json({error:"La réponse de 5SIM est incertaine. N’effectuez pas un nouvel achat ; contactez le support AfriCard pour vérifier la commande avant tout remboursement."},503);
      }
      const raw=await response.text();let bought:any;try{bought=JSON.parse(raw)}catch{bought={message:raw}}
      if(!response.ok||!bought?.id||!bought?.phone){
        const refund=await admin.rpc("refund_virtual_number_wallet",{p_user_id:user.id,p_amount_xof:liveRetailPriceXof,p_reference:"vnum-refund:"+order.id,p_description:"Remboursement achat numéro virtuel échoué",p_metadata:{order_id:order.id,reason:bought?.message||"provider_rejected"}});
        if(refund.error){
          await admin.from("virtual_number_orders").update({status:"pending",provider_payload:{error:bought?.message||"provider_rejected",refund_pending:true,refund_error:refund.error.message}}).eq("id",order.id);
          return json({error:"Le fournisseur a refusé le numéro et le remboursement n’a pas pu être confirmé. Contactez le support AfriCard; ne relancez pas l’achat.",order_id:order.id,refund_pending:true},503);
        }
        await admin.from("virtual_number_orders").update({status:"refunded",provider_payload:{error:bought?.message||"provider_rejected",refund_confirmed:true}}).eq("id",order.id);
        return json({error:bought?.message||"Le fournisseur n'a pas pu attribuer de numéro.",refunded:true},502);
      }
      const receivedPhone=String(bought.phone).trim();
      if(!/^\\+?[1-9]\\d{7,14}$/.test(receivedPhone)){
        await admin.from("virtual_number_orders").update({provider_order_id:String(bought.id),phone:null,operator:bought.operator||null,provider_expires_at:bought.expires||null,status:"pending",provider_payload:{...bought,phone_validation:"invalid_or_incomplete"}}).eq("id",order.id);
        return json({error:"5SIM a retourné un numéro incomplet. La commande est conservée en vérification ; aucun deuxième achat ne doit être lancé. Contactez le support AfriCard."},502);
      }
      const status=String(bought.status||"PENDING").toUpperCase()==="RECEIVED"?"received":"waiting_sms";
      const {data:saved,error:saveErr}=await admin.from("virtual_number_orders").update({
        provider_order_id:String(bought.id),phone:receivedPhone,operator:bought.operator||null,
        provider_expires_at:bought.expires||null,status,provider_payload:bought
      }).eq("id",order.id).select("*").single();
      if(saveErr) throw saveErr;
      return json({order:saved},201);
    }

    if(action==="status"||action==="cancel"||action==="finish"){
      if(!apiKey) return json({error:"Le fournisseur 5SIM n'est pas encore connecté."},503);
      const id=String(body.order_id||"");
      const {data:o,error:oe}=await admin.from("virtual_number_orders").select("*").eq("id",id).eq("user_id",user.id).maybeSingle();
      if(oe) throw oe;
      if(!o||!o.provider_order_id) return json({error:"Commande introuvable."},404);
      let result:any;
      if(action==="status"){
        result=await provider("/user/check/"+encodeURIComponent(o.provider_order_id),apiKey);
        const sms=Array.isArray(result.sms)?result.sms[0]:null;
        const next=String(result.status||"").toUpperCase()==="RECEIVED"?"received":String(result.status||"").toUpperCase()==="FINISHED"?"finished":String(result.status||"").toUpperCase()==="CANCELED"?"cancelled":o.status;
        const {data:saved,error}=await admin.from("virtual_number_orders").update({
          status:next,sms_code:sms?.code||o.sms_code,sms_text:sms?.text||o.sms_text,provider_payload:result
        }).eq("id",o.id).select("*").single();
        if(error) throw error;
        return json({order:saved});
      }
      if(action==="cancel"){
        result=await provider("/user/cancel/"+encodeURIComponent(o.provider_order_id),apiKey);
        const st=String(result.status||"").toUpperCase();
        if(st==="CANCELED"||st==="CANCELLED"){
          const refund=await admin.rpc("refund_virtual_number_wallet",{p_user_id:user.id,p_amount_xof:o.charged_xof,p_reference:"vnum-refund:"+o.id,p_description:"Remboursement numéro virtuel annulé",p_metadata:{order_id:o.id,provider:"5sim"}});
          if(refund.error){
            await admin.from("virtual_number_orders").update({status:"pending",provider_payload:{...result,refund_pending:true,refund_error:refund.error.message}}).eq("id",o.id);
            return json({error:"L’annulation est confirmée par 5SIM, mais le remboursement portefeuille n’a pas pu être confirmé. Contactez le support AfriCard.",order_id:o.id,refund_pending:true},503);
          }
          const {data:saved,error}=await admin.from("virtual_number_orders").update({status:"refunded",provider_payload:{...result,refund_confirmed:true}}).eq("id",o.id).select("*").single();
          if(error) throw error;
          return json({order:saved,refunded:true});
        }
        return json({error:"Le fournisseur n'a pas confirmé l'annulation. Le remboursement n'a pas été effectué.",provider:result},409);
      }
      result=await provider("/user/finish/"+encodeURIComponent(o.provider_order_id),apiKey);
      const {data:saved,error}=await admin.from("virtual_number_orders").update({status:"finished",provider_payload:result}).eq("id",o.id).select("*").single();
      if(error) throw error;
      return json({order:saved});
    }

    if(action==="orders"){
      const {data:orders,error}=await admin.from("virtual_number_orders").select("id,country,service,phone,charged_xof,status,sms_code,sms_text,provider_expires_at,created_at").eq("user_id",user.id).order("created_at",{ascending:false}).limit(50);
      if(error) throw error;
      return json({orders:orders||[]});
    }
    return json({error:"Action inconnue."},400);
  }catch(error){
    return json({error:error instanceof Error?error.message:"Erreur interne."},500);
  }
});