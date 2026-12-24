// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ReactNode } from 'react';

import { buttonClassName } from '../Button.tsx';
import type { ButtonVariant } from '../Button.tsx';
import { Link } from '../router/index.ts';

/** A link that looks like a button, for going to another page. */
export function LinkButton({
  to,
  variant = 'secondary',
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClassName(variant)}>
      {children}
    </Link>
  );
}

/** For a value there is none of. A screen reader hears the words, not a dash. */
export function None({ words = 'None' }: { words?: string }) {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{words}</span>
    </>
  );
}

/** What a page says for a list with nothing in it. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="text-body text-muted">{children}</p>;
}
