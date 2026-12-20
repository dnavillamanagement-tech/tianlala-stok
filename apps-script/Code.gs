/**
 * Stok Tianlala - backend Google Apps Script (terikat ke Google Sheet TIANLALA_STOK_DB).
 *
 * Aplikasi web staf (GitHub Pages) memanggil URL web app ini. Semua aturan stok dihitung di sini,
 * bukan di HP: FIFO per layer SO, konversi karton ke unit dapur, toleransi opname, kode kepala toko.
 * Harga tidak pernah dikirim ke aplikasi staf.
 *
 * Tab yang dibaca/ditulis: Config, Staf, Master_Bahan, SO_Pusat, Saldo_Awal, Penerimaan,
 * Layer_FIFO, Pergerakan, Opname. Rekap_Bulanan hanya berisi rumus.
 */

var TAB = {
  CONFIG: 'Config', STAF: 'Staf', MASTER: 'Master_Bahan', SO: 'SO_Pusat', SALDO: 'Saldo_Awal',
  TERIMA: 'Penerimaan', LAYER: 'Layer_FIFO', LEDGER: 'Pergerakan', OPNAME: 'Opname'
};
var NCOL = { LAYER: 8, LEDGER: 17, TERIMA: 10, OPNAME: 15 };
var EPS = 1e-6;
var DEDUP_ROWS = 1000;
var MAX_LINES = 80;
var CODE_FAIL_MAX = 8;
var CODE_FAIL_TTL = 600;
var LOG_TAB = 'Log_API';
var LOG_MAX = 3000;

/* ---------------------------------------------------------------- menu */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Stok Tianlala')
    .addItem('Proses Saldo Awal', 'prosesSaldoAwal')
    .addItem('Cek konsistensi stok', 'cekKonsistensi')
    .addToUi();
}

/* ---------------------------------------------------------------- web app */

function doGet(e) {
  var p = (e && e.parameter) || {};
  var res = handle_({ action: p.action || 'ping', key: p.k || '' });
  delete res._err;
  return out_(res);
}

/* Setiap kiriman dari aplikasi (terima, out gudang, pakai, opname) dicatat di tab Log_API beserta hasilnya,
 * termasuk yang ditolak atau error. Kode tim dan kode kepala toko tidak pernah dicatat. */
function doPost(e) {
  var t0 = Date.now(), req = {}, res;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    res = { ok: false, code: 'BAD', msg: 'Permintaan tidak terbaca.' };
    logApi_({ action: '?' }, res, t0);
    return out_(res);
  }
  res = handle_(req);
  logApi_(req, res, t0);
  delete res._err;
  return out_(res);
}

function handle_(req) {
  try {
    return route_(req);
  } catch (err) {
    return { ok: false, code: 'ERR', msg: 'Terjadi kesalahan di server: ' + (err && err.message ? err.message : err),
             _err: String(err && err.stack ? err.stack : err).slice(0, 1500) };
  }
}

function respond_(req) {
  var res = handle_(req);
  delete res._err;
  return out_(res);
}

