import {
  ArrowDownCircle,
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  Clock,
  Copy,
  FileDown,
  Globe,
  HardDriveDownload,
  Heart,
  Library,
  ListPlus,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  Square,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useLocation, useNavigate, useParams, useSearchParams} from 'react-router-dom';
import {AddToPlaylistModal} from '../components/AddToPlaylistModal';
import {AlbumArt, PlaylistMosaic} from '../components/AlbumArt';
import {ConfirmDeleteModal} from '../components/ConfirmDeleteModal';
import {isVirtualPlaylist} from '../lib/playlistTracks';
import {CreatePlaylistModal} from '../components/CreatePlaylistModal';
import {DuplicatesPanel} from '../components/DuplicatesPanel';
import {LibraryAlbumsView, LibraryArtistsView} from '../components/LibraryArtistsAlbumsView';
import {LibraryEntryView} from '../components/LibraryEntryView';
import {PlaylistsHubView, recordRecentPlaylistId} from '../components/PlaylistsHubView';
import {playlistAudience} from '../components/PlaylistVisibilityField';
import {RenamePlaylistModal} from '../components/RenamePlaylistModal';
import {TrackTable} from '../components/TrackTable';
import {useAuth} from '../context/AuthContext';
import {usePlayer} from '../context/PlayerContext';
import {useTheme} from '../context/ThemeContext';
import {useLayoutMode} from '../hooks/useLayoutMode';
import {useOfflineLibrary} from '../hooks/useOfflineLibrary';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {useSwipeTrackGesture} from '../hooks/useSwipeTrackGesture';
import {
  apiFetch,
  formatDuration,
  getLocalPlayHistory,
  getTrackCoverUrl,
  getYouTubeThumbProxyUrl,
  getYouTubeVideoId,
} from '../lib/api';
import {
  cancelYouTubePlaylistJob,
  fetchYouTubePlaylistJobDetail,
  useYouTubePlaylistJobs,
} from '../lib/playlistJobs';
import {useScrollReady} from '../lib/scrollHistory';
import {
  computeLightTintedTopHex,
  computeNowPlayingTopHex,
  extractDominantColorFromImage,
  getAlbumColorCacheKey,
  getCachedDominantColor,
  useStatusBarColor,
} from '../lib/themeColor';
import type {Playlist, Track, YouTubePlaylistJob} from '../types';
import {
  getOfflineCoverBlobUrl,
  getOfflinePlaylists,
  getOfflinePlaylistTracks,
  getOfflineTracks,
  saveOfflinePlaylistMetadata,
  subscribeOfflineStore,
} from '../utils/offlineStore';

type LibraryTab = 'all' | 'liked' | 'recent' | 'offline' | 'playlists';
type HomeViewTab = Exclude<LibraryTab, 'playlists'>;
type LibrarySection =
  | 'entry'
  | 'songs'
  | 'liked'
  | 'downloaded'
  | 'cached'
  | 'artists'
  | 'albums'
  | 'playlists';

const HOME_VIEW_META: Record<
  HomeViewTab,
  {title: string; fallbackColor: string; gradient: string}
> = {
  all: {
    title: 'Songs',
    fallbackColor: '#1f4a34',
    gradient: 'from-[#1DB954]/80 via-[#1b4a33] to-[#121212]',
  },
  liked: {
    title: 'Liked Songs',
    fallbackColor: '#4030b8',
    gradient: 'from-[#4f39f6] via-[#32468a] to-[#1DB954]/80',
  },
  recent: {
    title: 'Recently Downloaded',
    fallbackColor: '#185e38',
    gradient: 'from-[#1DB954] via-[#135c32] to-[#0d2819]',
  },
  offline: {
    title: 'Offline',
    fallbackColor: '#135244',
    gradient: 'from-emerald-500 via-teal-800 to-[#0e241d]',
  },
};

const HOME_TAB_TO_PATH: Record<HomeViewTab, string> = {
  all: '/library/songs',
  liked: '/library/liked',
  recent: '/library/downloaded',
  offline: '/library/cached',
};

function resolveLibrarySection(
  pathname: string,
  isDesktop: boolean,
  offline: boolean,
  hasOfflinePlaylists: boolean
): LibrarySection {
  if (pathname === '/library/playlists' || pathname === '/playlists') return 'playlists';
  if (pathname === '/library/cached') return 'cached';
  if (pathname === '/library/artists') return offline ? 'cached' : 'artists';
  if (pathname === '/library/albums') return offline ? 'cached' : 'albums';
  if (pathname === '/library/liked') return offline ? 'cached' : 'liked';
  if (pathname === '/library/downloaded') return offline ? 'cached' : 'downloaded';
  if (pathname === '/library/songs') return offline ? 'cached' : 'songs';

  // Root /library
  if (isDesktop) {
    return offline ? 'cached' : 'songs';
  }
  if (offline) {
    return hasOfflinePlaylists ? 'entry' : 'cached';
  }
  return 'entry';
}

function formatHumanDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m';
  const totalMins = Math.floor(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

export const PlaylistsLibraryPage: React.FC = () => {
  const {id: playlistIdParam} = useParams<{id?: string}>();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {user, isOfflineMode} = useAuth();
  const isOnline = useOnlineStatus();
  const offline = !isOnline || isOfflineMode;
  const {
    supported: offlineSupported,
    cachedTrackIds,
    downloadTrack,
    removeTrack,
  } = useOfflineLibrary();
  const {
    currentTrack,
    lastPlayed,
    queue,
    shuffle,
    toggleShuffle,
    repeat,
    cycleRepeat,
    playTrack,
    nextTrack,
    prevTrack,
    addManyToQueue,
    handleDeletedTracks,
    libraryRefreshVersion,
    bumpLibraryRefresh,
    recentlyDownloadedTracks,
  } = usePlayer();
  const {isLight, isTidal, baseThemeColor} = useTheme();
  const isDesktop = useLayoutMode() === 'desktop';

  const canDeleteTracks = !offline && (user?.role === 'admin' || Boolean(user?.can_download));
  const artistFilter = searchParams.get('artist') || '';
  const albumFilter = searchParams.get('album') || '';

  const [searchQuery, setSearchQuery] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [stats, setStats] = useState({totalTracks: 0, likedTracks: 0});
  const [activePlaylist, setActivePlaylist] = useState<Playlist | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadedRouteKey, setLoadedRouteKey] = useState<string | null>(null);
  const loadedViewKeyRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const currentRouteKey = `${location.pathname}${location.search}`;
  const [createOpen, setCreateOpen] = useState(false);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Playlist | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [heroSampledColor, setHeroSampledColor] = useState<string | null>(null);
  const [heroOfflineCoverUrl, setHeroOfflineCoverUrl] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const librarySection: LibrarySection = useMemo(
    () => resolveLibrarySection(location.pathname, isDesktop, offline, playlists.length > 0),
    [isDesktop, location.pathname, offline, playlists.length]
  );

  const activeTab: LibraryTab = useMemo(() => {
    if (librarySection === 'playlists') return 'playlists';
    if (librarySection === 'liked') return 'liked';
    if (librarySection === 'downloaded') return 'recent';
    if (librarySection === 'cached') return 'offline';
    return 'all';
  }, [librarySection]);

  // Multi-select & batch action state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [batchPlaylistOpen, setBatchPlaylistOpen] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchDeleteError, setBatchDeleteError] = useState<string | null>(null);

  // Playlist detail menu, offline batch download & toast
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const [exportingPlaylistId, setExportingPlaylistId] = useState<number | null>(null);
  const [playlistDownloadProgress, setPlaylistDownloadProgress] = useState<{
    playlistId: number;
    completed: number;
    total: number;
  } | null>(null);
  const playlistDownloadAbortRef = useRef<AbortController | null>(null);
  const [pageToast, setPageToast] = useState<string | null>(null);
  const detailMenuRef = useRef<HTMLDivElement | null>(null);

  // Server-side YouTube playlist download jobs
  const playlistDownloadJobs = useYouTubePlaylistJobs();
  const [activeJobDetail, setActiveJobDetail] = useState<YouTubePlaylistJob | null>(null);
  const [cancellingServerJobId, setCancellingServerJobId] = useState<string | null>(null);

  const playlistDownloadJobsByPlaylistId = useMemo(() => {
    const map = new Map<number, YouTubePlaylistJob>();
    for (const job of playlistDownloadJobs) {
      const existing = map.get(job.playlistId);
      if (!existing || (existing.state !== 'running' && job.state === 'running')) {
        map.set(job.playlistId, job);
      }
    }
    return map;
  }, [playlistDownloadJobs]);

  const activePlaylistServerJob = useMemo(() => {
    if (!activePlaylist) return null;
    return playlistDownloadJobsByPlaylistId.get(activePlaylist.id) ?? null;
  }, [activePlaylist, playlistDownloadJobsByPlaylistId]);

  useEffect(() => {
    if (offline || !activePlaylistServerJob) {
      setActiveJobDetail(null);
      return;
    }
    let cancelled = false;
    void fetchYouTubePlaylistJobDetail(activePlaylistServerJob.id).then((detail) => {
      if (!cancelled && detail) {
        setActiveJobDetail(detail);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    offline,
    activePlaylistServerJob?.id,
    activePlaylistServerJob?.done,
    activePlaylistServerJob?.failed,
    activePlaylistServerJob?.state,
  ]);

  const handleDuplicatePlaylist = async (source: Playlist) => {
    try {
      const res = await apiFetch<{playlist: Playlist; copiedCount: number; skippedCount: number}>(
        `/api/playlists/${source.id}/duplicate`,
        {method: 'POST', body: JSON.stringify({})}
      );
      setPlaylists((prev) => [{...res.playlist, track_count: res.copiedCount, covers: source.covers}, ...prev]);
      bumpLibraryRefresh();
      flashToast(
        res.skippedCount > 0
          ? `Copied ${res.copiedCount} songs (${res.skippedCount} you can't access were skipped)`
          : 'Playlist copied. Edit it to change who can see it.'
      );
      navigate(`/playlists/${res.playlist.id}`);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Could not copy playlist');
    }
  };

  const flashToast = useCallback((msg: string) => {
    setPageToast(msg);
    setTimeout(() => setPageToast(null), 3200);
  }, []);

  const handleCancelServerPlaylistJob = useCallback(async () => {
    if (!activePlaylistServerJob || cancellingServerJobId === activePlaylistServerJob.id) return;
    setCancellingServerJobId(activePlaylistServerJob.id);
    try {
      const updated = await cancelYouTubePlaylistJob(activePlaylistServerJob.id);
      if (updated) setActiveJobDetail(updated);
      bumpLibraryRefresh();
      flashToast(`Cancelled download for "${activePlaylistServerJob.playlistName}"`);
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Could not cancel download');
    } finally {
      setCancellingServerJobId(null);
    }
  }, [activePlaylistServerJob, bumpLibraryRefresh, cancellingServerJobId, flashToast]);

  const canEditPlaylist = useCallback(
    (pl: Playlist | null | undefined): boolean =>
      Boolean(!offline && user && pl && (pl.user_id === user.id || user.role === 'admin')),
    [offline, user]
  );

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (detailMenuRef.current && !detailMenuRef.current.contains(e.target as Node)) {
        setDetailMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Abort any in-flight playlist download on unmount
  useEffect(() => {
    return () => {
      playlistDownloadAbortRef.current?.abort();
    };
  }, []);

  // Reset multi-select when switching views or tabs and track recently viewed playlists
  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setDetailMenuOpen(false);
    if (playlistIdParam) {
      const numericId = Number(playlistIdParam);
      if (Number.isFinite(numericId) && numericId > 0) {
        recordRecentPlaylistId(numericId);
      }
    }
  }, [playlistIdParam, librarySection, artistFilter, albumFilter]);

  const loadPlaylists = useCallback(async () => {
    if (offline) {
      const [cachedPlaylists, cachedTracks] = await Promise.all([
        getOfflinePlaylists(),
        getOfflineTracks(),
      ]);
      setPlaylists(cachedPlaylists);
      setStats({
        totalTracks: cachedTracks.length,
        likedTracks: cachedTracks.filter((t) => t.liked).length,
      });
      return;
    }

    try {
      const res = await apiFetch<{
        playlists: Playlist[];
        stats: {totalTracks: number; likedTracks: number};
      }>('/api/playlists');
      setPlaylists(res.playlists || []);
      if (res.stats) setStats(res.stats);
    } catch {
      const [cachedPlaylists, cachedTracks] = await Promise.all([
        getOfflinePlaylists(),
        getOfflineTracks(),
      ]);
      setPlaylists(cachedPlaylists);
      setStats({
        totalTracks: cachedTracks.length,
        likedTracks: cachedTracks.filter((t) => t.liked).length,
      });
    }
  }, [offline]);

  const loadContent = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const targetRouteKey = currentRouteKey;
    const viewKey = `${targetRouteKey}|${librarySection}`;
    if (loadedViewKeyRef.current !== viewKey) {
      setLoading(true);
    }
    try {
      await loadPlaylists();
      if (loadSeqRef.current !== seq) return;
      if (playlistIdParam) {
        const numericId = Number(playlistIdParam);
        if (offline) {
          const cached = await getOfflinePlaylistTracks(numericId);
          if (loadSeqRef.current !== seq) return;
          setActivePlaylist(cached?.playlist ?? null);
          setTracks(cached?.tracks ?? []);
        } else {
          try {
            const res = await apiFetch<{playlist: Playlist; tracks: Track[]}>(
              `/api/playlists/${playlistIdParam}`
            );
            if (loadSeqRef.current !== seq) return;
            setActivePlaylist(res.playlist);
            setTracks(res.tracks || []);
          } catch {
            const cached = await getOfflinePlaylistTracks(numericId);
            if (loadSeqRef.current !== seq) return;
            setActivePlaylist(cached?.playlist ?? null);
            setTracks(cached?.tracks ?? []);
          }
        }
      } else if (librarySection === 'entry') {
        setActivePlaylist(null);
      } else if (activeTab === 'offline' || offline) {
        setActivePlaylist(null);
        const cachedTracks = await getOfflineTracks();
        if (loadSeqRef.current !== seq) return;
        setTracks(cachedTracks);
      } else {
        setActivePlaylist(null);
        const isArtistsOrAlbums = librarySection === 'artists' || librarySection === 'albums';
        const filterParam = isArtistsOrAlbums
          ? 'all'
          : activeTab === 'liked'
            ? 'liked'
            : activeTab === 'recent'
              ? 'recent'
              : 'all';
        const qs = new URLSearchParams({filter: filterParam});
        if (
          !isArtistsOrAlbums &&
          !albumFilter &&
          artistFilter &&
          artistFilter.trim().toLowerCase() !== 'unknown artist'
        ) {
          qs.set('artist', artistFilter);
        }
        try {
          const res = await apiFetch<{tracks: Track[]}>(`/api/tracks?${qs.toString()}`);
          if (loadSeqRef.current !== seq) return;
          setTracks(res.tracks || []);
        } catch {
          const cachedTracks = await getOfflineTracks();
          if (loadSeqRef.current !== seq) return;
          setTracks(cachedTracks);
        }
      }
    } catch {
      if (loadSeqRef.current === seq) {
        setTracks([]);
      }
    } finally {
      if (loadSeqRef.current === seq) {
        loadedViewKeyRef.current = viewKey;
        setLoadedRouteKey(targetRouteKey);
        setLoading(false);
      }
    }
  }, [
    playlistIdParam,
    librarySection,
    activeTab,
    artistFilter,
    albumFilter,
    loadPlaylists,
    offline,
    currentRouteKey,
  ]);

  useEffect(() => {
    void loadContent();
  }, [loadContent, libraryRefreshVersion]);

  useScrollReady(!loading && loadedRouteKey === currentRouteKey);

  // Keep Offline Library & Offline Mode views live when tracks/playlists are cached or removed
  useEffect(() => {
    if (activeTab !== 'offline' && !offline) return;
    return subscribeOfflineStore(() => {
      void loadContent();
    });
  }, [activeTab, offline, loadContent]);

  const isHomeView =
    !playlistIdParam &&
    (librarySection === 'songs' ||
      librarySection === 'liked' ||
      librarySection === 'downloaded' ||
      librarySection === 'cached');
  const activeHomeTab: HomeViewTab = activeTab === 'playlists' ? 'all' : activeTab;

  const filteredTracks = useMemo(() => {
    let baseList = tracks;
    if (
      isHomeView &&
      (activeHomeTab === 'all' || activeHomeTab === 'recent') &&
      !artistFilter &&
      !albumFilter &&
      !offline &&
      recentlyDownloadedTracks.length > 0
    ) {
      const existingIds = new Set(tracks.map((t) => String(t.id)));
      const missingRecent = recentlyDownloadedTracks.filter(
        (t) => !existingIds.has(String(t.id))
      );
      if (missingRecent.length > 0) {
        baseList = [...missingRecent, ...tracks];
      }
    }

    let list = baseList;
    if (isHomeView && artistFilter) {
      const targetArtist = artistFilter.trim().toLowerCase();
      list = list.filter((t) => {
        const trackArtist = (t.artist || '').trim().toLowerCase();
        if (targetArtist === 'unknown artist') {
          return trackArtist === '' || trackArtist === 'unknown artist';
        }
        return trackArtist === targetArtist;
      });
    }

    if (isHomeView && albumFilter) {
      const targetAlbum = albumFilter.trim().toLowerCase();
      list = list.filter((t) => {
        const trackAlbum = (t.album || '').trim().toLowerCase();
        if (targetAlbum === 'unknown album') {
          return trackAlbum === '' || trackAlbum === 'unknown album';
        }
        return trackAlbum === targetAlbum;
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q)
      );
    }

    // Album view: keep tracks in track_number order if known, otherwise alphabetically by title
    if (isHomeView && albumFilter) {
      return [...list].sort((a, b) => {
        const numA =
          typeof a.track_number === 'number' && a.track_number > 0 ? a.track_number : null;
        const numB =
          typeof b.track_number === 'number' && b.track_number > 0 ? b.track_number : null;
        if (numA !== null && numB !== null && numA !== numB) return numA - numB;
        if (numA !== null && numB === null) return -1;
        if (numA === null && numB !== null) return 1;
        return a.title.localeCompare(b.title, undefined, {sensitivity: 'base'});
      });
    }

    // Sort "Songs" by most recently played first,
    // merging persisted SQLite play_history, localStorage history, and live playback.
    if (isHomeView && activeHomeTab === 'all') {
      const localHistory = getLocalPlayHistory();
      const byTrackId = new Map<number, number>();
      const byMetaKey = new Map<string, number>();

      const recordTimestamp = (
        trackId: number | null | undefined,
        artist: string | undefined,
        title: string | undefined,
        playedAt: number
      ) => {
        if (!Number.isFinite(playedAt) || playedAt <= 0) return;
        if (typeof trackId === 'number' && trackId > 0) {
          const prev = byTrackId.get(trackId) ?? 0;
          if (playedAt > prev) byTrackId.set(trackId, playedAt);
        }
        const key = `${(artist || '').trim().toLowerCase()}::${(title || '').trim().toLowerCase()}`;
        if (key !== '::') {
          const prev = byMetaKey.get(key) ?? 0;
          if (playedAt > prev) byMetaKey.set(key, playedAt);
        }
      };

      for (const entry of localHistory) {
        recordTimestamp(entry.trackId, entry.artist, entry.title, entry.playedAt);
      }
      if (lastPlayed) {
        recordTimestamp(
          lastPlayed.trackId,
          lastPlayed.artist,
          lastPlayed.title,
          lastPlayed.playedAt
        );
      }

      const getLastPlayedTimestamp = (track: Track): number => {
        let best =
          typeof track.last_played_at === 'number' && Number.isFinite(track.last_played_at)
            ? track.last_played_at
            : 0;
        if (typeof track.id === 'number') {
          const localById = byTrackId.get(track.id) ?? 0;
          if (localById > best) best = localById;
        }
        const metaKey = `${track.artist.trim().toLowerCase()}::${track.title.trim().toLowerCase()}`;
        const localByMeta = byMetaKey.get(metaKey) ?? 0;
        if (localByMeta > best) best = localByMeta;
        return best;
      };

      return list
        .map((track, originalIndex) => ({
          track,
          originalIndex,
          lastPlayedAt: getLastPlayedTimestamp(track),
        }))
        .sort((a, b) => {
          if (a.lastPlayedAt !== b.lastPlayedAt) {
            return b.lastPlayedAt - a.lastPlayedAt;
          }
          return a.originalIndex - b.originalIndex;
        })
        .map((item) => item.track);
    }

    return list;
  }, [
    tracks,
    recentlyDownloadedTracks,
    searchQuery,
    isHomeView,
    activeHomeTab,
    artistFilter,
    albumFilter,
    offline,
    lastPlayed,
  ]);

  const totalDuration = useMemo(
    () => filteredTracks.reduce((sum, t) => sum + (t.duration || 0), 0),
    [filteredTracks]
  );

  const selectedTracks = useMemo(
    () =>
      filteredTracks.filter(
        (t) => typeof t.id === 'number' && selectedIds.has(t.id)
      ),
    [filteredTracks, selectedIds]
  );

  const selectedIdArray = useMemo(
    () => selectedTracks.map((t) => t.id).filter((id): id is number => typeof id === 'number'),
    [selectedTracks]
  );

  // Streamed songs in virtual playlists are not library tracks, so batch actions skip them
  const selectableCount = useMemo(
    () => filteredTracks.filter((t) => typeof t.id === 'number').length,
    [filteredTracks]
  );

  const allVisibleSelected =
    selectableCount > 0 && selectedTracks.length === selectableCount;

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const toggleSelectTrack = useCallback((trackId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  }, []);

  const enterSelectionModeWithTrack = useCallback((initialTrackId: number) => {
    setSelectionMode(true);
    setSelectedIds(new Set([initialTrackId]));
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(
        new Set(
          filteredTracks.map((t) => t.id).filter((id): id is number => typeof id === 'number')
        )
      );
    }
  }, [allVisibleSelected, filteredTracks]);

  const handlePlayAll = () => {
    if (filteredTracks.length > 0) {
      playTrack(filteredTracks[0], filteredTracks);
    }
  };

  const handlePlayTrackCollection = useCallback(
    (trackList: Track[], shufflePlay = false) => {
      if (trackList.length === 0) return;
      if (shufflePlay) {
        if (!shuffle) {
          toggleShuffle();
        }
        const randomTrack = trackList[Math.floor(Math.random() * trackList.length)];
        playTrack(randomTrack, trackList);
      } else {
        playTrack(trackList[0], trackList);
      }
    },
    [playTrack, shuffle, toggleShuffle]
  );

  const handlePlayPlaylistById = useCallback(
    async (plId: number, shufflePlay = false) => {
      recordRecentPlaylistId(plId);
      if (offline) {
        const cached = await getOfflinePlaylistTracks(plId);
        if (cached && cached.tracks.length > 0) {
          handlePlayTrackCollection(cached.tracks, shufflePlay);
        } else {
          navigate(`/playlists/${plId}`);
        }
        return;
      }
      try {
        const res = await apiFetch<{tracks: Track[]}>(`/api/playlists/${plId}`);
        if (res.tracks && res.tracks.length > 0) {
          handlePlayTrackCollection(res.tracks, shufflePlay);
        } else {
          navigate(`/playlists/${plId}`);
        }
      } catch {
        const cached = await getOfflinePlaylistTracks(plId);
        if (cached && cached.tracks.length > 0) {
          handlePlayTrackCollection(cached.tracks, shufflePlay);
        } else {
          navigate(`/playlists/${plId}`);
        }
      }
    },
    [handlePlayTrackCollection, navigate, offline]
  );

  // Only library songs can be kept offline; streamed songs need a connection
  const offlineCapableTracks = useMemo(
    () => tracks.filter((t) => typeof t.id === 'number'),
    [tracks]
  );

  const playlistAllTracksCached = useMemo(() => {
    if (!activePlaylist || offlineCapableTracks.length === 0) return false;
    return offlineCapableTracks.every((t) => typeof t.id === 'number' && cachedTrackIds.has(t.id));
  }, [activePlaylist, offlineCapableTracks, cachedTrackIds]);

  const playlistCachedCount = useMemo(() => {
    if (!activePlaylist || tracks.length === 0) return 0;
    return tracks.filter((t) => typeof t.id === 'number' && cachedTrackIds.has(t.id)).length;
  }, [activePlaylist, tracks, cachedTrackIds]);

  const handleDownloadPlaylistOffline = async () => {
    if (!activePlaylist || offlineCapableTracks.length === 0) return;

    // Clicking while actively downloading cancels the batch cleanly
    if (playlistDownloadProgress?.playlistId === activePlaylist.id) {
      playlistDownloadAbortRef.current?.abort();
      return;
    }

    // If every track in the playlist is already cached, remove offline copies for this playlist
    if (playlistAllTracksCached) {
      for (const t of tracks) {
        if (typeof t.id === 'number') {
          await removeTrack(t.id);
        }
      }
      flashToast(`Removed "${activePlaylist.name}" from offline storage`);
      return;
    }

    if (offline) {
      flashToast('Reconnect to download playlist for offline playback');
      return;
    }
    if (!offlineSupported) {
      flashToast('Offline caching requires HTTPS or localhost');
      return;
    }

    const controller = new AbortController();
    playlistDownloadAbortRef.current = controller;
    const allTrackIds = tracks
      .map((t) => t.id)
      .filter((id): id is number => typeof id === 'number');

    await saveOfflinePlaylistMetadata(activePlaylist, allTrackIds);

    let completed = tracks.filter(
      (t) => typeof t.id === 'number' && cachedTrackIds.has(t.id)
    ).length;
    setPlaylistDownloadProgress({
      playlistId: activePlaylist.id,
      completed,
      total: offlineCapableTracks.length,
    });

    let failed = 0;
    try {
      for (const track of tracks) {
        if (controller.signal.aborted) break;
        if (typeof track.id !== 'number' || cachedTrackIds.has(track.id)) continue;
        try {
          await downloadTrack(track, {
            playlist: activePlaylist,
            playlistTrackIds: allTrackIds,
            signal: controller.signal,
          });
          completed += 1;
          setPlaylistDownloadProgress({
            playlistId: activePlaylist.id,
            completed,
            total: offlineCapableTracks.length,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            break;
          }
          failed += 1;
        }
      }

      if (controller.signal.aborted) {
        flashToast(`Download cancelled (${completed}/${offlineCapableTracks.length} saved offline)`);
      } else if (failed > 0) {
        flashToast(`Saved ${completed}/${offlineCapableTracks.length} tracks offline (${failed} failed)`);
      } else {
        flashToast(`Downloaded "${activePlaylist.name}" for offline playback`);
      }
    } finally {
      playlistDownloadAbortRef.current = null;
      setPlaylistDownloadProgress(null);
    }
  };

  const handleDeletePlaylist = async (targetPlaylistId: number) => {
    try {
      await apiFetch(`/api/playlists/${targetPlaylistId}`, {method: 'DELETE'});
      setPlaylists((prev) => prev.filter((p) => p.id !== targetPlaylistId));
      setDetailMenuOpen(false);
      bumpLibraryRefresh();
      flashToast('Playlist deleted');
      if (playlistIdParam && Number(playlistIdParam) === targetPlaylistId) {
        navigate('/library/playlists');
      }
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Could not delete playlist');
    }
  };

  const handleExportM3u = async (pl: Playlist) => {
    setExportingPlaylistId(pl.id);
    setDetailMenuOpen(false);
    try {
      const res = await apiFetch<{
        ok: boolean;
        relPath: string;
        trackCount: number;
      }>(`/api/playlists/${pl.id}/export-m3u`, {method: 'POST'});
      flashToast(`Exported to ${res.relPath} (${res.trackCount} tracks)`);
      bumpLibraryRefresh();
    } catch (err) {
      flashToast(err instanceof Error ? err.message : 'Could not export playlist');
    } finally {
      setExportingPlaylistId(null);
    }
  };

  const handleBatchAddToQueue = () => {
    if (selectedTracks.length === 0) return;
    addManyToQueue(selectedTracks);
    flashToast(
      `Added ${selectedTracks.length} ${selectedTracks.length === 1 ? 'track' : 'tracks'} to queue`
    );
    exitSelectionMode();
  };

  const handleBatchConfirmDelete = async () => {
    if (selectedIdArray.length === 0) return;
    setBatchDeleting(true);
    setBatchDeleteError(null);
    try {
      const res = await apiFetch<{deletedIds: number[]; deletedCount: number}>('/api/tracks', {
        method: 'DELETE',
        body: JSON.stringify({ids: selectedIdArray}),
      });
      const removedIds = res.deletedIds || selectedIdArray;
      const removedSet = new Set(removedIds);
      handleDeletedTracks(removedIds);
      setTracks((prev) =>
        prev.filter((t) => !(typeof t.id === 'number' && removedSet.has(t.id)))
      );
      setBatchDeleteOpen(false);
      exitSelectionMode();
      bumpLibraryRefresh();
      flashToast(
        `Permanently deleted ${removedIds.length} ${removedIds.length === 1 ? 'track' : 'tracks'}`
      );
    } catch (err) {
      setBatchDeleteError(err instanceof Error ? err.message : 'Bulk deletion failed');
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleArtistClick = (artist: string) => {
    navigate(`/library/songs?artist=${encodeURIComponent(artist)}`);
  };

  const homeFilterPills: Array<{id: HomeViewTab; label: string}> = useMemo(
    () =>
      offline
        ? [{id: 'offline', label: 'Cached'}]
        : [
            {id: 'all', label: 'Songs'},
            {id: 'liked', label: 'Liked'},
            {id: 'recent', label: 'Downloaded'},
            {id: 'offline', label: 'Cached'},
          ],
    [offline]
  );

  const desktopLibraryChips: Array<{section: LibrarySection; label: string; to: string}> = useMemo(
    () =>
      offline
        ? [
            {section: 'cached', label: 'Cached', to: '/library/cached'},
            ...(playlists.length > 0
              ? [{section: 'playlists' as const, label: 'Playlists', to: '/library/playlists'}]
              : []),
          ]
        : [
            {section: 'songs', label: 'Songs', to: '/library/songs'},
            {section: 'liked', label: 'Liked', to: '/library/liked'},
            {section: 'downloaded', label: 'Downloaded', to: '/library/downloaded'},
            {section: 'cached', label: 'Cached', to: '/library/cached'},
            {section: 'artists', label: 'Artists', to: '/library/artists'},
            {section: 'albums', label: 'Albums', to: '/library/albums'},
            {section: 'playlists', label: 'Playlists', to: '/library/playlists'},
          ],
    [offline, playlists.length]
  );

  // Determine active hero track (prefer active/playing track so swipes immediately update cover & gradient)
  const heroTrack = useMemo(() => {
    if (!isHomeView) return null;
    if (currentTrack) {
      return currentTrack;
    }
    return (
      filteredTracks.find((t) => Boolean(t.cover_file)) ??
      tracks.find((t) => Boolean(t.cover_file)) ??
      null
    );
  }, [currentTrack, filteredTracks, isHomeView, tracks]);

  // Next view for the right-edge peek card & horizontal swipe cycling
  const activePillIndex = homeFilterPills.findIndex((p) => p.id === activeHomeTab);
  const nextHomeView =
    homeFilterPills.length > 1
      ? homeFilterPills[(activePillIndex + 1) % homeFilterPills.length]
      : null;

  const peekCoverFile = useMemo(() => {
    if (!nextHomeView) return null;
    const distinctTrack = tracks.find(
      (t) => Boolean(t.cover_file) && t.cover_file !== heroTrack?.cover_file
    );
    if (distinctTrack?.cover_file) return distinctTrack.cover_file;
    const playlistCover = playlists
      .flatMap((p) => p.covers || [])
      .find((c) => c && c !== heroTrack?.cover_file);
    return playlistCover || null;
  }, [heroTrack?.cover_file, nextHomeView, playlists, tracks]);

  const cycleHomeView = useCallback(
    (direction: 1 | -1) => {
      if (homeFilterPills.length <= 1) return;
      const idx = homeFilterPills.findIndex((p) => p.id === activeHomeTab);
      const nextIdx = (idx + direction + homeFilterPills.length) % homeFilterPills.length;
      const nextTab = homeFilterPills[nextIdx].id;
      navigate(HOME_TAB_TO_PATH[nextTab]);
    },
    [activeHomeTab, homeFilterPills, navigate]
  );

  // Resolve offline cover blob URL when disconnected so offscreen color sampling still works offline
  const heroCoverFile = heroTrack?.cover_file ?? null;
  useEffect(() => {
    setHeroOfflineCoverUrl(null);
    if (!heroCoverFile || !offline) return;
    let cancelled = false;
    void getOfflineCoverBlobUrl(heroCoverFile).then((url) => {
      if (!cancelled && url) setHeroOfflineCoverUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [heroCoverFile, offline]);

  const heroAlbumColorKey = useMemo(
    () => (heroTrack ? getAlbumColorCacheKey(heroTrack) : null),
    [heroTrack]
  );
  const heroYtVideoId = useMemo(
    () => (heroTrack?.isYouTubeStream ? getYouTubeVideoId(heroTrack) : null),
    [heroTrack]
  );
  const heroCoverUrl =
    heroOfflineCoverUrl ||
    (heroYtVideoId ? getYouTubeThumbProxyUrl(heroYtVideoId) : getTrackCoverUrl(heroTrack));
  const viewFallbackColor = HOME_VIEW_META[activeHomeTab].fallbackColor;

  // Sample hero cover dominant color on our reusable 32x32 offscreen canvas (memoized in memory)
  useEffect(() => {
    if (!isHomeView) return;
    if (!heroTrack || !heroAlbumColorKey) {
      setHeroSampledColor(viewFallbackColor);
      return;
    }

    const cached = getCachedDominantColor(heroAlbumColorKey, heroTrack.id);
    if (cached) {
      setHeroSampledColor(cached);
      return;
    }

    setHeroSampledColor(heroTrack.dominant_color || viewFallbackColor);
    if (!heroCoverUrl) return;

    let cancelled = false;
    void extractDominantColorFromImage(
      heroCoverUrl,
      heroAlbumColorKey,
      heroTrack.id,
      heroTrack.dominant_color || viewFallbackColor
    ).then((hex) => {
      if (!cancelled) {
        setHeroSampledColor(hex);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [heroAlbumColorKey, heroCoverUrl, heroTrack, isHomeView, viewFallbackColor]);

  const heroTopHexColor = useMemo(() => {
    if (!isHomeView) return baseThemeColor;
    if (isTidal) return '#000000';
    const cached = heroTrack
      ? getCachedDominantColor(heroAlbumColorKey, heroTrack.id)
      : null;
    const rawColor =
      cached || heroSampledColor || heroTrack?.dominant_color || viewFallbackColor;
    return isLight
      ? computeLightTintedTopHex(rawColor, 0.22)
      : computeNowPlayingTopHex(rawColor);
  }, [
    baseThemeColor,
    heroAlbumColorKey,
    heroSampledColor,
    heroTrack,
    isHomeView,
    isLight,
    isTidal,
    viewFallbackColor,
  ]);

  // Claim mobile PWA top status bar color matching the exact first stop of the Home hero gradient
  useStatusBarColor(heroTopHexColor, isHomeView);

  // Smooth 1:1 horizontal swipe on the Home hero square cover to skip next/previous tracks
  const handleHeroSwipeNext = useCallback(() => {
    if (queue.length > 0 && currentTrack) {
      nextTrack();
    } else if (filteredTracks.length > 0) {
      playTrack(filteredTracks[0], filteredTracks);
    }
  }, [currentTrack, filteredTracks, nextTrack, playTrack, queue.length]);

  const handleHeroSwipePrev = useCallback(() => {
    if (queue.length > 0 && currentTrack) {
      prevTrack();
    } else if (filteredTracks.length > 0) {
      playTrack(filteredTracks[filteredTracks.length - 1], filteredTracks);
    }
  }, [currentTrack, filteredTracks, playTrack, prevTrack, queue.length]);

  const heroCoverSwipe = useSwipeTrackGesture({
    onSwipeNext: handleHeroSwipeNext,
    onSwipePrev: handleHeroSwipePrev,
    threshold: 75,
    deadZone: 10,
    velocityThreshold: 0.55,
    rotationFactor: 0.03,
    slideDistance: 280,
  });

  const handleShufflePlay = useCallback(() => {
    if (filteredTracks.length === 0) {
      toggleShuffle();
      return;
    }
    if (!shuffle) {
      toggleShuffle();
    }
    const randomTrack = filteredTracks[Math.floor(Math.random() * filteredTracks.length)];
    playTrack(randomTrack, filteredTracks);
  }, [filteredTracks, playTrack, shuffle, toggleShuffle]);

  // Playlist page: Shuffle starts a shuffled play of this playlist, and turns shuffle off when pressed again.
  const handlePlaylistShuffle = useCallback(() => {
    if (shuffle) {
      toggleShuffle();
      return;
    }
    handleShufflePlay();
  }, [shuffle, toggleShuffle, handleShufflePlay]);

  const activeHomeTitle = albumFilter || artistFilter || HOME_VIEW_META[activeHomeTab].title;
  const mobileBackTarget =
    (location.state as {from?: string} | null)?.from === '/library/artists'
      ? {to: '/library/artists', label: 'Artists'}
      : (location.state as {from?: string} | null)?.from === '/library/albums'
        ? {to: '/library/albums', label: 'Albums'}
        : {to: '/library', label: 'Library'};
  const showMobileBackToLibrary =
    !isDesktop && !(offline && playlists.length === 0 && librarySection === 'cached');
  const showFloatingBatchBar = selectionMode && selectedIdArray.length > 0;

  const desktopLibraryChipBar = (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
      <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
        {offline ? 'Offline Library' : 'Library'}
      </h1>
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
        {desktopLibraryChips.map((chip) => {
          const isActive = librarySection === chip.section;
          return (
            <button
              key={chip.section}
              type="button"
              onClick={() => navigate(chip.to)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                  : 'bg-[var(--chip-bg)] text-[var(--chip-text)] hover:bg-[var(--chip-bg-hover)] border border-[var(--chip-border)]'
              }`}
            >
              {chip.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const desktopPlaylistsChipsOnly = (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
      {desktopLibraryChips.map((chip) => {
        const isActive = librarySection === chip.section;
        return (
          <button
            key={chip.section}
            type="button"
            onClick={() => navigate(chip.to)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer backdrop-blur-md ${
              isActive
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                : 'bg-[var(--hub-btn-bg)] text-[var(--hub-btn-text)] hover:bg-[var(--hub-btn-bg-hover)] border border-[var(--hub-btn-border)]'
            }`}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      {pageToast && (
        <div className="fixed top-16 md:top-6 left-1/2 -translate-x-1/2 z-50 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-contrast)] shadow-xl max-w-[90vw] truncate">
          {pageToast}
        </div>
      )}

      {playlistIdParam ? (
        // --- PLAYLIST DETAIL VIEW (/playlists/:id) ---
        <div
          className={`px-4 sm:px-6 lg:px-8 ${isDesktop ? 'max-w-[1680px]' : 'max-w-7xl'} mx-auto pb-36 md:pb-12`}
          style={{
            paddingTop: 'calc(1.25rem + env(safe-area-inset-top, 0px))',
            paddingBottom: showFloatingBatchBar
              ? 'calc(11.5rem + env(safe-area-inset-bottom, 0px))'
              : 'calc(8.5rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <button
            type="button"
            onClick={() => navigate('/library/playlists')}
            className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Playlists
          </button>

          {loading && !activePlaylist ? (
            <div className="flex items-center justify-center py-20 text-[var(--text-secondary)] gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
              <span>Loading playlist...</span>
            </div>
          ) : !activePlaylist ? (
            <div className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] p-10 text-center">
              <p className="text-base font-semibold text-[var(--text-primary)]">Playlist not found</p>
              <button
                type="button"
                onClick={() => navigate('/library/playlists')}
                className="mt-4 rounded-full bg-[var(--btn-contrast-bg)] px-5 py-2 text-sm font-bold text-[var(--btn-contrast-text)]"
              >
                Return to Playlists
              </button>
            </div>
          ) : (
            <>
              {/* 4-Cover Mosaic Header */}
              <div className="flex flex-col sm:flex-row sm:items-end gap-6 pb-6">
                <PlaylistMosaic
                  covers={activePlaylist.covers || []}
                  alt={activePlaylist.name}
                  className="w-44 h-44 sm:w-52 sm:h-52 rounded-lg shrink-0 shadow-2xl"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold text-[var(--text-secondary)]">Playlist</p>
                    {activePlaylist.source === 'm3u' && (
                      <span className="font-mono text-[10px] font-semibold text-[var(--accent)] border border-[var(--accent)]/40 bg-[var(--accent-soft)] rounded px-1.5 py-0.5 leading-none">
                        M3U
                      </span>
                    )}
                    {isVirtualPlaylist(activePlaylist) && (
                      <span
                        className="text-[10px] font-semibold text-[var(--accent)] border border-[var(--accent)]/40 bg-[var(--accent-soft)] rounded px-1.5 py-0.5 leading-none"
                        title="Songs are streamed and use no space on the server"
                      >
                        Virtual
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[var(--text-primary)] break-words min-w-0">
                      {activePlaylist.name}
                    </h1>
                    {canEditPlaylist(activePlaylist) && (
                      <button
                        type="button"
                        onClick={() => setRenameTarget(activePlaylist)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)]/80 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                        aria-label="Edit playlist"
                        title="Edit playlist"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {activePlaylist.description && (
                    <p className="text-sm text-[var(--text-secondary)] max-w-2xl">
                      {activePlaylist.description}
                    </p>
                  )}
                  {activePlaylist.m3u_path && (
                    <p className="font-mono text-xs text-[var(--text-muted)] truncate">
                      {activePlaylist.m3u_path}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] pt-1">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {activePlaylist.owner_username || user?.username}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      {playlistAudience(activePlaylist) === 'public' ? (
                        <Globe className="w-3 h-3" aria-hidden="true" />
                      ) : playlistAudience(activePlaylist) === 'shared' ? (
                        <Users className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <Lock className="w-3 h-3" aria-hidden="true" />
                      )}
                      {playlistAudience(activePlaylist) === 'public'
                        ? 'Public'
                        : playlistAudience(activePlaylist) === 'shared'
                          ? 'Shared'
                          : 'Private'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {filteredTracks.length} {filteredTracks.length === 1 ? 'track' : 'tracks'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatDuration(totalDuration)}</span>
                    {activePlaylistServerJob?.state === 'running' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span className="font-mono tabular-nums">
                            {activePlaylistServerJob.done}/{activePlaylistServerJob.total}
                          </span>
                        </span>
                      </>
                    )}
                    {activePlaylistServerJob &&
                      activePlaylistServerJob.state !== 'running' &&
                      activePlaylistServerJob.failed > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--text-muted)]">
                            {activePlaylistServerJob.failed}{' '}
                            {activePlaylistServerJob.failed === 1 ? 'track' : 'tracks'} failed to
                            download
                          </span>
                        </>
                      )}
                  </div>
                </div>
              </div>

              {/* Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 py-4 border-b border-[var(--border-subtle)] mb-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={filteredTracks.length === 0}
                    onClick={handlePlayAll}
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shadow-lg hover:bg-[var(--accent-hover)] hover:scale-105 active:scale-95 disabled:opacity-40 transition-all"
                    aria-label="Play playlist"
                  >
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  </button>

                  <button
                    type="button"
                    disabled={filteredTracks.length === 0}
                    onClick={handlePlaylistShuffle}
                    aria-pressed={shuffle}
                    aria-label={shuffle ? 'Shuffle on, tap to turn off' : 'Shuffle play'}
                    title={shuffle ? 'Shuffle on' : 'Shuffle play'}
                    className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition-colors disabled:opacity-40 ${
                      shuffle
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <Shuffle className="w-[18px] h-[18px]" />
                  </button>

                  <button
                    type="button"
                    onClick={cycleRepeat}
                    aria-pressed={repeat !== 'off'}
                    aria-label={
                      repeat === 'off'
                        ? 'Loop off, tap to loop all'
                        : repeat === 'all'
                          ? 'Looping all, tap to loop one track'
                          : 'Looping one track, tap to turn off'
                    }
                    title={repeat === 'off' ? 'Loop' : repeat === 'all' ? 'Loop all' : 'Loop one track'}
                    className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
                      repeat !== 'off'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    {repeat === 'one' ? (
                      <Repeat1 className="w-[18px] h-[18px]" />
                    ) : (
                      <Repeat className="w-[18px] h-[18px]" />
                    )}
                  </button>

                  {activePlaylistServerJob?.state === 'running' && !offline && (
                    <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)] bg-[var(--accent-soft)] pl-3.5 pr-1.5 py-1.5 text-xs font-semibold text-[var(--accent)] whitespace-nowrap">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span className="font-mono tabular-nums">
                        Downloading {activePlaylistServerJob.done}/{activePlaylistServerJob.total}
                      </span>
                      <button
                        type="button"
                        disabled={cancellingServerJobId === activePlaylistServerJob.id}
                        onClick={() => void handleCancelServerPlaylistJob()}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--bg-secondary)]/80 px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50 transition-colors"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}

                  {/* Download Playlist Offline Button with Progress State */}
                  {offlineCapableTracks.length > 0 && (
                    <button
                      type="button"
                      disabled={
                        !playlistAllTracksCached &&
                        offline &&
                        playlistDownloadProgress?.playlistId !== activePlaylist.id
                      }
                      onClick={() => void handleDownloadPlaylistOffline()}
                      className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-40 whitespace-nowrap ${
                        playlistDownloadProgress?.playlistId === activePlaylist.id
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : playlistAllTracksCached
                            ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-secondary)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                      }`}
                      title={
                        playlistDownloadProgress?.playlistId === activePlaylist.id
                          ? 'Click to cancel download'
                          : playlistAllTracksCached
                            ? 'All tracks saved offline (click to remove)'
                            : 'Download all tracks in this playlist for offline playback'
                      }
                    >
                      {playlistDownloadProgress?.playlistId === activePlaylist.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span className="font-mono tabular-nums">
                            Downloading {playlistDownloadProgress.completed}/{playlistDownloadProgress.total}...
                          </span>
                        </>
                      ) : playlistAllTracksCached ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Downloaded Offline</span>
                        </>
                      ) : (
                        <>
                          <ArrowDownCircle className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>
                            {playlistCachedCount > 0
                              ? `Download Offline (${playlistCachedCount}/${offlineCapableTracks.length})`
                              : 'Download Playlist Offline'}
                          </span>
                        </>
                      )}
                    </button>
                  )}

                  {selectableCount > 0 && !offline && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectionMode) exitSelectionMode();
                          else setSelectionMode(true);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-colors ${
                          selectionMode
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        {selectionMode ? 'Done' : 'Select'}
                      </button>

                      {selectionMode && (
                        <button
                          type="button"
                          onClick={toggleSelectAll}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                        >
                          {allVisibleSelected ? (
                            <>
                              <Square className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                              Deselect All
                            </>
                          ) : (
                            <>
                              <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)]" />
                              Select All
                            </>
                          )}
                        </button>
                      )}
                    </>
                  )}

                  {/* Playlist ••• Options Menu */}
                  {!offline && (
                    <div className="relative" ref={detailMenuRef}>
                      <button
                        type="button"
                        onClick={() => setDetailMenuOpen((o) => !o)}
                        disabled={exportingPlaylistId === activePlaylist.id}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors"
                        aria-label="Playlist options"
                      >
                        {exportingPlaylistId === activePlaylist.id ? (
                          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                        ) : (
                          <MoreHorizontal className="w-5 h-5" />
                        )}
                      </button>

                      {detailMenuOpen && (
                        <div className="absolute left-0 top-12 z-40 w-52 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-1.5 shadow-2xl">
                          {!isVirtualPlaylist(activePlaylist) && (
                          <>
                          <button
                            type="button"
                            onClick={() => void handleExportM3u(activePlaylist)}
                            className="flex w-full items-center gap-2.5 rounded px-3 py-2 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <FileDown className="w-4 h-4 text-[var(--accent)]" />
                            Export as .m3u
                          </button>
                          <div className="my-1 border-t border-[var(--border-subtle)]" />
                          </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeletePlaylist(activePlaylist.id)}
                            className="flex w-full items-center gap-2.5 rounded px-3 py-2 text-left text-sm text-[var(--danger-text)] hover:bg-[var(--bg-hover)]"
                          >
                            <Trash2 className="w-4 h-4" />
                            Delete Playlist
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-secondary)]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter in playlist..."
                    className="w-full rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] pl-9 pr-8 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const pendingDownloadingItems =
                  activePlaylistServerJob?.state === 'running'
                    ? (
                        activeJobDetail?.id === activePlaylistServerJob.id
                          ? activeJobDetail.items || []
                          : activePlaylistServerJob.items || []
                      ).filter((item) => {
                        if (item.status !== 'downloading' && item.status !== 'pending') {
                          return false;
                        }
                        if (!searchQuery.trim()) return true;
                        const q = searchQuery.toLowerCase();
                        return (
                          item.title.toLowerCase().includes(q) ||
                          item.artist.toLowerCase().includes(q)
                        );
                      })
                    : [];

                if (filteredTracks.length === 0 && pendingDownloadingItems.length === 0) {
                  return (
                    <div className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] p-12 text-center">
                      <p className="text-base font-semibold text-[var(--text-primary)]">
                        This playlist is empty
                      </p>
                      <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                        {isVirtualPlaylist(activePlaylist)
                          ? 'Play any song and tap the plus button on Now Playing to add it here.'
                          : 'Open your Library and use the track menu or Select mode to add songs here.'}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(isVirtualPlaylist(activePlaylist) ? '/' : '/library/songs')
                        }
                        className="mt-5 rounded-full bg-[var(--btn-contrast-bg)] px-6 py-2.5 text-sm font-bold text-[var(--btn-contrast-text)] hover:scale-105 transition-transform"
                      >
                        {isVirtualPlaylist(activePlaylist) ? 'Find music' : 'Browse Library'}
                      </button>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    {filteredTracks.length > 0 && (
                      <TrackTable
                        tracks={filteredTracks}
                        playlists={playlists}
                        playlistId={activePlaylist.id}
                        selectionMode={selectionMode}
                        selectedIds={selectedIds}
                        onToggleSelect={toggleSelectTrack}
                        onEnterSelectionMode={enterSelectionModeWithTrack}
                        onArtistClick={handleArtistClick}
                        onRemovedFromPlaylist={(trackId) =>
                          setTracks((prev) => prev.filter((t) => t.id !== trackId))
                        }
                        onTrackDeleted={(trackId) => {
                          setTracks((prev) => prev.filter((t) => t.id !== trackId));
                          bumpLibraryRefresh();
                        }}
                        onLikeToggled={(trackId, liked) =>
                          setTracks((prev) =>
                            prev.map((t) => (t.id === trackId ? {...t, liked} : t))
                          )
                        }
                      />
                    )}

                    {pendingDownloadingItems.length > 0 && (
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]/55 overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                            Downloading ({pendingDownloadingItems.length} remaining)
                          </span>
                          {activePlaylistServerJob && (
                            <span className="font-mono tabular-nums text-[var(--text-muted)]">
                              {activePlaylistServerJob.done}/{activePlaylistServerJob.total} ready
                            </span>
                          )}
                        </div>
                        <div className="divide-y divide-[var(--border-subtle)]/60">
                          {pendingDownloadingItems.map((item) => (
                            <div
                              key={`${item.videoId}-${item.position}`}
                              className="flex items-center gap-3 px-4 py-2.5 opacity-75"
                            >
                              <span className="w-7 text-right font-mono text-xs tabular-nums text-[var(--text-muted)] shrink-0">
                                {item.position + 1}
                              </span>
                              <div className="w-10 h-10 rounded overflow-hidden bg-[var(--bg-elevated)] shrink-0">
                                {item.thumbnail ? (
                                  <img
                                    src={getYouTubeThumbProxyUrl(item.thumbnail)}
                                    alt={item.title}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                  />
                                ) : null}
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                                  {item.title}
                                </p>
                                <p className="text-xs text-[var(--text-secondary)] truncate">
                                  {item.artist || item.channel}
                                </p>
                              </div>
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
                                {item.status === 'downloading' ? (
                                  <Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
                                ) : (
                                  <Clock className="w-3 h-3 text-[var(--text-muted)]" />
                                )}
                                <span>Downloading</span>
                              </span>
                              {item.duration > 0 && (
                                <span className="hidden sm:inline font-mono text-xs tabular-nums text-[var(--text-muted)] w-11 text-right shrink-0">
                                  {formatDuration(item.duration)}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          )}
        </div>
      ) : librarySection === 'entry' ? (
        // --- MOBILE LIBRARY ENTRY SCREEN (/library on mobile only) ---
        <LibraryEntryView
          offline={offline}
          hasOfflinePlaylists={playlists.length > 0}
          onOpenCreatePlaylist={() => setCreateOpen(true)}
          onOpenDuplicates={() => setDuplicatesOpen(true)}
        />
      ) : librarySection === 'artists' ? (
        // --- LIBRARY ARTISTS VIEW (/library/artists) ---
        <LibraryArtistsView
          tracks={tracks}
          loading={loading}
          isDesktop={isDesktop}
          desktopHeader={desktopLibraryChipBar}
          onBack={() => navigate('/library')}
          onSelectArtist={(artistName) =>
            navigate(`/library/songs?artist=${encodeURIComponent(artistName)}`, {
              state: {from: '/library/artists'},
            })
          }
        />
      ) : librarySection === 'albums' ? (
        // --- LIBRARY ALBUMS VIEW (/library/albums) ---
        <LibraryAlbumsView
          tracks={tracks}
          loading={loading}
          isDesktop={isDesktop}
          desktopHeader={desktopLibraryChipBar}
          onBack={() => navigate('/library')}
          onSelectAlbum={(albumTitle, artistName) =>
            navigate(
              `/library/songs?album=${encodeURIComponent(albumTitle)}&artist=${encodeURIComponent(artistName)}`,
              {state: {from: '/library/albums'}}
            )
          }
        />
      ) : (
        // --- LIBRARY SONGS / LIKED / DOWNLOADED / CACHED / PLAYLISTS VIEW ---
        <div
          className="min-h-full pb-36 md:pb-12 bg-[var(--bg-primary)]"
          style={{
            paddingBottom: showFloatingBatchBar
              ? 'calc(11.5rem + env(safe-area-inset-bottom, 0px))'
              : 'calc(8.5rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          {/* DYNAMIC GRADIENT HERO HEADER (Songs / Liked / Downloaded / Cached — extends cleanly behind status bar) */}
          {isHomeView ? (
            <div
              className="relative pt-safe transition-colors duration-500 [background:var(--home-hero-bg)]"
              style={
                {
                  '--hero-top-hex': heroTopHexColor,
                  '--hero-mid-hex': `${heroTopHexColor}88`,
                  ...(isTidal
                    ? !isDesktop
                      ? {
                          background:
                            'linear-gradient(180deg, #000000 0px, #000000 env(safe-area-inset-top, 0px), rgba(0, 0, 0, 0) calc(env(safe-area-inset-top, 0px) + 48px)), var(--home-hero-bg)',
                        }
                      : {}
                    : {
                        background:
                          !isDesktop && !isLight
                            ? `linear-gradient(180deg, #000000 0px, #000000 env(safe-area-inset-top, 0px), ${heroTopHexColor} calc(env(safe-area-inset-top, 0px) + 56px), ${heroTopHexColor}88 55%, var(--bg-primary) 100%)`
                            : `linear-gradient(180deg, ${heroTopHexColor} 0%, ${heroTopHexColor}88 42%, var(--bg-primary) 100%)`,
                      }),
                } as React.CSSProperties
              }
            >
              <div
                className={`px-4 sm:px-6 lg:px-8 pt-4 pb-4 ${
                  isDesktop ? 'max-w-[1680px]' : 'max-w-7xl'
                } mx-auto space-y-4`}
              >
                {/* Offline Mode Banner when Disconnected */}
                {offline && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[var(--warn-bg)] backdrop-blur-md border border-[var(--warn-border)] px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-[var(--warn-text)]">
                        <WifiOff className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--text-primary)]">Offline Mode</p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          <span className="font-mono tabular-nums text-[var(--text-primary)]">
                            {cachedTrackIds.size}
                          </span>{' '}
                          cached {cachedTrackIds.size === 1 ? 'track' : 'tracks'} ·{' '}
                          <span className="font-mono tabular-nums text-[var(--text-primary)]">
                            {playlists.length}
                          </span>{' '}
                          offline {playlists.length === 1 ? 'playlist' : 'playlists'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate('/settings')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--surface-overlay)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-overlay-hover)] transition-colors whitespace-nowrap shrink-0"
                    >
                      <HardDriveDownload className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Manage Offline
                    </button>
                  </div>
                )}

                {/* Top Row: Desktop Library Header + 7 Filter Chips | Mobile Back-to-Library Chevron */}
                {isDesktop ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text-primary)]">
                      {offline ? 'Offline Library' : 'Library'}
                    </p>

                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
                      {desktopLibraryChips.map((chip) => {
                        const isActive = librarySection === chip.section;
                        return (
                          <button
                            key={chip.section}
                            type="button"
                            onClick={() => navigate(chip.to)}
                            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              isActive
                                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-sm'
                                : 'bg-[var(--chip-bg)] text-[var(--chip-text)] hover:bg-[var(--chip-bg-hover)] border border-[var(--chip-border)]'
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : showMobileBackToLibrary ? (
                  <div className="-mt-1">
                    <button
                      type="button"
                      onClick={() => navigate(mobileBackTarget.to)}
                      className="inline-flex min-h-[44px] -ml-2 items-center gap-1 rounded-full pl-1 pr-3 text-base font-medium text-[var(--accent)] active:opacity-70 transition-opacity"
                      aria-label={`Back to ${mobileBackTarget.label}`}
                    >
                      <ChevronLeft className="w-6 h-6 -mr-0.5" />
                      <span>{mobileBackTarget.label}</span>
                    </button>
                  </div>
                ) : null}

                {/* Centered 220x220 Hero Cover Showcase (1:1 Swipe Left/Right to Skip Track) + Right-Edge Peek Card */}
                <div className="relative flex items-center justify-center pt-1 pb-2 overflow-hidden -mx-4 px-4 sm:mx-0 sm:px-0 select-none">
                  {/* Primary Centered 220x220 Rounded-Square Hero Cover */}
                  <div
                    {...heroCoverSwipe.handlers}
                    style={heroCoverSwipe.style}
                    aria-label="Swipe left for next track or right for previous track"
                    className="relative z-10 w-[220px] h-[220px] shrink-0 rounded-2xl overflow-hidden ring-1 ring-[var(--border-subtle)] shadow-[var(--home-hero-cover-shadow)] select-none cursor-grab active:cursor-grabbing"
                  >
                    {heroTrack?.cover_file || heroTrack?.coverUrl ? (
                      <AlbumArt
                        coverFile={heroTrack.cover_file}
                        externalUrl={heroTrack.coverUrl}
                        alt={heroTrack.title || activeHomeTitle}
                        color={heroSampledColor || heroTrack.dominant_color}
                        className="w-full h-full rounded-2xl pointer-events-none select-none"
                        iconSize={64}
                      />
                    ) : (
                      <div
                        className={`flex w-full h-full flex-col items-center justify-center bg-gradient-to-br ${HOME_VIEW_META[activeHomeTab].gradient} pointer-events-none`}
                      >
                        {activeHomeTab === 'liked' ? (
                          <Heart className="w-16 h-16 text-white fill-white drop-shadow-lg" />
                        ) : activeHomeTab === 'recent' ? (
                          <Clock className="w-16 h-16 text-white drop-shadow-lg" />
                        ) : activeHomeTab === 'offline' ? (
                          <HardDriveDownload className="w-16 h-16 text-white drop-shadow-lg" />
                        ) : (
                          <Library className="w-16 h-16 text-white drop-shadow-lg" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Subtle Right-Edge Peek Card (Tappable to Cycle Home Views) */}
                  {nextHomeView && (
                    <button
                      type="button"
                      onClick={() => cycleHomeView(1)}
                      aria-label={`Switch to ${nextHomeView.label}`}
                      title={`Next: ${nextHomeView.label}`}
                      className="group absolute left-[calc(50%+128px)] w-[184px] h-[184px] rounded-2xl overflow-hidden opacity-55 hover:opacity-85 transition-all duration-200 shadow-2xl ring-1 ring-[var(--border-subtle)] focus:outline-none"
                    >
                      {peekCoverFile ? (
                        <AlbumArt
                          coverFile={peekCoverFile}
                          alt={nextHomeView.label}
                          color={HOME_VIEW_META[nextHomeView.id].fallbackColor}
                          className="w-full h-full rounded-2xl pointer-events-none"
                          iconSize={48}
                        />
                      ) : (
                        <div
                          className={`flex w-full h-full items-center justify-center bg-gradient-to-br ${HOME_VIEW_META[nextHomeView.id].gradient}`}
                        >
                          {nextHomeView.id === 'liked' ? (
                            <Heart className="w-12 h-12 text-white/90 fill-white/90" />
                          ) : nextHomeView.id === 'recent' ? (
                            <Clock className="w-12 h-12 text-white/90" />
                          ) : nextHomeView.id === 'offline' ? (
                            <HardDriveDownload className="w-12 h-12 text-white/90" />
                          ) : (
                            <Library className="w-12 h-12 text-white/90" />
                          )}
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 py-2.5 text-left">
                        <span className="block text-[11px] font-bold text-white truncate">
                          {nextHomeView.label}
                        </span>
                      </div>
                    </button>
                  )}
                </div>

                {/* Left-Aligned Active View Title & Compact Metadata */}
                <div className="space-y-1">
                  <h1 className="font-display text-[30px] sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)] truncate leading-tight">
                    {activeHomeTitle}
                  </h1>
                  {albumFilter && artistFilter && (
                    <p className="text-sm font-medium text-[var(--text-secondary)] truncate">
                      {artistFilter}
                    </p>
                  )}
                  {activeHomeTab === 'all' && !artistFilter && !albumFilter ? (
                    totalDuration > 0 ? (
                      <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                        <span className="font-mono tabular-nums">
                          {formatHumanDuration(totalDuration)}
                        </span>
                      </p>
                    ) : null
                  ) : (
                    <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">
                        {filteredTracks.length}
                      </span>{' '}
                      {filteredTracks.length === 1 ? 'track' : 'tracks'}
                      {totalDuration > 0 && (
                        <>
                          <span className="mx-1.5 text-[var(--text-muted)]" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatHumanDuration(totalDuration)}
                          </span>
                        </>
                      )}
                    </p>
                  )}
                </div>

                {/* Clean Single-Row Action Bar: Left (Select + Search Toggle + Active Chips) | Right (Shuffle + Circular Accent Play) */}
                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {!offline && filteredTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (selectionMode) exitSelectionMode();
                          else setSelectionMode(true);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors shrink-0 ${
                          selectionMode
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--action-pill-border)] bg-[var(--action-pill-bg)] text-[var(--action-pill-text)] hover:border-[var(--action-pill-border-hover)] hover:bg-[var(--action-pill-bg-hover)] hover:text-[var(--action-pill-text-hover)]'
                        }`}
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>{selectionMode ? 'Done' : 'Select'}</span>
                      </button>
                    )}

                    {selectionMode && !offline && filteredTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAll}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--action-pill-border)] bg-[var(--action-pill-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--action-pill-text)] hover:border-[var(--action-pill-border-hover)] hover:bg-[var(--action-pill-bg-hover)] hover:text-[var(--action-pill-text-hover)] transition-colors shrink-0"
                      >
                        {allVisibleSelected ? (
                          <>
                            <Square className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                            <span>Deselect All</span>
                          </>
                        ) : (
                          <>
                            <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>Select All</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSearchOpen((prev) => {
                          const next = !prev;
                          if (next) {
                            requestAnimationFrame(() => searchInputRef.current?.focus());
                          }
                          return next;
                        });
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors shrink-0 ${
                        searchOpen || searchQuery
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--action-pill-border)] bg-[var(--action-pill-bg)] text-[var(--action-pill-text)] hover:border-[var(--action-pill-border-hover)] hover:bg-[var(--action-pill-bg-hover)] hover:text-[var(--action-pill-text-hover)]'
                      }`}
                      aria-label="Filter tracks"
                      title="Filter tracks"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span className="hidden xs:inline sm:inline">Filter</span>
                    </button>

                    {!offline && (
                      <button
                        type="button"
                        onClick={() => setDuplicatesOpen(true)}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors shrink-0 ${
                          duplicatesOpen
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--action-pill-border)] bg-[var(--action-pill-bg)] text-[var(--action-pill-text)] hover:border-[var(--action-pill-border-hover)] hover:bg-[var(--action-pill-bg-hover)] hover:text-[var(--action-pill-text-hover)]'
                        }`}
                        aria-label="Find duplicates"
                        title="Find duplicates"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicates</span>
                      </button>
                    )}

                    {albumFilter && (
                      <button
                        type="button"
                        onClick={() => setSearchParams(artistFilter ? {artist: artistFilter} : {})}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-overlay)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-overlay-hover)] shrink-0"
                        aria-label={`Clear album filter ${albumFilter}`}
                      >
                        <span className="truncate max-w-[140px]">{albumFilter}</span>
                        <X className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      </button>
                    )}

                    {artistFilter && (
                      <button
                        type="button"
                        onClick={() => setSearchParams(albumFilter ? {album: albumFilter} : {})}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-overlay)] border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-overlay-hover)] shrink-0"
                        aria-label={`Clear artist filter ${artistFilter}`}
                      >
                        <span className="truncate max-w-[120px]">{artistFilter}</span>
                        <X className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      </button>
                    )}
                  </div>

                  {/* Right Side: Shuffle + Prominent Circular Accent Play */}
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={handleShufflePlay}
                      disabled={filteredTracks.length === 0}
                      className={`relative flex h-10 w-10 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
                        shuffle
                          ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-overlay)]'
                      }`}
                      aria-label="Shuffle play"
                      title="Shuffle play"
                    >
                      <Shuffle className="w-5 h-5" />
                      {shuffle && (
                        <span className="absolute bottom-1 h-1 w-1 rounded-full bg-[var(--accent)]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handlePlayAll}
                      disabled={filteredTracks.length === 0}
                      className="flex w-12 h-12 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shadow-xl hover:bg-[var(--accent-hover)] hover:scale-105 active:scale-95 disabled:opacity-40 transition-all"
                      aria-label={`Play ${activeHomeTitle}`}
                      title={`Play ${activeHomeTitle}`}
                    >
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </button>
                  </div>
                </div>

                {/* Collapsible Quick Inline Search Filter */}
                {(searchOpen || Boolean(searchQuery)) && (
                  <div className="relative pt-1">
                    <Search className="pointer-events-none absolute left-3 top-[calc(50%+2px)] -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter title, artist, album..."
                      className="w-full sm:max-w-sm rounded-lg bg-[var(--bg-input)] border border-[var(--border-strong)] pl-9 pr-9 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSearchOpen(false);
                      }}
                      className="absolute right-2.5 sm:left-[352px] sm:right-auto top-[calc(50%+2px)] -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      aria-label="Close filter"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* IMMERSIVE FULL-BLEED PLAYLISTS HUB (/library/playlists) */
            <PlaylistsHubView
              playlists={playlists}
              tracks={tracks}
              currentTrack={currentTrack}
              totalTrackCount={stats.totalTracks}
              cachedTrackIds={cachedTrackIds}
              offline={offline}
              loading={loading}
              exportingPlaylistId={exportingPlaylistId}
              playlistDownloadJobs={playlistDownloadJobsByPlaylistId}
              onOpenPlaylist={(id) => navigate(`/playlists/${id}`)}
              onPlayPlaylist={handlePlayPlaylistById}
              onPlayTracks={handlePlayTrackCollection}
              onOpenCreatePlaylist={() => setCreateOpen(true)}
              canEditPlaylist={canEditPlaylist}
              currentUserId={user?.id}
              onRenamePlaylist={setRenameTarget}
              onDuplicatePlaylist={(pl) => void handleDuplicatePlaylist(pl)}
              onExportM3u={handleExportM3u}
              onDeletePlaylist={handleDeletePlaylist}
              onNavigateHomeTab={(tab) => {
                navigate(HOME_TAB_TO_PATH[tab]);
              }}
              mobileBackToLibrary={!isDesktop ? () => navigate('/library') : undefined}
              desktopNavBar={isDesktop ? desktopPlaylistsChipsOnly : undefined}
            />
          )}

          {/* Content Stage for Library Track Views (Starts Immediately Below Hero Action Bar) */}
          {isHomeView && (
          <div className={`px-4 sm:px-6 lg:px-8 ${isDesktop ? 'max-w-[1680px]' : 'max-w-7xl'} mx-auto`}>
            {/* Desktop-only responsive quick-access cards grid so Library fills wide screens */}
            {isDesktop && !searchQuery && !artistFilter && !albumFilter && (playlists.length > 0 || tracks.length > 0) && (
              <section aria-label="Quick collections" className="mb-6">
                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
                  {!offline && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate('/library/liked')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate('/library/liked');
                        }
                      }}
                      className={`group flex items-center gap-3 rounded-lg border p-2 pr-3 transition-colors cursor-pointer ${
                        activeHomeTab === 'liked'
                          ? 'bg-[var(--bg-elevated)] border-[var(--accent)]/60'
                          : 'bg-[var(--bg-secondary)]/90 border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[#4f39f6] via-[#32468a] to-[var(--accent)] shadow-sm">
                        <Heart className="w-5 h-5 text-white fill-white" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                          Liked Songs
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] truncate">
                          Your favorites
                        </p>
                      </div>
                    </div>
                  )}

                  {!offline && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate('/library/downloaded')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate('/library/downloaded');
                        }
                      }}
                      className={`group flex items-center gap-3 rounded-lg border p-2 pr-3 transition-colors cursor-pointer ${
                        activeHomeTab === 'recent'
                          ? 'bg-[var(--bg-elevated)] border-[var(--accent)]/60'
                          : 'bg-[var(--bg-secondary)]/90 border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-[var(--accent)] via-[#135c32] to-[#0d2819] shadow-sm">
                        <Clock className="w-5 h-5 text-white" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                          Recently Downloaded
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] truncate">
                          Latest additions
                        </p>
                      </div>
                    </div>
                  )}

                  {cachedTrackIds.size > 0 && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate('/library/cached')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate('/library/cached');
                        }
                      }}
                      className={`group flex items-center gap-3 rounded-lg border p-2 pr-3 transition-colors cursor-pointer ${
                        activeHomeTab === 'offline'
                          ? 'bg-[var(--bg-elevated)] border-[var(--accent)]/60'
                          : 'bg-[var(--bg-secondary)]/90 border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-emerald-500 via-teal-800 to-[#0e241d] shadow-sm">
                        <HardDriveDownload className="w-5 h-5 text-white" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                          Offline Ready
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] truncate font-mono tabular-nums">
                          {cachedTrackIds.size} {cachedTrackIds.size === 1 ? 'track' : 'tracks'}
                        </p>
                      </div>
                    </div>
                  )}

                  {playlists.slice(0, 8).map((pl) => (
                    <div
                      key={pl.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        recordRecentPlaylistId(pl.id);
                        navigate(`/playlists/${pl.id}`);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          recordRecentPlaylistId(pl.id);
                          navigate(`/playlists/${pl.id}`);
                        }
                      }}
                      className="group relative flex items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)]/90 p-2 pr-3 hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                    >
                      <PlaylistMosaic
                        covers={pl.covers || []}
                        alt={pl.name}
                        className="h-12 w-12 rounded-md shrink-0 shadow-sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                          {pl.name}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] truncate font-mono tabular-nums">
                          {pl.track_count} {pl.track_count === 1 ? 'track' : 'tracks'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePlayPlaylistById(pl.id, false);
                        }}
                        aria-label={`Play ${pl.name}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-contrast)] shadow-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[var(--accent-hover)] hover:scale-105 transition-all cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {loading ? (
              <div className="flex items-center justify-center py-16 text-[var(--text-secondary)] gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                <span className="text-sm">Loading tracks...</span>
              </div>
            ) : filteredTracks.length === 0 ? (
              <div className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] p-10 text-center space-y-3">
                {activeTab === 'offline' || offline ? (
                  <HardDriveDownload className="w-10 h-10 text-[var(--text-muted)] mx-auto" />
                ) : (
                  <Library className="w-10 h-10 text-[var(--text-muted)] mx-auto" />
                )}
                <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                  {searchQuery || artistFilter || albumFilter
                    ? 'No matching tracks found'
                    : activeTab === 'offline' || offline
                      ? 'No offline music downloaded yet'
                      : activeTab === 'liked'
                        ? 'No liked songs yet'
                        : 'Your music library is empty'}
                </h2>
                <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
                  {searchQuery || artistFilter || albumFilter
                    ? 'Try adjusting your search or clearing the active filter.'
                    : activeTab === 'offline' || offline
                      ? 'Tap the download button next to any track, or open a playlist and tap Download Playlist Offline to listen without an internet connection.'
                      : activeTab === 'liked'
                        ? 'Tap the heart icon next to any track to save it to your Liked Songs.'
                        : 'Search and download tracks with yt-dlp, or configure and scan your NAS mount path in Settings.'}
                </p>
                {!searchQuery &&
                  !artistFilter &&
                  !albumFilter &&
                  activeTab !== 'liked' &&
                  activeTab !== 'offline' &&
                  !offline && (
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      {(user?.can_download || user?.role === 'admin') && (
                        <button
                          type="button"
                          onClick={() => navigate('/')}
                          className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
                        >
                          <Search className="w-4 h-4" />
                          Explore Home & Download
                        </button>
                      )}
                      {user?.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => navigate('/settings')}
                          className="inline-flex items-center gap-2 rounded-full bg-[var(--bg-elevated)] px-5 py-2.5 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Settings className="w-4 h-4" />
                          Configure NAS Mount & Scan
                        </button>
                      )}
                    </div>
                  )}
              </div>
            ) : (
              <TrackTable
                tracks={filteredTracks}
                playlists={playlists}
                selectionMode={selectionMode}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelectTrack}
                onEnterSelectionMode={enterSelectionModeWithTrack}
                onArtistClick={handleArtistClick}
                onTrackDeleted={(trackId) => {
                  setTracks((prev) => prev.filter((t) => t.id !== trackId));
                  bumpLibraryRefresh();
                }}
                onLikeToggled={(trackId, liked) => {
                  setTracks((prev) => {
                    if (activeTab === 'liked' && !liked) {
                      return prev.filter((t) => t.id !== trackId);
                    }
                    return prev.map((t) => (t.id === trackId ? {...t, liked} : t));
                  });
                }}
              />
            )}
          </div>
          )}
        </div>
      )}

      {/* Sticky Floating Batch Action Bar */}
      {showFloatingBatchBar && (
        <div
          className={`fixed left-3 right-3 md:left-[264px] md:right-6 z-40 flex justify-center pointer-events-none ${
            currentTrack
              ? 'bottom-[calc(138px+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(70px+env(safe-area-inset-bottom,0px))]'
          } md:bottom-[104px]`}
        >
          <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3 w-full max-w-3xl rounded-xl bg-[var(--bg-mini-glass)] backdrop-blur-xl border border-[var(--border-strong)] px-3.5 sm:px-4 py-2.5 shadow-2xl">
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-xs sm:text-sm font-bold tabular-nums text-[var(--text-primary)]">
                {selectedIdArray.length} selected
              </span>
              <button
                type="button"
                onClick={exitSelectionMode}
                className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline-offset-2 hover:underline"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setBatchPlaylistOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Add to Playlist</span>
              </button>

              <button
                type="button"
                onClick={handleBatchAddToQueue}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
              >
                <ListPlus className="w-3.5 h-3.5" />
                <span>Add to Queue</span>
              </button>

              {canDeleteTracks && (
                <button
                  type="button"
                  onClick={() => {
                    setBatchDeleteError(null);
                    setBatchDeleteOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-red-600/90 px-3.5 py-2 text-xs font-bold text-white hover:bg-red-500 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Permanently</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <CreatePlaylistModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(pl) => {
          setPlaylists((prev) => [pl, ...prev]);
          bumpLibraryRefresh();
          navigate(`/playlists/${pl.id}`);
        }}
      />

      <RenamePlaylistModal
        playlist={renameTarget}
        onClose={() => setRenameTarget(null)}
        onRenamed={(renamedPlaylist, newName, visibility, sharedWith) => {
          setPlaylists((prev) =>
            prev.map((pl) =>
              pl.id === renamedPlaylist.id ? {...pl, name: newName, visibility, shared_with: sharedWith} : pl
            )
          );
          setActivePlaylist((prev) =>
            prev && prev.id === renamedPlaylist.id
              ? {...prev, name: newName, visibility, shared_with: sharedWith}
              : prev
          );
          bumpLibraryRefresh();
          flashToast('Playlist saved');
        }}
      />

      <AddToPlaylistModal
        open={batchPlaylistOpen}
        trackIds={selectedIdArray}
        playlists={playlists}
        onClose={() => setBatchPlaylistOpen(false)}
        onSuccess={(message, createdPlaylist) => {
          if (createdPlaylist) {
            setPlaylists((prev) => [createdPlaylist, ...prev]);
          }
          flashToast(message);
          exitSelectionMode();
          bumpLibraryRefresh();
        }}
      />

      <ConfirmDeleteModal
        open={batchDeleteOpen}
        count={selectedIdArray.length}
        singleTitle={
          selectedTracks.length === 1
            ? `${selectedTracks[0].title} — ${selectedTracks[0].artist}`
            : undefined
        }
        deleting={batchDeleting}
        error={batchDeleteError}
        onCancel={() => {
          if (!batchDeleting) {
            setBatchDeleteOpen(false);
            setBatchDeleteError(null);
          }
        }}
        onConfirm={() => void handleBatchConfirmDelete()}
      />

      <DuplicatesPanel
        open={duplicatesOpen}
        onClose={() => setDuplicatesOpen(false)}
        onDuplicateRemoved={({removeId, keepTrack, keepLiked}) => {
          setTracks((prev) =>
            prev
              .filter((t) => t.id !== removeId)
              .map((t) => (t.id === keepTrack.id ? {...t, liked: keepLiked} : t))
          );
          setSelectedIds((prev) => {
            if (!prev.has(removeId)) return prev;
            const next = new Set(prev);
            next.delete(removeId);
            return next;
          });
        }}
        onBulkDuplicatesRemoved={(replacements) => {
          if (replacements.length === 0) return;
          const removedSet = new Set(replacements.map((r) => r.removeId));
          const keepLikedMap = new Map<number, boolean>();
          for (const r of replacements) {
            keepLikedMap.set(r.keepId, r.keepLiked);
          }
          setTracks((prev) =>
            prev
              .filter((t) => !(typeof t.id === 'number' && removedSet.has(t.id)))
              .map((t) =>
                typeof t.id === 'number' && keepLikedMap.has(t.id)
                  ? {...t, liked: keepLikedMap.get(t.id)!}
                  : t
              )
          );
          setSelectedIds((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const id of removedSet) {
              if (next.delete(id)) changed = true;
            }
            return changed ? next : prev;
          });
        }}
      />
    </>
  );
};

