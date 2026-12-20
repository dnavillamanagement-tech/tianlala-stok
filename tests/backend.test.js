/* Uji Code.gs dengan Sheet tiruan. Jalankan: node tests/backend.test.js */
'use strict';
const assert = require('assert');
const { createEnv } = require('./gas-mock');
const items = require('./fixtures');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('  GAGAL  ' + name + '\n        ' + (e.stack || e).split('\n').slice(0, 4).join('\n        ')); process.exitCode = 1; }
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-4, (msg || '') + ' diharapkan ' + b + ' dapat ' + a);
const sid = (() => { let n = 0; return () => 'sid-test-' + (++n) + '-abcdef'; })();
const MILK = 30009, TEA = 20002, CUP = 40009, SYR = 90008;
const item = (st, sku) => st.items.find(i => i.sku === sku);

const env = createEnv({ items });
const d = (iso) => new Date(iso);
// akunting menginput SO sebelum barang datang (kolom A-F: no, tgl, sku, qty, harga, tutup)
env.addSO([
  ['SO-1120', d('2026-12-18'), MILK, 2, 1500000, ''], ['SO-1120', d('2026-12-18'), TEA, 1, 2200000, ''], ['SO-1120', d('2026-12-18'), SYR, 2, 380000, ''],
  ['SO-1205', d('2026-12-19'), MILK, 2, 1620000, ''], ['SO-1205', d('2026-12-19'), CUP, 2, 800000, ''],
  ['SO-NOPRICE', d('2026-12-19'), TEA, 1, '', '']
]);

console.log('Dasar');
test('ping tanpa kode tim', () => { const r = env.call({ action: 'ping' }); assert.equal(r.ok, true); assert.equal(r.needsKey, false); });
test('state awal: stok nol, staf aktif saja, SO terbuka, tanpa harga', () => {
  const r = env.call({ action: 'state' }); assert.equal(r.ok, true);
  const st = r.state;
  assert.deepEqual(st.staff, ['Kepala toko', 'Made', 'Ayu']);
  assert.equal(st.items.length, 5);
  assert.ok(st.items.every(i => i.g === 0 && i.d === 0));
  assert.deepEqual(st.so.map(s => s.no), ['SO-1120', 'SO-1205', 'SO-NOPRICE']);
  const txt = JSON.stringify({ items: st.items, so: st.so, staff: st.staff, outlet: st.outlet });
  ['1500000', '1620000', '2200000', '800000', '380000', 'price', 'harga', 'cost', '424242', 'value'].forEach(w => assert.ok(!txt.includes(w), 'bocor: ' + w));
  Object.keys(st.items[0]).concat(Object.keys(st.so[0].lines[0])).forEach(k => assert.ok(!/price|harga|cost|value|nilai/i.test(k), 'kolom berbau harga: ' + k));
  assert.equal(st.so[2].lines[0].np, true);
});
test('nama staf tidak dikenal ditolak', () => {
  const r = env.call({ action: 'terima', sid: sid(), staff: 'Hantu', so: 'SO-1120', lines: [{ sku: MILK, ctn: 1 }] });
  assert.equal(r.ok, false); assert.match(r.msg, /Nama staf/);
});
test('staf nonaktif ditolak', () => { const r = env.call({ action: 'pakai', sid: sid(), staff: 'Lama', lines: [{ sku: MILK, qty: 1 }] }); assert.equal(r.ok, false); });
test('sid tidak valid ditolak', () => { const r = env.call({ action: 'pakai', sid: 'x', staff: 'Made', lines: [{ sku: MILK, qty: 1 }] }); assert.equal(r.ok, false); });

