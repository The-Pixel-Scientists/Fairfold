// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  buttonClassName,
  EmptyState,
  Link,
  Meter,
  PageHeading,
  SectionTabs,
  Stats,
  useCan,
  useParams,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { ProjectFigures } from '../contracts/index.ts';
import {
  ACTIVITIES_PATH,
  BUYING_PATH,
  CONTRACTS_PATH,
  REPORT_PATH,
  SETTINGS_PATH,
  SUPPORT_PATH,
} from './paths.ts';
import { money, usedPercent, usedTone } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const sections = [
  { to: ACTIVITIES_PATH, label: 'Overview' },
  { to: BUYING_PATH, label: 'Buying' },
  { to: CONTRACTS_PATH, label: 'Contracts' },
  { to: SUPPORT_PATH, label: 'Help for grantees' },
  { to: REPORT_PATH, label: 'Charitable activities' },
  { to: SETTINGS_PATH, label: 'Settings' },
];

/** The way between the tool's own pages, under the title of each. */
export function ActivitySections() {
  return <SectionTabs label="Activities sections" sections={sections} />;
}

/** A page of Activities, for someone who may read it. Anyone else is told so, under the page's own title. */
export function ActivitiesScreen({ title, children }: { title: string; children: ReactNode }) {
  const allowed = useCan('dca.records.read');
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        children
      ) : (
        <>
          <PageHeading>{title}</PageHeading>
          <EmptyState title="You cannot see activities">
            <AccessAdvice>
              Ask an administrator at your organisation to give you access to Activities.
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

/** An amount that may be missing, for a table's cell. */
export function Amount({ minor, currency }: { minor: number | null; currency: string }) {
  return minor === null ? <None /> : <>{money(minor, currency)}</>;
}

/** What is left, in words when it is over, so nobody reads it from a colour or a minus sign. */
export function Left({ figures, currency }: { figures: ProjectFigures; currency: string }) {
  if (figures.leftMinor === null) return <None words="No budget" />;
  return figures.leftMinor < 0 ? (
    <span className="font-semibold text-danger">{money(-figures.leftMinor, currency)} over</span>
  ) : (
    <>{money(figures.leftMinor, currency)}</>
  );
}

/** How much of a budget is spent and agreed, as a bar with its words. Nothing without a budget. */
export function BudgetBar({
  label,
  figures,
  currency,
}: {
  label: string;
  figures: ProjectFigures;
  currency: string;
}) {
  const percent = usedPercent(figures);
  if (figures.budgetMinor === null || percent === null) return null;
  return (
    <Meter
      label={label}
      value={figures.spentMinor + figures.promisedMinor}
      max={figures.budgetMinor}
      valueText={`${String(percent)}% of ${money(figures.budgetMinor, currency)}`}
      tone={usedTone(figures)}
    />
  );
}

/** Where a budget stands, as four figures. */
export function FigureStats({
  label,
  figures,
  currency,
}: {
  label: string;
  figures: ProjectFigures;
  currency: string;
}) {
  const { budgetMinor, leftMinor, promisedMinor, spentMinor } = figures;
  const over = leftMinor !== null && leftMinor < 0;
  return (
    <Stats
      label={label}
      items={[
        { label: 'Budget', value: budgetMinor === null ? 'Not set' : money(budgetMinor, currency) },
        {
          label: 'Spent',
          value: money(spentMinor, currency),
          detail: 'Costs recorded and contracts paid',
        },
        {
          label: 'Agreed',
          value: money(promisedMinor, currency),
          detail: 'Under contract, not paid yet',
        },
        {
          label: over ? 'Over budget' : 'Left',
          value: leftMinor === null ? 'No budget yet' : money(Math.abs(leftMinor), currency),
          detail: over ? 'More is spent and agreed than budgeted' : 'Budget less both',
        },
      ]}
    />
  );
}

/** What a page says for a list with nothing in it. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="text-body text-muted">{children}</p>;
}
