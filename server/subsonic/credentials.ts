import crypto from 'node:crypto';

/**
 * Subsonic's token login sends md5(password + salt), so the server must know the password in the
 * clear. That is why Subsonic access uses a separate, randomly generated "app password" that only
 * works for the Subsonic API (never for the web app or admin pages). It is stored encrypted with a
 * key derived from the server's JWT secret.
 */

function keyFrom(secret: string): Buffer {
  return crypto.createHash('sha256').update(`xlab-subsonic:${secret}`).digest();
}

export function encryptSecret(plain: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${data.toString('base64url')}`;
}

export function decryptSecret(stored: string, secret: string): string | null {
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      keyFrom(secret),
      Buffer.from(parts[1], 'base64url')
    );
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString(
      'utf8'
    );
  } catch {
    return null;
  }
}

const APP_PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** 24 random characters, no look-alikes (0/o, 1/l/i), easy to type into a phone. */
export function generateAppPassword(): string {
  const bytes = crypto.randomBytes(24);
  let out = '';
  for (const b of bytes) out += APP_PASSWORD_ALPHABET[b % APP_PASSWORD_ALPHABET.length];
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export interface SubsonicAuthParams {
  /** Plain password, or "enc:" followed by the hex-encoded password. */
  p?: unknown;
  /** Token: md5(password + salt) as lowercase hex. */
  t?: unknown;
  /** Salt that goes with the token. */
  s?: unknown;
}

/** Checks the credentials a Subsonic client sent against the user's app password. */
export function verifySubsonicAuth(params: SubsonicAuthParams, appPassword: string): boolean {
  if (!appPassword) return false;
  if (typeof params.t === 'string' && typeof params.s === 'string' && params.t && params.s) {
    const expected = crypto.createHash('md5').update(appPassword + params.s, 'utf8').digest('hex');
    return safeEqual(expected, params.t.toLowerCase());
  }
  if (typeof params.p === 'string' && params.p) {
    let supplied = params.p;
    if (supplied.startsWith('enc:')) {
      const hex = supplied.slice(4);
      if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return false;
      supplied = Buffer.from(hex, 'hex').toString('utf8');
    }
    return safeEqual(supplied, appPassword);
  }
  return false;
}
