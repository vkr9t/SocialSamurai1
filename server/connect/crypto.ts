/**
 * Sealing secrets: AES-256-GCM with CONNECT_ENCRYPTION_KEY (32 random bytes, base64).
 * Used for the stored account tokens and for the short-lived cookie that carries an OAuth sign-in
 * across the redirect. Anything tampered with fails to open.
 *
 * Make a key:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from '../discover/types.ts';

export function encryptionKey(env: Env): Buffer | null {
  const raw = env.CONNECT_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

/** Encrypts a value to a compact string: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function seal(value: unknown, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

/** Opens a sealed string; null when it's malformed, tampered with, or sealed with another key. */
export function open<T>(sealed: string, key: Buffer): T | null {
  try {
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || !body) return null;
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}
