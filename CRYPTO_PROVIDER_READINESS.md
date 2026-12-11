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
