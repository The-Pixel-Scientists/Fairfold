// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  EmptyState,
  Link,
  None,
  PageHeading,
  SectionTabs,
  Tag,
  useCan,
  useParams,
} from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import { aidStandingLabels } from '../contracts/index.ts';
import type { AidStanding, Named, SupporterName } from '../contracts/index.ts';
import {
  ASKS_PATH,
  BANK_PATH,
  CAMPAIGNS_PATH,
  FUNDRAISING_PATH,
  GIFT_AID_PATH,
  GIFTS_PATH,
  LEGACIES_PATH,
  PAYMENTS_PATH,
  PROMISES_PATH,
  SETTINGS_PATH,
  supporterPath,
  SUPPORTERS_PATH,
  THANKS_PATH,
} from './paths.ts';
import { aidTones, money } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const sections = [
  { to: FUNDRAISING_PATH, label: 'Overview' },
  { to: SUPPORTERS_PATH, label: 'Supporters' },
  { to: GIFTS_PATH, label: 'Gifts' },
  { to: PAYMENTS_PATH, label: 'Payments' },
  { to: BANK_PATH, label: 'Bank' },
  { to: PROMISES_PATH, label: 'Regular gifts and pledges' },
  { to: CAMPAIGNS_PATH, label: 'Campaigns' },
  { to: ASKS_PATH, label: 'Pipeline' },
  { to: LEGACIES_PATH, label: 'Legacies' },
  { to: THANKS_PATH, label: 'Thank-yous' },
  { to: GIFT_AID_PATH, label: 'Gift Aid' },
  { to: SETTINGS_PATH, label: 'Settings' },
];

/** The way between the tool's own pages, under the title of each. */
export function FundraisingSections() {
  return <SectionTabs label="Fundraising sections" sections={sections} />;
}

/** A page of Fundraising, for someone who may read it. Anyone else is told so, under the page's own title. */
export function FundraisingScreen({ title, children }: { title: string; children: ReactNode }) {
  const allowed = useCan('fundraising.records.read');
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        children
      ) : (
        <>
          <PageHeading>{title}</PageHeading>
          <EmptyState title="You cannot see fundraising">
            <AccessAdvice>
              Ask an administrator at your organisation to give you access to Fundraising.
            </AccessAdvice>
          </EmptyState>
        </>
      )}
    </div>
  );
}

/** For someone who can read a record and not change it, in place of a form. */
export function ReadOnly({ what }: { what: string }) {
  return (
    <div className="flex flex-col gap-2 text-body text-muted">
      <p>You can view {what} and not change them.</p>
      <AccessAdvice>Ask an administrator if you need to.</AccessAdvice>
    </div>
  );
}

/** An amount that may be missing, for a table's cell. */
export function Amount({ minor, currency }: { minor: number | null; currency: string }) {
  return minor === null ? <None /> : <>{money(minor, currency)}</>;
}

/** A supporter, with the way to their page. */
export function SupporterLink({ supporter }: { supporter: SupporterName | null }) {
  if (supporter === null) return <span className="text-muted">Nobody named</span>;
  return supporter.name === '' ? (
    <span className="text-muted">Someone no longer on record</span>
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
