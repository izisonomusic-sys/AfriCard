/* AfriCard exchange/KYC/dashboard UI refresh v67.
   Keeps Yellow Card live asset/channel catalog and server-side quote validation unchanged. */
(() => {
  'use strict';

  const style = document.createElement('style');
  style.id = 'africard-exchange-ui-v67';
  style.textContent = `
    #exchangePage .exchange-panel-heading {
      display:grid!important;
      grid-template-columns:minmax(0,1fr) auto;
      align-items:center!important;
      gap:8px 12px!important;
      margin-bottom:12px!important;
    }
    #exchangePage .exchange-panel-heading h3,
    #exchangePage .exchange-panel-heading .exchange-type-choice { display:none!important; }
    #exchangePage .exchange-panel-heading .exchange-picker-button {
      grid-column:2;grid-row:1;justify-self:end;max-width:58%;min-width:118px;
    }
    #exchangePage .exchange-panel-heading > .field,
    #exchangePage .exchange-panel-heading > .exchange-live-quote {
      grid-column:1;grid-row:1;min-width:0;margin:0!important;
    }
    #exchangePage .exchange-panel-heading > .field span {
      display:block;font-size:10px!important;font-weight:800;letter-spacing:.35px;
      color:#77858b!important;margin-bottom:3px;
    }
    #exchangePage .exchange-panel-heading > .field input {
      width:100%;min-width:0;border:0!important;background:transparent!important;
      padding:0!important;font-size:23px!important;line-height:1.25;
      font-weight:850!important;color:#152f35!important;box-shadow:none!important;
    }
    #exchangePage .exchange-live-quote {
      min-width:0;margin:0!important;padding:0!important;border:0!important;
      background:transparent!important;color:#152f35!important;font-size:22px!important;
      line-height:1.25;font-weight:850!important;overflow-wrap:anywhere;
    }
    #exchangePage .exchange-live-quote::before {
      content:"COÛT ESTIMÉ";display:block;margin-bottom:4px;color:#77858b;
      font-size:10px;line-height:1.3;letter-spacing:.45px;font-weight:800;
    }
    #exchangePage .exchange-live-quote:has(+ .is-loading),
    #exchangePage .exchange-live-quote.is-loading { color:#78878b!important;font-size:12px!important;font-weight:650!important; }
    #exchangePage .exchange-live-quote.is-error,
    #exchangePage .exchange-live-quote[data-afri-error="true"] { color:#b42318!important;font-size:12px!important;font-weight:650!important; }
    #exchangePage .exchange-live-quote[data-afri-error="true"]::before { content:"DEVIS INDISPONIBLE"; }
    #exchangePage .exchange-live-quote[data-afri-loading="true"] { color:#78878b!important;font-size:12px!important;font-weight:650!important; }
    #exchangePage .exchange-live-quote[data-afri-loading="true"]::before { content:"CALCUL DU MONTANT"; }
    #exchangePage .exchange-panel .field:has(#exchangeCountry),
    #exchangePage .exchange-panel .field:has(#exchangeReceiveCountry),
    #exchangePage .exchange-panel .field:has(#exchangeOperator),
    #exchangePage .exchange-panel .field:has(#exchangeReceiveOperator),
    #exchangePage .exchange-panel .field:has(#exchangeBuyAsset),
    #exchangePage .exchange-panel .field:has(#exchangeSellAsset) { display:none!important; }
    #exchangePage .exchange-panel .field:has(#exchangeBuyNetwork),
    #exchangePage .exchange-panel .field:has(#exchangeSellNetwork),
    #exchangePage .exchange-panel .field:has(#exchangeReceiveAddress),
    #exchangePage .exchange-panel .field:has(#exchangeSendAddress),
    #exchangePage .exchange-panel .field:has(#exchangePhone),
    #exchangePage .exchange-panel .field:has(#exchangeReceivePhone),
    #exchangePage .exchange-panel .field:has(#exchangeFiatAmount) { display:block!important; }
    #exchangePage .exchange-panel .exchange-hint { display:none!important; }
    #exchangePage .exchange-picker-button .picker-icon { display:grid;place-items:center;overflow:hidden; }
    #exchangePage .exchange-picker-button .picker-icon img {
      display:block;width:28px;height:28px;max-width:100%;max-height:100%;object-fit:contain;
    }
    #exchangePage .exchange-picker-item .picker-coin img {
      display:block;width:32px;height:32px;max-width:100%;max-height:100%;object-fit:contain;
    }
    #exchangePage .exchange-picker-button .picker-value { overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
    @media(max-width:420px) {
      #exchangePage .exchange-panel-heading { gap:7px!important; }
      #exchangePage .exchange-panel-heading .exchange-picker-button { min-width:104px;max-width:52%;padding:8px 9px;font-size:10px; }
      #exchangePage .exchange-panel-heading > .field input { font-size:19px!important; }
      #exchangePage .exchange-live-quote { font-size:19px!important; }
      #exchangePage .exchange-picker-button .picker-icon img { width:24px;height:24px; }
    }

    #kycPage .reference-kyc-panel label:has(#issuerDocumentCountry) { display:none!important; }
    #kycPage .reference-kyc-panel #issuerCountry + small { display:none!important; }
    #kycPage .reference-kyc-status p:not(#myKycFeedback),
    #kycPage .reference-kyc-step-title p,
    #kycPage .kyc-date-hint { display:none!important; }
    #kycPage .reference-kyc-panel .kyc-wizard-panel > .field:has(#issuerCountry) { margin-bottom:12px; }
    #userShell > .topbar,
    #userShell:not(.home-route) > .topbar {
      display:flex!important;visibility:visible!important;opacity:1!important;
      position:sticky!important;top:0!important;z-index:80!important;
      transform:none!important;pointer-events:auto!important;
    }
    #userShell .dashboard-card-stage.africart-dashboard-banner,
    #userShell #homePage.active .dashboard-card-stage.africart-dashboard-banner {
      display:block!important;visibility:visible!important;opacity:1!important;
      position:relative!important;min-height:190px!important;height:220px!important;
      overflow:hidden!important;background:linear-gradient(120deg,#e9f1ff,#e7f7ef)!important;
      animation:none!important;transition:none!important;transform:none!important;
    }
    #userShell .dashboard-card-stage.africart-dashboard-banner .africart-banner-image {
      display:block!important;visibility:visible!important;opacity:1!important;
      position:absolute!important;inset:0!important;width:100%!important;height:100%!important;
      min-height:190px!important;object-fit:cover!important;animation:none!important;transition:none!important;
    }
    @media(max-width:760px) {
      #userShell .dashboard-card-stage.africart-dashboard-banner { height:190px!important;min-height:190px!important; }
    }

    /* La barre Bonjour / menu / notifications est réservée à l'accueil privé. */
    #userShell.home-route > .topbar {
      display:flex!important;visibility:visible!important;opacity:1!important;
      position:sticky!important;top:0!important;z-index:80!important;
      transform:none!important;pointer-events:auto!important;
    }
    #userShell:not(.home-route) > .topbar {
      display:none!important;visibility:hidden!important;opacity:0!important;
      pointer-events:none!important;
    }
    /* Navigation basse disponible aussi sur Profil et toutes les autres pages. */
    #userShell .bottomnav {
      display:flex!important;visibility:visible!important;opacity:1!important;
      z-index:90!important;pointer-events:auto!important;
    }
    #userShell .profile-redesign { padding-bottom:108px!important; }
    /* Pays en rangée horizontale, puis opérateurs en liste verticale. */
    #exchangePage .exchange-picker-country-list {
      display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;
      gap:8px!important;overflow-x:auto!important;overflow-y:hidden!important;
      white-space:nowrap!important;padding:5px 1px 12px!important;
      -webkit-overflow-scrolling:touch;scrollbar-width:thin;
    }
    #exchangePage .exchange-picker-country-list .exchange-country-chip {
      display:inline-flex!important;flex:0 0 auto!important;align-items:center!important;
      justify-content:center!important;gap:6px!important;min-width:58px!important;
      min-height:44px!important;padding:7px 10px!important;border-radius:14px!important;
      font-size:12px!important;font-weight:850!important;
    }
    #exchangePage .exchange-picker-country-list .country-flag { font-size:19px!important;line-height:1!important; }
    #exchangePage .exchange-picker-items {
      display:flex!important;flex-direction:column!important;gap:0!important;
      width:100%!important;
    }
    #exchangePage .exchange-picker-items .exchange-picker-item {
      display:flex!important;flex:0 0 auto!important;width:100%!important;
      min-height:58px!important;align-items:center!important;
    }
    #exchangePage .exchange-picker-item .picker-coin,
    #exchangePage .exchange-picker-item .picker-logo {
      display:grid!important;place-items:center!important;overflow:hidden!important;
      border-radius:50%!important;background:#f4f7f8!important;
    }
    #exchangePage .exchange-picker-item .picker-coin img,
    #exchangePage .exchange-picker-item .picker-logo img {
      width:32px!important;height:32px!important;max-width:32px!important;
      max-height:32px!important;object-fit:contain!important;
    }
  `;
  document.head.appendChild(style);

  const allowedKycCountries = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');

  const logoFallbacks = {
    Yas:'https://cb2mixx.yas.tg/android-chrome-512x512.png',
    Moov:'https://moov-africa.tg/favicon.ico',
    Flooz:'https://upload.wikimedia.org/wikipedia/commons/a/a8/Moov_Money_Flooz.png',
    Orange:'https://cdn.simpleicons.org/orange/FF7900',
    MTN:'https://cdn.simpleicons.org/mtn/FFCC00',
    Wave:'https://cdn.simpleicons.org/wave/1A70F0',
    Airtel:'https://cdn.simpleicons.org/airtel/E60000',
    Free:'https://cdn.simpleicons.org/free/00AEEF',
    Celtiis:'https://cdn.simpleicons.org/celtiis/00A859',
    Tigo:'https://cdn.simpleicons.org/tigo/0033A0',
    HaloPesa:'https://cdn.simpleicons.org/halopesa/008C44',
    MyZaka:'https://cdn.simpleicons.org/myzaka/00A859',
    TNM:'https://cdn.simpleicons.org/tnm/EC1C24',
    OPay:'https://gstatic.opayweb.com/website-ng/img/opay-logo.684aa98.svg',
    PalmPay:'https://www.palmpay.com/favicon.ico',
    TMoney:'https://cb2mixx.yas.tg/android-chrome-512x512.png',
    Telecel:'https://cdn.simpleicons.org/telecel/ED1C24',
    Djamo:'https://cdn.simpleicons.org/djamo/111111',
    Celtis:'https://cdn.simpleicons.org/celtiis/00A859',
    Celtiis:'https://cdn.simpleicons.org/celtiis/00A859'
  };

  function renderSelectedLogos() {
    const selections = window.__afriExchangeSelections || {};
    ['give','receive'].forEach(side => {
      const selection = selections[side];
      const button = document.querySelector('#exchangePage [data-exchange-picker="' + side + '"]');
      const icon = button?.querySelector('.picker-icon');
      if (!selection || !icon) return;
      const value = button.querySelector('.picker-value');
      const assetMeta = selection.type === 'crypto'
        ? (window.__afriCryptoAssetCatalog || []).find(item => item.code === selection.asset)
        : null;
      if (value) value.textContent = selection.type === 'crypto'
        ? ((assetMeta?.name || selection.asset) + ' (' + selection.asset + ')')
        : (selection.label || selection.providerName || 'Mobile Money');
      let src = String(selection.logoUrl || '');
      let alt = selection.label || 'Moyen sélectionné';
      let fallbackSrc = '';
      if (selection.type === 'crypto') {
        const asset = (window.__afriCryptoAssetCatalog || []).find(item => item.code === selection.asset);
        src = src || String(asset?.logoUrl || '');
        fallbackSrc = 'https://assets.coincap.io/assets/icons/' + String(selection.asset || '').toLowerCase() + '@2x.png';
        alt = 'Logo ' + (selection.asset || 'crypto');
      } else {
        const brand = String(selection.logo || '');
        src = src || logoFallbacks[brand] || '';
        fallbackSrc = logoFallbacks[brand] || '';
        alt = 'Logo officiel ' + (brand || selection.providerName || selection.label || 'Mobile Money');
      }
      if (!src) {
        icon.textContent = selection.type === 'crypto' ? (selection.symbol || selection.asset || '◈') : (selection.logo || '●');
        return;
      }
      let img = icon.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        icon.replaceChildren(img);
      }
      img.alt = alt;
      img.loading = 'eager';
      img.decoding = 'sync';
      if (img.dataset.logoSource !== src) {
        img.dataset.logoSource = src;
        img.onerror = () => {
          if (fallbackSrc && img.dataset.logoSource !== fallbackSrc) {
            img.dataset.logoSource = fallbackSrc;
            img.src = fallbackSrc;
            return;
          }
          img.remove();
          icon.textContent = selection.type === 'crypto' ? (selection.asset || '◈') : (selection.logo || '●');
        };
        img.src = src;
      }
    });
  }


  /* Logos de sélection : secours si un CDN de fournisseur ne répond pas. */
  document.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.closest('#exchangePage')) return;
    const icon = img.closest('.picker-icon,.picker-coin');
    if (!icon) return;
    const selectedButton = img.closest('[data-exchange-picker]');
    const selectedSide = selectedButton?.dataset.exchangePicker;
    const selected = selectedSide ? window.__afriExchangeSelections?.[selectedSide] : null;
    let code = '';
    let fallback = '';
    const cryptoClass = [...icon.classList].find(name => name.startsWith('crypto-logo-'));
    if (cryptoClass) {
      code = cryptoClass.slice('crypto-logo-'.length).toUpperCase();
      fallback = 'https://assets.coincap.io/assets/icons/' + code.toLowerCase() + '@2x.png';
    } else {
      const button = img.closest('[data-exchange-picker]');
      const side = button?.dataset.exchangePicker;
      const selected = side ? window.__afriExchangeSelections?.[side] : null;
      const providerClass = [...icon.classList].find(name => name.startsWith('provider-logo-'));
      const slug = providerClass ? providerClass.slice('provider-logo-'.length) : '';
      const brand = String(selected?.logo || '').toLowerCase();
      const providerFallbacks = {
        yas:'https://cb2mixx.yas.tg/android-chrome-512x512.png',
        moov:'https://moov-africa.tg/favicon.ico',
        moovafrica:'https://moov-africa.tg/favicon.ico',
        flooz:'https://upload.wikimedia.org/wikipedia/commons/a/a8/Moov_Money_Flooz.png',
        orange:'https://cdn.simpleicons.org/orange/FF7900',
        mtn:'https://cdn.simpleicons.org/mtn/FFCC00',
        wave:'https://cdn.simpleicons.org/wave/1A70F0',
        airtel:'https://cdn.simpleicons.org/airtel/E60000',
        free:'https://cdn.simpleicons.org/free/00AEEF',
        celtiis:'https://cdn.simpleicons.org/celtiis/00A859',
        tigo:'https://cdn.simpleicons.org/tigo/0033A0',
        halopesa:'https://cdn.simpleicons.org/halopesa/008C44',
        myzaka:'https://cdn.simpleicons.org/myzaka/00A859',
        tnm:'https://cdn.simpleicons.org/tnm/EC1C24',
        opay:'https://gstatic.opayweb.com/website-ng/img/opay-logo.684aa98.svg',
        palmpay:'https://www.palmpay.com/favicon.ico',
        telecel:'https://cdn.simpleicons.org/telecel/ED1C24',
        djamo:'https://cdn.simpleicons.org/djamo/111111'
      };
      fallback = providerFallbacks[brand] || providerFallbacks[slug] || '';
    }
    if (fallback && !img.dataset.afriFallbackTried && img.src !== fallback) {
      img.dataset.afriFallbackTried = 'yes';
      img.src = fallback;
      return;
    }
    img.remove();
    if (cryptoClass) {
      const asset = (window.__afriCryptoAssetCatalog || []).find(item => String(item.code).toUpperCase() === code);
      icon.textContent = asset?.symbol || code || '◈';
    } else {
      icon.textContent = selected?.logo || icon.textContent || '●';
    }
  }, true);

  function setup() {
    if (!window.__afriExchangePickerReady) return false;
    const page = document.getElementById('exchangePage');
    const shell = page?.querySelector('.exchange-shell');
    if (!shell || shell.dataset.afriUiV67 === 'yes') return true;
    const buyQuote = document.getElementById('exchangeLiveQuoteBuy');
    const sellQuote = document.getElementById('exchangeLiveQuoteSell');
    if (!buyQuote || !sellQuote) return false;
    shell.dataset.afriUiV67 = 'yes';

    const byId = id => document.getElementById(id);
    const giveHeading = shell.querySelector('#exchangeGiveFiat')?.parentElement?.querySelector('.exchange-panel-heading');
    const receiveHeading = shell.querySelector('#exchangeReceiveCrypto')?.parentElement?.querySelector('.exchange-panel-heading');
    const giveButton = giveHeading?.querySelector('[data-exchange-picker="give"]');
    const receiveButton = receiveHeading?.querySelector('[data-exchange-picker="receive"]');

    const cryptoAmountField = byId('exchangeCryptoAmount')?.closest('.field');
    const cryptoAmountInput = byId('exchangeCryptoAmount');
    [['exchangePhone','Numéro'],['exchangeReceivePhone','Numéro'],['exchangeBuyNetwork','Réseau'],['exchangeSellNetwork','Réseau'],['exchangeReceiveAddress','Adresse de réception'],['exchangeSendAddress','Adresse de votre portefeuille source']].forEach(([id,label]) => {
      const field = byId(id)?.closest('label');
      const title = field?.querySelector('span');
      if (title) title.textContent = label;
    });
    if (giveHeading && giveButton && cryptoAmountField && cryptoAmountField.parentElement !== giveHeading) {
      giveHeading.insertBefore(cryptoAmountField, giveButton);
      cryptoAmountField.classList.add('exchange-give-crypto-amount-v65');
    }
    if (receiveHeading && receiveButton) {
      [buyQuote,sellQuote].forEach(box => {
        if (box.parentElement !== receiveHeading) receiveHeading.insertBefore(box, receiveButton);
      });
    }

    function normalizeQuote(box) {
      if (!box) return;
      const text = box.textContent || '';
      if (/^Vous recevrez\s+/i.test(text)) box.textContent = text.replace(/^Vous recevrez\s+/i, '');
      box.dataset.afriError = /montant indisponible|cotation indisponible/i.test(box.textContent || '') ? 'true' : 'false';
      box.dataset.afriLoading = /^calcul du montant/i.test(box.textContent || '') ? 'true' : 'false';
    }
    function syncQuoteVisibility() {
      const mode = window.__afriExchangeDirection || page.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
      const shouldShow = box => {
        const text = (box?.textContent || '').trim();
        return !!text && !/choisissez le pays|choisissez un pays|saisissez le montant/i.test(text);
      };
      if (buyQuote) buyQuote.hidden = mode !== 'buy' || !shouldShow(buyQuote);
      if (sellQuote) sellQuote.hidden = mode !== 'sell' || !shouldShow(sellQuote);
    }
    [buyQuote,sellQuote].forEach(box => {
      new MutationObserver(() => { normalizeQuote(box); syncQuoteVisibility(); }).observe(box,{childList:true,characterData:true,subtree:true});
      normalizeQuote(box);
    });
    syncQuoteVisibility();

    const residence = byId('issuerCountry');
    const documentCountry = byId('issuerDocumentCountry');
    if (residence) {
      const current = residence.value || 'TG';
      const codes = typeof kycIsoCountryCodes !== 'undefined' && Array.isArray(kycIsoCountryCodes) && kycIsoCountryCodes.length ? kycIsoCountryCodes : allowedKycCountries;
      if (codes.length) {
        const display = new Intl.DisplayNames(['fr'],{type:'region'});
        const flag = code => String.fromCodePoint(...code.toUpperCase().split('').map(ch => 127397 + ch.charCodeAt(0)));
        const list = codes.map(code=>({code,name:code==='XK'?'Kosovo':display.of(code)}))
          .filter(x=>x.name&&x.name!==x.code)
          .sort((a,b)=>a.name.localeCompare(b.name,'fr'));
        residence.replaceChildren(new Option('Sélectionner un pays',''));
        list.forEach(x=>residence.add(new Option(flag(x.code)+' '+x.name,x.code)));
        residence.value = list.some(x=>x.code===current) ? current : 'TG';
      }
      const label = residence.closest('label');
      const title = label?.querySelector('span');
      if (title) title.textContent = 'Pays';
      const help = label?.querySelector('small');
      if (help) help.remove();
    }
    const syncHiddenDocumentCountry = () => {
      if (!documentCountry || !residence) return;
      const code = residence.value || 'TG';
      documentCountry.replaceChildren(new Option(code, code));
      documentCountry.value = code;
    };
    if (documentCountry) {
      syncHiddenDocumentCountry();
      const label = documentCountry.closest('label');
      if (label) label.hidden = true;
      residence?.addEventListener('change', syncHiddenDocumentCountry);
    }
    const documentTypeLabel = byId('issuerDocumentType')?.closest('label')?.querySelector('span');
    if (documentTypeLabel) documentTypeLabel.textContent = "Type de pièce d'identité";

    const kycForm = byId('issuerKycForm');
    if (kycForm && !kycForm.dataset.afriCountrySyncV65) {
      kycForm.dataset.afriCountrySyncV65 = 'yes';
      kycForm.addEventListener('submit', () => {
        syncHiddenDocumentCountry();
      }, true);
    }
    const review = byId('issuerKycReview');
    if (review && !review.dataset.afriReviewCleanV65) {
      review.dataset.afriReviewCleanV65 = 'yes';
      const clean = () => review.querySelectorAll('div').forEach(row => {
        const label = row.querySelector('span');
        if (!label) return;
        if (/nationalité/i.test(label.textContent || '')) row.remove();
        else if (/pays de résidence/i.test(label.textContent || '')) label.textContent = 'Pays';
      });
      new MutationObserver(clean).observe(review,{childList:true,subtree:true});
      clean();
    }

    function syncMode() {
      const mode = window.__afriExchangeDirection || page.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
      if (cryptoAmountField) cryptoAmountField.hidden = mode !== 'sell';
      if (cryptoAmountInput) {
        cryptoAmountInput.disabled = mode !== 'sell';
        cryptoAmountInput.required = mode === 'sell';
      }
      syncQuoteVisibility();
    }
    page.querySelectorAll('[data-exchange-mode]').forEach(button => button.addEventListener('click',()=>setTimeout(syncMode,0)));
    document.addEventListener('afri-exchange-selection-changed',renderSelectedLogos);
    renderSelectedLogos();
    window.addEventListener('pageshow',renderSelectedLogos);
    syncMode();

    const banner = document.querySelector('#userShell .africart-dashboard-banner .africart-banner-image');
    if (banner) {
      banner.loading = 'eager';
      banner.fetchPriority = 'high';
      banner.decoding = 'sync';
      banner.style.display = 'block';
      banner.style.visibility = 'visible';
      banner.style.opacity = '1';
    }
    return true;
  }

  function syncExchangeCountryLabels() {
    const names = new Intl.DisplayNames(['fr'], { type: 'region' });
    document.querySelectorAll('#exchangePage .exchange-picker-country-list .exchange-country-chip').forEach(button => {
      const code = String(button.dataset.countryCode || button.title || button.querySelector('span:nth-child(2)')?.textContent || '').trim().toUpperCase();
      button.dataset.countryCode = code;
      if (!/^[A-Z]{2}$/.test(code)) return;
      const label = button.querySelector('span:nth-child(2)');
      if (!label) return;
      const countryName = names.of(code);
      const nextLabel = countryName && countryName !== code ? countryName + ' (' + code + ')' : code;
      if (label.textContent !== nextLabel) label.textContent = nextLabel;
      button.title = countryName && countryName !== code ? countryName + ' (' + code + ')' : code;
    });
    const estimateLabel = document.querySelector('#exchangePage .exchange-receive-quote-label');
    if (estimateLabel && estimateLabel.textContent !== 'Coût estimé') estimateLabel.textContent = 'Coût estimé';
  }

  function observeExchangePickerLabels() {
    syncExchangeCountryLabels();
    if (document.body && !document.body.dataset.afriExchangeLabelObserver) {
      document.body.dataset.afriExchangeLabelObserver = 'yes';
      new MutationObserver(syncExchangeCountryLabels).observe(document.body, { childList: true, subtree: true });
    }
  }

  function boot() {
    if (setup()) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (setup() || attempts >= 160) clearInterval(timer);
    }, 25);
  }
  if (document.readyState === 'complete') setTimeout(boot,0);
  else window.addEventListener('load',()=>setTimeout(boot,0),{once:true});
})();
