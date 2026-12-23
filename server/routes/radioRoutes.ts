import {Router, type Response} from 'express';
import {type AuthRequest, requireAuth} from '../auth.ts';
import {db} from '../db.ts';
import {
  browseStations,
  getCountries,
  getStation,
  parseCoords,
  parseCountryCode,
  parseRadioSort,
  reportStationPlay,
  searchPlaces,
  toPublicStation,
  type RadioStation,
} from '../radio.ts';
import {getStationSong, IcyDemuxer, parseIcySong, trackStation} from '../icy.ts';
import {openPublicUrl, openStationStream, readLimited} from '../radioStream.ts';

export const radioRouter = Router();
radioRouter.use(requireAuth);

const MAX_FAVORITES = 500;
const MAX_RECENTS = 30;
/** A paused player stops reading. After this long the station connection is dropped. */
const STALLED_LISTENER_MS = 2 * 60_000;

const DIRECTORY_DOWN = 'The radio directory is not answering right now. Try again in a moment.';

/** Saved station details keep favorites usable when the directory is down. */
function savedStation(userId: number, id: string): RadioStation | null {
  const row = db
    .prepare('SELECT station FROM radio_user_stations WHERE user_id = ? AND station_id = ?')
    .get(userId, id.toLowerCase()) as {station: string} | undefined;
  return row ? (JSON.parse(row.station) as RadioStation) : null;
}

async function findStation(userId: number, id: string): Promise<RadioStation | null> {
  try {
    return (await getStation(id)) ?? savedStation(userId, id);
  } catch (err) {
    const saved = savedStation(userId, id);
    if (saved) return saved;
    throw err;
  }
}

function listSaved(userId: number) {
  const read = (where: string, limit: number) =>
    (
      db
        .prepare(`SELECT station FROM radio_user_stations WHERE user_id = ? AND ${where} DESC LIMIT ?`)
        .all(userId, limit) as Array<{station: string}>
    ).map((r) => toPublicStation(JSON.parse(r.station) as RadioStation));
  return {
    favorites: read('favorited_at IS NOT NULL ORDER BY favorited_at', MAX_FAVORITES),
    recents: read('last_played_at IS NOT NULL ORDER BY last_played_at', MAX_RECENTS),
  };
}

function savePlay(userId: number, station: RadioStation): void {
  db.prepare(
    `INSERT INTO radio_user_stations (user_id, station_id, station, last_played_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id, station_id) DO UPDATE SET station = excluded.station, last_played_at = excluded.last_played_at`
  ).run(userId, station.id, JSON.stringify(station), Date.now());
  db.prepare(
    `DELETE FROM radio_user_stations WHERE user_id = ? AND favorited_at IS NULL AND station_id NOT IN
       (SELECT station_id FROM radio_user_stations WHERE user_id = ? AND last_played_at IS NOT NULL
        ORDER BY last_played_at DESC LIMIT ?)`
  ).run(userId, userId, MAX_RECENTS);
}

/** Cloudflare adds the visitor's country; the browser's region is the fallback. */
function homeCountryOf(req: AuthRequest): string {
  return (
    parseCountryCode(req.headers['cf-ipcountry']).replace(/^(XX|T1)$/, '') ||
    parseCountryCode(req.query.region)
  );
}

radioRouter.get('/places', async (req: AuthRequest, res) => {
  const name = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  if (name.length < 2) {
    res.json({places: []});
    return;
  }
  try {
    res.json({places: await searchPlaces(name, homeCountryOf(req))});
  } catch (err) {
    console.warn('[radio] place search failed:', err instanceof Error ? err.message : 'error');
    res.status(502).json({error: 'Place search is not answering right now. Try again in a moment.'});
  }
});

radioRouter.get('/stations', async (req: AuthRequest, res) => {
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? value.trim().slice(0, max) : '';
  const offset = Math.floor(Number(req.query.offset));
  try {
    const result = await browseStations({
      q: text(req.query.q, 80),
      near: req.query.near === '1',
      country: parseCountryCode(req.query.country),
      tag: text(req.query.tag, 40).toLowerCase(),
      sort: parseRadioSort(req.query.sort),
      coords: parseCoords(req.query.lat, req.query.lon),
      homeCountry: homeCountryOf(req),
      offset: Number.isFinite(offset) && offset > 0 ? Math.min(offset, 10_000) : 0,
    });
    res.json(result);
  } catch (err) {
    console.warn('[radio] directory request failed:', err instanceof Error ? err.message : 'error');
    res.status(502).json({error: DIRECTORY_DOWN});
  }
});

