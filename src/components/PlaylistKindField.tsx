import {Cloud, HardDrive} from 'lucide-react';
import React from 'react';

export type PlaylistKind = 'virtual' | 'local';

interface PlaylistKindFieldProps {
  value: PlaylistKind;
  onChange: (value: PlaylistKind) => void;
  disabled?: boolean;
  idPrefix: string;
}

const OPTIONS: Array<{value: PlaylistKind; label: string; hint: string; Icon: typeof Cloud}> = [
  {value: 'virtual', label: 'Virtual', hint: 'Streams songs, nothing is downloaded', Icon: Cloud},
  {value: 'local', label: 'Local', hint: 'Downloads songs to the server', Icon: HardDrive},
];

export const PlaylistKindField: React.FC<PlaylistKindFieldProps> = ({
  value,
  onChange,
  disabled,
  idPrefix,
}) => (
  <fieldset className="space-y-2" disabled={disabled}>
    <legend className="block text-sm font-medium text-[var(--text-secondary)] mb-1.5">
      Playlist type
    </legend>
    <div className="grid grid-cols-2 gap-2">
      {OPTIONS.map(({value: optionValue, label, hint, Icon}) => {
        const selected = value === optionValue;
        return (
          <label
            key={optionValue}
            htmlFor={`${idPrefix}-${optionValue}`}
            className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--focus-ring)] ${
              selected
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
            } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
          >
            <input
              id={`${idPrefix}-${optionValue}`}
              type="radio"
              name={`${idPrefix}-kind`}
              value={optionValue}
              checked={selected}
              onChange={() => onChange(optionValue)}
              className="sr-only"
            />
            <Icon
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                selected ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
              }`}
              aria-hidden="true"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-[var(--text-primary)]">{label}</span>
              <span className="block text-xs text-[var(--text-secondary)] leading-snug">{hint}</span>
            </span>
          </label>
        );
      })}
    </div>
  </fieldset>
);
