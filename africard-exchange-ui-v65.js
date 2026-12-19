/* AfriCart exchange/KYC/dashboard presentation refresh v65.
   UI-only adjustments: provider quote remains server-authoritative; no payment/order logic is replaced. */
(() => {
  'use strict';

  const style = document.createElement('style');
  style.id = 'africart-exchange-ui-v65';
  style.textContent = `
    /* Exchange: one clean amount/asset row; keep country/operator values in the picker state only. */
    #exchangePage .exchange-panel-heading {
      display:grid!important;
      grid-template-columns:minmax(0,1fr) auto;
      align-items:center!important;
      gap:8px 12px!important;
      margin-bottom:12px!important;
    }
    #exchangePage .exchange-panel-heading h3 { display:none!important; }
    #exchangePage .exchange-panel-heading .exchange-picker-button {
      grid-column:2;
      grid-row:1;
      justify-self:end;
      max-width:58%;
      min-width:118px;
    }
    #exchangePage .exchange-panel-heading > .field,
    #exchangePage .exchange-panel-heading > .exchange-inline-quote {
      grid-column:1;
      grid-row:1;
      min-width:0;
      margin:0!important;
    }
    #exchangePage .exchange-panel-heading > .field span {
      display:block;
      font-size:10px!important;
      font-weight:800;
      letter-spacing:.35px;
      color:#77858b!important;
      margin-bottom:3px;
    }
    #exchangePage .exchange-panel-heading > .field input {
      width:100%;
      min-width:0;
      border:0!important;
      background:transparent!important;
      padding:0!important;
      font-size:23px!important;
      line-height:1.25;
      font-weight:850!important;
      color:#152f35!important;
      box-shadow:none!important;
    }
    #exchangePage .exchange-inline-quote {
      min-width:0;
      margin:0!important;
      padding:0!important;
      border:0!important;
      background:transparent!important;
      color:#152f35!important;
      font-size:22px!important;
      line-height:1.25;
      font-weight:850!important;
      overflow-wrap:anywhere;
    }
    #exchangePage .exchange-inline-quote::before {
      content:"MONTANT À RECEVOIR";
      display:block;
      margin-bottom:4px;
      color:#77858b;
      font-size:10px;
      line-height:1.3;
      letter-spacing:.45px;
      font-weight:800;
    }
    #exchangePage .exchange-inline-quote.is-loading {
      color:#78878b!important;
      font-size:12px!important;
      font-weight:650!important;
    }
    #exchangePage .exchange-inline-quote.is-loading::before { content:"CALCUL DU MONTANT"; }
    #exchangePage .exchange-inline-quote.is-error {
      color:#b42318!important;
      font-size:12px!important;
      font-weight:650!important;
    }
    #exchangePage .exchange-inline-quote.is-error::before { content:"DEVIS INDISPONIBLE"; }
    #exchangePage .exchange-panel .field:has(#exchangeCountry),
    #exchangePage .exchange-panel .field:has(#exchangeReceiveCountry),
    #exchangePage .exchange-panel .field:has(#exchangeOperator),
    #exchangePage .exchange-panel .field:has(#exchangeReceiveOperator),
    #exchangePage .exchange-panel .field:has(#exchangeBuyAsset),
    #exchangePage .exchange-panel .field:has(#exchangeSellAsset) {
      display:none!important;
    }
    #exchangePage .exchange-picker-button .picker-icon,
    #exchangePage .exchange-picker-item .picker-coin {
      display:grid;
      place-items:center;
      overflow:hidden;
    }
    #exchangePage .exchange-picker-button .picker-icon img,
    #exchangePage .exchange-picker-item .picker-coin img {
      display:block;
      width:30px;
      height:30px;
      max-width:100%;
      max-height:100%;
      object-fit:contain;
    }
    #exchangePage .exchange-picker-item.is-unavailable { opacity:.62; }
    #exchangePage .exchange-picker-item.is-unavailable .picker-coin { filter:grayscale(.15); }
    @media(max-width:420px) {
      #exchangePage .exchange-panel-heading { gap:7px!important; }
      #exchangePage .exchange-panel-heading .exchange-picker-button {
        min-width:104px;
        max-width:52%;
        padding:8px 9px;
        font-size:10px;
      }
      #exchangePage .exchange-panel-heading > .field input { font-size:19px!important; }
      #exchangePage .exchange-inline-quote { font-size:19px!important; }
      #exchangePage .exchange-picker-button .picker-icon img { width:25px;height:25px; }
    }

    /* KYC: one country selector, then the identity-document type; remove the noisy explanatory copy. */
    #kycPage #issuerDocumentCountry { display:none!important; }
    #kycPage #issuerDocumentCountry { visibility:hidden!important; }
    #kycPage .reference-kyc-panel #issuerCountry + small { display:none!important; }
    #kycPage .reference-kyc-panel #issuerDocumentCountry { display:none!important; }
    #kycPage .reference-kyc-panel label:has(#issuerDocumentCountry) { display:none!important; }
    #kycPage .reference-kyc-panel #issuerCountry { margin-bottom:0; }
    #kycPage .reference-kyc-panel .kyc-wizard-panel > .field:has(#issuerCountry) { margin-bottom:12px; }

    /* Dashboard shell/header and banner: keep the frame present after a refresh. */
    #userShell > .topbar {
      display:flex!important;
      visibility:visible!important;
      opacity:1!important;
      position:sticky!important;
      top:0!important;
      z-index:80!important;
    }
    #userShell .dashboard-card-stage.africart-dashboard-banner {
      display:block!important;
      visibility:visible!important;
      opacity:1!important;
      min-height:190px!important;
      height:220px!important;
      overflow:hidden!important;
      background:#f4f7ff!important;
    }
    #userShell .dashboard-card-stage.africart-dashboard-banner .africart-banner-image {
      display:block!important;
      visibility:visible!important;
      opacity:1!important;
      width:100%!important;
      height:100%!important;
      min-height:190px!important;
      object-fit:cover!important;
    }
    @media(max-width:760px) {
      #userShell .dashboard-card-stage.africart-dashboard-banner { height:190px!important;min-height:190px!important; }
    }
  `;
  document.head.appendChild(style);

  const officialOperatorLogos = {
    Flooz: 'https://upload.wikimedia.org/wikipedia/commons/a/a8/Moov_Money_Flooz.png'
  };

  function installOfficialFloozLogo(root) {
    const scope = root || document;
    scope.querySelectorAll('#exchangePage .exchange-picker-item').forEach(item => {
      if (!/flooz/i.test(item.textContent || '')) return;
      const icon = item.querySelector('.picker-coin');
      if (!icon) return;
      let img = icon.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.alt = 'Logo officiel Flooz — Moov Africa';
        img.loading = 'lazy';
        icon.replaceChildren(img);
      }
      if (img.dataset.afriOfficialLogo !== 'flooz') {
        img.dataset.afriOfficialLogo = 'flooz';
        img.src = officialOperatorLogos.Flooz;
        img.onerror = () => { img.remove(); icon.textContent = 'Flooz'; };
      }
    });
    scope.querySelectorAll('#exchangePage .picker-icon img').forEach(img => {
      if (/flooz/i.test(img.alt || '')) {
        img.src = officialOperatorLogos.Flooz;
        img.onerror = () => { const host=img.parentElement;if(host)host.textContent='Flooz'; };
      }
    });
  }

  function setup() {
    if (!window.__afriExchangePickerReady) return false;
    const page = document.getElementById('exchangePage');
    const shell = page?.querySelector('.exchange-shell');
    if (!shell || shell.dataset.afriUiV65 === 'yes') return true;
    shell.dataset.afriUiV65 = 'yes';

    const byId = id => document.getElementById(id);
    const giveHeading = shell.querySelector('#exchangeGiveFiat')?.parentElement?.querySelector('.exchange-panel-heading');
    const receiveHeading = shell.querySelector('#exchangeReceiveCrypto')?.parentElement?.querySelector('.exchange-panel-heading');
    const giveButton = giveHeading?.querySelector('[data-exchange-picker="give"]');
    const receiveButton = receiveHeading?.querySelector('[data-exchange-picker="receive"]');

    const cryptoAmountField = byId('exchangeCryptoAmount')?.closest('.field');
    if (giveHeading && giveButton && cryptoAmountField && cryptoAmountField.parentElement !== giveHeading) {
      giveHeading.insertBefore(cryptoAmountField, giveButton);
      cryptoAmountField.classList.add('exchange-give-crypto-amount-v65');
    }

    const cryptoQuote = byId('exchangeInlineCryptoQuote');
    const fiatQuote = byId('exchangeInlineFiatQuote');
    if (receiveHeading && receiveButton) {
      [cryptoQuote, fiatQuote].filter(Boolean).forEach(node => {
        if (node.parentElement !== receiveHeading) receiveHeading.insertBefore(node, receiveButton);
      });
    }

    const residence = byId('issuerCountry');
    const documentCountry = byId('issuerDocumentCountry');
    if (residence) {
      const current = residence.value || 'TG';
      const codes = typeof kycIsoCountryCodes !== 'undefined' && Array.isArray(kycIsoCountryCodes)
        ? kycIsoCountryCodes
        : [];
      if (codes.length) {
        const display = new Intl.DisplayNames(['fr'], { type: 'region' });
        const flag = code => String.fromCodePoint(...code.toUpperCase().split('').map(ch => 127397 + ch.charCodeAt(0)));
        const options = codes.map(code => ({ code, name: code === 'XK' ? 'Kosovo' : display.of(code) }))
          .filter(item => item.name && item.name !== item.code)
          .sort((a,b) => a.name.localeCompare(b.name, 'fr'));
        residence.replaceChildren(new Option('Sélectionner un pays', ''));
        options.forEach(item => residence.add(new Option(flag(item.code) + ' ' + item.name, item.code)));
        residence.value = options.some(item => item.code === current) ? current : 'TG';
      }
      const countryLabel = residence.closest('label');
      const labelText = countryLabel?.querySelector('span');
      if (labelText) labelText.textContent = 'Pays';
      const help = countryLabel?.querySelector('small');
      if (help) help.remove();
    }
    if (documentCountry) {
      if (residence && !documentCountry.value) documentCountry.value = residence.value || 'TG';
      const hiddenLabel = documentCountry.closest('label');
      if (hiddenLabel) hiddenLabel.hidden = true;
    }
    const documentType = byId('issuerDocumentType')?.closest('label')?.querySelector('span');
    if (documentType) documentType.textContent = "Type de pièce d'identité";

    const kycForm = byId('issuerKycForm');
    if (kycForm && !kycForm.dataset.afriCountrySyncV65) {
      kycForm.dataset.afriCountrySyncV65 = 'yes';
      kycForm.addEventListener('submit', () => {
        if (residence && documentCountry) documentCountry.value = residence.value || 'TG';
      }, true);
    }
    const review = byId('issuerKycReview');
    if (review && !review.dataset.afriReviewCleanV65) {
      review.dataset.afriReviewCleanV65 = 'yes';
      const cleanReview = () => {
        review.querySelectorAll('div').forEach(row => {
          const label = row.querySelector('span');
          if (label && /nationalité|pays de résidence/i.test(label.textContent || '')) {
            if (/nationalité/i.test(label.textContent || '')) row.remove();
            else label.textContent = 'Pays';
          }
        });
      };
      new MutationObserver(cleanReview).observe(review, { childList:true, subtree:true });
      cleanReview();
    }

    const cryptoAmountInput = byId('exchangeCryptoAmount');
    const phoneInputs = [byId('exchangePhone'), byId('exchangeReceivePhone')].filter(Boolean);
    const modeButtons = [...page.querySelectorAll('[data-exchange-mode]')];
    function syncMode() {
      const mode = page.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
      if (cryptoAmountField) cryptoAmountField.hidden = mode !== 'sell';
      if (cryptoQuote) cryptoQuote.hidden = mode !== 'buy' || !cryptoQuote.textContent.trim();
      if (fiatQuote) fiatQuote.hidden = mode !== 'sell' || !fiatQuote.textContent.trim();
      if (cryptoAmountInput) {
        const label = cryptoAmountField?.querySelector('span');
        if (label) label.textContent = 'Montant crypto à vendre';
      }
    }
    modeButtons.forEach(button => button.addEventListener('click', () => setTimeout(syncMode, 0)));
    phoneInputs.forEach(input => input.addEventListener('input', () => {
      const mode = page.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
      if (mode === 'sell' && byId('exchangeReceivePhone') === input && fiatQuote) fiatQuote.hidden = false;
    }));
    syncMode();

    const banner = document.querySelector('#userShell .africart-dashboard-banner .africart-banner-image');
    if (banner) {
      banner.loading = 'eager';
      banner.fetchPriority = 'high';
      banner.decoding = 'async';
      if (banner.complete && banner.naturalWidth > 0) banner.classList.add('afri-banner-ready-v65');
      else banner.addEventListener('load', () => banner.classList.add('afri-banner-ready-v65'), { once:true });
    }

    installOfficialFloozLogo(document);
    const logoObserver = new MutationObserver(() => installOfficialFloozLogo(document));
    logoObserver.observe(page, { childList:true, subtree:true });
    return true;
  }

  function boot() {
    if (setup()) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (setup() || attempts >= 120) clearInterval(timer);
    }, 25);
  }

  if (document.readyState === 'complete') setTimeout(boot, 0);
  else window.addEventListener('load', () => setTimeout(boot, 0), { once:true });
})();
