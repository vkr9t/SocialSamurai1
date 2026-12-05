/**
 * Sealing secrets: AES-256-GCM.
 *
 * Keys come from CONNECT_ENCRYPTION_KEY (32 random bytes, base64). To rotate, put the new key there
 * and list the previous ones in CONNECT_ENCRYPTION_KEYS_OLD (comma-separated): everything sealed with
 * an old key still opens, and stored tokens are re-sealed with the new key the next time they're used.
 *
 * A sealed string names its key: v2.<key id>.<iv>.<tag>.<ciphertext> (base64url). It can also carry a
 * label (authenticated associated data) that ties it to where it belongs — a stored token to its user
 * and platform — so it won't open anywhere else. Anything tampered with fails to open.
 *
 * Make a key:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Env } from '../discover/types.ts';

export interface KeyRing {
  /** Seals everything new */
  current: Buffer;
  /** Current first, then older keys that still open what they sealed */
  all: Buffer[];
}

const TAG_BYTES = 16;

function parseKey(raw: string | undefined): Buffer | null {
  if (!raw?.trim()) return null;
  const key = Buffer.from(raw.trim(), 'base64');
  return key.length === 32 ? key : null;
}

export function keyRing(env: Env): KeyRing | null {
  const current = parseKey(env.CONNECT_ENCRYPTION_KEY);
  if (!current) return null;
  const old = (env.CONNECT_ENCRYPTION_KEYS_OLD ?? '')
    .split(',')
    .map(parseKey)
    .filter((k): k is Buffer => !!k && !k.equals(current));
  return { current, all: [current, ...old] };
}

/** The current key, or null when none (or a malformed one) is set. */
export const encryptionKey = (env: Env): Buffer | null => keyRing(env)?.current ?? null;

/** A short, non-secret id for a key, so a sealed value says which key opens it. */
const keyId = (key: Buffer) => createHash('sha256').update('ss-key-id').update(key).digest('base64url').slice(0, 8);

/** Encrypts a value (as JSON). `label` must be given again, exactly, to open it. */
export function seal(value: unknown, key: Buffer, label = ''): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  if (label) c.setAAD(Buffer.from(label, 'utf8'));
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return ['v2', keyId(key), iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

function decrypt(key: Buffer, iv: string, tag: string, body: string, label: string): unknown {
  const t = Buffer.from(tag, 'base64url');
  // Only full-length tags: a short tag would make forgeries far easier
  if (t.length !== TAG_BYTES) throw new Error('bad tag');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: TAG_BYTES });
  if (label) d.setAAD(Buffer.from(label, 'utf8'));
  d.setAuthTag(t);
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8'));
}

/**
 * Opens a sealed string with the key it names (or, for the older v1 format, whichever key fits).
 * Null when it's malformed, tampered with, sealed under another label, or with a key we don't have.
 */
export function open<T>(sealed: string, keys: Buffer | KeyRing, label = ''): T | null {
  const ring = Buffer.isBuffer(keys) ? [keys] : keys.all;
  const parts = String(sealed).split('.');
  try {
    if (parts[0] === 'v2' && parts.length === 5) {
      const key = ring.find((k) => keyId(k) === parts[1]);
      return key ? (decrypt(key, parts[2], parts[3], parts[4], label) as T) : null;
    }
    if (parts[0] === 'v1' && parts.length === 4) {
      // v1 had no key id and no label
      for (const key of ring) {
        try {
          return decrypt(key, parts[1], parts[2], parts[3], '') as T;
        } catch {
          /* try the next key */
        }
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** True when a sealed value should be re-sealed: an older format, or an older key. */
export function needsReseal(sealed: string, ring: KeyRing): boolean {
  const [v, id] = String(sealed).split('.');
  return v !== 'v2' || id !== keyId(ring.current);
}

/** The label that binds a stored account secret to its owner and platform. */
export const secretLabel = (userId: string, platform: string) => `connection:${userId}:${platform}`;
export const FLOW_LABEL = 'connect-flow';
