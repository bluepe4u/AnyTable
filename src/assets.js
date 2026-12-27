'use strict';

// The pages and the files they load, sent so that a page opens fast:
//   - every address of a file in public/ gets the file's version (/ds/ds.css?v=1f3a…) in the pages, the
//     styles and the scripts, so a browser keeps the file for good and never asks about it again. A
//     changed file has a new address, and so does everything that names it. Asked for without its
//     version, or with an old one, a file is checked on every load as before;
//   - scripts, styles and 3D models go out compressed (Brotli), packed once after the start;
//   - the pages arrive with their words in the visitor's language, not empty until the scripts have run.
// Nothing is written to disk and public/ stays as it is: all of this happens while sending.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { promisify } = require('util');

const brotli = promisify(zlib.brotliCompress), { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT } = zlib.constants;
const PACKED = /\.(js|css|svg|glb|webmanifest)$/;
const FOR_GOOD = 'public, max-age=31536000, immutable';
const hash = data => crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  if (e.name.startsWith('.')) return [];
  return e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)];
});

/**
 * `pagesDir` holds the built pages, `publicDir` everything else, `extra` adds files from other
 * places ({ '/address': file }). With `watch`, files changed on disk are picked up with the next page.
 */
function createAssets({ pagesDir, publicDir, extra = {}, watch = false }) {
  let files = new Map(); // address -> { file, stamp, raw, body, version, br }; raw and body only for scripts and styles
  let words = null; // t(key, lang, params) over the site's dictionaries
  let sent = new Map(); // language and page -> the page as it's sent

  // ---------- versions ----------
  function scan() {
    const found = [...walk(publicDir).map(file => [`/${path.relative(publicDir, file).split(path.sep).join('/')}`, file]), ...Object.entries(extra)];
    const next = new Map(); let changed = !files.size;
    for (const [url, file] of found) {
      if (url.endsWith('.html')) continue; // a page, not a file of one
      const { mtimeMs, size } = fs.statSync(file), stamp = `${mtimeMs}-${size}`, old = files.get(url);
      if (old?.stamp === stamp) { next.set(url, old); continue; }
      changed = true;
      const data = fs.readFileSync(file);
      next.set(url, /\.(js|css)$/.test(url) ? { file, stamp, raw: data.toString() } : { file, stamp, own: hash(data) });
    }
    if (!changed && next.size === files.size) return;
    files = next; sent = new Map();
    for (const f of files.values()) if (f.raw !== undefined) f.version = null;
    // a script that puts a file's name together (`./pieces/${n}.glb`) can only know one version for
    // the whole folder, so all files there share it: a page's early request and the script's are one
    const folders = new Map();
    for (const [url, f] of files) {
      if (!url.endsWith('.js')) continue;
      for (const [, dir] of f.raw.matchAll(NAMED_LATER)) folders.set(resolve(url, dir), '');
    }
    for (const dir of folders.keys()) folders.set(dir, hash([...files].filter(([url, f]) => f.own && path.posix.dirname(url) + '/' === dir).map(([url, f]) => url + f.own).sort().join()));
    for (const [url, f] of files) if (f.own) f.version = folders.get(path.posix.dirname(url) + '/') || f.own;
    for (const [url, f] of files) if (f.raw !== undefined) finish(url, f, folders, new Set());
    words = dictionaries();
  }
  const NAMED_LATER = /`((?:\.{0,2}\/)[\w./-]*\/)(\$\{[^`]*?\.(?:glb|webp|png|svg|mp3))`/g;
  const IMPORT = /((?:\bfrom|\bimport)\s*\(?\s*)(["'])(\.{0,2}\/[^"'\n]+?\.js)\2/g;
  const CSS_URL = /url\((["']?)([^"')\s?#]+)\1\)/g;
  const resolve = (from, to) => path.posix.resolve(path.posix.dirname(from), to) + (to.endsWith('/') ? '/' : '');

  // a script or a style with the versions of what it names; its own version covers those too
  function finish(url, f, folders, open) {
    if (f.version) return f.version;
    if (open.has(url)) return hash(f.raw); // two scripts that import each other
    open.add(url);
    const of = to => { const at = resolve(url, to), g = files.get(at); return g && (g.version || finish(at, g, folders, open)); };
    const add = (to, whole, put) => { const v = of(to); return v ? put(`${to}?v=${v}`) : whole; };
    f.body = url.endsWith('.css')
      ? f.raw.replace(CSS_URL, (m, q, to) => add(to, m, x => `url(${q}${x}${q})`))
      : f.raw.replace(IMPORT, (m, before, q, to) => add(to, m, x => `${before}${q}${x}${q}`))
        .replace(NAMED_LATER, (m, dir, rest) => { const v = folders.get(resolve(url, dir)); return v ? `\`${dir}${rest}?v=${v}\`` : m; });
    const version = hash(f.body);
    if (version !== f.packedAs) { f.packedAs = version; f.br = null; }
    return f.version = version;
  }

  // ---------- pages ----------
  // the dictionaries the pages use themselves (i18n.js and the games' own), asked for a language
  function dictionaries() {
    const names = [...files.keys()].filter(url => /(^\/|-)i18n\.js$/.test(url)).sort((a, b) => a.length - b.length);
    if (!names.includes('/i18n.js')) return null;
    const box = vm.createContext({ localStorage: { getItem: () => null, setItem() {} }, navigator: { language: 'en' }, document: { documentElement: {} } });
    for (const url of names) vm.runInContext(files.get(url).raw, box, { filename: url });
    return vm.runInContext('(key, l, params) => { lang = l; return t(key, params); }', box);
  }
  function fill(html, lang) {
    if (!words || !html.includes('data-i18n')) return html;
    const say = (key, params) => { const text = words(key, lang, params); return text === key ? null : esc(text); };
    return html
      .replace(/<html lang="\w+"/, `<html lang="${lang}"`)
      .replace(/(<(\w+)(?=[^>]*\sdata-i18n="([^"]+)")[^>]*>)([^<]*)(?=<\/\2>)/g, (m, tag, _name, key) => { const text = say(key); return text === null ? m : tag + text; })
      .replace(/(<[^>]*\sdata-players="([^"]+)"[^>]*>)([^<]*)/g, (m, tag, n) => tag + (say('hub.players', { n }) ?? m))
      .replace(/data-i18n-placeholder="([^"]+)"/g, (m, key) => { const text = say(key); return text === null ? m : `${m} placeholder="${text}"`; });
  }
  /** A page as it goes out: in `lang`, with a version on every file it names. */
  function page(html, lang) {
    if (watch) scan();
    return fill(html, lang)
      .replace(/<link [^>]*data-lang="(\w+)"[^>]*>\n?/g, (tag, l) => (l === lang ? tag : '')) // files only one language needs
      .replace(/\b(href|src)="(\/[^"?#]*)(#[^"]*)?"/g, (m, name, url, part = '') => { const f = files.get(url); return f ? `${name}="${url}?v=${f.version}${part}"` : m; });
  }
  const langOf = req => (/^ru\b/i.test(req.get('accept-language') || '') ? 'ru' : 'en'); // as i18n.js picks it on a first visit
  function pageFile(url) {
    if (!/(\/|\.html)$/.test(url) || url.includes('..')) return null;
    for (const dir of [pagesDir, publicDir]) {
      const file = path.join(dir, url.endsWith('/') ? `${url}index.html` : url);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  // ---------- sending ----------
  function send(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    // every page, also those other parts of the server write: the blog, for one
    const plain = res.send;
    res.send = function (body) {
      if (typeof body === 'string' && /^text\/html/.test(res.get('Content-Type') || '') && !res.locals.done) { body = page(body, langOf(req)); res.vary('Accept-Language'); }
      return plain.call(this, body);
    };
    let url; try { url = decodeURIComponent(req.path); } catch { return next(); }
    const f = files.get(url);
    if (!f) return next();
    if (watch) { const now = fs.statSync(f.file, { throwIfNoEntry: false }); if (!now) return next(); if (`${now.mtimeMs}-${now.size}` !== f.stamp) scan(); }
    return sendFile(req, res, next, url, files.get(url));
  }
  function sendFile(req, res, next, url, f) {
    res.type(path.extname(url)).set({ 'Cache-Control': req.query.v === f.version ? FOR_GOOD : 'no-cache', ETag: `W/"${f.version}"` });
    if (PACKED.test(url)) res.vary('Accept-Encoding');
    if (req.fresh) return res.status(304).end();
    if (f.br && req.acceptsEncodings('br')) return res.set('Content-Encoding', 'br').send(f.br);
    if (f.body !== undefined) return res.send(f.body);
    return res.sendFile(f.file, { cacheControl: false, etag: false, lastModified: false }, e => {
      if (e && !res.headersSent) { res.removeHeader('Cache-Control'); res.removeHeader('ETag'); next(e); } // an error isn't kept for good
    });
  }
  function sendPage(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const file = pageFile(req.path);
    if (!file) return next();
    if (watch) { scan(); sent = new Map(); }
    const lang = langOf(req), key = lang + file;
    if (!sent.has(key)) sent.set(key, page(fs.readFileSync(file, 'utf8'), lang));
    res.locals.done = true;
    res.vary('Accept-Language');
    return res.type('html').set('Cache-Control', 'no-cache').send(sent.get(key));
  }

  // Packs what is worth packing, one file at a time, away from the server's own thread: some eight
  // seconds. The pieces every page shows get the slow, best setting, Kingdoms' many buildings don't.
  async function pack() {
    const list = [...files].filter(([url]) => PACKED.test(url)).sort(([a], [b]) => a.endsWith('.glb') - b.endsWith('.glb'));
    for (const [url, f] of list) {
      const data = f.body === undefined ? await fs.promises.readFile(f.file) : Buffer.from(f.body), version = f.version;
      const out = await brotli(data, { params: { [BROTLI_PARAM_QUALITY]: url.startsWith('/kingdoms/models/') ? 9 : 11, [BROTLI_PARAM_SIZE_HINT]: data.length } });
      if (f.version === version && out.length < data.length * .95) f.br = out;
    }
  }

  scan();
  return { send, sendPage, page, pack, version: url => files.get(url)?.version };
}

module.exports = { createAssets };
