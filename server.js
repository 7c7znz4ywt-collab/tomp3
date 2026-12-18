// Tomp3 · servidor mínimo (solo Node 18+, sin dependencias)
const http = require('http'), fs = require('fs'), path = require('path');
const dns = require('dns').promises, net = require('net');
const { Readable } = require('stream');

const PORT = process.env.PORT || 3000;
const MAX_BYTES = 200 * 1024 * 1024;
const BLOCKED = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com'];

const isBlocked = h => BLOCKED.some(b => h === b || h.endsWith('.' + b));

function isPrivate(ip) {
  if (net.isIPv6(ip)) return ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip);
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
         (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

// Convierte enlaces para compartir de Dropbox y Drive en enlaces de descarga
function normalize(u) {
  const h = u.hostname;
  if (h === 'www.dropbox.com' || h === 'dropbox.com') { u.searchParams.set('dl', '1'); u.searchParams.delete('raw'); }
  if (h === 'drive.google.com') {
    const m = u.pathname.match(/\/file\/d\/([^/]+)/) || null;
    const id = m ? m[1] : u.searchParams.get('id');
    if (id) return new URL('https://drive.google.com/uc?export=download&id=' + id);
  }
  return u;
}

async function check(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error('Usa un enlace http o https.');
  if (isBlocked(u.hostname.toLowerCase())) throw new Error('Los enlaces de YouTube no se admiten.');
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (addrs.some(a => isPrivate(a.address))) throw new Error('Ese enlace no está permitido.');
}

async function proxy(req, res, target) {
  const fail = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(msg); };
  try {
    let u; try { u = new URL(target); } catch { return fail(400, 'Ese enlace no es válido.'); }
    let r;
    for (let i = 0; i < 5; i++) {               // sigue redirecciones comprobando cada destino
      u = normalize(u);
      await check(u);
      r = await fetch(u, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 Tomp3' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
      break;
    }
    if (!r.ok) return fail(502, 'El sitio respondió con error ' + r.status + '.');
    const type = (r.headers.get('content-type') || '').toLowerCase();
    if (type.includes('text/html')) return fail(415, 'Ese enlace abre una página web, no un archivo de audio. Usa un enlace directo al archivo.');
    const len = +r.headers.get('content-length') || 0;
    if (len > MAX_BYTES) return fail(413, 'El archivo es demasiado grande (máximo 200 MB).');
    res.writeHead(200, { 'Content-Type': type || 'application/octet-stream' });
    let n = 0;
    const src = Readable.fromWeb(r.body);
    src.on('data', c => { n += c.length; if (n > MAX_BYTES) { src.destroy(); res.destroy(); } });
    src.on('error', () => res.destroy());
    src.pipe(res);
  } catch (e) {
    fail(400, e.message || 'No se pudo descargar el enlace.');
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/proxy') return proxy(req, res, url.searchParams.get('url') || '');
  fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
    if (err) { res.writeHead(500); return res.end('Error'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data);
  });
}).listen(PORT, () => console.log('Tomp3 listo en http://localhost:' + PORT));
