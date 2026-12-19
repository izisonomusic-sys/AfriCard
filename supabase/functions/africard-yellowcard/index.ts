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
  const aggregate = allVerified ? "verified" : anyRejected ? "rejected" : anyNeedsReview ? "needs_review" : "pending";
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

const yellowCardFeeConfigCache = new Map<string, { expiresAt: number; value: any }>();
async function partnerFeePricing(admin: any, quote: any, transactionType: "Buy" | "Sell", inputLocalAmount: number, currency: string, country: string, forceRefresh = false) {
  const { data: policy, error } = await admin.from("crypto_exchange_margin_policy")
    .select("buy_margin_bps,sell_margin_bps,minimum_fee_xof,live_pricing_enabled")
    .eq("policy_key", "default").maybeSingle();
  if (error) throw error;
  const feeType = transactionType === "Buy" ? "receive" : "send";
  const cacheKey = country + ":" + currency + ":" + feeType;
  let feeConfig = yellowCardFeeConfigCache.get(cacheKey);
  if (forceRefresh || !feeConfig || feeConfig.expiresAt <= Date.now()) {
    const rawConfig = await ycRequest("/business/fees/get-config", "POST", {
      txType: feeType, country, currency, channelType: "momo", directSettlement: true,
    });
    const value = rawConfig?.data || rawConfig;
    feeConfig = { expiresAt: Date.now() + 60000, value };
    yellowCardFeeConfigCache.set(cacheKey, feeConfig);
  }
  const partnerSchedule = feeConfig.value?.partnerFee || feeConfig.value?.partner_fee || {};
  const expectedBps = Number(transactionType === "Buy" ? policy?.buy_margin_bps : policy?.sell_margin_bps);
  const expectedPercentage = expectedBps / 100;
  const expectedMinimum = Number(policy?.minimum_fee_xof || 0);
  const actualPercentage = Number(partnerSchedule.feePercentage ?? partnerSchedule.fee_percentage ?? 0);
  const actualMinimum = Number(partnerSchedule.minFeeLocal ?? partnerSchedule.minimumFeeLocal ?? partnerSchedule.min_fee_local ?? 0);
  const flatFee = Number(partnerSchedule.flatFeeLocal ?? partnerSchedule.flat_fee_local ?? 0);
  const tiers = Array.isArray(partnerSchedule.tieredFees) ? partnerSchedule.tieredFees : [];
  const quoteFee = Number(quote?.partnerFeeLocal ?? quote?.partner_fee_local ?? quote?.partnerFeeAmountLocal ?? quote?.partner_fee_amount_local ?? 0);
  const serviceFee = Number(quote?.serviceFeeLocal ?? quote?.service_fee_local ?? 0);
  const networkFee = Number(quote?.networkFeeLocal ?? quote?.network_fee_local ?? 0);
  const baseLocal = transactionType === "Buy"
    ? inputLocalAmount
    : Number(quote?.fiatReceived ?? quote?.fiat_received ?? 0) + quoteFee + serviceFee + networkFee;
  const expectedFee = Math.max(expectedMinimum, Math.round(baseLocal * expectedBps / 10000));
  const partner_fee_configured = currency === "XOF" &&
    policy?.live_pricing_enabled === true &&
    Number.isFinite(baseLocal) && baseLocal > 0 &&
    Number.isFinite(expectedFee) && expectedFee > 0 &&
    Math.abs(actualPercentage - expectedPercentage) <= 0.01 &&
    Math.abs(actualMinimum - expectedMinimum) <= 1 &&
    flatFee === 0 && tiers.length === 0 &&
    Number.isFinite(quoteFee) && Math.abs(quoteFee - expectedFee) <= 2;
  if (!partner_fee_configured) {
    console.warn("Yellow Card partner fee is not aligned with AfriCard policy", {
      transactionType, country, currency, expectedPercentage, actualPercentage,
      expectedMinimum, actualMinimum, expectedFee, quoteFee,
      livePricingEnabled: policy?.live_pricing_enabled === true,
    });
  }
  return { partner_fee_configured };
}
function sanitizeProviderQuote(value: any): any {
  if (Array.isArray(value)) return value.map(sanitizeProviderQuote);
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (/partner.?fee/i.test(key)) continue;
    result[key] = sanitizeProviderQuote(item);
  }
  return result;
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
          .select("id,user_id,direction,status")
          .eq("id", orderId)
          .eq("provider_name", "Yellow Card")
          .maybeSingle();
        if (orderError) throw orderError;
        if (order) {
          const currentStatus = String(order.status || "").toLowerCase();
          // Un statut terminal ne doit jamais être écrasé par un ancien événement tardif.
          if (!["completed", "failed", "cancelled", "expired"].includes(currentStatus)) {
            const eventName = eventType;
            const eventStatus = String(event.status || "").toLowerCase();
            let nextStatus: string | null = null;
            const failed = eventName.endsWith(".FAILED") || eventStatus === "failed";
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
    if (action === "public-readiness") {
      const { apiKey, secret, environment } = config();
      return json({
        provider: "Yellow Card",
        configured: Boolean(apiKey && secret),
        environment,
        transactions_enabled: Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") === "true",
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
      const restrictedCountries = new Set(["AF","BY","CF","CN","CU","CD","ET","HT","IR","IQ","XK","LB","LY","KP","ME","ML","MM","NI","PS","RU","RS","SO","SS","SD","SY","UA","VE","YE","ZW"]);
      const birthDate = new Date(dob + "T00:00:00Z");
      const latestAdultBirth = new Date(); latestAdultBirth.setFullYear(latestAdultBirth.getFullYear() - 18);
      const email = String(user.email || "").trim().toLowerCase();
      const dateIsExact = /^\d{4}-\d{2}-\d{2}$/.test(dob) &&
        Number.isFinite(birthDate.getTime()) && birthDate.toISOString().slice(0, 10) === dob;
      if (body.consent !== true) return json({ error: "Le consentement explicite au transfert KYC vers Yellow Card est obligatoire." }, 400);
      if (firstName.length < 1 || firstName.length > 60 || lastName.length < 1 || lastName.length > 60 ||
          !/^[A-Z]{2}$/.test(country) || restrictedCountries.has(country) || !/^[A-Z]{2}$/.test(documentCountry) || !/^\+[1-9]\d{7,14}$/.test(phone) ||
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
    if (action === "public-readiness") {
      const { data: policy, error: policyError } = await admin.from("crypto_exchange_margin_policy").select("live_pricing_enabled").eq("policy_key", "default").maybeSingle();
      if (policyError) throw policyError;
      return json({ provider: "Yellow Card", transactions_enabled: Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") === "true", live_pricing_enabled: Boolean(policy?.live_pricing_enabled) });
    }
    const { apiKey, secret, base, environment } = config();
    if (!apiKey || !secret) return json({ error: "API Yellow Card non configurée. Les secrets YELLOWCARD_API_KEY et YELLOWCARD_SECRET_KEY sont requis." }, 503);

    if (action === "crypto-channels") {
      const data = await ycRequest("/business/channels/crypto");
      const rows = Array.isArray(data) ? data : (data?.data || data?.channels || data?.currencies || data?.assets || data?.coins || []);
      return json({ cryptoChannels: rows });
    }
    if (action === "crypto-channels") {
      const raw = await ycRequest("/custody/vaults/config");
      const sourceRows = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data :
        Array.isArray(raw?.assets) ? raw.assets :
        (raw?.data && typeof raw.data === "object" ? Object.entries(raw.data).map(([code,value]:[string,any])=>({code,...value})) : []);
      const cryptoChannels = sourceRows.map((row:any) => {
        const code = String(row.code || row.coin || row.currency || row.asset || row.symbol || "").toUpperCase();
        const rawNetworks = row.networks && typeof row.networks === "object"
          ? (Array.isArray(row.networks) ? row.networks : Object.entries(row.networks).map(([networkCode,config]:[string,any])=>({networkCode,...(config||{})})))
          : [];
        const networks = rawNetworks.map((network:any) => {
          const rawNetwork = network.network;
          const networkCode = String((rawNetwork && typeof rawNetwork === "object" ? rawNetwork.code || rawNetwork.name : rawNetwork) || network.networkCode || network.code || network.name || "").toUpperCase();
          const networkName = String(network.name || network.networkName || network.label || (rawNetwork && typeof rawNetwork === "object" ? rawNetwork.name : rawNetwork) || networkCode);
          const activities = Array.isArray(network.activities) ? network.activities.map((v:any)=>String(v).toUpperCase()) : [];
          const enabled = network.enabled === true || String(network.enabled).toLowerCase() === "true";
          const active = enabled && activities.some((v:string)=>["SEND","RECEIVE","WITHDRAW","DEPOSIT","BUY","SELL"].includes(v));
          return active && networkCode ? { network: networkCode, name: networkName, status: "active", enabled: true, activities } : null;
        }).filter(Boolean);
        const logoCandidate = row.logoUrl || row.logo_url || row.logo || row.iconUrl || "";
        const logoUrl = typeof logoCandidate === "string" && /^https?:\/\//i.test(logoCandidate) ? logoCandidate : "";
        return { code, name: String(row.name || row.displayName || row.label || code), symbol: String(row.symbol || code), logoUrl, networks };
      }).filter((asset:any)=>/^[A-Z0-9]{2,12}$/.test(asset.code)&&asset.networks.length>0);
      return json({ cryptoChannels, provider: "Yellow Card" });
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
      const country = String(body.country || "").toUpperCase();
      const coin = String(body.coin || "").toUpperCase();
      const network = String(body.network || "").toUpperCase();
      const channelId = String(body.channelId || "");
      const localAmount = Number(body.localAmount);
      const cryptoAmount = Number(body.cryptoAmount);
      if (!["Buy","Sell"].includes(transactionType) || !/^[A-Z]{3}$/.test(currency) || !/^[A-Z]{2}$/.test(country) || !coin || !network || !channelId || ((Number.isFinite(localAmount) && localAmount > 0) === (Number.isFinite(cryptoAmount) && cryptoAmount > 0))) {
        return json({ error: "Renseignez le type Buy/Sell, la devise, la crypto, le réseau, le channel et un seul montant." }, 400);
      }
      const quoteBody: Record<string, unknown> = { transactionType, currency, coin, network, channelId };
      if (Number.isFinite(localAmount) && localAmount > 0) quoteBody.localAmount = localAmount;
      else quoteBody.cryptoAmount = cryptoAmount;
      const quoteRaw = await ycRequest("/business/api/quote", "POST", quoteBody);
      const quote = quoteRaw?.data || quoteRaw?.quote || quoteRaw;
      const pricing = await partnerFeePricing(admin, quote, transactionType as "Buy" | "Sell", transactionType === "Buy" ? localAmount : 0, currency, country);
      return json({ quote: sanitizeProviderQuote(quote), pricing, provider: "Yellow Card", transactions_enabled: Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") === "true" });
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
      const cryptoAmount = Number(order.input_amount);
      const localAmount = direction === "receive" ? Number(order.input_amount) : 0;
      if (!/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency) || !/^[A-Z0-9]{2,12}$/.test(coin) ||
          !/^[A-Z0-9_-]{2,20}$/.test(network) || !Number.isFinite(cryptoAmount) || cryptoAmount <= 0 ||
          (direction === "receive" && !String(order.output_address || "").trim())) {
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
      const pricing = await partnerFeePricing(admin, quote, direction === "receive" ? "Buy" : "Sell", direction === "receive" ? localAmount : 0, currency, country, true);
      if (!pricing.partner_fee_configured) return json({ error: "La commission partenaire Yellow Card ne correspond pas à la politique de tarification AfriCard. Aucune transaction n'a été lancée." }, 409);
      const quotedLocalAmount = direction === "send"
        ? Number(quote?.fiatReceived ?? quote?.fiat_received ?? quote?.localAmount ?? quote?.convertedAmount ?? quote?.converted_amount ?? 0)
        : localAmount;
      if (direction === "send" && (!Number.isFinite(quotedLocalAmount) || quotedLocalAmount <= 0)) {
        return json({ error: "Le devis Yellow Card ne fournit pas de montant local exploitable. Aucune commande n'a été envoyée." }, 502);
      }

      const sequenceId = "AFRICARD-" + order.id;
      const reservation = await admin.from("crypto_exchange_orders").update({
        status: "processing", provider_name: "Yellow Card", payment_reference: sequenceId,
        provider_channel_id: channelId, provider_network_id: networkId,
        provider_last_status: "submission_started", quote_expires_at: quote?.expiresAt || quote?.expireAt || null,
        quote_rate: Number(quote?.rate || quote?.exchangeRate || 0) || null,
        provider_fee: Number(quote?.totalFees || quote?.fee || 0) || null,
        output_amount: Number(direction === "receive" ? quote?.cryptoReceived || quote?.crypto_received || quote?.cryptoAmount || quote?.outputAmount || 0 : quotedLocalAmount) || null,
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
        settlementInfo: { cryptoCurrency: coin, cryptoNetwork: network, cryptoAmount },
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
        provider_payment_details: paymentDetails,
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
        expires_at: result?.expiresAt || null, quote: sanitizeProviderQuote(quote),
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
