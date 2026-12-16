// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState } from 'react';

import { cx } from '../cx.ts';

export type LongTextLines = 3 | 4 | 6 | 8;

export interface LongTextProps {
  /** The text, as someone typed it: line breaks are kept. */
  children: string;
  /** How many lines show before "Show all". Defaults to 4. */
  lines?: LongTextLines;
  /**
   * What the text is, for the button's accessible name, such as "the
   * description". Give it wherever a page shows more than one long text.
   */
  label?: string;
  /** The element the text sits in. Defaults to a paragraph. */
  as?: 'p' | 'div' | 'span';
  className?: string;
}

// Whole class names, so Tailwind finds them.
const clamps: Record<LongTextLines, string> = {
  3: 'line-clamp-3',
  4: 'line-clamp-4',
  6: 'line-clamp-6',
  8: 'line-clamp-8',
};

/** About how many characters fill a line of body text at the prose width. */
const CHARS_PER_LINE = 80;

/**
 * Whether the text needs a "Show all": more lines than it may show, or more
 * characters than would fit in them. Judged on the text, not on layout, so it
 * is the same on every screen and in tests; a narrow screen that wraps a
 * shorter text further just shows it whole.
 */
export function isLongText(text: string, lines: LongTextLines = 4): boolean {
  const breaks = text.split('\n').length;
  return breaks > lines || text.length > lines * CHARS_PER_LINE;
}

/**
 * Free text someone typed (a note, a description, a reason), cut to a few
 * lines with "Show all" when it is long, so one long entry does not push the
 * rest of a page out of sight. The whole text is always in the page, so a
 * screen reader reads it all and the browser's find still finds it. Long
 * words and addresses wrap rather than widen the page.
 */
export function LongText({ children, lines = 4, label, as = 'p', className }: LongTextProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Element = as;
  const long = isLongText(children, lines);
  const text = (
    <Element
      id={long ? id : undefined}
      className={cx(
        'whitespace-pre-line wrap-anywhere',
        long && !open && clamps[lines],
        as === 'span' && 'block',
        className,
      )}
    >
      {children}
    </Element>
  );
  if (!long) return text;
  const Wrapper = as === 'span' ? 'span' : 'div';
  return (
    <Wrapper className="flex min-w-0 flex-col items-start gap-1">
      {text}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((was) => !was);
        }}
        className="inline-flex min-h-target items-center rounded-sm text-sm font-medium text-accent underline underline-offset-2 hover:no-underline"
      >
        {open ? 'Show less' : 'Show all'}
        {label !== undefined && (
          <>
            {' '}
            <span className="sr-only">of {label}</span>
          </>
        )}
      </button>
    </Wrapper>
  );
}