function logApi_(req, res, t0) {
  try {
    if (!req || req.action === 'state' || req.action === 'ping') return;
    var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(LOG_TAB);
    if (!sh) {
      sh = ss.insertSheet(LOG_TAB);
      sh.getRange(1, 1, 1, 10).setValues([['Waktu', 'Aksi', 'Staf', 'Lokasi / No. SO', 'Jumlah baris', 'Hasil', 'Pesan ke aplikasi', 'Durasi (detik)', 'ID kirim', 'Detail error (untuk perbaikan)']]);
      sh.setFrozenRows(1);
    }
    var hasil = res.ok ? (res.duplicate ? 'OK (sudah pernah tersimpan)' : 'OK') : 'DITOLAK' + (res.code ? ' (' + res.code + ')' : '');
    sh.appendRow([new Date(), safe_(req.action), safe_(req.staff), safe_(req.loc || req.so), Array.isArray(req.lines) ? req.lines.length : '',
      hasil, safe_(res.msg), Math.round((Date.now() - t0) / 100) / 10, safe_(req.sid), safe_(res._err)]);
    if (sh.getLastRow() > LOG_MAX + 500) sh.deleteRows(2, 500);
  } catch (e) { /* pencatatan tidak boleh menggagalkan kiriman */ }
}
function safe_(v) {
  var s = String(v == null ? '' : v).slice(0, 1500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function route_(req) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = readConfig_(ss);
  var key = String(cfg.APP_KEY == null ? '' : cfg.APP_KEY).trim();
  var action = String(req.action || '');
  if (action === 'ping') return { ok: true, needsKey: key !== '', outlet: String(cfg.NAMA_OUTLET || 'Tianlala') };
  if (key && String(req.key || '') !== key) return { ok: false, code: 'KEY', msg: 'Kode tim salah atau belum diisi.' };
  if (action === 'state') return { ok: true, state: buildState_(loadCtx_(ss, cfg)) };
  var ops = { terima: opTerima_, keluar: opKeluar_, pakai: opPakai_, opname: opOpname_ };
  if (!ops[action]) return { ok: false, code: 'BAD', msg: 'Aksi tidak dikenal.' };

  var sid = String(req.sid || '');
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(sid)) return { ok: false, code: 'BAD', msg: 'ID kirim tidak valid. Muat ulang aplikasi.' };
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
  } catch (err) {
    return { ok: false, code: 'BUSY', retry: true, msg: 'Server sedang sibuk. Coba lagi sebentar.' };
  }
  try {
    if (seenSid_(ss, sid)) {
      return { ok: true, duplicate: true, msg: 'Data ini sudah tersimpan sebelumnya.', state: buildState_(loadCtx_(ss, cfg)) };
    }
    var ctx = loadCtx_(ss, cfg);
    var res = ops[action](ctx, req, sid);
    if (!res.ok) return res;
    flush_(ctx);
    SpreadsheetApp.flush();
    res.state = buildState_(loadCtx_(ss, cfg));
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------------------------------------------- helpers */

function now_() { return new Date(); }

function num_(v) {
  if (typeof v === 'number') return v;
  if (v === '' || v === null || v === undefined || v instanceof Date) return NaN;
  var s = String(v).trim().replace(/\s/g, '');
  if (s.indexOf(',') > -1 && s.indexOf('.') > -1) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  return s === '' ? NaN : Number(s);
}

function pad_(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }

function fmt_(n, maxDec) {
  if (maxDec == null) maxDec = 2;
  var neg = n < 0; n = Math.abs(n);
  var f = Math.pow(10, maxDec); n = Math.round(n * f) / f;
  var parts = String(n).split('.');
  var ip = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + ip + (parts[1] ? ',' + parts[1] : '');
}

function rp_(n) { return (n < 0 ? '-' : '') + 'Rp ' + fmt_(Math.abs(Math.round(n)), 0); }

function toMs_(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return Math.round((v - 25569) * 86400000);
  var t = Date.parse(String(v));
  return isNaN(t) ? 0 : t;
}

function dayKey_(ms, tz) { return Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd'); }

function sheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('Tab ' + name + ' tidak ditemukan di Sheet.');
  return sh;
}

/** Baris terakhir yang kolom A-nya terisi, dan angka ID terbesar (mis. M00012 -> 12). */
function scan_(sh) {
  var max = sh.getMaxRows();
  var v = sh.getRange(1, 1, max, 1).getValues();
  var last = 1, maxN = 0;
  for (var i = 0; i < v.length; i++) {
    var x = v[i][0];
    if (x !== '' && x !== null && x !== undefined) {
      last = i + 1;
      if (i > 0) { var m = String(x).match(/(\d+)(?!.*\d)/); if (m) maxN = Math.max(maxN, parseInt(m[1], 10)); }
    }
  }
  return { last: last, maxN: maxN };
}

function readRows_(sh, ncol, scan) {
  scan = scan || scan_(sh);
  return scan.last > 1 ? sh.getRange(2, 1, scan.last - 1, ncol).getValues() : [];
}

function appendRows_(sh, rows, ncol) {
  if (!rows.length) return;
  var start = scan_(sh).last + 1, need = start + rows.length - 1;
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows() + 200);
  sh.getRange(start, 1, rows.length, ncol).setValues(rows);
}

function readConfig_(ss) {
  var sh = sheet_(ss, TAB.CONFIG), v = sh.getRange(1, 1, Math.max(2, sh.getLastRow()), 2).getValues(), c = {};
  for (var i = 1; i < v.length; i++) { var k = String(v[i][0]).trim(); if (k) c[k] = v[i][1]; }
  return c;
}

/* ---------------------------------------------------------------- memuat data */

function loadCtx_(ss, cfg) {
  var tz = ss.getSpreadsheetTimeZone();
  var ctx = { ss: ss, cfg: cfg, tz: tz, items: [], bySku: {}, layers: [], newLayers: [], dirtyLayers: false,
              ledgerRows: [], terimaRows: [], opnameRows: [], staff: [] };

  var mrows = readRows_(sheet_(ss, TAB.MASTER), 12);
  mrows.forEach(function (r) {
    var sku = num_(r[0]); if (!sku) return;
    if (String(r[11]).trim().toLowerCase() === 'tidak') return;
    var it = { sku: sku, name: String(r[1]), cat: String(r[2]), spec: String(r[3]), unit: String(r[4]),
               uBase: num_(r[5]), base: String(r[6]), ctn: num_(r[7]), price: num_(r[9]), minU: num_(r[10]) || 0 };
    if (!(it.uBase > 0) || !(it.ctn > 0)) return;
    ctx.items.push(it); ctx.bySku[sku] = it;
  });

  var srows = readRows_(sheet_(ss, TAB.STAF), 2);
  srows.forEach(function (r) {
    var n = String(r[0]).trim();
    if (n && String(r[1]).trim().toLowerCase() !== 'tidak') ctx.staff.push(n);
  });

  var lsh = sheet_(ss, TAB.LAYER), lscan = scan_(lsh);
  ctx.layerSheet = lsh; ctx.layerRaw = readRows_(lsh, NCOL.LAYER, lscan); ctx.maxLayerN = lscan.maxN;
  ctx.layerRaw.forEach(function (r, i) {
    if (r[0] === '' || r[0] === null) return;
    ctx.layers.push({ row: i, id: String(r[0]), n: parseInt(String(r[0]).replace(/\D/g, ''), 10) || 0, sku: num_(r[1]),
      loc: String(r[2]), ms: toMs_(r[3]), qty0: num_(r[4]), qty: num_(r[5]), cost: num_(r[6]), ref: String(r[7] || ''), isNew: false, dirty: false });
  });

  ctx.ledgerSheet = sheet_(ss, TAB.LEDGER);
  ctx.ledgerScan = scan_(ctx.ledgerSheet); ctx.maxLedgerN = ctx.ledgerScan.maxN;
  ctx.terimaSheet = sheet_(ss, TAB.TERIMA);
  ctx.terimaScan = scan_(ctx.terimaSheet);
  ctx.opnameSheet = sheet_(ss, TAB.OPNAME);
  ctx.opnameScan = scan_(ctx.opnameSheet);
  ctx.maxOpnameN = 0;
  if (ctx.opnameScan.last > 1) {
    ctx.opnameSheet.getRange(2, 3, ctx.opnameScan.last - 1, 1).getValues().forEach(function (r) {
      var m = String(r[0]).match(/^OPN-(\d+)$/); if (m) ctx.maxOpnameN = Math.max(ctx.maxOpnameN, parseInt(m[1], 10));
    });
  }
  return ctx;
}

