/* Tiruan Google Apps Script + Google Sheet untuk menguji Code.gs di Node (tanpa jaringan). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class MockSheet {
  constructor(name, headers, maxRows) {
    this.name = name; this.maxCols = Math.max(headers.length, 1);
    this.data = Array.from({ length: maxRows }, () => Array(this.maxCols).fill(''));
    headers.forEach((h, i) => { this.data[0][i] = h; });
  }
  getName() { return this.name; }
  getMaxRows() { return this.data.length; }
  getLastRow() { let l = 0; this.data.forEach((r, i) => { if (r.some(c => c !== '')) l = i + 1; }); return l; }
  appendRow(vals) {
    if (vals.length > this.maxCols) { this.maxCols = vals.length; this.data.forEach(r => { while (r.length < this.maxCols) r.push(''); }); }
    const at = this.getLastRow(); if (at >= this.data.length) this.data.push(Array(this.maxCols).fill(''));
    vals.forEach((v, j) => { this.data[at][j] = v === null || v === undefined ? '' : v; });
  }
  setFrozenRows() {}
  deleteRows(pos, n) { this.data.splice(pos - 1, n); }
  insertRowsAfter(pos, n) { for (let i = 0; i < n; i++) this.data.splice(pos + i, 0, Array(this.maxCols).fill('')); }
  getRange(r, c, nr = 1, nc = 1) {
    const sh = this;
    if (r < 1 || c < 1 || nr < 0 || nc < 0) throw new Error('Range tidak valid');
    return {
      getValues() {
        if (r + nr - 1 > sh.data.length || c + nc - 1 > sh.maxCols) throw new Error('Range di luar sheet: ' + sh.name);
        return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const v = sh.data[r - 1 + i][c - 1 + j]; return v instanceof Date ? new Date(v.getTime()) : v; }));
      },
      setValues(vals) {
        if (vals.length !== nr || vals.some(row => row.length !== nc)) throw new Error('Ukuran data tidak cocok dengan range');
        if (r + nr - 1 > sh.data.length || c + nc - 1 > sh.maxCols) throw new Error('Range di luar sheet: ' + sh.name + ' baris ' + (r + nr - 1) + ' dari ' + sh.data.length);
        vals.forEach((row, i) => row.forEach((v, j) => { sh.data[r - 1 + i][c - 1 + j] = v === null || v === undefined ? '' : v instanceof Date ? new Date(v.getTime()) : v; }));
      }
    };
  }
}

function itemsRows(items) {
  return items.map(i => [i.sku, i.name, i.cat, i.spec, i.unit, i.uBase, i.base, i.ctn, i.ctn / i.uBase, i.price, i.minU, 'Ya']);
}

const HEAD = {
  Config: ['Kunci', 'Nilai', 'Keterangan'],
  Staf: ['Nama', 'Aktif', 'Catatan'],
  Master_Bahan: ['SKU', 'Nama', 'Kategori', 'Spesifikasi', 'Unit dapur', 'Isi per unit', 'Satuan dasar', 'Isi per CTN', 'Unit per CTN', 'Harga acuan', 'Min stok', 'Aktif'],
  SO_Pusat: ['No. SO', 'Tgl SO', 'SKU', 'Qty SO', 'Harga', 'Tutup', 'Nama', 'Nilai', 'Diterima', 'Sisa', 'Status'],
  Saldo_Awal: ['SKU', 'Nama', 'Gudang', 'Dapur', 'Harga', 'Tanggal', 'Nilai', 'Status'],
  Penerimaan: ['ID', 'Waktu', 'No. SO', 'SKU', 'Nama', 'Diterima', 'Harga', 'Nilai', 'Staf', 'ID kirim'],
  Layer_FIFO: ['ID', 'SKU', 'Lokasi', 'Tanggal', 'Qty awal', 'Sisa', 'Harga', 'Ref', 'Nama', 'Sisa tampil', 'Nilai', 'Status'],
  Pergerakan: ['ID', 'Waktu', 'Jenis', 'Staf', 'SKU', 'Nama', 'Kategori', 'Dari', 'Ke', 'Qty', 'Qty tampil', 'Nilai', 'Efek', 'Rincian', 'Catatan', 'Ref', 'ID kirim'],
  Opname: ['ID baris', 'Waktu', 'ID opname', 'Pelaksana', 'Lokasi', 'SKU', 'Nama', 'Satuan', 'Sistem', 'Hitung', 'Selisih', 'Jenis', 'Efek', 'Alasan', 'ID kirim']
};

function createEnv(opts = {}) {
  const items = opts.items;
  const rowsMax = Object.assign({ Config: 30, Staf: 40, Master_Bahan: 200, SO_Pusat: 1000, Saldo_Awal: 200, Penerimaan: 2000, Layer_FIFO: 3000, Pergerakan: 10000, Opname: 5000 }, opts.maxRows || {});
  const sheets = {};
  Object.keys(HEAD).forEach(n => { sheets[n] = new MockSheet(n, HEAD[n], rowsMax[n]); });
  const put = (name, rows) => rows.forEach((r, i) => r.forEach((v, j) => { sheets[name].data[1 + i][j] = v; }));
  put('Master_Bahan', itemsRows(items));
  put('Config', [['NAMA_OUTLET', 'Tianlala Uji', ''], ['KODE_KEPALA', 424242, ''], ['APP_KEY', '', ''], ['TOLERANSI_UNIT', 1, ''], ['TGL_SALDO_AWAL', '', '']]);
  put('Staf', [['Kepala toko', 'Ya', ''], ['Made', 'Ya', ''], ['Ayu', 'Ya', ''], ['Lama', 'Tidak', '']]);
  put('Saldo_Awal', items.map(i => [i.sku]));

  const alerts = [];
  const cache = {};
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => { sheets[n] = new MockSheet(n, Array(26).fill(''), 1000); return sheets[n]; },
    getSpreadsheetTimeZone: () => 'Asia/Makassar'
  };
  const sandbox = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {}, getUi: () => ({ alert: (t, m) => alerts.push({ t, m }), ButtonSet: { OK: 'OK' }, createMenu() { const m = { addItem() { return m; }, addToUi() {} }; return m; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) },
    Utilities: {
      formatDate(d, tz, pattern) {
        const t = new Date(d.getTime() + 8 * 3600000), p2 = n => String(n).padStart(2, '0');
        const map = { yyyy: t.getUTCFullYear(), MM: p2(t.getUTCMonth() + 1), dd: p2(t.getUTCDate()), HH: p2(t.getUTCHours()), mm: p2(t.getUTCMinutes()) };
        return pattern.replace(/yyyy|MM|dd|HH|mm/g, k => map[k]);
      }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), sandbox, { filename: 'Code.gs' });

  let clock = Date.parse('2026-12-20T08:00:00+08:00');
  sandbox.now_ = () => new Date(clock);

  const env = {
    sandbox, sheets, alerts,
    setClock(iso) { clock = Date.parse(iso); },
    tick(min = 1) { clock += min * 60000; return clock; },
    get now() { return clock; },
    call(req) {
      const out = req.action === 'state' || req.action === 'ping'
        ? sandbox.doGet({ parameter: { action: req.action, k: req.key || '' } })
        : sandbox.doPost({ postData: { contents: JSON.stringify(req) } });
      return JSON.parse(out.s);
    },
    rows(name) { const sh = sheets[name]; return sh.data.slice(1).filter(r => r[0] !== ''); },
    addSO(rows) { const sh = sheets.SO_Pusat; let i = 1; while (sh.data[i][0] !== '') i++; rows.forEach(r => { sh.data[i++] = r.concat(Array(Math.max(0, 11 - r.length)).fill('')); }); },
    setConfig(key, val) { const sh = sheets.Config; for (let i = 1; i < sh.data.length; i++) if (sh.data[i][0] === key) { sh.data[i][1] = val; return; } },
    layerValue() { return env.rows('Layer_FIFO').reduce((s, r) => s + r[5] * r[6], 0); },
    ledgerEfek() { return env.rows('Pergerakan').reduce((s, r) => s + r[12], 0); }
  };
  return env;
}

module.exports = { createEnv };
