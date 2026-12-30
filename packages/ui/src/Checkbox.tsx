// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';

export interface CheckboxProps {
  id?: string;
  /**
   * What ticking it means, such as "Late only" or, for a box in a table row,
   * "Select Riverside Lunch Club". It can be more than plain words, such as a
   * coloured label by its name, as long as it reads the same.
   */
  label: ReactNode;
  /** Keeps the label for screen readers only, for a box with no room for words. */
  labelHidden?: boolean;
  checked: boolean;
  /** Some of a group ticked, such as some rows of a table. The box shows a dash and is read as mixed. */
  indeterminate?: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** The id of words under the box that say more about it. */
  'aria-describedby'?: string;
  className?: string;
}

/**
 * One browser checkbox with its label, reached with Tab and ticked with
 * Space, in a 24px target. For several related choices use CheckboxGroup.
 */
export function Checkbox({
  id,
  label,
  labelHidden = false,
  checked,
  indeterminate = false,
  onCheckedChange,
  'aria-describedby': describedBy,
  className,
}: CheckboxProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (input.current) input.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <label
      className={cx(
        'inline-flex min-h-target min-w-target items-center gap-2 text-body text-ink',
        // A box with words starts where the boxes above it do, however wide its row is.
        labelHidden ? 'justify-center' : 'justify-start',
        className,
      )}
    >
      <input
        id={id}
        ref={input}
        type="checkbox"
        checked={checked}
        aria-describedby={describedBy}
        onChange={(event) => {
          onCheckedChange(event.currentTarget.checked);
        }}
        className="size-5 shrink-0 accent-accent"
      />
      <span className={labelHidden ? 'sr-only' : undefined}>{label}</span>
    </label>
  );
}