console.log('Terima dari pusat');
test('terima SO-1120 sebagian: harga SO jadi harga layer gudang', () => {
  env.tick(5);
  const r = env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: MILK, ctn: 2 }, { sku: TEA, ctn: 1 }] });
  assert.equal(r.ok, true, r.msg);
  assert.match(r.msg, /masih kurang/);
  const m = item(r.state, MILK); near(m.g, 40000); near(m.d, 0);
  const layers = env.rows('Layer_FIFO'); assert.equal(layers.length, 2);
  const lm = layers.find(l => l[1] === MILK); near(lm[6], 1500000 / 20000); assert.equal(lm[2], 'gudang'); assert.equal(lm[7], 'SO-1120');
  const pm = env.rows('Pergerakan').find(x => x[4] === MILK); assert.equal(pm[2], 'TERIMA'); near(pm[12], 3000000);
  const so = r.state.so.find(s => s.no === 'SO-1120'); const l = so.lines.find(x => x.sku === SYR); near(l.sisa, 2);
  assert.equal(env.rows('Penerimaan').length, 2);
});
test('kiriman ganda dengan sid sama tidak diproses dua kali', () => {
  const s = sid(); env.tick(1);
  const a = env.call({ action: 'terima', sid: s, staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 1 }] });
  const n1 = env.rows('Pergerakan').length;
  const b = env.call({ action: 'terima', sid: s, staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 1 }] });
  assert.equal(a.ok, true); assert.equal(b.ok, true); assert.equal(b.duplicate, true);
  assert.equal(env.rows('Pergerakan').length, n1);
  near(item(b.state, SYR).g, 15385);
});
test('terima melebihi sisa SO ditolak', () => {
  const r = env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 2 }] });
  assert.equal(r.ok, false); assert.match(r.msg, /melebihi sisa SO/);
});
test('barang di luar SO, SO tak dikenal, SO tanpa harga ditolak', () => {
  assert.match(env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: CUP, ctn: 1 }] }).msg, /tidak ada di SO-1120/);
  assert.match(env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-9999', lines: [{ sku: CUP, ctn: 1 }] }).msg, /belum ada di SO_Pusat/);
  assert.match(env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-NOPRICE', lines: [{ sku: TEA, ctn: 1 }] }).msg, /belum diisi akunting/);
});
test('karton pecahan atau nol ditolak', () => {
  assert.equal(env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 0.5 }] }).ok, false);
  assert.equal(env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 0 }] }).ok, false);
});
test('terima SO-1205 dengan harga berbeda membuat layer baru; SO lengkap hilang dari daftar', () => {
  env.tick(60 * 24);
  const r = env.call({ action: 'terima', sid: sid(), staff: 'Ayu', so: 'SO-1205', lines: [{ sku: MILK, ctn: 2 }, { sku: CUP, ctn: 2 }] });
  assert.equal(r.ok, true, r.msg); assert.match(r.msg, /SO lengkap/);
  assert.ok(!r.state.so.some(s => s.no === 'SO-1205'));
  const milk = env.rows('Layer_FIFO').filter(l => l[1] === MILK); assert.equal(milk.length, 2);
  near(milk[1][6], 1620000 / 20000);
  const det = env.rows('Pergerakan').filter(x => x[4] === MILK && x[2] === 'TERIMA')[1][13]; assert.match(det, /\+8% vs penerimaan sebelumnya/);
  // terima ulang SO sama setelah lengkap ditolak
  assert.equal(env.call({ action: 'terima', sid: sid(), staff: 'Ayu', so: 'SO-1205', lines: [{ sku: MILK, ctn: 1 }] }).ok, false);
});
test('SO ditutup manual oleh akunting tidak bisa diterima', () => {
  env.sheets.SO_Pusat.data[3][5] = 'Ya'; // baris SYR SO-1120
  const r = env.call({ action: 'terima', sid: sid(), staff: 'Made', so: 'SO-1120', lines: [{ sku: SYR, ctn: 1 }] });
  assert.equal(r.ok, false); assert.match(r.msg, /ditutup/);
  assert.ok(!r.state && !env.call({ action: 'state' }).state.so.some(s => s.no === 'SO-1120'));
  env.sheets.SO_Pusat.data[3][5] = '';
});

