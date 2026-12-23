#!/usr/bin/env node
/**
 * Summarize Leads demo: a page where you paste the facts as JSON and see the AI summary exactly as
 * Mongez returns it.
 *
 * The page never sees a secret: it posts the JSON here, and this server signs it like the CRM
 * (RFC 9421, see sign.mjs) and forwards it to Mongez.
 *
 * Environment:
 *   MONGEZ_URL          Mongez base URL, e.g. https://mongez-test.onrender.com (default: local Mongez)
 *   DEMO_SIGNING_KEY    keyid:base64secret, one of the keys in Mongez's MONGEZ_SIGNING_KEYS
 *   DEMO_PASSWORD       required unless bound to 127.0.0.1: every summary spends real model tokens
 *   HOST, PORT          where to listen (default 127.0.0.1:3200; Render sets PORT)
 */
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { signedHeaders, signingKeyFromEnv } from './sign.mjs';

const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 3200);
const MONGEZ_URL = new URL('/narrative', process.env.MONGEZ_URL ?? 'http://127.0.0.1:3100').toString();
const MAX_BODY = 16 * 1024;
const PASSWORD = process.env.DEMO_PASSWORD ?? '';
const KEY = signingKeyFromEnv(process.env.DEMO_SIGNING_KEY ?? '');

if (HOST !== '127.0.0.1' && PASSWORD.length < 12) {
  console.error('DEMO_PASSWORD (at least 12 characters) is required when the demo is reachable from outside.');
  process.exit(1);
}
if (!KEY || KEY.secret.length < 32) {
  console.error('DEMO_SIGNING_KEY must be keyid:base64secret (a secret of at least 32 bytes).');
  process.exit(1);
}

const digest = (text) => createHash('sha256').update(text).digest();

/** HTTP Basic: any user name, the password must match DEMO_PASSWORD. Open only when unset (local). */
function authorized(req) {
  if (PASSWORD === '') {
    return true;
  }
  const [scheme, encoded] = String(req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Basic' || !encoded) {
    return false;
  }
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const given = decoded.slice(decoded.indexOf(':') + 1);
  return timingSafeEqual(digest(given), digest(PASSWORD));
}

const page = readFileSync(join(import.meta.dirname, 'index.html'));
const samples = readFileSync(join(import.meta.dirname, 'samples.json'));

async function forward(body, idempotencyKey) {
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': idempotencyKey,
    ...(await signedHeaders({ url: MONGEZ_URL, body, idempotencyKey, ...KEY })),
  };
  const started = Date.now();
  try {
    const response = await fetch(MONGEZ_URL, { method: 'POST', headers, body, redirect: 'error' });
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    // The signed headers are safe to show: each signature expires in 60 s and its nonce is single-use.
    return { status: response.status, body: parsed, ms: Date.now() - started, sent: { method: 'POST', url: MONGEZ_URL, headers } };
  } catch {
    return { status: 502, body: { demo_error: 'Mongez is not reachable. It may be starting; try again in a minute.' } };
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  // Render's health check needs no password and spends nothing.
  if (req.method === 'GET' && req.url === '/healthz') {
    return send(res, 200, 'text/plain', 'ok');
  }
  if (!authorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Summarize Leads demo", charset="UTF-8"', 'Cache-Control': 'no-store' });
    return res.end('Password required');
  }
  if (req.method === 'GET' && req.url === '/') {
    return send(res, 200, 'text/html; charset=utf-8', page);
  }
  if (req.method === 'GET' && req.url === '/api/info') {
    return send(res, 200, 'application/json', JSON.stringify({ narrative_url: MONGEZ_URL, key_id: KEY.keyId }));
  }
  if (req.method === 'GET' && req.url === '/samples.json') {
    return send(res, 200, 'application/json', samples);
  }
  if (req.method === 'POST' && req.url === '/api/summarize') {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 413, 'application/json', JSON.stringify({ demo_error: 'Body over 16 KB' }));
    }
    // The page sends the key so "send again" can replay the same attempt.
    const key = String(req.headers['x-demo-idempotency-key'] ?? '') || randomUUID();
    const result = await forward(body, key);
    return send(res, 200, 'application/json', JSON.stringify({ ...result, idempotency_key: key }));
  }
  return send(res, 404, 'text/plain', 'Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Summarize Leads demo: http://${HOST}:${PORT}  →  ${MONGEZ_URL}`);
});
