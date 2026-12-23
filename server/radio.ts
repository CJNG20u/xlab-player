/**
 * Live radio: station directory (Radio Browser, through the radio-browser-api package) and pure
 * helpers. HTTP routes live in routes/radioRoutes.ts and the outbound stream relay in radioStream.ts.
 */
import {RadioBrowserApi, type AdvancedStationQuery, type Station} from 'radio-browser-api';

/** Station fields the app uses. Stream URLs stay on the server; clients play through the relay. */
export interface RadioStation {
  id: string;
  name: string;
  url: string;
  favicon: string;
  tags: string[];
  country: string;
  countryCode: string;
  state: string;
  codec: string;
  bitrate: number;
  votes: number;
  clicks: number;
  lat: number | null;
  lon: number | null;
}

export type PublicRadioStation = Omit<RadioStation, 'url' | 'favicon' | 'lat' | 'lon'> & {
  hasLogo: boolean;
  distanceKm?: number;
};

export type RadioSort = 'recommended' | 'popular' | 'votes' | 'name';

export const STATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RADIO_PAGE_SIZE = 30;
/** Stations farther away than this are not called local. */
export const LOCAL_RADIUS_KM = 160;

export function parseRadioSort(value: unknown): RadioSort {
  return value === 'popular' || value === 'votes' || value === 'name' ? value : 'recommended';
}

export function parseCountryCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-Z]{2}$/.test(code) ? code : '';
}

/** Rounded to about 1 km. Exact positions are never needed, stored or logged. */
export function parseCoords(lat: unknown, lon: unknown): {lat: number; lon: number} | null {
  if (typeof lat !== 'string' || typeof lon !== 'string' || !lat.trim() || !lon.trim()) return null;
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
    return null;
  }
  return {lat: Math.round(la * 100) / 100, lon: Math.round(lo * 100) / 100};
}

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/[\x00-\x1F\s]+/g, ' ').trim().slice(0, max) : '';

