import {type Request, type Response, Router} from 'express';
import path from 'path';
import type {AuthRequest, AuthUser} from '../auth.ts';
import {COVERS_DIR, db, getJwtSecret, recordPlayHistory} from '../db.ts';
import {canManagePlaylist, canViewPlaylistWithShares} from '../playlistAccess.ts';
import {decryptSecret, verifySubsonicAuth} from '../subsonic/credentials.ts';
import {
  errorResponse,
  okResponse,
  toXml,
  type SubsonicEnvelope,
  type SubsonicErrorCode,
} from '../subsonic/format.ts';
import {parseId, playlistId as playlistIdString} from '../subsonic/ids.ts';
import {
  IGNORED_ARTICLES_TEXT,
  albumToDirChild,
  albumToId3,
  artistToId3,
  artistTracks,
  countVisibleTracks,
  getAlbum,
  getAlbumTracks,
  getArtist,
  getTrack,
  getTracks,
  groupArtistsIntoIndexes,
  listAlbums,
  listArtists,
  pageOffset,
  pageSize,
  playlistTracks,
  randomTracks,
  searchTracks,
  starredTracks,
  toIso,
  trackToChild,
  type AlbumListType,
  type Viewer,
} from '../subsonic/queries.ts';
import {visibleTrackClause} from '../trackAccess.ts';
import {handleStreamRequest} from './libraryRoutes.ts';

export const subsonicRouter = Router();

class SubsonicError extends Error {
  constructor(
    public code: SubsonicErrorCode,
    message: string
  ) {
    super(message);
  }
}

interface UserRow {
  id: number;
  username: string;
  role: 'admin' | 'listener';
  can_download: number;
  full_library: number;
  created_at: string;
  subsonic_secret: string | null;
}

// --- failed-login throttle (per IP + username) -----------------------------------------------
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 5 * 60_000;
const failures = new Map<string, {count: number; resetAt: number}>();

function throttleKey(req: Request, username: string): string {
  return `${req.ip ?? 'unknown'}|${username.toLowerCase()}`;
}
function isThrottled(key: string, now = Date.now()): boolean {
  const entry = failures.get(key);
  if (!entry) return false;
  if (now > entry.resetAt) {
    failures.delete(key);
    return false;
  }
  return entry.count >= FAIL_LIMIT;
}
function noteFailure(key: string, now = Date.now()): void {
  const entry = failures.get(key);
  if (!entry || now > entry.resetAt) failures.set(key, {count: 1, resetAt: now + FAIL_WINDOW_MS});
  else entry.count += 1;
}

// --- request helpers -------------------------------------------------------------------------
type Params = Record<string, unknown>;

function mergedParams(req: Request): Params {
  return {...(req.query as Params), ...((req.body as Params | undefined) ?? {})};
}
function first(params: Params, name: string): string | undefined {
  const v = params[name];
  const raw = Array.isArray(v) ? v[0] : v;
  return typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : undefined;
}
function all(params: Params, name: string): string[] {
  const v = params[name];
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  return list.filter((x): x is string | number => typeof x === 'string' || typeof x === 'number').map(String);
}
function intParam(params: Params, name: string): number | undefined {
  const raw = first(params, name);
  if (raw === undefined || !/^-?\d{1,9}$/.test(raw)) return undefined;
  return Number(raw);
}
function required(params: Params, name: string): string {
  const v = first(params, name);
  if (v === undefined || v === '') throw new SubsonicError(10, `Required parameter is missing: ${name}`);
  return v;
}
function searchText(params: Params): string {
  const q = (first(params, 'query') ?? '').trim();
  return q === '""' ? '' : q;
}

interface Ctx {
  user: UserRow;
  viewer: Viewer;
  authUser: AuthUser;
  params: Params;
  req: Request;
  res: Response;
}

type Handler = (ctx: Ctx) => Record<string, unknown> | Promise<Record<string, unknown>> | 'sent';