function loadSO_(ctx) {
  var ss = ctx.ss;
  var rows = readRows_(sheet_(ss, TAB.SO), 6);
  var rr = readRows_(ctx.terimaSheet, NCOL.TERIMA, ctx.terimaScan), recv = {}, lastPrice = {};
  rr.forEach(function (r) {
    var k = String(r[2]).trim() + '|' + num_(r[3]);
    recv[k] = (recv[k] || 0) + (num_(r[5]) || 0);
    lastPrice[num_(r[3])] = num_(r[6]);
  });
  var docs = {}, order = [];
  rows.forEach(function (r) {
    var no = String(r[0]).trim(), sku = num_(r[2]), qty = num_(r[3]);
    if (!no || !sku || !(qty > 0)) return;
    var price = num_(r[4]), d = docs[no];
    if (!d) { d = docs[no] = { no: no, ms: 0, lines: {}, skus: [] }; order.push(no); }
    var ms = toMs_(r[1]); if (ms && (!d.ms || ms < d.ms)) d.ms = ms;
    var l = d.lines[sku];
    if (!l) { l = d.lines[sku] = { sku: sku, qty: 0, pricedQty: 0, value: 0, closed: false }; d.skus.push(sku); }
    l.qty += qty;
    if (price > 0) { l.pricedQty += qty; l.value += qty * price; }
    if (String(r[5]).trim() !== '') l.closed = true;
  });
  order.forEach(function (no) {
    var d = docs[no];
    d.skus.forEach(function (sku) {
      var l = d.lines[sku];
      l.price = l.pricedQty > 0 ? l.value / l.pricedQty : 0;
      l.noPrice = l.pricedQty < l.qty - EPS;
      l.recv = recv[no + '|' + sku] || 0;
      l.sisa = l.closed ? 0 : Math.max(0, l.qty - l.recv);
    });
  });
  return { docs: docs, order: order, lastPrice: lastPrice };
}

/* ---------------------------------------------------------------- layer FIFO */

function layersOf_(ctx, sku, loc) {
  return ctx.layers.filter(function (l) { return l.sku === sku && l.loc === loc && l.qty > EPS; })
    .sort(function (a, b) { return a.ms - b.ms || a.n - b.n; });
}

function stockOf_(ctx, sku, loc) {
  return layersOf_(ctx, sku, loc).reduce(function (s, l) { return s + l.qty; }, 0);
}

function addLayer_(ctx, o) {
  for (var i = 0; i < ctx.layers.length; i++) {
    var l = ctx.layers[i];
    if (l.sku === o.sku && l.loc === o.loc && Math.abs(l.ms - o.ms) < 1000 && Math.abs(l.cost - o.cost) < 1e-9 && l.ref === o.ref) {
      l.qty += o.qty; l.qty0 += o.qty; l.dirty = true; return l;
    }
  }
  var n = ++ctx.maxLayerN;
  var layer = { row: -1, id: 'L' + pad_(n, 4), n: n, sku: o.sku, loc: o.loc, ms: o.ms, qty0: o.qty, qty: o.qty, cost: o.cost, ref: o.ref, isNew: true, dirty: false };
  ctx.layers.push(layer);
  return layer;
}

function fifoOut_(ctx, sku, loc, qty) {
  var need = qty, parts = [], cost = 0;
  layersOf_(ctx, sku, loc).forEach(function (l) {
    if (need <= EPS) return;
    var t = Math.min(l.qty, need);
    parts.push({ layer: l, qty: t, cost: l.cost }); cost += t * l.cost; need -= t;
  });
  return { parts: parts, cost: cost, short: need > EPS ? need : 0 };
}

function commitOut_(r) {
  r.parts.forEach(function (p) { p.layer.qty = Math.max(0, p.layer.qty - p.qty); p.layer.dirty = true; });
}

