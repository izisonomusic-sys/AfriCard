import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-yc-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hex = (bytes: Uint8Array) => Array.from(bytes).map(x => x.toString(16).padStart(2,"0")).join("");
async function sha256(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}
async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
function config() {
  const apiKey = Deno.env.get("YELLOWCARD_API_KEY") || "";
  const secret = Deno.env.get("YELLOWCARD_SECRET_KEY") || "";
  const environment = (Deno.env.get("YELLOWCARD_ENVIRONMENT") || "production").toLowerCase();
  if (environment !== "production") throw new Error("AfriCart utilise uniquement Yellow Card Production. Configurez les identifiants Live et YELLOWCARD_ENVIRONMENT=production.");
  const expectedBase = "https://api.yellowcard.io";
  const base = (Deno.env.get("YELLOWCARD_BASE_URL") || expectedBase).replace(/\/$/,"");
  if (base !== expectedBase) throw new Error("L’URL Yellow Card ne correspond pas à l’environnement sélectionné : " + environment + ".");
  return { apiKey, secret, base, environment };
}
async function ycRequest(path: string, method = "GET", body?: unknown) {
  const { apiKey, secret, base } = config();
  if (!apiKey || !secret) throw new Error("API Yellow Card non configurée : ajoutez YELLOWCARD_API_KEY et YELLOWCARD_SECRET_KEY dans les secrets Supabase.");
  const timestamp = new Date().toISOString();
  const payload = body === undefined ? "" : JSON.stringify(body);
  const bodyHash = body === undefined ? "" : b64(await sha256(payload));
  const signedPath = path.split("?")[0];
  const message = timestamp + signedPath + method.toUpperCase() + bodyHash;
  const signature = b64(await hmac(secret, message));
  const response = await fetch(base + path, {
    method,
    headers: {
      "Accept": "application/json",
      "Content-Type": "application/json",
      "X-YC-Timestamp": timestamp,
      "Authorization": "YcHmacV1 " + apiKey + ":" + signature,
    },
    body: body === undefined ? undefined : payload,
  });
  const raw = await response.text();
  let data: any = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw }; }
  if (!response.ok) {
    const message = String(data?.message || data?.error || data?.code || "Erreur fournisseur");
    throw new Error("Yellow Card (" + response.status + ") : " + message);
  }
  return data;
}
async function verifyWebhook(raw: string, signature: string, secret: string) {
  if (!signature || !secret) return false;
  const expected = await hmac(secret, raw);
  let supplied: Uint8Array;
  try { supplied = Uint8Array.from(atob(signature.trim()), c => c.charCodeAt(0)); } catch { return false; }
  if (expected.length !== supplied.length) return false;
  let diff = 0; for (let i=0;i<expected.length;i++) diff |= expected[i] ^ supplied[i];
  return diff === 0;
}