function send(req: Request, res: Response, params: Params, envelope: SubsonicEnvelope): void {
  const format = first(params, 'f');
  if (format === 'json' || format === 'jsonp') {
    const cb = first(params, 'callback');
    if (format === 'jsonp' && cb && /^[A-Za-z_$][\w$.]{0,63}$/.test(cb)) {
      res.type('application/javascript').send(`${cb}(${JSON.stringify(envelope)});`);
      return;
    }
    res.type('application/json').send(JSON.stringify(envelope));
    return;
  }
  res.type('application/xml; charset=utf-8').send(toXml(envelope));
}

// --- handlers --------------------------------------------------------------------------------
function trackIdFrom(params: Params, name = 'id'): number {
  const parsed = parseId(required(params, name));
  if (!parsed || parsed.kind !== 'track') throw new SubsonicError(70, 'Song not found');
  return parsed.id;
}

function playlistIdFrom(params: Params, name = 'id'): number {
  const raw = required(params, name);
  const parsed = parseId(raw.startsWith('pl-') ? raw : `pl-${raw}`);
  if (!parsed || parsed.kind !== 'playlist') throw new SubsonicError(70, 'Playlist not found');
  return parsed.id;
}

interface PlaylistRow {
  id: number;
  user_id: number;
  name: string;
  description: string | null;
  visibility: string | null;
  created_at: string;
  updated_at: string;
  owner_username: string | null;
}

function loadPlaylist(ctx: Ctx, id: number): PlaylistRow {
  const row = db
    .prepare(
      `SELECT p.id, p.user_id, p.name, p.description, p.visibility, p.created_at, p.updated_at,
              u.username AS owner_username
       FROM playlists p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?`
    )
    .get(id) as PlaylistRow | undefined;
  if (!row || !canViewPlaylistWithShares(db, ctx.authUser, row)) {
    throw new SubsonicError(70, 'Playlist not found');
  }
  return row;
}

function playlistToObject(ctx: Ctx, p: PlaylistRow, withEntries: boolean): Record<string, unknown> {
  const entries = playlistTracks(db, ctx.viewer, p.id);
  const cover = entries.find((e) => e.cover_file);
  return {
    id: playlistIdString(p.id),
    name: p.name,
    comment: p.description || undefined,
    owner: p.owner_username ?? undefined,
    public: p.visibility === 'public',
    songCount: entries.length,
    duration: Math.round(entries.reduce((sum, e) => sum + (e.duration || 0), 0)),
    created: toIso(p.created_at),
    changed: toIso(p.updated_at),
    coverArt: cover ? String(cover.id) : undefined,
    ...(withEntries ? {entry: entries.map(trackToChild)} : {}),
  };
}

function albumListType(raw: string | undefined): AlbumListType {
  const allowed: AlbumListType[] = [
    'random',
    'newest',
    'frequent',
    'recent',
    'alphabeticalByName',
    'alphabeticalByArtist',
    'byYear',
    'starred',
    'highest',
  ];
  if (!raw) throw new SubsonicError(10, 'Required parameter is missing: type');
  if (!allowed.includes(raw as AlbumListType)) throw new SubsonicError(0, `Unknown list type: ${raw}`);
  return raw as AlbumListType;
}

function albumList(ctx: Ctx) {
  return listAlbums(db, ctx.viewer, {
    type: albumListType(first(ctx.params, 'type')),
    size: pageSize(first(ctx.params, 'size'), 10),
    offset: pageOffset(first(ctx.params, 'offset')),
    fromYear: intParam(ctx.params, 'fromYear'),
    toYear: intParam(ctx.params, 'toYear'),
  });
}

