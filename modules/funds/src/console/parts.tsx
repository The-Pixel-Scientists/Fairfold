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

import type { CurrencyFigures, Figures } from '../contracts/index.ts';
import { AWARDS_PATH, BUDGETS_PATH, FUNDS_PATH, MOVES_PATH, SETTINGS_PATH } from './paths.ts';
import { freeWords, money, usedPercent, usedTone } from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const sections = [
  { to: FUNDS_PATH, label: 'Overview' },
  { to: BUDGETS_PATH, label: 'Budgets' },
  { to: `${AWARDS_PATH}?show=all`, label: 'Awards and projects' },
  { to: MOVES_PATH, label: 'Moves' },
  { to: SETTINGS_PATH, label: 'Types and periods' },
];

/** The way between the tool's own pages, under the title of each. */
export function FundSections() {
  return <SectionTabs label="Fund Accounting sections" sections={sections} />;
}

/** A page of Fund Accounting, for someone who may read it. Anyone else is told so, under the page's own title. */
export function FundsScreen({ title, children }: { title: string; children: ReactNode }) {
  const allowed = useCan('funds.records.read');
  return (
    <div className="flex flex-col gap-stack">
      {allowed ? (
        children
      ) : (
        <>
          <PageHeading>{title}</PageHeading>
          <EmptyState title="You cannot see funds">
            <AccessAdvice>
              Ask an administrator at your organisation to give you access to Fund Accounting.
            </AccessAdvice>
          </EmptyState>
        </>
      )}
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

/** What is free, in words when it is over, so nobody reads it from a colour or a minus sign. */
export function Free({ figures, currency }: { figures: Figures; currency: string }) {
  if (figures.freeMinor === null) return <None words="No budget" />;
  return figures.freeMinor < 0 ? (
    <span className="font-semibold text-danger">{freeWords(figures.freeMinor, currency)}</span>
  ) : (
    <>{money(figures.freeMinor, currency)}</>
  );
}

/** How much of a budget is spent and promised, as a bar with its words. Nothing without a budget. */
export function BudgetBar({
  label,
  figures,
  currency,
}: {
  label: string;
  figures: Figures;
  currency: string;
}) {
  const percent = usedPercent(figures);
  if (figures.budgetMinor === null || percent === null) return null;
  return (
    <Meter
      label={label}
      value={Math.max(0, figures.spentMinor + figures.promisedMinor)}
      max={figures.budgetMinor}
      valueText={`${String(percent)}% of ${money(figures.budgetMinor, currency)}`}
      tone={usedTone(figures)}
    />
  );
}

/** Where a budget stands, as four figures. */
export function FigureStats({
  label,
  figures: { currency, undatedMinor, ...figures },
}: {
  label: string;
  figures: CurrencyFigures;
}) {
  const over = figures.freeMinor !== null && figures.freeMinor < 0;
  return (
    <Stats
      label={label}
      items={[
        {
          label: 'Budget',
          value: figures.budgetMinor === null ? 'Not set' : money(figures.budgetMinor, currency),
        },
        { label: 'Spent', value: money(figures.spentMinor, currency), detail: 'Paid out' },
        {
          label: 'Promised',
          value: money(figures.promisedMinor, currency),
          detail:
            undatedMinor > 0
              ? `Agreed, not paid. ${money(undatedMinor, currency)} more has no payment date yet`
              : 'Agreed, not paid yet',
        },
        {
          label: over ? 'Over budget' : 'Free to use',
          value:
            figures.freeMinor === null
              ? 'No budget yet'
              : money(Math.abs(figures.freeMinor), currency),
          detail: over ? 'More is spent and promised than budgeted' : 'Budget less both',
        },
      ]}
    />
  );
}
