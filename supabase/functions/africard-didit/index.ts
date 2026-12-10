import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://africard.onrender.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function statusToProfile(status: string): string {
  if (status === "Approved") return "verified";
  if (status === "Declined") return "rejected";
  if (status === "In Review") return "needs_review";
  return "pending";
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

async function hmacHex(secret: string, bytes: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, bytes));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const input = value as Record<string, unknown>;
    return Object.keys(input).sort().reduce((out, key) => {
      out[key] = sortKeys(input[key]);
      return out;
    }, {} as Record<string, unknown>);
  }
  return value;
}

function timestampIsFresh(value: string | null): boolean {
  if (!value) return false;
  const numeric = Number(value);
  const millis = Number.isFinite(numeric)
    ? (numeric < 1e12 ? numeric * 1000 : numeric)
    : Date.parse(value);
  return Number.isFinite(millis) && Math.abs(Date.now() - millis) <= 300_000;
}

async function handleWebhook(req: Request): Promise<Response> {
  const secret = Deno.env.get("DIDIT_WEBHOOK_SECRET");
  if (!secret) return json({ error: "Webhook secret not configured" }, 503);

  const raw = new Uint8Array(await req.arrayBuffer());
  const signature = req.headers.get("x-signature-v2") || req.headers.get("X-Signature-V2") || "";
  const timestamp = req.headers.get("x-timestamp") || req.headers.get("X-Timestamp");
  if (!timestampIsFresh(timestamp)) return json({ error: "Stale or missing webhook timestamp" }, 401);

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }
  const suppliedSignature = signature.toLowerCase().replace(/^sha256=/, "");
  const expectedRaw = await hmacHex(secret, raw);
  const canonicalBytes = new TextEncoder().encode(JSON.stringify(sortKeys(payload)));
  const expectedCanonical = await hmacHex(secret, canonicalBytes);
  if (!safeEqual(suppliedSignature, expectedRaw.toLowerCase()) &&
      !safeEqual(suppliedSignature, expectedCanonical.toLowerCase())) {
    return json({ error: "Invalid webhook signature" }, 401);
  }

  const sessionId = String(payload.session_id || payload.sessionId || "");
  const webhookType = String(payload.webhook_type || payload.event || "status.updated");
  if (!sessionId) return json({ error: "Missing session_id" }, 400);

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const payloadHash = await sha256(raw);
  const { error: eventError } = await admin.from("didit_webhook_events").insert({
    session_id: sessionId,
    webhook_type: webhookType,
    status: typeof payload.status === "string" ? payload.status : null,
    payload_hash: payloadHash,
  });
  if (eventError && eventError.code === "23505") return json({ received: true, duplicate: true });
  if (eventError) return json({ error: "Could not record webhook event" }, 500);

  const { data: session, error: sessionError } = await admin
    .from("didit_verification_sessions")
    .select("id,user_id")
    .eq("session_id", sessionId)
    .maybeSingle();
  if (sessionError) return json({ error: "Could not locate verification session" }, 500);
  if (!session) return json({ received: true, ignored: true });

  let finalStatus = typeof payload.status === "string" ? payload.status : "In Review";
  let verifiedFullName: string | null = null;
  const apiKey = Deno.env.get("DIDIT_API_KEY");
  if (apiKey) {
    try {
      const decisionRes = await fetch(
        `https://verification.didit.me/v3/session/${encodeURIComponent(sessionId)}/decision/`,
        { headers: { "x-api-key": apiKey } },
      );
      if (decisionRes.ok) {
        const decision = await decisionRes.json();
        if (typeof decision.status === "string") finalStatus = decision.status;
        const identity = decision.id_verification || decision.ocr || {};
        const first = typeof identity.first_name === "string" ? identity.first_name.trim() : "";
        const last = typeof identity.last_name === "string" ? identity.last_name.trim() : "";
        verifiedFullName = [first, last].filter(Boolean).join(" ") || null;
      }
    } catch {
      // The signed webhook remains the source if the decision API is temporarily unavailable.
    }
  }

  const profileStatus = statusToProfile(finalStatus);
  const now = new Date().toISOString();
  const { error: updateError } = await admin
    .from("didit_verification_sessions")
    .update({ status: finalStatus, decision_at: now, updated_at: now })
    .eq("session_id", sessionId);
  if (updateError) return json({ error: "Could not update verification status" }, 500);

  // Legacy Didit events are retained for audit history only.
  // Monerails is now the sole source of truth for AfriCard KYC status.
  return json({ received: true, status: finalStatus, legacy_only: true });
}

