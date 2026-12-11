import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-ramp-signature, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  return new Response(JSON.stringify({
    error: "QUIDAX_DISABLED",
    message: "Le fournisseur Quidax est désactivé sur AfriCard. Aucune opération ni aucun webhook ne sera traité.",
  }), {
    status: 410,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
});
