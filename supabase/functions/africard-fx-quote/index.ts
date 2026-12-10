import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Authentification requise." }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return new Response(JSON.stringify({ error: "Session invalide. Reconnectez-vous." }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const response = await fetch("https://open.er-api.com/v6/latest/USD", { headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("Le service de taux de change est temporairement indisponible.");
    const fx = await response.json();
    const rate = Number(fx?.rates?.XOF);
    const updatedAt = Number(fx?.time_last_update_unix);
    const ageSeconds = Math.floor(Date.now() / 1000) - updatedAt;
    if (fx?.result !== "success" || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(updatedAt) || ageSeconds < -3600 || ageSeconds > 72 * 3600) {
      throw new Error("Le taux USD/XOF reçu est absent ou trop ancien. Aucun montant ne peut être confirmé.");
    }

    const usd = 6;
    const xof = Math.round(usd * rate);
    return new Response(JSON.stringify({
      usd_amount: usd,
      currency: "XOF",
      xof_amount: xof,
      rate_usd_xof: rate,
      rate_updated_at: new Date(updatedAt * 1000).toISOString(),
      quote_created_at: new Date().toISOString(),
      source: "ExchangeRate-API (taux de référence)",
      note: "Taux indicatif. Le montant définitif doit être reconfirmé au moment du débit."
    }), { headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) {
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : "Impossible d'obtenir le taux de change." }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});