function latestCost_(ctx, it) {
  var best = null;
  ctx.layers.forEach(function (l) {
    if (l.sku !== it.sku) return;
    if (!best || l.ms > best.ms || (l.ms === best.ms && l.n > best.n)) best = l;
  });
  return best ? best.cost : (it.price > 0 ? it.price / it.ctn : 0);
}

function partsText_(it, parts) {
  return parts.map(function (p) { return fmt_(p.qty / it.uBase, 3) + ' ' + it.unit + ' @ ' + rp_(p.cost * it.uBase) + ' (' + p.layer.id + ')'; }).join(' + ');
}

function partsTextCtn_(it, parts) {
  return parts.map(function (p) { return fmt_(p.qty / it.ctn, 3) + ' CTN @ ' + rp_(p.cost * it.ctn) + ' (' + p.layer.id + ')'; }).join(' + ');
}

/* ---------------------------------------------------------------- menulis */

function addLedger_(ctx, o) {
  var id = 'M' + pad_(++ctx.maxLedgerN, 5);
  ctx.ledgerRows.push([id, new Date(o.ms), o.type, o.staff, o.it.sku, o.it.name, o.it.cat, o.from || '', o.to || '',
    o.qty, o.qtyShow, o.value, o.efek, o.detail || '', o.note || '', o.ref || '', o.sid || '']);
}

function flush_(ctx) {
  var sh = ctx.layerSheet;
  var dirty = ctx.layers.some(function (l) { return !l.isNew && l.dirty; });
  if (dirty && ctx.layerRaw.length) {
    ctx.layers.forEach(function (l) { if (!l.isNew && l.dirty) { ctx.layerRaw[l.row][4] = l.qty0; ctx.layerRaw[l.row][5] = l.qty; } });
    sh.getRange(2, 5, ctx.layerRaw.length, 2).setValues(ctx.layerRaw.map(function (r) { return [r[4], r[5]]; }));
  }
  var fresh = ctx.layers.filter(function (l) { return l.isNew; }).map(function (l) {
    return [l.id, l.sku, l.loc, new Date(l.ms), l.qty0, l.qty, l.cost, l.ref];
  });
  appendRows_(sh, fresh, NCOL.LAYER);
  appendRows_(ctx.terimaSheet, ctx.terimaRows, NCOL.TERIMA);
  appendRows_(ctx.ledgerSheet, ctx.ledgerRows, NCOL.LEDGER);
  appendRows_(ctx.opnameSheet, ctx.opnameRows, NCOL.OPNAME);
}

function seenSid_(ss, sid) {
  var pairs = [[TAB.LEDGER, NCOL.LEDGER], [TAB.OPNAME, NCOL.OPNAME]];
  for (var p = 0; p < pairs.length; p++) {
    var sh = sheet_(ss, pairs[p][0]), last = scan_(sh).last;
    if (last < 2) continue;
    var from = Math.max(2, last - DEDUP_ROWS + 1);
    var v = sh.getRange(from, pairs[p][1], last - from + 1, 1).getValues();
    for (var i = 0; i < v.length; i++) if (String(v[i][0]) === sid) return true;
  }
  return false;
}

/* ---------------------------------------------------------------- state untuk aplikasi (tanpa harga) */

function buildState_(ctx) {
  var tz = ctx.tz, cfg = ctx.cfg;
  var so = loadSO_(ctx);
  var items = ctx.items.map(function (it) {
    return { sku: it.sku, name: it.name, cat: it.cat, spec: it.spec, unit: it.unit, uBase: it.uBase, base: it.base,
             ctn: it.ctn, minU: it.minU, g: stockOf_(ctx, it.sku, 'gudang'), d: stockOf_(ctx, it.sku, 'dapur') };
  });
  var openSO = so.order.map(function (no) { return so.docs[no]; }).filter(function (d) {
    return d.skus.some(function (s) { return d.lines[s].sisa > EPS && ctx.bySku[s]; });
  }).sort(function (a, b) { return (a.ms || 0) - (b.ms || 0); }).map(function (d) {
    return {
      no: d.no, date: d.ms ? Utilities.formatDate(new Date(d.ms), tz, 'yyyy-MM-dd') : '',
      lines: d.skus.filter(function (s) { return ctx.bySku[s]; }).map(function (s) {
        var l = d.lines[s]; return { sku: s, qty: l.qty, recv: l.recv, sisa: l.sisa, np: l.noPrice, closed: l.closed };
      })
    };
  });

  var pakaiToday = null, led = ctx.ledgerScan.last > 1 ? ctx.ledgerSheet.getRange(Math.max(2, ctx.ledgerScan.last - 299), 1, ctx.ledgerScan.last - Math.max(2, ctx.ledgerScan.last - 299) + 1, NCOL.LEDGER).getValues() : [];
  var today = dayKey_(now_().getTime(), tz), skus = {}, by = '', at = 0;
  led.forEach(function (r) {
    if (r[2] === 'PAKAI' && r[14] === 'Catatan harian' && dayKey_(toMs_(r[1]), tz) === today) { skus[r[4]] = 1; by = String(r[3]); at = Math.max(at, toMs_(r[1])); }
  });
  if (by) pakaiToday = { by: by, at: at, n: Object.keys(skus).length };

  return {
    outlet: String(cfg.NAMA_OUTLET || 'Tianlala'), tz: tz, serverTime: now_().getTime(),
    tolerance: tolerance_(cfg), staff: ctx.staff, items: items, so: openSO, pakaiToday: pakaiToday
  };
}