console.log('Keluar gudang (FIFO, karton ke unit dapur)');
test('3 CTN milk tea keluar: ambil layer lama dulu, dapur bertambah unit terbuka', () => {
  env.tick(10);
  const r = env.call({ action: 'keluar', sid: sid(), staff: 'Made', lines: [{ sku: MILK, ctn: 3 }] });
  assert.equal(r.ok, true, r.msg);
  const m = item(r.state, MILK); near(m.g, 20000); near(m.d, 60000); near(m.d / m.uBase, 30);
  const dap = env.rows('Layer_FIFO').filter(l => l[1] === MILK && l[2] === 'dapur');
  assert.equal(dap.length, 2);
  near(dap[0][5], 40000); near(dap[0][6], 75); near(dap[1][5], 20000); near(dap[1][6], 81);
  const row = env.rows('Pergerakan').filter(x => x[2] === 'KELUAR_GUDANG').pop();
  near(row[11], 2 * 1500000 + 1620000); near(row[12], 0);
  assert.match(row[13], /→ 30 bag terbuka di dapur/);
});
test('keluar melebihi stok gudang ditolak tanpa mengubah apa pun', () => {
  const before = JSON.stringify(env.rows('Layer_FIFO'));
  const r = env.call({ action: 'keluar', sid: sid(), staff: 'Made', lines: [{ sku: MILK, ctn: 5 }, { sku: TEA, ctn: 1 }] });
  assert.equal(r.ok, false); assert.match(r.msg, /stok gudang kurang/);
  assert.equal(JSON.stringify(env.rows('Layer_FIFO')), before);
});
test('keluar sirup: 1 CTN = 4 drum', () => {
  env.tick(1);
  const r = env.call({ action: 'keluar', sid: sid(), staff: 'Made', lines: [{ sku: SYR, ctn: 1 }, { sku: TEA, ctn: 1 }, { sku: CUP, ctn: 1 }] });
  assert.equal(r.ok, true, r.msg); near(item(r.state, SYR).d / 3846.25, 4); near(item(r.state, TEA).d / 50, 200);
});

console.log('Pakai harian');
test('pakai 5 bag memotong layer dapur tertua dengan harga SO lama', () => {
  env.tick(8 * 60);
  const r = env.call({ action: 'pakai', sid: sid(), staff: 'Ayu', lines: [{ sku: MILK, qty: 5 }, { sku: TEA, qty: 20 }] });
  assert.equal(r.ok, true, r.msg);
  const row = env.rows('Pergerakan').find(x => x[2] === 'PAKAI' && x[4] === MILK);
  near(row[11], 5 * 2000 * 75); near(row[12], -750000); assert.equal(row[14], 'Catatan harian');
  assert.deepEqual(r.state.pakaiToday && { by: r.state.pakaiToday.by, n: r.state.pakaiToday.n }, { by: 'Ayu', n: 2 });
  near(item(r.state, MILK).d, 50000);
});
test('pakai melebihi stok dapur ditolak', () => {
  const r = env.call({ action: 'pakai', sid: sid(), staff: 'Ayu', lines: [{ sku: MILK, qty: 1000 }] });
  assert.equal(r.ok, false); assert.match(r.msg, /stok dapur hanya/);
});
test('pakai ditolak untuk jumlah nol atau negatif', () => {
  assert.equal(env.call({ action: 'pakai', sid: sid(), staff: 'Ayu', lines: [{ sku: MILK, qty: 0 }] }).ok, false);
  assert.equal(env.call({ action: 'pakai', sid: sid(), staff: 'Ayu', lines: [{ sku: MILK, qty: -2 }] }).ok, false);
});
test('pakaiToday kosong di hari berikutnya', () => {
  env.tick(24 * 60); assert.equal(env.call({ action: 'state' }).state.pakaiToday, null); env.tick(-24 * 60);
});

