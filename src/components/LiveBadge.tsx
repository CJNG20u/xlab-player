import React from 'react';

/** Takes the place of the seek bar and times while a live station plays. */
export const LiveBadge: React.FC = () => (
  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--np-quality-border)] bg-[var(--np-quality-bg)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide leading-tight text-[var(--text-primary)]">
    <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
    Live
  </span>
);
