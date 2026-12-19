# AfriCart — Crypto assets and provider readiness

## Existing customer markets

The current crypto exchange country selector in `index.html` contains **16 target markets**:

1. Bénin (BJ) — XOF
2. Burkina Faso (BF) — XOF
3. Cap-Vert (CV) — CVE
4. Côte d’Ivoire (CI) — XOF
5. Gambie (GM) — GMD
6. Ghana (GH) — GHS
7. Guinée (GN) — GNF
8. Guinée-Bissau (GW) — XOF
9. Liberia (LR) — LRD
10. Mauritanie (MR) — MRU
11. Mali (ML) — XOF
12. Niger (NE) — XOF
13. Nigeria (NG) — NGN
14. Sénégal (SN) — XOF
15. Sierra Leone (SL) — SLE
16. Togo (TG) — XOF

This is the **interface target list**, not a statement that every service or every Mobile Money rail is currently active in all 16 countries. The active Yellow Card corridors must be loaded from its production `GET /business/channels` endpoint and filtered by country, currency, channel, and status. Availability can differ for buying and selling.

## Crypto catalogue

All existing choices have been retained. The catalogue now includes additional assets:

- Pi Network (PI)
- PayPal USD (PYUSD)
- Dai (DAI)
- Cosmos (ATOM)
- NEAR (NEAR)
- Sui (SUI)
- Aptos (APT)
- Arbitrum (ARB)
- Optimism (OP)
- Ethereum Classic (ETC)
- Filecoin (FIL)
- Algorand (ALGO)
- Internet Computer (ICP)
- Uniswap (UNI)
- Aave (AAVE)

The selector is a catalogue. It does **not** imply every asset/network is currently routable through Yellow Card or that it can be bought/sold for XOF today. The provider quote and the provider's active asset/network list must approve a route before an operation can be submitted.

## Yellow Card

The function source is configured to target **Production by default** and refuses an explicit Sandbox environment. This prevents the app from silently falling back to test infrastructure.

The existing Yellow Card function still exposes channel, network, and quote lookups. Its order creation/acceptance actions remain locked until the full production settlement flow, webhook state machine, user KYC data, and treasury controls are complete. No real payment should be initiated solely because an asset appears in the selector.

Yellow Card's published digital-asset support page lists USDT, USDC, and PYUSD for send/receive, with specific networks. The live response from the partner account remains authoritative. Yellow Card documents production onboarding requirements including KYB, production API credentials, static IP allowlisting, configured signed webhooks, customer KYC metadata, and pre-funding the partner USD/stablecoin balance before sends.

Useful official references:
- https://docs.yellowcard.engineering/docs/channels-api
- https://docs.yellowcard.engineering/docs/buy-sell-digital-assets
- https://docs.yellowcard.engineering/docs/getting-started-1
- https://docs.yellowcard.engineering/docs/api-glossary
- https://help.yellowcard.io/articles/8827054084-supported-digital-assets-for-send-and-receive-on-your-api-dashboard?lang=en
- https://help.yellowcard.io/articles/8016607239-supported-fiat-receive-send-corridors-by-country

## Pi Network

Pi is included in the visible catalogue as `PI` on **Pi Network Mainnet**. It is not represented as a Yellow Card asset.

A functional Pi payment route requires a separately registered Pi app, the Pi SDK in Pi Browser, and backend use of the Pi Platform API to authenticate users and approve/complete payments. This is distinct from the XOF Mobile Money on/off-ramp. A Pi-to-XOF route must not be enabled until Pi app approval, KYB/compliance checks, and a lawful liquidity/settlement route are in place.

Official references:
- https://developers.minepi.com/docs/build-first-app/GettingStarted
- https://developers.minepi.com/docs/api-reference/Platform

## Quidax

Quidax is not selected for new XOF Mobile Money crypto routes. Its existing Edge Function/webhook and historical records are preserved for audit and reconciliation; they must not be deleted as part of the provider transition.

## Safety boundary

Until production credentials and onboarding are confirmed, the frontend must keep orders in draft/review and must not debit a user's wallet, request Mobile Money payment, or mark a crypto transfer successful. Only authenticated provider events and provider-side verification may settle an order.


## Direct-settlement webhook rules

- A **buy** is not complete at `RECEIVE.COMPLETE`: that event confirms local fiat receipt only. The order remains processing until the crypto payout/settlement completion event is authenticated.
- A **sell** is not complete when the incoming crypto is merely received. It remains processing until the local-currency payout reaches `SEND.COMPLETE` (or the documented legacy equivalent).
- The handler recognizes current v2 event families (`RECEIVE.*`, `SEND.*`, `CRYPTO_SEND.*`) and selected legacy settlement events during migration. Unknown completion events are not treated as proof of settlement.
- Terminal order statuses are protected from late, stale events that would otherwise downgrade a completed or failed order.