console.log('Opname');
const dapurCount = (st, sku, delta) => item(st, sku).d / item(st, sku).uBase + delta;
test('kode kepala toko salah ditolak, benar diterima; kode tidak bocor', () => {
  const st = env.call({ action: 'state' }).state;
  const bad = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '000000', lines: [{ sku: MILK, count: dapurCount(st, MILK, 0) }] });
  assert.equal(bad.ok, false); assert.equal(bad.code, 'CODE');
});
test('dapur: selisih sampai 1 unit wajar (dicatat sebagai selisih wajar), tanpa alasan', () => {
  env.tick(10);
  const st = env.call({ action: 'state' }).state, sys = dapurCount(st, MILK, 0);
  const r = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku: MILK, count: sys - 0.5 }, { sku: TEA, count: dapurCount(st, TEA, 0) }, { sku: CUP, count: dapurCount(st, CUP, 0) }] });
  assert.equal(r.ok, true, r.msg); assert.equal(r.nWajar, 1); assert.equal(r.nSelisih, 0);
  const row = env.rows('Pergerakan').find(x => x[2] === 'SELISIH_WAJAR'); near(row[11], 0.5 * 2000 * 75); near(row[12], -75000);
  assert.equal(env.rows('Opname').length, 3);
  assert.equal(env.rows('Opname').filter(o => o[11] === 'Cocok').length, 2);
});
test('dapur: selisih di atas 1 unit wajib alasan', () => {
  const st = env.call({ action: 'state' }).state, sys = dapurCount(st, MILK, 0);
  const bad = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku: MILK, count: sys - 3 }] });
  assert.equal(bad.ok, false); assert.match(bad.msg, /wajib diberi alasan/);
  const ok = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku: MILK, count: sys - 3, reason: 'Lupa dicatat' }] });
  assert.equal(ok.ok, true, ok.msg); assert.equal(ok.nSelisih, 1);
  const row = env.rows('Pergerakan').find(x => x[2] === 'SELISIH_OPNAME'); near(row[12], -(3 * 2000 * 75)); assert.match(row[14], /Lupa dicatat/);
});
test('dapur: lebih dari catatan membuat layer baru dengan harga terbaru', () => {
  const st = env.call({ action: 'state' }).state, sys = dapurCount(st, MILK, 0);
  const r = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku: MILK, count: sys + 2, reason: 'Salah hitung' }] });
  assert.equal(r.ok, true, r.msg);
  const row = env.rows('Pergerakan').filter(x => x[2] === 'SELISIH_OPNAME').pop(); near(row[12], 2 * 2000 * 81);
  const lay = env.rows('Layer_FIFO').filter(l => l[7].startsWith('OPN-')).pop(); near(lay[6], 81); assert.equal(lay[2], 'dapur');
});
test('gudang: semua selisih wajib alasan, karton harus utuh', () => {
  const st = env.call({ action: 'state' }).state, sys = item(st, MILK).g / 20000;
  assert.equal(env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '424242', lines: [{ sku: MILK, count: sys - 1 }] }).ok, false);
  assert.match(env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '424242', lines: [{ sku: MILK, count: sys - 0.5, reason: 'x' }] }).msg, /karton utuh/);
  const r = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '424242', lines: [{ sku: MILK, count: sys - 1, reason: 'Retur ke pusat' }] });
  assert.equal(r.ok, true, r.msg); near(item(r.state, MILK).g, 0);
  const row = env.rows('Pergerakan').filter(x => x[2] === 'SELISIH_OPNAME').pop(); near(row[12], -1620000);
});
test('toleransi bisa diubah di Config', () => {
  env.setConfig('TOLERANSI_UNIT', 2);
  const st = env.call({ action: 'state' }).state; assert.equal(st.tolerance, 2);
  const sys = dapurCount(st, TEA, 0);
  const r = env.call({ action: 'opname', sid: sid(), staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku: TEA, count: sys - 2 }] });
  assert.equal(r.ok, true, r.msg); assert.equal(r.nWajar, 1);
  env.setConfig('TOLERANSI_UNIT', 1);
});
test('terlalu banyak kode salah mengunci opname sementara', () => {
  const e2 = createEnv({ items });
  const st = e2.call({ action: 'state' }).state;
  let last; for (let i = 0; i < 9; i++) last = e2.call({ action: 'opname', sid: 'sid-lock-' + i + '-abcdef', staff: 'Made', loc: 'dapur', code: '1', lines: [{ sku: MILK, count: 0 }] });
  assert.equal(last.code, 'LOCKED'); assert.ok(st);
});

