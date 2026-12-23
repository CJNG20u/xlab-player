import type {Playlist, Track} from '../types';
import {apiFetch, getYouTubeVideoId} from './api';

export function isVirtualPlaylist(playlist: Pick<Playlist, 'kind'> | null | undefined): boolean {
  return playlist?.kind === 'virtual';
}

/** Song details a virtual playlist needs to stream the track again later. No audio is stored. */
function toStreamTrackPayload(track: Track) {
  return {
    videoId: getYouTubeVideoId(track) || undefined,
    deezerTrackId: track.deezerTrackId,
    deezerAlbumId: track.deezerAlbumId,
    deezerArtistId: track.deezerArtistId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    coverUrl: track.coverUrl,
  };
}

const CHUNK_SIZE = 200;

/** Adds online songs to a virtual playlist without downloading them. Returns how many were new. */
export async function addStreamTracksToPlaylist(playlistId: number, tracks: Track[]): Promise<number> {
  let added = 0;
  for (let i = 0; i < tracks.length; i += CHUNK_SIZE) {
    const res = await apiFetch<{addedCount: number}>(`/api/playlists/${playlistId}/tracks`, {
      method: 'POST',
      body: JSON.stringify({
        streamTracks: tracks.slice(i, i + CHUNK_SIZE).map(toStreamTrackPayload),
      }),
    });
    added += res.addedCount;
  }
  return added;
}