/** Null for entries that cannot be played by a plain audio element (HLS playlists, bad URLs). */
export function toRadioStation(s: Station): RadioStation | null {
  if (!STATION_ID_RE.test(s.id) || s.hls) return null;
  const url = s.urlResolved || s.url;
  if (!/^https?:\/\//i.test(url) || /\.m3u8(\?|$)/i.test(url)) return null;
  const name = clean(s.name, 120);
  if (!name) return null;
  const hasGeo = typeof s.geoLat === 'number' && typeof s.geoLong === 'number' && !(s.geoLat === 0 && s.geoLong === 0);
  return {
    id: s.id.toLowerCase(),
    name,
    url,
    favicon: /^https?:\/\//i.test(s.favicon || '') ? s.favicon : '',
    tags: s.tags.map((t) => clean(t, 24)).filter(Boolean).slice(0, 4),
    country: clean(s.country, 60),
    countryCode: parseCountryCode(s.countryCode),
    state: clean(s.state, 60),
    codec: clean(s.codec, 12).toUpperCase().replace('UNKNOWN', ''),
    bitrate: Number.isFinite(s.bitrate) && s.bitrate > 0 ? Math.min(s.bitrate, 2000) : 0,
    votes: Number(s.votes) || 0,
    clicks: Number(s.clickCount) || 0,
    lat: hasGeo ? (s.geoLat as number) : null,
    lon: hasGeo ? (s.geoLong as number) : null,
  };
}

export function toPublicStation(
  s: RadioStation,
  from?: {lat: number; lon: number} | null
): PublicRadioStation {
  const {url: _url, favicon, lat, lon, ...rest} = s;
  const km = from && lat !== null && lon !== null ? distanceKm(from.lat, from.lon, lat, lon) : null;
  return {
    ...rest,
    hasLogo: Boolean(favicon),
    // Only worth showing for stations within reach
    ...(km !== null && km <= LOCAL_RADIUS_KM * 2 ? {distanceKm: Math.round(km)} : {}),
  };
}

/** Drops repeats: the directory often lists one station several times under the same name. */
export function dedupeStations(stations: RadioStation[]): RadioStation[] {
  const seen = new Set<string>();
  return stations.filter((s) => {
    const nameKey = `${s.countryCode}|${s.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')}`;
    if (seen.has(s.id) || seen.has(nameKey)) return false;
    seen.add(s.id);
    seen.add(nameKey);
    return true;
  });
}

/** Closest first. Within the same 15 km band the more popular station wins. */
export function pickNearby(
  stations: RadioStation[],
  from: {lat: number; lon: number},
  radiusKm = LOCAL_RADIUS_KM
): RadioStation[] {
  return stations
    .filter((s) => s.lat !== null && s.lon !== null)
    .map((s) => ({s, d: distanceKm(from.lat, from.lon, s.lat as number, s.lon as number)}))
    .filter(({d}) => d <= radiusKm)
    .sort((a, b) => Math.floor(a.d / 15) - Math.floor(b.d / 15) || b.s.clicks - a.s.clicks)
    .map(({s}) => s);
}

// ---------------------------------------------------------------------------
// Directory access
// ---------------------------------------------------------------------------

const USER_AGENT = 'xlabplayer/2 (+https://github.com/CJNG20u/xlab-player)';
const FALLBACK_SERVER = 'https://de1.api.radio-browser.info';
const REQUEST_TIMEOUT_MS = 12_000;
const LIST_TTL_MS = 15 * 60_000;
const GEO_TTL_MS = 12 * 60 * 60_000;
const MAX_CACHE_ENTRIES = 200;

// The directory only knows the lowercase name and falls back to sorting by name for anything else,
// while the package's type spells it clickCount.
export const BY_CLICKS = 'clickcount' as 'clickCount';

const api = new RadioBrowserApi(USER_AGENT, true);
let servers: string[] = [];

async function loadServers(): Promise<void> {
  try {
    const list = await api.resolveBaseUrl({signal: AbortSignal.timeout(6000)});
    const names = Array.from(new Set(list.map((s) => s.name))).filter((n) =>
      /^[a-z0-9.-]+\.radio-browser\.info$/i.test(n)
    );
    servers = names.map((n) => `https://${n}`).sort(() => Math.random() - 0.5);
  } catch {
    servers = [];
  }
  if (!servers.includes(FALLBACK_SERVER)) servers.push(FALLBACK_SERVER);
}

/** Runs a directory request, moving on to the next mirror when one is down. */
async function withServer<T>(run: (config: RequestInit) => Promise<T>): Promise<T> {
  if (process.env.RADIO_BROWSER_URL) servers = [process.env.RADIO_BROWSER_URL];
  else if (servers.length === 0) await loadServers();
  let lastError: unknown;
  for (const server of servers.slice(0, 3)) {
    api.setBaseUrl(server);
    try {
      const result = await run({signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)});
      if (servers[0] !== server) servers = [server, ...servers.filter((s) => s !== server)];
      return result;
    } catch (err) {
      lastError = err;
    }
  }
  servers = [];
  throw lastError instanceof Error ? lastError : new Error('Radio directory request failed');
}

const listCache = new Map<string, {at: number; ttl: number; value: Promise<unknown>}>();

/** Shares in-flight requests, and serves the last good answer when a refresh fails. */
async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = listCache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as Promise<T>;
  const value = load().catch(async (err) => {
    if (hit) {
      listCache.set(key, {at: Date.now(), ttl: 60_000, value: hit.value});
      return hit.value as Promise<T>;
    }
    listCache.delete(key);
    throw err;
  });
  listCache.set(key, {at: Date.now(), ttl, value});
  while (listCache.size > MAX_CACHE_ENTRIES) {
    listCache.delete(listCache.keys().next().value as string);
  }
  return value;
}

const stationsById = new Map<string, RadioStation>();

function remember(stations: RadioStation[]): RadioStation[] {
  for (const s of stations) {
    stationsById.delete(s.id);
    stationsById.set(s.id, s);
  }
  while (stationsById.size > 20_000) {
    stationsById.delete(stationsById.keys().next().value as string);
  }
  return stations;
}

