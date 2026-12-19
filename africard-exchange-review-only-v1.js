/* AfriCart exchange review-only flow v1: build a clear local review for buy and sell.
   Deliberately stops before provider/API execution. */
(() => {
  'use strict';
  const page = document.getElementById('exchangePage');
  const form = document.getElementById('exchangeForm');
  const review = document.getElementById('exchangeReviewPage');
  if (!page || !form || !review || window.__afriReviewOnlyV1) return;
  window.__afriReviewOnlyV1 = true;
  const $ = id => document.getElementById(id);
  const text = (id, value) => { const el=$(id); if(el) el.textContent=String(value ?? '—'); };
  const fmt = (value, digits=8) => {
    const n=Number(value);
    if(!Number.isFinite(n)) return '—';
    return n.toLocaleString('fr-FR',{maximumFractionDigits:digits});
  };
  const countryNames = {TG:'Togo',CI:'Côte d’Ivoire',BJ:'Bénin',BF:'Burkina Faso',SN:'Sénégal',ML:'Mali',NE:'Niger',GH:'Ghana',NG:'Nigeria',GN:'Guinée',GW:'Guinée-Bissau'};
  const updateButton = () => {
    const mode=window.__afriExchangeDirection || document.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
    if(mode==='convert') return;
    const s=window.__afriExchangeSelections||{};
    const give=s.give, receive=s.receive;
    const amount=mode==='buy'?$('exchangeFiatAmount')?.value:$('exchangeCryptoAmount')?.value;
    const phone=mode==='buy'?$('exchangePhone')?.value:$('exchangeReceivePhone')?.value;
    const address=mode==='buy'?$('exchangeReceiveAddress')?.value:$('exchangeSendAddress')?.value;
    const ready=!!give&&!!receive&&Number(amount)>0&&String(phone||'').trim().length>=8&&String(address||'').trim().length>=12;
    const btn=$('exchangeContinue');
    if(btn){btn.disabled=!ready;btn.textContent=mode==='buy'?"Confirmer l'achat":"Confirmer la vente";}
  };
  const row=(host,label,value)=>{
    const el=document.createElement('div');el.className='exchange-summary-row';
    const l=document.createElement('span');l.textContent=label;
    const v=document.createElement('strong');v.textContent=value||'—';
    el.append(l,v);host.appendChild(el);
  };
  const showReview = mode => {
    const s=window.__afriExchangeSelections||{};
    const give=s.give, receive=s.receive;
    const buy=mode==='buy';
    const amount=buy?$('exchangeFiatAmount')?.value:$('exchangeCryptoAmount')?.value;
    const phone=buy?$('exchangePhone')?.value:$('exchangeReceivePhone')?.value;
    const address=buy?$('exchangeReceiveAddress')?.value:$('exchangeSendAddress')?.value;
    const country=buy?(give?.country||''):(receive?.country||'');
    const operator=buy?(give?.providerName||give?.label||''):(receive?.providerName||receive?.label||'');
    const asset=buy?($('exchangeBuyAsset')?.value||receive?.asset||''):($('exchangeSellAsset')?.value||give?.asset||'');
    const network=buy?($('exchangeBuyNetwork')?.selectedOptions?.[0]?.textContent||receive?.networkName||''):($('exchangeSellNetwork')?.selectedOptions?.[0]?.textContent||give?.networkName||'');
    const phoneValid=/^\\+?[0-9 ()-]{8,22}$/.test(String(phone||'').trim());
    if(!give||!receive||!(Number(amount)>0)||!phoneValid||String(address||'').trim().length<12){
      const status=$('exchangeStatus');
      if(status){status.textContent='Complétez les deux sélections, le montant, le numéro Mobile Money et l’adresse du portefeuille.';status.className='notice error';status.classList.remove('hidden');}
      return false;
    }
    const host=$('exchangeReviewRows');if(!host)return false;host.replaceChildren();
    row(host,'Opération',buy?'Achat de cryptomonnaie':'Vente de cryptomonnaie');
    row(host,buy?'Vous payez':'Vous donnez',buy?fmt(amount,0)+' XOF':fmt(amount)+' '+asset);
    row(host,buy?'Moyen de paiement':'Cryptomonnaie envoyée',buy?(operator+' · '+(countryNames[country]||country)):(asset+' · '+network));
    row(host,buy?'Vous recevez':'Moyen de réception',buy?(asset+' · '+network):(operator+' · '+(countryNames[country]||country)));
    row(host,'Numéro Mobile Money',String(phone).trim());
    row(host,buy?'Adresse de réception':'Adresse du portefeuille source',String(address).trim());
    row(host,'Frais prestataire','Calculés après connexion et activation de l’API');
    row(host,'Montant final reçu','À confirmer avec le devis sécurisé du fournisseur');
    const notice=$('exchangeProviderNotice');
    if(notice) notice.textContent='Récapitulatif préparatoire uniquement. Aucun paiement Mobile Money, transfert crypto, QR code ni adresse de dépôt fournisseur n’est généré à cette étape. Ces éléments seront récupérés du fournisseur après connexion de l’API.';
    const quote=$('exchangeQuoteSummary');if(quote){quote.hidden=false;quote.replaceChildren();const p=document.createElement('p');p.textContent='Les frais et le montant net seront affichés ici dès que le fournisseur retournera un devis réel. Aucun frais n’est estimé ou inventé.';quote.appendChild(p);}
    const pay=$('exchangePayButton');
    if(pay){pay.disabled=true;pay.hidden=false;pay.textContent='API fournisseur à connecter';pay.onclick=null;}
    const status=$('exchangePayStatus');if(status){status.textContent='Votre demande n’a pas encore été envoyée au fournisseur.';status.className='notice';status.classList.remove('hidden');}
    if(typeof window.navigate==='function')window.navigate('exchangeReview');
    return true;
  };
  form.addEventListener('submit', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const mode=window.__afriExchangeDirection || document.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
    if(mode==='buy'||mode==='sell') showReview(mode);
  }, true);
  ['exchangeFiatAmount','exchangeCryptoAmount','exchangePhone','exchangeReceivePhone','exchangeReceiveAddress','exchangeSendAddress'].forEach(id=>$(id)?.addEventListener('input',updateButton));
  document.addEventListener('afri-exchange-selection-changed',updateButton);
  document.querySelectorAll('[data-exchange-mode]').forEach(b=>b.addEventListener('click',()=>setTimeout(updateButton,0)));
  /* Keep operator logos legible if a remote official asset fails: preserve a branded fallback tile. */
  const logoObserver=new MutationObserver(()=>{
    document.querySelectorAll('#exchangePage .exchange-picker-item .provider-logo').forEach(icon=>{
      icon.style.display='grid';icon.style.placeItems='center';icon.style.overflow='hidden';
      const img=icon.querySelector('img');
      if(img){img.style.display='block';img.style.objectFit='contain';img.style.opacity='1';}
    });
  });
  logoObserver.observe(document.body,{childList:true,subtree:true});
  updateButton();
  window.addEventListener('pageshow',updateButton);
})();