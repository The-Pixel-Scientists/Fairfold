// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ComponentProps } from 'react';

import { cx } from './cx.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'dangerOutline' | 'quiet';

const base = [
  'inline-flex min-h-control min-w-target items-center justify-center gap-2',
  'rounded-md border px-control-x text-center text-body font-medium no-underline',
  // A label too long for one line wraps (a full-width button at 320 wide): its lines stay in the middle, with
  // space above and below. The space is less than a one-line label already has, so that button is no taller;
  // and it is written so that a caller's own `py-` always wins, whatever order the stylesheet comes out in.
  '[:where(&)]:py-1.5',
  'transition-[background-color,border-color,color,box-shadow] duration-(--motion-fast) ease-standard',
  'active:translate-y-px',
  'disabled:cursor-not-allowed disabled:opacity-60 disabled:active:translate-y-0',
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:active:translate-y-0',
].join(' ');

const variants: Record<ButtonVariant, string> = {
  primary:
    'border-transparent bg-accent text-on-accent shadow-(--shadow-raised) hover:bg-accent-hover hover:text-on-accent',
  secondary:
    'border-edge bg-surface text-ink shadow-(--shadow-raised) hover:border-ink hover:bg-sunken hover:text-ink',
  danger:
    'border-transparent bg-danger text-on-danger shadow-(--shadow-raised) hover:bg-danger-hover hover:text-on-danger',
  // Opens a confirmation for something that cannot be undone: outlined, so it is not the loudest thing on the page.
  dangerOutline:
    'border-edge bg-surface text-danger shadow-(--shadow-raised) hover:border-danger hover:bg-danger-soft hover:text-danger',
  quiet: 'border-transparent bg-transparent text-accent hover:bg-accent-soft hover:text-accent',
};

/** Class names for anything that should look like a button, such as a link. */
export function buttonClassName(variant: ButtonVariant = 'secondary', className?: string): string {
  return cx(base, variants[variant], className);
}

export interface ButtonLook {
  className: string;
  'data-part': 'button';
  'data-variant': ButtonVariant;
}

/**
 * Everything that makes a link look like a button: the class names, and the
 * names a funder's own portal stylesheet finds buttons by (ADR 0046). Spread
 * it on the link.
 */
export function buttonLook(variant: ButtonVariant = 'secondary', className?: string): ButtonLook {
  return {
    className: buttonClassName(variant, className),
    'data-part': 'button',
    'data-variant': variant,
  };
}

export interface ButtonProps extends ComponentProps<'button'> {
  /**
   * Primary for the one main action on a page. For an action that cannot be
   * undone: dangerOutline on the page, where it opens a confirmation, and
   * danger for the button that confirms it. ConfirmButton makes it quiet
   * beside one row of many, where a column of red would shout.
   *
   * What acts on a row or a panel ("Change", "Remove", "Mark as done") is
   * secondary, and so is a link there that leads to where it is changed. A
   * plain link only goes somewhere to read. Quiet is for backing out
   * ("Cancel", "Clear filters"), for paging, and for the small controls of
   * a list being filled in, such as "Move up" (#420).
   */
  variant?: ButtonVariant;
}

/**
 * A button that says what happens ("Save changes", not "Submit"). It never
 * submits a form unless you set type="submit".
 */
export function Button({
  variant = 'secondary',
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return <button {...rest} type={type} {...buttonLook(variant, className)} />;
}
