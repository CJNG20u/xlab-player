import {visibleTrackClause, type TrackAccessUser} from '../trackAccess.ts';
import {albumId, artistId} from './ids.ts';

/** Minimal SQLite surface (better-sqlite3 and node:sqlite both fit), so queries can be tested. */
export interface SqlDb {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): unknown;
  };
}

export type Viewer = TrackAccessUser & {id: number};

export interface TrackRow {
  id: number;
  title: string;
  artist: string;
  album: string;
  track_number: number | null;
  year: number | null;
  duration: number;
  format: string;
  bitrate: number | null;
  size_bytes: number;
  cover_file: string | null;
  added_at: string;
  rel_path: string;
  starred_at: string | null;
}

export interface AlbumRow {
  artist: string;
  album: string;
  song_count: number;
  duration: number;
  year: number | null;
  created: string;
  cover_track_id: number | null;
  starred_at: string | null;
}

export interface ArtistRow {
  name: string;
  album_count: number;
  cover_track_id: number | null;
}

const TRACK_SELECT = `t.id, t.title, t.artist, t.album, t.track_number, t.year, t.duration, t.format,
  t.bitrate, t.size_bytes, t.cover_file, t.added_at, t.rel_path,
  (SELECT l.liked_at FROM liked_tracks l WHERE l.user_id = ? AND l.track_id = t.id) AS starred_at`;

const MAX_PAGE = 500;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' || typeof value === 'number' ? Number.parseInt(String(value), 10) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function pageSize(value: unknown, fallback = 10): number {
  return clampInt(value, fallback, 0, MAX_PAGE);
}

export function pageOffset(value: unknown): number {
  return clampInt(value, 0, 0, 1_000_000);
}

/** Escapes % _ and \ so user text is matched literally by LIKE ... ESCAPE '\'. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function getTrack(db: SqlDb, viewer: Viewer, id: number): TrackRow | null {
  const vis = visibleTrackClause(viewer, 't');
  const row = db
    .prepare(`SELECT ${TRACK_SELECT} FROM tracks t WHERE t.id = ? AND ${vis.sql}`)
    .get(viewer.id, id, ...vis.params) as TrackRow | undefined;
  return row ?? null;
}

export function getTracks(db: SqlDb, viewer: Viewer, ids: number[]): TrackRow[] {
  const out: TrackRow[] = [];
  for (const id of ids) {
    const t = getTrack(db, viewer, id);
    if (t) out.push(t);
  }
  return out;
}

export function getAlbumTracks(db: SqlDb, viewer: Viewer, artist: string, album: string): TrackRow[] {
  const vis = visibleTrackClause(viewer, 't');
  return db
    .prepare(
      `SELECT ${TRACK_SELECT} FROM tracks t
       WHERE t.artist = ? AND t.album = ? AND ${vis.sql}
       ORDER BY COALESCE(t.track_number, 9999), t.title COLLATE NOCASE`
    )
    .all(viewer.id, artist, album, ...vis.params) as TrackRow[];
}

const ALBUM_SELECT = `t.artist AS artist, t.album AS album, COUNT(*) AS song_count,
  COALESCE(SUM(t.duration), 0) AS duration,
  MIN(CASE WHEN t.year > 0 THEN t.year END) AS year,
  MAX(t.added_at) AS created,
  MIN(CASE WHEN t.cover_file IS NOT NULL THEN t.id END) AS cover_track_id,
  (SELECT MAX(l.liked_at) FROM liked_tracks l JOIN tracks lt ON lt.id = l.track_id
     WHERE l.user_id = ? AND lt.artist = t.artist AND lt.album = t.album) AS starred_at`;

export type AlbumListType =
  | 'random'
  | 'newest'
  | 'frequent'
  | 'recent'
  | 'alphabeticalByName'
  | 'alphabeticalByArtist'
  | 'byYear'
  | 'starred'
  | 'highest';

export interface AlbumListOptions {
  type: AlbumListType;
  size: number;
  offset: number;
  fromYear?: number;
  toYear?: number;
  /** Restrict to one artist (used for artist pages). */
  artist?: string;
  /** Only albums or artists matching this text (used by search). */
  search?: string;
}

