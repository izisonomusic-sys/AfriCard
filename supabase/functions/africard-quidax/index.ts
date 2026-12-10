import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-ramp-signature",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const env = (name: string) => Deno.env.get(name)?.trim() || "";
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function digestHex(bytes: Uint8Array) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}
async function validSignature(raw: Uint8Array, signature: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, raw)));
  return constantTimeEqual(signature.trim().toLowerCase(), expected);
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET" || req.method === "HEAD") {
    return new Response(req.method === "HEAD" ? null : JSON.stringify({
      service: "AfriCart Quidax Ramp webhook",
      endpoint: "available",
      accepts: ["POST"],
      signature_header: "X-Ramp-Signature",
      signature_algorithm: "HMAC-SHA256 over the exact raw request body",
    }), { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  if (req.method !== "POST" || url.searchParams.get("webhook") !== "1") {
    return json({ error: "Méthode ou route non autorisée." }, 405);
  }

  const secret = env("QUIDAX_RAMP_SECRET_KEY");
  if (!secret) return json({ error: "Webhook Quidax en attente de configuration du secret de signature." }, 503);
  const raw = new Uint8Array(await req.arrayBuffer());
  const signature = req.headers.get("X-Ramp-Signature") || "";
  if (!signature || !(await validSignature(raw, signature, secret))) {
    return json({ error: "Signature Quidax Ramp invalide." }, 401);
  }

  let event: any;
  try { event = JSON.parse(new TextDecoder().decode(raw)); }
  catch { return json({ error: "Corps JSON invalide." }, 400); }

  const eventName = String(event?.event || event?.type || "unknown").trim().toLowerCase();
  const data = event?.data || {};
  const reference = String(data.public_id || data.merchant_reference || data.reference || "").trim() || null;
  const status = String(data.status || "").trim().toLowerCase() || null;
  const digest = await digestHex(raw);
  const eventKey = reference ? eventName + ":" + reference : eventName + ":sha256:" + digest;

  const supabaseUrl = env("SUPABASE_URL");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Service de réception indisponible." }, 503);

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.from("quidax_ramp_webhook_events").upsert({
    event_key: eventKey,
    event_name: eventName.slice(0, 120),
    provider_reference: reference,
    transaction_status: status,
    payload_digest: digest,
  }, { onConflict: "event_key", ignoreDuplicates: true });

  if (error) {
    console.error("Quidax Ramp webhook persistence failed:", error.message);
    return json({ error: "Événement authentifié, mais son enregistrement a échoué." }, 503);
  }

  // Only authentic events are persisted. Wallet credit and fiat payouts remain
  // disabled until Quidax enables the required XOF market and the full flow is wired.
  return json({ received: true, stored: true, event: eventName, reference });
});
