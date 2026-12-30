// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';
import { ProductMark } from './ProductMark.tsx';
import { Link } from './router/Link.tsx';
import { ColourSchemeSwitch } from './scheme/ColourSchemeSwitch.tsx';
import { SkipLink } from './SkipLink.tsx';

/** The id of the main landmark, and the skip link's target. */
export const MAIN_CONTENT_ID = 'main-content';

export interface AppShellProps {
  /** Shown in the header, for example "Fairfold". */
  productName: string;
  /**
   * A path inside the app, such as `/`. When set, the product name links to it.
   * The shell must then sit inside a Router.
   */
  homeHref?: string;
  /** Names the area under the product name, for example "Staff console". */
  areaName?: string;
  /**
   * On a phone, show the product's mark without its name, which is still
   * read out. For a header that also carries the funder's own logo, so both
   * fit on one row with the Menu button.
   */
  compactProduct?: boolean;
  /**
   * The contents of the main navigation, normally a list of links. Leave it
   * out and the shell has no navigation landmark.
   */
  navigation?: ReactNode;
  /** The accessible name of the navigation landmark. Defaults to "Main". */
  navigationLabel?: string;
  /** Controls at the end of the header that stay in view on a phone, such as search. */
  actions?: ReactNode;
  /**
   * Who is signed in and the account links. With navigation, a narrow screen
   * folds them behind the Menu button with the navigation, so the header on
   * a phone is one row and the search; without navigation they sit with the
   * actions.
   */
  account?: ReactNode;
  /** A line about the software at the start of the footer, such as its version. */
  about?: ReactNode;
  /** Compact for the console, comfortable for roomier screens. Defaults to compact. */
  density?: 'compact' | 'comfortable';
  /** The page. It goes inside the main landmark. */
  children: ReactNode;
}

const productNameClassName =
  'inline-flex min-h-control items-center gap-2.5 text-lg font-semibold tracking-tight text-ink';

/**
 * The frame around every page: a skip link, a header, navigation, the main
 * landmark and a footer with the colour scheme switch. With navigation, wide
 * screens put it in a side column and the page on a sheet beside it; narrow
 * ones fold it away behind a Menu button at the end of the header, so the
 * first screen on a phone shows the page and not the list of links, and
 * nothing scrolls sideways at 320px. Following a link in the menu folds it
 * again. With navigation the header is one row from a tablet up: the search
 * narrows before anything wraps, and the area name waits for a wide screen.
 * On a wide screen the side column stays in view as the page scrolls, and
 * scrolls inside itself when it is longer than the window. The header is not
 * sticky, so a focused element is never hidden behind it.
 */
