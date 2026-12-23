import type {
  AutoplayIntent,
  AutoplayPlanItem,
  AutoplayPlanRequest,
  AutoplayPlanResponse,
  LrcLine,
  PlayHistoryEntry,
  Track,
} from '../types';
import {
  isBackgroundWarmupEnabled,
  isVideoIdWarm,
  markTargetWarm,
  warmYouTubeStreams,
  type WarmYouTubeStreamsOptions,
} from './trackWarmup';

const TOKEN_STORAGE_KEY = 'xlabplayer_token';
const PLAY_HISTORY_STORAGE_KEY = 'xlabplayer_play_history_v1';
const MAX_LOCAL_PLAY_HISTORY = 50;

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {error: text};
    }
  }

  if (!res.ok) {
    const message =
      typeof json.error === 'string'
        ? json.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }

  return json as T;
}

export function getStreamUrl(trackId: number): string {
  const token = getStoredToken();
  return token
    ? `/api/stream/${trackId}?token=${encodeURIComponent(token)}`
    : `/api/stream/${trackId}`;
}

export function getTrackStreamUrl(
  track: Pick<Track, 'id' | 'streamUrl' | 'isYouTubeStream'>
): string {
  const token = getStoredToken();
  if (track.streamUrl) {
    const sep = track.streamUrl.includes('?') ? '&' : '?';
    return token
      ? `${track.streamUrl}${sep}token=${encodeURIComponent(token)}`
      : track.streamUrl;
  }
  return getStreamUrl(Number(track.id));
}

export function getCoverUrl(coverFile: string | null | undefined): string | null {
  if (!coverFile) return null;
  // Virtual playlist covers are artwork URLs rather than extracted cover files
  if (coverFile.startsWith('https://')) return coverFile;
  return `/api/covers/${encodeURIComponent(coverFile)}`;
}

export function getTrackCoverUrl(
  track: Pick<Track, 'cover_file' | 'coverUrl'> | null | undefined
): string | null {
  if (!track) return null;
  if (track.cover_file) return getCoverUrl(track.cover_file);
  return track.coverUrl || null;
}

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isValidYouTubeVideoId(id: string | null | undefined): boolean {
  return Boolean(id && YOUTUBE_VIDEO_ID_RE.test(id));
}