function tolerance_(cfg) { var t = num_(cfg.TOLERANSI_UNIT); return t >= 0 ? t : 1; }

/* ---------------------------------------------------------------- validasi umum */

function checkStaff_(ctx, req) {
  var name = String(req.staff || '').trim();
  if (!name) return { err: 'Pilih nama staf dulu.' };
  var hit = ctx.staff.filter(function (s) { return s.toLowerCase() === name.toLowerCase(); })[0];
  if (!hit) return { err: 'Nama staf tidak dikenal. Muat ulang aplikasi.' };
  return { name: hit };
}

function mergeLines_(raw, field, opts) {
  if (!Array.isArray(raw) || !raw.length) return { err: 'Belum ada barang dipilih.' };
  if (raw.length > MAX_LINES) return { err: 'Terlalu banyak baris dalam satu kiriman.' };
  var map = {}, order = [];
  for (var i = 0; i < raw.length; i++) {
    var sku = num_(raw[i] && raw[i].sku), q = num_(raw[i] && raw[i][field]);
    if (!sku || !isFinite(q)) return { err: 'Ada baris yang tidak valid.' };
    if (opts.allowZero ? q < 0 : q <= 0) { if (opts.skipEmpty && q === 0) continue; return { err: 'Jumlah harus lebih dari 0.' }; }
    if (opts.integer && Math.abs(q - Math.round(q)) > 1e-9) return { err: 'Jumlah karton harus bilangan bulat.' };
    if (q > 100000) return { err: 'Jumlah terlalu besar.' };
    if (!map[sku]) { map[sku] = { sku: sku, q: 0, reason: String((raw[i] && raw[i].reason) || '').trim().slice(0, 120) }; order.push(sku); }
    if (opts.replace) { map[sku].q = q; map[sku].reason = String((raw[i] && raw[i].reason) || '').trim().slice(0, 120); } else map[sku].q += q;
  }
  if (!order.length) return { err: 'Belum ada barang dipilih.' };
  return { lines: order.map(function (s) { return map[s]; }) };
}

/* ---------------------------------------------------------------- terima dari pusat */

function opTerima_(ctx, req, sid) {
  var st = checkStaff_(ctx, req); if (st.err) return { ok: false, msg: st.err };
  var noSO = String(req.so || '').trim();
  if (!noSO) return { ok: false, msg: 'Pilih nomor SO terlebih dahulu.' };
  var m = mergeLines_(req.lines, 'ctn', { integer: true }); if (m.err) return { ok: false, msg: m.err };
  var so = loadSO_(ctx), doc = so.docs[noSO];
  if (!doc) return { ok: false, msg: noSO + ' belum ada di SO_Pusat. Minta akunting menginputnya.' };
  var i, l, it;
  for (i = 0; i < m.lines.length; i++) {
    it = ctx.bySku[m.lines[i].sku]; l = doc.lines[m.lines[i].sku];
    if (!it) return { ok: false, msg: 'Barang tidak dikenal (SKU ' + m.lines[i].sku + ').' };
    if (!l) return { ok: false, msg: it.name + ' tidak ada di ' + doc.no + '. Minta akunting menambahkannya di SO_Pusat.' };
    if (l.noPrice) return { ok: false, msg: 'Harga ' + it.name + ' di ' + doc.no + ' belum diisi akunting. Minta akunting melengkapi SO_Pusat.' };
    if (l.closed) return { ok: false, msg: it.name + ' di ' + doc.no + ' sudah ditutup oleh akunting.' };
    if (m.lines[i].q > l.sisa + EPS) return { ok: false, msg: it.name + ': melebihi sisa SO (' + fmt_(l.sisa) + ' CTN).' };
  }
  var ms = now_().getTime(), totalCtn = 0, rid = ctx.terimaScan.maxN;
  m.lines.forEach(function (ln) {
    var it2 = ctx.bySku[ln.sku], sl = doc.lines[ln.sku], price = sl.price, ctn = ln.q;
    var prev = so.lastPrice[it2.sku], pct = prev > 0 ? (price / prev - 1) * 100 : null;
    addLayer_(ctx, { sku: it2.sku, loc: 'gudang', ms: ms, qty: ctn * it2.ctn, cost: price / it2.ctn, ref: doc.no });
    ctx.terimaRows.push(['R' + pad_(++rid, 4), new Date(ms), doc.no, it2.sku, it2.name, ctn, price, ctn * price, st.name, sid]);
    addLedger_(ctx, { ms: ms, type: 'TERIMA', staff: st.name, it: it2, to: 'gudang', qty: ctn * it2.ctn, qtyShow: fmt_(ctn) + ' CTN',
      value: ctn * price, efek: ctn * price,
      detail: fmt_(ctn) + ' CTN @ ' + rp_(price) + ' (harga dari SO)' + (pct !== null && Math.abs(pct) > 0.05 ? ', ' + (pct >= 0 ? '+' : '') + fmt_(pct, 1) + '% vs penerimaan sebelumnya' : ''),
      ref: doc.no, sid: sid });
    sl.recv += ctn; sl.sisa = Math.max(0, sl.sisa - ctn); so.lastPrice[it2.sku] = price; totalCtn += ctn;
  });
  var kurang = doc.skus.filter(function (s) { return doc.lines[s].sisa > EPS && ctx.bySku[s]; }).length;
  return { ok: true, status: kurang ? 'Sebagian' : 'Lengkap',
    msg: doc.no + ': ' + m.lines.length + ' barang, ' + fmt_(totalCtn) + ' CTN masuk gudang.' + (kurang ? ' ' + kurang + ' barang masih kurang dari SO.' : ' SO lengkap.') };
}

