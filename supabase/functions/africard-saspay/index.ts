import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const API = "https://api.saspay.me/api/v1";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, idempotency-key, x-webhook-signature, x-webhook-timestamp, x-webhook-event",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function env(name: string): string {
  return Deno.env.get(name)?.trim() || "";
}
function admin() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
async function authenticate(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const client = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser();
  return error ? null : data.user;
}
function apiKey() {
  const key = env("SASPAY_API_KEY");
  if (!key) throw new Error("SASPAY_API_KEY_MISSING");
  return key;
}
async function saspay(path: string, method = "GET", body?: unknown, idempotencyKey?: string) {
  const headers: Record<string, string> = {
    Authorization: "Bearer " + apiKey(),
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(API + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await response.text();
  let parsed: any = {};
  try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { message: raw.slice(0, 500) }; }
  if (!response.ok || parsed?.success === false) {
    const message = String(parsed?.error?.message || parsed?.error?.code || parsed?.message || "Erreur SasPay");
    const error: any = new Error(message);
    error.status = response.status;
    error.code = parsed?.error?.code || "saspay_error";
    throw error;
  }
  return parsed?.data ?? parsed;
}
function xofUnits(value: unknown): number {
  const s = String(value ?? "").trim();
  if (!/^\d+(?:\.0{1,2})?$/.test(s)) throw new Error("SASPAY_AMOUNT_INVALID");
  const n = Number(s);
  if (!Number.isSafeInteger(n)) throw new Error("SASPAY_AMOUNT_INVALID");
  return n;
}
function amountString(amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Montant invalide.");
  return amount.toFixed(2);
}
async function verifyAndCredit(paymentId: string) {
  const db = admin();
  const { data: intent, error } = await db.from("payment_intents")
    .select("*").eq("provider", "saspay").eq("provider_token", paymentId).maybeSingle();
  if (error) throw error;
  if (!intent) return { status: "not_found" };
  if (intent.status === "succeeded") return { status: "succeeded", duplicate: true, payment_intent_id: intent.id };

  const result = await saspay("/payments/" + encodeURIComponent(paymentId) + "/verify/");
  const status = String(result.status || "").toUpperCase();
  if (status !== "SUCCESS") {
    const next = status === "FAILED" ? "failed" : "processing";
    await db.from("payment_intents").update({
      status: next,
      metadata: { ...(intent.metadata || {}), last_verified_status: status || "UNKNOWN" },
      updated_at: new Date().toISOString(),
    }).eq("id", intent.id).neq("status", "succeeded");
    return { payment_intent_id: intent.id, status: status === "FAILED" ? "failed" : "pending" };
  }

  const currency = String(result.currency || intent.currency || "XOF").toUpperCase();
  if (currency !== "XOF") throw new Error("SASPAY_VERIFIED_CURRENCY_INVALID");
  const charged = xofUnits(result.charged ?? intent.amount);
  const expectedCharge = xofUnits(intent.amount);
  const net = xofUnits(result.net_amount);
  const fee = charged - net;
  if (charged !== expectedCharge || net <= 0 || fee < 0) {
    throw new Error("SASPAY_VERIFIED_AMOUNTS_INVALID");
  }

  const credited = await db.rpc("saspay_credit_wallet_deposit", {
    p_payment_intent_id: intent.id,
    p_provider_payment_id: paymentId,
    p_charged_xof: charged,
    p_provider_fee_xof: fee,
    p_net_xof: net,
    p_payload: {
      saspay_verified_status: status,
      saspay_currency: result.currency || "XOF",
      saspay_verified_at: new Date().toISOString(),
    },
  });
  if (credited.error) throw credited.error;
  return {
    payment_intent_id: intent.id,
    status: "succeeded",
    charged_xof: charged,
    provider_fee_xof: fee,
    net_xof: net,
    credit: credited.data,
  };
}
async function webhook(req: Request) {
  // Read and identify the event before requiring a signing secret: SasPay sends
  // a non-financial webhook.test probe while the merchant is registering the URL.
  const raw = new Uint8Array(await req.arrayBuffer());
  let event: any;
  try { event = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return json({ error: "JSON webhook invalide." }, 400); }
  const eventName = String(
    req.headers.get("X-Webhook-Event") ||
    event.event ||
    event.type ||
    event.event_type ||
    event.name ||
    event.data?.event ||
    ""
  ).toLowerCase();
  const paymentIdHint = String(
    event.data?.id ||
    event.payment_id ||
    event.data?.payment_id ||
    ""
  );

  // Provider registration probes are acknowledged without financial effects.
  if (eventName === "webhook.test" || eventName === "test" || eventName === "ping" || eventName === "webhook.ping") {
    return json({ received: true, probe: true });
  }

  const secret = env("SASPAY_WEBHOOK_SECRET");
  if (!secret) {
    // Never accept payment/payout notifications without their HMAC secret.
    // A non-financial registration probe may be acknowledged so webhook
    // creation can finish; no wallet operation is possible in this branch.
    if (/transaction|payment|payout|transfer/.test(eventName) || paymentIdHint) {
      return json({ error: "Webhook SasPay non configuré." }, 503);
    }
    console.log("SasPay registration probe acknowledged; signing secret not configured.", {
      eventName: eventName || "not_provided",
      bodyLength: raw.length,
      bodyKeys: Object.keys(event || {}),
    });
    return json({ received: true, ignored: true, awaiting_webhook_secret: true });
  }
  const timestamp = req.headers.get("X-Webhook-Timestamp") || "";
  const signature = (req.headers.get("X-Webhook-Signature") || "").toLowerCase();
  if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
    return json({ error: "Horodatage webhook invalide ou expiré." }, 401);
  }
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const message = new Uint8Array([...new TextEncoder().encode(timestamp + "."), ...raw]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const expected = [...digest].map(x => x.toString(16).padStart(2, "0")).join("");
  if (signature.length !== expected.length) return json({ error: "Signature webhook invalide." }, 401);
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  if (mismatch !== 0) return json({ error: "Signature webhook invalide." }, 401);

  if (eventName !== "transaction.success") return json({ received: true, ignored: true });
  const paymentId = String(event.data?.id || "");
  if (!paymentId) return json({ received: true, verification_pending: true }, 202);
  try {
    const result = await verifyAndCredit(paymentId);
    return json({ received: true, result });
  } catch (error) {
    console.error("SasPay webhook processing failed:", error);
    return json({ received: true, processing_pending: true }, 202);
  }
}
async function run(req: Request) {
  const user = await authenticate(req);
  if (!user) return json({ error: "Session AfriCart invalide." }, 401);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON invalide." }, 400); }
  const action = String(body.action || "");

  if (action === "health") {
    return json({
      provider: "saspay",
      configured: Boolean(env("SASPAY_API_KEY")),
      webhook_configured: Boolean(env("SASPAY_WEBHOOK_SECRET")),
      mode: env("SASPAY_API_KEY").startsWith("sk_live_") ? "live" : env("SASPAY_API_KEY").startsWith("sk_test_") ? "test" : "unknown",
      webhook_url: env("SUPABASE_URL") + "/functions/v1/africard-saspay?webhook=1",
    });
  }
  if (action === "countries") {
    const countries = await saspay("/countries/");
    return json({ countries });
  }
  if (action === "rates") {
    const rates = await saspay("/pricing/my-rates/");
    return json({ rates });
  }
  if (action === "create_deposit") {
    const amount = Number(body.amount_xof);
    const country = String(body.country || "TG").toUpperCase();
    const network = String(body.network || "").trim();
    const phone = String(body.phone || "").trim();
    const fullName = String(body.customer_name || "").trim();
    const parts = fullName.split(/\s+/).filter(Boolean);
    const idem = String(body.idempotency_key || crypto.randomUUID());
    if (!Number.isSafeInteger(amount) || amount <= 0 || !/^[A-Z]{2}$/.test(country) ||
        !/^[a-z0-9_-]{2,64}$/i.test(network) || !/^\+?[1-9]\d{7,14}$/.test(phone) ||
        parts.length < 2 || idem.length < 8 || idem.length > 128) {
      return json({ error: "Montant, pays, réseau, téléphone ou nom du client invalide." }, 400);
    }
    const db = admin();
    const intentKey = "saspay:" + user.id + ":" + idem;
    let intent: any;
    const existing = await db.from("payment_intents").select("*").eq("idempotency_key", intentKey).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      if (existing.data.user_id !== user.id) return json({ error: "Clé idempotence déjà utilisée." }, 409);
      intent = existing.data;
    } else {
      const created = await db.from("payment_intents").insert({
        user_id: user.id,
        purpose: "wallet_deposit",
        amount,
        currency: "XOF",
        provider: "saspay",
        status: "created",
        idempotency_key: intentKey,
        provider_country: country,
        provider_operator: network,
        customer_phone: phone,
        metadata: { customer_name: fullName, provider: "saspay" },
      }).select("*").single();
      if (created.error) {
        if (created.error.code === "23505") return json({ error: "Cette demande existe déjà. Actualisez son statut." }, 409);
        throw created.error;
      }
      intent = created.data;
    }
    if (intent.status === "succeeded") return json({ payment_intent_id: intent.id, status: "succeeded", reused: true });
    if (intent.provider_token) {
      return json({
        payment_intent_id: intent.id,
        provider_payment_id: intent.provider_token,
        status: intent.status === "failed" ? "failed" : "pending",
        checkout_url: intent.metadata?.checkout_url || null,
        checkout_required: Boolean(intent.metadata?.checkout_url),
        reused: true,
      }, 202);
    }
    const customer: Record<string, string> = {
      first_name: parts[0],
      last_name: parts.slice(1).join(" "),
      phone,
    };
    if (user.email) customer.email = user.email;
    const requestBody = {
      amount: amountString(amount),
      currency: "XOF",
      country,
      network,
      description: "Dépôt portefeuille AfriCart",
      customer,
      metadata: { africart_payment_intent_id: intent.id, africart_user_id: user.id },
    };
    try {
      const result = await saspay("/payments/softpay/", "POST", requestBody, idem);
      if (!result.id) throw new Error("SASPAY_PAYMENT_ID_MISSING");
      const status = String(result.status || "").toUpperCase();
      await db.from("payment_intents").update({
        provider_token: String(result.id),
        provider_reference: String(result.id),
        status: status === "SUCCESS" ? "processing" : "processing",
        metadata: { ...(intent.metadata || {}), provider: "saspay", checkout_url: result.checkout_url || null, saspay_status: status || "PENDING" },
        updated_at: new Date().toISOString(),
      }).eq("id", intent.id).neq("status", "succeeded");
      if (status === "SUCCESS") {
        const verified = await verifyAndCredit(String(result.id));
        return json({ payment_intent_id: intent.id, ...verified, checkout_url: result.checkout_url || null, checkout_required: Boolean(result.checkout_url) });
      }
      return json({
        payment_intent_id: intent.id,
        provider_payment_id: String(result.id),
        status: status === "FAILED" ? "failed" : "pending",
        checkout_url: result.checkout_url || null,
        checkout_required: Boolean(result.checkout_url),
        charged: result.charged ?? null,
        net_amount: result.net_amount ?? null,
      }, 202);
    } catch (error: any) {
      await db.from("payment_intents").update({
        metadata: { ...(intent.metadata || {}), provider: "saspay", provider_error: String(error?.message || error).slice(0, 300) },
        updated_at: new Date().toISOString(),
      }).eq("id", intent.id).neq("status", "succeeded");
      throw error;
    }
  }
  if (action === "verify_payment") {
    const intentId = String(body.payment_intent_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(intentId)) return json({ error: "Référence de paiement invalide." }, 400);
    const db = admin();
    const { data: intent, error } = await db.from("payment_intents").select("id,provider_token,status")
      .eq("id", intentId).eq("user_id", user.id).eq("provider", "saspay").maybeSingle();
    if (error) throw error;
    if (!intent) return json({ error: "Paiement SasPay introuvable." }, 404);
    if (intent.status === "succeeded") return json({ payment_intent_id: intent.id, status: "succeeded", duplicate: true });
    if (!intent.provider_token) return json({ payment_intent_id: intent.id, status: "PENDING", message: "Référence fournisseur en attente." }, 202);
    return json(await verifyAndCredit(intent.provider_token));
  }
  return json({ error: "Action SasPay inconnue." }, 400);
}