## Yellow Card transaction API contract (preparation)

The intended live integration uses the current direct-settlement endpoints, not the deprecated collections/payments endpoints:

- **Buy XOF → crypto:** quote with `transactionType: "Buy"`, then `POST /business/receive` with `recipient` KYC, a `source` Mobile Money payer account, the live receive `channelId`, a unique `sequenceId`, `localAmount`, `currency`, `country`, `customerType: "retail"`, stable `customerUID`, `forceAccept: true`, `directSettlement: true`, and `settlementInfo` containing the user's crypto wallet address, coin and network.
- **Sell crypto → XOF:** quote with `transactionType: "Sell"`, then `POST /business/send` with `sender` KYC, a `destination` Mobile Money account (name, international phone, `accountType: "momo"`, live `networkId`), live send `channelId`, unique `sequenceId`, `localAmount`, `currency`, `country`, `reason: "other"`, `customerType: "retail"`, stable `customerUID`, `forceAccept: true`, `directSettlement: true`, and `settlementInfo` with the coin, network and crypto amount.
- For both directions, the channel and network identifiers must be fetched from the merchant's account and filtered by country, currency, direction, type and active status. Do not use example IDs from public documentation.
- KYC is required on every send/receive. The customer data must be collected with explicit consent and stored separately from the Monerails cardholder record; Monerails approval alone is not proof that Yellow Card's KYC payload is complete. Nigeria has extra BVN requirements.
- Use a stable `customerUID` and a unique `sequenceId` per order. Do not retry a create call with a new sequence ID after an ambiguous provider response; reconcile by the original sequence ID first.

The live receive/send actions are not exposed to the user interface yet. They remain server-side work behind the disabled transaction flag. The frontend draft button still does not trigger a provider payment.

## Secure KYC vault and gated server actions

The preparation branch adds an isolated `yellowcard_customer_kyc` table. The full Yellow Card customer payload is encrypted with AES-256-GCM before it is stored; RLS is enabled and only `service_role` has table privileges. The existing Monerails cardholder data is deliberately not reused because it does not retain all fields Yellow Card requires, and the user must explicitly consent to sending their KYC data to Yellow Card.

The Edge Function now includes these server actions:

- `save-kyc`: validates the user-entered data and explicit consent, encrypts it, and stores it in the provider-only table. This action is separately gated.
- `create-order`: validates the user's own draft, decrypts KYC server-side, checks that the selected channel and network are active for the requested direction, obtains a fresh quote, then submits the direct-settlement receive or send request with a stable `customerUID` and `AFRICARD-{order UUID}` sequence ID.
- `accept-order`: only accepts a provider request that is still waiting for merchant approval. Direct-settlement requests are submitted with `forceAccept: true` by default.
- A provider timeout or ambiguous result leaves the original order locked in processing with `submission_unknown`; the same draft cannot be resubmitted and create a duplicate payment.

### Supabase secrets required when the account is ready

- `YELLOWCARD_API_KEY`: Yellow Card Production API key.
- `YELLOWCARD_SECRET_KEY`: matching Production secret.
- `YELLOWCARD_ENVIRONMENT=production`.
- `YELLOWCARD_BASE_URL=https://api.yellowcard.io` (optional; Production is the fixed default).
- `YELLOWCARD_KYC_ENCRYPTION_KEY`: separate base64-encoded 32-byte random key for AES-256-GCM at-rest KYC encryption. Do not reuse the Yellow Card API secret.
- `YELLOWCARD_KYC_COLLECTION_ENABLED=true`: only after the customer-facing consent and KYC screen is ready.
- `YELLOWCARD_REDIRECT_URL`: valid HTTPS return URL when the selected receive channel requires hosted checkout (Côte d’Ivoire is currently documented as requiring this for receives).
- `YELLOWCARD_TRANSACTIONS_ENABLED` must remain `false` until production channels, fee/limit behaviour, webhooks, customer UX, reconciliation, funding and controlled end-to-end approval are verified.

### Remaining integration work before launch

The function and schema preparation do not yet connect the public exchange screen to `save-kyc`, `channels`, `networks`, `quote` and `create-order`. The exchange screen currently continues to save drafts only. The migration in this branch must be applied to the AfriCard Supabase project before deploying the updated Edge Function. The final UI must present Yellow Card's live payment instructions for buys and the returned deposit address/tag/expiry for sells, and it must refresh order status from the backend. Do not activate either flag just to test that screen.


