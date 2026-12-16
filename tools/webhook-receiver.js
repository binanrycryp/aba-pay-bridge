/**
 * Local test webhook receiver. Start it before the bridge:
 *   npm run receiver
 * Accepts POST /webhook (any path works) and prints/records the JSON body.
 */
import http from 'node:http';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function createReceiver({ port = 4000, host = '127.0.0.1', onPayload, logFile } = {}) {
  const received = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, received: received.length }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'POST only' }));
      return;
    }

    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) { req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let payload;
      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'invalid JSON' }));
        return;
      }
      const record = {
        at: new Date().toISOString(),
        method: req.method,
        path: url.pathname,
        secret_present: Boolean(req.headers['x-bridge-secret']),
        payload,
      };
      received.push(record);
      if (logFile) {
        try {
          appendFileSync(logFile, `${JSON.stringify(record)}\n`, 'utf8');
        } catch { /* keep serving */ }
      }
      if (onPayload) onPayload(record);
      else {
        console.log(`\n[webhook] POST ${url.pathname} #${received.length}`);
        console.log(JSON.stringify(payload, null, 2));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, received: received.length }));
    });
  });

  const ready = new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(port, host, () => {
      const addr = server.address();
      resolveReady({ port: addr.port, host: addr.address });
    });
  });

  return {
    server,
    ready,
    received,
    close: () => new Promise((r) => server.close(r)),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.RECEIVER_PORT || 4000);
  const logDir = resolve(process.cwd(), 'logs');
  mkdirSync(logDir, { recursive: true });
  const receiver = createReceiver({ port, logFile: resolve(logDir, 'webhook-received.jsonl') });
  const addr = await receiver.ready;
  console.log(`[webhook] listening on http://${addr.host}:${addr.port}/webhook`);
  console.log(`[webhook] health: http://${addr.host}:${addr.port}/health`);
  console.log('[webhook] waiting for payloads... (Ctrl+C to stop)');
  const stop = () => receiver.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
