/* AfriCart exchange UI v68: reveal fields only after network choice; compact layout; crypto list without country chips. */
(() => {
  'use strict';
  const style = document.createElement('style');
  style.id = 'africard-exchange-ui-v68';
  style.textContent = `
    #exchangePage [hidden],
    #exchangePage .exchange-picker-country-list[hidden] { display:none!important; }

    /* Keep both payment cards clean until the customer chooses a network. */
    #userShell #exchangePage .exchange-panel-heading {
      display:flex!important; flex-direction:row!important; align-items:center!important;
      justify-content:space-between!important; gap:8px!important; margin:0 0 7px!important;
    }
    #userShell #exchangePage .exchange-panel-heading h3 {
      display:block!important; margin:0!important; font-size:11px!important;
      line-height:1.25!important; letter-spacing:.55px!important;
    }
    #userShell #exchangePage .exchange-panel-heading .exchange-type-choice { display:none!important; }

    #userShell #exchangePage #exchangeGiveFiat .field:has(#exchangeFiatAmount),
    #userShell #exchangePage #exchangeGiveFiat .field:has(#exchangePhone),
    #userShell #exchangePage #exchangeGiveCrypto .field:has(#exchangeCryptoAmount),
    #userShell #exchangePage #exchangeGiveCrypto .field:has(#exchangeSendAddress),
    #userShell #exchangePage #exchangeReceiveCrypto .field:has(#exchangeReceiveAddress),
    #userShell #exchangePage #exchangeReceiveFiat .field:has(#exchangeReceivePhone) {
      display:none!important;
    }
    #userShell #exchangePage .exchange-shell.exchange-give-configured #exchangeGiveFiat .field:has(#exchangeFiatAmount),
    #userShell #exchangePage .exchange-shell.exchange-give-configured #exchangeGiveFiat .field:has(#exchangePhone),
    #userShell #exchangePage .exchange-shell.exchange-give-configured #exchangeGiveCrypto .field:has(#exchangeCryptoAmount),
    #userShell #exchangePage .exchange-shell.exchange-give-configured #exchangeGiveCrypto .field:has(#exchangeSendAddress),
    #userShell #exchangePage .exchange-shell.exchange-receive-configured #exchangeReceiveCrypto .field:has(#exchangeReceiveAddress),
    #userShell #exchangePage .exchange-shell.exchange-receive-configured #exchangeReceiveFiat .field:has(#exchangeReceivePhone) {
      display:grid!important; grid-template-columns:minmax(0,1fr)!important; gap:4px!important;
      margin:9px 0 0!important; padding:10px 11px!important;
      border:1px solid #e1e8e6!important; border-radius:13px!important; background:#fafcfb!important;
    }
    #userShell #exchangePage .exchange-panel .field:has(#exchangeFiatAmount)>span,
    #userShell #exchangePage .exchange-panel .field:has(#exchangePhone)>span,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeCryptoAmount)>span,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeSendAddress)>span,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeReceiveAddress)>span,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeReceivePhone)>span {
      display:block!important; margin:0!important; color:#63747a!important;
      font-size:10px!important; line-height:1.3!important; font-weight:800!important;
      letter-spacing:.35px!important;
    }
    #userShell #exchangePage .exchange-panel .field:has(#exchangeFiatAmount) input,
    #userShell #exchangePage .exchange-panel .field:has(#exchangePhone) input,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeCryptoAmount) input,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeSendAddress) input,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeReceiveAddress) input,
    #userShell #exchangePage .exchange-panel .field:has(#exchangeReceivePhone) input {
      width:100%!important; min-width:0!important; min-height:39px!important;
      padding:5px 0!important; border:0!important; border-radius:0!important;
      background:transparent!important; box-shadow:none!important;
      color:#173b42!important; font-size:17px!important; line-height:1.25!important;
      font-weight:750!important;
    }
    #userShell #exchangePage .exchange-panel .field:has(#exchangeFiatAmount) input { font-size:21px!important; }
    #userShell #exchangePage .exchange-panel .exchange-hint { display:none!important; }

    /* The country row belongs to Mobile Money only; crypto selectors have no country filters. */
    #userShell #exchangePage .exchange-picker-country-list[hidden] { display:none!important; }
    #userShell #exchangePage .exchange-picker-country-list:not([hidden]) {
      display:flex!important; flex-direction:row!important; flex-wrap:nowrap!important;
      overflow-x:auto!important; gap:7px!important; padding:4px 0 10px!important;
    }

    /* Smaller, denser crypto rows. */
    #userShell #exchangePage .exchange-picker-items .exchange-picker-item {
      min-height:51px!important; padding:7px 4px!important; gap:10px!important;
    }
    #userShell #exchangePage .exchange-picker-item .picker-coin {
      width:34px!important; height:34px!important; min-width:34px!important;
      flex:0 0 34px!important; border:1px solid #e7ecee!important;
      box-shadow:0 2px 6px rgba(20,45,55,.06)!important;
    }
    #userShell #exchangePage .exchange-picker-item .picker-coin img {
      width:28px!important; height:28px!important; max-width:28px!important;
      max-height:28px!important; object-fit:contain!important;
    }
    #userShell #exchangePage .exchange-picker-item b { font-size:12px!important; line-height:1.2!important; }
    #userShell #exchangePage .exchange-picker-item small { font-size:10px!important; margin-top:2px!important; }

    /* Branded, legible fallback tiles when an operator's external logo cannot load. */
    #userShell #exchangePage .exchange-picker-item .provider-logo {
      display:grid!important; place-items:center!important; overflow:hidden!important;
      border-radius:50%!important; font-size:9px!important; line-height:1!important;
      font-weight:950!important; letter-spacing:-.25px!important;
      border:1px solid rgba(20,45,55,.08)!important;
    }
    #userShell #exchangePage .provider-logo-mtn { background:#ffcc00!important; color:#17202a!important; }
    #userShell #exchangePage .provider-logo-yas { background:#ffdf00!important; color:#153d83!important; }
    #userShell #exchangePage .provider-logo-tmoney { background:#ffdf00!important; color:#153d83!important; }
    #userShell #exchangePage .provider-logo-celtis,
    #userShell #exchangePage .provider-logo-celtiis { background:#e32329!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-orange { background:#f58220!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-moov,
    #userShell #exchangePage .provider-logo-moovafrica,
    #userShell #exchangePage .provider-logo-flooz { background:#1768b2!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-wave { background:#1a70d8!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-djamo { background:#222!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-airtel { background:#e60000!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo-free { background:#00a8e0!important; color:#fff!important; }
    #userShell #exchangePage .provider-logo img { display:block!important; max-width:100%!important; max-height:100%!important; object-fit:contain!important; }
    @media(max-width:420px) {
      #userShell #exchangePage .exchange-panel { padding:11px 12px!important; }
      #userShell #exchangePage .exchange-picker-item { min-height:48px!important; }
    }
  `;
  document.head.appendChild(style);

  function setup() {
    const page = document.getElementById('exchangePage');
    const shell = page?.querySelector('.exchange-shell');
    if (!page || !shell) return false;
    const byId = id => document.getElementById(id);

    /* The sell amount belongs inside the crypto card, never in the panel heading. */
    const sellAmount = byId('exchangeCryptoAmount')?.closest('.field');
    const sellCryptoPanel = byId('exchangeGiveCrypto');
    if (sellAmount && sellCryptoPanel && sellAmount.parentElement !== sellCryptoPanel) {
      sellCryptoPanel.insertBefore(sellAmount, sellCryptoPanel.firstChild);
    }

    const fiatAmountLabel = byId('exchangeFiatAmount')?.closest('.field')?.querySelector('span');
    const fiatAmountInput = byId('exchangeFiatAmount');
    if (fiatAmountLabel) fiatAmountLabel.textContent = 'Montant en XOF';
    if (fiatAmountInput) fiatAmountInput.placeholder = 'Ex. 2 000';
    const cryptoAmountLabel = byId('exchangeCryptoAmount')?.closest('.field')?.querySelector('span');
    const cryptoAmountInput = byId('exchangeCryptoAmount');
    if (cryptoAmountLabel) cryptoAmountLabel.textContent = 'Montant en crypto';
    if (cryptoAmountInput) cryptoAmountInput.placeholder = 'Ex. 0,01';
    const phone = byId('exchangePhone');
    const receivePhone = byId('exchangeReceivePhone');
    if (phone) phone.placeholder = 'Ex. +228 90 00 00 00';
    if (receivePhone) receivePhone.placeholder = 'Ex. +228 90 00 00 00';
    const receiveAddressLabel = byId('exchangeReceiveAddress')?.closest('.field')?.querySelector('span');
    if (receiveAddressLabel) receiveAddressLabel.textContent = 'Adresse de réception';

    const sync = () => {
      const mode = window.__afriExchangeDirection ||
        page.querySelector('[data-exchange-mode].active')?.dataset.exchangeMode || 'buy';
      const selections = window.__afriExchangeSelections || {};
      const giveConfigured = shell.classList.contains('exchange-give-configured');
      const receiveConfigured = shell.classList.contains('exchange-receive-configured');
      const giveCrypto = selections.give?.type === 'crypto' || mode === 'sell';
      const receiveCrypto = selections.receive?.type === 'crypto' || mode === 'buy';
      if (fiatAmountInput) fiatAmountInput.disabled = !(giveConfigured && !giveCrypto);
      if (phone) phone.disabled = !(giveConfigured && !giveCrypto);
      if (cryptoAmountInput) {
        cryptoAmountInput.disabled = !(giveConfigured && giveCrypto);
        cryptoAmountInput.required = giveConfigured && giveCrypto;
      }
      const sendAddress = byId('exchangeSendAddress');
      if (sendAddress) sendAddress.disabled = !(giveConfigured && giveCrypto);
      const receiveAddress = byId('exchangeReceiveAddress');
      if (receiveAddress) receiveAddress.disabled = !(receiveConfigured && receiveCrypto);
      if (receivePhone) receivePhone.disabled = !(receiveConfigured && !receiveCrypto);
    };
    sync();
    if (!shell.dataset.afriV68Bound) {
      shell.dataset.afriV68Bound = 'yes';
      document.addEventListener('afri-exchange-selection-changed', sync);
      page.querySelectorAll('[data-exchange-mode]').forEach(button => button.addEventListener('click', () => setTimeout(sync, 0)));
      new MutationObserver(sync).observe(shell, { attributes:true, attributeFilter:['class'], subtree:true });
    }
    return true;
  }

  function boot() {
    if (setup()) return;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (setup() || attempts > 160) clearInterval(timer);
    }, 50);
  }
  if (document.readyState === 'complete') setTimeout(boot, 0);
  else window.addEventListener('load', () => setTimeout(boot, 0), { once:true });
})();