const normalize = (list: Station[]): RadioStation[] =>
  remember(list.map(toRadioStation).filter((s): s is RadioStation => s !== null));

function search(query: AdvancedStationQuery, ttl = LIST_TTL_MS): Promise<RadioStation[]> {
  return cached(`search:${JSON.stringify(query)}`, ttl, () =>
    withServer(async (config) => normalize(await api.searchStations(query, config, true)))
  );
}

export async function getStation(id: string): Promise<RadioStation | null> {
  const key = id.toLowerCase();
  if (!STATION_ID_RE.test(key)) return null;
  const known = stationsById.get(key);
  if (known) return known;
  const [station] = await withServer(async (config) =>
    normalize(await api.getStationsBy('byUuid', key, undefined, config))
  );
  return station ?? null;
}

/** The directory asks apps to report plays. It receives the station id only. */
export function reportStationPlay(id: string): void {
  void withServer((config) => api.sendStationClick(id, config)).catch(() => {});
}

export function getCountries(): Promise<Array<{code: string; count: number}>> {
  return cached('countries', GEO_TTL_MS, () =>
    withServer(async (config) =>
      (await api.getCountryCodes(undefined, {hideBroken: true}, config))
        .map((c) => ({code: parseCountryCode(c.name), count: c.stationcount}))
        .filter((c) => c.code && c.count > 0)
    )
  );
}

function geoStations(countryCode?: string): Promise<RadioStation[]> {
  return search(
    {
      hasGeoInfo: true,
      order: BY_CLICKS,
      reverse: true,
      limit: countryCode ? 6000 : 4000,
      ...(countryCode ? {countryCode} : {}),
    },
    GEO_TTL_MS
  );
}

/**
 * The directory cannot search by distance, so the closest well-known stations tell us which
 * countries to look at, and those countries' stations are then sorted by distance here.
 */
async function nearbyStations(from: {lat: number; lon: number}): Promise<RadioStation[]> {
  const nearestKnown = pickNearby(await geoStations(), from, 800).slice(0, 8);
  const countries = Array.from(new Set(nearestKnown.map((s) => s.countryCode).filter(Boolean)));
  const lists = await Promise.all(
    countries.slice(0, 2).map((code) => geoStations(code).catch(() => [] as RadioStation[]))
  );
  return pickNearby(dedupeStations([...lists.flat(), ...nearestKnown]), from);
}

const ORDER: Record<RadioSort, {order: AdvancedStationQuery['order']; reverse: boolean}> = {
  recommended: {order: BY_CLICKS, reverse: true},
  popular: {order: BY_CLICKS, reverse: true},
  votes: {order: 'votes', reverse: true},
  name: {order: 'name', reverse: false},
};

export interface BrowseInput {
  q: string;
  /** Local stations, or the listener's country when nothing local is known. */
  near: boolean;
  country: string;
  tag: string;
  sort: RadioSort;
  coords: {lat: number; lon: number} | null;
  /** Used only when the listener's position is unknown. */
  homeCountry: string;
  offset: number;
}

export interface BrowseResult {
  stations: PublicRadioStation[];
  hasMore: boolean;
  nextOffset: number;
  /** near = sorted by distance, country = popular in `country`, null = plain results. */
  basis: 'near' | 'country' | null;
  country: string;
}

