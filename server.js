/* 演化 · 本地服务
 * 静态页面 + 固定 data 目录 API。
 * 存档写入  <项目>/data/worlds/*.json
 * 物种写入  <项目>/data/species/*.json
 * 只监听 127.0.0.1，仅用于本机游戏。
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 8081;
const HOST = '127.0.0.1';
const MAX_BODY = 64 * 1024 * 1024;

const DIRS = {
  worlds: path.join(DATA, 'worlds'),
  species: path.join(DATA, 'species')
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

function ensureDirs() {
  fs.mkdirSync(DIRS.worlds, { recursive: true });
  fs.mkdirSync(DIRS.species, { recursive: true });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function validKind(kind) {
  return kind === 'worlds' || kind === 'species';
}

function validName(name) {
  if (typeof name !== 'string') return false;
  if (!name || name.length > 160) return false;
  if (name !== path.basename(name)) return false;
  if (/[\0<>:"/\\|?*]/.test(name)) return false;
  return /\.json$/i.test(name);
}

function filePath(kind, name) {
  if (!validKind(kind) || !validName(name)) return null;
  const dir = DIRS[kind];
  const full = path.resolve(dir, name);
  if (path.dirname(full) !== path.resolve(dir)) return null;
  return full;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BODY) {
        reject(new Error('请求体超过 64MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function listFiles(kind) {
  ensureDirs();
  const dir = DIRS[kind];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(ent => ent.isFile() && /\.json$/i.test(ent.name))
    .map(ent => {
      const full = path.join(dir, ent.name);
      const st = fs.statSync(full);
      return { name: ent.name, size: st.size, mtime: Math.round(st.mtimeMs) };
    })
    .sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
}

async function handleApi(req, res, url) {
  ensureDirs();

  if (req.method === 'GET' && url.pathname === '/api/data/info') {
    return sendJson(res, 200, {
      ok: true,
      root: DATA,
      dirs: DIRS,
      worlds: listFiles('worlds').length,
      species: listFiles('species').length
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/data/list') {
    const kind = url.searchParams.get('kind') || '';
    if (!validKind(kind)) return sendJson(res, 400, { ok: false, error: 'kind 必须是 worlds 或 species' });
    return sendJson(res, 200, { ok: true, kind, files: listFiles(kind) });
  }

  if (url.pathname === '/api/data/file') {
    const kind = url.searchParams.get('kind') || '';
    const name = url.searchParams.get('name') || '';
    const full = filePath(kind, name);
    if (!full) return sendJson(res, 400, { ok: false, error: '非法的存档文件名' });

    if (req.method === 'GET') {
      try {
        const text = fs.readFileSync(full, 'utf8');
        let data;
        try { data = JSON.parse(text); } catch (e) { return sendJson(res, 422, { ok: false, error: '文件不是有效 JSON' }); }
        return sendJson(res, 200, { ok: true, name, data });
      } catch (e) {
        return sendJson(res, 404, { ok: false, error: '存档不存在：' + name });
      }
    }

    if (req.method === 'POST') {
      const origin = req.headers.origin;
      const expected = 'http://' + (req.headers.host || (HOST + ':' + PORT));
      if (origin && origin !== expected) {
        return sendJson(res, 403, { ok: false, error: '只接受本页面写入' });
      }
      let raw;
      try { raw = await readBody(req); } catch (e) { return sendJson(res, 413, { ok: false, error: e.message }); }
      let data;
      try { data = JSON.parse(raw); } catch (e) { return sendJson(res, 400, { ok: false, error: '请求体不是有效 JSON' }); }
      if (!data || typeof data !== 'object') return sendJson(res, 400, { ok: false, error: '存档必须是 JSON 对象' });
      const tmp = full + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
        fs.renameSync(tmp, full);
      } catch (e) {
        try { fs.unlinkSync(tmp); } catch (x) {}
        return sendJson(res, 500, { ok: false, error: '写入失败：' + e.message });
      }
      return sendJson(res, 200, { ok: true, name, size: fs.statSync(full).size });
    }

    return sendJson(res, 405, { ok: false, error: '只支持 GET / POST' });
  }

  return sendJson(res, 404, { ok: false, error: '未知接口' });
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const full = path.resolve(ROOT, '.' + pathname);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403');
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404');
    }
    const ext = path.extname(full).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size
    };
    if (['.html', '.js', '.css', '.json'].includes(ext)) headers['Cache-Control'] = 'no-store';
    res.writeHead(200, headers);
    fs.createReadStream(full).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + HOST);
  if (url.pathname.startsWith('/api/data/')) {
    handleApi(req, res, url).catch(e => sendJson(res, 500, { ok: false, error: e.message }));
    return;
  }
  serveStatic(req, res, url);
});

ensureDirs();
server.listen(PORT, HOST, () => {
  console.log('[演化] 服务已启动：http://' + HOST + ':' + PORT + '/index.html');
  console.log('[演化] 固定数据目录：' + DATA);
});