function decodeB64(value: string) {
  const raw = atob(value);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function kycEncryptionSecret(admin: any) {
  const { data, error } = await admin.rpc("africard_get_yellowcard_kyc_key");
  if (error || typeof data !== "string" || !data) throw new Error("Clé KYC Yellow Card indisponible dans Supabase Vault.");
  const bytes = decodeB64(data);
  if (bytes.length !== 32) throw new Error("Clé KYC Yellow Card invalide.");
  return bytes;
}
async function encryptCustomerKyc(admin: any, value: unknown) {
  const key = await crypto.subtle.importKey("raw", await kycEncryptionSecret(admin), { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return "v1." + b64(iv) + "." + b64(new Uint8Array(encrypted));
}
async function decryptCustomerKyc(admin: any, value: string) {
  const [version, ivText, dataText] = String(value || "").split(".");
  if (version !== "v1" || !ivText || !dataText) throw new Error("Dossier KYC Yellow Card illisible.");
  const key = await crypto.subtle.importKey("raw", await kycEncryptionSecret(admin), { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeB64(ivText) }, key, decodeB64(dataText));
  return JSON.parse(new TextDecoder().decode(plain));
}
async function readCustomerKyc(admin: any, userId: string) {
  const { data, error } = await admin.from("yellowcard_customer_kyc").select("encrypted_payload,consent_at").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data?.encrypted_payload || !data?.consent_at) return null;
  return await decryptCustomerKyc(admin, data.encrypted_payload);
}
async function syncAggregateKyc(admin: any, userId: string) {
  const { data, error } = await admin.from("user_provider_kyc").select("provider,status").eq("user_id", userId);
  if (error) throw error;
  const states = new Map((data || []).map((row: any) => [row.provider, row.status]));
  const monerails = states.get("monerails") || "not_started";
  const cryptoStatus = states.get("crypto") || "not_started";
  const allVerified = monerails === "verified" && cryptoStatus === "verified";
  const anyRejected = monerails === "rejected" || cryptoStatus === "rejected";
  const anyNeedsReview = monerails === "needs_review" || cryptoStatus === "needs_review";
  const aggregate = monerails === "verified" ? "verified" : monerails === "rejected" ? "rejected" : monerails === "needs_review" ? "needs_review" : "pending";
  const { error: profileError } = await admin.from("profiles").update({
    kyc_status: aggregate, updated_at: new Date().toISOString(),
  }).eq("id", userId);
  if (profileError) throw profileError;
  return { all_verified: allVerified, providers: { monerails, crypto: cryptoStatus } };
}
function providerRows(data: any, key: string) {
  return Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.[key]) ? data[key] : []));
}
function providerIsActive(row: any) {
  return String(row?.status || "").toLowerCase() === "active" &&
    (!row?.apiStatus || String(row.apiStatus).toLowerCase() === "active");
}
function validProviderChannel(row: any, country: string, currency: string, direction: "receive" | "send") {
  const rowCountry = String(row?.country || row?.countryCode || "").toUpperCase();
  const rowCurrency = String(row?.currency || row?.currencyCode || "").toUpperCase();
  const rowType = String(row?.channelType || row?.type || "").toLowerCase().replace(/[ _-]/g, "");
  const rowRamp = String(row?.rampType || row?.transactionType || row?.direction || "").toLowerCase().replace(/[ _-]/g, "");
  const rampOK = direction === "receive"
    ? ["receive", "receives", "collection", "collections", "payin", "inbound"].includes(rowRamp)
    : ["send", "sends", "payment", "payments", "payout", "outbound"].includes(rowRamp);
  return providerIsActive(row) && rowCountry === country && rowCurrency === currency &&
    ["momo", "mobilemoney"].includes(rowType) && rampOK;
}
async function xofRateFor(currency: string) {
  const code=String(currency||"XOF").toUpperCase();
  if(code==="XOF")return 1;
  const response=await fetch("https://open.er-api.com/v6/latest/"+encodeURIComponent(code),{signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw new Error("Taux de conversion vers XOF indisponible.");
  const data:any=await response.json();
  const rate=Number(data?.rates?.XOF);
  if(data?.result!=="success"||!Number.isFinite(rate)||rate<=0)throw new Error("Taux de conversion vers XOF invalide.");
  return rate;
}
function quotePartnerFee(quote:any) {
  const local=Number(quote?.partnerFeeAmountLocal??quote?.partner_fee_amount_local??quote?.fees?.partnerFeeAmountLocal??0);
  const usd=Number(quote?.partnerFeeAmountUSD??quote?.partner_fee_amount_usd??quote?.fees?.partnerFeeAmountUSD??0);
  return {local:Number.isFinite(local)&&local>0?local:0,usd:Number.isFinite(usd)&&usd>0?usd:0};
}
async function expectedCryptoFeeXof(amountLocal:number,currency:string,bps:number,minimumFeeXof:number) {
  if(!Number.isFinite(amountLocal)||amountLocal<=0)throw new Error("Montant de base invalide pour le calcul des frais crypto.");
  const rate=await xofRateFor(currency);
  return {rate,feeXof:Math.max(Math.round(amountLocal*rate*bps/10000),Math.round(minimumFeeXof))};
}
async function actualPartnerFeeXof(quote:any,currency:string) {
  const fee=quotePartnerFee(quote);
  if(fee.local>0)return Math.round(fee.local*await xofRateFor(currency));
  if(fee.usd>0)return Math.round(fee.usd*await xofRateFor("USD"));
  return 0;
}

function dobForYellowCard(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!m) throw new Error("La date de naissance KYC doit être au format AAAA-MM-JJ.");
  return m[2] + "/" + m[3] + "/" + m[1];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const raw = await req.text();

  // Webhook serveur-à-serveur : vérification HMAC obligatoire, aucun JWT client.
  if (new URL(req.url).searchParams.get("webhook") === "1") {
    try {
      const { secret, apiKey } = config();
      if (!secret || !apiKey) return json({ error: "Webhook Yellow Card non configuré." }, 503);
      if (!await verifyWebhook(raw, req.headers.get("X-YC-Signature") || "", secret)) return json({ error: "Signature Yellow Card invalide." }, 401);
      const event = JSON.parse(raw);
      if (event.apiKey && event.apiKey !== apiKey) return json({ error: "Clé API du webhook non reconnue." }, 401);
      const url = Deno.env.get("SUPABASE_URL")!;
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
      const eventId = String(event.id || hex(await sha256(raw)));
      const eventType = String(event.event || "UNKNOWN").toUpperCase();
      const { error: insertError } = await admin.from("provider_events").upsert({
        provider: "yellowcard", event_id: eventId, event_type: eventType, payload: event,
        processing_error: null,
      }, { onConflict: "provider,event_id", ignoreDuplicates: true });
      if (insertError) throw insertError;
      const { data: storedEvent, error: storedError } = await admin.from("provider_events").select("processed_at").eq("provider","yellowcard").eq("event_id",eventId).single();
      if (storedError) throw storedError;
      if (storedEvent?.processed_at) return json({ received: true, duplicate: true });
      const sequence = String(event.sequenceId || "");
      if (sequence.startsWith("AFRICARD-")) {
        const orderId = sequence.slice("AFRICARD-".length);
        const { data: order, error: orderError } = await admin
          .from("crypto_exchange_orders")
          .select("id,user_id,direction,status,platform_fee,input_currency,output_asset")
          .eq("id", orderId)
          .eq("provider_name", "Yellow Card")
          .maybeSingle();
        if (orderError) throw orderError;
        if (order) {
          const currentStatus = String(order.status || "").toLowerCase();
          const eventName = eventType;
          const eventStatus = String(event.status || event.data?.status || "").toLowerCase();
          const reversalEvent = /REFUND|REVERSED|REVERSAL/.test(eventName) || ["refunded","reversed"].includes(eventStatus);
          // Un remboursement après règlement annule également la marge AfriCard déjà comptabilisée.
          if(currentStatus==="completed"&&reversalEvent){
            const feeXof=Math.max(0,Math.round(Number(order.platform_fee||0)));
            if(feeXof>0){
              const reversal=await admin.from("africard_profit_ledger").upsert({
                source_type:"crypto_margin",source_id:orderId,entry_type:"reversal",amount_xof:feeXof,currency:"XOF",
                description:"Annulation de marge après remboursement Yellow Card",
                metadata:{provider:"yellowcard",event_id:eventId,event_type:eventType,provider_reference:event.id||null}
              },{onConflict:"source_type,source_id,entry_type"});
              if(reversal.error)throw reversal.error;
            }
            const reverted=await admin.from("crypto_exchange_orders").update({status:"failed",failure_reason:"Opération remboursée ou annulée par Yellow Card.",updated_at:new Date().toISOString()}).eq("id",orderId).eq("provider_name","Yellow Card");
            if(reverted.error)throw reverted.error;
          } else if (!["completed", "failed", "cancelled", "expired"].includes(currentStatus)) {
            let nextStatus: string | null = null;
            const failed = eventName.endsWith(".FAILED") || eventStatus === "failed" || reversalEvent;
            if (failed) {
              nextStatus = "failed";
            } else if (order.direction === "buy_crypto") {
              // RECEIVE.COMPLETE = fiat reçu seulement. La commande reste en traitement
              // jusqu'à la confirmation du transfert crypto / règlement direct.
              if (["CRYPTO_SEND.COMPLETE", "CONVERT.COMPLETE", "RECEIVE.SETTLEMENT_COMPLETE", "COLLECTION.SETTLEMENT_COMPLETE"].includes(eventName)) {
                nextStatus = "completed";
              } else if (
                ["RECEIVE.COMPLETE", "COLLECTION.COMPLETE"].includes(eventName) ||
                eventName.includes("PROCESSING") || eventName.includes("PENDING") ||
                eventStatus === "processing" || eventStatus === "pending"
              ) {
                nextStatus = "processing";
              }
            } else if (order.direction === "sell_crypto") {
              // La réception crypto n'est pas encore le versement XOF. Attendre SEND.COMPLETE.
              if (["SEND.COMPLETE", "PAYMENT.COMPLETE"].includes(eventName)) {
                nextStatus = "completed";
              } else if (
                ["CRYPTO_RECEIVE.COMPLETE", "SEND.PENDING_SETTLEMENT", "PAYMENT.PENDING_SETTLEMENT"].includes(eventName) ||
                eventName.includes("PROCESSING") || eventName.includes("PENDING") ||
                eventStatus === "processing" || eventStatus === "pending"
              ) {
                nextStatus = "processing";
              }
            }
            if (nextStatus) {
              const patch: Record<string, unknown> = { status: nextStatus, updated_at: new Date().toISOString() };
              const transactionHash = event.transactionHash || event.data?.transactionHash || event.settlementInfo?.transactionHash;
              if (transactionHash) patch.blockchain_tx_hash = String(transactionHash);
              if (nextStatus === "failed") patch.failure_reason = String(event.error || event.errorCode || "Échec Yellow Card");
              const { error } = await admin.from("crypto_exchange_orders").update(patch).eq("id", orderId).eq("provider_name", "Yellow Card");
              if (error) throw error;
              if(nextStatus==="completed"){
                const feeXof=Math.max(0,Math.round(Number(order.platform_fee||0)));
                if(feeXof>0){
                  const credit=await admin.from("africard_profit_ledger").upsert({
                    source_type:"crypto_margin",source_id:orderId,entry_type:"credit",amount_xof:feeXof,currency:"XOF",
                    description:"Marge de transaction crypto Yellow Card",
                    metadata:{provider:"yellowcard",event_id:eventId,event_type:eventType,margin_bps:order.direction==="buy_crypto"?200:150}
                  },{onConflict:"source_type,source_id,entry_type"});
                  if(credit.error)throw credit.error;
                }
              }
            }

            const errorText = String(event.error || event.errorCode || "").toUpperCase();
            let providerKycStatus: string | null = null;
            let providerKycReason: string | null = null;
            if (eventType === "PENDING_KYC" || eventStatus === "pending_kyc") {
              providerKycStatus = "in_review";
            } else if ((eventType.includes("KYC") && (eventType.includes("FAILED") || eventType.includes("REJECT"))) ||
                       (nextStatus === "failed" && /(KYC|IDENTITY|DOCUMENT|COMPLIANCE)/.test(errorText))) {
              providerKycStatus = "rejected";
              providerKycReason = String(event.error || event.errorCode || "Yellow Card a refusé les informations KYC.");
            } else if (nextStatus === "completed") {
              // A completed direct-settlement operation confirms that Yellow Card accepted the submitted KYC metadata.
              providerKycStatus = "verified";
            }
            if (providerKycStatus) {
              const { error: kycError } = await admin.from("user_provider_kyc").upsert({
                user_id: order.user_id,
                provider: "crypto",
                status: providerKycStatus,
                provider_reference: String(event.id || event.sequenceId || ""),
                provider_reason: providerKycReason,
                verified_at: providerKycStatus === "verified" ? new Date().toISOString() : null,
                updated_at: new Date().toISOString(),
                metadata: { provider: "yellowcard", last_event: eventType, kyc_metadata_saved: true },
              }, { onConflict: "user_id,provider" });
              if (kycError) throw kycError;
              await syncAggregateKyc(admin, order.user_id);
            }
          }
        }
      }
      const { error: markError } = await admin.from("provider_events").update({ processed_at: new Date().toISOString(), processing_error: null }).eq("provider","yellowcard").eq("event_id",eventId);
      if (markError) throw markError;
      return json({ received: true });
    } catch (error) {
      console.error("Yellow Card webhook:", error);
      return json({ error: String((error as Error)?.message || error) }, 400);
    }
  }

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Connexion requise." }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Session invalide." }, 401);
    const user = authData.user;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const body = JSON.parse(raw || "{}");
    const action = String(body.action || "");

    if (action === "health") {
      const { apiKey, secret, environment } = config();
      const { data: role, error } = await admin.from("admin_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
      if (error) throw error;
      if (!role) return json({ error: "Accès administrateur requis." }, 403);
      const { data: vaultKey, error: vaultError } = await admin.rpc("africard_get_yellowcard_kyc_key");
      return json({
        provider: "Yellow Card",
        configured: Boolean(apiKey && secret),
        api_key_configured: Boolean(apiKey),
        secret_configured: Boolean(secret),
        environment,
        transactions_enabled: Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") === "true",
        kyc_vault_configured: !vaultError && typeof vaultKey === "string" && vaultKey.length > 0,
        webhook_url: Deno.env.get("SUPABASE_URL") + "/functions/v1/africard-yellowcard?webhook=1",
      });
    }
    if (action === "save-kyc") {
      const k = body.kyc || body;
      const firstName = String(k.firstName || k.first_name || "").trim();
      const lastName = String(k.lastName || k.last_name || "").trim();
      const country = String(k.country || "").toUpperCase();
      const documentCountry = String(k.documentCountry || k.document_country || country).toUpperCase();
      const phone = String(k.phone || "").trim();
      const addressInput = k.address || {};
      const address = typeof addressInput === "string"
        ? addressInput.trim()
        : [addressInput.line1, addressInput.city, addressInput.state].map((v: unknown) => String(v || "").trim()).filter(Boolean).join(", ");
      const dob = String(k.dob || k.birthDate || k.birth_date || "");
      const idNumber = String(k.idNumber || k.id_number || "").trim();
      const rawIdType = String(k.idType || k.id_type || "").trim().toLowerCase();
      const idType = ({ national_id: "national_id", passport: "passport", driver_license: "license", voters_card: "voters_card" } as Record<string, string>)[rawIdType] || rawIdType;
      const countries = ["AD","AE","AF","AG","AI","AL","AM","AO","AQ","AR","AS","AT","AU","AW","AX","AZ","BA","BB","BD","BE","BF","BG","BH","BI","BJ","BL","BM","BN","BO","BQ","BR","BS","BT","BV","BW","BY","BZ","CA","CC","CD","CF","CG","CH","CI","CK","CL","CM","CN","CO","CR","CU","CV","CW","CX","CY","CZ","DE","DJ","DK","DM","DO","DZ","EC","EE","EG","EH","ER","ES","ET","FI","FJ","FK","FM","FO","FR","GA","GB","GD","GE","GF","GG","GH","GI","GL","GM","GN","GP","GQ","GR","GS","GT","GU","GW","GY","HK","HM","HN","HR","HT","HU","ID","IE","IL","IM","IN","IO","IQ","IR","IS","IT","JE","JM","JO","JP","KE","KG","KH","KI","KM","KN","KP","KR","KW","KY","KZ","LA","LB","LC","LI","LK","LR","LS","LT","LU","LV","LY","MA","MC","MD","ME","MF","MG","MH","MK","ML","MM","MN","MO","MP","MQ","MR","MS","MT","MU","MV","MW","MX","MY","MZ","NA","NC","NE","NF","NG","NI","NL","NO","NP","NR","NU","NZ","OM","PA","PE","PF","PG","PH","PK","PL","PM","PN","PR","PS","PT","PW","PY","QA","RE","RO","RS","RU","RW","SA","SB","SC","SD","SE","SG","SH","SI","SJ","SK","SL","SM","SN","SO","SR","SS","ST","SV","SX","SY","SZ","TC","TD","TF","TG","TH","TJ","TK","TL","TM","TN","TO","TR","TT","TV","TW","TZ","UA","UG","UM","US","UY","UZ","VA","VC","VE","VG","VI","VN","VU","WF","WS","YE","YT","ZA","ZM","ZW"].filter(code=>!["CU","IR","KP","SY","RU","BY"].includes(code));
      const birthDate = new Date(dob + "T00:00:00Z");
      const latestAdultBirth = new Date(); latestAdultBirth.setFullYear(latestAdultBirth.getFullYear() - 18);
      const email = String(user.email || "").trim().toLowerCase();
      const dateIsExact = /^\d{4}-\d{2}-\d{2}$/.test(dob) &&
        Number.isFinite(birthDate.getTime()) && birthDate.toISOString().slice(0, 10) === dob;
      if (body.consent !== true) return json({ error: "Le consentement explicite au transfert KYC vers Yellow Card est obligatoire." }, 400);
      if (firstName.length < 1 || firstName.length > 60 || lastName.length < 1 || lastName.length > 60 ||
          !countries.includes(country) || !/^\+[1-9]\d{7,14}$/.test(phone) ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          address.length < 8 || address.length > 220 || !dateIsExact ||
          birthDate > latestAdultBirth || idNumber.length < 2 || idNumber.length > 80 ||
          idType.length < 2 || idType.length > 40) {
        return json({ error: "Les informations KYC sont incomplètes ou invalides. Vérifiez le nom, le pays, le téléphone international, l'adresse, la date de naissance et la pièce d'identité." }, 400);
      }
      const additionalIdType = String(k.additionalIdType || "").trim();
      const additionalIdNumber = String(k.additionalIdNumber || "").trim();
      if (country === "NG" && (additionalIdType.toUpperCase() !== "BVN" || additionalIdNumber.length < 5 || additionalIdNumber.length > 40)) {
        return json({ error: "Pour le Nigeria, le numéro BVN et le type BVN sont également obligatoires." }, 400);
      }
      if (!/^[A-Z]{2}$/.test(documentCountry)) return json({ error: "Le pays d’émission du document est invalide." }, 400);
      const payload = {
        firstName, lastName, name: firstName + " " + lastName, country, documentCountry, phone, address,
        dob, email, idNumber, idType,
        ...(country === "NG" ? { additionalIdType, additionalIdNumber } : {}),
      };
      const encrypted_payload = await encryptCustomerKyc(admin, payload);
      const consentAt = new Date().toISOString();
      const { error: saveError } = await admin.from("yellowcard_customer_kyc").upsert({
        user_id: user.id, encrypted_payload, encryption_version: 1,
        consent_at: consentAt, updated_at: consentAt,
      }, { onConflict: "user_id" });
      if (saveError) throw saveError;
      const { error: statusError } = await admin.from("user_provider_kyc").upsert({
        user_id: user.id, provider: "crypto", status: "not_started", consent_at: consentAt,
        verified_at: null, provider_reason: null,
        metadata: { provider: "yellowcard", encryption_version: 1, kyc_metadata_saved: true },
        updated_at: consentAt,
      }, { onConflict: "user_id,provider" });
      if (statusError) throw statusError;
      return json({ saved: true, provider: "Yellow Card", status: "not_started", message: "Les informations sont enregistrées de manière sécurisée et seront jointes au premier ordre Yellow Card.", consent_at: consentAt });
    }
    const { apiKey, secret, base, environment } = config();
    if (!apiKey || !secret) return json({ error: "API Yellow Card non configurée. Les secrets YELLOWCARD_API_KEY et YELLOWCARD_SECRET_KEY sont requis." }, 503);

    if (action === "crypto-assets") {
      const raw = await ycRequest("/business/channels/crypto");
      const sourceRows = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : Array.isArray(raw?.assets) ? raw.assets : Array.isArray(raw?.coins) ? raw.coins : (raw?.data && typeof raw.data === "object" ? Object.entries(raw.data).map(([code,value]:[string,any])=>({code,...value})) : []);
      const assets = sourceRows.map((row:any) => {
        const code = String(row.coin || row.code || row.currency || row.asset || row.symbol || "").toUpperCase();
        const rawNetworks = Array.isArray(row.networks) ? row.networks : Array.isArray(row.supportedNetworks) ? row.supportedNetworks : [];
        const networks = rawNetworks.map((network:any) => {
          const networkCode = String(typeof network === "string" ? network : network.code || network.network || network.name || network.networkCode || network.id || "").toUpperCase();
          const networkName = String(typeof network === "string" ? network : network.name || network.networkName || network.label || network.code || networkCode);
          const status = String(typeof network === "object" ? network.status || network.state || "" : "").toLowerCase();
          return (!status || ["active","enabled","available","live"].includes(status)) && networkCode ? [networkCode,networkName] : null;
        }).filter(Boolean);
        const rowStatus=String(row.status||row.state||"").toLowerCase();
        const rowActive=!rowStatus||["active","enabled","available","live"].includes(rowStatus);
        return {code,name:String(row.name || row.displayName || row.label || code),symbol:code,networks:rowActive?networks:[]};
      }).filter((asset:any)=>/^[A-Z0-9]{2,12}$/.test(asset.code)&&["USDT","USDC","PYUSD"].includes(asset.code)&&asset.networks.length>0);
      return json({assets,provider:"Yellow Card"});
    }

    if (action === "channels") {
      const country = String(body.country || "").toUpperCase();
      if (country && !/^[A-Z]{2}$/.test(country)) return json({ error: "Code pays invalide." }, 400);
      const data = await ycRequest("/business/channels" + (country ? "?country=" + encodeURIComponent(country) : ""));
      const rows = Array.isArray(data) ? data : (data?.data || data?.channels || []);
      return json({ channels: rows.filter((x: any) => providerIsActive(x)) });
    }
    if (action === "networks") {
      const country = String(body.country || "").toUpperCase();
      const channelId = String(body.channelId || "");
      if (!/^[A-Z]{2}$/.test(country) || !channelId) return json({ error: "Pays et channelId requis." }, 400);
      const query = new URLSearchParams({ country, channelId });
      const data = await ycRequest("/business/networks?" + query.toString());
      const rows = Array.isArray(data) ? data : (data?.data || data?.networks || []);
      return json({ networks: rows.filter((x: any) => providerIsActive(x)) });
    }
    if (action === "quote") {
      const transactionType = String(body.transactionType || "");
      const currency = String(body.currency || "").toUpperCase();
      const coin = String(body.coin || "").toUpperCase();
      const network = String(body.network || "").toUpperCase();
      if(transactionType==="Sell"&&network.includes("LIGHTNING"))return json({error:"La vente BTC sur Lightning est temporairement désactivée : Yellow Card ne prend pas en charge le remboursement automatique sur ce réseau."},409);
      const channelId = String(body.channelId || "");
      const localAmount = Number(body.localAmount);
      const cryptoAmount = Number(body.cryptoAmount);
      if (!["Buy","Sell"].includes(transactionType) || !/^[A-Z]{3}$/.test(currency) || !coin || !network || !channelId || ((Number.isFinite(localAmount) && localAmount > 0) === (Number.isFinite(cryptoAmount) && cryptoAmount > 0))) {
        return json({ error: "Renseignez le type Buy/Sell, la devise, la crypto, le réseau, le channel et un seul montant." }, 400);
      }
      const quoteBody: Record<string, unknown> = { transactionType, currency, coin, network, channelId };
      if (Number.isFinite(localAmount) && localAmount > 0) quoteBody.localAmount = localAmount;
      else quoteBody.cryptoAmount = cryptoAmount;
      const quoteRaw = await ycRequest("/business/api/quote", "POST", quoteBody);
      const quote = quoteRaw?.data || quoteRaw?.quote || quoteRaw;
      const {data:policy,error:policyError}=await admin.from("crypto_exchange_margin_policy").select("buy_margin_bps,sell_margin_bps,minimum_fee_xof,live_pricing_enabled").eq("policy_key","default").maybeSingle();
      if(policyError)throw policyError;
      const baseLocal=Number.isFinite(localAmount)&&localAmount>0?localAmount:Number(quote?.localAmount??quote?.convertedAmount??quote?.converted_amount??0);
      const bps=transactionType==="Buy"?Number(policy?.buy_margin_bps||0):Number(policy?.sell_margin_bps||0);
      const fee=policy?.live_pricing_enabled&&baseLocal>0?await expectedCryptoFeeXof(baseLocal,currency,bps,Number(policy?.minimum_fee_xof||0)):null;
      const partnerFee=quotePartnerFee(quote);
      const actualFeeXof=fee?await actualPartnerFeeXof(quote,currency):0;
      const feeTolerance=fee?Math.max(2,Math.round(fee.feeXof*0.03)):0;
      return json({quote,provider:"Yellow Card",transactions_enabled:Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED")==="true",pricing:{enabled:Boolean(policy?.live_pricing_enabled),margin_bps:bps,minimum_fee_xof:Number(policy?.minimum_fee_xof||0),expected_fee_xof:fee?.feeXof??null,partner_fee_xof:actualFeeXof,partner_fee_configured:Boolean(fee&&actualFeeXof>0&&Math.abs(actualFeeXof-fee.feeXof)<=feeTolerance)}});
    }
    if (action === "create-order") {
      if (Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") !== "true") {
        return json({ error: "Les transactions Yellow Card restent verrouillées jusqu'à l'approbation KYB, la configuration Production, les tests de réconciliation et l'activation autorisée." }, 409);
      }
      const orderId = String(body.orderId || body.order_id || "");
      const channelId = String(body.channelId || "");
      const networkId = String(body.networkId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(orderId) || !channelId || !networkId) {
        return json({ error: "orderId, channelId et networkId sont obligatoires." }, 400);
      }
      const { data: order, error: orderError } = await admin.from("crypto_exchange_orders").select("*").eq("id", orderId).eq("user_id", user.id).maybeSingle();
      if (orderError) throw orderError;
      if (!order) return json({ error: "Demande d'échange introuvable." }, 404);
      if (order.provider_name === "Yellow Card" || order.status !== "draft") {
        return json({ order_id: order.id, status: order.status, provider_reference: order.provider_reference || null, reused: true, reconciliation_required: order.provider_last_status === "submission_unknown" });
      }
      const kyc = await readCustomerKyc(admin, user.id);
      if (!kyc) return json({ error: "Le dossier KYC Yellow Card doit être complété avec consentement avant toute transaction." }, 409);
      if (!order.mobile_money_phone || !/^\+[1-9]\d{7,14}$/.test(String(order.mobile_money_phone))) return json({ error: "Le numéro Mobile Money doit être au format international (+228…)."}, 400);
      const direction = order.direction === "buy_crypto" ? "receive" : order.direction === "sell_crypto" ? "send" : null;
      if (!direction) return json({ error: "Sens d'échange invalide." }, 400);
      const country = String(order.country_code || "").toUpperCase();
      const currency = String(direction === "receive" ? order.input_currency : order.output_asset || "").toUpperCase();
      const coin = String(direction === "receive" ? order.output_asset : order.input_currency || "").toUpperCase();
      const network = String(direction === "receive" ? order.output_network : order.input_network || "").toUpperCase();
      if(direction==="send"&&network.includes("LIGHTNING"))return json({error:"La vente BTC sur Lightning est temporairement désactivée : Yellow Card ne prend pas en charge le remboursement automatique sur ce réseau."},409);
      const cryptoAmount = Number(order.input_amount);
      const localAmount = direction === "receive" ? Number(order.input_amount) : 0;
      if (!/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency) || !/^[A-Z0-9]{2,12}$/.test(coin) ||
          !/^[A-Z0-9_-]{2,20}$/.test(network) || !Number.isFinite(cryptoAmount) || cryptoAmount <= 0 ||
          (direction === "receive" && !String(order.output_address || "").trim()) ||
          (direction === "send" && (!String(order.sender_address || "").trim() || String(order.sender_address).length < 12 || /\s/.test(String(order.sender_address))))) {
        return json({ error: "Les informations de crypto, réseau, pays, devise, montant ou portefeuille sont incomplètes." }, 400);
      }

      const channelsRaw = await ycRequest("/business/channels?country=" + encodeURIComponent(country));
      const channels = providerRows(channelsRaw, "channels");
      const channel = channels.find((row: any) => String(row.id || row.channelId || "") === channelId &&
        validProviderChannel(row, country, currency, direction as "receive" | "send"));
      if (!channel) return json({ error: "Ce canal Mobile Money n'est pas actif ou ne correspond pas au pays, à la devise et au sens de cette opération." }, 409);
      const networkRaw = await ycRequest("/business/networks?" + new URLSearchParams({ country, channelId }).toString());
      const networks = providerRows(networkRaw, "networks");
      const networkRow = networks.find((row: any) => String(row.id || row.networkId || "") === networkId && providerIsActive(row));
      if (!networkRow) return json({ error: "Ce réseau Mobile Money n'est plus actif pour le canal sélectionné." }, 409);

      const quoteBody: Record<string, unknown> = {
        transactionType: direction === "receive" ? "Buy" : "Sell",
        currency, coin, network, channelId,
      };
      if (direction === "receive") quoteBody.localAmount = localAmount;
      else quoteBody.cryptoAmount = cryptoAmount;
      const quoteRaw = await ycRequest("/business/api/quote", "POST", quoteBody);
      const quote = quoteRaw?.data || quoteRaw?.quote || quoteRaw;
      const quotedLocalAmount = direction === "send"
        ? Number(quote?.localAmount ?? quote?.convertedAmount ?? quote?.converted_amount ?? 0)
        : localAmount;
      if (direction === "send" && (!Number.isFinite(quotedLocalAmount) || quotedLocalAmount <= 0)) {
        return json({ error: "Le devis Yellow Card ne fournit pas de montant local exploitable. Aucune commande n'a été envoyée." }, 502);
      }
      const {data:marginPolicy,error:marginPolicyError}=await admin.from("crypto_exchange_margin_policy")
        .select("buy_margin_bps,sell_margin_bps,minimum_fee_xof,live_pricing_enabled").eq("policy_key","default").maybeSingle();
      if(marginPolicyError)throw marginPolicyError;
      if(!marginPolicy?.live_pricing_enabled)return json({error:"La tarification AfriCard des échanges crypto n’est pas activée côté serveur."},409);
      const marginBps=direction==="receive"?Number(marginPolicy.buy_margin_bps):Number(marginPolicy.sell_margin_bps);
      const marginBaseLocal=direction==="receive"?localAmount:quotedLocalAmount;
      const feeCalc=await expectedCryptoFeeXof(marginBaseLocal,currency,marginBps,Number(marginPolicy.minimum_fee_xof||0));
      const providerPartnerFeeXof=await actualPartnerFeeXof(quote,currency);
      const feeTolerance=Math.max(2,Math.round(feeCalc.feeXof*0.03));
      if(providerPartnerFeeXof<=0||Math.abs(providerPartnerFeeXof-feeCalc.feeXof)>feeTolerance){
        return json({error:"Yellow Card n’applique pas encore la commission partenaire AfriCard attendue. La transaction reste bloquée pour éviter un échange sans marge ou avec des frais incorrects.",code:"YELLOWCARD_PARTNER_FEE_MISMATCH",expected_fee_xof:feeCalc.feeXof,provider_fee_xof:providerPartnerFeeXof,margin_bps:marginBps},409);
      }
      const platformFeeXof=providerPartnerFeeXof;
      const sequenceId = "AFRICARD-" + order.id;
      const reservation = await admin.from("crypto_exchange_orders").update({
        status: "processing", provider_name: "Yellow Card", payment_reference: sequenceId,
        provider_channel_id: channelId, provider_network_id: networkId,
        provider_last_status: "submission_started", quote_expires_at: quote?.expiresAt || quote?.expireAt || null,
        quote_rate: Number(quote?.rate || quote?.exchangeRate || 0) || null,
        provider_fee: Number(quote?.totalFees || quote?.fee || 0) || null,
        platform_fee: platformFeeXof,
        output_amount: Number(direction === "receive" ? quote?.cryptoAmount || quote?.outputAmount || 0 : quotedLocalAmount) || null,
        provider_payment_details: {quote_currency:currency,partner_fee_amount_local:quotePartnerFee(quote).local,partner_fee_amount_usd:quotePartnerFee(quote).usd,platform_fee_xof:platformFeeXof,margin_bps:marginBps},
        updated_at: new Date().toISOString(),
      }).eq("id", order.id).eq("user_id", user.id).eq("status", "draft").select("id").maybeSingle();
      if (reservation.error) throw reservation.error;
      if (!reservation.data) return json({ error: "Cette demande a déjà été prise en charge. Actualisez son statut avant de réessayer." }, 409);

      const customerPhone = String(order.mobile_money_phone);
      const customerName = String(kyc.name || (kyc.firstName + " " + kyc.lastName)).trim();
      const sourceOrDestination = {
        accountName: customerName, accountNumber: customerPhone,
        accountType: "momo", networkId,
      };
      const needsRedirect = direction === "receive" && (
        country === "CI" || channel.requiresRedirect === true ||
        String(channel.redirectRequired || "").toLowerCase() === "true"
      );
      const redirectUrl = String(Deno.env.get("YELLOWCARD_REDIRECT_URL") || "").trim();
      if (needsRedirect && !/^https?:\/\//i.test(redirectUrl)) {
        return json({ error: "Ce canal exige une URL de retour sécurisée. Configurez YELLOWCARD_REDIRECT_URL avant d'accepter cette opération." }, 409);
      }
      const common = {
        channelId, sequenceId, currency, country,
        customerType: "retail", customerUID: "africard:" + user.id,
        reason: "other", forceAccept: true, directSettlement: true,
      };
      const providerBody: Record<string, unknown> = direction === "receive" ? {
        ...common,
        recipient: {
          name: kyc.name, country: kyc.country, phone: kyc.phone, email: kyc.email,
          address: kyc.address, dob: dobForYellowCard(kyc.dob), idNumber: kyc.idNumber, idType: kyc.idType,
          ...(kyc.additionalIdType ? { additionalIdType: kyc.additionalIdType, additionalIdNumber: kyc.additionalIdNumber } : {}),
        },
        source: sourceOrDestination,
        localAmount,
        ...(needsRedirect ? { redirectUrl } : {}),
        settlementInfo: { walletAddress: String(order.output_address), cryptoCurrency: coin, cryptoNetwork: network },
      } : {
        ...common,
        sender: {
          name: kyc.name, country: kyc.country, phone: kyc.phone, email: kyc.email,
          address: kyc.address, dob: dobForYellowCard(kyc.dob), idNumber: kyc.idNumber, idType: kyc.idType,
          ...(kyc.additionalIdType ? { additionalIdType: kyc.additionalIdType, additionalIdNumber: kyc.additionalIdNumber } : {}),
        },
        destination: sourceOrDestination,
        settlementInfo: { cryptoCurrency: coin, cryptoNetwork: network, cryptoAmount, senderAddress: String(order.sender_address), refundToSourceAddress: true },
      };

      let providerResult: any;
      try {
        providerResult = await ycRequest(direction === "receive" ? "/business/receive" : "/business/send", "POST", providerBody);
      } catch (providerError) {
        const message = String((providerError as Error)?.message || providerError);
        const providerStatusMatch = /Yellow Card \((\d{3})\)/.exec(message);
        const httpStatus = providerStatusMatch ? Number(providerStatusMatch[1]) : 0;
        if (httpStatus >= 400 && httpStatus < 500) {
          await admin.from("crypto_exchange_orders").update({
            status: "failed", provider_last_status: "rejected", failure_reason: message,
            updated_at: new Date().toISOString(),
          }).eq("id", order.id).eq("provider_name", "Yellow Card");
          return json({ error: message, order_id: order.id, status: "failed" }, 400);
        }
        await admin.from("crypto_exchange_orders").update({
          provider_last_status: "submission_unknown",
          failure_reason: "Réponse fournisseur incertaine. Ne pas soumettre une nouvelle demande; réconcilier par sequenceId " + sequenceId,
          updated_at: new Date().toISOString(),
        }).eq("id", order.id).eq("provider_name", "Yellow Card");
        return json({ order_id: order.id, status: "processing", reconciliation_required: true, message: "Réponse Yellow Card incertaine. La demande est verrouillée pour éviter un doublon." }, 202);
      }
      const result = providerResult?.data || providerResult;
      const providerReference = String(result?.id || result?.reference || result?.paymentId || "");
      const providerStatus = String(result?.status || "processing").toLowerCase();
      const finalPartnerFeeXof=await actualPartnerFeeXof(result,currency);
      const finalFeeTolerance=Math.max(2,Math.round(platformFeeXof*0.03));
      if(finalPartnerFeeXof<=0||Math.abs(finalPartnerFeeXof-platformFeeXof)>finalFeeTolerance){
        await admin.from("crypto_exchange_orders").update({
          status:"failed",provider_reference:providerReference||null,provider_last_status:providerStatus,
          platform_fee:0,failure_reason:"La commission partenaire Yellow Card finale ne correspond pas au devis vérifié. Aucun détail de paiement ou dépôt n’a été communiqué.",
          provider_payment_details:{quote_currency:currency,expected_partner_fee_xof:platformFeeXof,actual_partner_fee_xof:finalPartnerFeeXof,quote_partner_fee:quotePartnerFee(quote)},
          updated_at:new Date().toISOString()
        }).eq("id",order.id).eq("provider_name","Yellow Card");
        return json({error:"La commission finale Yellow Card ne correspond pas au devis. La demande a été bloquée avant l’affichage des instructions de paiement ou de dépôt.",code:"YELLOWCARD_FINAL_PARTNER_FEE_MISMATCH"},409);
      }
      const confirmedPlatformFeeXof=finalPartnerFeeXof;
      const nextStatus = ["pending_approval", "awaiting_approval"].includes(providerStatus)
        ? "awaiting_payment"
        : ["failed", "cancelled", "expired"].includes(providerStatus) ? providerStatus : "processing";
      const settlement = result?.settlementInfo || {};
      const paymentDetails = direction === "receive" ? {
        bankInfo: result?.bankInfo || null,
        redirectUrl: result?.redirectUrl || null,
        paymentInstructions: result?.paymentInstructions || null,
      } : null;
      const { error: savedOrderError } = await admin.from("crypto_exchange_orders").update({
        status: nextStatus, provider_reference: providerReference || null,
        provider_deposit_address: direction === "send" ? settlement.walletAddress || null : null,
        provider_deposit_tag: direction === "send" ? settlement.walletTag || null : null,
        provider_payment_details: {...(paymentDetails||{}),quote_currency:currency,partner_fee_amount_local:quotePartnerFee(result).local,partner_fee_amount_usd:quotePartnerFee(result).usd,platform_fee_xof:confirmedPlatformFeeXof,margin_bps:marginBps},
        platform_fee: confirmedPlatformFeeXof,
        provider_expires_at: result?.expiresAt || null,
        provider_last_status: providerStatus,
        output_amount: direction === "receive"
          ? (Number(settlement.cryptoAmount || quote?.cryptoAmount || order.output_amount || 0) || null)
          : quotedLocalAmount,
        failure_reason: nextStatus === "failed" ? String(result?.error || result?.errorCode || "Échec Yellow Card") : null,
        updated_at: new Date().toISOString(),
      }).eq("id", order.id).eq("provider_name", "Yellow Card");
      if (savedOrderError) throw savedOrderError;
      if (!["failed", "cancelled", "expired"].includes(nextStatus)) {
        const { error: providerKycError } = await admin.from("user_provider_kyc").upsert({
          user_id: user.id, provider: "crypto", status: "pending",
          provider_reference: providerReference || sequenceId,
          provider_reason: null, verified_at: null,
          updated_at: new Date().toISOString(),
          metadata: { provider: "yellowcard", kyc_metadata_saved: true, first_transaction_reference: sequenceId },
        }, { onConflict: "user_id,provider" });
        if (providerKycError) throw providerKycError;
        await syncAggregateKyc(admin, user.id);
      }
      return json({
        order_id: order.id, provider: "Yellow Card", provider_reference: providerReference || null,
        status: nextStatus, payment_details: paymentDetails,
        deposit_address: direction === "send" ? settlement.walletAddress || null : null,
        deposit_tag: direction === "send" ? settlement.walletTag || null : null,
        expires_at: result?.expiresAt || null, quote,
        platform_fee_xof:confirmedPlatformFeeXof,margin_bps:marginBps,
      }, 201);
    }
    if (action === "accept-order") {
      if (Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") !== "true") {
        return json({ error: "Les transactions Yellow Card restent verrouillées." }, 409);
      }
      const orderId = String(body.orderId || body.order_id || "");
      const { data: order, error: orderError } = await admin.from("crypto_exchange_orders").select("id,user_id,direction,status,provider_reference,provider_name").eq("id", orderId).eq("user_id", user.id).maybeSingle();
      if (orderError) throw orderError;
      if (!order || order.provider_name !== "Yellow Card" || !order.provider_reference) return json({ error: "Ordre Yellow Card introuvable ou référence fournisseur manquante." }, 404);
      if (order.status !== "awaiting_payment") return json({ error: "Cet ordre ne nécessite pas d'acceptation supplémentaire." }, 409);
      const resource = order.direction === "buy_crypto" ? "receive" : "send";
      const accepted = await ycRequest("/business/" + resource + "/" + encodeURIComponent(order.provider_reference) + "/accept", "POST", {});
      const { error: updateError } = await admin.from("crypto_exchange_orders").update({
        status: "processing", provider_last_status: String(accepted?.status || "processing"),
        updated_at: new Date().toISOString(),
      }).eq("id", order.id).eq("provider_name", "Yellow Card");
      if (updateError) throw updateError;
      return json({ order_id: order.id, status: "processing", accepted: true });
    }
    return json({ error: "Action Yellow Card inconnue." }, 400);
  } catch (error) {
    console.error("AfriCard Yellow Card:", error);
    return json({ error: String((error as Error)?.message || error) }, 502);
  }
});
