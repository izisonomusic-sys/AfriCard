(() => {
  const $ = id => document.getElementById(id);
  let client = null, busy = false;
  const xof = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(value || 0)) + ' FCFA';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const statusLabel = value => ({requested:'À valider',processing:'Transfert en cours',succeeded:'Retiré',failed:'Échec',cancelled:'Annulé'})[value] || value || '—';
  async function getClient() {
    if (client) return client;
    client = window.__afriSupabaseClient || await window.__afriSupabaseInitPromise;
    if (!client) throw new Error('Session sécurisée indisponible. Reconnectez-vous.');
    return client;
  }
  function setStatus(message, kind='notice') {
    const el=$('afriProfitStatus'); if(!el)return;
    el.textContent=message; el.className='notice '+(kind==='error'?'error':kind==='success'?'success':'');
  }
  function install() {
    const panel=$('adminPanelMargin');
    if(!panel || $('afriProfitTreasury'))return;
    const section=document.createElement('div');
    section.id='afriProfitTreasury';
    section.className='section';
    section.innerHTML=`
      <div class="sectionhead"><div><h3>Trésorerie et bénéfices</h3><p class="muted">Registre interne des bénéfices réellement acquis. Les fonds des clients et les opérations en attente sont exclus.</p></div><button type="button" class="secondary" id="afriProfitRefresh">↻ Actualiser</button></div>
      <div id="afriProfitStatus" class="notice">Chargement de la trésorerie…</div><p class="muted" id="afriProfitLiquidity">Vérification du solde fournisseur et des engagements clients…</p><p class="muted" id="afriProfitProviders">Vérification du compte prépayé 5SIM…</p>
      <div class="admin-kpis afri-profit-kpis">
        <div class="stat"><div class="ico">💰</div><strong id="afriProfitAvailable">—</strong><small>Bénéfices disponibles</small></div>
        <div class="stat"><div class="ico">↗</div><strong id="afriProfitCredits">—</strong><small>Marges confirmées</small></div>
        <div class="stat"><div class="ico">↩</div><strong id="afriProfitWithdrawn">—</strong><small>Retraits effectués</small></div>
        <div class="stat"><div class="ico">◷</div><strong id="afriProfitReserved">—</strong><small>Montants réservés (retraits + frais)</small></div>
      </div>
      <div class="section" style="margin-top:16px">
        <div class="sectionhead"><div><h3>Demander un retrait</h3><p class="muted">Retrait vers le compte de règlement XOF enregistré dans Monerails. Minimum : 1 000 FCFA.</p></div></div>
        <div class="crypto-margin-period" style="align-items:end">
          <label class="field"><span>Montant à retirer (FCFA)</span><input id="afriProfitAmount" type="number" min="1000" step="1" inputmode="numeric" placeholder="Ex. 10000"></label>
          <button type="button" class="primary" style="max-width:240px" id="afriProfitRequest">Créer la demande</button>
        </div>
        <p class="muted">La demande réserve uniquement des bénéfices disponibles. Le transfert bancaire/Mobile Money exige ensuite une validation explicite.</p>
      </div>
      <div class="section" style="margin-top:16px">
        <div class="sectionhead"><h3>Demandes de retrait</h3></div>
        <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Montant demandé</th><th>Réserve frais</th><th>Frais fournisseur</th><th>Statut</th><th>Action</th></tr></thead><tbody id="afriProfitWithdrawals"><tr><td colspan="6">Chargement…</td></tr></tbody></table></div>
      </div>
      <div class="section" style="margin-top:16px">
        <div class="sectionhead"><h3>Marge réelle par activité</h3><span class="muted">Uniquement les commissions effectivement acquises</span></div>
        <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Activité</th><th>Crédits</th><th>Annulations</th><th>Débits / frais</th><th>Net comptabilisé</th></tr></thead><tbody id="afriProfitBreakdown"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>
        <p class="muted" id="afriProfitDeposits">Les dépôts clients sont des fonds dus aux clients, pas du bénéfice. Leur montant brut, les frais Monerails et le montant crédité au portefeuille sont affichés séparément.</p>
      </div>
      <div class="section" style="margin-top:16px">
        <div class="sectionhead"><h3>Journal des bénéfices</h3><span class="muted">100 dernières écritures</span></div>
        <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Date</th><th>Origine</th><th>Type</th><th>Montant</th><th>Description</th></tr></thead><tbody id="afriProfitLedger"><tr><td colspan="5">Chargement…</td></tr></tbody></table></div>
        <p class="muted">Les marges crypto restent exclues tant que les opérations ne sont pas finalisées et que les frais réellement encaissés ne sont pas établis.</p>
      </div>`;
    panel.append(section);
    const style=document.createElement('style');
    style.textContent='.afri-profit-kpis{margin:16px 0;grid-template-columns:repeat(4,minmax(0,1fr))}.afri-profit-kpis .stat strong{font-size:clamp(16px,2vw,23px)}#afriProfitTreasury .field{min-width:220px;max-width:320px;margin:0}#afriProfitTreasury .crypto-margin-period{display:flex;gap:12px;flex-wrap:wrap}#afriProfitTreasury .admin-table td{vertical-align:middle}#afriProfitTreasury .admin-table button{white-space:nowrap}@media(max-width:760px){.afri-profit-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}';
    document.head.append(style);
    $('afriProfitRefresh')?.addEventListener('click',load);
    $('afriProfitRequest')?.addEventListener('click',requestWithdrawal);
    $('afriProfitWithdrawals')?.addEventListener('click',handleWithdrawalAction);
    load();
  }
  async function invoke(action, extra={}) {
    const db=await getClient();
    const {data,error}=await db.functions.invoke('africard-profit-treasury',{body:{action,...extra}});
    if(error) {
      let payload = data || null;
      try {
        if (!payload && error.context && typeof error.context.json === 'function') payload = await error.context.clone().json();
      } catch {}
      const detail = payload?.error || payload?.message || error.message || 'Erreur du service de trésorerie.';
      throw new Error(detail);
    }
    if(data?.error)throw new Error(data.error);
    return data||{};
  }
  async function load() {
    if(busy)return; busy=true;
    try {
      const d=await invoke('summary');
      const providerLine=$('afriProfitProviders');
      try {
        const db=await getClient();
        const {data:five,error:fiveError}=await db.functions.invoke('africard-virtual-numbers',{body:{action:'provider-health'}});
        if(fiveError) throw fiveError;
        if(five?.connected) providerLine.textContent='Fournisseur de numéros 5SIM : connecté · Solde prépayé fournisseur : '+Number(five.balance||0).toLocaleString('fr-FR',{maximumFractionDigits:2})+' '+(five.currency||'crédits');
        else providerLine.textContent='Fournisseur de numéros 5SIM : '+(five?.key_configured?'clé présente, vérification fournisseur refusée':'clé API FIVESIM_API_KEY non configurée')+'. Ce solde est séparé du solde Monerails.';
      } catch { if(providerLine)providerLine.textContent='Solde prépayé 5SIM non vérifié. Il est indépendant du solde Monerails.'; }
      $('afriProfitAvailable').textContent=xof(d.available_xof);
      $('afriProfitCredits').textContent=xof(Number(d.gross_credits_xof||0)-Number(d.reversals_xof||0));
      $('afriProfitWithdrawn').textContent=xof(d.withdrawn_xof);
      $('afriProfitReserved').textContent=xof(d.reserved_xof);
      const liquidity=$('afriProfitLiquidity');
      if(liquidity) {
        if(d.provider_balance_status==='live') liquidity.textContent='Monerails encaissements XOF : '+xof(d.provider_available_xof)+' · Solde séparé d’émission cartes : '+(Number(d.provider_cards_balance_usd_cents||0)/100).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' USD · Portefeuilles clients : '+xof(d.customer_wallet_liability_xof)+' · Dépôts en cours réservés : '+xof(d.pending_deposit_reserve_xof)+' · Numéros en cours réservés : '+xof(d.pending_number_reserve_xof)+' · Solde libre prudent : '+xof(d.provider_free_after_wallets_xof)+(Number(d.pending_card_orders||0)>0?' · Commandes carte en cours : retraits bloqués.':'');
        else liquidity.textContent='Solde Monerails Live non vérifié : les retraits restent bloqués tant que le solde fournisseur et les engagements clients ne peuvent pas être contrôlés.';
      }
      const names={card_margin:'Émission de cartes',card_funding_margin:'Marge de change sur recharge carte',card_transaction_fee:'Commissions sur paiements carte',virtual_number_margin:'Numéros virtuels (5SIM)',crypto_margin:'Échanges crypto',referral_commission:'Commissions de parrainage',withdrawal_fee:'Frais de reversement',manual_adjustment:'Ajustements'};
      const breakdown=Array.isArray(d.breakdown)?d.breakdown:[];
      $('afriProfitBreakdown').innerHTML=breakdown.length?breakdown.map(r=>'<tr><td>'+esc(names[r.source_type]||r.source_type)+'</td><td>'+esc(xof(r.credits_xof))+'</td><td>'+esc(xof(r.reversals_xof))+'</td><td>'+esc(xof(r.debits_xof))+'</td><td><strong>'+esc(xof(r.net_xof))+'</strong></td></tr>').join(''):'<tr><td colspan="5">Aucune marge confirmée par activité pour le moment.</td></tr>';
      if(d.deposits){const dep=d.deposits;const fp=d.fee_policy||{};const pct=bps=>(Number(bps||0)/100).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' %';$('afriProfitDeposits').textContent='Dépôts Mobile Money confirmés : '+xof(dep.gross_collected_xof)+' · Frais fournisseur Monerails : '+xof(dep.provider_fees_xof)+' · Portefeuilles clients crédités : '+xof(dep.customer_wallet_credits_xof)+' · Dépôts en cours : '+Number(dep.pending_deposit_count||0)+'. Tarifs configurés : dépôt '+pct(fp.deposit_fee_bps)+' · recharge carte '+pct(fp.card_funding_fee_bps)+' · achat carte '+pct(fp.card_purchase_fee_bps)+' · marge de change recharge carte +'+Number(fp.card_funding_spread_xof_per_usd??30).toLocaleString('fr-FR')+' FCFA/USD. Les dépôts et montants crédités aux clients ne sont pas des bénéfices.';}
      const ledger=Array.isArray(d.ledger)?d.ledger:[];
      $('afriProfitLedger').innerHTML=ledger.length?ledger.map(r=>'<tr><td>'+esc(new Date(r.created_at).toLocaleString('fr-FR'))+'</td><td>'+esc((names[r.source_type]||r.source_type))+'</td><td>'+esc(r.entry_type==='credit'?'Crédit':r.entry_type==='reversal'?'Annulation':'Débit')+'</td><td>'+esc(xof(r.amount_xof))+'</td><td>'+esc(r.description)+'</td></tr>').join(''):'<tr><td colspan="5">Aucun bénéfice confirmé pour le moment.</td></tr>';
      const withdrawals=Array.isArray(d.withdrawals)?d.withdrawals:[];
      $('afriProfitWithdrawals').innerHTML=withdrawals.length?withdrawals.map(w=>{
        const action=w.status==='requested'?'<button type="button" class="secondary" data-profit-action="execute" data-id="'+esc(w.id)+'">Valider et transférer</button>':w.status==='processing'?'<button type="button" class="secondary" data-profit-action="sync" data-id="'+esc(w.id)+'">Synchroniser</button>':'—';
        return '<tr><td>'+esc(new Date(w.created_at).toLocaleString('fr-FR'))+'</td><td>'+esc(xof(w.amount_xof))+'</td><td>'+esc(xof(w.fee_reserve_xof))+'</td><td>'+esc(w.provider_fee_xof==null?'—':xof(w.provider_fee_xof))+'</td><td>'+esc(statusLabel(w.status))+'</td><td>'+action+'</td></tr>';
      }).join(''):'<tr><td colspan="6">Aucune demande de retrait.</td></tr>';
      setStatus(Number(d.available_xof||0)>0?'Trésorerie calculée à partir des marges acquises, nettes des remboursements, frais et retraits.':'Aucun bénéfice retirable enregistré pour le moment. Les brouillons et paiements clients ne sont pas comptés.',Number(d.available_xof||0)>0?'success':'notice');
    } catch(error) {
      setStatus('Impossible de charger la trésorerie : '+error.message,'error');
    } finally {busy=false;}
  }
  async function requestWithdrawal() {
    const button=$('afriProfitRequest'); if(button)button.disabled=true;
    try {
      const amount=Number($('afriProfitAmount')?.value);
      if(!Number.isSafeInteger(amount)||amount<1000)throw new Error('Saisissez un montant entier d’au moins 1 000 FCFA.');
      await invoke('request',{amount_xof:amount});
      $('afriProfitAmount').value='';
      setStatus('Demande créée et bénéfices réservés. Pour envoyer l’argent, utilisez ensuite « Valider et transférer ».','success');
      await load();
    } catch(error) {setStatus(error.message,'error');}
    finally {if(button)button.disabled=false;}
  }
  async function handleWithdrawalAction(event) {
    const button=event.target.closest('[data-profit-action]'); if(!button)return;
    const action=button.dataset.profitAction,id=button.dataset.id;
    if(action==='execute'&&!window.confirm('Confirmez-vous le transfert réel de ce montant vers le compte de règlement Monerails enregistré ?'))return;
    button.disabled=true;
    try {
      const result=await invoke(action,{withdrawal_id:id});
      if(result.status==='processing')setStatus('Le reversement est en cours ou sa réponse est incertaine. Le montant reste réservé. Synchronisez son statut avant toute nouvelle action.','notice');
      else if(result.status==='succeeded')setStatus('Reversement confirmé par Monerails. Le montant et les frais ont été comptabilisés.','success');
      else setStatus('Statut du reversement : '+statusLabel(result.status),'notice');
      await load();
    } catch(error) {setStatus(error.message,'error');await load();}
    finally {button.disabled=false;}
  }
  function init() {
    const panel=$('adminPanelMargin');
    if(panel)install();
    document.addEventListener('click',event=>{
      if(event.target.closest('[data-admin-panel="Margin"]'))setTimeout(()=>{install();load();},0);
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();