Deno.serve(async (req: Request) => {
  const isWebhook = new URL(req.url).searchParams.get("webhook") === "1";
  if (req.method === "OPTIONS") return new Response("ok", { status: 200, headers: cors });
  // SasPay may probe the configured webhook URL with GET/HEAD before accepting it.
  // This lightweight probe confirms availability but never processes or trusts payment data.
  if (isWebhook && (req.method === "GET" || req.method === "HEAD")) {
    return new Response(req.method === "HEAD" ? null : JSON.stringify({
      service: "AfriCart SasPay webhook",
      endpoint: "available",
      accepts: ["POST"],
    }), { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  if (isWebhook) return await webhook(req);
  try {
    return await run(req);
  } catch (error: any) {
    const message = String(error?.message || error);
    console.error("AfriCart SasPay:", message);
    const status = message === "SASPAY_API_KEY_MISSING" ? 503 :
      error?.status === 401 ? 503 : error?.status === 403 ? 503 :
      error?.status === 422 ? 400 : error?.status === 429 ? 503 : 502;
    return json({
      error: message === "SASPAY_API_KEY_MISSING" ? "La clé API SasPay n’est pas encore configurée dans Supabase." :
        message === "SASPAY_VERIFIED_AMOUNTS_INVALID" ? "Les montants confirmés par SasPay sont incomplets. Aucun crédit n’a été effectué." :
        "Le service SasPay n’a pas pu traiter la demande. Aucun crédit n’a été effectué.",
      provider_code: error?.code || null,
    }, status);
  }
});
