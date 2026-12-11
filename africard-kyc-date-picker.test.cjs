const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const window = {};
const document = {
  querySelectorAll: () => [],
  addEventListener: () => {}
};
const source = fs.readFileSync('africard-kyc-date-picker.js', 'utf8');
vm.runInNewContext(source, { window, document, Intl, Date });

const parse = window.afriKycDateToIso;
const format = window.afriKycFormatDate;

assert.equal(parse('31/12/1999'), '1999-12-31');
assert.equal(parse('05-08-2002'), '2002-08-05');
assert.equal(parse('23011995'), '1995-01-23');
assert.equal(parse('2024-02-29'), '2024-02-29');
assert.equal(parse('29/02/2000'), '2000-02-29');
assert.equal(parse('29/02/1900'), '');
assert.equal(parse('31/04/2025'), '');
assert.equal(parse('not-a-date'), '');
assert.equal(format('2026-06-05'), '05/06/2026');

console.log('KYC date parser tests passed.');
