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
          .select("id,direction,status")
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
              if (event.transactionHash) patch.blockchain_tx_hash = String(event.transactionHash);
              if (nextStatus === "failed") patch.failure_reason = String(event.error || event.errorCode || "Échec Yellow Card");
              const { error } = await admin.from("crypto_exchange_orders").update(patch).eq("id", orderId).eq("provider_name", "Yellow Card");
              if (error) throw error;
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
    const { apiKey, secret, base, environment } = config();

    if (action === "health") {
      const { data: role, error } = await admin.from("admin_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
      if (error) throw error;
      if (!role) return json({ error: "Accès administrateur requis." }, 403);
      return json({
        provider: "Yellow Card",
        configured: Boolean(apiKey && secret),
        api_key_configured: Boolean(apiKey),
        secret_configured: Boolean(secret),
        environment,
        transactions_enabled: Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") === "true",
        webhook_url: Deno.env.get("SUPABASE_URL") + "/functions/v1/africard-yellowcard?webhook=1",
      });
    }
    if (!apiKey || !secret) return json({ error: "API Yellow Card non configurée. Les secrets YELLOWCARD_API_KEY et YELLOWCARD_SECRET_KEY sont requis." }, 503);

    if (action === "channels") {
      const country = String(body.country || "").toUpperCase();
      if (country && !/^[A-Z]{2}$/.test(country)) return json({ error: "Code pays invalide." }, 400);
      const data = await ycRequest("/business/channels" + (country ? "?country=" + encodeURIComponent(country) : ""));
      const rows = Array.isArray(data) ? data : (data?.data || data?.channels || []);
      return json({ channels: rows.filter((x: any) => String(x.status || "").toLowerCase() === "active" && (!x.apiStatus || String(x.apiStatus).toLowerCase() === "active")) });
    }
    if (action === "networks") {
      const country = String(body.country || "").toUpperCase();
      const channelId = String(body.channelId || "");
      if (!/^[A-Z]{2}$/.test(country) || !channelId) return json({ error: "Pays et channelId requis." }, 400);
      const query = new URLSearchParams({ country, channelId });
      const data = await ycRequest("/business/networks?" + query.toString());
      const rows = Array.isArray(data) ? data : (data?.data || data?.networks || []);
      return json({ networks: rows.filter((x: any) => String(x.status || "").toLowerCase() === "active") });
    }
    if (action === "quote") {
      const transactionType = String(body.transactionType || "");
      const currency = String(body.currency || "").toUpperCase();
      const coin = String(body.coin || "").toUpperCase();
      const network = String(body.network || "").toUpperCase();
      const channelId = String(body.channelId || "");
      const localAmount = Number(body.localAmount);
      const cryptoAmount = Number(body.cryptoAmount);
      if (!["Buy","Sell"].includes(transactionType) || !/^[A-Z]{3}$/.test(currency) || !coin || !network || !channelId || ((Number.isFinite(localAmount) && localAmount > 0) === (Number.isFinite(cryptoAmount) && cryptoAmount > 0))) {
        return json({ error: "Renseignez le type Buy/Sell, la devise, la crypto, le réseau, le channel et un seul montant." }, 400);
      }
      const quoteBody: Record<string, unknown> = { transactionType, currency, coin, network, channelId };
      if (Number.isFinite(localAmount) && localAmount > 0) quoteBody.localAmount = localAmount;
      else quoteBody.cryptoAmount = cryptoAmount;
      const quote = await ycRequest("/business/api/quote", "POST", quoteBody);
      return json({ quote, provider: "Yellow Card" });
    }
    if (action === "create-order" || action === "accept-order") {
      if (Deno.env.get("YELLOWCARD_TRANSACTIONS_ENABLED") !== "true") {
        return json({ error: "Les transactions Yellow Card restent verrouillées. Activez-les uniquement après validation KYB, des données KYC complètes, des canaux, des webhooks et les tests sandbox." }, 409);
      }
      return json({ error: "Le lancement des ordres directs est volontairement verrouillé tant que les champs KYC obligatoires Yellow Card (adresse résidentielle et justificatifs complets) ne sont pas reliés au dossier vérifié AfriCard." }, 409);
    }
    return json({ error: "Action Yellow Card inconnue." }, 400);
  } catch (error) {
    console.error("AfriCard Yellow Card:", error);
    return json({ error: String((error as Error)?.message || error) }, 502);
  }
});
