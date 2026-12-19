import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createCardMobileMoney, issuePaidCardOrder, refundCardOrderByMobileMoney } from "./card-payment.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, idempotency-key, monerail-signature","Access-Control-Allow-Methods":"POST, OPTIONS"};
const API="https://api.monerails.com/v1";
const json=(b:any,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const dbAdmin=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
async function syncAggregateKyc(db:any,userId:string){
 const rows=await db.from("user_provider_kyc").select("provider,status").eq("user_id",userId);
 if(rows.error)throw rows.error;
 const states=new Map((rows.data||[]).map((r:any)=>[r.provider,r.status]));
 const monerails=states.get("monerails")||"not_started";
 const cryptoStatus=states.get("crypto")||"not_started";
 const allVerified=monerails==="verified"&&cryptoStatus==="verified";
 const anyRejected=monerails==="rejected"||cryptoStatus==="rejected";
 const anyNeedsReview=monerails==="needs_review"||cryptoStatus==="needs_review";
 const profileStatus=monerails==="verified"?"verified":monerails==="rejected"?"rejected":monerails==="needs_review"?"needs_review":"pending";
 const up=await db.from("profiles").update({kyc_status:profileStatus,updated_at:new Date().toISOString()}).eq("id",userId);
 if(up.error)throw up.error;
 return {all_verified:allVerified,providers:{monerails,crypto:cryptoStatus}};
}

async function authUser(req:Request){const h=req.headers.get("Authorization")||"";if(!h.startsWith("Bearer "))return null;const c=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:h}},auth:{persistSession:false,autoRefreshToken:false}});const r=await c.auth.getUser();return r.error||!r.data.user?null:r.data.user;}
function ensureLiveKey(){const k=Deno.env.get("MONERAILS_API_KEY")||"";if(!k)throw new Error("MONERAILS_API_KEY_MISSING");if(k.startsWith("mr_test_")){const e:any=new Error("MONERAILS_TEST_KEY_BLOCKED_IN_PRODUCTION");e.status=403;throw e;}}
async function callApi(path:string,method="GET",body?:any,idem?:string){const key=Deno.env.get("MONERAILS_API_KEY");if(!key)throw new Error("MONERAILS_API_KEY_MISSING");const headers:any={Authorization:"Bearer "+key,Accept:"application/json"};if(body!==undefined)headers["Content-Type"]="application/json";if(idem)headers["Idempotency-Key"]=idem;const res=await fetch(API+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(4500)});const raw=await res.text();let data:any={};try{data=raw?JSON.parse(raw):{};}catch{data={message:raw.slice(0,400)}}if(!res.ok){const e:any=new Error(data?.error?.message||data?.message||data?.error?.code||("Monerails HTTP "+res.status));e.status=res.status;e.code=data?.error?.code||"provider_error";throw e;}return {status:res.status,data};}
async function fx(){const r=await fetch("https://open.er-api.com/v6/latest/USD",{signal:AbortSignal.timeout(4500)});if(!r.ok)throw new Error("FX_UNAVAILABLE");const d=await r.json();const rate=Number(d?.rates?.XOF),t=Number(d?.time_last_update_unix),age=Date.now()/1000-t;if(d?.result!=="success"||!Number.isFinite(rate)||rate<=0||!Number.isFinite(t)||age < -3600||age>259200)throw new Error("FX_STALE");return {rate,updated:new Date(t*1000).toISOString()};}
async function cardProgramStatus(){
 const r=await callApi("/balance");
 const b=r.data||{};
 const cardBalance=Number(b.cards?.amount);
 if(b.livemode!==true)return {available:false,code:"issuer_not_live",message:"La clé Monerails ne correspond pas au mode Live.",livemode:!!b.livemode};
 if(!b.cards||!Number.isFinite(cardBalance))return {available:false,code:"issuer_cards_balance_unavailable",message:"Le solde cartes Monerails est inaccessible. Vérifiez le rôle Owner ou Finance de la clé API.",livemode:true};
 if(cardBalance<200)return {available:false,code:"issuer_cards_balance_insufficient",message:"Le solde cartes du fournisseur est insuffisant. Il faut au moins 2,00 USD pour couvrir les frais d’émission et le solde initial de 1 USD.",livemode:true,cards_balance_usd:(cardBalance/100).toFixed(2),required_usd:"2.00"};
 return {available:true,code:"ready",message:"Compte Monerails Live et solde cartes fournisseur disponibles.",livemode:true,cards_balance_usd:(cardBalance/100).toFixed(2),required_usd:"2.00"};
}

