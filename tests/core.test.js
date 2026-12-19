/* Uji fungsi murni di js/core.js. Jalankan: node tests/core.test.js */
'use strict';
const assert = require('assert');
const C = require('../js/core.js');

let n = 0;
const t = (name, fn) => { try { fn(); n++; console.log('  ok  ' + name); } catch (e) { console.error('  GAGAL  ' + name + '\n   ' + e.message); process.exitCode = 1; } };
const milk = { sku: 30009, uBase: 2000, ctn: 20000, g: 40000, d: 30000, minU: 6 };

t('fmtN memakai format Indonesia', () => { assert.equal(C.fmtN(1234567.891, 2), '1.234.567,89'); assert.equal(C.fmtN(0.5), '0,5'); assert.equal(C.fmtN(-3), '-3'); assert.equal(C.fmtN(2, 3), '2'); });
t('esc mencegah injeksi HTML', () => { assert.equal(C.esc('<img onerror="x">'), '&lt;img onerror=&quot;x&quot;&gt;'); });
t('gudCtn membulatkan ke karton utuh', () => { assert.equal(C.gudCtn(milk), 2); assert.equal(C.gudCtn({ g: 19999, ctn: 20000 }), 0); assert.equal(C.gudCtn({ g: 59999.9999999, ctn: 20000 }), 3); });
t('status stok', () => {
  assert.equal(C.status({ g: 0, d: 0, uBase: 2000, minU: 6 }), 'habis');
  assert.equal(C.status({ g: 0, d: 12000, uBase: 2000, minU: 6 }), 'menipis');
  assert.equal(C.status(milk), 'aman');
});
t('SO terbuka: hanya yang masih punya sisa, urut tanggal', () => {
  const S = { so: [{ no: 'B', date: '2026-12-19', lines: [{ sisa: 1 }] }, { no: 'A', date: '2026-12-17', lines: [{ sisa: 2 }, { sisa: 0 }] }, { no: 'C', date: '2026-12-10', lines: [{ sisa: 0 }] }] };
  assert.deepEqual(C.openSOs(S).map(s => s.no), ['A', 'B']);
  assert.equal(C.openLines(S.so[1]).length, 1);
});
t('klasifikasi opname dapur: cocok, wajar, selisih', () => {
  assert.equal(C.classify(milk, 'dapur', 30000, 30000, 1).kind, 'Cocok');
  assert.equal(C.classify(milk, 'dapur', 30000, 29000, 1).kind, 'Wajar');
  assert.equal(C.classify(milk, 'dapur', 30000, 28000, 1).kind, 'Wajar');
  assert.equal(C.classify(milk, 'dapur', 30000, 27999, 1).kind, 'Selisih');
  assert.equal(C.classify(milk, 'dapur', 30000, 32000, 1).kind, 'Wajar');
  assert.equal(C.classify(milk, 'dapur', 30000, 24000, 2).kind, 'Selisih');
  assert.equal(C.classify(milk, 'dapur', 30000, 26000, 2).kind, 'Wajar');
});
t('klasifikasi opname gudang: semua selisih wajib alasan', () => { assert.equal(C.classify(milk, 'gudang', 40000, 20000, 1).kind, 'Selisih'); assert.equal(C.classify(milk, 'gudang', 40000, 40000, 1).kind, 'Cocok'); });
t('parseQty menerima koma dan menolak negatif', () => { assert.equal(C.parseQty('1,5'), 1.5); assert.equal(C.parseQty(''), undefined); assert.equal(C.parseQty('abc'), 0); assert.equal(C.parseQty('-4'), 0); });
t('clamp: mulai dari satu langkah, tidak negatif, tidak lewat batas', () => {
  assert.equal(C.clamp(undefined, 1, 5), 1); assert.equal(C.clamp(undefined, -1, 5), undefined); assert.equal(C.clamp(undefined, 1, 0), 0);
  assert.equal(C.clamp(1, -1, ''), 0); assert.equal(C.clamp(0, -1, ''), 0); assert.equal(C.clamp(5, 1, '5'), 5); assert.equal(C.clamp(0.5, 0.5, ''), 1); assert.equal(C.clamp(0.1, 0.2, ''), 0.3);
});
t('newSid unik dan lolos pola server', () => { const a = new Set(); for (let i = 0; i < 500; i++) a.add(C.newSid()); assert.equal(a.size, 500); assert.ok([...a].every(s => /^[A-Za-z0-9_-]{6,64}$/.test(s))); });

console.log('\n' + n + ' pengujian lulus' + (process.exitCode ? ', ADA YANG GAGAL' : ' (SEMUA OK)'));
