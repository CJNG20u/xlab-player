/**
 * Virtual playlists hold songs that are streamed instead of downloaded.
 *
 *  - playlists.kind is 'virtual' (the default for playlists made in the app) or 'local'.
 *  - Streamed entries live in playlist_stream_tracks. Only song details are stored, never audio.
 *  - A virtual playlist can also hold songs that are already in the library (playlist_tracks). Both
 *    tables share one position sequence, so the order in which songs were added is kept.
 *  - Local playlists work as before: online songs are downloaded and then added.
 */

export type PlaylistKind = 'virtual' | 'local';

/** Minimal slice of better-sqlite3 used here. */
export interface VirtualPlaylistDb {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): {changes: number | bigint};
  };
}

export const MAX_STREAM_TRACKS_PER_REQUEST = 500;

export const PLAYLIST_STREAM_TRACKS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS playlist_stream_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id INTEGER NOT NULL,
    track_key TEXT NOT NULL,
    video_id TEXT,
    deezer_track_id TEXT,
    deezer_album_id TEXT,
    deezer_artist_id TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    album TEXT NOT NULL DEFAULT '',
    duration REAL NOT NULL DEFAULT 0,
    cover_url TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (playlist_id, track_key),
    FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_playlist_stream_tracks_pid
    ON playlist_stream_tracks(playlist_id, position);
`;

export interface StreamTrackInput {
  trackKey: string;
  videoId: string | null;
  deezerTrackId: string | null;
  deezerAlbumId: string | null;
  deezerArtistId: string | null;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string | null;
}

interface StreamTrackRow {
  id: number;
  track_key: string;
  video_id: string | null;
  deezer_track_id: string | null;
  deezer_album_id: string | null;
  deezer_artist_id: string | null;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover_url: string | null;
  position: number;
  added_at: string;
}

export function parsePlaylistKind(value: unknown): PlaylistKind | null {
  return value === 'virtual' || value === 'local' ? value : null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\x00-\x1F]+/g, ' ').trim().slice(0, max) : '';
}

function numericIdText(value: unknown): string | null {
  const text = String(value ?? '');
  return /^\d{1,20}$/.test(text) ? text : null;
}

// Artwork is shown to everyone who can open the playlist, so only the known artwork hosts are kept.
const COVER_HOST_SUFFIXES = ['.ytimg.com', '.ggpht.com', '.googleusercontent.com', '.dzcdn.net', '.deezer.com'];

function cleanCoverUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return COVER_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix)) ? url.href : null;
  } catch {
    return null;
  }
}

/** Returns null when the entry could not be played back later. */
export function parseStreamTrack(value: unknown): StreamTrackInput | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const title = cleanText(raw.title, 300);
  const artist = cleanText(raw.artist, 300);
  if (!title) return null;

  const videoId =
    typeof raw.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(raw.videoId) ? raw.videoId : null;
  if (!videoId && !artist) return null;

  const deezerTrackId = numericIdText(raw.deezerTrackId);
  const duration = Number(raw.duration);
  return {
    trackKey: videoId
      ? `yt-${videoId}`
      : deezerTrackId
        ? `dz-track-${deezerTrackId}`
        : `match-${artist.toLowerCase()}|${title.toLowerCase()}`,
    videoId,
    deezerTrackId,
    deezerAlbumId: numericIdText(raw.deezerAlbumId),
    deezerArtistId: numericIdText(raw.deezerArtistId),
    title,
    artist,
    album: cleanText(raw.album, 300),
    duration: Number.isFinite(duration) && duration > 0 ? Math.min(duration, 86400) : 0,
    coverUrl: cleanCoverUrl(raw.coverUrl),
  };
}

/** Next free position across library and streamed entries. */
export function nextPlaylistPosition(db: VirtualPlaylistDb, playlistId: number): number {
  const row = db
    .prepare(
      `SELECT MAX(
         COALESCE((SELECT MAX(position) FROM playlist_tracks WHERE playlist_id = ?), -1),
         COALESCE((SELECT MAX(position) FROM playlist_stream_tracks WHERE playlist_id = ?), -1)
       ) AS maxPos`
    )
    .get(playlistId, playlistId) as {maxPos: number};
  return row.maxPos + 1;
}

/** Adds streamed songs in order and returns how many were new. Songs already present are skipped. */
export function addStreamTracks(
  db: VirtualPlaylistDb,
  playlistId: number,
  tracks: StreamTrackInput[]
): number {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO playlist_stream_tracks
       (playlist_id, track_key, video_id, deezer_track_id, deezer_album_id, deezer_artist_id,
        title, artist, album, duration, cover_url, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let position = nextPlaylistPosition(db, playlistId);
  let added = 0;
  for (const t of tracks) {
    const info = insert.run(
      playlistId, t.trackKey, t.videoId, t.deezerTrackId, t.deezerAlbumId, t.deezerArtistId,
      t.title, t.artist, t.album, t.duration, t.coverUrl, position
    );
    if (Number(info.changes) > 0) {
      added += 1;
      position += 1;
    }
  }
  return added;
}

export function copyStreamTracks(db: VirtualPlaylistDb, fromId: number, toId: number): number {
  const info = db
    .prepare(
      `INSERT INTO playlist_stream_tracks
         (playlist_id, track_key, video_id, deezer_track_id, deezer_album_id, deezer_artist_id,
          title, artist, album, duration, cover_url, position)
       SELECT ?, track_key, video_id, deezer_track_id, deezer_album_id, deezer_artist_id,
              title, artist, album, duration, cover_url, position
       FROM playlist_stream_tracks WHERE playlist_id = ?`
    )
    .run(toId, fromId);
  return Number(info.changes);
}

function coverFor(row: {video_id: string | null; cover_url: string | null}): string | null {
  return row.cover_url || (row.video_id ? `https://i.ytimg.com/vi/${row.video_id}/hqdefault.jpg` : null);
}