/* ---------------------------------------------------------------- keluar gudang */

function opKeluar_(ctx, req, sid) {
  var st = checkStaff_(ctx, req); if (st.err) return { ok: false, msg: st.err };
  var m = mergeLines_(req.lines, 'ctn', { integer: true }); if (m.err) return { ok: false, msg: m.err };
  var i, it, r;
  for (i = 0; i < m.lines.length; i++) {
    it = ctx.bySku[m.lines[i].sku]; if (!it) return { ok: false, msg: 'Barang tidak dikenal (SKU ' + m.lines[i].sku + ').' };
    r = fifoOut_(ctx, it.sku, 'gudang', m.lines[i].q * it.ctn);
    if (r.short > EPS) return { ok: false, msg: it.name + ': stok gudang kurang ' + fmt_(r.short / it.ctn) + ' CTN.' };
  }
  var ms = now_().getTime();
  m.lines.forEach(function (ln) {
    var it2 = ctx.bySku[ln.sku], r2 = fifoOut_(ctx, it2.sku, 'gudang', ln.q * it2.ctn);
    commitOut_(r2);
    r2.parts.forEach(function (p) { addLayer_(ctx, { sku: it2.sku, loc: 'dapur', ms: p.layer.ms, qty: p.qty, cost: p.cost, ref: p.layer.ref }); });
    addLedger_(ctx, { ms: ms, type: 'KELUAR_GUDANG', staff: st.name, it: it2, from: 'gudang', to: 'dapur', qty: ln.q * it2.ctn,
      qtyShow: fmt_(ln.q) + ' CTN', value: r2.cost, efek: 0,
      detail: partsTextCtn_(it2, r2.parts) + ' \u2192 ' + fmt_(ln.q * it2.ctn / it2.uBase, 3) + ' ' + it2.unit + ' terbuka di dapur', sid: sid });
  });
  return { ok: true, msg: m.lines.length + ' barang keluar gudang, otomatis jadi unit terbuka di dapur.' };
}

/* ---------------------------------------------------------------- pakai harian */

function opPakai_(ctx, req, sid) {
  var st = checkStaff_(ctx, req); if (st.err) return { ok: false, msg: st.err };
  var m = mergeLines_(req.lines, 'qty', {}); if (m.err) return { ok: false, msg: m.err };
  var i, it, r;
  for (i = 0; i < m.lines.length; i++) {
    it = ctx.bySku[m.lines[i].sku]; if (!it) return { ok: false, msg: 'Barang tidak dikenal (SKU ' + m.lines[i].sku + ').' };
    r = fifoOut_(ctx, it.sku, 'dapur', m.lines[i].q * it.uBase);
    if (r.short > EPS) return { ok: false, msg: it.name + ': stok dapur hanya ' + fmt_(stockOf_(ctx, it.sku, 'dapur') / it.uBase, 3) + ' ' + it.unit + '. Catat dulu barang keluar gudang.' };
  }
  var ms = now_().getTime();
  m.lines.forEach(function (ln) {
    var it2 = ctx.bySku[ln.sku], r2 = fifoOut_(ctx, it2.sku, 'dapur', ln.q * it2.uBase);
    commitOut_(r2);
    addLedger_(ctx, { ms: ms, type: 'PAKAI', staff: st.name, it: it2, from: 'dapur', qty: ln.q * it2.uBase,
      qtyShow: fmt_(ln.q, 3) + ' ' + it2.unit, value: r2.cost, efek: -r2.cost, detail: partsText_(it2, r2.parts), note: 'Catatan harian', sid: sid });
  });
  return { ok: true, msg: 'Pakai tercatat: ' + m.lines.length + ' barang.' };
}

/* ---------------------------------------------------------------- opname */

function codeBlocked_() {
  var c = CacheService.getScriptCache().get('codefail');
  return c && parseInt(c, 10) >= CODE_FAIL_MAX;
}

function codeFailed_() {
  var cache = CacheService.getScriptCache(), n = parseInt(cache.get('codefail') || '0', 10) + 1;
  cache.put('codefail', String(n), CODE_FAIL_TTL);
}

