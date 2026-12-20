/* Uji ujung ke ujung: browser sungguhan -> aplikasi statis -> tiruan Apps Script (Code.gs asli) -> Sheet tiruan.
 * Jalankan: NODE_PATH=/opt/npm-tools/node_modules node tests/e2e.js  (SHOTS=1 untuk menyimpan tangkapan layar) */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { start } = require('./dev-server');

const SHOTS = process.env.SHOTS ? path.join(__dirname, 'shots') : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const MILK = 30009, TEA = 20002, CUP = 40009, SYR = 90008, TAP = 110002;

async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('  GAGAL  ' + name + '\n        ' + String(e.message || e).split('\n').slice(0, 5).join('\n        ')); process.exitCode = 1; }
}
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-4, (m || '') + ' diharapkan ' + b + ' dapat ' + a);

async function openApp(browser, srv, { width = 390, height = 844, sw = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 600, hasTouch: width < 600, serviceWorkers: sw ? 'allow' : 'block' });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errs.push('CONSOLE ' + m.text()); });
  await page.goto(srv.url); await page.waitForSelector('#nav button', { timeout: 8000 });
  return { ctx, page, errs };
}
const toast = async page => (await page.textContent('#toast')).trim();
const tab = (page, t) => page.click(`[data-act=tab][data-t=${t}]`);
const up = async (page, ns, key, n = 1) => { for (let i = 0; i < n; i++) await page.click(`[data-row="${ns}:${key}"] .stp button:last-child`); };
const setNum = async (page, ns, key, v) => { const inp = page.locator(`[data-row="${ns}:${key}"] .stp input`); await inp.fill(String(v)); await inp.blur(); };
const pickSO = async (page, no) => { const b = page.locator('.soc[data-no="' + no + '"]'); if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click(); };
const clearIf = async (page, act) => { if (await page.isEnabled('[data-act=' + act + ']')) await page.click('[data-act=' + act + ']'); };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const stateOf = srv => srv.env.call({ action: 'state' }).state;
const itemOf = (st, sku) => st.items.find(i => i.sku === sku);

