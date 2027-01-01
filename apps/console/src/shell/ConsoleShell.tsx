// SPDX-License-Identifier: AGPL-3.0-or-later

import { AppShell, Link, cx } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { productName } from '../product.ts';
import { AccountControls, FunderMark } from './AccountControls.tsx';
import { findable } from './search/addresses.ts';
import { GlobalSearch } from './search/GlobalSearch.tsx';
import { navLinkClassName } from './navLink.ts';
import { Version } from './Version.tsx';
import { groupedItems } from './navigation.ts';
import type { NavigationGroup } from './navigation.ts';

/**
 * The menu, in the funder's sections. Each section is a list named by its
 * heading, so a screen reader announces the name on entering it. On every
 * width it is a plain list, one link to a line.
 */
function Navigation({ groups }: { groups: readonly NavigationGroup[] }) {
  return (
    <div className="flex flex-col gap-3 md:gap-5">
      <ul className="flex flex-col gap-1">
        <li>
          <Link to="/" section={false} className={navLinkClassName}>
            Home
          </Link>
        </li>
      </ul>
      {groups.map((group) => {
        const id = `nav-section-${group.key}`;
        return (
          <div key={group.key} className="flex flex-col gap-1">
            <p id={id} className="px-3 text-xs font-semibold tracking-wide text-muted uppercase">
              {group.name}
            </p>
            <ul aria-labelledby={id} className="flex flex-col gap-1">
              {group.items.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} section={item.section} className={navLinkClassName}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Search in the header. From a small tablet up the box is always there and
 * narrows before the header wraps. On a phone it opens from a button onto a
 * row of its own, with the cursor in it, so the header stays one row until
 * someone wants to search.
 */
function HeaderSearch({ session }: { session: SessionData }) {
  const [open, setOpen] = useState(false);
  const boxId = useId();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.querySelector('input')?.focus();
  }, [open]);
  if (findable(session).length === 0) return null;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={boxId}
        onClick={() => {
          setOpen((now) => !now);
        }}
        className="inline-flex min-h-control min-w-control items-center justify-center rounded-md border border-edge bg-surface px-3 text-ink shadow-(--shadow-raised) hover:border-ink hover:bg-sunken sm:hidden"
      >
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none">
          <circle cx="7" cy="7" r="4.25" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M10.25 10.25L13.5 13.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <span className="sr-only">{open ? 'Close search' : 'Open search'}</span>
      </button>
      <div
        id={boxId}
        ref={box}
        className={cx('min-w-0 max-sm:order-last max-sm:basis-full', !open && 'max-sm:hidden')}
      >
        <GlobalSearch session={session} />
      </div>
    </>
  );
}

/** The frame around the console's pages for a signed-in member of the funder. */
export function ConsoleShell({ session, children }: { session: SessionData; children: ReactNode }) {
  const groups = groupedItems(session);
  return (
    <AppShell
      productName={productName}
      homeHref="/"
      areaName="Staff console"
      compactProduct
      navigation={groups.length > 0 ? <Navigation groups={groups} /> : undefined}
      actions={
        <>
          <FunderMark session={session} />
          <HeaderSearch session={session} />
        </>
      }
      account={<AccountControls session={session} />}
      about={<Version />}
    >
      {children}
    </AppShell>
  );
}
