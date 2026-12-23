import {
  ArrowUpDown,
  ChevronDown,
  Clock3,
  Globe2,
  LayoutGrid,
  Loader2,
  MapPin,
  Pause,
  Play,
  RadioTower,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RadioFavoriteButton} from '../components/RadioFavoriteButton';
import {RadioLocationCard} from '../components/RadioLocationCard';
import {useAuth} from '../context/AuthContext';
import {usePlayer} from '../context/PlayerContext';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {apiFetch} from '../lib/api';
import {
  formatStationDistance,
  getBrowserRegion,
  getCountryName,
  getRadioStationId,
  getSavedCoords,
  getStationLogoUrl,
  getStationPlace,
  loadRadioSaved,
  locate,
  LocationError,
  saveCoords,
  stationToTrack,
  useRadioSaved,
  type LocationProblem,
  type RadioBrowseResponse,
  type RadioCoords,
  type RadioSort,
  type RadioStation,
} from '../lib/radio';
import {useScrollReady} from '../lib/scrollHistory';

type View = 'browse' | 'favorites' | 'recents';

const GENRES: Array<{label: string; tag: string}> = [
  {label: 'Pop', tag: 'pop'},
  {label: 'Regional Mexican', tag: 'mexican'},
  {label: 'Banda', tag: 'banda'},
  {label: 'Latin', tag: 'latin'},
  {label: 'Reggaeton', tag: 'reggaeton'},
  {label: 'Hip hop', tag: 'hip hop'},
  {label: 'R&B', tag: 'r&b'},
  {label: 'Rock', tag: 'rock'},
  {label: 'Country', tag: 'country'},
  {label: '80s', tag: '80s'},
  {label: '90s', tag: '90s'},
  {label: 'Oldies', tag: 'oldies'},
  {label: 'Dance', tag: 'dance'},
  {label: 'Jazz', tag: 'jazz'},
  {label: 'Classical', tag: 'classical'},
  {label: 'Christian', tag: 'christian'},
  {label: 'News', tag: 'news'},
  {label: 'Talk', tag: 'talk'},
  {label: 'Sports', tag: 'sports'},
];

interface PageState {
  view: View;
  query: string;
  /** near, all, or a country code */
  where: string;
  sort: RadioSort;
  tag: string;
  genresOpen: boolean;
}

// Survives switching tabs, not reloads
let remembered: PageState = {
  view: 'browse',
  query: '',
  where: 'near',
  sort: 'recommended',
  tag: '',
  genresOpen: false,
};
let rememberedResult: {key: string; result: RadioBrowseResponse} | null = null;
let countriesCache: Array<{code: string; name: string}> | null = null;

const StationLogo: React.FC<{station: RadioStation}> = ({station}) => {
  const [failed, setFailed] = useState(false);
  const src = getStationLogoUrl(station);
  return (
    <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--bg-elevated)] text-[var(--text-muted)]">
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <RadioTower className="h-6 w-6" aria-hidden="true" />
      )}
    </div>
  );
};

const Chip: React.FC<{children: React.ReactNode; accent?: boolean}> = ({children, accent}) => (
  <span
    className={`max-w-[9rem] truncate rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4 ${
      accent
        ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
    }`}
  >
    {children}
  </span>
);

interface StationCardProps {
  station: RadioStation;
  isCurrent: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  onPlay: () => void;
}