(async () => {
  const browser = await chromium.launch();
  const srv = await start({ latency: 120 });
  const { page, errs, ctx } = await openApp(browser, srv);

  console.log('Tampilan awal');
  await test('memuat data dari server, nama outlet tampil, 5 menu', async () => {
    assert.equal(await page.textContent('#outlet'), 'Tianlala Uji');
    assert.deepEqual((await page.$$eval('#nav button', xs => xs.map(x => x.textContent.trim()))), ['Stok', 'Terima', 'Out gudang', 'Pakai', 'Opname']);
    assert.equal((await page.$$('#screen .row')).length, 5);
    assert.match(await page.textContent('#conn'), /Data pukul \d\d:\d\d/);
    await shot(page, '01-stok');
  });
  await test('tidak ada harga di tampilan staf pada semua menu', async () => {
    for (const t of ['stok', 'terima', 'keluar', 'pakai', 'opname']) {
      await tab(page, t); if (t === 'terima') await pickSO(page, 'SO-1214');
      const txt = await page.$eval('#app', e => e.innerText);
      assert.ok(!/Rp\s?\d|\bharga\b.*\d{4}|1\.500\.000|2\.200\.000|800\.000/i.test(txt), 'harga terlihat di ' + t + ': ' + txt.slice(0, 120));
    }
    await tab(page, 'stok');
  });
  await test('stok awal sesuai Saldo_Awal (karton dan unit terpisah)', async () => {
    const txt = await page.$eval('[data-row], .row', e => e.innerText); assert.ok(txt.includes('MILK TEA POWDER'));
    const rows = await page.$$eval('#screen .row', xs => xs.map(x => x.innerText.replace(/\s+/g, ' ')));
    assert.match(rows[0], /Gudang 1 CTN/); assert.match(rows[0], /Dapur 2 bag/);
  });
  await test('mengirim tanpa memilih nama staf ditolak dengan pesan jelas', async () => {
    await tab(page, 'pakai'); await up(page, 'pakai', MILK); await page.click('[data-act=savepakai]');
    assert.match(await toast(page), /Pilih nama staf/);
    assert.equal(srv.env.rows('Pergerakan').filter(r => r[2] === 'PAKAI').length, 0);
  });

  console.log('Terima dari pusat');
  await page.selectOption('#staff', 'Made');
  await test('pilih SO, isi sesuai SO, simpan; stok gudang bertambah', async () => {
    await tab(page, 'pakai'); await clearIf(page, 'clearpakai');
    await tab(page, 'terima');
    assert.deepEqual(await page.$$eval('.soc b', xs => xs.map(x => x.textContent)), ['SO-1214', 'SO-1219']);
    await pickSO(page, 'SO-1214'); await page.click('[data-act=fillso]');
    assert.equal((await page.$$('#screen .row.sel')).length, 3);
    await shot(page, '02-terima');
    await page.click('[data-row="terima:' + SYR + '"] .stp button:first-child'); // kurangi 1 -> sebagian
    assert.match(await page.textContent('[data-row="terima:' + SYR + '"] .xtra'), /Kurang 1 CTN dari SO/);
    await page.click('[data-act=saveterima]'); await page.waitForFunction(() => /masuk gudang/.test(document.querySelector('#toast').textContent));
    assert.match(await toast(page), /SO-1214: 3 barang, 4 CTN masuk gudang/);
    const st = stateOf(srv); near(itemOf(st, MILK).g, 3 * 20000); near(itemOf(st, SYR).g, 2 * 15385);
    const layer = srv.env.rows('Layer_FIFO').filter(l => l[7] === 'SO-1214'); assert.equal(layer.length, 3);
    near(layer.find(l => l[1] === MILK)[6], 1500000 / 20000);
  });
  await test('SO yang masih kurang tetap terbuka dengan sisa 1 CTN', async () => {
    await tab(page, 'terima'); const t = await page.$eval('.soc[data-no="SO-1214"]', e => e.innerText.replace(/\s+/g, ' '));
    assert.match(t, /1 barang · 1 CTN/); assert.match(t, /Sebagian/);
  });
  await test('SO tanpa harga: barang tidak bisa diterima, pesan tanpa menyebut angka', async () => {
    await pickSO(page, 'SO-1219');
    const row = page.locator('[data-row="terima:' + TAP + '"]');
    assert.match(await row.innerText(), /Harga SO belum diisi akunting/);
    assert.equal(await row.locator('.stp input').isDisabled(), true);
    await page.click('[data-act=fillso]');
    assert.equal((await page.$$('#screen .row.sel')).length, 1);
    await clearIf(page, 'clearterima');
  });

  console.log('Out gudang');
  await test('karton sirup tidak bisa melebihi stok gudang (2 CTN), 1 karton milk tea jadi unit terbuka di dapur', async () => {
    await tab(page, 'keluar');
    await up(page, 'cart', SYR, 3);
    assert.equal(await page.inputValue('[data-row="cart:' + SYR + '"] .stp input'), '2', 'dibatasi stok gudang');
    assert.match(await page.textContent('[data-row="cart:' + SYR + '"] .xtra'), /→ 8 drum terbuka masuk dapur/);
    await page.click('[data-act=clearcart]');
    await setNum(page, 'cart', SYR, 7); // diketik melebihi stok
    assert.equal(await page.inputValue('[data-row="cart:' + SYR + '"] .stp input'), '2');
    await page.click('[data-act=clearcart]');
    await up(page, 'cart', MILK, 1);
    assert.match(await page.textContent('[data-row="cart:' + MILK + '"] .xtra'), /→ 10 bag terbuka masuk dapur/);
    await shot(page, '03-keluar');
    await page.click('[data-act=send]'); await page.waitForFunction(() => /keluar gudang/.test(document.querySelector('#toast').textContent));
    const st = stateOf(srv); near(itemOf(st, MILK).g, 2 * 20000); near(itemOf(st, MILK).d / 2000, 12);
    // FIFO: layer saldo awal (harga 1.4 jt) dipakai dulu, bukan SO-1214
    const row = srv.env.rows('Pergerakan').filter(r => r[2] === 'KELUAR_GUDANG').pop(); near(row[11], 1400000);
  });

  console.log('Pakai harian');
  await test('catat pakai, banner berubah, stok dapur berkurang, nilai FIFO benar', async () => {
    await tab(page, 'pakai');
    assert.match(await page.textContent('.note.warn'), /Belum ada catatan pakai hari ini/);
    await up(page, 'pakai', MILK, 3); await setNum(page, 'pakai', TEA, 5);
    await page.click('[data-act=savepakai]'); await page.waitForFunction(() => /Pakai tercatat/.test(document.querySelector('#toast').textContent));
    assert.match(await page.textContent('.note.ok'), /sudah diisi.*Made.*2 barang/);
    const st = stateOf(srv); near(itemOf(st, MILK).d / 2000, 9); near(itemOf(st, TEA).d / 50, 3);
    const row = srv.env.rows('Pergerakan').find(r => r[2] === 'PAKAI' && r[4] === MILK); near(row[12], -(3 * 2000 * 70)); // 1.4jt/20000 = 70 per gram
    await shot(page, '04-pakai');
  });
  await test('pakai melebihi stok dapur ditolak di layar dan tombol mati', async () => {
    await setNum(page, 'pakai', MILK, 99);
    assert.match(await page.textContent('[data-row="pakai:' + MILK + '"] .xtra'), /Melebihi stok dapur/);
    assert.equal(await page.isDisabled('[data-act=savepakai]'), true);
    await page.click('[data-act=clearpakai]');
  });

  console.log('Offline dan kiriman ganda');
  await test('tanpa sinyal: data diantre di HP, banner muncul, terkirim otomatis lewat Kirim ulang tanpa dobel', async () => {
    srv.ctl.offline = true; await tab(page, 'pakai'); await up(page, 'pakai', CUP, 1);
    await page.click('[data-act=savepakai]'); await page.waitForFunction(() => /Belum ada sinyal/.test(document.querySelector('#toast').textContent));
    assert.match(await page.textContent('#banner'), /1 kiriman menunggu sinyal/);
    assert.match(await page.textContent('#conn'), /Offline/);
    assert.equal(srv.env.rows('Pergerakan').filter(r => r[4] === CUP && r[2] === 'PAKAI').length, 0);
    const queued = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => /^stok\.[a-z0-9]+\.queue$/.test(k)))));
    assert.equal(queued.length, 1); assert.ok(!JSON.stringify(queued).match(/Rp|harga|code/i));
    await shot(page, '05-offline');
    srv.ctl.offline = false; await page.click('[data-act=flush]');
    await page.waitForFunction(() => !document.querySelector('#banner').textContent.includes('menunggu sinyal'), null, { timeout: 8000 });
    assert.equal(srv.env.rows('Pergerakan').filter(r => r[4] === CUP && r[2] === 'PAKAI').length, 1);
  });
  await test('jawaban server hilang di jalan: kirim ulang tidak membuat baris ganda', async () => {
    const before = srv.env.rows('Pergerakan').filter(r => r[4] === TEA && r[2] === 'PAKAI').length;
    let drop = true;
    await page.route('**/exec*', async route => {
      if (drop && route.request().method() === 'POST') { drop = false; await route.fetch(); await route.abort('connectionreset'); } else await route.continue();
    });
    await tab(page, 'pakai'); await clearIf(page, 'clearpakai'); await up(page, 'pakai', TEA, 1);
    await page.click('[data-act=savepakai]'); await page.waitForFunction(() => /Belum ada sinyal/.test(document.querySelector('#toast').textContent));
    assert.equal(srv.env.rows('Pergerakan').filter(r => r[4] === TEA && r[2] === 'PAKAI').length, before + 1, 'server memproses sekali');
    await page.click('[data-act=flush]');
    await page.waitForFunction(() => !document.querySelector('#banner').textContent.includes('menunggu sinyal'), null, { timeout: 8000 });
    assert.equal(srv.env.rows('Pergerakan').filter(r => r[4] === TEA && r[2] === 'PAKAI').length, before + 1, 'tidak dobel');
    await page.unroute('**/exec*');
  });
  await test('kiriman ditolak server memunculkan pesan dan form tetap terisi', async () => {
    await tab(page, 'pakai'); await clearIf(page, 'clearpakai');
    await setNum(page, 'pakai', SYR, 1); // dapur sirup 0: lewat layar tombol mati
    assert.equal(await page.isDisabled('[data-act=savepakai]'), true); await page.click('[data-act=clearpakai]');
    // stok berubah dari HP lain setelah layar dimuat: pakai MILK 8 bag (layar mengira cukup), server tinggal 9 -> habiskan dulu lewat server
    await up(page, 'pakai', MILK, 8);
    srv.env.call({ action: 'pakai', sid: 'sid-hplain-1-abcdef', staff: 'Ayu', lines: [{ sku: MILK, qty: 5 }] });
    await page.click('[data-act=savepakai]'); await page.waitForFunction(() => /stok dapur hanya/.test(document.querySelector('#toast').textContent));
    assert.equal(await page.inputValue('[data-row="pakai:' + MILK + '"] .stp input'), '8', 'form tidak dihapus');
    await page.click('[data-act=clearpakai]');
  });

  console.log('Opname Minggu');
  await test('dapur: wajar tanpa alasan, selisih besar wajib alasan, kode salah ditolak, kode benar menyimpan', async () => {
    await page.selectOption('#staff', 'Kepala toko'); await tab(page, 'opname');
    const st0 = stateOf(srv);
    const sys = sku => itemOf(st0, sku).d / itemOf(st0, sku).uBase;
    await setNum(page, 'count', 'dapur:' + MILK, sys(MILK) - 0.5);   // wajar
    await setNum(page, 'count', 'dapur:' + TEA, sys(TEA) - 3);       // selisih besar
    await setNum(page, 'count', 'dapur:' + CUP, sys(CUP));           // cocok
    await page.click('[data-act=review]');
    assert.match(await page.textContent('.note:not(.warn)'), /1 cocok · 1 wajar · 1 di atas batas/);
    assert.equal(await page.isDisabled('[data-act=approve]'), true);
    assert.match(await page.textContent('[data-act=approve]'), /1 alasan belum diisi/);
    await page.selectOption('select[data-ns=reason]', 'Lupa dicatat');
    await shot(page, '06-opname-tinjau');
    await page.fill('#acode', '000000'); await page.click('[data-act=approve]');
    await page.waitForFunction(() => /Kode kepala toko salah/.test(document.querySelector('#toast').textContent));
    assert.equal(srv.env.rows('Opname').length, 0);
    await page.fill('#acode', '424242'); await page.click('[data-act=approve]');
    await page.waitForFunction(() => /Opname dapur disetujui/.test(document.querySelector('#toast').textContent));
    assert.match(await toast(page), /1 selisih wajar.*1 selisih di atas batas/);
    const rows = srv.env.rows('Pergerakan');
    assert.equal(rows.filter(r => r[2] === 'SELISIH_WAJAR').length, 1); assert.equal(rows.filter(r => r[2] === 'SELISIH_OPNAME').length, 1);
    assert.equal(srv.env.rows('Opname').length, 3);
    assert.ok(!(await page.evaluate(() => JSON.stringify(Object.assign({}, localStorage)))).includes('424242'), 'kode tersimpan di HP');
  });
  await test('gudang: selisih wajib alasan, karton utuh', async () => {
    await page.click('[data-act=tab][data-t=opname]'); await page.click('[data-act=oloc][data-l=gudang]');
    const st0 = stateOf(srv);
    await setNum(page, 'count', 'gudang:' + MILK, itemOf(st0, MILK).g / 20000 - 1);
    await page.click('[data-act=review]');
    assert.equal(await page.isDisabled('[data-act=approve]'), true);
    await page.selectOption('select[data-ns=reason]', 'Retur ke pusat'); await page.fill('#acode', '424242'); await page.click('[data-act=approve]');
    await page.waitForFunction(() => /Opname gudang disetujui/.test(document.querySelector('#toast').textContent));
    near(itemOf(stateOf(srv), MILK).g, itemOf(st0, MILK).g - 20000);
  });

  console.log('Opname tahan dimuat ulang');
  await test('hitungan opname tetap ada setelah halaman dimuat ulang (tombol kembali, tarik layar, tab ditutup browser)', async () => {
    await tab(page, 'opname'); await page.click('[data-act=oloc][data-l=dapur]');
    await setNum(page, 'count', 'dapur:' + MILK, 3);
    await setNum(page, 'count', 'dapur:' + TEA, 2.5);
    await page.reload(); await page.waitForSelector('#nav button');
    assert.equal(await page.getAttribute('[data-act=tab][data-t=opname]', 'aria-current'), 'page', 'kembali ke menu Opname');
    assert.equal(await page.inputValue('[data-row="count:dapur:' + MILK + '"] .stp input'), '3');
    assert.equal(await page.inputValue('[data-row="count:dapur:' + TEA + '"] .stp input'), '2,5');
    assert.match(await page.textContent('#screen'), /disimpan di HP ini sampai disetujui/);
    assert.match(await page.textContent('[data-act=oloc][data-l=dapur]'), /Dapur \(2\)/);
  });
  await test('tombol kembali HP: Tinjau -> layar hitung -> Stok, hitungan tidak hilang', async () => {
    await page.click('[data-act=review]'); await page.waitForSelector('.rev');
    await page.goBack(); await page.waitForSelector('[data-row="count:dapur:' + MILK + '"]');
    assert.equal(await page.inputValue('[data-row="count:dapur:' + MILK + '"] .stp input'), '3');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector('[data-act=tab][data-t=stok]').getAttribute('aria-current') === 'page');
    assert.ok(page.url().startsWith(srv.url), 'masih di aplikasi');
    await tab(page, 'opname');
    assert.equal(await page.inputValue('[data-row="count:dapur:' + MILK + '"] .stp input'), '3');
  });
  await test('Tinjau menampilkan tanda tunggu selama memuat stok', async () => {
    srv.ctl.latency = 900;
    await page.click('[data-act=review]');
    assert.match(await page.textContent('.bar .btn.pri'), /Memuat stok/);
    await page.waitForSelector('.rev'); srv.ctl.latency = 120;
    await page.click('[data-act=back]'); await page.waitForSelector('[data-row="count:dapur:' + MILK + '"]');
  });
  await test('alasan bisa diisi sekaligus, hasil disetujui meninggalkan catatan tersimpan', async () => {
    const st = stateOf(srv);
    for (const sku of [MILK, TEA, CUP]) { const it = itemOf(st, sku); await setNum(page, 'count', 'dapur:' + sku, it.d / it.uBase + 5); }
    await page.click('[data-act=review]'); await page.waitForSelector('#reasonall');
    assert.match(await page.textContent('[data-act=approve]'), /3 alasan belum diisi/);
    await page.selectOption('#reasonall', 'Salah hitung');
    assert.equal(await page.isDisabled('[data-act=approve]'), false);
    assert.deepEqual(await page.$$eval('select[data-ns=reason]', xs => xs.map(x => x.value)), ['Salah hitung', 'Salah hitung', 'Salah hitung']);
    await page.fill('#acode', '424242'); await page.click('[data-act=approve]');
    await page.waitForFunction(() => /Opname dapur disetujui/.test(document.querySelector('#toast').textContent));
    assert.match(await page.textContent('.note.ok'), /Opname dapur disetujui.*Tersimpan di Sheet pukul \d\d:\d\d \(OPN-\d{4}\)/);
    assert.equal(await page.$$eval('#screen .stp input', xs => xs.filter(x => x.value !== '').length), 0, 'hitungan dikosongkan setelah tersimpan');
    await page.reload(); await page.waitForSelector('#nav button');
    assert.equal(await page.$$eval('#screen .stp input', xs => xs.filter(x => x.value !== '').length), 0, 'tidak muncul lagi setelah dimuat ulang');
    assert.equal(srv.env.rows('Opname').filter(r => r[13] === 'Salah hitung').length, 3);
  });
  await test('opname ditolak server: pesan merah menetap di layar, hitungan tetap ada', async () => {
    await tab(page, 'opname'); await page.click('[data-act=oloc][data-l=dapur]');
    const st = stateOf(srv), it = itemOf(st, MILK);
    await setNum(page, 'count', 'dapur:' + MILK, it.d / it.uBase + 4);
    await page.click('[data-act=review]'); await page.waitForSelector('.rev');
    await page.selectOption('select[data-ns=reason]', 'Lupa dicatat');
    await page.fill('#acode', '111111'); await page.click('[data-act=approve]');
    await page.waitForSelector('.note.bad');
    assert.match(await page.textContent('.note.bad'), /Opname belum tersimpan\. Kode kepala toko salah/);
    await page.waitForTimeout(6000);
    assert.ok(await page.isVisible('.note.bad'), 'pesan masih tampil setelah toast hilang');
    await page.click('[data-act=back]');
    assert.ok(await page.isVisible('.note.bad'), 'pesan juga tampil di layar hitung');
    assert.ok(Number((await page.inputValue('[data-row="count:dapur:' + MILK + '"] .stp input')).replace(',', '.')) > 0);
    await page.click('[data-act=review]'); await page.waitForSelector('.rev');
    assert.equal(await page.$('.note.bad'), null, 'pesan hilang setelah Tinjau berhasil');
    await page.click('[data-act=back]'); await page.click('[data-act=clearcount]');
  });
  await test('hitungan gudang dibulatkan ke karton utuh di HP', async () => {
    await page.click('[data-act=oloc][data-l=gudang]');
    await setNum(page, 'count', 'gudang:' + MILK, '1,5');
    assert.equal(await page.inputValue('[data-row="count:gudang:' + MILK + '"] .stp input'), '1');
    assert.match(await toast(page), /karton utuh/);
    await page.click('[data-act=clearcount]'); await page.click('[data-act=oloc][data-l=dapur]');
  });
  await test('stok sistem 0 semua (saldo awal belum diproses) memunculkan peringatan di Tinjau', async () => {
    const srv0 = await start({ noSeed: true, latency: 30 });
    const o = await openApp(browser, srv0);
    await o.page.selectOption('#staff', 'Kepala toko'); await o.page.click('[data-act=tab][data-t=opname]');
    await setNum(o.page, 'count', 'dapur:' + MILK, 4);
    await o.page.click('[data-act=review]'); await o.page.waitForSelector('.rev');
    assert.match(await o.page.textContent('#screen'), /Stok sistem masih 0 untuk semua barang/);
    await o.ctx.close(); srv0.close();
  });

  console.log('Konsistensi akhir');
  await test('nilai layer = jumlah efek ledger setelah seluruh alur', async () => {
    near(srv.env.layerValue(), srv.env.ledgerEfek());
    const bad = errs.filter(Boolean); assert.deepEqual(bad, [], 'error di browser: ' + bad.join(' | '));
  });
  await test('tidak ada overflow horizontal pada lebar 360 px', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    for (const t of ['stok', 'terima', 'keluar', 'pakai', 'opname']) {
      await tab(page, t); const o = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.querySelector('#screen').scrollWidth, document.querySelector('#screen').clientWidth]);
      assert.ok(o[0] <= o[1] && o[2] <= o[3], 'overflow di ' + t + ' ' + o.join('/'));
    }
  });
  await test('dua aplikasi di alamat dasar yang sama (dua outlet) tidak berbagi data HP', async () => {
    const before = await page.evaluate(() => Object.keys(localStorage).filter(k => /^stok\./.test(k)).sort());
    assert.ok(before.length > 0 && before.every(k => /^stok\.[a-z0-9]+\./.test(k)), 'kunci tanpa awalan: ' + before.join(','));
    const p2 = await ctx.newPage();
    await p2.route('**/js/config.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.APP_CONFIG = ' + JSON.stringify({ API_URL: srv.apiUrl + '?outlet=lain' }) + ';' }));
    await p2.goto(srv.url); await p2.waitForSelector('#nav button');
    assert.equal(await p2.inputValue('#staff'), '', 'nama staf outlet lain terbawa');
    assert.ok(!(await p2.textContent('#banner')).includes('kiriman'), 'antrean outlet lain terbawa');
    await p2.selectOption('#staff', 'Ayu');
    await p2.close();
    assert.equal(await page.inputValue('#staff'), 'Kepala toko');
    const after = await page.evaluate(() => Object.keys(localStorage).filter(k => /^stok\./.test(k)).sort());
    assert.ok(after.length > before.length, 'aplikasi kedua harus memakai kunci sendiri');
    assert.deepEqual(after.filter(k => before.includes(k)), before);
  });
  await ctx.close();

  await test('service worker: halaman tetap terbuka tanpa internet dan memakai data terakhir', async () => {
    const o = await openApp(browser, srv, { sw: true });
    await o.page.evaluate(() => navigator.serviceWorker.ready);
    await o.page.waitForFunction(() => caches.keys().then(ks => ks.length > 0 && caches.open(ks[0]).then(c => c.keys()).then(r => r.length >= 8)), null, { timeout: 8000 });
    await o.ctx.setOffline(true);
    await o.page.reload(); await o.page.waitForSelector('#nav button', { timeout: 8000 });
    assert.equal((await o.page.$$('#nav button')).length, 5);
    assert.ok((await o.page.$$('#screen .row')).length >= 5, 'stok terakhir tampil dari simpanan HP');
    await o.page.waitForFunction(() => /Offline/.test(document.querySelector('#conn').textContent), null, { timeout: 8000 });
    await o.ctx.close();
  });

  console.log('Kode tim dan layar desktop');
  const srvKey = await start({ appKey: 'tim-rahasia', latency: 50 });
  await test('APP_KEY aktif: layar kode tim, salah ditolak, benar masuk dan diingat', async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 800 } }); const p = await ctx2.newPage();
    await p.goto(srvKey.url); await p.waitForSelector('#teamkey');
    await p.fill('#teamkey', 'salah'); await p.click('[data-act=savekey]'); await p.waitForSelector('.gate .over');
    assert.match(await p.textContent('.gate'), /Kode tim salah/);
    await p.fill('#teamkey', 'tim-rahasia'); await p.click('[data-act=savekey]'); await p.waitForSelector('#nav button');
    await p.reload(); await p.waitForSelector('#nav button');
    await ctx2.close();
  });
  const srvNo = await start({ noApi: true, noSeed: true });
  await test('API_URL kosong menampilkan petunjuk setup, bukan layar rusak', async () => {
    const ctx3 = await browser.newContext(); const p = await ctx3.newPage(); await p.goto(srvNo.url);
    await p.waitForSelector('.gate'); assert.match(await p.textContent('.gate'), /Belum terhubung ke Google Sheet/); await ctx3.close();
  });
  await test('tampilan desktop tetap rapi (kolom tengah)', async () => {
    const ctx4 = await browser.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx4.newPage(); await p.goto(srvKey.url);
    await p.waitForSelector('#teamkey'); await p.fill('#teamkey', 'tim-rahasia'); await p.click('[data-act=savekey]'); await p.waitForSelector('#nav button');
    const w = await p.$eval('#app', e => e.getBoundingClientRect().width); assert.ok(w <= 560.5);
    await shot(p, '07-desktop'); await ctx4.close();
  });

  srv.close(); srvKey.close(); srvNo.close(); await browser.close();
  console.log('\n' + passed + ' pengujian lulus' + (process.exitCode ? ', ADA YANG GAGAL' : ' (SEMUA OK)'));
})().catch(e => { console.error(e); process.exit(1); });
