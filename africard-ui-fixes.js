(()=>{'use strict';
const codes=("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW").split(' ');
const byId=id=>document.getElementById(id);
const flag=code=>String.fromCodePoint(...String(code).toUpperCase().split('').map(ch=>127397+ch.charCodeAt(0)));
function populateKycCountries(){
 const residence=byId('issuerCountry'),documentCountry=byId('issuerDocumentCountry');
 if(!residence||!documentCountry||residence.dataset.afriWorldCountries==='true')return;
 const names=new Intl.DisplayNames(['fr'],{type:'region'}),sanctioned=new Set(['CU','IR','KP','SY','RU','BY']);
 const fill=(select,list,placeholder,preferred)=>{
  select.replaceChildren(new Option(placeholder,''));
  list.forEach(code=>{const name=names.of(code);select.add(new Option(flag(code)+' '+(name&&name!==code?name:code)+' ('+code+')',code))});
  select.value=preferred&&list.includes(preferred)?preferred:'';
 };
 const residenceValue=residence.value||'TG';
 const docValue=documentCountry.value&&documentCountry.value!=='TG'?documentCountry.value:'';
 fill(residence,codes.filter(code=>!sanctioned.has(code)),'Sélectionner le pays de résidence',residenceValue);
 fill(documentCountry,codes,'Sélectionner le pays de la pièce d’identité',docValue);
 residence.dataset.afriWorldCountries='true';documentCountry.dataset.afriWorldCountries='true';
}
function appBooted(){return window.__afriAuthBootComplete===true&&!document.documentElement.classList.contains('auth-pending')}
function cleanStaleBootMessage(){
 if(!appBooted())return;
 document.body?.removeAttribute('data-afri-boot-status');
 const status=byId('status');
 if(status&&/^(La session n’a pas pu être restaurée automatiquement|Le démarrage sécurisé a rencontré une erreur technique|Restauration de votre espace sécurisé)/i.test((status.textContent||'').trim())){status.textContent='';status.className='notice hidden'}
}
try{
 let boot=window.__afriAuthBootComplete;
 Object.defineProperty(window,'__afriAuthBootComplete',{configurable:true,get(){return boot},set(value){boot=!!value;if(boot)cleanStaleBootMessage()}});
}catch(_){}
function moveExchangeNotices(){
 const status=byId('exchangeStatus'),notice=byId('exchangeProviderNotice'),payment=byId('exchangePayStatus');
 if(status&&notice&&notice.parentElement!==status.parentElement)status.insertAdjacentElement('afterend',notice);
 if(notice&&payment&&payment.parentElement!==notice.parentElement)notice.insertAdjacentElement('afterend',payment);
}
function retryNumberCatalog(){
 try{if(typeof loadNumberCountries==='function'&&typeof numberCatalogLoaded!=='undefined'&&!numberCatalogLoaded)loadNumberCountries()}catch(_){}
}
function retryNumberServices(){
 try{const country=byId('numberCountry');if(country?.value&&typeof loadNumberServices==='function'&&typeof numberServices!=='undefined'&&!numberServices.length)loadNumberServices()}catch(_){}
}
function init(){
 populateKycCountries();moveExchangeNotices();cleanStaleBootMessage();
 const country=byId('numberCountry'),service=byId('numberService');
 country?.addEventListener('focus',retryNumberCatalog);country?.addEventListener('click',retryNumberCatalog);
 service?.addEventListener('focus',retryNumberServices);service?.addEventListener('click',retryNumberServices);
 const status=byId('status');if(status)new MutationObserver(cleanStaleBootMessage).observe(status,{childList:true,subtree:true,characterData:true});
 new MutationObserver(()=>{populateKycCountries();moveExchangeNotices();cleanStaleBootMessage()}).observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
window.addEventListener('load',()=>{populateKycCountries();moveExchangeNotices();cleanStaleBootMessage()},{once:true});
})();