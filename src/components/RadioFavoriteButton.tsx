import {Star} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {loadRadioSaved, showRadioToast, toggleRadioFavorite, useRadioSaved} from '../lib/radio';

interface RadioFavoriteButtonProps {
  stationId: string;
  className: string;
  /** Wraps the icon, for players that put their buttons in a round glass shell. */
  innerClassName?: string;
  iconClassName?: string;
}

export const RadioFavoriteButton: React.FC<RadioFavoriteButtonProps> = ({
  stationId,
  className,
  innerClassName,
  iconClassName = 'w-5 h-5',
}) => {
  const {favorites, loaded} = useRadioSaved();
  const [busy, setBusy] = useState(false);
  const isFavorite = favorites.some((s) => s.id === stationId);

  useEffect(() => {
    if (!loaded) void loadRadioSaved().catch(() => {});
  }, [loaded]);

  const icon = (
    <Star className={`${iconClassName} ${isFavorite ? 'fill-current text-[var(--accent)]' : ''}`} />
  );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        toggleRadioFavorite(stationId)
          .then((added) => showRadioToast(added ? 'Added to favorite stations' : 'Removed from favorite stations'))
          .catch((err: unknown) =>
            showRadioToast(err instanceof Error ? err.message : 'Could not update favorites')
          )
          .finally(() => setBusy(false));
      }}
      className={className}
      aria-pressed={isFavorite}
      aria-label={isFavorite ? 'Remove from favorite stations' : 'Add to favorite stations'}
      title={isFavorite ? 'Remove from favorite stations' : 'Add to favorite stations'}
    >
      {innerClassName ? <span className={innerClassName}>{icon}</span> : icon}
    </button>
  );
};
