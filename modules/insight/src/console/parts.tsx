// SPDX-License-Identifier: AGPL-3.0-or-later

import { buttonClassName, Link, useSession } from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

/** A link that looks like a button, for going to another screen. */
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

/** A heading over a table or list, so heading navigation finds it. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
      {children}
    </section>
  );
}

/** Names a member: "You", their name, or that they have none on record (#286). */
export function useWho(): (membershipId: string, name: string | null) => string {
  const { state } = useSession();
  const mine = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  return (membershipId, name) =>
    membershipId === mine ? 'You' : (name ?? 'A colleague with no name on record');
}
