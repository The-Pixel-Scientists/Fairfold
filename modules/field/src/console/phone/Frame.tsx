// SPDX-License-Identifier: AGPL-3.0-or-later

import { AppShell, PageHeading } from '@pixel-scientists/ui';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import type { Connection } from './connection.ts';

function Signal({ connection }: { connection: Connection }) {
  const on = connection.kind === 'ready';
  return (
    <p className="inline-flex items-center gap-2 text-body text-ink">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="currentColor">
        {[3, 6, 9, 12].map((height, bar) => (
          <rect
            key={height}
            x={1 + bar * 3.75}
            y={14 - height}
            width="2.5"
            height={height}
            rx="0.75"
            opacity={on ? 1 : 0.25}
          />
        ))}
        {!on && <path d="M2 2l12 12" stroke="currentColor" strokeWidth="1.5" />}
      </svg>
      {on ? 'Connected' : connection.kind === 'checking' ? 'Connecting' : 'Not connected'}
    </p>
  );
}

/** The frame round each of the phone's screens: large controls, and whether it can reach the server. */
export function Frame({
  connection,
  actions,
  children,
}: {
  connection: Connection;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppShell
      productName="Fairfold"
      areaName="Field App"
      density="comfortable"
      actions={
        <>
          <Signal connection={connection} />
          {actions}
        </>
      }
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-stack">{children}</div>
    </AppShell>
  );
}

let moved = false;

/**
 * A screen's heading. The address does not change between most of the
 * phone's screens, so the heading takes focus itself when one replaces
 * another, and a screen reader hears where it is.
 */
export function ScreenHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (moved) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      heading.current?.focus({ preventScroll: true });
    }
    moved = true;
  }, []);
  return <PageHeading ref={heading}>{children}</PageHeading>;
}
