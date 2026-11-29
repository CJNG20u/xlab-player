import React from 'react';
import type {User} from '../types';

function formatAgo(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Small status under a username: online/playing/offline plus the last sign-in date. */
export const UserPresenceLine: React.FC<{u: User; isSelf: boolean}> = ({u, isSelf}) => {
  const presence = u.presence;
  // The admin looking at this page is online by definition (their own heartbeat may not have landed yet).
  const online = isSelf || Boolean(presence?.online);
  const lastActive = u.last_seen_at ?? presence?.lastSeenAt ?? null;

  let status: string;
  if (presence?.playing) {
    const song = [presence.artist, presence.title].filter(Boolean).join(' – ');
    status = `Online · playing ${song}`;
  } else if (online) {
    status = 'Online';
  } else {
    status = lastActive ? `Offline · last active ${formatAgo(lastActive)}` : 'Offline';
  }

  return (
    <div className="mt-0.5 space-y-0.5 text-xs font-normal">
      <div
        className={`flex items-center gap-1.5 ${
          online ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
            online ? 'bg-[var(--accent)]' : 'bg-[var(--text-muted)]'
          }`}
        />
        <span className="truncate max-w-[16rem]" title={status}>
          {status}
        </span>
      </div>
      <div className="text-[var(--text-muted)]">
        Last sign-in: {u.last_login_at ? formatDate(u.last_login_at) : 'not recorded yet'}
      </div>
    </div>
  );
};
