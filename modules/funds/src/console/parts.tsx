// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  AccessAdvice,
  buttonClassName,
  EmptyState,
  Link,
  Meter,
  Notice,
  PageHeading,
  SectionTabs,
  Stats,
  useCan,
  useParams,
} from '@pixel-scientists/ui';
import type { ButtonVariant } from '@pixel-scientists/ui';
import type { ReactNode } from 'react';

import type { CurrencyFigures, Figures, FundRow } from '../contracts/index.ts';
import {
  AWARDS_PATH,
  BUDGETS_PATH,
  CHARGES_PATH,
  fundPath,
  FUNDS_PATH,
  MOVES_PATH,
  SETTINGS_PATH,
} from './paths.ts';
import {
  count,
  formatDate,
  freeWords,
  money,
  signedMoney,
  usedPercent,
  usedTone,
} from './words.ts';

/** A parameter of the page's address. The route has checked that it is an id. */
export function useParam(name: string): string {
  return useParams()[name] ?? '';
}

const sections = [
  { to: FUNDS_PATH, label: 'Overview' },
  { to: BUDGETS_PATH, label: 'Budgets' },
  { to: `${AWARDS_PATH}?show=all`, label: 'Awards and projects' },
  { to: MOVES_PATH, label: 'Moves' },
  { to: CHARGES_PATH, label: 'Charges' },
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

/** What is left in a fund, in words when it is below zero or less than is promised. */
export function LeftNow({ left, currency }: { left: FundRow['left']; currency: string }) {
  if (left === null) return <None words="No balance from the accounts" />;
  return (
    <>
      {signedMoney(left.leftMinor, currency)}
      {left.afterMinor < 0 && (
        <span className="ms-auto block max-w-36 min-w-28 text-sm font-semibold whitespace-normal text-danger wrap-anywhere">
          {money(-left.afterMinor, currency)} short of what is promised
        </span>
      )}
    </>
  );
}

/** Where a budget stands, and what came in over the same time. */
export function FigureStats({
  label,
  figures: { currency, undatedMinor, ...figures },
  receivedMinor,
  wholeLife = false,
  left = null,
}: {
  label: string;
  figures: Pick<CurrencyFigures, keyof Figures | 'currency' | 'undatedMinor'>;
  receivedMinor: number;
  /** Whether they are for every period at once, so that promises with no date are in them. */
  wholeLife?: boolean;
  /** What is left in all the funds the figures add up, today. */
  left?: CurrencyFigures['left'];
}) {
  const over = figures.freeMinor !== null && figures.freeMinor < 0;
  return (
    <Stats
      label={label}
      items={[
        {
          label: 'Came in',
          value: signedMoney(receivedMinor, currency),
          detail: 'Gifts and Gift Aid, less what went back',
        },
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
              ? `Agreed, not paid. ${money(undatedMinor, currency)} ${wholeLife ? 'of it' : 'more'} has no payment date yet`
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
        ...(left === null
          ? []
          : [
              {
                label: 'Left now',
                value: signedMoney(left.leftMinor, currency),
                detail:
                  left.without === 0
                    ? // Capital is not to spend, so it is taken off as well where a fund keeps some.
                      left.leftMinor - left.promisedMinor === left.afterMinor
                      ? `${signedMoney(left.afterMinor, currency)} once promises are paid`
                      : `${signedMoney(left.afterMinor, currency)} of it to spend, less capital and promises`
                    : `In ${count(left.funds, 'fund')}. ${count(left.without, 'fund')} with no balance from the accounts`,
              },
            ]),
      ]}
    />
  );
}

/** A fund that something recorded now would move, with the day of its latest balance. */
export interface MovedFund {
  readonly id: string;
  readonly name: string;
  readonly latestFigure: string | null;
}

/** What is dated in a balance's own days is taken to be in it already, so the page says which. */
export function InBalance({
  what,
  funds,
  on,
}: {
  what: 'charges' | 'entry';
  funds: readonly MovedFund[];
  on: string;
}) {
  const covered = new Map(
    funds
      .filter(({ latestFigure }) => latestFigure !== null && on <= latestFigure)
      .map((fund) => [fund.id, fund]),
  );
  if (covered.size === 0) return null;
  const one = what === 'entry';
  return (
    <Notice
      tone="warning"
      title={`A newer balance will be taken to have ${one ? 'this entry' : 'these charges'} in it`}
    >
      <p>
        These funds have a balance from your accounts for the day you chose or later. That balance
        is taken to have the {one ? 'entry' : 'charge'} in it already, so what is left will not
        change. If your accounts did not have it yet, take the balance out on the fund&apos;s page
        after this. Then add it again and tick the {one ? 'entry' : 'charge'} as one it does not
        have.
      </p>
      <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
        {[...covered.values()].map(({ id, name, latestFigure }) => (
          <li key={id}>
            {/* A link would leave the entry's form, and what was typed in it. */}
            {one ? name : <Link to={fundPath(id)}>{name}</Link>}
            {latestFigure !== null && `, balance for ${formatDate(latestFigure)}`}
          </li>
        ))}
      </ul>
    </Notice>
  );
}