function starTrackIds(ctx: Ctx, remove: boolean): void {
  const ids = new Set<number>();
  for (const raw of all(ctx.params, 'id')) {
    const p = parseId(raw);
    if (p?.kind === 'track') ids.add(p.id);
  }
  for (const raw of all(ctx.params, 'albumId')) {
    const p = parseId(raw);
    if (p?.kind === 'album') getAlbumTracks(db, ctx.viewer, p.artist, p.album).forEach((t) => ids.add(t.id));
  }
  for (const raw of all(ctx.params, 'artistId')) {
    const p = parseId(raw);
    if (p?.kind === 'artist') artistTracks(db, ctx.viewer, p.name).forEach((t) => ids.add(t.id));
  }
  for (const id of ids) {
    if (!getTrack(db, ctx.viewer, id)) continue;
    if (remove) {
      db.prepare('DELETE FROM liked_tracks WHERE user_id = ? AND track_id = ?').run(ctx.user.id, id);
    } else {
      db.prepare('INSERT OR IGNORE INTO liked_tracks (user_id, track_id) VALUES (?, ?)').run(ctx.user.id, id);
    }
  }
}

function addTracksToPlaylist(ctx: Ctx, playlistId: number, ids: string[]): void {
  const row = db
    .prepare('SELECT COALESCE(MAX(position), -1) AS m FROM playlist_tracks WHERE playlist_id = ?')
    .get(playlistId) as {m: number};
  let position = row.m + 1;
  const insert = db.prepare('INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)');
  for (const raw of ids) {
    const p = parseId(raw);
    if (p?.kind !== 'track' || !getTrack(db, ctx.viewer, p.id)) continue;
    insert.run(playlistId, p.id, position++);
  }
}

function coverFileFor(ctx: Ctx, rawId: string): string | null {
  const parsed = parseId(rawId);
  if (!parsed) return null;
  const vis = visibleTrackClause(ctx.viewer, 't');
  let row: {cover_file: string | null} | undefined;
  if (parsed.kind === 'track') {
    row = db
      .prepare(`SELECT t.cover_file FROM tracks t WHERE t.id = ? AND ${vis.sql}`)
      .get(parsed.id, ...vis.params) as typeof row;
  } else if (parsed.kind === 'album') {
    row = db
      .prepare(
        `SELECT t.cover_file FROM tracks t
         WHERE t.artist = ? AND t.album = ? AND t.cover_file IS NOT NULL AND ${vis.sql} LIMIT 1`
      )
      .get(parsed.artist, parsed.album, ...vis.params) as typeof row;
  } else if (parsed.kind === 'artist') {
    row = db
      .prepare(
        `SELECT t.cover_file FROM tracks t
         WHERE t.artist = ? AND t.cover_file IS NOT NULL AND ${vis.sql} LIMIT 1`
      )
      .get(parsed.name, ...vis.params) as typeof row;
  } else if (parsed.kind === 'playlist') {
    const entry = playlistTracks(db, ctx.viewer, parsed.id).find((e) => e.cover_file);
    row = entry ? {cover_file: entry.cover_file} : undefined;
  }
  return row?.cover_file ?? null;
}