function matchStreamUrl(row: StreamTrackRow): string {
  const qs = new URLSearchParams();
  if (row.artist) qs.set('artist', row.artist);
  qs.set('title', row.title);
  if (row.duration > 0) qs.set('duration', String(Math.round(row.duration)));
  return `/api/yt-stream/match?${qs.toString()}`;
}

/** Streamed entries in the shape the player uses for online songs. */
export function listStreamTracks(
  db: VirtualPlaylistDb,
  playlistId: number
): Array<Record<string, unknown> & {position: number}> {
  const rows = db
    .prepare('SELECT * FROM playlist_stream_tracks WHERE playlist_id = ? ORDER BY position ASC, id ASC')
    .all(playlistId) as StreamTrackRow[];
  return rows.map((row) => ({
    id: row.track_key,
    playlist_stream_id: row.id,
    position: row.position,
    rel_path: '',
    title: row.title,
    artist: row.artist || 'Online',
    album: row.album,
    track_number: null,
    year: null,
    duration: row.duration,
    format: 'm4a',
    bitrate: 0,
    size_bytes: 0,
    cover_file: null,
    dominant_color: '#1f2937',
    added_at: row.added_at,
    liked: false,
    coverUrl: coverFor(row) ?? undefined,
    streamUrl: row.video_id ? `/api/yt-stream/${row.video_id}` : matchStreamUrl(row),
    isYouTubeStream: true,
    youtubeUrl: row.video_id ? `https://www.youtube.com/watch?v=${row.video_id}` : undefined,
    deezerTrackId: row.deezer_track_id ?? undefined,
    deezerAlbumId: row.deezer_album_id ?? undefined,
    deezerArtistId: row.deezer_artist_id ?? undefined,
  }));
}

/** First four distinct covers in playlist order: library cover file names or artwork URLs. */
export function getPlaylistCovers(db: VirtualPlaylistDb, playlistId: number): string[] {
  const rows = db
    .prepare(
      `SELECT cover_file, NULL AS video_id, NULL AS cover_url, position FROM (
         SELECT t.cover_file, MIN(pt.position) AS position
         FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
         WHERE pt.playlist_id = ? AND t.cover_file IS NOT NULL
         GROUP BY t.cover_file ORDER BY position ASC LIMIT 4)
       UNION ALL
       SELECT NULL, video_id, cover_url, position FROM (
         SELECT video_id, cover_url, MIN(position) AS position
         FROM playlist_stream_tracks
         WHERE playlist_id = ? AND (video_id IS NOT NULL OR cover_url IS NOT NULL)
         GROUP BY COALESCE(cover_url, video_id) ORDER BY position ASC LIMIT 4)
       ORDER BY position ASC`
    )
    .all(playlistId, playlistId) as Array<{
    cover_file: string | null;
    video_id: string | null;
    cover_url: string | null;
  }>;
  return rows
    .map((r) => r.cover_file || coverFor(r))
    .filter((c): c is string => Boolean(c))
    .slice(0, 4);
}
