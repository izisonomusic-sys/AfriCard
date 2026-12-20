/* AfriCart crypto buy/sell validation and provider-backed review flow v2. */
(() => {
'use strict';
const page=document.getElementById('exchangePage'),form=document.getElementById('exchangeForm'),review=document.getElementById('exchangeReviewPage');
if(!page||!form||!review||window.__afriReviewOnlyV2)return;
window.__afriReviewOnlyV2=true;
const $=id=>document.getElementById(id);
const countryNames={TG:'Togo',CI:'Côte d’Ivoire',BJ:'Bénin',BF:'Burkina Faso',SN:'Sénégal',ML:'Mali',NE:'Niger',GH:'Ghana',NG:'Nigeria',GN:'Guinée',GW:'Guinée-Bissau'};
const fmt=(v,d=8)=>{const n=Number(v);return Number.isFinite(n)?n.toLocaleString('fr-FR',{maximumFractionDigits:d}):'—'};
const mode=()=>window.__afriExchangeDirection||document.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode||'buy';
const buy=m=>m==='buy';
const addressInput=m=>$ (buy(m)?'exchangeReceiveAddress':'exchangeSendAddress');
const asset=m=>$(buy(m)?'exchangeBuyAsset':'exchangeSellAsset')?.value||'';
const networkSelect=m=>$(buy(m)?'exchangeBuyNetwork':'exchangeSellNetwork');
const networkLabel=m=>networkSelect(m)?.selectedOptions?.[0]?.textContent?.trim()||networkSelect(m)?.value||'';
const networkKind=(coin,network)=>{
 const n=(String(network||'')+' '+String(coin||'')).toLowerCase().replace(/[_-]/g,' ');
 if(/\b(bep ?20|bsc|bnb|erc ?20|ethereum|eth|polygon|matic|arbitrum|optimism|base|avalanche|avax)\b/.test(n))return 'evm';
 if(/\b(trc ?20|tron|trx)\b/.test(n))return 'tron';
 if(/\b(bitcoin|btc)\b/.test(n))return 'bitcoin';
 if(/\b(solana|sol)\b/.test(n))return 'solana';
 if(/\b(xrp|ripple)\b/.test(n))return 'xrp';
 if(/\b(litecoin|ltc)\b/.test(n))return 'litecoin';
 if(/\b(dogecoin|doge)\b/.test(n))return 'dogecoin';
 if(/\b(ton|toncoin|the open network)\b/.test(n))return 'ton';
 return 'unknown';
};
const validAddress=(coin,network,value)=>{
 const a=String(value||'').trim();if(!a||/\s/.test(a))return false;
 switch(networkKind(coin,network)){
 case 'evm':return /^0x[a-fA-F0-9]{40}$/.test(a);
 case 'tron':return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);
 case 'bitcoin':return /^bc1[ac-hj-np-z02-9]{11,71}$/i.test(a)||/^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(a);
 case 'solana':return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
 case 'xrp':return /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(a);
 case 'litecoin':return /^ltc1[ac-hj-np-z02-9]{11,71}$/i.test(a)||/^[LM3][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(a);
 case 'dogecoin':return /^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{24,33}$/.test(a);
 case 'ton':return /^(EQ|UQ|0Q)[A-Za-z0-9_-]{44,46}$/.test(a);
 default:return false;
 }
};
const ensureFeedback=()=>{
 ['exchangeReceiveAddress','exchangeSendAddress'].forEach(id=>{
 const input=$(id),field=input?.closest('.field');if(!input||!field)return;
 if(!field.querySelector('.afri-address-feedback')){
 const note=document.createElement('small');note.className='afri-address-feedback';note.setAttribute('aria-live','polite');input.insertAdjacentElement('afterend',note);
 }
 });
};
const validate=m=>{
 const input=addressInput(m);if(!input)return false;
 const value=input.value.trim(),coin=asset(m),network=networkLabel(m),kind=networkKind(coin,network),valid=validAddress(coin,network,value);
 const field=input.closest('.field'),note=field?.querySelector('.afri-address-feedback');
 input.classList.toggle('afri-address-valid',!!value&&valid);
 input.classList.toggle('afri-address-invalid',!!value&&!valid);
 input.setAttribute('aria-invalid',value&&!valid?'true':'false');
 if(note){
 note.textContent=!value?'Saisissez votre adresse de portefeuille.':kind==='unknown'?'Réseau non reconnu pour une validation automatique.':valid?'Format d’adresse valide pour ce réseau.':'Format d’adresse incorrect pour ce réseau.';
 note.classList.toggle('is-valid',!!value&&valid);note.classList.toggle('is-invalid',!!value&&!valid);
 }
 return !!value&&valid;
};
window.__afriValidateExchangeAddress=m=>validate(m||mode());
const selection=m=>window.__afriExchangeSelections?.[buy(m)?'give':'receive'];
const amount=m=>Number($(buy(m)?'exchangeFiatAmount':'exchangeCryptoAmount')?.value||0);
const phone=m=>($(buy(m)?'exchangePhone':'exchangeReceivePhone')?.value||'').trim();
const fieldsValid=m=>{
 const s=selection(m),a=asset(m),n=networkSelect(m)?.value||'',v=amount(m);
 return !!s?.channelId&&!!s?.networkId&&!!a&&!!n&&Number.isFinite(v)&&v>0&&/^\+[1-9]\d{7,14}$/.test(phone(m))&&validate(m);
};
const updateButton=()=>{
 const m=mode(),button=$('exchangeContinue');if(!button||!['buy','sell'].includes(m))return;
 ensureFeedback();button.disabled=!fieldsValid(m);button.textContent=buy(m)?"Confirmer l'achat":"Confirmer la vente";validate(m);
};
const addRow=(host,label,value,id)=>{
 const el=document.createElement('div');el.className='exchange-summary-row';if(id)el.id=id;
 const l=document.createElement('span');l.textContent=label;
 const v=document.createElement('strong');v.textContent=value||'—';el.append(l,v);host.appendChild(el);return v;
};
const quote=()=>{const q=window.__afriExchangeLiveQuote;return q?.valid===true&&Date.now()<Number(q.expiresAt||0)?q:null};
const updateQuoteSummary=()=>{
 const m=mode();if(!['buy','sell'].includes(m))return;
 const q=quote(),out=$('afriReviewQuoteValue'),fee=$('afriReviewFeeValue'),note=$('exchangeQuoteSummary');if(!out||!fee||!note)return;
 if(q){out.textContent=fmt(q.amountOut,8)+' '+String(q.asset||asset(m));fee.textContent='Inclus dans la cotation du fournisseur';note.hidden=false;note.textContent='Cotation sécurisée reçue de Yellow Card. Elle est temporaire et sera revalidée avant toute opération.';}
 else{out.textContent='En attente de la cotation API';fee.textContent='À confirmer par le fournisseur';note.hidden=false;note.textContent='Le montant net et les frais exacts s’afficheront dès que l’API Yellow Card sera configurée et renverra une cotation valide. Aucun taux fictif n’est utilisé.';}
};
const showReview=m=>{
 const b=buy(m),s=window.__afriExchangeSelections||{},give=s.give,receive=s.receive;
 const value=amount(m),tel=phone(m),address=addressInput(m)?.value?.trim()||'',country=b?(give?.country||''):(receive?.country||'');
 const operator=b?(give?.providerName||give?.label||''):(receive?.providerName||receive?.label||'');
 const coin=asset(m),net=networkLabel(m),q=quote();
 if(!give||!receive||!(Number.isFinite(value)&&value>0)||!(/^\+[1-9]\d{7,14}$/.test(tel))||!validate(m)){
 const status=$('exchangeStatus');if(status){status.textContent='Vérifiez les sélections, le montant, le numéro international et le format de votre adresse crypto.';status.className='notice error';status.classList.remove('hidden');}
 updateButton();return false;
 }
 const host=$('exchangeReviewRows');if(!host)return false;host.replaceChildren();
 addRow(host,'Opération',b?'Achat de cryptomonnaie':'Vente de cryptomonnaie');
 addRow(host,b?'Vous payez':'Vous donnez',b?fmt(value,0)+' XOF':fmt(value)+' '+coin);
 addRow(host,b?'Moyen de paiement':'Cryptomonnaie envoyée',b?(operator+' · '+(countryNames[country]||country)):(coin+' · '+net));
 addRow(host,b?'Vous recevez':'Moyen de réception',b?(coin+' · '+net):(operator+' · '+(countryNames[country]||country)));
 addRow(host,'Numéro Mobile Money',tel);
 addRow(host,b?'Adresse de réception':'Adresse du portefeuille source',address);
 const feeValue=addRow(host,'Frais prestataire',q?'Inclus dans la cotation sécurisée':'En attente de la cotation API','afriReviewFeeRow');feeValue.id='afriReviewFeeValue';
 const quoteValue=addRow(host,'Montant net estimé',q?fmt(q.amountOut,8)+' '+String(q.asset||coin):'En attente de la cotation API','afriReviewQuoteRow');quoteValue.id='afriReviewQuoteValue';
 const notice=$('exchangeProviderNotice');if(notice)notice.textContent='Récapitulatif uniquement. Aucun paiement Mobile Money, transfert crypto ni ordre fournisseur ne sera lancé ici. La création de commande restera verrouillée jusqu’à la configuration et l’activation autorisée de l’API.';
 const pay=$('exchangePayButton');if(pay){pay.disabled=false;pay.textContent='Finaliser la transaction';pay.onclick=null;}
 const status=$('exchangePayStatus');if(status){status.textContent='Récapitulatif prêt. En mode test, le parcours s’arrête ici : l’API fournisseur n’est pas connectée et aucune transaction réelle ne sera envoyée.';status.className='notice';status.classList.remove('hidden');}
 updateQuoteSummary();if(typeof window.navigate==='function')window.navigate('exchangeReview');return true;
};
ensureFeedback();
form.addEventListener('submit',event=>{event.preventDefault();event.stopImmediatePropagation();const m=mode();if(m==='buy'||m==='sell')showReview(m);},true);
['exchangeReceiveAddress','exchangeSendAddress','exchangeBuyAsset','exchangeSellAsset','exchangeBuyNetwork','exchangeSellNetwork','exchangeFiatAmount','exchangeCryptoAmount','exchangePhone','exchangeReceivePhone'].forEach(id=>{const el=$(id);if(el){el.addEventListener('input',updateButton);el.addEventListener('change',updateButton);}});
document.addEventListener('afri-exchange-selection-changed',()=>{ensureFeedback();updateButton();});
document.querySelectorAll('[data-exchange-mode]').forEach(b=>b.addEventListener('click',()=>setTimeout(updateButton,0)));
window.addEventListener('afri-exchange-quote-updated',updateQuoteSummary);
const finalizeTestButton=$('exchangePayButton');
if(finalizeTestButton)finalizeTestButton.addEventListener('click',event=>{
 event.preventDefault();event.stopImmediatePropagation();
 const status=$('exchangePayStatus');
 if(status){status.textContent='Test terminé : la récapitulation est prête. L’API fournisseur n’est pas connectée ; aucun paiement Mobile Money, ordre crypto ou transfert réel n’a été lancé.';status.className='notice';status.classList.remove('hidden');}
});
window.addEventListener('pageshow',updateButton);
const back=$('exchangeBack');if(back)back.addEventListener('click',()=>setTimeout(updateButton,0));
const style=document.createElement('style');style.id='africart-exchange-address-validation-v2';
style.textContent='#exchangePage .field input.afri-address-valid{border:1.5px solid #159653!important;box-shadow:0 0 0 3px rgba(21,150,83,.12)!important;outline:0!important}#exchangePage .field input.afri-address-invalid{border:1.5px solid #dc3545!important;box-shadow:0 0 0 3px rgba(220,53,69,.12)!important;outline:0!important}#exchangePage .afri-address-feedback{display:block;margin-top:5px;font-size:11px;font-weight:700;color:#68777b}#exchangePage .afri-address-feedback.is-valid{color:#16834b}#exchangePage .afri-address-feedback.is-invalid{color:#c62828}';
document.head.appendChild(style);updateButton();window.addEventListener('load',()=>{ensureFeedback();updateButton();},{once:true});
})();