function opOpname_(ctx, req, sid) {
  var st = checkStaff_(ctx, req); if (st.err) return { ok: false, msg: st.err };
  var loc = String(req.loc || '');
  if (loc !== 'dapur' && loc !== 'gudang') return { ok: false, msg: 'Lokasi opname tidak valid.' };
  var real = String(ctx.cfg.KODE_KEPALA == null ? '' : ctx.cfg.KODE_KEPALA).trim();
  if (!real) return { ok: false, msg: 'Kode kepala toko belum diisi di tab Config.' };
  if (codeBlocked_()) return { ok: false, code: 'LOCKED', msg: 'Terlalu banyak kode salah. Coba lagi beberapa menit lagi.' };
  if (String(req.code == null ? '' : req.code).trim() !== real) { codeFailed_(); return { ok: false, code: 'CODE', msg: 'Kode kepala toko salah.' }; }
  var m = mergeLines_(req.lines, 'count', { allowZero: true, replace: true }); if (m.err) return { ok: false, msg: m.err };

  var tol = tolerance_(ctx.cfg), ms = now_().getTime(), oid = 'OPN-' + pad_(ctx.maxOpnameN + 1, 4);
  var gud = loc === 'gudang', plan = [], i;
  for (i = 0; i < m.lines.length; i++) {
    var it = ctx.bySku[m.lines[i].sku]; if (!it) return { ok: false, msg: 'Barang tidak dikenal (SKU ' + m.lines[i].sku + ').' };
    if (gud && Math.abs(m.lines[i].q - Math.round(m.lines[i].q)) > 1e-9) return { ok: false, msg: it.name + ': hitungan gudang harus karton utuh.' };
    var size = gud ? it.ctn : it.uBase, system = stockOf_(ctx, it.sku, loc), count = m.lines[i].q * size, diff = count - system, a = Math.abs(diff);
    var kind = a < 1e-4 ? 'Cocok' : (!gud && a <= tol * it.uBase + 1e-6) ? 'Wajar' : 'Selisih';
    if (kind === 'Selisih' && !m.lines[i].reason) return { ok: false, msg: it.name + ': selisih di atas batas wajib diberi alasan.' };
    plan.push({ it: it, size: size, system: system, count: count, diff: diff, kind: kind, reason: m.lines[i].reason });
  }

  var nWajar = 0, nSel = 0, total = 0;
  plan.forEach(function (p, idx) {
    var it2 = p.it, unitLabel = gud ? 'CTN' : it2.unit, efek = 0;
    if (p.kind !== 'Cocok') {
      var wajar = p.kind === 'Wajar'; if (wajar) nWajar++; else nSel++;
      var type = wajar ? 'SELISIH_WAJAR' : 'SELISIH_OPNAME';
      var note = wajar ? 'Selisih wajar opname (\u2264 ' + fmt_(tol) + ' unit)' : (p.diff < 0 ? 'Opname kurang: ' : 'Opname lebih: ') + p.reason;
      if (p.diff < 0) {
        var r = fifoOut_(ctx, it2.sku, loc, -p.diff); commitOut_(r); efek = -r.cost;
        addLedger_(ctx, { ms: ms, type: type, staff: st.name, it: it2, from: loc, qty: -p.diff, qtyShow: fmt_(-p.diff / p.size, 3) + ' ' + unitLabel,
          value: r.cost, efek: efek, detail: gud ? partsTextCtn_(it2, r.parts) : partsText_(it2, r.parts), note: note, ref: oid, sid: sid });
      } else {
        var cost = latestCost_(ctx, it2);
        addLayer_(ctx, { sku: it2.sku, loc: loc, ms: ms, qty: p.diff, cost: cost, ref: oid }); efek = p.diff * cost;
        addLedger_(ctx, { ms: ms, type: type, staff: st.name, it: it2, to: loc, qty: p.diff, qtyShow: '+' + fmt_(p.diff / p.size, 3) + ' ' + unitLabel,
          value: efek, efek: efek, detail: '+' + fmt_(p.diff / p.size, 3) + ' ' + unitLabel + ' @ harga terbaru ' + rp_(cost * p.size), note: note, ref: oid, sid: sid });
      }
      total += efek;
    }
    ctx.opnameRows.push([oid + '-' + (idx + 1), new Date(ms), oid, st.name, loc, it2.sku, it2.name, unitLabel,
      p.system / p.size, p.count / p.size, p.diff / p.size, p.kind, efek, p.reason, sid]);
  });
  var msg = gud ? 'Opname gudang disetujui: ' + nSel + ' selisih disesuaikan.'
    : 'Opname dapur disetujui: ' + nWajar + ' selisih wajar (\u2264 ' + fmt_(tol) + ' unit)' + (nSel ? ', ' + nSel + ' selisih di atas batas.' : '.');
  return { ok: true, msg: msg, nWajar: nWajar, nSelisih: nSel, opname: oid };
}

/* ---------------------------------------------------------------- saldo awal (menu) */

