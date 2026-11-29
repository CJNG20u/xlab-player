/**
 * Who is online and what they are playing, for the admin's Users list.
 *
 * Every open player sends a small heartbeat every {@link HEARTBEAT_HINT_MS}. A user counts as online
 * while their latest heartbeat is newer than {@link ONLINE_WINDOW_MS}, and as playing when that
 * heartbeat said so. The state lives in memory only; after a restart users reappear on their next beat.
 */

export const HEARTBEAT_HINT_MS = 30_000;
export const ONLINE_WINDOW_MS = 75_000;

interface PresenceEntry {
  at: number;
  playing: boolean;
  title: string;
  artist: string;
}

export interface UserPresence {
  online: boolean;
  playing: boolean;
  title: string;
  artist: string;
  /** Epoch ms of the latest heartbeat, or null when none was received since the server started. */
  lastSeenAt: number | null;
}

const entries = new Map<number, PresenceEntry>();

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').trim().slice(0, 200) : '';
}

export function recordPresence(
  userId: number,
  input: {playing?: unknown; title?: unknown; artist?: unknown},
  now = Date.now()
): void {
  const title = clean(input.title);
  const artist = clean(input.artist);
  entries.set(userId, {
    at: now,
    playing: input.playing === true && Boolean(title || artist),
    title,
    artist,
  });
}

/** Marks the user as having left (tab closed, signed out) so the status drops right away. */
export function clearPresence(userId: number): void {
  entries.delete(userId);
}

export function getPresence(userId: number, now = Date.now()): UserPresence {
  const entry = entries.get(userId);
  if (!entry) return {online: false, playing: false, title: '', artist: '', lastSeenAt: null};
  const online = now - entry.at <= ONLINE_WINDOW_MS;
  const playing = online && entry.playing;
  return {
    online,
    playing,
    title: playing ? entry.title : '',
    artist: playing ? entry.artist : '',
    lastSeenAt: entry.at,
  };
}

export function resetPresenceForTests(): void {
  entries.clear();
}
