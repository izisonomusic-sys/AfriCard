import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const adminDb = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
async function requireAdmin(req: Request) {
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return null;
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) return null;
  // Read the caller's own role through the authenticated client and its explicit RLS policy.
  // This avoids a false 403 if the service-role key is rotated or unavailable in the Edge environment.
  const { data: role, error: roleError } = await userClient.from("admin_roles").select("role").eq("user_id", data.user.id).eq("role", "admin").maybeSingle();
  if (roleError || !role) return null;
  return { user: data.user, db: adminDb() };
}
async function saveSettlementResult(db: any, withdrawal: any, settlement: any) {
  const status = String(settlement?.status || "");
  const fee = Math.max(0, Math.round(Number(settlement?.fee || 0)));
  if (status === "succeeded") {
    if (fee > 0) {
      const { error: ledgerError } = await db.from("africard_profit_ledger").upsert({
        source_type: "withdrawal_fee",
        source_id: withdrawal.id,
        entry_type: "debit",
        amount_xof: fee,
        description: "Frais Monerails du retrait de bénéfices",
        metadata: { settlement_id: settlement.id, withdrawal_id: withdrawal.id },
      }, { onConflict: "source_type,source_id,entry_type", ignoreDuplicates: true });
      if (ledgerError) throw ledgerError;
    }
    const { error } = await db.from("africard_profit_withdrawals").update({
      status: "succeeded", provider_settlement_id: String(settlement.id || ""),
      provider_fee_xof: fee, failure_code: null, failure_message: null,
      completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq("id", withdrawal.id).eq("status", "processing");
    if (error) throw error;
  } else if (status === "failed") {
    const { error } = await db.from("africard_profit_withdrawals").update({
      status: "failed", provider_settlement_id: String(settlement.id || ""),
      provider_fee_xof: fee, failure_code: settlement.failure_code || "settlement_failed",
      failure_message: settlement.failure_message || "Le fournisseur a refusé le reversement.",
      updated_at: new Date().toISOString(),
    }).eq("id", withdrawal.id).eq("status", "processing");
    if (error) throw error;
  } else {
    await db.from("africard_profit_withdrawals").update({
      provider_settlement_id: String(settlement?.id || withdrawal.provider_settlement_id || ""),
      provider_fee_xof: fee || withdrawal.provider_fee_xof || null,
      updated_at: new Date().toISOString(),
    }).eq("id", withdrawal.id).eq("status", "processing");
  }
  return status;
}

async function providerLiquidity(db: any, apiKey: string) {
  const response = await fetch("https://api.monerails.com/v1/balance", {
    headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  const balance = await response.json().catch(() => ({}));
  if (!response.ok || balance?.livemode !== true) throw new Error("MONERAILS_LIVE_BALANCE_UNAVAILABLE");
  const availableXof = Number((balance.available || []).find((x: any) => x.currency === "XOF")?.amount || 0);
  const cardsBalanceUsdCents = Number(balance.cards?.amount || 0);
  const [walletResult, depositResult, numberResult, cardResult] = await Promise.all([
    db.from("wallet_balances").select("balance").eq("currency", "XOF"),
    db.from("payment_intents").select("amount").eq("purpose", "wallet_deposit").eq("status", "processing"),
    db.from("virtual_number_orders").select("charged_xof").in("status", ["pending","waiting_sms","received","refund_pending"]),
    db.from("card_orders").select("id,status").in("status", ["pending_payment","payment_processing","payment_confirmed","card_processing","refund_pending"]).limit(1),
  ]);
  if (walletResult.error) throw walletResult.error;
  if (depositResult.error) throw depositResult.error;
  if (numberResult.error) throw numberResult.error;
  if (cardResult.error) throw cardResult.error;
  const customerWalletLiability = (walletResult.data || []).reduce((sum: number, row: any) => sum + Math.max(0, Number(row.balance || 0)), 0);
  const pendingDepositReserve = (depositResult.data || []).reduce((sum: number, row: any) => sum + Math.max(0, Number(row.amount || 0)), 0);
  const pendingNumberReserve = (numberResult.data || []).reduce((sum: number, row: any) => sum + Math.max(0, Number(row.charged_xof || 0)), 0);
  return { availableXof, cardsBalanceUsdCents, customerWalletLiability, pendingDepositReserve, pendingNumberReserve,
    freeAfterWallets: availableXof - customerWalletLiability - pendingDepositReserve - pendingNumberReserve,
    pendingDeposits: (depositResult.data || []).length, pendingNumbers: (numberResult.data || []).length,
    pendingCardOrders: (cardResult.data || []).length };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Méthode non autorisée." }, 405);
  const session = await requireAdmin(req);
  if (!session) return reply({ error: "Accès administrateur requis." }, 403);
  const { user, db } = session;
  let body: any;
  try { body = await req.json(); } catch { return reply({ error: "Corps JSON invalide." }, 400); }
  const action = String(body.action || "");
  try {
    if (action === "summary") {
      const { data, error } = await db.rpc("admin_profit_treasury_summary_for", { p_admin_id: user.id });
      if (error) throw error;
      const apiKey = Deno.env.get("MONERAILS_API_KEY") || "";
      if (!apiKey) return reply({ ...(data || {}), provider_balance_status: "missing_key" });
      try {
        const liquidity = await providerLiquidity(db, apiKey);
        return reply({ ...(data || {}), provider_available_xof: liquidity.availableXof,
          provider_cards_balance_usd_cents: liquidity.cardsBalanceUsdCents,
          customer_wallet_liability_xof: liquidity.customerWalletLiability,
          pending_deposit_reserve_xof: liquidity.pendingDepositReserve,
          pending_number_reserve_xof: liquidity.pendingNumberReserve,
          provider_free_after_wallets_xof: liquidity.freeAfterWallets,
          pending_deposits: liquidity.pendingDeposits, pending_numbers: liquidity.pendingNumbers,
          pending_card_orders: liquidity.pendingCardOrders,
          provider_balance_status: "live" });
      } catch {
        return reply({ ...(data || {}), provider_balance_status: "unavailable" });
      }
    }
    if (action === "request") {
      const amount = Math.round(Number(body.amount_xof));
      if (!Number.isSafeInteger(amount) || amount < 1000) return reply({ error: "Le retrait minimum est de 1 000 FCFA." }, 400);
      const { data: id, error } = await db.rpc("admin_create_profit_withdrawal", {
        p_admin_id: user.id, p_amount_xof: amount, p_fee_reserve_xof: 0,
      });
      if (error) {
        const msg = String(error.message || "");
        return reply({ error: msg.includes("INSUFFICIENT_PROFIT_BALANCE") ? "Le montant dépasse les bénéfices disponibles." : "Impossible d'enregistrer cette demande de retrait." }, 409);
      }
      return reply({ withdrawal_id: id, status: "requested" }, 201);
    }
    if (action === "execute" || action === "sync") {
      const id = String(body.withdrawal_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "Identifiant de retrait invalide." }, 400);
      const { data: withdrawal, error: readError } = await db.from("africard_profit_withdrawals").select("*").eq("id", id).maybeSingle();
      if (readError || !withdrawal) return reply({ error: "Demande de retrait introuvable." }, 404);
      const apiKey = Deno.env.get("MONERAILS_API_KEY") || "";
      if (!apiKey) return reply({ error: "La clé API Monerails n'est pas configurée." }, 503);
      if (apiKey.startsWith("mr_test_")) return reply({ error: "Une clé Monerails Live est nécessaire pour les reversements réels." }, 403);
      const feeReserve = Number(Deno.env.get("MONERAILS_SETTLEMENT_FEE_RESERVE_XOF") || "0");
      if (!Number.isSafeInteger(feeReserve) || feeReserve <= 0) {
        return reply({ error: "Retrait bloqué : configurez MONERAILS_SETTLEMENT_FEE_RESERVE_XOF avec une réserve prudente couvrant les frais maximaux de reversement." }, 503);
      }
      if (action === "sync") {
        if (withdrawal.status !== "processing") return reply({ error: "Aucun reversement fournisseur en cours à synchroniser." }, 409);
        let res: Response;
        if (withdrawal.provider_settlement_id) {
          res = await fetch("https://api.monerails.com/v1/settlements/" + encodeURIComponent(withdrawal.provider_settlement_id), {
            headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" },
            signal: AbortSignal.timeout(10000),
          });
        } else {
          const age = Date.now() - new Date(withdrawal.created_at).getTime();
          if (!Number.isFinite(age) || age > 20 * 60 * 60 * 1000) {
            return reply({ error: "Réponse initiale incertaine depuis plus de 20 heures. Vérifiez le tableau de bord Monerails avant toute relance pour éviter un doublon." }, 409);
          }
          // Retry the exact same request with the stored idempotency key. Monerails replays the original result instead of paying twice.
          res = await fetch("https://api.monerails.com/v1/settlements", {
            method: "POST",
            headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": withdrawal.idempotency_key },
            body: JSON.stringify({ amount: Number(withdrawal.amount_xof), currency: "XOF" }),
            signal: AbortSignal.timeout(12000),
          });
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return reply({ error: "Impossible de vérifier le reversement chez Monerails.", provider_code: data?.error?.code || null }, 502);
        const finalStatus = await saveSettlementResult(db, withdrawal, data);
        return reply({ status: finalStatus || "processing", settlement: data });
      }
      if (withdrawal.status !== "requested") return reply({ error: "Cette demande n'est plus en attente de validation." }, 409);
      let liquidity;
      try { liquidity = await providerLiquidity(db, apiKey); }
      catch { return reply({ error: "Impossible de vérifier le solde XOF Live Monerails. Aucun transfert n'a été envoyé." }, 503); }
      if (liquidity.pendingCardOrders > 0) return reply({ error: "Retrait bloqué : une commande de carte client est encore en cours ou en remboursement." }, 409);
      if (liquidity.freeAfterWallets < Number(withdrawal.amount_xof) + feeReserve) {
        return reply({ error: "Retrait bloqué : le solde fournisseur disponible après couverture des portefeuilles clients ne couvre pas le montant et la réserve de frais." }, 409);
      }
      const { error: startError } = await db.rpc("admin_start_profit_withdrawal", {
        p_admin_id: user.id, p_withdrawal_id: id, p_fee_reserve_xof: feeReserve,
      });
      if (startError) return reply({ error: startError.message.includes("INSUFFICIENT_PROFIT_BALANCE") ? "Bénéfices insuffisants pour couvrir le retrait et sa réserve de frais." : "Impossible de réserver ce retrait." }, 409);
      const { data: locked } = await db.from("africard_profit_withdrawals").select("*").eq("id", id).single();
      try {
        const response = await fetch("https://api.monerails.com/v1/settlements", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + apiKey, "Content-Type": "application/json",
            "Idempotency-Key": locked.idempotency_key,
          },
          body: JSON.stringify({ amount: Number(locked.amount_xof), currency: "XOF" }),
          signal: AbortSignal.timeout(12000),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status < 500) {
            await db.from("africard_profit_withdrawals").update({
              status: "failed", failure_code: data?.error?.code || "provider_rejected",
              failure_message: data?.error?.message || "Reversement refusé par Monerails.",
              updated_at: new Date().toISOString(),
            }).eq("id", id).eq("status", "processing");
          }
          return reply({ error: data?.error?.message || "Le fournisseur n'a pas accepté le reversement.", provider_code: data?.error?.code || null }, response.status < 500 ? 422 : 202);
        }
        const finalStatus = await saveSettlementResult(db, locked, data);
        return reply({ status: finalStatus || "processing", settlement: data }, response.status === 202 ? 202 : 200);
      } catch {
        // Keep the amount reserved: the provider may have received the request.
        return reply({ status: "processing", message: "Réponse fournisseur incertaine. Le montant reste réservé; utilisez Synchroniser avant toute nouvelle action." }, 202);
      }
    }
    return reply({ error: "Action inconnue." }, 400);
  } catch (error) {
    return reply({ error: "Erreur interne du service de trésorerie.", detail: String((error as any)?.message || error) }, 500);
  }
});
