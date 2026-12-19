/* Fungsi murni aplikasi stok (tanpa DOM) supaya mudah diuji. Tidak ada harga di sini. */
(function (root) {
  'use strict';
  var EPS = 1e-6;
  var CATS = ['Teh', 'Bubuk', 'Topping', 'Sirup & selai', 'Kemasan'];

  function fmtN(n, d) {
    if (d == null) d = 2;
    var neg = n < 0; n = Math.abs(n);
    var f = Math.pow(10, d); n = Math.round(n * f) / f;
    var p = String(n).split('.');
    return (neg ? '-' : '') + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (p[1] ? ',' + p[1] : '');
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  /** Karton utuh yang masih ada di gudang. */
  function gudCtn(it) { return Math.floor(it.g / it.ctn + 1e-6); }
  function dapurUnits(it) { return it.d / it.uBase; }
  function totalUnits(it) { return (it.g + it.d) / it.uBase; }

  function status(it) {
    var t = totalUnits(it);
    return t <= EPS ? 'habis' : t <= it.minU + EPS ? 'menipis' : 'aman';
  }

  /** SO yang masih punya sisa untuk diterima, terlama dulu. */
  function openSOs(S) {
    return (S.so || []).filter(function (s) { return s.lines.some(function (l) { return l.sisa > EPS; }); })
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || a.no.localeCompare(b.no); });
  }
  function openLines(so) { return so.lines.filter(function (l) { return l.sisa > EPS; }); }
  function soStatus(so) { return so.lines.some(function (l) { return l.recv > EPS; }) ? 'Sebagian' : 'Menunggu'; }

  /**
   * Klasifikasi hasil hitung opname (server tetap menghitung ulang):
   * Cocok, Wajar (dapur, selisih sampai toleransi unit), atau Selisih (wajib alasan).
   */
  function classify(it, loc, system, count, tol) {
    var diff = count - system, a = Math.abs(diff);
    var kind = a < 1e-4 ? 'Cocok' : (loc === 'dapur' && a <= (tol == null ? 1 : tol) * it.uBase + 1e-6) ? 'Wajar' : 'Selisih';
    return { diff: diff, kind: kind };
  }

  /** "12,5" atau "12.5" menjadi angka; kosong atau tidak valid menjadi undefined. */
  function parseQty(raw) {
    var s = String(raw == null ? '' : raw).replace(',', '.').trim();
    if (s === '') return undefined;
    var v = Number(s);
    return isNaN(v) || v < 0 ? 0 : v;
  }

  /** Naik/turun dengan batas; dari kosong, tombol + mulai dari satu langkah. */
  function clamp(v, d, max) {
    var hasMax = max !== '' && max != null && !isNaN(Number(max));
    if (v === undefined) return d > 0 ? (hasMax ? Math.min(d, Number(max)) : d) : undefined;
    var n = Math.round((v + d) * 1000) / 1000;
    if (n < 0) n = 0;
    if (hasMax && n > Number(max)) n = Number(max);
    return n;
  }

  function newSid() {
    var c = root.crypto;
    if (c && c.randomUUID) return 's' + c.randomUUID().replace(/-/g, '').slice(0, 24);
    var s = 's';
    for (var i = 0; i < 24; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s + Date.now().toString(36);
  }

  var api = { EPS: EPS, CATS: CATS, fmtN: fmtN, esc: esc, gudCtn: gudCtn, dapurUnits: dapurUnits, totalUnits: totalUnits, status: status,
    openSOs: openSOs, openLines: openLines, soStatus: soStatus, classify: classify, parseQty: parseQty, clamp: clamp, newSid: newSid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