## Parcours KYC unique AfriCard — Monerails + Yellow Card

AfriCard now uses one customer-facing KYC form and two provider-specific decisions:

1. On submission, the same identity metadata is encrypted and saved in `yellowcard_customer_kyc` through Supabase Vault (AES-256-GCM). The encryption key is generated once and remains inside Vault; only the service-role Edge Function can retrieve it through the restricted `africard_get_yellowcard_kyc_key()` RPC.
2. The same form submission sends the identity fields and document images directly to Monerails. Monerails reviews the cardholder and returns its independent status through `cardholder.kyc_updated`.
3. Yellow Card does not provide a standalone customer KYC-approval request in this API flow. Its API requires the customer's KYC metadata on each receive/send transaction; hard-copy documents are requested only in specific official cases. AfriCard therefore stores the same metadata securely once and automatically attaches it to the customer's first and subsequent Yellow Card orders after the Production route is enabled. Yellow Card's own screening status is tracked separately.
4. `user_provider_kyc` is readable only by the authenticated owner (SELECT policy); all inserts/updates remain server-side. `profiles.kyc_status` is `verified` only when both provider rows are `verified`. A rejection by either provider is reflected as a global rejection, but card issuance still checks Monerails specifically.
5. A successful Yellow Card direct-settlement order confirms acceptance of the submitted KYC metadata; `PENDING_KYC` moves the crypto status to `in_review`, and a KYC-specific rejection is recorded separately from an ordinary payment failure.

**Important distinction:** the user completes one form, but the two providers do not share or inherit each other's approval. Monerails can approve the cardholder before Yellow Card performs its own screening; Yellow Card's screening begins when the first eligible transaction is submitted. No synthetic or cross-provider approval is created.

The form's consent explicitly names both providers. The Yellow Card metadata vault stores identity fields only; document images are sent to Monerails and are not duplicated to Yellow Card because the API KYC metadata contract does not require hard copies for every transaction.

The live exchange UI still saves drafts and `YELLOWCARD_TRANSACTIONS_ENABLED` remains false. Do not enable the flag until the KYB approval, Production credentials, channels, settlement webhooks, reconciliation and customer-facing order lifecycle are validated.


## AfriCard server-side margin policy — 19 December 2026

The production policy row is configured with **200 bps (2%) on buys**, **150 bps (1.5%) on sells**, and a **100 XOF minimum**. `live_pricing_enabled` is enabled so the quote endpoint calculates the required margin server-side.

The Yellow Card quote must report a partner fee that matches the expected AfriCard fee (within the server's small rounding tolerance). The create-order path independently rechecks this before submitting an order and stores the verified fee in `platform_fee`. If the provider fee is missing or mismatched, the order is rejected before any transfer or payment is initiated.

This pricing switch does **not** bypass the separate Yellow Card Production/KYB/webhook readiness gate. Keep `YELLOWCARD_TRANSACTIONS_ENABLED` disabled until the provider confirms the Production account, channel availability, settlement webhooks, KYC payload requirements, and treasury funding.


## Affichage compact du devis et contrôle des frais côté serveur — 19 décembre 2026

Le formulaire d'échange affiche le résultat du devis dans la zone inline, dans la crypto sélectionnée pour un achat ou dans la devise locale pour une vente. La page de confirmation demeure volontairement distincte de l'estimation : elle sert à revoir les coordonnées avant toute action.

L'action serveur `quote` doit retourner `quote` et `pricing`. `pricing.partner_fee_configured` n'est vrai que si :
- `live_pricing_enabled` est actif dans `crypto_exchange_margin_policy` ;
- le montant local du devis est exploitable ;
- le `partnerFeeAmountLocal` renvoyé par Yellow Card correspond au barème AfriCard (2 % achat, 1,5 % vente, minimum 100 XOF), avec une tolérance d'arrondi d'un XOF.

Le même contrôle est répété dans `create-order` immédiatement après le devis serveur et avant la réservation / soumission d'ordre. En cas de différence ou de frais absents, l'ordre est refusé et aucun paiement ni transfert n'est initié. Le navigateur ne calcule jamais la marge.

Le verrou `YELLOWCARD_TRANSACTIONS_ENABLED` reste indépendant et doit rester désactivé tant que le KYB, les identifiants Production, les webhooks, la réconciliation et la trésorerie ne sont pas validés.