export function AppShell({
  productName,
  homeHref,
  areaName,
  compactProduct = false,
  navigation,
  navigationLabel = 'Main',
  actions,
  account,
  about,
  density = 'compact',
  children,
}: AppShellProps) {
  const hasNavigation = navigation !== undefined && navigation !== null && navigation !== false;
  const navigationId = useId();
  const accountId = useId();
  const hasAccount = account !== undefined && account !== null && account !== false;
  // The account folds with the navigation, so it needs the Menu button to be there.
  const foldsAccount = hasAccount && hasNavigation;
  const [menuOpen, setMenuOpen] = useState(false);
  const navigationRef = useRef<HTMLElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  // Following a link in the menu or the folded account, by pointer or by Enter, folds it again.
  useEffect(() => {
    const elements = [navigationRef.current, accountRef.current].filter(
      (element): element is HTMLElement => element !== null,
    );
    const fold = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('a') !== null) setMenuOpen(false);
    };
    for (const element of elements) element.addEventListener('click', fold);
    return () => {
      for (const element of elements) element.removeEventListener('click', fold);
    };
  }, [hasNavigation, hasAccount]);
  // Escape folds the open menu and goes back to its button, as the account list does:
  // on a phone, or zoomed in, the menu covers the page and is long to Tab back out of.
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const fold = (event: KeyboardEvent) => {
      // A control inside that has its own use for Escape, such as a list of suggestions, goes first.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const at = document.activeElement;
      const inMenu = [menuButtonRef.current, navigationRef.current, accountRef.current].some(
        (element) => element !== null && element.contains(at),
      );
      // A dialog opened from the menu closes on Escape itself, and hands focus back to what opened it.
      if (!inMenu || at?.closest('dialog, [role="dialog"]')) return;
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    };
    document.addEventListener('keydown', fold);
    return () => {
      document.removeEventListener('keydown', fold);
    };
  }, [menuOpen]);
  // A menu longer than the window opens at the page it is on, not at its top.
  const placed = useRef(false);
  useEffect(() => {
    const menu = navigationRef.current;
    const here = menu?.querySelector('[aria-current="page"]');
    if (placed.current || !menu || !here) return;
    placed.current = true;
    const [frame, item] = [menu.getBoundingClientRect(), here.getBoundingClientRect()];
    if (menu.scrollHeight > menu.clientHeight && item.bottom > frame.bottom) {
      menu.scrollTop += item.bottom - frame.bottom + frame.height / 3;
    }
  });
  const product = (
    <>
      <ProductMark />
      <span className={cx(compactProduct && 'max-sm:sr-only')}>{productName}</span>
    </>
  );

  return (
    <div data-part="page" data-density={density} className="min-h-dvh bg-canvas text-ink">
      <SkipLink targetId={MAIN_CONTENT_ID} />
      <div
        className={cx(
          'grid min-h-dvh grid-cols-1 print:block',
          hasNavigation
            ? cx(
                menuOpen ? 'grid-rows-[auto_auto_1fr]' : 'grid-rows-[auto_1fr]',
                'md:grid-cols-[var(--sidebar-width)_minmax(0,1fr)] md:grid-rows-[auto_1fr]',
              )
            : 'grid-rows-[auto_1fr]',
        )}
      >
        <header
          data-part="header"
          className={cx(
            'col-span-full flex flex-wrap items-center justify-between gap-x-gutter gap-y-2 border-b border-divider px-gutter py-2 print:hidden',
            hasNavigation && 'md:flex-nowrap md:border-b-0 md:pl-5',
          )}
        >
          <p className="flex shrink-0 flex-wrap items-center gap-x-3 self-start">
            {homeHref === undefined ? (
              <span className={productNameClassName}>{product}</span>
            ) : (
              <Link
                to={homeHref}
                className={cx(productNameClassName, 'no-underline hover:text-ink hover:underline')}
              >
                {product}
              </Link>
            )}
            {areaName && (
              <>
                <span
                  aria-hidden="true"
                  className={cx(
                    'hidden h-4 w-px bg-edge',
                    hasNavigation ? 'lg:inline' : 'sm:inline',
                  )}
                />
                <span
                  className={cx(
                    'hidden text-body text-muted',
                    hasNavigation ? 'lg:inline' : 'sm:inline',
                  )}
                >
                  {areaName}
                </span>
              </>
            )}
          </p>
          {(actions || hasAccount || hasNavigation) && (
            // min-w-0 and max-w-full let long account text shrink inside the
            // header rather than push the controls past the edge of a phone.
            <div
              className={cx(
                'flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-2',
                // Shares the row with the product name and gives way inside itself.
                hasNavigation && 'flex-1 justify-end md:flex-nowrap',
              )}
            >
              {actions}
              {hasNavigation && (
                <button
                  ref={menuButtonRef}
                  type="button"
                  aria-expanded={menuOpen}
                  aria-controls={foldsAccount ? `${navigationId} ${accountId}` : navigationId}
                  onClick={() => {
                    setMenuOpen((open) => !open);
                  }}
                  className="inline-flex min-h-control items-center gap-2 rounded-md border border-edge bg-surface px-3 text-body font-medium text-ink shadow-(--shadow-raised) hover:border-ink hover:bg-sunken md:hidden"
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none">
                    {menuOpen ? (
                      <path
                        d="M4 4l8 8M12 4l-8 8"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    ) : (
                      <path
                        d="M2.5 4h11M2.5 8h11M2.5 12h11"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    )}
                  </svg>
                  Menu
                </button>
              )}
              {/* After the Menu button, so on a phone it is the next thing after it. */}
              {hasAccount && (
                <div
                  id={accountId}
                  ref={accountRef}
                  className={cx(
                    'min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-2',
                    foldsAccount && !menuOpen ? 'hidden md:flex' : 'flex',
                    foldsAccount && 'max-md:basis-full',
                  )}
                >
                  {account}
                </div>
              )}
            </div>
          )}
        </header>
        {hasNavigation && (
          <nav
            id={navigationId}
            aria-label={navigationLabel}
            ref={navigationRef}
            className={cx(
              'border-b border-divider px-gutter py-3 md:block md:sticky md:top-0 md:max-h-dvh md:self-start md:overflow-y-auto md:border-b-0 md:px-3 md:py-2 print:hidden',
              !menuOpen && 'hidden',
            )}
          >
            {navigation}
          </nav>
        )}
        <div
          className={cx(
            'col-span-full flex min-w-0 flex-col',
            hasNavigation && 'md:col-span-1 md:pr-3',
          )}
        >
          <main
            id={MAIN_CONTENT_ID}
            data-part="main"
            tabIndex={-1}
            className={cx(
              'min-w-0 flex-1 px-gutter py-6',
              hasNavigation &&
                'md:rounded-lg md:border md:border-divider md:bg-surface md:px-10 md:py-9 md:shadow-(--shadow-raised)',
              'print:border-0 print:p-0 print:shadow-none',
            )}
          >
            {children}
          </main>
          <footer
            data-part="footer"
            className="flex flex-wrap items-center gap-3 px-gutter py-3 print:hidden"
          >
            {about !== undefined && <div className="text-sm text-muted">{about}</div>}
            <div className="ml-auto">
              <ColourSchemeSwitch />
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