console.log('Konsistensi dan skala');
test('nilai semua layer = jumlah efek nilai stok di Pergerakan', () => { near(env.layerValue(), env.ledgerEfek(), 'layer vs ledger'); });
test('rekap bulanan: awal + beli - pakai - selisih = akhir', () => {
  const rows = env.rows('Pergerakan'), sum = t => rows.filter(r => r[2] === t).reduce((s, r) => s + r[12], 0);
  near(sum('TERIMA') + sum('PAKAI') + sum('SELISIH_WAJAR') + sum('SELISIH_OPNAME') + sum('SALDO_AWAL'), env.layerValue());
});
test('stok tidak pernah negatif dan layer tidak melebihi qty awal', () => {
  env.rows('Layer_FIFO').forEach(l => { assert.ok(l[5] >= -1e-9, 'negatif ' + l[0]); assert.ok(l[5] <= l[4] + 1e-6, 'sisa > awal ' + l[0]); });
});
test('ID unik di Pergerakan, Layer_FIFO, Penerimaan', () => {
  ['Pergerakan', 'Layer_FIFO', 'Penerimaan'].forEach(n => { const ids = env.rows(n).map(r => r[0]); assert.equal(new Set(ids).size, ids.length, n); });
});
test('tab penuh otomatis diperluas', () => {
  const e2 = createEnv({ items, maxRows: { Pergerakan: 4, Layer_FIFO: 3, Penerimaan: 3 } });
  e2.addSO([['SO-A', d('2026-12-19'), MILK, 50, 1500000, '']]);
  for (let i = 0; i < 6; i++) { e2.tick(1); const r = e2.call({ action: 'terima', sid: 'sid-grow-' + i + '-abcdef', staff: 'Made', so: 'SO-A', lines: [{ sku: MILK, ctn: 1 }] }); assert.equal(r.ok, true, r.msg); }
  assert.equal(e2.rows('Pergerakan').length, 6);
});
test('200 transaksi acak menjaga konsistensi', () => {
  const e2 = createEnv({ items });
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  e2.addSO([['SO-R', d('2026-12-19'), MILK, 1000, 1500000, ''], ['SO-R', d('2026-12-19'), TEA, 1000, 2200000, ''], ['SO-R', d('2026-12-19'), SYR, 1000, 380000, ''], ['SO-R', d('2026-12-19'), CUP, 1000, 800000, '']]);
  const skus = [MILK, TEA, SYR, CUP]; let ok = 0, n = 0;
  for (let i = 0; i < 200; i++) {
    e2.tick(30 + Math.floor(rnd() * 600)); const sku = skus[Math.floor(rnd() * 4)], k = rnd(), id = 'sid-rnd-' + (++n) + '-abcdef';
    const st = e2.call({ action: 'state' }).state, it = item(st, sku);
    let r;
    if (k < 0.25) r = e2.call({ action: 'terima', sid: id, staff: 'Made', so: 'SO-R', lines: [{ sku, ctn: 1 + Math.floor(rnd() * 3) }] });
    else if (k < 0.5) r = e2.call({ action: 'keluar', sid: id, staff: 'Made', lines: [{ sku, ctn: 1 + Math.floor(rnd() * 2) }] });
    else if (k < 0.85) r = e2.call({ action: 'pakai', sid: id, staff: 'Ayu', lines: [{ sku, qty: 1 + Math.floor(rnd() * 4) }] });
    else { const sys = it.d / it.uBase; r = e2.call({ action: 'opname', sid: id, staff: 'Kepala toko', loc: 'dapur', code: '424242', lines: [{ sku, count: Math.max(0, sys - Math.floor(rnd() * 4) * 0.5), reason: 'Salah hitung' }] }); }
    if (r.ok) ok++;
    near(e2.layerValue(), e2.ledgerEfek(), 'iterasi ' + i);
    e2.rows('Layer_FIFO').forEach(l => assert.ok(l[5] >= -1e-9));
  }
  assert.ok(ok > 100, 'terlalu sedikit transaksi berhasil: ' + ok);
});

console.log('Kode tim (APP_KEY)');
test('jika APP_KEY diisi, state dan aksi butuh kode', () => {
  const e2 = createEnv({ items }); e2.setConfig('APP_KEY', 'rahasia-tim');
  assert.equal(e2.call({ action: 'ping' }).needsKey, true);
  assert.equal(e2.call({ action: 'state' }).code, 'KEY');
  assert.equal(e2.call({ action: 'pakai', sid: 'sid-key-1-abcdef', staff: 'Made', lines: [{ sku: MILK, qty: 1 }] }).code, 'KEY');
  assert.equal(e2.call({ action: 'state', key: 'rahasia-tim' }).ok, true);
});

