import {Check, Copy, Key, Music2} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {apiFetch} from '../lib/api';

interface SubsonicStatus {
  enabled: boolean;
  username: string;
}

/** Lets a user create an app password for Subsonic clients (Symfonium, Home Assistant, ...). */
export const SubsonicAccessCard: React.FC = () => {
  const [status, setStatus] = useState<SubsonicStatus | null>(null);
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await apiFetch<SubsonicStatus>('/api/auth/subsonic'));
    } catch {
      setError('Could not load Subsonic status');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const generate = async () => {
    if (
      status?.enabled &&
      !window.confirm('Create a new app password? Apps using the old one will be signed out.')
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{password: string; username: string}>('/api/auth/subsonic/password', {
        method: 'POST',
      });
      setNewPassword(res.password);
      setStatus({enabled: true, username: res.username});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create app password');
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!window.confirm('Turn off Subsonic access? Apps using it will stop working.')) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/auth/subsonic', {method: 'DELETE'});
      setNewPassword(null);
      setStatus((prev) => (prev ? {...prev, enabled: false} : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not turn off Subsonic access');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
    } catch {
      // clipboard may be unavailable on plain http; the value is selectable instead
    }
  };

  const serverUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const renderRow = (label: string, value: string) => (
    <div key={label} className="flex items-center justify-between gap-2 rounded-md bg-[var(--bg-input)] px-3 py-2 text-xs">
      <span className="text-[var(--text-secondary)] shrink-0">{label}</span>
      <span className="font-mono text-[var(--text-primary)] truncate select-all">{value}</span>
      <button
        type="button"
        onClick={() => void copy(label, value)}
        className="shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        aria-label={`Copy ${label}`}
      >
        {copied === label ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );

  return (
    <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] p-5 space-y-3 lg:col-span-2">
      <div className="flex items-center gap-2">
        <Music2 className="w-4 h-4 text-[var(--accent)]" />
        <h3 className="text-sm font-bold text-[var(--text-primary)]">Subsonic API (Symfonium, Home Assistant, etc.)</h3>
      </div>
      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
        Use xlabplayer from any Subsonic-compatible app. You see the same songs and playlists you see here. Apps
        sign in with a separate app password, so your normal password is never shared.
      </p>

      {status && (
        <div className="space-y-2">
          {renderRow('Server', serverUrl)}
          {renderRow('Username', status.username)}
          {newPassword ? (
            <>
              {renderRow('App password', newPassword)}
              <p className="text-xs text-[var(--accent)]">
                Copy it now. It is only shown once; create a new one if you lose it.
              </p>
            </>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              {status.enabled
                ? 'Subsonic access is on. The app password is hidden for safety.'
                : 'Subsonic access is off. Create an app password to turn it on.'}
            </p>
          )}
        </div>
      )}

      {error && <p className="text-xs text-[var(--danger-text)]">{error}</p>}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          onClick={() => void generate()}
          disabled={busy || !status}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--btn-contrast-bg)] px-4 py-2 text-xs font-bold text-[var(--btn-contrast-text)] hover:opacity-90 disabled:opacity-50"
        >
          <Key className="w-3.5 h-3.5" />
          {status?.enabled ? 'Create new app password' : 'Create app password'}
        </button>
        {status?.enabled && (
          <button
            type="button"
            onClick={() => void disable()}
            disabled={busy}
            className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--danger-text)] disabled:opacity-50"
          >
            Turn off
          </button>
        )}
      </div>
    </div>
  );
};
