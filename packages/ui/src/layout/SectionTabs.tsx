// SPDX-License-Identifier: AGPL-3.0-or-later

import { cx } from '../cx.ts';
import { tabLook, tabRowLook } from '../data/tab-look.ts';
import { Link, useLocation } from '../router/index.ts';

export interface SectionTab {
  /** The section's own page, such as `/funds/budgets`. It may carry the filters the page opens with. */
  to: string;
  /** A word or two, such as "Budgets". */
  label: string;
}

export interface SectionTabsProps {
  /** Names the set, such as "Fund Accounting sections". */
  label: string;
  /** Only the sections this person may open, the tool's landing page first. */
  sections: readonly SectionTab[];
  /**
   * The `to` of the open section, for a tool whose pages share one path and
   * differ in their search string. Left out, the open one is found by its path.
   */
  current?: string;
}

/**
 * The way between a tool's own pages: links that look like Tabs, with the
 * open page underlined and bolder. Put it in the PageHeader of each page it
 * links to, under the title, and leave it off a record's page, where the
 * breadcrumbs lead back. The buttons beside the title are for actions. To
 * switch between panels of one page, use Tabs.
 */
export function SectionTabs({ label, sections, current }: SectionTabsProps) {
  const { pathname } = useLocation();
  // A section stays open whatever its list is filtered by, so the filters it opens with are left out.
  const open = (to: string) =>
    current === undefined ? to.replace(/[?#].*$/, '') === pathname : to === current;
  // One section goes nowhere.
  if (sections.length < 2) return null;
  return (
    <nav aria-label={label} className="print:hidden">
      <ul className={tabRowLook}>
        {sections.map(({ to, label: name }) => (
          <li key={to} className="flex">
            <Link
              to={to}
              aria-current={open(to) ? 'page' : undefined}
              className={cx(
                tabLook,
                'no-underline aria-[current=page]:font-semibold aria-[current=page]:text-ink',
                'aria-[current=page]:after:bg-accent aria-[current=page]:after:forced-mark',
              )}
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