console.log('Saldo awal (menu)');
test('proses saldo awal membuat layer dan ledger, sekali saja', () => {
  const e2 = createEnv({ items });
  const sh = e2.sheets.Saldo_Awal; // baris 2: MILK, 3: TEA, 4: CUP
  sh.data[1][2] = 2; sh.data[1][3] = 3.5; sh.data[1][4] = 1450000;
  sh.data[2][2] = 1; sh.data[2][3] = 40; // harga kosong -> pakai harga acuan
  e2.sandbox.prosesSaldoAwal();
  assert.match(e2.alerts[0].m, /2 barang diproses/); assert.match(e2.alerts[0].m, /harga acuan/);
  const lay = e2.rows('Layer_FIFO'); assert.equal(lay.length, 4);
  near(e2.layerValue(), e2.ledgerEfek());
  near(e2.layerValue(), 2 * 1450000 + 3.5 * 145000 + (1 + 40 * 50 / 10000) * 2200000.4, 'nilai saldo awal');
  assert.match(String(sh.data[1][7]), /^Diproses/);
  e2.sandbox.prosesSaldoAwal();
  assert.equal(e2.rows('Layer_FIFO').length, 4); assert.match(e2.alerts[1].m, /Tidak ada baris baru/);
  const st = e2.call({ action: 'state' }).state; near(item(st, MILK).g, 40000); near(item(st, MILK).d, 7000);
});
test('cek konsistensi melaporkan cocok', () => {
  const e2 = createEnv({ items }); e2.sheets.Saldo_Awal.data[1][2] = 1; e2.sheets.Saldo_Awal.data[1][4] = 1500000;
  e2.sandbox.prosesSaldoAwal(); e2.sandbox.cekKonsistensi();
  assert.match(e2.alerts[e2.alerts.length - 1].m, /Semua cocok/);
});

console.log('Log_API');
test('setiap kiriman tercatat di Log_API: yang berhasil, yang ditolak, dan error server', () => {
  const e3 = createEnv({ items }); e3.setConfig('APP_KEY', 'tim123');
  e3.sheets.Saldo_Awal.data[1][2] = 1; e3.sheets.Saldo_Awal.data[1][4] = 1500000; e3.sandbox.prosesSaldoAwal();
  e3.call({ action: 'state', key: 'tim123' });
  e3.call({ action: 'opname', key: 'tim123', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '999999', lines: [{ sku: MILK, count: 1 }] });
  e3.call({ action: 'opname', key: 'tim123', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '424242', lines: [{ sku: MILK, count: 1.5, reason: 'Salah hitung' }] });
  e3.call({ action: 'opname', key: 'tim123', sid: sid(), staff: 'Kepala toko', loc: 'gudang', code: '424242', lines: [{ sku: MILK, count: 1 }] });
  e3.call({ action: 'pakai', key: 'salah', sid: sid(), staff: 'Made', lines: [{ sku: MILK, qty: 1 }] });
  const orig = e3.sandbox.opPakai_; e3.sandbox.opPakai_ = () => { throw new Error('uji error'); };
  const er = e3.call({ action: 'pakai', key: 'tim123', sid: sid(), staff: 'Made', lines: [{ sku: MILK, qty: 1 }] });
  e3.sandbox.opPakai_ = orig;
  assert.equal(er.ok, false); assert.match(er.msg, /Terjadi kesalahan di server: uji error/); assert.ok(!('_err' in er), 'detail error tidak dikirim ke HP');
  const log = e3.sheets.Log_API.data.filter((r, i) => i > 0 && r[0] !== '');
  assert.equal(log.length, 5, 'state tidak dicatat, 5 kiriman dicatat');
  assert.deepEqual(log.map(r => r[5]), ['DITOLAK (CODE)', 'DITOLAK', 'OK', 'DITOLAK (KEY)', 'DITOLAK (ERR)']);
  assert.match(log[1][6], /karton utuh/); assert.match(log[2][6], /Opname gudang disetujui/); assert.equal(log[2][4], 1);
  assert.match(String(log[4][9]), /uji error/);
  const all = JSON.stringify(e3.sheets.Log_API.data);
  ['424242', '999999', 'tim123', '"salah"'].forEach(w => assert.ok(!all.includes(w), 'kode tercatat: ' + w));
});
test('isi Log_API tidak bisa disisipi rumus', () => {
  const e4 = createEnv({ items });
  e4.call({ action: 'pakai', sid: sid(), staff: '=IMPORTXML("http://x";"//a")', lines: [{ sku: MILK, qty: 1 }] });
  const row = e4.sheets.Log_API.data[1]; assert.equal(row[2].charAt(0), "'");
});

console.log('\n' + passed + ' pengujian lulus' + (process.exitCode ? ', ADA YANG GAGAL' : ' (SEMUA OK)'));
