/* Aplikasi stok Tianlala (staf). Data dan aturan stok ada di server (Apps Script); di sini hanya tampilan dan pengiriman. */
(function () {
  'use strict';
  var C = window.Core, CFG = window.APP_CONFIG || {};
  var esc = C.esc, fmtN = C.fmtN, EPS = C.EPS;
  var $ = function (s) { return document.querySelector(s); };

  /* Penyimpanan di HP diberi awalan sesuai API_URL. Semua repositori GitHub Pages satu akun memakai alamat dasar yang sama
   * (akun.github.io), jadi tanpa awalan ini dua aplikasi (misalnya dua outlet) di satu HP akan saling menimpa pilihan nama,
   * draf, dan antrean kiriman, bahkan antrean outlet A bisa terkirim ke Sheet outlet B. */
  function hash36(str) { var h = 5381, i; for (i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  var NSP = 'stok.' + hash36(CFG.API_URL || location.pathname) + '.';
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(NSP + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(NSP + k, JSON.stringify(v)); } catch (e) { /* mode pribadi atau penuh */ } },
    del: function (k) { try { localStorage.removeItem(NSP + k); } catch (e) { /* abaikan */ } }
  };

  var S = null, savedAt = 0, online = true, loading = true, justTapped = false;
  var queue = LS.get('queue', []), failed = LS.get('failed', []), waiters = {}, flushing = false;
  var ui = fresh();

  function fresh() {
    return { tab: 'stok', cat: 'Semua', q: '', v: { cart: {}, terima: {}, pakai: {}, count: {} }, so: '', acode: '',
      opn: { loc: 'dapur', review: false, reasons: {}, sid: '' }, staff: LS.get('staff', ''), sending: false, needKey: false, keyErr: '' };
  }

  var TABS = [
    ['stok', 'Stok', 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10'],
    ['terima', 'Terima', 'M12 3v12m0 0l-4-4m4 4l4-4M4 17v3h16v-3'],
    ['keluar', 'Out gudang', 'M12 15V3m0 0l-4 4m4-4l4 4M4 17v3h16v-3'],
    ['pakai', 'Pakai', 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'],
    ['opname', 'Opname', 'M9 6h11M9 12h11M9 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17']
  ];

  /* ------------------------------------------------------------ jaringan */

  function netErr(msg) { var e = new Error(msg || 'Tidak ada sambungan'); e.isNet = true; return e; }

  function call(method, payload, ms) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms || (method === 'POST' ? 60000 : 30000));
    var opts = { redirect: 'follow' };
    if (ctl) opts.signal = ctl.signal;
    var url = CFG.API_URL;
    if (method === 'GET') url += (url.indexOf('?') < 0 ? '?' : '&') + new URLSearchParams(payload).toString();
    else { opts.method = 'POST'; opts.headers = { 'Content-Type': 'text/plain;charset=utf-8' }; opts.body = JSON.stringify(payload); }
    return fetch(url, opts).then(function (res) {
      if (!res.ok) throw netErr('Server menjawab ' + res.status);
      return res.text();
    }).then(function (txt) {
      try { return JSON.parse(txt); } catch (e) { throw netErr('Jawaban server tidak terbaca. Pastikan web app Apps Script dibuka untuk "Siapa saja".'); }
    }).catch(function (e) { throw e && e.isNet ? e : netErr(); }).then(function (r) { clearTimeout(timer); return r; }, function (e) { clearTimeout(timer); throw e; });
  }

  function key() { return LS.get('key', ''); }

  function setConn(ok) { online = ok; renderTop(); }

  function applyState(st) {
    S = st; savedAt = Date.now(); LS.set('state', { st: st, at: savedAt });
    if (ui.so && !C.openSOs(S).some(function (s) { return s.no === ui.so; })) { ui.so = ''; ui.v.terima = {}; }
    if (ui.staff && S.staff.indexOf(ui.staff) < 0) { ui.staff = ''; LS.del('staff'); }
    loading = false; ui.needKey = false; setConn(true);
  }

  function refresh(opts) {
    opts = opts || {};
    var btn = $('#refresh'); if (btn) btn.classList.add('spin');
    return call('GET', { action: 'state', k: key() }).then(function (res) {
      if (res.ok) { applyState(res.state); }
      else if (res.code === 'KEY') { ui.needKey = true; ui.keyErr = key() ? 'Kode tim salah.' : ''; LS.del('key'); loading = false; }
      else { toast(res.msg || 'Gagal memuat data.', true); loading = false; }
    }).catch(function () { loading = false; setConn(false); if (!opts.silent) toast('Tidak ada sambungan. Memakai data terakhir.', true); })
      .then(function () { if (btn) btn.classList.remove('spin'); if (opts.silent && inputFocused()) { syncBar(); renderTop(); return; } render(); });
  }

  function inputFocused() { var a = document.activeElement; return a && /INPUT|SELECT/.test(a.tagName) && a.closest('#screen'); }

  /* ------------------------------------------------------------ antrean kiriman */

  function persistQueue() { LS.set('queue', queue); LS.set('failed', failed); }

  function flushQueue() {
    if (flushing || !CFG.API_URL) return Promise.resolve();
    flushing = true;
    var stale = false;
    function step() {
      if (!queue.length) return Promise.resolve();
      var e = queue[0];
      var body = {}; Object.keys(e.payload).forEach(function (k) { body[k] = e.payload[k]; });
      body.sid = e.sid; body.key = key();
      return call('POST', body).then(function (res) {
        setConn(true);
        if (res.ok) {
          queue.shift(); persistQueue(); if (res.state) applyState(res.state);
          done(e, { status: 'ok', msg: res.msg });
          return step();
        }
        if (res.retry) return null;
        if (res.code === 'KEY') { ui.needKey = true; ui.keyErr = ''; LS.del('key'); return null; }
        queue.shift();
        if (!waiters[e.sid]) failed.push({ label: e.label, msg: res.msg || 'Ditolak server.', at: Date.now() });
        persistQueue(); done(e, { status: 'rejected', msg: res.msg });
        stale = true;
        return step();
      }, function () { setConn(false); return null; });
    }
    return step().then(function () {
      flushing = false; renderBanner(); render();
      if (stale) refresh({ silent: true }); // stok di layar bisa sudah berubah dari HP lain
    }, function () { flushing = false; });
  }

  function done(e, r) {
    var w = waiters[e.sid];
    if (w) { delete waiters[e.sid]; w(r); return; }
    if (r.status === 'ok') toast(e.label + ' terkirim. ' + (r.msg || ''));
    else toast(e.label + ' ditolak: ' + (r.msg || ''), true);
  }

  /** Antre lalu kirim. Hasil: ok, rejected (form dipertahankan), atau queued (tersimpan di HP, kirim saat ada sinyal). */
  function submit(action, extra, label) {
    var sid = C.newSid(), payload = { action: action, staff: ui.staff };
    Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
    queue.push({ sid: sid, label: label, payload: payload, at: Date.now() }); persistQueue(); renderBanner();
    return new Promise(function (resolve) {
      waiters[sid] = resolve;
      flushQueue().then(function () {
        if (waiters[sid]) { delete waiters[sid]; resolve({ status: 'queued' }); }
      });
    });
  }

  /** Untuk opname: perlu sambungan (membawa kode kepala toko), tidak disimpan di antrean HP. */
  function submitDirect(payload, sid) {
    payload.sid = sid; payload.key = key();
    return call('POST', payload).then(function (res) {
      setConn(true);
      if (res.ok) { if (res.state) applyState(res.state); return { status: 'ok', msg: res.msg, id: res.opname || '' }; }
      if (res.code === 'KEY') { ui.needKey = true; LS.del('key'); return { status: 'rejected', msg: res.msg }; }
      return { status: 'rejected', msg: res.msg };
    }, function () { setConn(false); return { status: 'net' }; });
  }

  /* ------------------------------------------------------------ util tampilan */

  function toast(msg, err) {
    var t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = 'toast'; }, err ? 5200 : 3600);
  }

  function clock(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleTimeString('id-ID', { timeZone: (S && S.tz) || 'Asia/Makassar', hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':'); }
    catch (e) { return ''; }
  }
  function dateTxt(iso) {
    if (!iso) return '';
    try { return new Date(iso + 'T12:00:00').toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }); } catch (e) { return iso; }
  }

  function item(sku) { return S && S.items.find(function (i) { return String(i.sku) === String(sku); }); }
  function getVal(ns, k) { return ui.v[ns][k]; }
  function setVal(ns, k, v) { if (v === undefined) delete ui.v[ns][k]; else ui.v[ns][k] = v; saveDraft(); }
  function on(ns, v) { return ns === 'count' ? v !== undefined : (v || 0) > 0; }
  function findSO(no) { return S && S.so.find(function (s) { return s.no === no; }); }
  function soLine(it) { var so = findSO(ui.so); return so && so.lines.find(function (l) { return l.sku === it.sku; }); }

  /* Semua isian (termasuk hitungan opname) disimpan di HP setiap kali berubah. Halaman bisa termuat ulang kapan saja di HP:
   * tombol kembali, tarik layar ke bawah, atau browser menutup tab saat pindah ke WhatsApp. Tanpa ini hitungan opname hilang. */
  function saveDraft() {
    LS.set('draft', { cart: ui.v.cart, terima: ui.v.terima, pakai: ui.v.pakai, so: ui.so, count: ui.v.count,
      opn: { loc: ui.opn.loc, reasons: ui.opn.reasons, sid: ui.opn.sid, last: ui.opn.last || null }, tab: ui.tab });
  }
  function loadDraft() {
    var d = LS.get('draft', null); if (!d) return;
    ui.v.cart = d.cart || {}; ui.v.terima = d.terima || {}; ui.v.pakai = d.pakai || {}; ui.so = d.so || ''; ui.v.count = d.count || {};
    if (d.opn) { ui.opn.loc = d.opn.loc === 'gudang' ? 'gudang' : 'dapur'; ui.opn.reasons = d.opn.reasons || {}; ui.opn.sid = d.opn.sid || ''; ui.opn.last = d.opn.last || null; }
    if (d.tab && TABS.some(function (t) { return t[0] === d.tab; })) ui.tab = d.tab;
  }
  function countedIn(loc) { return Object.keys(ui.v.count).filter(function (k) { return ui.v.count[k] !== undefined && k.indexOf(loc + ':') === 0; }).length; }

  /* Tombol kembali di HP: dari Tinjau kembali ke layar hitung, dari menu lain kembali ke Stok, baru setelah itu keluar aplikasi. */
  function hist() { return (history.state && history.state.stok) || null; }
  function pushH(o) { try { history.pushState({ stok: o }, ''); } catch (e) { /* abaikan */ } }

  function needStaff() {
    if (ui.staff) return true;
    toast('Pilih nama staf di pojok kanan atas dulu.', true); return false;
  }

  /* ------------------------------------------------------------ komponen */

  function stepper(ns, k, val, step, max, dis) {
    var shown = val === undefined ? '' : fmtN(val, 3);
    var d = dis ? ' disabled' : '';
    return '<div class="stp"><button type="button" data-act="step" data-ns="' + ns + '" data-key="' + k + '" data-d="' + (-step) + '" data-max="' + (max == null ? '' : max) + '" aria-label="Kurangi"' + (!val || dis ? ' disabled' : '') + '>\u2212</button>' +
      '<input inputmode="decimal" data-ns="' + ns + '" data-key="' + k + '" data-max="' + (max == null ? '' : max) + '" value="' + shown + '" placeholder="' + (val === undefined ? '\u2014' : '') + '" aria-label="Jumlah"' + d + '>' +
      '<button type="button" data-act="step" data-ns="' + ns + '" data-key="' + k + '" data-d="' + step + '" data-max="' + (max == null ? '' : max) + '" aria-label="Tambah"' + d + '>+</button></div>';
  }

  function filtered() {
    return S.items.filter(function (i) { return (ui.cat === 'Semua' || i.cat === ui.cat) && (!ui.q || i.name.toLowerCase().indexOf(ui.q.toLowerCase()) >= 0); });
  }
  function head(t, s) { return '<h2 class="h2">' + t + '</h2><p class="sub">' + s + '</p>'; }
  function finder() {
    return '<input class="search" id="q" type="search" placeholder="Cari barang" value="' + esc(ui.q) + '" aria-label="Cari barang"><div class="chips">' +
      ['Semua'].concat(C.CATS).map(function (c) { return '<button class="chip" data-act="cat" data-c="' + esc(c) + '" aria-pressed="' + (ui.cat === c) + '">' + esc(c) + '</button>'; }).join('') + '</div>';
  }

  function extra(ns, it, val) {
    if (!(val > 0)) return '';
    if (ns === 'cart') { var m = C.gudCtn(it); return val > m ? '<span class="over">Melebihi stok gudang (' + m + ' CTN)</span>' : '\u2192 ' + fmtN(val * it.ctn / it.uBase) + ' ' + esc(it.unit) + ' terbuka masuk dapur'; }
    if (ns === 'terima') { var l = soLine(it); if (!l) return ''; return val < l.sisa - EPS ? '<span class="warnx">Kurang ' + fmtN(l.sisa - val) + ' CTN dari SO</span>' : 'Sesuai SO'; }
    if (ns === 'pakai') { var have = C.dapurUnits(it); return val > have + EPS ? '<span class="over">Melebihi stok dapur (' + fmtN(have) + ' ' + esc(it.unit) + ')</span>' : '= ' + fmtN(val * it.uBase, 0) + ' ' + esc(it.base) + ' terpakai'; }
    return '';
  }

  function rowHTML(ns, it, sub, step, max, k, dis) {
    k = k == null ? it.sku : k; var val = getVal(ns, k);
    return '<div class="row' + (on(ns, val) ? ' sel' : '') + (dis ? ' off' : '') + '" data-row="' + ns + ':' + k + '"><div class="rmain"><b>' + esc(it.name) + '</b><small>' + sub + '</small></div>' +
      stepper(ns, k, val, step, max, dis) + '<div class="xtra">' + extra(ns, it, val) + '</div></div>';
  }

  function barState() {
    var t = ui.tab, sum = function (e) { return fmtN(e.reduce(function (s, x) { return s + x[1]; }, 0)); }, lock = ui.sending, d = {};
    var ent = function (ns) { return Object.keys(ui.v[ns]).map(function (k) { return [k, ui.v[ns][k]]; }).filter(function (x) { return x[1] > 0; }); };
    if (t === 'keluar') { var e = ent('cart'), over = e.some(function (x) { return x[1] > C.gudCtn(item(x[0])); }); return { cnt: '<b>' + e.length + '</b> barang \u00b7 <b>' + sum(e) + '</b> CTN', dis: { clearcart: lock || !e.length, send: lock || !e.length || over } }; }
    if (t === 'terima') { var e2 = ent('terima'), so = findSO(ui.so), n = so ? C.openLines(so).length : 0; return { cnt: '<b>' + e2.length + '</b> dari <b>' + n + '</b> barang \u00b7 <b>' + sum(e2) + '</b> CTN', dis: { clearterima: lock || !e2.length, saveterima: lock || !e2.length || !so } }; }
    if (t === 'pakai') { var e3 = ent('pakai'), over3 = e3.some(function (x) { var it = item(x[0]); return x[1] * it.uBase > it.d + EPS; }); return { cnt: '<b>' + e3.length + '</b> barang', dis: { clearpakai: lock || !e3.length, savepakai: lock || !e3.length || over3 } }; }
    if (t === 'opname') { var done = Object.keys(ui.v.count).filter(function (k) { return ui.v.count[k] !== undefined && k.indexOf(ui.opn.loc + ':') === 0; }).length; return { cnt: '<b>' + done + '</b> dihitung', dis: { clearcount: lock || !done, review: lock || !done } }; }
    return { cnt: '', dis: d };
  }
  function bar(btns) {
    var s = barState();
    return '<div class="bar"><span class="cnt">' + s.cnt + '</span><span class="acts">' + btns.map(function (b) {
      return '<button class="btn ' + (b[2] || '') + '" data-act="' + b[0] + '" data-label="' + b[1] + '"' + (s.dis[b[0]] ? ' disabled' : '') + '>' + (ui.sending && b[2] === 'pri' ? (ui.busy || 'Mengirim\u2026') : b[1]) + '</button>';
    }).join('') + '</span></div>';
  }
  function syncBar() {
    var b = document.querySelector('.bar'); if (!b) return; var s = barState();
    b.querySelector('.cnt').innerHTML = s.cnt;
    b.querySelectorAll('[data-act]').forEach(function (x) {
      x.disabled = !!s.dis[x.dataset.act];
      if (x.classList.contains('pri') && x.dataset.label) x.textContent = ui.sending ? (ui.busy || 'Mengirim\u2026') : x.dataset.label;
    });
  }
  function syncRow(ns, k) {
    var row = document.querySelector('[data-row="' + ns + ':' + k + '"]'); if (!row) return;
    var it = item(String(k).split(':').pop()), val = getVal(ns, k);
    row.classList.toggle('sel', on(ns, val));
    var inp = row.querySelector('.stp input'); inp.value = val === undefined ? '' : fmtN(val, 3); inp.placeholder = val === undefined ? '\u2014' : '';
    row.querySelector('.stp button').disabled = !val; row.querySelector('.xtra').innerHTML = extra(ns, it, val);
  }

  function pakaiBanner() {
    var p = S.pakaiToday;
    return p ? '<div class="note ok"><b>Catatan pakai hari ini sudah diisi</b> oleh ' + esc(p.by) + ' pukul ' + clock(p.at) + ', ' + p.n + ' barang.</div>'
      : '<div class="note warn"><b>Belum ada catatan pakai hari ini.</b> Isi di menu Pakai pada akhir shift.</div>';
  }

  /* ------------------------------------------------------------ layar */

  var screens = {
    stok: function () {
      var list = filtered(), low = S.items.filter(function (i) { return C.status(i) !== 'aman'; }).length, open = C.openSOs(S).length;
      return head('Stok sekarang', S.items.length + ' barang, ' + low + ' perlu perhatian. Gudang dihitung per karton (CTN), dapur per unit terbuka.') + pakaiBanner() +
        (open ? '<div class="note"><b>' + open + ' SO menunggu barang datang.</b> Catat di menu Terima saat barang tiba.</div>' : '') + finder() +
        (list.map(function (it) {
          var g = it.g / it.ctn, d = it.d / it.uBase, st = C.status(it);
          return '<div class="row"><div class="rmain"><b>' + esc(it.name) + '</b><small>1 CTN = ' + fmtN(it.ctn / it.uBase) + ' ' + esc(it.unit) + ' \u00b7 minimal ' + fmtN(it.minU) + ' ' + esc(it.unit) + '</small></div>' +
            '<div class="rnum"><span>Gudang <b>' + fmtN(g) + '</b> CTN</span><span>Dapur <b>' + fmtN(d) + '</b> ' + esc(it.unit) + '</span></div>' +
            '<span class="pill ' + st + '">' + (st === 'aman' ? 'Aman' : st === 'menipis' ? 'Menipis' : 'Habis') + '</span></div>';
        }).join('') || '<p class="sub">Tidak ada barang yang cocok.</p>');
    },
    terima: function () {
      var open = C.openSOs(S);
      var pick = '<div class="so"><label>No. SO yang datang</label>' + (open.length ? '<div class="socards">' + open.map(function (s) {
        return '<button class="soc" data-act="pickso" data-no="' + esc(s.no) + '" aria-pressed="' + (ui.so === s.no) + '"><b>' + esc(s.no) + '</b><span>' + dateTxt(s.date) + ' \u00b7 ' + C.openLines(s).length + ' barang \u00b7 ' + fmtN(C.openLines(s).reduce(function (a, l) { return a + l.sisa; }, 0)) + ' CTN</span><em>' + C.soStatus(s) + '</em></button>';
      }).join('') + '</div>' : '<div class="sub">Tidak ada SO yang menunggu.</div>') + '<small>SO tidak ada di daftar? Minta akunting menginputnya di Sheet (tab SO_Pusat).</small></div>';
      var so = findSO(ui.so);
      return head('Terima barang dari pusat', 'Pilih nomor SO. Daftar barang SO muncul otomatis, isi jumlah karton yang benar-benar diterima.') + pick +
        (so ? '<div class="chips" style="padding:0 0 8px"><button class="chip" data-act="fillso">Isi sesuai SO</button></div>' + C.openLines(so).map(function (l) {
          var it = item(l.sku); if (!it) return '';
          var sub = 'Dipesan ' + fmtN(l.qty) + ' CTN' + (l.recv > 0 ? ' \u00b7 sudah datang ' + fmtN(l.recv) : '') + ' \u00b7 1 CTN = ' + fmtN(it.ctn / it.uBase) + ' ' + esc(it.unit) + (l.np ? '<br><span class="over">Harga SO belum diisi akunting, belum bisa diterima.</span>' : '');
          return rowHTML('terima', it, sub, 1, l.sisa, null, l.np);
        }).join('') + bar([['clearterima', 'Reset'], ['saveterima', 'Simpan SO', 'pri']]) : '');
    },
    keluar: function () {
      return head('Barang keluar gudang', 'Isi jumlah karton yang keluar. Isinya otomatis jadi unit terbuka di dapur.') + finder() +
        filtered().map(function (it) { return rowHTML('cart', it, 'Di gudang: ' + fmtN(it.g / it.ctn) + ' CTN \u00b7 1 CTN = ' + fmtN(it.ctn / it.uBase) + ' ' + esc(it.unit), 1, C.gudCtn(it)); }).join('') +
        bar([['clearcart', 'Reset'], ['send', 'Kirim ke dapur', 'pri']]);
    },
    pakai: function () {
      return head('Pakai harian', 'Isi unit yang habis dipakai hari ini, termasuk yang tumpah atau terbuang. Sisa kantong yang masih terbuka tidak perlu dicatat, dihitung saat opname.') + pakaiBanner() + finder() +
        filtered().map(function (it) { return rowHTML('pakai', it, 'Di dapur: ' + fmtN(it.d / it.uBase) + ' ' + esc(it.unit), 1); }).join('') +
        bar([['clearpakai', 'Reset'], ['savepakai', 'Catat pakai', 'pri']]);
    },
    opname: function () {
      var o = ui.opn; if (o.review) return reviewScreen();
      var g = o.loc === 'gudang';
      return head('Opname Minggu', g ? 'Hitung karton utuh di gudang.' : 'Hitung sisa unit di dapur, termasuk kantong yang masih terbuka (boleh 0,5). Selisih sampai ' + fmtN(S.tolerance) + ' unit per barang dianggap wajar.') +
        errNote() + (o.last ? '<div class="note ok"><b>' + esc(o.last.msg) + '</b> Tersimpan di Sheet pukul ' + clock(o.last.at) + ' (' + esc(o.last.id || '') + ').</div>' : '') +
        '<div class="chips" style="padding:0 0 8px">' + ['dapur', 'gudang'].map(function (l) { var n = countedIn(l); return '<button class="chip" data-act="oloc" data-l="' + l + '" aria-pressed="' + (o.loc === l) + '">' + (l === 'dapur' ? 'Dapur' : 'Gudang') + (n ? ' (' + n + ')' : '') + '</button>'; }).join('') + '</div>' +
        (countedIn(o.loc) ? '<div class="note">Hitungan disimpan di HP ini sampai disetujui, jadi aman bila aplikasi tertutup atau HP dipakai untuk aplikasi lain.</div>' : '') +
        finder() + filtered().map(function (it) { return rowHTML('count', it, g ? 'Hitung dalam CTN' : 'Hitung dalam ' + esc(it.unit), g ? 1 : 0.5, '', o.loc + ':' + it.sku); }).join('') +
        bar([['clearcount', 'Reset'], ['review', 'Tinjau', 'pri']]);
    }
  };

  function opnLines() {
    var loc = ui.opn.loc;
    return Object.keys(ui.v.count).filter(function (k) { return ui.v.count[k] !== undefined && k.indexOf(loc + ':') === 0; }).map(function (k) {
      var it = item(k.split(':')[1]), size = loc === 'gudang' ? it.ctn : it.uBase, sys = loc === 'gudang' ? it.g : it.d, cnt = ui.v.count[k] * size, c = C.classify(it, loc, sys, cnt, S.tolerance);
      return { loc: loc, sku: it.sku, it: it, size: size, sys: sys, cnt: cnt, diff: c.diff, kind: c.kind };
    });
  }

  function errNote() {
    return ui.opn.err ? '<div class="note bad" role="alert"><b>Opname belum tersimpan.</b> ' + esc(ui.opn.err) + '</div>' : '';
  }

  function reasonOpts(dapur) {
    return dapur ? ['Lupa dicatat', 'Salah hitung', 'Salah catat pakai', 'Hilang / tidak diketahui'] : ['Salah catat saat keluar', 'Hilang / tidak diketahui', 'Salah hitung', 'Retur ke pusat'];
  }

  function reviewScreen() {
    var loc = ui.opn.loc, Ls = opnLines(), dapur = loc === 'dapur';
    var miss = Ls.filter(function (l) { return l.kind === 'Selisih' && !ui.opn.reasons[loc + ':' + l.sku]; }).length;
    var n = function (k) { return Ls.filter(function (l) { return l.kind === k; }).length; };
    var unc = S.items.filter(function (it) { return (loc === 'gudang' ? it.g : it.d) > EPS && ui.v.count[loc + ':' + it.sku] === undefined; }).length;
    var opts = reasonOpts(dapur);
    var empty = S.items.every(function (it) { return it.g < EPS && it.d < EPS; });
    return head('Tinjau hasil hitung ' + (dapur ? 'dapur' : 'gudang'), dapur ? 'Bandingkan hitungan fisik dengan catatan harian. Selisih sampai ' + fmtN(S.tolerance) + ' unit dianggap wajar, di atas itu wajib diberi alasan.' : 'Setiap selisih karton wajib diberi alasan. Persetujuan membuat baris penyesuaian, bukan menimpa data.') +
      errNote() + (empty ? '<div class="note warn"><b>Stok sistem masih 0 untuk semua barang.</b> Saldo awal belum diproses di Sheet. Bila disetujui, hitungan ini menjadi stok awal dengan harga acuan Master_Bahan (barang tanpa harga acuan bernilai Rp 0). Sebaiknya akunting mengisi tab Saldo_Awal lebih dulu.</div>' : '') +
      (miss > 1 ? '<div class="so"><label for="reasonall">Isi alasan untuk ' + miss + ' barang yang belum diberi alasan</label><select id="reasonall" data-ns="reasonall"><option value="">Pilih satu alasan untuk semua</option>' + opts.map(function (r) { return '<option>' + r + '</option>'; }).join('') + '</select></div>' : '') +
      '<table class="rev"><thead><tr><th>Barang</th><th>Sistem</th><th>Hitung</th><th>Selisih</th></tr></thead><tbody>' + Ls.map(function (l) {
        var k = loc + ':' + l.sku, d = l.diff / l.size, txt = l.kind === 'Cocok' ? '0' : (d > 0 ? '+' : '') + fmtN(d);
        return '<tr><td>' + esc(l.it.name) + '<br><small>' + (dapur ? esc(l.it.unit) : 'CTN') + '</small></td><td>' + fmtN(l.sys / l.size) + '</td><td>' + fmtN(l.cnt / l.size) + '</td><td class="' + (l.kind === 'Selisih' ? 'flag' : '') + '">' + txt + (l.kind === 'Wajar' ? '<br><small>wajar</small>' : '') + '</td></tr>' +
          (l.kind === 'Selisih' ? '<tr><td colspan="4"><select data-ns="reason" data-key="' + k + '" aria-label="Alasan selisih ' + esc(l.it.name) + '"><option value="">Pilih alasan selisih</option>' + opts.map(function (r) { return '<option ' + (ui.opn.reasons[k] === r ? 'selected' : '') + '>' + r + '</option>'; }).join('') + '</select></td></tr>' : '');
      }).join('') + '</tbody></table>' +
      '<div class="note" style="margin-top:12px"><b>' + n('Cocok') + ' cocok \u00b7 ' + n('Wajar') + ' wajar \u00b7 ' + n('Selisih') + ' di atas batas.</b> ' + (dapur ? 'Selisih wajar dicatat sebagai pemakaian. Yang di atas batas dicatat sebagai selisih opname.' : 'Setiap selisih dicatat sebagai penyesuaian stok gudang.') + '</div>' +
      (unc ? '<div class="note warn"><b>' + unc + ' barang belum dihitung.</b> Kembali dan lengkapi dulu bila perlu.</div>' : '') +
      '<div class="so"><label for="acode">Kode kepala toko untuk menyetujui</label><input id="acode" type="password" inputmode="numeric" data-ns="acode" value="' + esc(ui.acode) + '" placeholder="Masukkan kode" autocomplete="off"><small>Kode hanya diminta di langkah ini karena persetujuan mengubah stok. Opname perlu sambungan internet.</small></div>' +
      '<div class="bar"><button class="btn" data-act="back"' + (ui.sending ? ' disabled' : '') + '>Kembali</button><button class="btn pri" data-act="approve" ' + (miss || ui.sending ? 'disabled' : '') + '>' + (ui.sending ? 'Mengirim\u2026' : miss ? miss + ' alasan belum diisi' : 'Setujui dan simpan') + '</button></div>';
  }

  function gateSetup() {
    return '<div class="gate"><h2>Belum terhubung ke Google Sheet</h2><p>Langkah satu kali oleh pemilik (lihat README di repositori):</p><ol><li>Pasang <code>apps-script/Code.gs</code> di Apps Script milik Sheet, lalu deploy sebagai Web app.</li><li>Salin Web app URL (berakhiran <code>/exec</code>) ke <code>js/config.js</code> pada baris <code>API_URL</code>.</li></ol></div>';
  }
  function gateKey() {
    return '<div class="gate"><h2>Masukkan kode tim</h2><p>Kode ini hanya perlu diisi sekali di HP ini. Tanyakan ke kepala toko.</p>' +
      (ui.keyErr ? '<p class="over">' + esc(ui.keyErr) + '</p>' : '') + '<input id="teamkey" type="password" autocomplete="off" placeholder="Kode tim" aria-label="Kode tim"><br><button class="btn pri" data-act="savekey">Masuk</button></div>';
  }
  function gateError() {
    return '<div class="gate"><h2>Data belum bisa dimuat</h2><p>Periksa sambungan internet, lalu coba lagi.</p><button class="btn pri" data-act="retry">Coba lagi</button></div>';
  }

  /* ------------------------------------------------------------ render */

  function renderTop() {
    $('#outlet').textContent = (S && S.outlet) || 'Stok Tianlala';
    $('#conn').textContent = !CFG.API_URL ? 'Belum terhubung' : loading && !S ? 'Memuat\u2026' : (online ? 'Data pukul ' : 'Offline \u00b7 data pukul ') + clock(savedAt);
    var sel = $('#staff'), names = (S && S.staff) || [];
    sel.innerHTML = '<option value="">Pilih nama</option>' + names.map(function (s) { return '<option ' + (s === ui.staff ? 'selected' : '') + '>' + esc(s) + '</option>'; }).join('');
    sel.disabled = !names.length;
  }

  function renderBanner() {
    var h = '';
    if (queue.length) h += '<div class="bn warn"><span><b>' + queue.length + ' kiriman menunggu sinyal.</b> Tersimpan di HP.</span><button data-act="flush">Kirim ulang</button></div>';
    failed.forEach(function (f, i) { h += '<div class="bn bad"><span><b>' + esc(f.label) + ' ditolak:</b> ' + esc(f.msg) + '</span><button data-act="dismiss" data-i="' + i + '">Tutup</button></div>'; });
    $('#banner').innerHTML = h;
  }

  function renderPhone() {
    var sc = $('#screen'), top = sc.scrollTop;
    if (!CFG.API_URL) { sc.innerHTML = gateSetup(); $('#nav').innerHTML = ''; return; }
    if (ui.needKey) { sc.innerHTML = gateKey(); $('#nav').innerHTML = ''; return; }
    if (!S) { sc.innerHTML = loading ? '<div class="loading">Memuat data\u2026</div>' : gateError(); $('#nav').innerHTML = ''; return; }
    $('#nav').innerHTML = TABS.map(function (t) { return '<button data-act="tab" data-t="' + t[0] + '" aria-current="' + (ui.tab === t[0] ? 'page' : 'false') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + t[2] + '"/></svg>' + t[1] + '</button>'; }).join('');
    sc.innerHTML = screens[ui.tab](); sc.scrollTop = top;
  }
  function render() { renderTop(); renderBanner(); renderPhone(); }

  /* ------------------------------------------------------------ aksi */

  function clamp(v, d, max) { return C.clamp(v, d, max); }

  function afterSend(r, clear) {
    ui.sending = false;
    if (r.status === 'ok') { clear(); toast(r.msg || 'Tersimpan.'); }
    else if (r.status === 'queued') { clear(); toast('Belum ada sinyal. Data disimpan di HP dan dikirim otomatis.'); }
    else toast(r.msg || 'Gagal menyimpan.', true);
    saveDraft(); render();
  }

  function lines(ns, field) {
    return Object.keys(ui.v[ns]).filter(function (k) { return ui.v[ns][k] > 0; }).map(function (k) { var o = { sku: Number(k) }; o[field] = ui.v[ns][k]; return o; });
  }

  function confirmReset() {
    var n = countedIn(ui.opn.loc);
    if (n < 3) return true;
    try { return window.confirm('Hapus ' + n + ' hitungan ' + ui.opn.loc + '?'); } catch (e) { return true; }
  }

  var actions = {
    tab: function (b) {
      var t = b.dataset.t, h = hist();
      if (t === ui.tab && !ui.opn.review) return;
      ui.tab = t; ui.q = ''; ui.cat = 'Semua'; ui.opn.review = false; saveDraft();
      try {
        if (h && h.d) { if (t === 'stok') history.go(-h.d); else if (h.r) history.back(); }
        else if (t !== 'stok') pushH({ d: 1 });
      } catch (e) { /* abaikan */ }
      render();
    },
    cat: function (b) { ui.cat = b.dataset.c; renderPhone(); },
    step: function (b) { var ns = b.dataset.ns, k = b.dataset.key; setVal(ns, k, clamp(getVal(ns, k), Number(b.dataset.d), b.dataset.max)); syncRow(ns, k); syncBar(); },
    clearcart: function () { ui.v.cart = {}; saveDraft(); renderPhone(); },
    clearterima: function () { ui.v.terima = {}; saveDraft(); renderPhone(); },
    clearpakai: function () { ui.v.pakai = {}; saveDraft(); renderPhone(); },
    clearcount: function () {
      if (!confirmReset()) return;
      Object.keys(ui.v.count).filter(function (k) { return k.indexOf(ui.opn.loc + ':') === 0; }).forEach(function (k) { delete ui.v.count[k]; });
      ui.opn.reasons = {}; saveDraft(); renderPhone();
    },
    send: function () {
      if (ui.sending || !needStaff()) return; ui.sending = true; syncBar();
      submit('keluar', { lines: lines('cart', 'ctn') }, 'Out gudang').then(function (r) { afterSend(r, function () { ui.v.cart = {}; }); });
    },
    pickso: function (b) { ui.so = ui.so === b.dataset.no ? '' : b.dataset.no; ui.v.terima = {}; saveDraft(); renderPhone(); },
    fillso: function () { var so = findSO(ui.so); if (!so) return; ui.v.terima = {}; C.openLines(so).forEach(function (l) { if (!l.np) ui.v.terima[l.sku] = l.sisa; }); saveDraft(); renderPhone(); },
    saveterima: function () {
      if (ui.sending || !needStaff()) return; ui.sending = true; syncBar(); var no = ui.so;
      submit('terima', { so: no, lines: lines('terima', 'ctn') }, 'Terima ' + no).then(function (r) { afterSend(r, function () { ui.v.terima = {}; if (r.status === 'ok' && !findSO(no)) ui.so = ''; }); });
    },
    savepakai: function () {
      if (ui.sending || !needStaff()) return; ui.sending = true; syncBar();
      submit('pakai', { lines: lines('pakai', 'qty') }, 'Pakai harian').then(function (r) { afterSend(r, function () { ui.v.pakai = {}; }); });
    },
    oloc: function (b) { if (ui.opn.loc === b.dataset.l) return; ui.opn.loc = b.dataset.l; ui.opn.reasons = {}; saveDraft(); renderPhone(); },
    review: function () {
      if (ui.sending) return; ui.sending = true; ui.busy = 'Memuat stok\u2026'; syncBar();
      call('GET', { action: 'state', k: key() }).then(function (res) {
        ui.sending = false; ui.busy = '';
        if (res.ok) {
          ui.opn.err = ''; applyState(res.state); ui.opn.review = true; ui.opn.sid = ui.opn.sid || C.newSid(); saveDraft();
          var h = hist(); pushH({ d: (h && h.d ? h.d : 0) + 1, r: 1 }); render(); $('#screen').scrollTop = 0;
        } else if (res.code === 'KEY') { ui.needKey = true; ui.keyErr = ''; LS.del('key'); render(); }
        else { ui.opn.err = res.msg || 'Gagal memuat stok terbaru.'; toast(ui.opn.err, true); renderPhone(); }
      }, function () { ui.sending = false; ui.busy = ''; setConn(false); ui.opn.err = 'Stok terbaru belum bisa dimuat (tidak ada sambungan). Hitungan tetap tersimpan di HP, tekan Tinjau lagi.'; toast(ui.opn.err, true); renderPhone(); });
    },
    back: function () { var h = hist(); ui.opn.review = false; if (h && h.r) history.back(); renderPhone(); },
    approve: function () {
      if (ui.sending || !needStaff()) return;
      if (!ui.acode.trim()) { toast('Masukkan kode kepala toko.', true); return; }
      var loc = ui.opn.loc, ls = opnLines().map(function (l) { return { sku: l.sku, count: l.cnt / l.size, reason: ui.opn.reasons[loc + ':' + l.sku] || '' }; });
      ui.opn.sid = ui.opn.sid || C.newSid(); ui.opn.err = ''; saveDraft(); ui.sending = true; renderPhone();
      submitDirect({ action: 'opname', staff: ui.staff, loc: loc, code: ui.acode.trim(), lines: ls }, ui.opn.sid).then(function (r) {
        ui.sending = false;
        if (r.status === 'ok') {
          Object.keys(ui.v.count).filter(function (k) { return k.indexOf(loc + ':') === 0; }).forEach(function (k) { delete ui.v.count[k]; });
          ui.opn = { loc: loc, review: false, reasons: {}, sid: '', last: { msg: r.msg, at: Date.now(), id: r.id } }; ui.acode = ''; toast(r.msg);
          saveDraft(); var h = hist(); if (h && h.r) history.back(); $('#screen').scrollTop = 0;
        } else if (r.status === 'net') { ui.opn.err = 'Tidak ada sambungan atau server terlalu lama menjawab. Hitungan tetap tersimpan di HP, tekan Setujui lagi saat sinyal bagus.'; toast(ui.opn.err, true); }
        else { ui.opn.err = r.msg || 'Gagal menyimpan opname.'; toast(ui.opn.err, true); if (/kode/i.test(r.msg || '')) ui.acode = ''; if (!/kode/i.test(r.msg || '')) ui.opn.sid = ''; saveDraft(); }
        render();
      });
    },
    flush: function () { flushQueue(); },
    dismiss: function (b) { failed.splice(Number(b.dataset.i), 1); persistQueue(); renderBanner(); },
    retry: function () { loading = true; render(); refresh(); },
    savekey: function () { var v = ($('#teamkey').value || '').trim(); if (!v) return; LS.set('key', v); ui.needKey = false; ui.keyErr = ''; loading = true; render(); refresh().then(flushQueue); }
  };

  document.addEventListener('click', function (e) {
    if (e.target.closest('#refresh')) { refresh(); return; }
    var b = e.target.closest('[data-act]'); if (b && actions[b.dataset.act]) actions[b.dataset.act](b);
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.id === 'q') { ui.q = t.value; var pos = t.selectionStart; renderPhone(); var q = $('#q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } return; }
    if (t.dataset.ns === 'acode') ui.acode = t.value;
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'staff') { ui.staff = t.value; LS.set('staff', t.value); return; }
    var ns = t.dataset.ns, k = t.dataset.key; if (!ns || ns === 'acode') return;
    if (ns === 'reason') { ui.opn.reasons[k] = t.value; saveDraft(); renderPhone(); return; }
    if (ns === 'reasonall') {
      if (t.value) opnLines().forEach(function (l) { var rk = l.loc + ':' + l.sku; if (l.kind === 'Selisih' && !ui.opn.reasons[rk]) ui.opn.reasons[rk] = t.value; });
      saveDraft(); renderPhone(); return;
    }
    var v = C.parseQty(t.value);
    if (v !== undefined && (ns === 'cart' || ns === 'terima')) v = Math.round(v);
    if (v !== undefined && ns === 'count' && String(k).indexOf('gudang:') === 0 && Math.abs(v - Math.round(v)) > 1e-9) {
      v = Math.floor(v); toast('Gudang dihitung per karton utuh. Karton yang sudah dibuka dihitung di Dapur.', true);
    }
    var max = t.dataset.max; if (v !== undefined && max !== '' && max != null && !isNaN(Number(max))) v = Math.min(v, Number(max));
    setVal(ns, k, v); syncRow(ns, k); syncBar();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && CFG.API_URL && !ui.needKey) { if (queue.length) flushQueue(); if (Date.now() - savedAt > 60000) refresh({ silent: true }); }
  });
  window.addEventListener('online', function () { flushQueue(); });
  window.addEventListener('popstate', function (e) {
    var s = (e.state && e.state.stok) || {}, changed = false;
    if (!s.r && ui.opn.review) { ui.opn.review = false; changed = true; }
    if (!s.d && ui.tab !== 'stok') { ui.tab = 'stok'; ui.q = ''; ui.cat = 'Semua'; changed = true; }
    if (changed) { saveDraft(); render(); }
  });
  setInterval(function () { if (queue.length && !ui.needKey) flushQueue(); }, 15000);

  /* ------------------------------------------------------------ mulai */

  function boot() {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) { navigator.serviceWorker.register('sw.js').catch(function () { /* tanpa SW aplikasi tetap jalan */ }); }
    loadDraft();
    var cached = LS.get('state', null);
    if (cached && cached.st) { S = cached.st; savedAt = cached.at || 0; }
    if (!CFG.API_URL) { render(); return; }
    render();
    refresh({ silent: true }).then(function () { if (queue.length) flushQueue(); });
  }
  boot();
})();
