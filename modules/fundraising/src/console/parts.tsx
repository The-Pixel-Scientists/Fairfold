// SPDX-License-Identifier: AGPL-3.0-or-later

import { EmptyState, Link, None, PageHeading, Tag, useCan, useParams } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { aidStandingLabels } from '../contracts/index.ts';
import type { AidStanding, Named, SupporterName } from '../contracts/index.ts';
import {
  ASKS_PATH,
  CAMPAIGNS_PATH,
  FUNDRAISING_PATH,
  GIFT_AID_PATH,
  GIFTS_PATH,
  LEGACIES_PATH,
  PROMISES_PATH,
  supporterPath,
  SUPPORTERS_PATH,
  THANKS_PATH,
} from './paths.ts';
import { aidTones, money } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const sections: readonly { to: string; label: string }[] = [
  { to: FUNDRAISING_PATH, label: 'Overview' },
  { to: SUPPORTERS_PATH, label: 'Supporters' },
  { to: GIFTS_PATH, label: 'Gifts' },
  { to: PROMISES_PATH, label: 'Regular gifts and pledges' },
  { to: CAMPAIGNS_PATH, label: 'Campaigns' },
  { to: ASKS_PATH, label: 'Pipeline' },
  { to: LEGACIES_PATH, label: 'Legacies' },
  { to: THANKS_PATH, label: 'Thank-yous' },
  { to: GIFT_AID_PATH, label: 'Gift Aid' },
];

/** The tool's own sections, on the page each one opens. */
function Sections() {
  return (
    <nav aria-label="Fundraising" className="print:hidden">
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-b border-divider pb-3 text-body">
        {sections.map(({ to, label }) => (
          <li key={to}>
            <Link
              to={to}
              className="aria-[current=page]:font-semibold aria-[current=page]:text-ink aria-[current=page]:no-underline"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A page of Fundraising, for someone who may read it. Anyone else is told so, under the page's own title. */
export function FundraisingScreen({
  title,
  section = false,
  children,
}: {
  title: string;
  /** One of the tool's sections, which shows the way to the others. */
  section?: boolean;
  children: ReactNode;
}) {
  const allowed = useCan('fundraising.records.read');
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        <>
          {section && <Sections />}
          {children}
        </>
      ) : (
        <>
          <PageHeading>{title}</PageHeading>
          <EmptyState title="You cannot see fundraising">
            <p>Ask an administrator at your organisation to give you access to Fundraising.</p>
          </EmptyState>
        </>
      )}
    </div>
  );
}

/** For someone who can read a record and not change it, in place of a form. */
export function ReadOnly({ what }: { what: string }) {
  return (
    <p className="text-body text-muted">
      You can view {what} and not change them. Ask an administrator if you need to.
    </p>
  );
}

/** An amount that may be missing, for a table's cell. */
export function Amount({ minor, currency }: { minor: number | null; currency: string }) {
  return minor === null ? <None /> : <>{money(minor, currency)}</>;
}

/** A supporter, with the way to their page. */
export function SupporterLink({ supporter }: { supporter: SupporterName | null }) {
  return supporter === null ? (
    <span className="text-muted">Nobody named</span>
  ) : (
    <Link to={supporterPath(supporter.id)}>{supporter.name}</Link>
  );
}

export function AidTag({ aid }: { aid: AidStanding }) {
  return <Tag tone={aidTones[aid]}>{aidStandingLabels[aid]}</Tag>;
}

/** A record's name with the way to it, or the words for none. */
export const linked = (
  record: Named | null,
  path: (id: string) => string,
  none: string,
): ReactNode => (record === null ? none : <Link to={path(record.id)}>{record.name}</Link>);
