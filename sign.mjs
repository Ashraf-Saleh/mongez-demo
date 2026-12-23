/**
 * Signs a POST /narrative request exactly as the contract describes (RFC 9421 HMAC labelled
 * "crm" + RFC 9530 Content-Digest). Copied from Mongez (scripts/sign.mjs); also a working
 * reference for the CRM side (CRS-22123).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createSigner, httpbis } from 'http-message-signatures';

/** First `keyid:base64secret` entry of MONGEZ_SIGNING_KEYS, or null when it is not set. */
export function signingKeyFromEnv(raw = process.env.MONGEZ_SIGNING_KEYS ?? '') {
  const [entry = ''] = raw.split(',');
  const separator = entry.indexOf(':');
  if (separator < 1) {
    return null;
  }
  return { keyId: entry.slice(0, separator).trim(), secret: Buffer.from(entry.slice(separator + 1).trim(), 'base64') };
}

/** Returns the headers to send with `body` (the exact bytes) to `url`. */
export async function signedHeaders({ url, body, idempotencyKey, keyId, secret, validitySeconds = 60 }) {
  const created = Math.floor(Date.now() / 1000);
  const signed = await httpbis.signMessage(
    {
      key: createSigner(secret, 'hmac-sha256', keyId),
      name: 'crm',
      fields: ['@method', '@target-uri', 'content-type', 'content-digest', 'idempotency-key'],
      params: ['created', 'expires', 'nonce', 'keyid', 'alg'],
      paramValues: {
        created: new Date(created * 1000),
        expires: new Date((created + validitySeconds) * 1000),
        nonce: randomBytes(24).toString('base64url'),
      },
    },
    {
      method: 'POST',
      url,
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
        'Content-Digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:`,
      },
    },
  );
  return signed.headers;
}
