const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('index.html', 'utf8');
const migration = fs.readFileSync('supabase/migrations/20261211123000_admin_crypto_margin_analytics.sql', 'utf8');
const worker = fs.readFileSync('sw.js', 'utf8');

assert.match(html, /id="adminCryptoMarginSection"/);
assert.match(html, /id="adminCryptoBuyRate"/);
assert.match(html, /id="adminCryptoSellRate"/);
assert.match(html, /id="adminCryptoMinFee"/);
assert.match(html, /id="adminCryptoEarned"/);
assert.match(html, /id="adminCryptoLifetime"/);
assert.match(html, /id="adminCryptoBuyEarned"/);
assert.match(html, /id="adminCryptoSellEarned"/);
assert.match(html, /id="adminCryptoPotential"/);
assert.match(html, /id="adminCryptoMarginRows"/);
assert.match(html, /supabase\.rpc\('admin_crypto_margin_summary'/);
assert.match(html, /r\.status==='completed'/);
assert.match(html, /estimated_platform_fee_xof/);
assert.match(html, /admCryptoMargin/);
assert.match(html, /admBreakdownCrypto/);

assert.match(migration, /buy_margin_bps integer not null default 200/i);
assert.match(migration, /sell_margin_bps integer not null default 150/i);
assert.match(migration, /minimum_fee_xof bigint not null default 200/i);
assert.match(migration, /live_pricing_enabled boolean not null default false/i);
assert.match(migration, /security invoker/i);
assert.match(migration, /alter table public\.crypto_exchange_margin_policy enable row level security/i);
assert.match(migration, /Admins can read crypto margin policy/i);
assert.match(migration, /revoke all on function public\.admin_crypto_margin_summary[\s\S]*from public, anon/i);
assert.match(migration, /grant execute on function public\.admin_crypto_margin_summary[\s\S]*to authenticated/i);
assert.match(migration, /status = 'completed'[\s\S]*local_currency = 'XOF'[\s\S]*platform_fee is not null/i);

assert.match(worker, /africart-shell-v88/);
console.log('Admin crypto margin reporting tests passed.');