const StationCard: React.FC<StationCardProps> = ({
  station,
  isCurrent,
  isPlaying,
  isBuffering,
  onPlay,
}) => {
  const place = getStationPlace(station);
  return (
    <li
      className={`flex min-w-0 items-center gap-1 rounded-xl border pr-2 transition-colors ${
        isCurrent
          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]'
      }`}
    >
      <button
        type="button"
        onClick={onPlay}
        aria-label={`${isCurrent && isPlaying ? 'Pause' : 'Play'} ${station.name}, ${place}`}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-xl p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <div className="relative">
          <StationLogo station={station} />
          {isCurrent && (
            <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/55 text-white">
              {isBuffering ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </span>
          )}
        </div>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
            {station.name}
          </span>
          <span className="block truncate text-[13px] leading-snug text-[var(--text-secondary)]">
            {place}
          </span>
          <span className="mt-1.5 flex max-h-6 flex-wrap gap-1.5 overflow-hidden">
            {station.distanceKm !== undefined && (
              <Chip accent>{formatStationDistance(station.distanceKm)}</Chip>
            )}
            {station.tags.slice(0, 3).map((t) => (
              <Chip key={t}>{t}</Chip>
            ))}
            {station.bitrate > 0 && <Chip>{station.bitrate} kbps</Chip>}
          </span>
        </span>
      </button>
      <RadioFavoriteButton
        stationId={station.id}
        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
      />
    </li>
  );
};

interface PickerProps {
  id: string;
  label: string;
  icon: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}

const Picker: React.FC<PickerProps> = ({id, label, icon, value, onChange, children}) => (
  <label
    htmlFor={id}
    className="relative flex h-12 min-w-0 items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] pl-3.5 text-[var(--text-secondary)] transition-colors focus-within:border-[var(--accent)] hover:border-[var(--border-strong)]"
  >
    <span className="shrink-0">{icon}</span>
    <span className="sr-only">{label}</span>
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-full w-full min-w-0 cursor-pointer appearance-none truncate bg-transparent pr-9 text-sm font-semibold text-[var(--text-primary)] focus:outline-none [&>optgroup]:bg-[var(--bg-secondary)] [&>option]:bg-[var(--bg-secondary)]"
    >
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4" aria-hidden="true" />
  </label>
);

export const RadioPage: React.FC = () => {
  const {isOfflineMode} = useAuth();
  const isOnline = useOnlineStatus();
  const offline = !isOnline || isOfflineMode;
  const {currentTrack, isPlaying, isBuffering, playTrack, togglePlay} = usePlayer();
  const {favorites, recents, loaded: savedLoaded} = useRadioSaved();

  const [state, setState] = useState<PageState>(remembered);
  const update = useCallback((patch: Partial<PageState>) => {
    setState((prev) => (remembered = {...prev, ...patch}));
  }, []);
  const {view, query, where, sort, tag, genresOpen} = state;

  const [debouncedQuery, setDebouncedQuery] = useState(query.trim());
  const [coords, setCoords] = useState<RadioCoords | null>(getSavedCoords);
  const [asking, setAsking] = useState(false);
  const [locationProblem, setLocationProblem] = useState<LocationProblem | null>(null);
  const [changingPlace, setChangingPlace] = useState(false);
  const [result, setResult] = useState<RadioBrowseResponse | null>(rememberedResult?.result ?? null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [countries, setCountries] = useState(countriesCache ?? []);
  const requestRef = useRef(0);

  useScrollReady(view !== 'browse' || result !== null || error !== null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const refreshPosition = useCallback(async (tapped = false) => {
    setAsking(true);
    try {
      const next = await locate();
      saveCoords(next);
      setLocationProblem(null);
      setChangingPlace(false);
      // Small moves do not change what is local, so the list stays put
      setCoords((prev) =>
        prev && !prev.label && Math.abs(prev.lat - next.lat) < 0.1 && Math.abs(prev.lon - next.lon) < 0.1
          ? prev
          : next
      );
    } catch (err) {
      const problem = err instanceof LocationError ? err.problem : 'unavailable';
      setLocationProblem(problem);
      // Permission was taken away: forget the device's old position, but keep a chosen place
      if (!tapped && problem === 'blocked') {
        saveCoords(null);
        setCoords(null);
      }
    } finally {
      setAsking(false);
    }
  }, []);

  useEffect(() => {
    if (offline) return;
    // A place the listener chose stays until they change it
    if (!getSavedCoords()?.label) void refreshPosition();
    void loadRadioSaved().catch(() => {});
    if (!countriesCache) {
      void apiFetch<{countries: Array<{code: string}>}>('/api/radio/countries')
        .then((res) => {
          countriesCache = res.countries
            .map(({code}) => ({code, name: getCountryName(code)}))
            .sort((a, b) => a.name.localeCompare(b.name));
          setCountries(countriesCache);
        })
        .catch(() => {});
    }
  }, [offline, refreshPosition]);

  const requestParams = useMemo(() => {
    const qs = new URLSearchParams({sort, region: getBrowserRegion()});
    if (debouncedQuery) qs.set('q', debouncedQuery);
    if (tag) qs.set('tag', tag);
    if (where === 'near') qs.set('near', '1');
    else if (where !== 'all') qs.set('country', where);
    if (coords) {
      qs.set('lat', String(coords.lat));
      qs.set('lon', String(coords.lon));
    }
    return qs.toString();
  }, [coords, debouncedQuery, sort, tag, where]);

  useEffect(() => {
    if (offline) return;
    if (rememberedResult?.key === requestParams && retryTick === 0) {
      setResult(rememberedResult.result);
      return;
    }
    const reqId = ++requestRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    apiFetch<RadioBrowseResponse>(`/api/radio/stations?${requestParams}`, {signal: controller.signal})
      .then((res) => {
        if (requestRef.current !== reqId) return;
        rememberedResult = {key: requestParams, result: res};
        setResult(res);
      })
      .catch((err: unknown) => {
        if (requestRef.current !== reqId || controller.signal.aborted) return;
        setResult(null);
        setError(err instanceof Error ? err.message : 'Could not load stations');
      })
      .finally(() => {
        if (requestRef.current === reqId) setLoading(false);
      });
    return () => controller.abort();
  }, [offline, requestParams, retryTick]);

  const loadMore = async () => {
    if (!result?.hasMore || loadingMore) return;
    const reqId = requestRef.current;
    setLoadingMore(true);
    try {
      const res = await apiFetch<RadioBrowseResponse>(
        `/api/radio/stations?${requestParams}&offset=${result.nextOffset}`
      );
      if (requestRef.current !== reqId) return;
      const known = new Set(result.stations.map((s) => s.id));
      const merged = {...res, stations: [...result.stations, ...res.stations.filter((s) => !known.has(s.id))]};
      rememberedResult = {key: requestParams, result: merged};
      setResult(merged);
    } catch (err) {
      window.dispatchEvent(
        new CustomEvent('xlab:toast', {
          detail: err instanceof Error ? err.message : 'Could not load more stations',
        })
      );
    } finally {
      if (requestRef.current === reqId) setLoadingMore(false);
    }
  };

  const stations = view === 'favorites' ? favorites : view === 'recents' ? recents : (result?.stations ?? []);
  const currentStationId = getRadioStationId(currentTrack);

  const handlePlay = (station: RadioStation) => {
    if (currentStationId === station.id) {
      togglePlay();
      return;
    }
    // The visible list becomes the queue, so next and previous change stations
    playTrack(stationToTrack(station), stations.map(stationToTrack));
  };

  const heading =
    view === 'favorites'
      ? 'Favorite stations'
      : view === 'recents'
        ? 'Recently played'
        : debouncedQuery
          ? `Results for “${debouncedQuery}”`
          : result?.basis === 'near'
            ? coords?.label
              ? `Near ${coords.label.split(',')[0]}`
              : 'Near you'
            : where === 'all'
              ? 'Around the world'
              : result?.country
                ? `${sort === 'name' ? 'Stations' : 'Popular'} in ${getCountryName(result.country)}`
                : 'Stations';

  const nearView = view === 'browse' && where === 'near' && !debouncedQuery;
  // While the browser's own question is on screen, the card stays out of the way
  const showLocationCard =
    nearView && (changingPlace || (!coords && (locationProblem !== null || !asking)));

  if (offline) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-8 text-center">
        <RadioTower className="mb-4 h-10 w-10 text-[var(--text-muted)]" aria-hidden="true" />
        <h1 className="font-display text-xl font-bold text-[var(--text-primary)]">Radio needs a connection</h1>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          Your downloaded music still plays from the Library.
        </p>
      </div>
    );
  }

  const tabs: Array<{id: View; label: string; Icon: typeof Star}> = [
    {id: 'browse', label: 'Browse stations', Icon: LayoutGrid},
    {id: 'favorites', label: 'Favorite stations', Icon: Star},
    {id: 'recents', label: 'Recently played stations', Icon: Clock3},
  ];
  const tabClass = (active: boolean) =>
    `flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border transition-colors ${
      active
        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <div className="mx-auto w-full max-w-[1500px] space-y-5 px-4 pt-5 sm:px-6 md:pt-8 lg:px-8">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-3xl">
        Radio
      </h1>

      <div className="space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => update({query: e.target.value, view: 'browse'})}
            placeholder="Search stations"
            aria-label="Search stations"
            autoComplete="off"
            enterKeyHint="search"
            className="h-12 w-full rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-12 pr-12 text-base text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => update({query: ''})}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Picker
            id="radio-where"
            label="Where"
            icon={where === 'near' ? <MapPin className="h-4 w-4" /> : <Globe2 className="h-4 w-4" />}
            value={where}
            onChange={(value) => {
              update({where: value, view: 'browse'});
              if (value === 'near' && !coords) void refreshPosition(true);
            }}
          >
            <option value="near">Near me</option>
            <option value="all">All countries</option>
            {countries.length > 0 && (
              <optgroup label="Countries">
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            )}
          </Picker>
          <Picker
            id="radio-sort"
            label="Sort"
            icon={<ArrowUpDown className="h-4 w-4" />}
            value={sort}
            onChange={(value) => update({sort: value as RadioSort, view: 'browse'})}
          >
            <option value="recommended">Recommended</option>
            <option value="popular">Most played</option>
            <option value="votes">Top rated</option>
            <option value="name">Name</option>
          </Picker>
        </div>

        <div className="flex gap-3">
          {tabs.map(({id, label, Icon}) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              aria-label={label}
              title={label}
              onClick={() => update({view: id})}
              className={tabClass(view === id)}
            >
              <Icon className="h-5 w-5" />
            </button>
          ))}
          <button
            type="button"
            aria-expanded={genresOpen}
            aria-controls="radio-genres"
            aria-label="Genres"
            title="Genres"
            onClick={() => update({genresOpen: !genresOpen, view: 'browse'})}
            className={tabClass(genresOpen || Boolean(tag))}
          >
            <SlidersHorizontal className="h-5 w-5" />
          </button>
        </div>

        {genresOpen && (
          <div id="radio-genres" className="flex flex-wrap gap-2">
            {GENRES.map((g) => (
              <button
                key={g.tag}
                type="button"
                aria-pressed={tag === g.tag}
                onClick={() => update({tag: tag === g.tag ? '' : g.tag, view: 'browse'})}
                className={`h-9 cursor-pointer rounded-full border px-3.5 text-[13px] font-medium transition-colors ${
                  tag === g.tag
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {showLocationCard && (
        <RadioLocationCard
          problem={locationProblem}
          asking={asking}
          onUseDevice={() => void refreshPosition(true)}
          onPick={(place) => {
            saveCoords(place);
            setCoords(place);
            setLocationProblem(null);
            setChangingPlace(false);
          }}
          onClose={coords ? () => setChangingPlace(false) : undefined}
        />
      )}

      <section aria-label={heading} className="space-y-3">
        <h2 className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
          {heading}
          {view === 'browse' && loading && result && (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" aria-label="Loading" />
          )}
          {nearView && coords && !changingPlace && (
            <button
              type="button"
              onClick={() => {
                setLocationProblem(null);
                setChangingPlace(true);
              }}
              className="ml-auto h-9 shrink-0 cursor-pointer rounded-full px-3 font-sans text-[13px] font-semibold tracking-normal text-[var(--accent)] hover:underline"
            >
              Change
            </button>
          )}
        </h2>

        {view === 'browse' && error ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-6 py-10 text-center">
            <p className="text-sm text-[var(--text-secondary)]">{error}</p>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="mt-4 h-10 cursor-pointer rounded-full bg-[var(--accent)] px-5 text-sm font-bold text-[var(--accent-contrast)]"
            >
              Try again
            </button>
          </div>
        ) : (view === 'browse' ? !result : !savedLoaded) ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Loading stations">
            {Array.from({length: 6}, (_, i) => (
              <div key={i} className="h-[88px] animate-pulse rounded-xl bg-[var(--bg-secondary)]" />
            ))}
          </div>
        ) : stations.length === 0 ? (
          <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-6 py-10 text-center text-sm text-[var(--text-secondary)]">
            {view === 'favorites'
              ? 'Tap the star on a station to keep it here.'
              : view === 'recents'
                ? 'Stations you play show up here.'
                : 'No stations found. Try another search, genre or country.'}
          </p>
        ) : (
          <ul
            className={`grid grid-cols-1 gap-3 transition-opacity lg:grid-cols-2 2xl:grid-cols-3 ${
              view === 'browse' && loading ? 'opacity-60' : ''
            }`}
          >
            {stations.map((station) => (
              <StationCard
                key={station.id}
                station={station}
                isCurrent={currentStationId === station.id}
                isPlaying={isPlaying}
                isBuffering={isBuffering}
                onPlay={() => handlePlay(station)}
              />
            ))}
          </ul>
        )}

        {view === 'browse' && !error && result?.hasMore && stations.length > 0 && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={loadingMore || loading}
              onClick={() => void loadMore()}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-full border border-[var(--border-strong)] px-6 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] disabled:opacity-60"
            >
              {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
              Show more
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
