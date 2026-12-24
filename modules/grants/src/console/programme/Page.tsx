// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  buttonClassName,
  EmptyState,
  Link,
  PageHeading,
  Tag,
  useCan,
  useParams,
  useWording,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { programmeStatuses } from '../../contracts/index.ts';
import type { ProgrammeKind, ProgrammeStatus } from '../../contracts/index.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

/** The page for someone who can set up programmes. Anyone else is told so, under the page's own title. */
export function ManagePage({ title, children }: { title: string; children: ReactNode }) {
  const word = useWording();
  const canManage = useCan('grants.programmes.manage');
  // An administrator who follows a link here can give the role to themselves.
  const runsTeam = useCan('platform.members.manage');
  if (canManage) {
    return <div className="flex flex-col gap-stack">{children}</div>;
  }
  return (
    <div className="flex flex-col gap-stack">
      <PageHeading>{title}</PageHeading>
      <EmptyState title="You cannot set up programmes">
        {runsTeam ? (
          <p>
            None of your roles lets you. The {word('role.programme_manager')} role does: add it to
            yourself, or to whoever should set this up, on the <Link to="/team">Team</Link> page.
          </p>
        ) : (
          <p>Ask an administrator at your organisation to give you access.</p>
        )}
      </EmptyState>
    </div>
  );
}

const statusTones = { draft: 'neutral', open: 'info', closed: 'neutral' } as const;

export function StatusTag({ status }: { status: ProgrammeStatus }) {
  return <Tag tone={statusTones[status]}>{programmeStatuses[status]}</Tag>;
}

/** A prize or a challenge, in the funder's own words; a grant programme shows nothing. */
export function KindTag({ kind }: { kind: ProgrammeKind }) {
  const word = useWording();
  return kind === 'grant' ? null : <Tag tone="info">{word(`kind.${kind}`)}</Tag>;
}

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

/** A heading over a table or list, so heading navigation finds it, with an action for the whole section beside it. */
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** For a value a row does not have yet. A screen reader hears "None", not a dash. */
export function None() {
  return (
    <>
      <span aria-hidden="true">–</span>
      <span className="sr-only">None</span>
    </>
  );
}
