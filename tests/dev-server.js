/* Server uji lokal: file statis di satu port, tiruan web app Apps Script (Code.gs + Sheet tiruan) di port lain.
 * Dua port berbeda meniru kondisi nyata (GitHub Pages vs script.google.com): permintaan lintas-origin tanpa preflight.
 * Jalankan manual: node tests/dev-server.js  (lalu buka alamat yang dicetak). */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createEnv } = require('./gas-mock');
const items = require('./fixtures');

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function listen(server) { return new Promise(res => server.listen(0, '127.0.0.1', () => res(server.address().port))); }

async function start(opts = {}) {
  const env = createEnv({ items: opts.items || items });
  const d = s => new Date(s);
  if (!opts.noSeed) {
    env.addSO([
      ['SO-1214', d('2026-12-17'), 30009, 2, 1500000, ''], ['SO-1214', d('2026-12-17'), 20002, 1, 2200000, ''], ['SO-1214', d('2026-12-17'), 90008, 2, 380000, ''],
      ['SO-1219', d('2026-12-19'), 40009, 3, 800000, ''], ['SO-1219', d('2026-12-19'), 110002, 2, '', '']
    ]);
    const sa = env.sheets.Saldo_Awal.data; // stok awal: gudang CTN, dapur unit, harga/CTN
    [[1, 2, 6, 1400000], [1, 8, 6, 2100000], [1, 3, 5, 790000], [1, 0, 2, 370000], [1, 1, 12, 350000]].forEach((r, i) => { sa[1 + i][2] = r[0]; sa[1 + i][3] = r[1]; sa[1 + i][4] = r[3]; });
    env.sandbox.prosesSaldoAwal(); env.alerts.length = 0; env.tick(60);
  }
  if (opts.appKey) env.setConfig('APP_KEY', opts.appKey);
  const ctl = { offline: false, dropResponses: 0, latency: opts.latency || 0, calls: [] };

  const api = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/exec') { res.writeHead(404); res.end(); return; }
    if (req.method === 'OPTIONS') { res.writeHead(405); res.end(); return; } // Apps Script tidak menjawab preflight
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (ctl.offline) { req.socket.destroy(); return; }
      let out;
      try {
        if (req.method === 'POST') {
          if (!/^text\/plain/.test(req.headers['content-type'] || '')) { res.writeHead(400, { 'Access-Control-Allow-Origin': '*' }); res.end('butuh text/plain'); return; }
          out = env.sandbox.doPost({ postData: { contents: body } });
        } else out = env.sandbox.doGet({ parameter: Object.fromEntries(u.searchParams) });
      } catch (e) { out = { s: JSON.stringify({ ok: false, msg: String(e) }) }; }
      ctl.calls.push({ method: req.method, body });
      const send = () => {
        if (ctl.dropResponses > 0) { ctl.dropResponses--; req.socket.destroy(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(out.s);
      };
      ctl.latency ? setTimeout(send, ctl.latency) : send();
    });
  });
  const apiPort = await listen(api);

  const stat = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); let p = decodeURIComponent(u.pathname); if (p === '/') p = '/index.html';
    if (p === '/js/config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }); res.end('window.APP_CONFIG = ' + JSON.stringify({ API_URL: opts.noApi ? '' : 'http://127.0.0.1:' + apiPort + '/exec' }) + ';'); return; }
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('tidak ada'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(f));
  });
  const port = await listen(stat);
  return { env, ctl, url: 'http://127.0.0.1:' + port + '/', apiUrl: 'http://127.0.0.1:' + apiPort + '/exec', close: () => { api.close(); stat.close(); } };
}

module.exports = { start };
if (require.main === module) start({ latency: 150 }).then(s => console.log('Aplikasi: ' + s.url + '\nAPI tiruan: ' + s.apiUrl));
