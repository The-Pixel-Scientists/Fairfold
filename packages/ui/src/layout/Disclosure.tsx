// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react';

import { cx } from '../cx.ts';

export interface DisclosureProps {
  /** What opens, in words that make sense closed: "Show the numbers", "History". */
  label: ReactNode;
  /**
   * `inline` is a small line of its own under what it belongs to. `row` fills
   * the width, for a list whose every entry opens. Defaults to `inline`.
   */
  layout?: 'inline' | 'row';
  /** Called with whether it is open, each time that changes, such as to load what is inside. */
  onToggle?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}

/**
 * The one way to show and hide part of a page (#420): a chevron that turns,
 * then what opens. It is the browser's own details element, so it works with
 * the keyboard, with find in page and before any script has run.
 */
export function Disclosure({
  label,
  layout = 'inline',
  onToggle,
  className,
  children,
}: DisclosureProps) {
  return (
    <details
      className={cx('group/disclosure', className)}
      onToggle={
        onToggle === undefined
          ? undefined
          : (event) => {
              onToggle(event.currentTarget.open);
            }
      }
    >
      <summary
        className={cx(
          'flex cursor-pointer list-none items-center rounded-sm text-ink marker:hidden [&::-webkit-details-marker]:hidden',
          layout === 'inline'
            ? 'min-h-target w-fit gap-1.5 text-sm font-medium'
            : 'min-h-control flex-wrap gap-x-3 gap-y-1 text-body',
        )}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-3.5 shrink-0 text-muted transition-transform duration-(--motion-fast) ease-standard group-open/disclosure:rotate-90"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 3.5 4.5 4.5L6 12.5" />
        </svg>
        {/* One flex item, so a hidden word at the end does not add a gap. */}
        {layout === 'inline' ? <span>{label}</span> : label}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}