async function verifyHook(raw:Uint8Array,header:string,secret:string){let ts="";const sigs:string[]=[];for(const p of header.split(",")){const i=p.indexOf("=");if(i<1)continue;const k=p.slice(0,i).trim(),v=p.slice(i+1).trim();if(k==="t")ts=v;if(k==="v1")sigs.push(v);}if(!/^\d+$/.test(ts)||!sigs.length||Math.abs(Date.now()/1000-Number(ts))>300)return false;const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const msg=new Uint8Array([...new TextEncoder().encode(ts+"."),...raw]);const dig=new Uint8Array(await crypto.subtle.sign("HMAC",k,msg));const expected=[...dig].map(x=>x.toString(16).padStart(2,"0")).join("");return sigs.some(s=>s.length===expected.length&&[...s].reduce((a,c,i)=>a|(c.charCodeAt(0)^expected.charCodeAt(i)),0)===0);}
async function webhook(req:Request){const secret=Deno.env.get("MONERAILS_WEBHOOK_SECRET");if(!secret)return json({error:"Webhook secret not configured"},503);const raw=new Uint8Array(await req.arrayBuffer());if(!await verifyHook(raw,req.headers.get("Monerail-Signature")||"",secret))return json({error:"Invalid signature"},401);let ev:any;try{ev=JSON.parse(new TextDecoder().decode(raw));}catch{return json({error:"Invalid JSON"},400);}const eventId=String(ev.id||req.headers.get("Monerail-Event-Id")||""),type=String(ev.type||req.headers.get("Monerail-Event-Type")||""),o=ev.data?.object||{};if(!eventId||!type)return json({error:"Missing event id/type"},400);const db=dbAdmin();const ins=await db.from("monerails_webhook_events").insert({event_id:eventId,event_type:type,livemode:!!ev.livemode,payload:type==="cardholder.kyc_updated"?{id:eventId,type,livemode:!!ev.livemode,cardholder_id:String(o.id||""),status:String(o.verification?.status||o.status||"pending"),reason:o.verification?.reason||null}:ev});if(ins.error?.code==="23505"){const previous=await db.from("monerails_webhook_events").select("processed_at").eq("event_id",eventId).maybeSingle();if(previous.data?.processed_at)return json({received:true,duplicate:true,processed:true});await db.from("monerails_webhook_events").update({processing_error:null,payload:ev}).eq("event_id",eventId);}else if(ins.error)return json({error:"Event persistence failed"},500);
if(ev.livemode!==true){await db.from("monerails_webhook_events").update({processed_at:new Date().toISOString(),processing_error:"Ignored non-live test event in production database"}).eq("event_id",eventId);return json({received:true,processed:true,ignored_test_mode:true});}
try{
 if(type.startsWith("collection.")){const ref=String(o.client_reference||"");if(ref){const q=await db.from("payment_intents").select("*").eq("id",ref).maybeSingle();const pi=q.data;if(pi&&type==="collection.succeeded"&&o.status==="succeeded"){const gross=Number(o.amount||pi.amount),fee=Number(o.fee||0),net=Number(o.net??gross-fee);const x=await db.rpc("monerails_credit_collection",{p_payment_intent_id:pi.id,p_provider_collection_id:String(o.id),p_gross_xof:gross,p_provider_fee_xof:fee,p_net_xof:net,p_payload:{event_id:eventId}});if(x.error)throw x.error;if(pi.purpose==="card_order"){const order=await db.from("card_orders").select("id").eq("payment_intent_id",pi.id).maybeSingle();if(order.data)await issuePaidCardOrder(order.data.id,{dbAdmin,callApi,json,fx,cardProgramStatus});}}else if(pi&&["collection.failed","collection.expired"].includes(type)){await db.from("payment_intents").update({status:"failed",provider_reference:String(o.id||""),updated_at:new Date().toISOString()}).eq("id",pi.id).neq("status","succeeded");if(pi.purpose==="card_order")await db.from("card_orders").update({status:"payment_failed",failure_reason:"Paiement Mobile Money "+String(o.status||type),updated_at:new Date().toISOString()}).eq("payment_intent_id",pi.id).in("status",["pending_payment","payment_processing"]);}}}
 else if(type==="cardholder.kyc_updated"){
 const st=String(o.verification?.status||o.status||"pending");
 const mapped=st==="verified"?"verified":st==="rejected"?"rejected":st==="in_review"?"in_review":"pending";
 const holder=await db.from("monerails_cardholders").select("user_id,first_name,last_name,phone,country_code,email,provider_payload").eq("provider_cardholder_id",String(o.id||"")).maybeSingle();
 if(holder.error)throw holder.error;
 const saved=await db.from("monerails_cardholders").update({status:mapped,provider_reason:o.verification?.reason||null,provider_payload:{...((holder.data?.provider_payload&&typeof holder.data.provider_payload==="object")?holder.data.provider_payload:{}),status:mapped,reason:o.verification?.reason||null,event_id:eventId,cardholder_id:String(o.id||"")},updated_at:new Date().toISOString()}).eq("provider_cardholder_id",String(o.id||""));
 if(saved.error)throw saved.error;
 if(holder.data?.user_id){
  const providerSave=await db.from("user_provider_kyc").upsert({user_id:holder.data.user_id,provider:"monerails",status:mapped,provider_reference:String(o.id||""),provider_reason:o.verification?.reason||null,verified_at:mapped==="verified"?new Date().toISOString():null,updated_at:new Date().toISOString()},{onConflict:"user_id,provider"});if(providerSave.error)throw providerSave.error;
  const cryptoInit=await db.from("user_provider_kyc").upsert({user_id:holder.data.user_id,provider:"crypto",status:"not_started",updated_at:new Date().toISOString()},{onConflict:"user_id,provider",ignoreDuplicates:true});if(cryptoInit.error)throw cryptoInit.error;
  if(mapped==="verified"){
   const profile=await db.from("profiles").select("full_name,phone,country_code,email").eq("id",holder.data.user_id).maybeSingle();
   if(profile.error)throw profile.error;
   const patch:any={updated_at:new Date().toISOString()};
   const verifiedName=[holder.data.first_name,holder.data.last_name].map((v:any)=>String(v||"").trim()).filter(Boolean).join(" ");
   if(!String(profile.data?.full_name||"").trim()&&verifiedName)patch.full_name=verifiedName;
   if(!String(profile.data?.phone||"").trim()&&holder.data.phone)patch.phone=holder.data.phone;
   const profileCountry=String(profile.data?.country_code||"").trim().toUpperCase();
   if((!profileCountry||profileCountry==="TG")&&holder.data.country_code)patch.country_code=holder.data.country_code;
   if(!String(profile.data?.email||"").trim()&&holder.data.email)patch.email=holder.data.email;
   if(Object.keys(patch).length>1){const savedProfile=await db.from("profiles").update(patch).eq("id",holder.data.user_id);if(savedProfile.error)throw savedProfile.error;}
  }
  await syncAggregateKyc(db,holder.data.user_id);
 }
}
 else if(type==="card.issued"||type==="card.issue_failed"){const h=await db.from("monerails_cardholders").select("user_id").eq("provider_cardholder_id",String(o.cardholder||"")).maybeSingle();if(h.data){const q=await db.from("card_orders").select("*").eq("user_id",h.data.user_id).in("status",["card_processing","payment_confirmed"]).order("created_at",{ascending:false}).limit(1).maybeSingle();const order=q.data;if(order){if(type==="card.issued"&&o.status==="active"){const c=await db.from("cards").upsert({user_id:h.data.user_id,order_id:order.id,network:o.network||order.network,display_name:order.display_name,color_key:order.color_key,currency:"USD",last4:o.last4||null,expiry_month:o.exp_month||null,expiry_year:o.exp_year||null,status:"active",issuer_card_reference:String(o.id),provider_card_id:String(o.id),balance_usd_cents:Number(o.balance||100),livemode:!!o.livemode,updated_at:new Date().toISOString()},{onConflict:"order_id"});if(c.error)throw c.error;await db.from("card_orders").update({status:"completed",provider_order_reference:String(o.id),updated_at:new Date().toISOString()}).eq("id",order.id);await db.from("card_margin_records").upsert({order_id:order.id,user_id:h.data.user_id,currency:"USD",creation_fee_usd:5.00,initial_card_balance_usd:Number(order.initial_balance_usd_cents||100)/100,issuer_fee_usd:Number(order.issuer_fee_usd_cents||100)/100,other_costs_usd:0.00,total_customer_charge_usd:Number(order.amount_due||6),gross_margin_usd:Number(order.amount_due||6)-Number(order.initial_balance_usd_cents||100)/100-Number(order.issuer_fee_usd_cents||100)/100,issuer_card_reference:String(o.id),status:"earned",issued_at:new Date().toISOString()},{onConflict:"order_id"});}else if(type==="card.issue_failed"){await db.from("card_orders").update({status:"card_issue_failed",failure_reason:String(o.failure_reason||o.message||"Issuer declined"),updated_at:new Date().toISOString()}).eq("id",order.id);await db.from("cards").update({status:"failed",updated_at:new Date().toISOString()}).eq("order_id",order.id);if(Number(order.wallet_debit_xof)>0){const rf=await db.rpc("monerails_refund_wallet",{p_user_id:h.data.user_id,p_amount_xof:order.wallet_debit_xof,p_reference:"card-refund:"+order.id,p_description:"Remboursement : émission de carte refusée",p_metadata:{order_id:order.id}});if(rf.error)throw rf.error;await db.from("card_orders").update({status:"refunded"}).eq("id",order.id);}else if(order.payment_intent_id){await refundCardOrderByMobileMoney(order,String(o.failure_reason||o.message||"Émission refusée par l’émetteur"),{dbAdmin,callApi,json,fx,cardProgramStatus});}await db.from("card_margin_records").update({status:"refunded"}).eq("order_id",order.id);}}}}
 else if(type.startsWith("payout.")){
 const orderId=String(o.client_reference||o.metadata?.africard_order_id||"");
 if(orderId){
  const order=await db.from("card_orders").select("id,payment_intent_id").eq("id",orderId).maybeSingle();
  if(order.data){
   const success=type==="payout.succeeded"&&o.status==="succeeded";
   await db.from("card_orders").update({status:success?"refunded":"refund_pending",failure_reason:success?"Paiement Mobile Money remboursé.":"Remboursement Mobile Money en cours ou à réessayer.",updated_at:new Date().toISOString()}).eq("id",orderId);
   if(order.data.payment_intent_id){const pi=await db.from("payment_intents").select("metadata").eq("id",order.data.payment_intent_id).maybeSingle();await db.from("payment_intents").update({metadata:{...(pi.data?.metadata||{}),refund_payout_id:o.id||null,refund_status:o.status||type},updated_at:new Date().toISOString()}).eq("id",order.data.payment_intent_id);}
  }
 }
}
 else if(type==="card.authorization_declined"){
 const providerCard=String(o.card?.id||""),txId=String(o.id||eventId);
 const q=await db.from("cards").select("id,user_id,status").eq("provider_card_id",providerCard).maybeSingle();
 if(q.data){
  const up=await db.from("card_provider_transactions").upsert({provider_transaction_id:txId,provider_event_id:eventId,user_id:q.data.user_id,card_id:q.data.id,transaction_type:type,status:"declined",amount_usd_cents:Math.abs(Number(o.amount||0)),currency:o.currency||"USD",merchant:o.merchant||null,provider_created_at:ev.created_at,payload:o},{onConflict:"provider_transaction_id"});
  if(up.error)throw up.error;
  const declineReason=String(o.reason||"").trim().toLowerCase();
  const insufficientFunds=/insufficient[\s_-]+(funds|balance)/.test(declineReason);
  if(insufficientFunds){
   const rate=await fx();
   const attemptFee=await db.rpc("monerails_record_declined_attempt_fee",{p_provider_transaction_id:txId,p_user_id:q.data.user_id,p_card_id:q.data.id,p_fx_rate:rate.rate});
   if(attemptFee.error)throw attemptFee.error;
  }
  const since=new Date(Date.now()-24*60*60*1000).toISOString();
  const recent=await db.from("card_provider_transactions").select("id",{count:"exact",head:true}).eq("card_id",q.data.id).eq("transaction_type","card.authorization_declined").eq("status","declined").gte("provider_created_at",since);
  if(recent.error)throw recent.error;
  const declineCount=Number(recent.count||0);
  if(declineCount>=3&&q.data.status!=="frozen"&&q.data.status!=="blocked"&&q.data.status!=="cancelled"){
   try{
    const frozen=await callApi("/cards/"+encodeURIComponent(providerCard)+"/freeze","POST",undefined, "africard-auto-freeze-"+providerCard+"-"+new Date().toISOString().slice(0,13));
    if(frozen.status===200&&frozen.data?.status==="frozen")await db.from("cards").update({status:"frozen",updated_at:new Date().toISOString()}).eq("id",q.data.id);
   }catch(e:any){
    if(e.code==="card_already_frozen")await db.from("cards").update({status:"frozen",updated_at:new Date().toISOString()}).eq("id",q.data.id);
    else throw e;
   }
  }
 }
}
 else if(["card.transaction","card.refunded","card.reversed"].includes(type)){const tx=String(o.id||""),providerCard=String(o.card||"");const q=await db.from("cards").select("id,user_id").eq("provider_card_id",providerCard).maybeSingle();if(q.data&&tx){const amount=Math.abs(Number(o.gross||o.amount||0));const up=await db.from("card_provider_transactions").upsert({provider_transaction_id:tx,provider_event_id:eventId,user_id:q.data.user_id,card_id:q.data.id,transaction_type:type,status:o.status||"succeeded",amount_usd_cents:amount,currency:o.currency||"USD",merchant:o.counterparty||o.description||o.merchant?.name||o.merchant||null,provider_created_at:o.created_at||ev.created_at,payload:o},{onConflict:"provider_transaction_id"});if(up.error)throw up.error;if(type==="card.refunded"||type==="card.reversed"){const originalTx=String(o.source?.id||o.metadata?.original_transaction_id||tx);const f=await db.from("card_transaction_fee_accruals").select("*").eq("provider_transaction_id",originalTx).maybeSingle();if(f.data&&f.data.status==="collected"){const rf=await db.rpc("monerails_refund_wallet",{p_user_id:q.data.user_id,p_amount_xof:f.data.fee_xof,p_reference:"card-fee-reversal:"+originalTx,p_description:"Annulation de commission après remboursement carte",p_metadata:{provider_transaction_id:originalTx,refund_transaction_id:tx}});if(rf.error)throw rf.error;}if(f.data)await db.from("card_transaction_fee_accruals").update({status:"reversed"}).eq("provider_transaction_id",originalTx);}}}
 else if(type==="card.funded"||type==="card.withdrawn"){const q=await db.from("cards").select("id").eq("provider_card_id",String(o.card||"")).maybeSingle();if(q.data){const fresh=await callApi("/cards/"+String(o.card));const exactBalance=Number(fresh.data?.balance);if(Number.isFinite(exactBalance))await db.from("cards").update({balance_usd_cents:exactBalance,updated_at:new Date().toISOString()}).eq("id",q.data.id);const opType=type==="card.funded"?"card_fund":"card_withdraw",amount=Number(o.amount||o.gross||0);let pendingQuery=db.from("monerails_provider_operations").select("id,provider_payload").eq("card_id",q.data.id).eq("status","pending").eq("operation_type",opType);if(Number.isFinite(amount)&&amount>0)pendingQuery=pendingQuery.eq("amount_usd_cents",amount);const pending=await pendingQuery.order("created_at",{ascending:true}).limit(1).maybeSingle();if(pending.data)await db.from("monerails_provider_operations").update({status:"succeeded",provider_operation_id:String(o.id),provider_payload:{...(pending.data.provider_payload||{}),provider_event:o},updated_at:new Date().toISOString()}).eq("id",pending.data.id);}}else if(["card.frozen","card.unfrozen","card.terminated"].includes(type)){const providerCard=String(o.id||""),patch:any={updated_at:new Date().toISOString()};if(type==="card.frozen")patch.status="frozen";if(type==="card.unfrozen")patch.status="active";if(type==="card.terminated")patch.status="cancelled";if(typeof o.balance==="number")patch.balance_usd_cents=o.balance;const card=await db.from("cards").select("id").eq("provider_card_id",providerCard).maybeSingle();await db.from("cards").update(patch).eq("provider_card_id",providerCard);if(card.data&&type==="card.unfrozen"){await db.from("monerails_provider_operations").update({status:"succeeded",provider_payload:o,updated_at:new Date().toISOString()}).eq("card_id",card.data.id).eq("operation_type","card_unfreeze").eq("status","pending");}if(card.data&&type==="card.frozen"){await db.from("monerails_provider_operations").update({status:"succeeded",provider_payload:o,updated_at:new Date().toISOString()}).eq("card_id",card.data.id).eq("operation_type","card_freeze").eq("status","pending");}}

 else if(type==="settlement.succeeded"||type==="settlement.failed"){
  const settlementId=String(o.id||"");
  if(settlementId){
   const found=await db.from("africard_profit_withdrawals").select("id,status").eq("provider_settlement_id",settlementId).maybeSingle();
   if(found.error)throw found.error;
   if(found.data&&found.data.status==="processing"){
    const succeeded=type==="settlement.succeeded"&&o.status==="succeeded";
    const fee=Math.max(0,Math.round(Number(o.fee||0)));
    if(succeeded&&fee>0){
     const debit=await db.from("africard_profit_ledger").upsert({
      source_type:"withdrawal_fee",source_id:found.data.id,entry_type:"debit",amount_xof:fee,
      description:"Frais Monerails du retrait de bénéfices",
      metadata:{settlement_id:settlementId,event_id:eventId}
     },{onConflict:"source_type,source_id,entry_type",ignoreDuplicates:true});
     if(debit.error)throw debit.error;
    }
    const saved=await db.from("africard_profit_withdrawals").update({
     status:succeeded?"succeeded":"failed",provider_fee_xof:fee,
     failure_code:succeeded?null:(o.failure_code||"settlement_failed"),
     failure_message:succeeded?null:(o.failure_message||"Le reversement Monerails a échoué."),
     completed_at:succeeded?new Date().toISOString():null,updated_at:new Date().toISOString()
    }).eq("id",found.data.id).eq("status","processing");
    if(saved.error)throw saved.error;
   }
  }
 }
 await db.from("monerails_webhook_events").update({processed_at:new Date().toISOString()}).eq("event_id",eventId);return json({received:true,processed:true});
}catch(e){await db.from("monerails_webhook_events").update({processing_error:String(e)}).eq("event_id",eventId);return json({received:true,processed:false,error:"Event saved but processing failed; retry required"},500);}}
async function listOperators(user:any,b:any){const country=String(b.country||"TG").toUpperCase();if(!["BJ","BF","CI","GW","ML","NE","SN","TG"].includes(country))return json({error:"Pays non pris en charge."},400);try{const r=await callApi("/operators?currency=XOF&country="+country);return json({country,operators:(r.data?.data||[]).map((x:any)=>({code:x.code,name:x.name,country:x.country,authorization:x.authorization||[],ussd_code:x.ussd_code||null}))});}catch(e:any){return json({error:e.message||"Liste des opérateurs indisponible."},502);}}
async function createCollection(user:any,b:any){const amount=Math.round(Number(b.amount_xof)),country=String(b.country||"TG").toUpperCase(),operator=String(b.operator||"").toUpperCase(),phone=String(b.phone||"").trim(),name=String(b.customer_name||"").trim();if(!Number.isSafeInteger(amount)||amount<500||!operator||!phone||name.length<2||!["BJ","BF","CI","GW","ML","NE","SN","TG"].includes(country))return json({error:"Informations de dépôt invalides."},400);const db=dbAdmin(),idem=String(b.idempotency_key||crypto.randomUUID()),key="monerails-collection:"+user.id+":"+idem;const ins=await db.from("payment_intents").insert({user_id:user.id,purpose:"wallet_deposit",amount,currency:"XOF",provider:"monerails",status:"created",idempotency_key:key,provider_country:country,provider_operator:operator,customer_phone:phone,metadata:{customer_name:name}}).select("*").single();if(ins.error){const old=await db.from("payment_intents").select("*").eq("idempotency_key",key).maybeSingle();if(old.data)return json({payment_intent_id:old.data.id,status:old.data.status,provider_collection_id:old.data.provider_reference,reused:true});if(ins.error.code==="23505"){const pending=await db.from("payment_intents").select("*").eq("user_id",user.id).eq("purpose","wallet_deposit").in("status",["created","processing"]).order("created_at",{ascending:false}).limit(1).maybeSingle();if(pending.data)return json({payment_intent_id:pending.data.id,status:pending.data.status,provider_collection_id:pending.data.provider_reference,reused:true,notice:"Un dépôt est déjà en cours. Vérifiez son statut avant d’en lancer un autre."});}return json({error:"Impossible de créer le dépôt."},500);}try{const p=await db.from("profiles").select("full_name").eq("id",user.id).maybeSingle();const r=await callApi("/collections","POST",{amount,currency:"XOF",phone,operator,customer:{name:name||p.data?.full_name||"Client AfriCard",country},description:"Dépôt portefeuille AfriCard",client_reference:ins.data.id,metadata:{africard_user_id:user.id,payment_intent_id:ins.data.id}},"africard-deposit-"+ins.data.id);const c=r.data;await db.from("payment_intents").update({status:"processing",provider_reference:c.id,metadata:{collection:c,provider:"monerails"},updated_at:new Date().toISOString()}).eq("id",ins.data.id).neq("status","succeeded");if(c.status==="succeeded"){const gross=Number(c.amount||amount),fee=Number(c.fee||0),net=Number(c.net??gross-fee);const cr=await db.rpc("monerails_credit_collection",{p_payment_intent_id:ins.data.id,p_provider_collection_id:String(c.id),p_gross_xof:gross,p_provider_fee_xof:fee,p_net_xof:net,p_payload:{direct_response:true}});if(cr.error)throw cr.error;}return json({payment_intent_id:ins.data.id,provider_collection_id:c.id,status:c.status,amount_xof:amount,provider_fee_xof:c.fee??null,net_xof:c.net??null,next_action:c.next_action||null,provider_message:c.next_action?.message||null});}catch(e:any){
 if(e.status&&e.status<500){await db.from("payment_intents").update({status:"failed",metadata:{provider_error:String(e.message||e),provider_code:e.code||null},updated_at:new Date().toISOString()}).eq("id",ins.data.id).neq("status","succeeded");return json({error:e.message||"Demande de dépôt refusée.",provider_code:e.code||null},502);}
 try{const lookup=await callApi("/collections?client_reference="+encodeURIComponent(ins.data.id));const found=(lookup.data?.data||[])[0];if(found?.id){await db.from("payment_intents").update({status:"processing",provider_reference:found.id,metadata:{collection:found,recovered_after_network_error:true},updated_at:new Date().toISOString()}).eq("id",ins.data.id).neq("status","succeeded");return json({payment_intent_id:ins.data.id,provider_collection_id:found.id,status:found.status,next_action:found.next_action||null,provider_message:found.next_action?.message||null,recovered:true});}}catch{}
 await db.from("payment_intents").update({status:"processing",metadata:{uncertain_provider_result:true,provider_error:String(e.message||e)},updated_at:new Date().toISOString()}).eq("id",ins.data.id).neq("status","succeeded");
 return json({payment_intent_id:ins.data.id,status:"processing",error:"Réponse fournisseur incertaine. Aucun nouveau paiement ne sera lancé; actualisez le statut ou contactez le support."},202);
}}
async function createCardholder(user:any,b:any){
 const db=dbAdmin();
 const allowedCountries=["AD","AE","AF","AG","AI","AL","AM","AO","AQ","AR","AS","AT","AU","AW","AX","AZ","BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS","BT","BV","BW","BY","BZ","CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN","CO","CR","CU","CV","CW","CX","CY","CZ","DE","DJ","DK","DM","DO","DZ","EC","EE","EG","EH","ER","ES","ET","FI","FJ","FK","FM","FO","FR","GA","GB","GD","GE","GF","GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY","HK","HM","HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT","JE","JM","JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ","LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK","ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ","NA","NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG","PH","PK","PL","PM","PN","PR","PS","PT","PW","PY","QA","RE","RO","RS","RU","RW","SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS","ST","SV","SX","SY","SZ","TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO","TR","TT","TV","TW","TZ","UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI","VN","VU","WF","WS","YE","YT","ZA","ZM","ZW"].filter(code=>!["CU","IR","KP","SY","RU","BY"].includes(code));
 const allowedDocs=["national_id","passport","driver_license","voters_card"];
 const first=String(b.first_name||"").trim(),last=String(b.last_name||"").trim();
 const email=String(user.email||b.email||"").trim().toLowerCase(),phone=String(b.phone||"").trim();
 const country=String(b.country||"").toUpperCase(),birth=String(b.birth_date||"");
 const doc=String(b.id_document||""),number=String(b.id_number||"").trim(),address=b.address||{};
 const line1=String(address.line1||"").trim(),city=String(address.city||"").trim(),state=String(address.state||"").trim();
  const placeOfBirth=String(b.place_of_birth||"").trim();
 const birthTime=Date.parse(birth+"T00:00:00Z"),adult=Number.isFinite(birthTime)&&birthTime<=Date.now()-18*365.25*24*60*60*1000;
 const validImage=(v:unknown)=>typeof v==="string"&&/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v)&&Math.floor((v.length-v.indexOf(",")-1)*3/4)<=4*1024*1024;
 if(first.length<1||first.length>50||last.length<1||last.length>50||!email||!/^\+[1-9]\d{7,14}$/.test(phone)||!allowedCountries.includes(country)||!allowedDocs.includes(doc)||number.length<2||number.length>80||!adult)return json({error:"Vérifiez vos informations. Le titulaire doit avoir au moins 18 ans et le téléphone doit être au format international (+228…)."},400);
 if(line1.length<3||line1.length>100||city.length<2||city.length>60||state.length<2||state.length>60||/\d/.test(city)||/\d/.test(state))return json({error:"Adresse incomplète : renseignez la rue, la ville et la région/préfecture."},400);
  if(placeOfBirth.length<2||placeOfBirth.length>60||/\d/.test(placeOfBirth))return json({error:"La ville de naissance est obligatoire (2 à 60 caractères, sans chiffres)."},400);
 if(!b.documents||!validImage(b.documents.front)||(doc!=="passport"&&!validImage(b.documents.back)))return json({error:"Photos invalides : JPEG ou PNG, recto et verso (sauf passeport), 4 Mo maximum chacune."},400);
 for(const k of ["first_name","last_name","email","phone","country","birth_date","id_document","id_number","documents"])if(!b[k])return json({error:"Champ obligatoire manquant : "+k},400);
 if(!b.documents.front||(b.id_document!=="passport"&&!b.documents.back))return json({error:"Les photos du document sont obligatoires pour l'émetteur."},400);
 const old=await db.from("monerails_cardholders").select("*").eq("user_id",user.id).maybeSingle();
 if(old.data?.provider_cardholder_id&&["in_review","verified"].includes(old.data.status))return json({cardholder_id:old.data.provider_cardholder_id,status:old.data.status,reused:true});
 try{
  let holderId=old.data?.provider_cardholder_id||null;
  if(!holderId){
   const created=await callApi("/cardholders","POST",{type:"customer",first_name:first,last_name:last,email,phone,country,birth_date:birth,id_document:doc,id_number:number,documents:b.documents},"africard-holder-"+user.id);
   holderId=String(created.data.id);
   const save=await db.from("monerails_cardholders").upsert({user_id:user.id,provider_cardholder_id:holderId,status:created.data.verification?.status||"pending",country_code:country,email,phone,first_name:first,last_name:last,birth_date:birth,id_document:doc,id_number_last4:number.slice(-4),provider_payload:{status:created.data.verification?.status||"pending",address:{line1,city,state},city,state}},{onConflict:"user_id"});
   if(save.error)throw save.error;
  }
  const verifyBody:any={id_number:number,birth_date:birth,place_of_birth:placeOfBirth,address:{line1,city,state}};if(old.data?.status==="rejected")verifyBody.documents=b.documents;const v=await callApi("/cardholders/"+holderId+"/verification","POST",verifyBody,"africard-holder-verification-"+user.id);
  await db.from("monerails_cardholders").update({status:v.data?.verification?.status||"in_review",provider_reason:v.data?.verification?.reason||null,country_code:country,email,phone,first_name:first,last_name:last,birth_date:birth,id_document:doc,id_number_last4:number.slice(-4),provider_payload:{status:v.data?.verification?.status||"in_review",reason:v.data?.verification?.reason||null,address:{line1,city,state},city,state},updated_at:new Date().toISOString()}).eq("user_id",user.id);
  const finalStatus=v.data?.verification?.status||"in_review";
  const providerStatus=finalStatus==="verified"?"verified":finalStatus==="rejected"?"rejected":finalStatus==="in_review"?"in_review":"pending";
  const providerSave=await db.from("user_provider_kyc").upsert({user_id:user.id,provider:"monerails",status:providerStatus,provider_reference:holderId,provider_reason:v.data?.verification?.reason||null,consent_at:new Date().toISOString(),verified_at:providerStatus==="verified"?new Date().toISOString():null,updated_at:new Date().toISOString()},{onConflict:"user_id,provider"});if(providerSave.error)throw providerSave.error;
  const cryptoInit=await db.from("user_provider_kyc").upsert({user_id:user.id,provider:"crypto",status:"not_started",updated_at:new Date().toISOString()},{onConflict:"user_id,provider",ignoreDuplicates:true});if(cryptoInit.error)throw cryptoInit.error;
  await syncAggregateKyc(db,user.id);
  return json({cardholder_id:holderId,status:finalStatus});
 }catch(e:any){return json({error:e.message||"Échec de la vérification émetteur.",provider_code:e.code||null},502);}
}
async function createCard(user:any,b:any){const db=dbAdmin(),network=String(b.network||"visa").toLowerCase(),label=String(b.display_name||"").trim(),idem=String(b.idempotency_key||""),recharge=Number(b.first_recharge_usd??1),rechargeCents=Math.round(recharge*100),totalUsd=5+recharge;if(!["visa","mastercard"].includes(network)||label.length<2||label.length>26||idem.length<8||!Number.isSafeInteger(recharge)||recharge<1||recharge>10000)return json({error:"Commande de carte invalide."},400);const h=await db.from("monerails_cardholders").select("*").eq("user_id",user.id).maybeSingle();if(!h.data?.provider_cardholder_id||h.data.status!=="verified")return json({error:"La vérification du titulaire par Monerails doit également être approuvée."},403);const key="monerails-card:"+user.id+":"+idem,old=await db.from("card_orders").select("*").eq("idempotency_key",key).maybeSingle();if(old.data)return json({order_id:old.data.id,status:old.data.status,reused:true});const pending=await db.from("card_orders").select("id,status").eq("user_id",user.id).eq("status","card_processing").order("created_at",{ascending:false}).limit(1).maybeSingle();if(pending.data)return json({order_id:pending.data.id,status:pending.data.status,reused:true,notice:"Une émission précédente est encore en cours de confirmation."});const readiness=await cardProgramStatus();if(!readiness.available)return json({error:readiness.message,provider_code:readiness.code,card_program:readiness},readiness.code==="issuer_cards_balance_insufficient"?402:503);const rate=await fx(),total=Math.round(totalUsd*rate.rate),id=crypto.randomUUID();const ins=await db.from("card_orders").insert({id,user_id:user.id,network,display_name:label,color_key:b.color_key||"blue",currency:"USD",amount_due:totalUsd,status:"pending_payment",idempotency_key:key,fx_rate_xof_per_usd:rate.rate,provider:"monerails",amount_usd_cents:rechargeCents+100,issuer_fee_usd_cents:100,initial_balance_usd_cents:rechargeCents,wallet_debit_xof:total,wallet_debit_reference:"card-order:"+id});if(ins.error){if(ins.error.code==="23505"){const pending=await db.from("card_orders").select("id,status").eq("user_id",user.id).in("status",["pending_payment","payment_processing","payment_confirmed","card_processing"]).order("created_at",{ascending:false}).limit(1).maybeSingle();if(pending.data)return json({order_id:pending.data.id,status:pending.data.status,reused:true,notice:"Une commande est déjà en cours."});}return json({error:"Impossible d'enregistrer la commande."},500);}const debit=await db.rpc("monerails_debit_wallet",{p_user_id:user.id,p_amount_xof:total,p_reference:"card-order:"+id,p_kind:"card_creation_debit",p_description:"Création de carte virtuelle AfriCard",p_metadata:{order_id:id,usd_total:totalUsd,first_recharge_usd:recharge,fx_rate:rate.rate}});if(debit.error){await db.from("card_orders").update({status:"payment_failed",failure_reason:debit.error.message,updated_at:new Date().toISOString()}).eq("id",id);return json({error:debit.error.message.includes("insufficient_wallet_balance")?"Solde insuffisant. Rechargez votre portefeuille.":"Débit impossible."},402);}await db.from("card_orders").update({status:"card_processing",updated_at:new Date().toISOString()}).eq("id",id);try{const r=await callApi("/cards","POST",{cardholder:h.data.provider_cardholder_id,type:"customer",label,network,amount:rechargeCents+100},"africard-issue-"+id),c=r.data;const orderNow=await db.from("card_orders").select("status").eq("id",id).single();if(orderNow.data?.status==="card_issue_failed")return json({order_id:id,status:"card_issue_failed",error:"L’émetteur a déjà refusé cette émission; le remboursement est en cours."},502);const card=await db.from("cards").upsert({user_id:user.id,order_id:id,network,display_name:label,color_key:b.color_key||"blue",currency:"USD",last4:c.last4||null,expiry_month:c.exp_month||null,expiry_year:c.exp_year||null,status:c.status==="active"?"active":"pending",issuer_card_reference:String(c.id),provider_card_id:String(c.id),balance_usd_cents:Number(c.balance||100),livemode:!!c.livemode},{onConflict:"order_id"});if(card.error)throw card.error;await db.from("card_orders").update({provider_order_reference:String(c.id),status:c.status==="active"?"completed":"card_processing",updated_at:new Date().toISOString()}).eq("id",id).neq("status","card_issue_failed");if(c.status==="active"&&c.livemode===true)await db.from("card_margin_records").upsert({order_id:id,user_id:user.id,currency:"USD",issuer_card_reference:String(c.id),status:"earned",issued_at:new Date().toISOString()},{onConflict:"order_id"});return json({order_id:id,card_id:c.id,status:c.status,network:c.network,last4:c.last4||null,amount_xof:total,fx_rate:rate.rate,initial_balance_usd:recharge});}catch(e:any){if(e.status&&e.status<500){const refund=await db.rpc("monerails_refund_wallet",{p_user_id:user.id,p_amount_xof:total,p_reference:"card-refund:"+id,p_description:"Remboursement : création de carte impossible",p_metadata:{order_id:id,provider_code:e.code||null}});if(refund.error){await db.from("card_orders").update({status:"refund_pending",failure_reason:"Émission refusée; remboursement non confirmé : "+String(refund.error.message||"erreur inconnue"),updated_at:new Date().toISOString()}).eq("id",id);return json({order_id:id,status:"refund_pending",error:"L’émetteur a refusé la carte, mais le remboursement du portefeuille n’a pas pu être confirmé. Contactez le support AfriCard; ne relancez pas l’achat."},503);}await db.from("card_orders").update({status:"refunded",failure_reason:"Émission refusée; portefeuille remboursé.",updated_at:new Date().toISOString()}).eq("id",id);return json({order_id:id,status:"refunded",error:e.message||"Émission refusée; portefeuille remboursé.",refunded:true,provider_code:e.code||null},502);}else await db.from("card_orders").update({status:"card_processing",failure_reason:"Résultat fournisseur incertain : vérification webhook requise.",updated_at:new Date().toISOString()}).eq("id",id);return json({order_id:id,status:"card_processing",error:e.message||"Émission en cours de vérification.",provider_code:e.code||null},502);}}
async function fundCard(user:any,b:any){
 const db=dbAdmin(),id=String(b.card_id||""),usd=Number(b.amount_usd),idem=String(b.idempotency_key||"");
 const cents=Math.round(usd*100);
 if(!id||!Number.isFinite(usd)||usd<1||!Number.isSafeInteger(cents)||cents<100||cents>10000000||idem.length<8)return json({error:"Saisissez un montant valide, entre 1 USD et 100 000 USD."},400);
 const q=await db.from("cards").select("*").eq("id",id).eq("user_id",user.id).maybeSingle();
 if(!q.data?.provider_card_id||q.data.status!=="active")return json({error:"Carte introuvable ou inactive."},404);
 const rate=await fx();const {data:feePolicy,error:feePolicyError}=await db.from("platform_fee_policies").select("card_funding_spread_xof_per_usd").eq("id",1).maybeSingle();if(feePolicyError)throw feePolicyError;const spread=Number(feePolicy?.card_funding_spread_xof_per_usd??30);if(!Number.isSafeInteger(spread)||spread<0||spread>1000)return json({error:"Marge de change recharge carte invalide dans la configuration."},503);const sellRate=rate.rate+spread,baseXof=Math.round(cents/100*rate.rate),exactXof=Math.round(cents/100*sellRate),marginXof=exactXof-baseXof;
 if(!Number.isSafeInteger(exactXof)||exactXof<500)return json({error:"Montant trop faible après conversion."},400);
 const op=crypto.randomUUID(),key="card-fund:"+user.id+":"+idem;
 const ins=await db.from("monerails_provider_operations").insert({id:op,user_id:user.id,operation_type:"card_fund",card_id:id,amount_usd_cents:cents,amount_xof:exactXof,fx_rate_xof_per_usd:sellRate,idempotency_key:key,status:"pending",provider_payload:{reference_rate_xof_per_usd:rate.rate,sell_rate_xof_per_usd:sellRate,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof,usd_amount:cents/100}});
 if(ins.error){
  const old=await db.from("monerails_provider_operations").select("*").eq("idempotency_key",key).maybeSingle();
  if(old.data)return json({operation_id:old.data.id,status:old.data.status,reused:true,amount_xof:old.data.amount_xof,amount_usd_cents:old.data.amount_usd_cents,margin_xof:old.data.provider_payload?.africard_margin_xof||0,spread_xof_per_usd:old.data.provider_payload?.africard_spread_xof_per_usd??30});
  return json({error:"Impossible d'enregistrer la recharge."},500);
 }
 const d=await db.rpc("monerails_debit_wallet",{p_user_id:user.id,p_amount_xof:exactXof,p_reference:"card-fund:"+op,p_kind:"card_funding_debit",p_description:"Recharge carte virtuelle ("+(cents/100).toFixed(2)+" USD, marge AfriCard incluse)",p_metadata:{card_id:id,amount_usd_cents:cents,reference_fx_rate:rate.rate,sell_rate:sellRate,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof}});
 if(d.error){await db.from("monerails_provider_operations").update({status:"failed"}).eq("id",op);return json({error:String(d.error.message||"").includes("insufficient_wallet_balance")?"Solde insuffisant. Rechargez votre portefeuille.":"Débit impossible."},402);}
 try{
  const r=await callApi("/cards/"+encodeURIComponent(q.data.provider_card_id)+"/fund","POST",{amount:cents},"africard-fund-"+op);
  const finalStatus=r.status===200?"succeeded":"pending";
  await db.from("monerails_provider_operations").update({provider_operation_id:r.data.id||null,status:finalStatus,provider_payload:{...(r.data||{}),reference_rate_xof_per_usd:rate.rate,sell_rate_xof_per_usd:sellRate,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof},updated_at:new Date().toISOString()}).eq("id",op);
  if(finalStatus==="succeeded"&&typeof r.data.balance==="number")await db.from("cards").update({balance_usd_cents:r.data.balance,updated_at:new Date().toISOString()}).eq("id",id);
  return json({operation_id:op,status:finalStatus,amount_xof:exactXof,amount_usd_cents:cents,rate_xof_per_usd:rate.rate,sell_rate_xof_per_usd:sellRate,spread_xof_per_usd:spread,margin_xof:marginXof});
 }catch(e:any){
  if(e.status&&e.status<500){
   const refund=await db.rpc("monerails_refund_wallet",{p_user_id:user.id,p_amount_xof:exactXof,p_reference:"card-fund-refund:"+op,p_description:"Remboursement : recharge carte refusée",p_metadata:{operation_id:op}});
   if(refund.error){
    await db.from("monerails_provider_operations").update({status:"refund_pending",provider_payload:{error:e.message,refund_error:refund.error.message,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof},updated_at:new Date().toISOString()}).eq("id",op);
    return json({operation_id:op,status:"refund_pending",error:"La recharge carte a été refusée, mais le remboursement n’a pas pu être confirmé. Contactez le support AfriCard; ne relancez pas l’opération."},503);
   }
   await db.from("monerails_provider_operations").update({status:"refunded",provider_payload:{error:e.message,refund_confirmed:true,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof},updated_at:new Date().toISOString()}).eq("id",op);
   return json({operation_id:op,status:"refunded",error:e.code==="balance_insufficient"?"Le solde cartes de l’émetteur est insuffisant. Votre portefeuille AfriCard a été remboursé.":e.message||"Recharge refusée; portefeuille remboursé."},502);
  }
  await db.from("monerails_provider_operations").update({status:"pending",provider_payload:{error:String(e.message||e),uncertain:true,africard_spread_xof_per_usd:spread,africard_margin_xof:marginXof},updated_at:new Date().toISOString()}).eq("id",op);
  return json({operation_id:op,error:"Résultat fournisseur incertain. La demande reste en vérification; aucun nouvel essai automatique ne sera lancé."},202);
 }
}
async function unfreezeCard(user:any,b:any){
 const db=dbAdmin(),id=String(b.card_id||""),idem=String(b.idempotency_key||"");
 if(!id||idem.length<8)return json({error:"Carte ou clé de demande invalide."},400);
 const q=await db.from("cards").select("id,user_id,provider_card_id,status,balance_usd_cents").eq("id",id).eq("user_id",user.id).maybeSingle();
 if(!q.data?.provider_card_id)return json({error:"Carte introuvable."},404);
 if(q.data.status==="active")return json({status:"active",message:"La carte est déjà active."});
 if(q.data.status!=="frozen"&&q.data.status!=="blocked")return json({error:"Seules les cartes bloquées peuvent être débloquées."},409);
 const key="card-unfreeze:"+user.id+":"+idem,op=crypto.randomUUID();
 const ins=await db.from("monerails_provider_operations").insert({id:op,user_id:user.id,operation_type:"card_unfreeze",card_id:id,idempotency_key:key,status:"pending"});
 if(ins.error){const old=await db.from("monerails_provider_operations").select("*").eq("idempotency_key",key).maybeSingle();if(old.data)return json({operation_id:old.data.id,status:old.data.status,reused:true});return json({error:"Impossible d'enregistrer la demande de déblocage."},500);}
 try{
  const r=await callApi("/cards/"+encodeURIComponent(q.data.provider_card_id)+"/unfreeze","POST",undefined,"africard-unfreeze-"+op);
  if(r.status===200&&r.data?.status==="active"){await db.from("cards").update({status:"active",balance_usd_cents:Number.isFinite(Number(r.data.balance))?Number(r.data.balance):q.data.balance_usd_cents,updated_at:new Date().toISOString()}).eq("id",id);await db.from("monerails_provider_operations").update({status:"succeeded",provider_payload:r.data,updated_at:new Date().toISOString()}).eq("id",op);return json({operation_id:op,status:"active"});}
  await db.from("monerails_provider_operations").update({status:"pending",provider_payload:r.data,updated_at:new Date().toISOString()}).eq("id",op);
  return json({operation_id:op,status:"pending",message:"Demande de déblocage reçue. La carte sera réactivée après confirmation de Monerails."},202);
 }catch(e:any){
  if(e.code==="card_not_frozen"){await db.from("monerails_provider_operations").update({status:"succeeded",provider_payload:{already_unfrozen:true},updated_at:new Date().toISOString()}).eq("id",op);await db.from("cards").update({status:"active",updated_at:new Date().toISOString()}).eq("id",id);return json({status:"active",message:"Monerails confirme que la carte n'est plus bloquée."});}
  await db.from("monerails_provider_operations").update({status:"failed",provider_payload:{error:String(e.message||e)},updated_at:new Date().toISOString()}).eq("id",op);
  return json({error:e.message||"Déblocage impossible."},e.status||502);
 }
}
async function details(user:any,b:any){const db=dbAdmin(),id=String(b.card_id||""),q=await db.from("cards").select("provider_card_id,status").eq("id",id).eq("user_id",user.id).maybeSingle();if(!q.data?.provider_card_id||q.data.status!=="active")return json({error:"Carte introuvable ou inactive."},404);try{const r=await callApi("/cards/"+q.data.provider_card_id+"/details");return json({details:r.data,expires_in_seconds:60,notice:"Données temporaires. Ne partagez jamais ces informations."});}catch(e:any){return json({error:e.message||"Détails indisponibles."},502);}}
async function collectionAction(user:any,b:any){
 const db=dbAdmin(),id=String(b.payment_intent_id||"");
 const q=await db.from("payment_intents").select("*").eq("id",id).eq("user_id",user.id).maybeSingle();
 if(!q.data||q.data.provider!=="monerails")return json({error:"Dépôt introuvable."},404);
 try{
  let collectionId=q.data.provider_reference;
  if(!collectionId){
   const lookup=await callApi("/collections?client_reference="+encodeURIComponent(q.data.id));
   const found=(lookup.data?.data||[])[0];
   if(!found?.id)return json({payment_intent_id:q.data.id,status:"processing",message:"La demande est encore recherchée chez le fournisseur. Réessayez dans quelques instants."},202);
   collectionId=String(found.id);
   await db.from("payment_intents").update({provider_reference:collectionId,metadata:{...(q.data.metadata||{}),collection:found,recovered_by_status_check:true},updated_at:new Date().toISOString()}).eq("id",q.data.id).neq("status","succeeded");
  }
  let r:any;
  if(b.action==="authorize_collection"){
   const otp=String(b.otp||"").trim();if(!/^\d{4,8}$/.test(otp))return json({error:"Code invalide."},400);
   r=await callApi("/collections/"+collectionId+"/authorize","POST",{otp},"africard-collection-otp-"+q.data.id+"-"+otp);
  }else if(b.action==="resend_collection_otp"){
   r=await callApi("/collections/"+collectionId+"/resend_otp","POST",undefined,"africard-collection-resend-"+q.data.id+"-"+Date.now());
  }else r=await callApi("/collections/"+collectionId);
  const c=r.data;
  if(c.status==="succeeded"){
   const gross=Number(c.amount||q.data.amount),fee=Number(c.fee||0),net=Number(c.net??gross-fee);
   const cr=await db.rpc("monerails_credit_collection",{p_payment_intent_id:q.data.id,p_provider_collection_id:String(c.id),p_gross_xof:gross,p_provider_fee_xof:fee,p_net_xof:net,p_payload:{status_check:true}});
   if(cr.error)throw cr.error;
   if(q.data.purpose==="card_order"){const order=await db.from("card_orders").select("id").eq("payment_intent_id",q.data.id).maybeSingle();if(order.data){const issued=await issuePaidCardOrder(order.data.id,{dbAdmin,callApi,json,fx,cardProgramStatus});return json({payment_intent_id:q.data.id,status:c.status,order_id:order.data.id,card_status:issued.status,amount_xof:c.amount,provider_fee_xof:c.fee??null,net_xof:c.net??null});}}
  }else if(["failed","expired"].includes(c.status)){
   await db.from("payment_intents").update({status:"failed",metadata:{...(q.data.metadata||{}),collection:c},updated_at:new Date().toISOString()}).eq("id",q.data.id).neq("status","succeeded");
   if(q.data.purpose==="card_order")await db.from("card_orders").update({status:"payment_failed",failure_reason:"Paiement Mobile Money "+c.status,updated_at:new Date().toISOString()}).eq("payment_intent_id",q.data.id).in("status",["pending_payment","payment_processing"]);
  }else{
   await db.from("payment_intents").update({status:"processing",metadata:{collection:c},updated_at:new Date().toISOString()}).eq("id",q.data.id).neq("status","succeeded");
  }
  return json({payment_intent_id:q.data.id,status:c.status,amount_xof:c.amount,provider_fee_xof:c.fee??null,net_xof:c.net??null,next_action:c.next_action||null,provider_message:c.next_action?.message||null});
 }catch(e:any){return json({error:e.message||"Impossible de vérifier le dépôt.",provider_code:e.code||null},502);}
}
async function run(req:Request){ensureLiveKey();const user=await authUser(req);if(!user)return json({error:"Authentification requise."},401);let b:any;try{b=await req.json();}catch{return json({error:"JSON invalide."},400);}switch(b.action){case "list_operators":return listOperators(user,b);case "create_collection":return createCollection(user,b);case "check_collection":case "authorize_collection":case "resend_collection_otp":return collectionAction(user,b);case "create_cardholder":return createCardholder(user,b);case "check_card_program":{const r=await cardProgramStatus();return json(r,r.available?200:r.code==="issuer_cards_balance_insufficient"?402:503);}case "create_card":return createCard(user,b);case "create_card_mobile_money":return createCardMobileMoney(user,b,{dbAdmin,callApi,json,fx,cardProgramStatus});case "fund_card":return fundCard(user,b);case "unfreeze_card":return unfreezeCard(user,b);case "card_details":return details(user,b);default:return json({error:"Action inconnue."},400);}}
Deno.serve(async(req:Request)=>{if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return json({error:"Method not allowed"},405);const u=new URL(req.url);if(u.searchParams.get("action")==="webhook"||req.headers.has("Monerail-Signature"))return webhook(req);try{return await run(req);}catch(e:any){const m=String(e?.message||e);const s=m==="MONERAILS_API_KEY_MISSING"||m==="MONERAILS_WEBHOOK_SECRET_MISSING"||m.startsWith("FX_")?503:m==="MONERAILS_TEST_KEY_BLOCKED_IN_PRODUCTION"?403:500;const message=m==="MONERAILS_API_KEY_MISSING"?"La clé API Monerails est absente dans les secrets Supabase.":m==="MONERAILS_WEBHOOK_SECRET_MISSING"?"Le secret de signature webhook Monerails est absent dans les secrets Supabase.":m.startsWith("FX_")?"Le taux USD/XOF est indisponible ou trop ancien.":s===403?"La clé de test Monerails est refusée en production. Une clé Live approuvée est nécessaire.":"Erreur interne AfriCard.";return json({error:message},s);}});