export function listAlbums(db: SqlDb, viewer: Viewer, opts: AlbumListOptions): AlbumRow[] {
  const vis = visibleTrackClause(viewer, 't');
  const where: string[] = [vis.sql];
  const whereParams: unknown[] = [...vis.params];
  if (opts.artist !== undefined) {
    where.push('t.artist = ?');
    whereParams.push(opts.artist);
  }
  if (opts.search) {
    where.push("(t.album LIKE ? ESCAPE '\\' OR t.artist LIKE ? ESCAPE '\\')");
    const p = likePattern(opts.search);
    whereParams.push(p, p);
  }
  if (opts.type === 'byYear') {
    where.push('t.year > 0');
  }

  const having: string[] = [];
  const havingParams: unknown[] = [];
  if (opts.type === 'byYear') {
    const lo = Math.min(opts.fromYear ?? 0, opts.toYear ?? 9999);
    const hi = Math.max(opts.fromYear ?? 0, opts.toYear ?? 9999);
    having.push('MIN(CASE WHEN t.year > 0 THEN t.year END) BETWEEN ? AND ?');
    havingParams.push(lo, hi);
  }
  if (opts.type === 'starred') having.push('starred_at IS NOT NULL');

  const playsSub =
    '(SELECT COUNT(*) FROM play_history ph JOIN tracks pt ON pt.id = ph.track_id' +
    ' WHERE ph.user_id = ? AND pt.artist = t.artist AND pt.album = t.album)';
  const lastPlaySub =
    '(SELECT MAX(ph.played_at) FROM play_history ph JOIN tracks pt ON pt.id = ph.track_id' +
    ' WHERE ph.user_id = ? AND pt.artist = t.artist AND pt.album = t.album)';

  let orderBy: string;
  const orderParams: unknown[] = [];
  switch (opts.type) {
    case 'random':
      orderBy = 'RANDOM()';
      break;
    case 'alphabeticalByName':
      orderBy = 't.album COLLATE NOCASE ASC, t.artist COLLATE NOCASE ASC';
      break;
    case 'alphabeticalByArtist':
      orderBy = 't.artist COLLATE NOCASE ASC, t.album COLLATE NOCASE ASC';
      break;
    case 'byYear':
      orderBy =
        (opts.fromYear ?? 0) > (opts.toYear ?? 9999)
          ? 'year DESC, t.album COLLATE NOCASE ASC'
          : 'year ASC, t.album COLLATE NOCASE ASC';
      break;
    case 'frequent':
      orderBy = `${playsSub} DESC, created DESC`;
      orderParams.push(viewer.id);
      having.push(`${playsSub} > 0`);
      havingParams.push(viewer.id);
      break;
    case 'recent':
      orderBy = `${lastPlaySub} DESC`;
      orderParams.push(viewer.id);
      having.push(`${lastPlaySub} IS NOT NULL`);
      havingParams.push(viewer.id);
      break;
    case 'starred':
      orderBy = 'starred_at DESC';
      break;
    case 'newest':
    case 'highest':
    default:
      orderBy = 'created DESC, t.album COLLATE NOCASE ASC';
  }

  const sql =
    `SELECT ${ALBUM_SELECT} FROM tracks t WHERE ${where.join(' AND ')}` +
    ` GROUP BY t.artist, t.album` +
    (having.length ? ` HAVING ${having.join(' AND ')}` : '') +
    ` ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  return db
    .prepare(sql)
    .all(viewer.id, ...whereParams, ...havingParams, ...orderParams, opts.size, opts.offset) as AlbumRow[];
}

export function getAlbum(db: SqlDb, viewer: Viewer, artist: string, album: string): AlbumRow | null {
  const vis = visibleTrackClause(viewer, 't');
  const row = db
    .prepare(
      `SELECT ${ALBUM_SELECT} FROM tracks t
       WHERE t.artist = ? AND t.album = ? AND ${vis.sql} GROUP BY t.artist, t.album`
    )
    .get(viewer.id, artist, album, ...vis.params) as AlbumRow | undefined;
  return row ?? null;
}

export function listArtists(db: SqlDb, viewer: Viewer, search?: string): ArtistRow[] {
  const vis = visibleTrackClause(viewer, 't');
  const params: unknown[] = [...vis.params];
  let extra = '';
  if (search) {
    extra = " AND t.artist LIKE ? ESCAPE '\\'";
    params.push(likePattern(search));
  }
  return db
    .prepare(
      `SELECT t.artist AS name, COUNT(DISTINCT t.album) AS album_count,
              MIN(CASE WHEN t.cover_file IS NOT NULL THEN t.id END) AS cover_track_id
       FROM tracks t WHERE ${vis.sql}${extra}
       GROUP BY t.artist ORDER BY t.artist COLLATE NOCASE ASC`
    )
    .all(...params) as ArtistRow[];
}

export function getArtist(db: SqlDb, viewer: Viewer, name: string): ArtistRow | null {
  const vis = visibleTrackClause(viewer, 't');
  const row = db
    .prepare(
      `SELECT t.artist AS name, COUNT(DISTINCT t.album) AS album_count,
              MIN(CASE WHEN t.cover_file IS NOT NULL THEN t.id END) AS cover_track_id
       FROM tracks t WHERE t.artist = ? AND ${vis.sql} GROUP BY t.artist`
    )
    .get(name, ...vis.params) as ArtistRow | undefined;
  return row ?? null;
}

export function searchTracks(
  db: SqlDb,
  viewer: Viewer,
  query: string,
  size: number,
  offset: number
): TrackRow[] {
  const vis = visibleTrackClause(viewer, 't');
  const params: unknown[] = [viewer.id, ...vis.params];
  let extra = '';
  if (query) {
    extra = " AND (t.title LIKE ? ESCAPE '\\' OR t.artist LIKE ? ESCAPE '\\' OR t.album LIKE ? ESCAPE '\\')";
    const p = likePattern(query);
    params.push(p, p, p);
  }
  params.push(size, offset);
  return db
    .prepare(
      `SELECT ${TRACK_SELECT} FROM tracks t WHERE ${vis.sql}${extra}
       ORDER BY t.artist COLLATE NOCASE, t.album COLLATE NOCASE, COALESCE(t.track_number, 9999), t.title COLLATE NOCASE
       LIMIT ? OFFSET ?`
    )
    .all(...params) as TrackRow[];
}

export function randomTracks(
  db: SqlDb,
  viewer: Viewer,
  size: number,
  fromYear?: number,
  toYear?: number
): TrackRow[] {
  const vis = visibleTrackClause(viewer, 't');
  const params: unknown[] = [viewer.id, ...vis.params];
  let extra = '';
  if (fromYear !== undefined) {
    extra += ' AND t.year >= ?';
    params.push(fromYear);
  }
  if (toYear !== undefined) {
    extra += ' AND t.year > 0 AND t.year <= ?';
    params.push(toYear);
  }
  params.push(size);
  return db
    .prepare(`SELECT ${TRACK_SELECT} FROM tracks t WHERE ${vis.sql}${extra} ORDER BY RANDOM() LIMIT ?`)
    .all(...params) as TrackRow[];
}

export function starredTracks(db: SqlDb, viewer: Viewer): TrackRow[] {
  const vis = visibleTrackClause(viewer, 't');
  return db
    .prepare(
      `SELECT ${TRACK_SELECT} FROM tracks t
       WHERE EXISTS (SELECT 1 FROM liked_tracks l WHERE l.user_id = ? AND l.track_id = t.id) AND ${vis.sql}
       ORDER BY (SELECT l.liked_at FROM liked_tracks l WHERE l.user_id = ? AND l.track_id = t.id) DESC`
    )
    .all(viewer.id, viewer.id, ...vis.params, viewer.id) as TrackRow[];
}

export interface PlaylistEntryRow extends TrackRow {
  entry_id: number;
}

/** Songs of a playlist in order, limited to those the viewer may see. */
export function playlistTracks(db: SqlDb, viewer: Viewer, playlistId: number): PlaylistEntryRow[] {
  const vis = visibleTrackClause(viewer, 't');
  return db
    .prepare(
      `SELECT ${TRACK_SELECT}, pt.id AS entry_id
       FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
       WHERE pt.playlist_id = ? AND ${vis.sql}
       ORDER BY pt.position ASC, pt.id ASC`
    )
    .all(viewer.id, playlistId, ...vis.params) as PlaylistEntryRow[];
}

export function artistTracks(db: SqlDb, viewer: Viewer, artist: string): TrackRow[] {
  const vis = visibleTrackClause(viewer, 't');
  return db
    .prepare(`SELECT ${TRACK_SELECT} FROM tracks t WHERE t.artist = ? AND ${vis.sql}`)
    .all(viewer.id, artist, ...vis.params) as TrackRow[];
}

export function countVisibleTracks(db: SqlDb, viewer: Viewer): number {
  const vis = visibleTrackClause(viewer, 't');
  const row = db.prepare(`SELECT COUNT(*) AS c FROM tracks t WHERE ${vis.sql}`).get(...vis.params) as {
    c: number;
  };
  return row.c;
}

// ---------------------------------------------------------------------------------------------
// Mapping rows to Subsonic objects

const AUDIO_CONTENT_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
  flac: 'audio/flac',
  wav: 'audio/wav',
};

/** SQLite timestamps look like "2026-11-29 06:12:00" (UTC). Subsonic wants ISO 8601. */
export function toIso(sqliteTime: string | null | undefined): string | undefined {
  if (!sqliteTime) return undefined;
  const iso = sqliteTime.includes('T') ? sqliteTime : `${sqliteTime.replace(' ', 'T')}Z`;
  return Number.isNaN(Date.parse(iso)) ? undefined : iso;
}

export function suffixOf(row: Pick<TrackRow, 'rel_path' | 'format'>): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(row.rel_path);
  return (m ? m[1] : row.format || '').toLowerCase();
}

export function trackToChild(row: TrackRow): Record<string, unknown> {
  const suffix = suffixOf(row);
  return {
    id: String(row.id),
    parent: albumId(row.artist, row.album),
    isDir: false,
    title: row.title,
    album: row.album,
    artist: row.artist,
    track: row.track_number ?? undefined,
    year: row.year && row.year > 0 ? row.year : undefined,
    coverArt: row.cover_file ? String(row.id) : undefined,
    size: row.size_bytes,
    contentType: AUDIO_CONTENT_TYPES[suffix] || 'application/octet-stream',
    suffix,
    duration: Math.round(row.duration || 0),
    bitRate: row.bitrate && row.bitrate > 0 ? row.bitrate : undefined,
    path: row.rel_path,
    isVideo: false,
    created: toIso(row.added_at),
    albumId: albumId(row.artist, row.album),
    artistId: artistId(row.artist),
    type: 'music',
    mediaType: 'song',
    starred: toIso(row.starred_at),
  };
}

export function albumToId3(row: AlbumRow): Record<string, unknown> {
  return {
    id: albumId(row.artist, row.album),
    name: row.album,
    artist: row.artist,
    artistId: artistId(row.artist),
    coverArt: row.cover_track_id ? String(row.cover_track_id) : undefined,
    songCount: row.song_count,
    duration: Math.round(row.duration || 0),
    year: row.year ?? undefined,
    created: toIso(row.created),
    starred: toIso(row.starred_at),
  };
}

/** Folder-style album entry used by getMusicDirectory / getAlbumList / search2. */
export function albumToDirChild(row: AlbumRow): Record<string, unknown> {
  return {
    id: albumId(row.artist, row.album),
    parent: artistId(row.artist),
    isDir: true,
    title: row.album,
    album: row.album,
    artist: row.artist,
    year: row.year ?? undefined,
    coverArt: row.cover_track_id ? String(row.cover_track_id) : undefined,
    created: toIso(row.created),
    starred: toIso(row.starred_at),
  };
}

export function artistToId3(row: ArtistRow): Record<string, unknown> {
  return {
    id: artistId(row.name),
    name: row.name,
    albumCount: row.album_count,
    coverArt: row.cover_track_id ? String(row.cover_track_id) : undefined,
  };
}

const IGNORED_ARTICLES = ['The ', 'El ', 'La ', 'Los ', 'Las ', 'Le ', 'Les '];

export function indexLetter(name: string): string {
  let n = name.trim();
  for (const article of IGNORED_ARTICLES) {
    if (n.length > article.length && n.toLowerCase().startsWith(article.toLowerCase())) {
      n = n.slice(article.length);
      break;
    }
  }
  const first = n.charAt(0).toUpperCase();
  return /[A-Z]/.test(first) ? first : '#';
}

export const IGNORED_ARTICLES_TEXT = 'The El La Los Las Le Les';

export function groupArtistsIntoIndexes(
  artists: ArtistRow[]
): Array<{name: string; artist: Array<Record<string, unknown>>}> {
  const groups = new Map<string, Array<Record<string, unknown>>>();
  for (const a of artists) {
    const letter = indexLetter(a.name);
    const list = groups.get(letter) ?? [];
    list.push(artistToId3(a));
    groups.set(letter, list);
  }
  return [...groups.entries()]
    .sort(([x], [y]) => (x === '#' ? 1 : y === '#' ? -1 : x.localeCompare(y)))
    .map(([name, artist]) => ({name, artist}));
}
