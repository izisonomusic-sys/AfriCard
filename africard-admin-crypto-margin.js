(() => {
  const $ = id => document.getElementById(id);
  let client = null;
  let loading = false;
  const xof = value => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(value || 0)) + ' FCFA';
  const pct = bps => (Number(bps || 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';
  const dateInput = (date) => {
    const d = new Date(date); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  };
  function statusLabel(value) {
    return ({completed:'Terminée',succeeded:'Terminée',success:'Terminée',successful:'Terminée',settled:'Réglée',confirmed:'Confirmée',draft:'Brouillon',awaiting_quote:'Devis en attente',quoted:'Devis prêt',awaiting_payment:'Paiement en attente',payment_pending:'Paiement en cours',processing:'En traitement',failed:'Échec',expired:'Expirée',cancelled:'Annulée',canceled:'Annulée',refunded:'Remboursée',reversed:'Annulée'})[String(value||'').toLowerCase()] || value || '—';
  }
  function status(message, kind='notice') {
    const el=$('adminCryptoMarginStatus'); if(!el)return;
    el.textContent=message; el.className='notice '+(kind==='error'?'error':kind==='success'?'success':''); el.classList.remove('hidden');
  }
  async function getClient() {
    if (client) return client;
    client = window.__afriSupabaseClient || await window.__afriSupabaseInitPromise;
    if (!client) throw new Error('Connexion sécurisée indisponible. Reconnectez-vous.');
    return client;
  }
  function setPolicy(policy) {
    $('adminCryptoBuyMargin').value=(Number(policy.buy_margin_bps||0)/100).toFixed(2);
    $('adminCryptoSellMargin').value=(Number(policy.sell_margin_bps||0)/100).toFixed(2);
    $('adminCryptoMinimumFee').value=String(Number(policy.minimum_fee_xof||0));
  }
  async function load() {
    if(loading)return; loading=true;
    const body=$('adminCryptoMarginRows'); if(body)body.innerHTML='<tr><td colspan="7">Chargement des marges crypto…</td></tr>';
    try {
      const db=await getClient();
      const from=$('adminCryptoMarginFrom')?.value, to=$('adminCryptoMarginTo')?.value;
      const pFrom=from?new Date(from+'T00:00:00.000Z').toISOString():null;
      const pTo=to?new Date(new Date(to+'T00:00:00.000Z').getTime()+86400000).toISOString():null;
      const {data,error}=await db.rpc('admin_crypto_margin_summary',{p_from:pFrom,p_to:pTo,p_limit:200});
      if(error)throw error;
      const d=data||{},policy=d.policy||{};
      setPolicy(policy);
      $('adminCryptoEarnedTotal').textContent=xof(d.period_earned_xof);
      $('adminCryptoEarnedBuy').textContent=xof(d.period_buy_earned_xof);
      $('adminCryptoEarnedSell').textContent=xof(d.period_sell_earned_xof);
      $('adminCryptoEstimatedPending').textContent=xof(d.estimated_pending_xof);
      $('adminCryptoLifetimeEarned').textContent=xof(d.lifetime_earned_xof);
      $('adminCryptoCompletedCount').textContent=Number(d.period_completed_count||0).toLocaleString('fr-FR');
      const rows=Array.isArray(d.orders)?d.orders:[];
      body.replaceChildren();
      rows.forEach(order=>{
        const tr=document.createElement('tr');
        const direction=order.direction==='buy_crypto'?'Achat':'Vente';
        const currency=order.direction==='buy_crypto'?'XOF':String(order.output_asset||'XOF').toUpperCase();
        const amount=Number(order.local_amount||0).toLocaleString('fr-FR',{maximumFractionDigits:6})+' '+currency;
        const actual=order.status==='completed'&&order.platform_fee!==null&&order.platform_fee!==undefined?xof(order.platform_fee):'—';
        const estimated=order.estimated_platform_fee_xof!==null&&order.estimated_platform_fee_xof!==undefined?xof(order.estimated_platform_fee_xof):'—';
        [new Date(order.created_at).toLocaleString('fr-FR'),direction,amount,order.provider_name||'Non attribué',actual,estimated,statusLabel(order.status)].forEach(value=>{const td=document.createElement('td');td.textContent=String(value);tr.append(td)});
        body.append(tr);
      });
      if(!rows.length){const tr=document.createElement('tr');const td=document.createElement('td');td.colSpan=7;td.textContent='Aucune opération crypto sur cette période.';tr.append(td);body.append(tr)}
      const notes=[];
      if(Number(d.period_completed_missing_margin_count||0)>0)notes.push(Number(d.period_completed_missing_margin_count)+' opération(s) terminée(s) sans frais de plateforme enregistrés');
      if(Number(d.period_completed_non_xof_count||0)>0)notes.push(Number(d.period_completed_non_xof_count)+' opération(s) hors XOF non incluses dans le total FCFA');
      $('adminCryptoMarginFootnote').textContent=notes.length?notes.join(' · '):'Les brouillons, échecs et opérations non confirmées ne sont jamais comptés comme bénéfices réalisés. Les gains estimés restent distincts des gains confirmés.';
      if(policy.live_pricing_enabled===false)status('Marges enregistrées : achat '+pct(policy.buy_margin_bps)+' · vente '+pct(policy.sell_margin_bps)+' · minimum '+xof(policy.minimum_fee_xof)+'. Le calcul de prix client en direct reste désactivé.', 'notice');
      else status('Tarification serveur active : achat '+pct(policy.buy_margin_bps)+' · vente '+pct(policy.sell_margin_bps)+' · minimum '+xof(policy.minimum_fee_xof)+'. Yellow Card doit confirmer ces frais dans chaque devis ; sinon l’ordre reste verrouillé.', 'success');
    } catch(error) {
      status('Impossible de charger les marges crypto : '+(error.message||error),'error');
      if(body)body.innerHTML='<tr><td colspan="7">Données crypto indisponibles.</td></tr>';
    } finally {loading=false;}
  }
  async function save() {
    const button=$('adminCryptoMarginSave'); if(button) {button.disabled=true;button.textContent='Enregistrement…';}
    try {
      const buy=Number($('adminCryptoBuyMargin').value), sell=Number($('adminCryptoSellMargin').value), minimum=Number($('adminCryptoMinimumFee').value);
      if(!Number.isFinite(buy)||!Number.isFinite(sell)||!Number.isFinite(minimum)||buy<=sell||buy<0||sell<0||buy>50||sell>50||minimum<0||!Number.isInteger(minimum)) throw new Error('La marge achat doit être supérieure à la marge vente. Vérifiez aussi les limites des champs.');
      const db=await getClient();
      const {data,error}=await db.rpc('admin_update_crypto_margin_policy',{p_buy_margin_bps:Math.round(buy*100),p_sell_margin_bps:Math.round(sell*100),p_minimum_fee_xof:Math.round(minimum)});
      if(error)throw error;
      setPolicy(data||{buy_margin_bps:buy*100,sell_margin_bps:sell*100,minimum_fee_xof:minimum});
      status('Barème enregistré : achat '+buy.toLocaleString('fr-FR')+' % · vente '+sell.toLocaleString('fr-FR')+' % · minimum '+xof(minimum)+'. Le serveur appliquera le barème uniquement si le devis Yellow Card confirme la commission exacte ; sinon la transaction reste bloquée.','success');
      await load();
    } catch(error) {status('Enregistrement refusé : '+(error.message||error),'error');}
    finally {if(button){button.disabled=false;button.textContent='Enregistrer les marges';}}
  }
  function init() {
    const now=new Date(),from=new Date(now);from.setDate(from.getDate()-29);
    if($('adminCryptoMarginFrom')&&!$('adminCryptoMarginFrom').value)$('adminCryptoMarginFrom').value=dateInput(from);
    if($('adminCryptoMarginTo')&&!$('adminCryptoMarginTo').value)$('adminCryptoMarginTo').value=dateInput(now);
    $('adminCryptoMarginRefresh')?.addEventListener('click',load);
    $('adminCryptoMarginApply')?.addEventListener('click',load);
    $('adminCryptoMarginSave')?.addEventListener('click',save);
    document.addEventListener('click',event=>{if(event.target.closest('[data-admin-panel="Margin"]'))load();});
    const panel=$('adminPanelMargin');
    if(panel&&!panel.classList.contains('hidden'))load();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();