const handlers: Record<string, Handler> = {
  ping: () => ({}),

  getLicense: () => ({license: {valid: true, email: '', licenseExpires: '2099-12-31T00:00:00.000Z'}}),

  getOpenSubsonicExtensions: () => ({openSubsonicExtensions: []}),

  getMusicFolders: () => ({musicFolders: {musicFolder: [{id: 1, name: 'Music'}]}}),

  getUser: (ctx) => {
    const wanted = first(ctx.params, 'username') ?? ctx.user.username;
    if (wanted.toLowerCase() !== ctx.user.username.toLowerCase() && ctx.user.role !== 'admin') {
      throw new SubsonicError(50, 'Not authorized to view other users');
    }
    return {
      user: {
        username: ctx.user.username,
        email: '',
        scrobblingEnabled: true,
        adminRole: false,
        settingsRole: false,
        downloadRole: ctx.authUser.can_download,
        uploadRole: false,
        playlistRole: true,
        coverArtRole: false,
        commentRole: false,
        podcastRole: false,
        streamRole: true,
        jukeboxRole: false,
        shareRole: false,
        videoConversionRole: false,
        folder: [1],
      },
    };
  },

  getScanStatus: (ctx) => ({scanStatus: {scanning: false, count: countVisibleTracks(db, ctx.viewer)}}),
  startScan: (ctx) => ({scanStatus: {scanning: false, count: countVisibleTracks(db, ctx.viewer)}}),

  getArtists: (ctx) => ({
    artists: {
      ignoredArticles: IGNORED_ARTICLES_TEXT,
      index: groupArtistsIntoIndexes(listArtists(db, ctx.viewer)),
    },
  }),

  getIndexes: (ctx) => ({
    indexes: {
      ignoredArticles: IGNORED_ARTICLES_TEXT,
      lastModified: Date.now(),
      index: groupArtistsIntoIndexes(listArtists(db, ctx.viewer)),
    },
  }),

  getArtist: (ctx) => {
    const parsed = parseId(required(ctx.params, 'id'));
    if (!parsed || parsed.kind !== 'artist') throw new SubsonicError(70, 'Artist not found');
    const artist = getArtist(db, ctx.viewer, parsed.name);
    if (!artist) throw new SubsonicError(70, 'Artist not found');
    const albums = listAlbums(db, ctx.viewer, {
      type: 'byYear',
      fromYear: 0,
      toYear: 9999,
      size: 500,
      offset: 0,
      artist: parsed.name,
    });
    const undated = listAlbums(db, ctx.viewer, {
      type: 'alphabeticalByName',
      size: 500,
      offset: 0,
      artist: parsed.name,
    }).filter((a) => !a.year);
    return {artist: {...artistToId3(artist), album: [...albums, ...undated].map(albumToId3)}};
  },

  getAlbum: (ctx) => {
    const parsed = parseId(required(ctx.params, 'id'));
    if (!parsed || parsed.kind !== 'album') throw new SubsonicError(70, 'Album not found');
    const album = getAlbum(db, ctx.viewer, parsed.artist, parsed.album);
    if (!album) throw new SubsonicError(70, 'Album not found');
    const songs = getAlbumTracks(db, ctx.viewer, parsed.artist, parsed.album);
    return {album: {...albumToId3(album), song: songs.map(trackToChild)}};
  },

  getMusicDirectory: (ctx) => {
    const parsed = parseId(required(ctx.params, 'id'));
    if (parsed?.kind === 'artist') {
      const artist = getArtist(db, ctx.viewer, parsed.name);
      if (!artist) throw new SubsonicError(70, 'Directory not found');
      const albums = listAlbums(db, ctx.viewer, {
        type: 'alphabeticalByName',
        size: 500,
        offset: 0,
        artist: parsed.name,
      });
      return {directory: {id: required(ctx.params, 'id'), name: artist.name, child: albums.map(albumToDirChild)}};
    }
    if (parsed?.kind === 'album') {
      const album = getAlbum(db, ctx.viewer, parsed.artist, parsed.album);
      if (!album) throw new SubsonicError(70, 'Directory not found');
      return {
        directory: {
          id: required(ctx.params, 'id'),
          parent: albumToDirChild(album).parent,
          name: album.album,
          child: getAlbumTracks(db, ctx.viewer, parsed.artist, parsed.album).map(trackToChild),
        },
      };
    }
    throw new SubsonicError(70, 'Directory not found');
  },

  getSong: (ctx) => {
    const track = getTrack(db, ctx.viewer, trackIdFrom(ctx.params));
    if (!track) throw new SubsonicError(70, 'Song not found');
    return {song: trackToChild(track)};
  },

  getAlbumList2: (ctx) => ({albumList2: {album: albumList(ctx).map(albumToId3)}}),
  getAlbumList: (ctx) => ({albumList: {album: albumList(ctx).map(albumToDirChild)}}),

  getRandomSongs: (ctx) => ({
    randomSongs: {
      song: randomTracks(
        db,
        ctx.viewer,
        pageSize(first(ctx.params, 'size'), 10),
        intParam(ctx.params, 'fromYear'),
        intParam(ctx.params, 'toYear')
      ).map(trackToChild),
    },
  }),

  getStarred2: (ctx) => ({
    starred2: {
      album: listAlbums(db, ctx.viewer, {type: 'starred', size: 500, offset: 0}).map(albumToId3),
      song: starredTracks(db, ctx.viewer).map(trackToChild),
    },
  }),
  getStarred: (ctx) => ({
    starred: {
      album: listAlbums(db, ctx.viewer, {type: 'starred', size: 500, offset: 0}).map(albumToDirChild),
      song: starredTracks(db, ctx.viewer).map(trackToChild),
    },
  }),

  search3: (ctx) => {
    const q = searchText(ctx.params);
    const artists = listArtists(db, ctx.viewer, q || undefined);
    const aOff = pageOffset(first(ctx.params, 'artistOffset'));
    const aCnt = pageSize(first(ctx.params, 'artistCount'), 20);
    return {
      searchResult3: {
        artist: artists.slice(aOff, aOff + aCnt).map(artistToId3),
        album: listAlbums(db, ctx.viewer, {
          type: 'alphabeticalByName',
          size: pageSize(first(ctx.params, 'albumCount'), 20),
          offset: pageOffset(first(ctx.params, 'albumOffset')),
          search: q || undefined,
        }).map(albumToId3),
        song: searchTracks(
          db,
          ctx.viewer,
          q,
          pageSize(first(ctx.params, 'songCount'), 20),
          pageOffset(first(ctx.params, 'songOffset'))
        ).map(trackToChild),
      },
    };
  },

  search2: (ctx) => {
    const q = searchText(ctx.params);
    const artists = listArtists(db, ctx.viewer, q || undefined);
    const aOff = pageOffset(first(ctx.params, 'artistOffset'));
    const aCnt = pageSize(first(ctx.params, 'artistCount'), 20);
    return {
      searchResult2: {
        artist: artists.slice(aOff, aOff + aCnt).map((a) => ({id: artistToId3(a).id, name: a.name})),
        album: listAlbums(db, ctx.viewer, {
          type: 'alphabeticalByName',
          size: pageSize(first(ctx.params, 'albumCount'), 20),
          offset: pageOffset(first(ctx.params, 'albumOffset')),
          search: q || undefined,
        }).map(albumToDirChild),
        song: searchTracks(
          db,
          ctx.viewer,
          q,
          pageSize(first(ctx.params, 'songCount'), 20),
          pageOffset(first(ctx.params, 'songOffset'))
        ).map(trackToChild),
      },
    };
  },

  star: (ctx) => {
    starTrackIds(ctx, false);
    return {};
  },
  unstar: (ctx) => {
    starTrackIds(ctx, true);
    return {};
  },
  setRating: () => ({}),

  scrobble: (ctx) => {
    if (first(ctx.params, 'submission') === 'false') return {};
    const times = all(ctx.params, 'time');
    all(ctx.params, 'id').forEach((raw, i) => {
      const parsed = parseId(raw);
      if (parsed?.kind !== 'track') return;
      const track = getTrack(db, ctx.viewer, parsed.id);
      if (!track) return;
      const at = Number(times[i]);
      recordPlayHistory({
        userId: ctx.user.id,
        title: track.title,
        artist: track.artist,
        trackId: track.id,
        playedAt: Number.isFinite(at) && at > 0 ? at : undefined,
      });
    });
    return {};
  },

  getPlaylists: (ctx) => {
    const rows = db
      .prepare(
        `SELECT p.id, p.user_id, p.name, p.description, p.visibility, p.created_at, p.updated_at,
                u.username AS owner_username
         FROM playlists p LEFT JOIN users u ON u.id = p.user_id
         WHERE p.user_id = ? OR ? = 'admin' OR p.visibility = 'public'
            OR EXISTS (SELECT 1 FROM playlist_shares ps WHERE ps.playlist_id = p.id AND ps.user_id = ?)
         ORDER BY p.name COLLATE NOCASE ASC`
      )
      .all(ctx.user.id, ctx.user.role, ctx.user.id) as PlaylistRow[];
    return {playlists: {playlist: rows.map((p) => playlistToObject(ctx, p, false))}};
  },

  getPlaylist: (ctx) => ({playlist: playlistToObject(ctx, loadPlaylist(ctx, playlistIdFrom(ctx.params)), true)}),

  createPlaylist: (ctx) => {
    const existingId = first(ctx.params, 'playlistId');
    const songIds = all(ctx.params, 'songId');
    let id: number;
    if (existingId) {
      id = playlistIdFrom(ctx.params, 'playlistId');
      const row = loadPlaylist(ctx, id);
      if (!canManagePlaylist(ctx.authUser, row)) throw new SubsonicError(50, 'Not allowed to change this playlist');
      db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(id);
      const name = first(ctx.params, 'name')?.trim();
      if (name) db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name.slice(0, 100), id);
    } else {
      const name = required(ctx.params, 'name').trim().slice(0, 100);
      if (!name) throw new SubsonicError(10, 'Required parameter is missing: name');
      const info = db
        .prepare("INSERT INTO playlists (user_id, name, description, visibility, source) VALUES (?, ?, '', 'private', 'manual')")
        .run(ctx.user.id, name);
      id = Number(info.lastInsertRowid);
    }
    addTracksToPlaylist(ctx, id, songIds);
    db.prepare("UPDATE playlists SET updated_at = datetime('now') WHERE id = ?").run(id);
    return {playlist: playlistToObject(ctx, loadPlaylist(ctx, id), true)};
  },

  updatePlaylist: (ctx) => {
    const id = playlistIdFrom(ctx.params, 'playlistId');
    const row = loadPlaylist(ctx, id);
    if (!canManagePlaylist(ctx.authUser, row)) throw new SubsonicError(50, 'Not allowed to change this playlist');
    const name = first(ctx.params, 'name')?.trim();
    if (name) db.prepare('UPDATE playlists SET name = ? WHERE id = ?').run(name.slice(0, 100), id);
    const comment = first(ctx.params, 'comment');
    if (comment !== undefined) {
      db.prepare('UPDATE playlists SET description = ? WHERE id = ?').run(comment.slice(0, 300), id);
    }
    const isPublic = first(ctx.params, 'public');
    if (isPublic === 'true' || isPublic === 'false') {
      db.prepare('UPDATE playlists SET visibility = ? WHERE id = ?').run(
        isPublic === 'true' ? 'public' : 'private',
        id
      );
    }
    const removeIdx = new Set(all(ctx.params, 'songIndexToRemove').map(Number).filter((n) => Number.isInteger(n) && n >= 0));
    if (removeIdx.size > 0) {
      const entries = playlistTracks(db, ctx.viewer, id);
      for (const idx of removeIdx) {
        const entry = entries[idx];
        if (entry) db.prepare('DELETE FROM playlist_tracks WHERE id = ?').run(entry.entry_id);
      }
    }
    addTracksToPlaylist(ctx, id, all(ctx.params, 'songIdToAdd'));
    db.prepare("UPDATE playlists SET updated_at = datetime('now') WHERE id = ?").run(id);
    return {};
  },

  deletePlaylist: (ctx) => {
    const id = playlistIdFrom(ctx.params);
    const row = loadPlaylist(ctx, id);
    if (!canManagePlaylist(ctx.authUser, row)) throw new SubsonicError(50, 'Not allowed to delete this playlist');
    db.prepare('DELETE FROM playlists WHERE id = ?').run(id);
    return {};
  },

  stream: (ctx) => {
    const id = trackIdFrom(ctx.params);
    const fake = ctx.req as AuthRequest;
    fake.user = ctx.authUser;
    fake.params = {...fake.params, trackId: String(id)};
    void handleStreamRequest(fake, ctx.res, ctx.req.method === 'HEAD');
    return 'sent';
  },

  download: (ctx) => {
    if (!ctx.authUser.can_download) throw new SubsonicError(50, 'Downloads are not allowed for this user');
    return handlers.stream(ctx);
  },

  getCoverArt: (ctx) => {
    const file = coverFileFor(ctx, required(ctx.params, 'id'));
    if (!file) throw new SubsonicError(70, 'Cover art not found');
    ctx.res.setHeader('Cache-Control', 'private, max-age=86400');
    ctx.res.sendFile(path.join(COVERS_DIR, path.basename(file)), (err) => {
      if (err && !ctx.res.headersSent) ctx.res.status(404).end();
    });
    return 'sent';
  },

  // Features this server does not have: answer with empty results so clients do not show errors.
  getNowPlaying: () => ({nowPlaying: {}}),
  getGenres: () => ({genres: {}}),
  getSongsByGenre: () => ({songsByGenre: {}}),
  getArtistInfo2: () => ({artistInfo2: {}}),
  getArtistInfo: () => ({artistInfo: {}}),
  getAlbumInfo2: () => ({albumInfo: {}}),
  getAlbumInfo: () => ({albumInfo: {}}),
  getSimilarSongs2: () => ({similarSongs2: {}}),
  getSimilarSongs: () => ({similarSongs: {}}),
  getTopSongs: () => ({topSongs: {}}),
  getLyrics: () => ({lyrics: {}}),
  getLyricsBySongId: () => ({lyricsList: {structuredLyrics: []}}),
  getBookmarks: () => ({bookmarks: {}}),
  createBookmark: () => ({}),
  deleteBookmark: () => ({}),
  getPlayQueue: () => ({}),
  savePlayQueue: () => ({}),
  getPodcasts: () => ({podcasts: {}}),
  getNewestPodcasts: () => ({newestPodcasts: {}}),
  getInternetRadioStations: () => ({internetRadioStations: {}}),
  getShares: () => ({shares: {}}),
  getChatMessages: () => ({chatMessages: {}}),
  getVideos: () => ({videos: {}}),
};