export function getYouTubeVideoId(
  track: Pick<Track, 'id' | 'youtubeUrl' | 'streamUrl'> | null | undefined
): string | null {
  if (!track) return null;
  if (typeof track.id === 'string' && track.id.startsWith('yt-')) {
    const id = track.id.slice(3);
    if (YOUTUBE_VIDEO_ID_RE.test(id)) return id;
  }
  if (track.streamUrl) {
    const match = /\/api\/yt-stream\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/.exec(track.streamUrl);
    if (match) return match[1];
  }
  if (track.youtubeUrl) {
    try {
      const parsed = new URL(track.youtubeUrl);
      const v = parsed.searchParams.get('v');
      if (v && YOUTUBE_VIDEO_ID_RE.test(v)) return v;
      if (parsed.hostname === 'youtu.be') {
        const seg = parsed.pathname.replace(/^\//, '').split('/')[0];
        if (YOUTUBE_VIDEO_ID_RE.test(seg)) return seg;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return null;
}

export function getYouTubeThumbProxyUrl(videoId: string): string {
  const token = getStoredToken();
  const base = `/api/yt-thumb/${encodeURIComponent(videoId)}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function getCatalogMatchStreamUrl(params: {
  artist: string;
  title: string;
  duration?: number;
}): string {
  const qs = new URLSearchParams();
  if (params.artist) qs.set('artist', params.artist);
  qs.set('title', params.title);
  if (params.duration && Number.isFinite(params.duration) && params.duration > 0) {
    qs.set('duration', String(Math.round(params.duration)));
  }
  return `/api/yt-stream/match?${qs.toString()}`;
}

export interface StreamPrefetchTarget {
  videoId?: string;
  artist?: string;
  title?: string;
  duration?: number;
}

export function prefetchVideoIds(videoIds: string[], download = true): void {
  if (!videoIds || videoIds.length === 0) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  if (!isBackgroundWarmupEnabled()) return;
  const cleaned: string[] = [];
  for (const raw of videoIds) {
    if (cleaned.length >= 3) break;
    const id = raw?.trim();
    if (id && !cleaned.includes(id) && !isVideoIdWarm(id)) {
      cleaned.push(id);
    }
  }
  if (cleaned.length === 0) return;

  const token = getStoredToken();
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  void fetch('/api/prefetch', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({videoIds: cleaned, download}),
    priority: 'low',
  } as RequestInit)
    .then((res) => {
      if (!res.ok) return;
      for (const id of cleaned) {
        markTargetWarm({videoId: id});
      }
    })
    .catch(() => {
      // Best-effort background warmup
    });
}

export function prefetchYouTubeStreams(
  items: StreamPrefetchTarget[],
  options?: WarmYouTubeStreamsOptions
): void {
  if (!items || items.length === 0) return;
  void warmYouTubeStreams(items, options);
}

export function getLocalPlayHistory(): PlayHistoryEntry[] {
  try {
    const raw = localStorage.getItem(PLAY_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PlayHistoryEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        (typeof item.title === 'string' || typeof item.artist === 'string') &&
        typeof item.playedAt === 'number'
    );
  } catch {
    return [];
  }
}

export function appendLocalPlayHistory(entry: PlayHistoryEntry): PlayHistoryEntry[] {
  const existing = getLocalPlayHistory();
  const next = [entry, ...existing].slice(0, MAX_LOCAL_PLAY_HISTORY);
  try {
    localStorage.setItem(PLAY_HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private browsing errors
  }
  return next;
}

export interface PresenceUpdate {
  playing: boolean;
  title?: string;
  artist?: string;
  offline?: boolean;
}

/** Tells the server this user has the app open and what (if anything) is playing. Best-effort. */
export function sendPresence(update: PresenceUpdate): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const token = getStoredToken();
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (token) headers.Authorization = `Bearer ${token}`;
  void fetch('/api/auth/presence', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify(update),
    keepalive: true,
  }).catch(() => {
    // Presence is a nicety; ignore network errors
  });
}

export function recordPlaybackHistory(entry: PlayHistoryEntry): void {
  if (!entry.title.trim() && !entry.artist.trim()) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const token = getStoredToken();
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  void fetch('/api/discover/history', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({
      title: entry.title,
      artist: entry.artist,
      trackId: entry.trackId ?? null,
      videoId: entry.videoId || '',
      playedAt: entry.playedAt,
    }),
    keepalive: true,
  }).catch(() => {
    // Best-effort server history sync; localStorage already holds the entry
  });
}

export async function planAutoplayQueue(
  payload: AutoplayPlanRequest,
  signal?: AbortSignal
): Promise<AutoplayPlanResponse> {
  return apiFetch<AutoplayPlanResponse>('/api/discover/autoplay/plan', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export function autoplayPlanItemToTrack(
  item: AutoplayPlanItem,
  intent: AutoplayIntent
): Track {
  const isLocal = !item.isYouTubeStream && typeof item.trackId === 'number';
  const videoId = item.videoId && YOUTUBE_VIDEO_ID_RE.test(item.videoId) ? item.videoId : null;
  const coverUrl =
    item.coverUrl || (videoId ? getYouTubeThumbProxyUrl(videoId) : undefined);

  if (isLocal) {
    return {
      id: item.trackId as number,
      rel_path: item.rel_path || '',
      title: item.title,
      artist: item.artist,
      album: item.album || 'Library',
      track_number: item.track_number ?? null,
      year: item.year ?? null,
      duration: item.duration || 0,
      format: item.format || 'M4A',
      bitrate: item.bitrate || 0,
      size_bytes: item.size_bytes || 0,
      cover_file: item.cover_file ?? null,
      dominant_color: item.dominant_color || '#181818',
      added_at: item.added_at || new Date().toISOString(),
      liked: Boolean(item.liked),
      coverUrl,
      isYouTubeStream: false,
      queueSource: intent,
      sourcePool: item.sourcePool,
      recommendation: {source: intent},
    };
  }

  return {
    id: videoId ? `yt-${videoId}` : item.id,
    rel_path: '',
    title: item.title,
    artist: item.artist,
    album: item.album || (intent === 'radio' ? 'Radio' : 'Autoplay'),
    track_number: null,
    year: null,
    duration: item.duration || 0,
    format: item.format || 'WEB',
    bitrate: item.bitrate || 0,
    size_bytes: 0,
    cover_file: null,
    dominant_color: item.dominant_color || '#181818',
    added_at: item.added_at || new Date().toISOString(),
    liked: false,
    coverUrl,
    streamUrl: item.streamUrl || (videoId ? `/api/yt-stream/${videoId}` : undefined),
    isYouTubeStream: true,
    youtubeUrl: item.youtubeUrl || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined),
    deezerTrackId: item.deezerTrackId,
    deezerAlbumId: item.deezerAlbumId,
    deezerArtistId: item.deezerArtistId,
    queueSource: intent,
    sourcePool: item.sourcePool,
    recommendation: {source: intent},
  };
}

export function getSSEUrl(path: string): string {
  const token = getStoredToken();
  if (!token) return path;
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}token=${encodeURIComponent(token)}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function parseLrc(raw: string): {isSynced: boolean; lines: LrcLine[]} {
  const rawLines = raw.split(/\r?\n/);
  const parsed: LrcLine[] = [];
  let syncedCount = 0;
  const timeRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Skip LRC metadata tags like [ar:...], [ti:...], [al:...], [length:...]
    if (/^\[(ar|ti|al|by|offset|re|ve|length|la|id|au):/i.test(trimmed)) continue;

    const matches = Array.from(trimmed.matchAll(timeRe));
    if (matches.length > 0) {
      syncedCount++;
      const text = trimmed.replace(timeRe, '').trim();
      for (const m of matches) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
        parsed.push({time: min * 60 + sec + frac, text: text || '♪'});
      }
    } else {
      parsed.push({time: null, text: trimmed});
    }
  }

  if (syncedCount > 0) {
    parsed.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
    return {isSynced: true, lines: parsed};
  }
  return {isSynced: false, lines: parsed};
}
