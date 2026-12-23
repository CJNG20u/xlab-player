import {Loader2, LocateFixed, MapPin, X} from 'lucide-react';
import React, {useState} from 'react';
import {apiFetch} from '../lib/api';
import {getBrowserRegion, isIos, type LocationProblem, type RadioCoords} from '../lib/radio';

function explain(problem: LocationProblem | null): string {
  switch (problem) {
    case 'blocked':
      return isIos()
        ? 'Location is turned off for this app. On your iPhone, open Settings, Privacy & Security, Location Services, Safari Websites and choose While Using the App.'
        : window.matchMedia('(display-mode: standalone)').matches
          ? 'Location is turned off for this app. Hold the app icon on your home screen, tap App info, then Permissions, and allow Location. Also check that location is on for your phone and for Chrome.'
          : 'Location is turned off for this app. In Chrome, tap the icon left of the address, then Permissions, and allow Location. Also check that location is on for Chrome in your phone settings.';
    case 'site':
      return 'The server hosting this app does not allow location, so your phone was never asked. Type your city instead.';
    case 'wrapper':
      return 'This version of the app cannot ask for location. Type your city instead.';
    case 'insecure':
      return 'Location only works over HTTPS. Type your city instead.';
    case 'unavailable':
      return 'Your device could not find its location. Try again or type your city.';
    default:
      return 'Share your location or type your city to hear stations around you.';
  }
}

interface RadioLocationCardProps {
  problem: LocationProblem | null;
  asking: boolean;
  onUseDevice: () => void;
  onPick: (coords: RadioCoords) => void;
  /** Present when a place is already set and the card can be put away. */
  onClose?: () => void;
}

export const RadioLocationCard: React.FC<RadioLocationCardProps> = ({
  problem,
  asking,
  onUseDevice,
  onPick,
  onClose,
}) => {
  const [text, setText] = useState('');
  const [places, setPlaces] = useState<Array<Required<RadioCoords>> | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canAsk = problem !== 'site' && problem !== 'wrapper' && problem !== 'insecure';

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 2 || searching) return;
    setSearching(true);
    setError(null);
    try {
      const qs = new URLSearchParams({q: text.trim(), region: getBrowserRegion()});
      const res = await apiFetch<{places: Array<Required<RadioCoords>>}>(`/api/radio/places?${qs}`);
      setPlaces(res.places);
    } catch (err) {
      setPlaces(null);
      setError(err instanceof Error ? err.message : 'Could not search for places');
    } finally {
      setSearching(false);
    }
  };

  return (
    <section
      aria-label="Your location"
      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4"
    >
      <div className="flex items-start gap-3">
        <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {explain(problem)}
        </p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1.5 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <form onSubmit={(e) => void search(e)} className="flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="City or ZIP code"
          aria-label="City or ZIP code"
          autoComplete="postal-code"
          enterKeyHint="search"
          className="h-11 min-w-0 flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-base text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={text.trim().length < 2 || searching}
          className="flex h-11 w-20 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-sm font-bold text-[var(--accent-contrast)] disabled:opacity-50"
        >
          {searching ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Searching" /> : 'Find'}
        </button>
      </form>

      {error && <p className="text-[13px] text-[var(--danger-text)]">{error}</p>}
      {places && places.length === 0 && (
        <p className="text-[13px] text-[var(--text-secondary)]">No place found. Check the spelling.</p>
      )}
      {places && places.length > 0 && (
        <div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {places.map((p) => (
              <li key={p.label}>
                <button
                  type="button"
                  onClick={() => onPick(p)}
                  className="min-h-11 w-full cursor-pointer py-2.5 text-left text-sm font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                >
                  {p.label}
                </button>
              </li>
            ))}
          </ul>
          <a
            href="https://open-meteo.com/"
            target="_blank"
            rel="noreferrer"
            className="text-[11px] text-[var(--text-secondary)] underline"
          >
            Place search by Open-Meteo.com
          </a>
        </div>
      )}

      {canAsk && (
        <button
          type="button"
          disabled={asking}
          onClick={onUseDevice}
          className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--border-strong)] text-sm font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60"
        >
          {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />}
          {asking ? 'Finding you...' : 'Use my location'}
        </button>
      )}
    </section>
  );
};