function prosesSaldoAwal() {
  var ui = SpreadsheetApp.getUi(), ss = SpreadsheetApp.getActiveSpreadsheet(), cfg = readConfig_(ss);
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (e) { ui.alert('Server sibuk', 'Coba lagi sebentar.', ui.ButtonSet.OK); return; }
  try {
    var ctx = loadCtx_(ss, cfg), sh = sheet_(ss, TAB.SALDO), scan = scan_(sh), rows = readRows_(sh, 8, scan);
    var cut = cfg.TGL_SALDO_AWAL ? toMs_(cfg.TGL_SALDO_AWAL) : 0, ms0 = now_().getTime(), tz = ctx.tz;
    var done = 0, skipped = [], marks = [], fallback = 0;
    rows.forEach(function (r, i) {
      marks.push([r[7]]);
      if (String(r[7]).trim() !== '') return;
      var sku = num_(r[0]); if (!sku) return;
      var it = ctx.bySku[sku];
      var g = isNaN(num_(r[2])) ? 0 : num_(r[2]), d = isNaN(num_(r[3])) ? 0 : num_(r[3]);
      if (g === 0 && d === 0) return;
      if (!it) { skipped.push('Baris ' + (i + 2) + ': SKU ' + sku + ' tidak ada di Master_Bahan'); return; }
      if (g < 0 || d < 0 || Math.abs(g - Math.round(g)) > 1e-9) { skipped.push('Baris ' + (i + 2) + ': gudang harus karton utuh, tidak boleh negatif'); return; }
      var price = num_(r[4]), note = '';
      if (!(price > 0)) { price = it.price; note = ' (memakai harga acuan Master_Bahan)'; fallback++; }
      if (!(price > 0)) { skipped.push('Baris ' + (i + 2) + ': harga per CTN belum diisi'); return; }
      var ms = !isNaN(num_(r[5])) || r[5] instanceof Date ? toMs_(r[5]) : (cut || ms0);
      if (!ms) ms = cut || ms0;
      var cost = price / it.ctn;
      if (g > 0) {
        addLayer_(ctx, { sku: sku, loc: 'gudang', ms: ms, qty: g * it.ctn, cost: cost, ref: 'SALDO_AWAL' });
        addLedger_(ctx, { ms: ms, type: 'SALDO_AWAL', staff: 'Sistem', it: it, to: 'gudang', qty: g * it.ctn, qtyShow: fmt_(g) + ' CTN',
          value: g * price, efek: g * price, detail: fmt_(g) + ' CTN @ ' + rp_(price) + note, ref: 'SALDO_AWAL', sid: 'saldo-' + sku + '-g' });
      }
      if (d > 0) {
        addLayer_(ctx, { sku: sku, loc: 'dapur', ms: ms, qty: d * it.uBase, cost: cost, ref: 'SALDO_AWAL' });
        addLedger_(ctx, { ms: ms, type: 'SALDO_AWAL', staff: 'Sistem', it: it, to: 'dapur', qty: d * it.uBase, qtyShow: fmt_(d, 3) + ' ' + it.unit,
          value: d * it.uBase * cost, efek: d * it.uBase * cost, detail: fmt_(d, 3) + ' ' + it.unit + ' @ ' + rp_(cost * it.uBase) + note, ref: 'SALDO_AWAL', sid: 'saldo-' + sku + '-d' });
      }
      marks[i] = ['Diproses ' + Utilities.formatDate(new Date(ms0), tz, 'dd/MM/yyyy HH:mm') + note];
      done++;
    });
    if (done) {
      flush_(ctx);
      sh.getRange(2, 8, marks.length, 1).setValues(marks);
      SpreadsheetApp.flush();
    }
    var msg = done + ' barang diproses.' + (fallback ? '\n' + fallback + ' barang memakai harga acuan karena harga per CTN kosong.' : '') +
      (skipped.length ? '\n\nDilewati:\n' + skipped.join('\n') : '') + (done ? '' : '\n\nTidak ada baris baru untuk diproses. Isi kolom C/D/E lalu coba lagi.');
    ui.alert('Saldo awal', msg, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------------------------------------------- cek konsistensi (menu) */

function cekKonsistensi() {
  var ui = SpreadsheetApp.getUi(), ss = SpreadsheetApp.getActiveSpreadsheet(), ctx = loadCtx_(ss, readConfig_(ss));
  var layerVal = ctx.layers.reduce(function (s, l) { return s + l.qty * l.cost; }, 0);
  var ledgerSum = readRows_(ctx.ledgerSheet, NCOL.LEDGER, ctx.ledgerScan).reduce(function (s, r) { return s + (num_(r[12]) || 0); }, 0);
  var neg = ctx.layers.filter(function (l) { return l.qty < -EPS; }).length;
  var diff = layerVal - ledgerSum;
  ui.alert('Cek konsistensi',
    'Nilai semua layer (Layer_FIFO): ' + rp_(layerVal) + '\nJumlah Efek nilai stok (Pergerakan): ' + rp_(ledgerSum) + '\nSelisih: ' + rp_(diff) +
    (Math.abs(diff) < 1 && !neg ? '\n\nSemua cocok.' : '\n\nAda ketidaksesuaian. Jangan edit tab Layer_FIFO atau Pergerakan secara manual; koreksi lewat opname.') +
    (neg ? '\nLayer bernilai negatif: ' + neg : ''), ui.ButtonSet.OK);
}
