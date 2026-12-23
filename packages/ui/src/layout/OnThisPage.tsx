// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface Section {
  readonly id: string;
  readonly title: string;
}

/** Fewer sections than this are quicker to scroll past than to choose between. */
const WORTH_A_LIST = 5;

/** The page's titled sections now, in order: every Panel with an h2. */
function sectionsIn(page: HTMLElement): Section[] {
  return [...page.querySelectorAll('section[aria-labelledby] h2[id]')].flatMap((heading) => {
    const title = heading.textContent.trim();
    return title === '' ? [] : [{ id: heading.id, title }];
  });
}

const same = (a: readonly Section[], b: readonly Section[]) =>
  a.length === b.length &&
  a.every(({ id, title }, at) => id === b[at]?.id && title === b[at].title);

/**
 * Links to each section of a long record page, above the sections (#420).
 * It reads them from the page itself, because other tools add sections that
 * show only when they have something to say. Following a link moves focus to
 * the section's heading, so the keyboard carries on from there.
 */
export function OnThisPage({ children }: { children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);
  const [sections, setSections] = useState<readonly Section[]>([]);
  useEffect(() => {
    const within = page.current;
    if (within === null) return;
    const read = () => {
      const now = sectionsIn(within);
      setSections((before) => (same(before, now) ? before : now));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(within, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
    };
  }, []);
  return (
    <>
      {sections.length >= WORTH_A_LIST && (
        <nav aria-label="On this page" className="print:hidden">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {sections.map(({ id, title }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="inline-flex min-h-target items-center"
                  onClick={(event) => {
                    const heading = document.getElementById(id);
                    if (heading === null) return;
                    // The id is made afresh on each visit, so it stays out of the address.
                    event.preventDefault();
                    heading.tabIndex = -1;
                    heading.focus({ preventScroll: true });
                    heading.closest('section')?.scrollIntoView({ block: 'start' });
                  }}
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div ref={page} className="contents">
        {children}
      </div>
    </>
  );
}