async function createSession(req: Request): Promise<Response> {
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Authentication required" }, 401);

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return json({ error: "Invalid session" }, 401);

  const apiKey = Deno.env.get("DIDIT_API_KEY");
  const workflowId = Deno.env.get("DIDIT_WORKFLOW_ID");
  if (!apiKey || !workflowId) {
    return json({ error: "Didit production is not fully configured in Supabase Secrets" }, 503);
  }

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userId = authData.user.id;
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("kyc_status")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) return json({ error: "Could not read user profile" }, 500);
  if (profile?.kyc_status === "verified") return json({ error: "Votre identité est déjà validée." }, 409);

  const { data: existing } = await admin
    .from("didit_verification_sessions")
    .select("session_id,session_url,status,expires_at")
    .eq("user_id", userId)
    .in("status", ["Not Started", "In Progress", "Awaiting User", "In Review"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing?.session_url && (!existing.expires_at || new Date(existing.expires_at).getTime() > Date.now())) {
    return json({ session_id: existing.session_id, url: existing.session_url, status: existing.status, reused: true });
  }

  let input: Record<string, unknown> = {};
  try { input = await req.json(); } catch { /* no optional data required */ }

  const response = await fetch("https://verification.didit.me/v3/session/", {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      workflow_id: workflowId,
      vendor_data: userId,
      callback: "https://africard.onrender.com/?kyc=complete",
      language: "fr",
      metadata: { application: "AfriCard", user_id: userId },
    }),
  });
  const providerText = await response.text();
  let result: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(providerText);
    if (parsed && typeof parsed === "object") result = parsed as Record<string, unknown>;
  } catch {
    result = { message: providerText.slice(0, 500) };
  }
  if (!response.ok) {
    const providerMessage = [
      result.message, result.detail, result.error_description, result.error,
      result.code,
    ].find((value) => typeof value === "string" && value.trim()) as string | undefined;
    console.error("Didit session creation failed", {
      provider_status: response.status,
      provider_message: providerMessage?.slice(0, 300) || "No provider message",
    });
    let userMessage = "Didit n'a pas pu démarrer la vérification.";
    if (response.status === 400 && /credit|balance|top.?up|insufficient/i.test(providerMessage || "")) userMessage = "Le compte Didit n’a pas assez de crédits pour démarrer la vérification. Rechargez le solde depuis votre espace professionnel Didit, puis réessayez.";
    else if (response.status === 401 || response.status === 403) userMessage = "La clé API Didit Live est refusée. Vérifiez DIDIT_API_KEY dans Supabase.";
    else if (response.status === 402) userMessage = "Le compte Didit n'a pas de crédit suffisant. Rechargez le compte Didit puis réessayez.";
    else if (response.status === 404) userMessage = "Le workflow Didit est introuvable. Vérifiez DIDIT_WORKFLOW_ID et sa publication en Live.";
    else if (response.status === 429) userMessage = "Didit reçoit trop de demandes. Patientez quelques instants puis réessayez.";
    else if (response.status >= 500) userMessage = "Le service Didit rencontre un problème temporaire. Réessayez plus tard.";
    return json({
      error: userMessage,
      provider_status: response.status,
      provider_message: providerMessage?.slice(0, 300) || null,
    }, 502);
  }

  const sessionId = String(result.session_id || "");
  const url = String(result.url || result.session_url || "");
  if (!sessionId || !url) return json({ error: "Réponse Didit incomplète" }, 502);

  const expiresAt = result.expires_at ? new Date(result.expires_at).toISOString() : null;
  const { error: insertError } = await admin.from("didit_verification_sessions").insert({
    user_id: userId,
    session_id: sessionId,
    vendor_data: userId,
    workflow_id: workflowId,
    status: "Not Started",
    session_url: url,
    expires_at: expiresAt,
  });
  if (insertError) return json({ error: "La session a été créée mais son enregistrement AfriCard a échoué. Contactez le support avec la référence de session." , session_id: sessionId }, 500);

  await admin.from("profiles").update({ kyc_status: "pending", updated_at: new Date().toISOString() }).eq("id", userId);
  return json({ session_id: sessionId, url, status: "Not Started" });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = new URL(req.url);
  if (url.searchParams.get("action") === "webhook" || req.headers.has("x-signature-v2")) {
    return await handleWebhook(req);
  }
  let body: Record<string, unknown> = {};
  try { body = await req.clone().json(); } catch { /* empty */ }
  if (body.action === "webhook") return await handleWebhook(req);
  return json({ error: "Le parcours Didit est désactivé. Utilisez la vérification directe Monerails dans AfriCard." }, 410);
});
