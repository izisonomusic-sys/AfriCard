const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const window = {};
const document = {
  querySelectorAll: () => [],
  addEventListener: () => {}
};
const source = fs.readFileSync('africard-admin-performance.js', 'utf8');
vm.runInNewContext(source, { window, document, Intl, Date });

const parse = window.AfriAdminDatePicker.parse;
const format = window.AfriAdminDatePicker.format;

assert.equal(parse('01/12/2026'), '2026-12-01');
assert.equal(parse('2026-12-11'), '2026-12-11');
assert.equal(parse('31122026'), '2026-12-31');
assert.equal(parse('29/02/2024'), '2024-02-29');
assert.equal(parse('29/02/2025'), '');
assert.equal(parse('31/06/2026'), '');
assert.equal(parse('31/13/2026'), '');
assert.equal(parse('15/05/2019'), '');
assert.equal(parse('invalid'), '');
assert.equal(format('2026-02-09'), '09/02/2026');

console.log('Admin performance date-picker tests passed.');
