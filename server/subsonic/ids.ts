/**
 * Subsonic ids are opaque strings. Songs use their plain numeric track id; artists and albums are
 * derived from the track tags, so their ids encode the names (reversible, no extra tables).
 */

const ARTIST_PREFIX = 'ar-';
const ALBUM_PREFIX = 'al-';
const PLAYLIST_PREFIX = 'pl-';

function b64urlEncode(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function b64urlDecode(text: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    return Buffer.from(text, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

export function artistId(name: string): string {
  return ARTIST_PREFIX + b64urlEncode(name);
}

export function playlistId(id: number): string {
  return PLAYLIST_PREFIX + String(id);
}

export function albumId(artist: string, album: string): string {
  return ALBUM_PREFIX + b64urlEncode(JSON.stringify([artist, album]));
}

export type ParsedId =
  | {kind: 'track'; id: number}
  | {kind: 'artist'; name: string}
  | {kind: 'album'; artist: string; album: string}
  | {kind: 'playlist'; id: number}
  | null;

export function parseId(raw: unknown): ParsedId {
  if (typeof raw !== 'string' || !raw) return null;
  if (raw.startsWith(ARTIST_PREFIX)) {
    const name = b64urlDecode(raw.slice(ARTIST_PREFIX.length));
    return name === null ? null : {kind: 'artist', name};
  }
  if (raw.startsWith(PLAYLIST_PREFIX)) {
    const rest = raw.slice(PLAYLIST_PREFIX.length);
    if (!/^\d{1,12}$/.test(rest) || Number(rest) <= 0) return null;
    return {kind: 'playlist', id: Number(rest)};
  }
  if (raw.startsWith(ALBUM_PREFIX)) {
    const json = b64urlDecode(raw.slice(ALBUM_PREFIX.length));
    if (json === null) return null;
    try {
      const parsed = JSON.parse(json) as unknown;
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === 'string' &&
        typeof parsed[1] === 'string'
      ) {
        return {kind: 'album', artist: parsed[0], album: parsed[1]};
      }
    } catch {
      // fall through
    }
    return null;
  }
  if (/^\d{1,12}$/.test(raw)) {
    const id = Number(raw);
    return id > 0 ? {kind: 'track', id} : null;
  }
  return null;
}

/** Parses a plain positive integer id (used for playlists, where ids carry no prefix). */
export function parseNumericId(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw);
  if (!/^\d{1,12}$/.test(text)) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}
