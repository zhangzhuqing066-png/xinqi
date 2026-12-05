import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { browserHeaders, createApp, SCHEMA } from './server-app.mjs';
import { isAdminAsset } from './admin.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
try {
  process.loadEnvFile(join(root, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
const dataDirectory = resolve(process.env.XINQI_DATA_DIR || join(root, '.local-data'));
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin/', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin/workspace.css', ['admin.css', 'text/css; charset=utf-8']],
  ['/admin/workspace.js', ['admin.js', 'text/javascript; charset=utf-8']],
  ['/assets/companions.webp', ['assets/companions.webp', 'image/webp']],
  ['/assets/evening.webp', ['assets/evening.webp', 'image/webp']],
  ['/assets/favicon.svg', ['assets/favicon.svg', 'image/svg+xml']],
]);

await mkdir(dataDirectory, { recursive: true });
const sqlite = new DatabaseSync(join(dataDirectory, 'xinqi.sqlite'), { timeout: 5000 });
sqlite.exec('PRAGMA journal_mode=WAL');
for (const command of SCHEMA) sqlite.exec(command);

class Statement {
  constructor(sql, args = []) {
    this.statement = sqlite.prepare(sql);
    this.args = args;
  }

  bind(...args) {
    this.args = args;
    return this;
  }

  first() {
    return this.statement.get(...this.args) ?? null;
  }

  all() {
    return { results: this.statement.all(...this.args) };
  }

  run() {
    if (this.statement.columns().length > 0) {
      return { ...this.all(), meta: { changes: 0 } };
    }
    return { results: [], meta: { changes: this.statement.run(...this.args).changes } };
  }
}

const database = {
  prepare: (sql) => new Statement(sql),
  batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const results = statements.map((statement) => statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

const sourceAddresses = new WeakMap();
const adminCredential = process.env.XINQI_ADMIN_CREDENTIAL ?? await readFile(join(dataDirectory, 'admin-credential'), 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
const handleApi = createApp({ database, apiKey: process.env.DEEPSEEK_API_KEY?.trim(),
  adminCredential: adminCredential.trim(),
  secureCookies: false, rateKey: (request) => sourceAddresses.get(request) || '' });

function reply(outgoing, status, message, headers = {}) {
  outgoing.writeHead(status, { ...browserHeaders, 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  outgoing.end(message);
}

const loopbackBindings = new Set(['127.0.0.1', 'localhost', '::1']);
const loopbackNames = new Set(['127.0.0.1', 'localhost', '[::1]']);
const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, `http://${incoming.headers.host || 'localhost'}`);
    if (!incoming.url.startsWith('/') || incoming.url.startsWith('//') ||
      (loopbackBindings.has(host) && !loopbackNames.has(url.hostname))) {
      reply(outgoing, 403, '请通过心栖页面访问。');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const streaming = !['GET', 'HEAD'].includes(incoming.method) &&
        (Number(incoming.headers['content-length']) > 0 || incoming.headers['transfer-encoding']);
      const request = new Request(url, { method: incoming.method, headers: incoming.headers,
        ...(streaming ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}) });
      sourceAddresses.set(request, incoming.socket.remoteAddress);
      const response = await handleApi(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      reply(outgoing, 405, '这里不支持此操作。', { Allow: 'GET, HEAD' });
      return;
    }
    const admin = isAdminAsset(url.pathname);
    if (admin && !await handleApi.canReadAdmin(new Request(url, { headers: incoming.headers }))) {
      reply(outgoing, 404, '找不到这个页面。', { 'Cache-Control': 'no-store' });
      return;
    }
    const file = staticFiles.get(url.pathname);
    if (!file) {
      reply(outgoing, 404, '找不到这个页面。');
      return;
    }
    const contents = await readFile(join(root, file[0]));
    reply(outgoing, 200, incoming.method === 'HEAD' ? undefined : contents, {
      'Content-Type': file[1], 'Content-Length': contents.byteLength, 'Cache-Control': admin ? 'private, no-store' : 'no-cache',
      ...(admin ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
    });
  } catch (error) {
    if (outgoing.headersSent) outgoing.destroy();
    else if (error.code === 'ENOENT') reply(outgoing, 404, '找不到这个页面。');
    else reply(outgoing, 500, '刚刚没有完成这次操作，请稍后再试。');
  } finally {
    incoming.resume();
  }
});

let reactionTimer;
let reactionsStopped = false;

async function processMomentReactions() {
  try {
    await handleApi.runDueReactions();
  } catch {
    console.error('朋友圈暂时未能更新，稍后会重试。');
  } finally {
    if (!reactionsStopped) reactionTimer = setTimeout(processMomentReactions, 2_000).unref();
  }
}

server.once('close', () => {
  reactionsStopped = true;
  clearTimeout(reactionTimer);
});

server.listen(port, host, () => {
  const address = server.address();
  const hostname = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  console.log(`心栖已启动 http://${hostname}:${address.port}`);
  void processMomentReactions();
});
