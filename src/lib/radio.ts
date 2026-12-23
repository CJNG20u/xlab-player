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

/** Browser region (en-US -> US), used until the position is known. */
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
// Position. Kept on this device, rounded to about 1 km.
// ---------------------------------------------------------------------------

export interface RadioCoords {
  lat: number;
  lon: number;
  /** Set when the listener picked a place instead of sharing the device's position. */
  label?: string;
}

/**
 * blocked: the listener or the browser said no.
 * site: a server header forbids location, so the browser never asks.
 * wrapper: running inside an Android app shell that does not pass the request on.
 */
export type LocationProblem = 'blocked' | 'site' | 'wrapper' | 'insecure' | 'unavailable';

export class LocationError extends Error {
  constructor(readonly problem: LocationProblem) {
    super(problem);
  }
}

const COORDS_KEY = 'xlabplayer_radio_coords';

export function getSavedCoords(): RadioCoords | null {
  try {
    const raw = JSON.parse(localStorage.getItem(COORDS_KEY) || 'null');
    return typeof raw?.lat === 'number' && typeof raw?.lon === 'number' ? raw : null;
  } catch {
    return null;
  }
}

export function saveCoords(coords: RadioCoords | null): void {
  try {
    if (coords) localStorage.setItem(COORDS_KEY, JSON.stringify(coords));
    else localStorage.removeItem(COORDS_KEY);
  } catch {
    // Private mode: the position is used for this visit only
  }
}

function isForbiddenByHeader(): boolean {
  const doc = document as Document & {
    permissionsPolicy?: {allowsFeature(name: string): boolean};
    featurePolicy?: {allowsFeature(name: string): boolean};
  };
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  try {
    return policy ? !policy.allowsFeature('geolocation') : false;
  } catch {
    return false;
  }
}

export function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function locate(): Promise<RadioCoords> {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext) return reject(new LocationError('insecure'));
    if (!('geolocation' in navigator)) return reject(new LocationError('unavailable'));
    if (isForbiddenByHeader()) return reject(new LocationError('site'));
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: Math.round(pos.coords.latitude * 100) / 100,
          lon: Math.round(pos.coords.longitude * 100) / 100,
        }),
      (err) => {
        if (err.code !== err.PERMISSION_DENIED) return reject(new LocationError('unavailable'));
        reject(new LocationError(/; wv\)/.test(navigator.userAgent) ? 'wrapper' : 'blocked'));
      },
      {enableHighAccuracy: false, maximumAge: 10 * 60_000, timeout: 15_000}
    );
  });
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

export function showRadioToast(message: string): void {
  window.dispatchEvent(new CustomEvent('xlab:toast', {detail: message}));
}
