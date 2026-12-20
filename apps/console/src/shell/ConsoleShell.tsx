// SPDX-License-Identifier: AGPL-3.0-or-later

import { AppShell, Link } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { productName } from '../product.ts';
import { AccountControls, FunderMark } from './AccountControls.tsx';
import { GlobalSearch } from './search/GlobalSearch.tsx';
import { navLinkClassName } from './navLink.ts';
import { groupedItems } from './navigation.ts';
import type { NavigationGroup } from './navigation.ts';

/**
 * The menu, in the funder's sections. Each section is a list named by its
 * heading, so a screen reader announces the name on entering it. On a narrow screen each
 * section's links wrap on one row under its name.
 */
function Navigation({ groups }: { groups: readonly NavigationGroup[] }) {
  return (
    <div className="flex flex-col gap-3 md:gap-5">
      <ul className="flex flex-wrap gap-1 md:flex-col">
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
            <ul aria-labelledby={id} className="flex flex-wrap gap-1 md:flex-col">
              {group.items.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} section className={navLinkClassName}>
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

/** The frame around the console's pages for a signed-in member of the funder. */
export function ConsoleShell({ session, children }: { session: SessionData; children: ReactNode }) {
  const groups = groupedItems(session);
  return (
    <AppShell
      productName={productName}
      homeHref="/"
      areaName="Staff console"
      navigation={groups.length > 0 ? <Navigation groups={groups} /> : undefined}
      actions={
        <>
          <FunderMark session={session} />
          <GlobalSearch session={session} />
        </>
      }
      account={<AccountControls session={session} />}
    >
      {children}
    </AppShell>
  );
}