radioRouter.get('/countries', async (_req, res) => {
  try {
    res.json({countries: await getCountries()});
  } catch {
    res.status(502).json({error: DIRECTORY_DOWN});
  }
});

radioRouter.get('/me', (req: AuthRequest, res) => {
  res.json(listSaved(req.user!.id));
});

radioRouter.put('/favorites/:id', async (req: AuthRequest, res) => {
  try {
    const station = await findStation(req.user!.id, req.params.id);
    if (!station) {
      res.status(404).json({error: 'Station not found'});
      return;
    }
    db.prepare(
      `INSERT INTO radio_user_stations (user_id, station_id, station, favorited_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, station_id) DO UPDATE SET station = excluded.station,
         favorited_at = COALESCE(favorited_at, excluded.favorited_at)`
    ).run(req.user!.id, station.id, JSON.stringify(station), Date.now());
    res.json(listSaved(req.user!.id));
  } catch {
    res.status(502).json({error: DIRECTORY_DOWN});
  }
});

radioRouter.delete('/favorites/:id', (req: AuthRequest, res) => {
  const args = [req.user!.id, String(req.params.id).toLowerCase()];
  db.prepare('UPDATE radio_user_stations SET favorited_at = NULL WHERE user_id = ? AND station_id = ?').run(...args);
  db.prepare(
    'DELETE FROM radio_user_stations WHERE user_id = ? AND station_id = ? AND last_played_at IS NULL'
  ).run(...args);
  res.json(listSaved(req.user!.id));
});

/** Relays a station so http-only streams work on the https app. Nothing is written to disk. */
radioRouter.get('/stream/:id', async (req: AuthRequest, res: Response) => {
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    const station = await findStation(req.user!.id, req.params.id);
    if (!station) {
      res.status(404).json({error: 'Station not found'});
      return;
    }
    const {res: upstream, type, metaInterval} = await openStationStream(station.url, abort.signal);
    if (res.destroyed) {
      upstream.destroy();
      return;
    }
    savePlay(req.user!.id, station);
    reportStationPlay(station.id);

    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store, no-transform',
      'Accept-Ranges': 'none',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    const song = trackStation(station.id);
    const demuxer = metaInterval
      ? new IcyDemuxer(metaInterval, (block) => {
          const next = parseIcySong(block, station.name);
          if (next !== undefined) song.update(next);
        })
      : null;
    // Drops both a silent station and a listener that stopped reading
    let lastWrite = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastWrite > STALLED_LISTENER_MS) {
        upstream.destroy();
        res.destroy();
      }
    }, 15_000);
    upstream.on('data', (chunk: Buffer) => {
      lastWrite = Date.now();
      const audio = demuxer ? demuxer.push(chunk) : chunk;
      if (audio.length > 0 && !res.write(audio)) {
        upstream.pause();
        res.once('drain', () => upstream.resume());
      }
    });
    upstream.on('end', () => res.end());
    upstream.on('error', () => res.destroy());
    res.on('close', () => {
      clearInterval(watchdog);
      song.close();
      upstream.destroy();
    });
  } catch (err) {
    if (abort.signal.aborted) return;
    console.warn('[radio] stream failed:', err instanceof Error ? err.message : 'error');
    if (!res.headersSent) res.status(502).json({error: 'This station is not available right now'});
    else res.destroy();
  }
});

/** Song on air, when the station sends titles and someone is listening through this server. */
radioRouter.get('/now/:id', (req, res) => {
  res.set('Cache-Control', 'no-store').json({song: getStationSong(req.params.id)});
});

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/x-icon', 'image/vnd.microsoft.icon']);

radioRouter.get('/logo/:id', async (req: AuthRequest, res) => {
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  try {
    const station = await findStation(req.user!.id, req.params.id);
    if (!station?.favicon) throw new Error('No logo');
    const upstream = await openPublicUrl(station.favicon, {}, 6000, abort.signal);
    const type = (upstream.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) {
      upstream.destroy();
      throw new Error('Not an image');
    }
    const body = await readLimited(upstream, 2 * 1024 * 1024);
    res.set({
      'Content-Type': type,
      'Cache-Control': 'private, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(body);
  } catch {
    if (!res.headersSent && !res.destroyed) {
      res.set('Cache-Control', 'private, max-age=3600').status(404).end();
    }
  }
});