export async function browseStations(input: BrowseInput): Promise<BrowseResult> {
  const {q, tag, sort, coords, offset} = input;
  let country = input.country;
  let basis: BrowseResult['basis'] = null;

  // Typed searches cover every country, so a known station is always found
  if (input.near && !q) {
    const local = coords ? await nearbyStations(coords) : [];
    if (coords && local.length > 0) {
      const {countryCode, state} = local[0];
      let all: RadioStation[];
      if (tag) {
        const tagged = await search({countryCode, tag, order: BY_CLICKS, reverse: true, limit: 1000});
        all = pickNearby(dedupeStations(tagged), coords);
      } else {
        // Many stations list a state but no position, so popular ones from the state follow
        const sameState = state
          ? await search({countryCode, state, order: BY_CLICKS, reverse: true, limit: 100}).catch(() => [])
          : [];
        all = dedupeStations([...local, ...sameState]);
      }
      if (all.length > 0) {
        if (sort === 'popular') all = [...all].sort((a, b) => b.clicks - a.clicks);
        else if (sort === 'votes') all = [...all].sort((a, b) => b.votes - a.votes);
        else if (sort === 'name') all = [...all].sort((a, b) => a.name.localeCompare(b.name));
        return {
          stations: all.slice(offset, offset + RADIO_PAGE_SIZE).map((s) => toPublicStation(s, coords)),
          hasMore: all.length > offset + RADIO_PAGE_SIZE,
          nextOffset: offset + RADIO_PAGE_SIZE,
          basis: 'near',
          country: countryCode,
        };
      }
    }
    country = local[0]?.countryCode || input.homeCountry;
    if (country) basis = 'country';
  }

  const base: AdvancedStationQuery = {
    ...ORDER[sort],
    limit: RADIO_PAGE_SIZE + 1,
    offset,
    ...(country ? {countryCode: country} : {}),
  };
  // Typed text matches station names and genres; a genre chip narrows by genre.
  const queries: AdvancedStationQuery[] = q
    ? [
        {...base, name: q, ...(tag ? {tag} : {})},
        ...(tag ? [] : [{...base, tag: q.toLowerCase()}]),
      ]
    : [{...base, ...(tag ? {tag} : {})}];
  const pages = await Promise.all(
    queries.map((query) =>
      cached(`raw:${JSON.stringify(query)}`, LIST_TTL_MS, () =>
        withServer(async (config) => {
          const list = await api.searchStations(query, config, false);
          return {full: list.length > RADIO_PAGE_SIZE, stations: normalize(list.slice(0, RADIO_PAGE_SIZE))};
        })
      )
    )
  );
  return {
    stations: dedupeStations(pages.flatMap((p) => p.stations)).map((s) => toPublicStation(s, coords)),
    hasMore: pages.some((p) => p.full),
    nextOffset: offset + RADIO_PAGE_SIZE,
    basis,
    country,
  };
}

// ---------------------------------------------------------------------------
// Place search, for listeners whose device does not share its location
// ---------------------------------------------------------------------------

export interface RadioPlace {
  label: string;
  lat: number;
  lon: number;
}

/** Open-Meteo place search: city names and postal codes, no key. Home country results come first. */
export function parsePlaces(body: unknown, homeCountry: string): RadioPlace[] {
  const results = (body as {results?: unknown})?.results;
  if (!Array.isArray(results)) return [];
  const seen = new Set<string>();
  return (results as Array<Record<string, unknown>>)
    .map((r) => ({
      home: parseCountryCode(r.country_code) === homeCountry && homeCountry !== '',
      coords: parseCoords(String(r.latitude ?? ''), String(r.longitude ?? '')),
      label: [clean(r.name, 60), clean(r.admin1, 60), clean(r.country, 60)].filter(Boolean).join(', '),
    }))
    .filter((r) => r.coords && r.label && !seen.has(r.label) && seen.add(r.label))
    .sort((a, b) => Number(b.home) - Number(a.home))
    .slice(0, 6)
    .map((r) => ({label: r.label, ...r.coords!}));
}

export function searchPlaces(name: string, homeCountry: string): Promise<RadioPlace[]> {
  return cached(`place:${homeCountry}:${name.toLowerCase()}`, GEO_TTL_MS, async () => {
    const base = process.env.RADIO_PLACES_URL || 'https://geocoding-api.open-meteo.com';
    const qs = new URLSearchParams({name, count: '20', language: 'en', format: 'json'});
    const res = await fetch(`${base}/v1/search?${qs}`, {
      headers: {'User-Agent': USER_AGENT},
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Place search answered ${res.status}`);
    return parsePlaces(await res.json(), homeCountry);
  });
}
