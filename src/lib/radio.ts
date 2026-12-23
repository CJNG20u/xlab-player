import {useSyncExternalStore} from 'react';
import type {Track} from '../types';
import {apiFetch} from './api';

export interface RadioStation {
  id: string;
  name: string;
  tags: string[];
  country: string;
  countryCode: string;
  state: string;
  codec: string;
  bitrate: number;
  votes: number;
  clicks: number;
  hasLogo: boolean;
  distanceKm?: number;
}

export type RadioSort = 'recommended' | 'popular' | 'votes' | 'name';

export interface RadioBrowseResponse {
  stations: RadioStation[];
  hasMore: boolean;
  nextOffset: number;
  basis: 'near' | 'country' | null;
  country: string;
}

const LIVE_ID_RE = /^radio-([0-9a-f-]{36})$/i;

/** Live stations have no length: no seeking, liking, downloading, lyrics or play history. */
export function getRadioStationId(track: {id: string | number} | null | undefined): string | null {
  return typeof track?.id === 'string' ? (LIVE_ID_RE.exec(track.id)?.[1] ?? null) : null;
}

export function isLiveRadio(track: {id: string | number} | null | undefined): boolean {
  return getRadioStationId(track) !== null;
}

export function buildLiveRadioTrack(input: {
  stationId: string;
  title: string;
  artist: string;
  coverUrl?: string;
  codec?: string;
  bitrate?: number;
}): Track {
  return {
    id: `radio-${input.stationId}`,
    rel_path: '',
    title: input.title,
    artist: input.artist,
    album: 'Live radio',
    track_number: null,
    year: null,
    duration: 0,
    format: input.codec || 'Live',
    bitrate: input.bitrate ?? 0,
    size_bytes: 0,
    cover_file: null,
    dominant_color: '#1f2937',
    added_at: '',
    liked: false,
    coverUrl: input.coverUrl,
    streamUrl: `/api/radio/stream/${input.stationId}`,
  };
}

const regionNames =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(undefined, {type: 'region'})
    : null;

export function getCountryName(code: string, fallback = ''): string {
  try {
    return (code && regionNames?.of(code)) || fallback || code;
  } catch {
    return fallback || code;
  }
}

export function getStationPlace(s: RadioStation): string {
  const country = getCountryName(s.countryCode, s.country);
  return s.state ? `${s.state}, ${country}` : country || 'Live radio';
}

export function getStationLogoUrl(s: RadioStation): string | undefined {
  return s.hasLogo ? `/api/radio/logo/${s.id}` : undefined;
}

export function stationToTrack(s: RadioStation): Track {
  return buildLiveRadioTrack({
    stationId: s.id,
    title: s.name,
    artist: getStationPlace(s),
    coverUrl: getStationLogoUrl(s),
    codec: s.codec,
    bitrate: s.bitrate,
  });
}

/** Browser region (en-US -> US), used until a place is chosen. */
export function getBrowserRegion(): string {
  try {
    return new Intl.Locale(navigator.language).maximize().region ?? '';
  } catch {
    return '';
  }
}

export function formatStationDistance(km: number): string {
  const miles = ['US', 'GB', 'LR', 'MM'].includes(getBrowserRegion());
  const value = miles ? km * 0.621371 : km;
  return value < 1 ? 'Nearby' : `${Math.round(value)} ${miles ? 'mi' : 'km'}`;
}

// ---------------------------------------------------------------------------
// Chosen place. Kept on this device.
// ---------------------------------------------------------------------------

/** City or ZIP code the listener picked. */
export interface RadioCoords {
  lat: number;
  lon: number;
  label: string;
}

const COORDS_KEY = 'xlabplayer_radio_coords';

export function getSavedCoords(): RadioCoords | null {
  try {
    const raw = JSON.parse(localStorage.getItem(COORDS_KEY) || 'null');
    return typeof raw?.lat === 'number' && typeof raw?.lon === 'number' && raw.label ? raw : null;
  } catch {
    return null;
  }
}

export function saveCoords(coords: RadioCoords): void {
  try {
    localStorage.setItem(COORDS_KEY, JSON.stringify(coords));
  } catch {
    // Private mode: the place is used for this visit only
  }
}

// ---------------------------------------------------------------------------
// Favorites and recently played, shared by the Radio page and Now Playing
// ---------------------------------------------------------------------------

export interface RadioSaved {
  favorites: RadioStation[];
  recents: RadioStation[];
  loaded: boolean;
}

let saved: RadioSaved = {favorites: [], recents: [], loaded: false};
const listeners = new Set<() => void>();

function setSaved(next: Omit<RadioSaved, 'loaded'>) {
  saved = {...next, loaded: true};
  listeners.forEach((l) => l());
}

export async function loadRadioSaved(): Promise<void> {
  setSaved(await apiFetch<Omit<RadioSaved, 'loaded'>>('/api/radio/me'));
}

export async function toggleRadioFavorite(stationId: string): Promise<boolean> {
  const wasFavorite = saved.favorites.some((s) => s.id === stationId);
  setSaved(
    await apiFetch<Omit<RadioSaved, 'loaded'>>(`/api/radio/favorites/${stationId}`, {
      method: wasFavorite ? 'DELETE' : 'PUT',
    })
  );
  return !wasFavorite;
}

export function useRadioSaved(): RadioSaved {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => saved
  );
}

export function resetRadioSaved(): void {
  saved = {favorites: [], recents: [], loaded: false};
  listeners.forEach((l) => l());
}

// ---------------------------------------------------------------------------
// Song on air
// ---------------------------------------------------------------------------

export interface RadioSong {
  title: string;
  artist: string;
}

let onAir: {stationId: string; song: RadioSong | null} | null = null;
const songListeners = new Set<() => void>();

/** Asks the server what a station is playing until the returned function is called. */
export function watchRadioSong(stationId: string): () => void {
  let timer = 0;
  let checks = 0;
  let stopped = false;
  const check = async () => {
    try {
      const {song} = await apiFetch<{song: RadioSong | null}>(`/api/radio/now/${stationId}`);
      if (stopped) return;
      const prev = onAir?.stationId === stationId ? onAir.song : undefined;
      if (prev === undefined || prev?.title !== song?.title || prev?.artist !== song?.artist) {
        onAir = {stationId, song};
        songListeners.forEach((l) => l());
      }
    } catch {
      // Keep the last known song through a short network drop
    }
    checks += 1;
    // The first title arrives a moment after the audio starts
    if (!stopped) timer = window.setTimeout(check, checks < 4 ? 2000 : 8000);
  };
  timer = window.setTimeout(check, 1200);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

function songFor(track: {id: string | number} | null | undefined): RadioSong | null {
  const id = getRadioStationId(track);
  return id && onAir?.stationId === id ? onAir.song : null;
}

export function useRadioSong(track: {id: string | number} | null | undefined): RadioSong | null {
  return useSyncExternalStore(
    (onChange) => {
      songListeners.add(onChange);
      return () => songListeners.delete(onChange);
    },
    () => songFor(track)
  );
}

/** Shows the song in place of the station, and the station in place of the album. */
export function withRadioSong<T extends {id: string | number; title: string; artist: string; album: string}>(
  track: T,
  song: RadioSong | null = songFor(track)
): T {
  if (!song) return track;
  return {...track, title: song.title, artist: song.artist || track.title, album: track.title};
}

export function showRadioToast(message: string): void {
  window.dispatchEvent(new CustomEvent('xlab:toast', {detail: message}));
}
