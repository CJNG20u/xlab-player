import {Loader2, MapPin, X} from 'lucide-react';
import React, {useState} from 'react';
import {apiFetch} from '../lib/api';
import {getBrowserRegion, type RadioCoords} from '../lib/radio';

interface RadioLocationCardProps {
  onPick: (coords: RadioCoords) => void;
  /** Present when a place is already set and the card can be put away. */
  onClose?: () => void;
}

export const RadioLocationCard: React.FC<RadioLocationCardProps> = ({
  onPick,
  onClose,
}) => {
  const [text, setText] = useState('');
  const [places, setPlaces] = useState<Array<RadioCoords> | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim().length < 2 || searching) return;
    setSearching(true);
    setError(null);
    try {
      const qs = new URLSearchParams({q: text.trim(), region: getBrowserRegion()});
      const res = await apiFetch<{places: Array<RadioCoords>}>(`/api/radio/places?${qs}`);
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
      aria-label="Your city"
      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4"
    >
      <div className="flex items-center gap-3">
        <MapPin className="h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          Type your city or ZIP code to hear stations around you.
        </p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-my-2 -mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
    </section>
  );
};