function authenticate(req: Request, params: Params): UserRow {
  const username = first(params, 'u');
  if (!username) throw new SubsonicError(10, 'Required parameter is missing: u');
  const key = throttleKey(req, username);
  if (isThrottled(key)) throw new SubsonicError(40, 'Wrong username or password');

  const row = db
    .prepare(
      `SELECT id, username, role, can_download, full_library, created_at, subsonic_secret
       FROM users WHERE username = ? COLLATE NOCASE`
    )
    .get(username) as UserRow | undefined;
  const secret = row?.subsonic_secret ? decryptSecret(row.subsonic_secret, getJwtSecret()) : null;
  if (!row || !secret || !verifySubsonicAuth({p: first(params, 'p'), t: first(params, 't'), s: first(params, 's')}, secret)) {
    noteFailure(key);
    throw new SubsonicError(40, 'Wrong username or password');
  }
  failures.delete(key);
  return row;
}

subsonicRouter.all('/:method', (req, res) => {
  const params = mergedParams(req);
  const name = String(req.params.method).replace(/\.view$/i, '');
  try {
    const user = authenticate(req, params);
    const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : undefined;
    if (!handler) throw new SubsonicError(0, `Unknown method: ${name}`);

    const authUser: AuthUser = {
      id: user.id,
      username: user.username,
      role: user.role,
      can_download: Boolean(user.can_download) || user.role === 'admin',
      full_library: Boolean(user.full_library) || user.role === 'admin',
      created_at: user.created_at,
    };
    const viewer: Viewer = {id: user.id, role: user.role, full_library: authUser.full_library};
    const result = handler({user, viewer, authUser, params, req, res});

    const finish = (value: Record<string, unknown> | 'sent') => {
      if (value === 'sent') return;
      send(req, res, params, okResponse(value));
    };
    if (result instanceof Promise) {
      result.then(finish).catch((err) => fail(err));
    } else {
      finish(result);
    }
  } catch (err) {
    fail(err);
  }

  function fail(err: unknown): void {
    if (res.headersSent) return;
    if (err instanceof SubsonicError) {
      send(req, res, params, errorResponse(err.code, err.message));
    } else {
      console.error('[subsonic] unexpected error in', name, err);
      send(req, res, params, errorResponse(0, 'Internal server error'));
    }
  }
});
