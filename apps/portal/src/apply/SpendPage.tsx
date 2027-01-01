// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a grantee has spent against its budget, once its award is released,
// and how that spending moved over time. The budget is a table that stays
// compact however many lines it has: each line's agreed amount, a box for
// what has been spent on it so far, what is left and how much is used,
// grouped by year when the budget runs over more than one, with a running
// total that stays in view while the grantee types. Each save is a spending
// report up to a date the grantee gives, so the funder and the grantee can
// both see spending over time against the plan. Once the award is closed,
// the page shows the figures and nothing to change.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  getApplication,
  getApplicantSpend,
  reportApplicantSpend,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantSpend, Application, BudgetLine } from '@pixel-scientists/grants/contracts';
import {
  Button,
  CurrencyInput,
  DateInput,
  ErrorSummary,
  FormField,
  Link,
  buttonLook,
  cx,
  useParams,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useId, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { grantPath } from '../paths.ts';
import { periodOf } from './budgetDraft.ts';
import {
  SpendHistory,
  cell,
  committedOf,
  dateWords,
  number,
  pounds,
  used,
} from './spendHistory.tsx';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  spend: ApplicantSpend;
}

/** Left and used make the table too wide for a phone, where the running total says the same. */
const wide = 'hidden sm:table-cell';

const box = (index: number) => `spend-${String(index)}`;
const DATE_BOX = 'spend-date';
const notSaved = 'Your spending was not saved. Check your connection and select Save again.';

/** Today in the grantee's own calendar, as YYYY-MM-DD. */
function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** What CurrencyInput holds: an amount, or what was typed when it is not one, or null. */
const amountOf = (value: unknown): number | null | undefined => {
  if (value === null || value === '') return null;
  if (typeof value === 'object' && 'amountMinor' in value) {
    const { amountMinor } = value;
    if (typeof amountMinor === 'number') return amountMinor;
  }
  return undefined;
};

const realDate = (value: string | null): value is string =>
  value !== null &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

function Left({
  spent,
  committed,
  currency,
}: {
  spent: number;
  committed: number;
  currency: string;
}) {
  const left = committed - spent;
  if (left >= 0) return <>{pounds(left, currency)}</>;
  return <span className="font-medium text-danger">{pounds(-left, currency)} over</span>;
}

/** The lines grouped by year, in the budget's own order, when it runs over more than one year. */
function groupsOf(lines: readonly BudgetLine[]): { year: number | null; indexes: number[] }[] {
  const years = [...new Set(lines.map(({ year }) => year))];
  if (years.length < 2) return [{ year: null, indexes: lines.map((_, index) => index) }];
  return years.map((year) => ({
    year,
    indexes: lines.flatMap((line, index) => (line.year === year ? [index] : [])),
  }));
}

/** The amounts on each line as its box holds them. */
const draftsOf = ({ lines, currency }: ApplicantSpend): unknown[] =>
  lines.map(({ actualMinor }) =>
    actualMinor === null ? null : { amountMinor: actualMinor, currency },
  );

function Spend({ application, spend: first }: Loaded) {
  const [spend, setSpend] = useState(first);
  const opened = useOpened({ updatedAt: first.updatedAt ?? null });
  const [drafts, setDrafts] = useState<unknown[]>(() => draftsOf(first));
  const [periodEnd, setPeriodEnd] = useState<string | null>(today);
  const [problems, setProblems] = useState<{ fieldId: string; message: string }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const captionId = useId();
  const latest = spend.history.at(-1);
  const sameDate = spend.history.find((report) => report.periodEnd === periodEnd);
  const earlier = latest !== undefined && realDate(periodEnd) && periodEnd < latest.periodEnd;

  async function save() {
    if (pending) return;
    setNotice('');
    const found: { fieldId: string; message: string }[] = [];
    if (!realDate(periodEnd) || periodEnd > today()) {
      found.push({
        fieldId: DATE_BOX,
        message:
          'Enter the date your spending is up to, such as 30 11 2026. It cannot be in the future.',
      });
    } else if (spend.agreedStart !== null && periodEnd < spend.agreedStart) {
      found.push({
        fieldId: DATE_BOX,
        message: `Enter a date on or after ${dateWords(spend.agreedStart)}, when the grant starts.`,
      });
    }
    const lines = spend.lines.map((line, index) => {
      const actualMinor = amountOf(drafts[index]);
      if (actualMinor === undefined) {
        found.push({
          fieldId: box(index),
          message: `Enter the amount spent on ${line.category}, ${periodOf(line)}, such as 1250 or 1250.50.`,
        });
      }
      return { id: line.id, actualMinor: actualMinor ?? null };
    });
    if (found.length > 0 || !realDate(periodEnd)) {
      setProblems(found);
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      const params = { applicationId: application.id };
      const body = { lines, periodEnd };
      const saved = await opened((options) =>
        callApi(reportApplicantSpend, { params, body }, options),
      );
      setSpend(saved);
      setProblems([]);
      setNotice(`Your spending up to ${dateWords(periodEnd)} is saved. The funder can see it.`);
      if (earlier) {
        // What was typed is for the earlier date, so the boxes go back to what has been spent by now.
        setDrafts(draftsOf(saved));
        setPeriodEnd(today());
      }
    } catch (error) {
      setProblems([
        {
          fieldId:
            error instanceof ProblemError && error.errors[0]?.field === 'periodEnd'
              ? DATE_BOX
              : box(0),
          message:
            error instanceof ProblemError ? (error.errors[0]?.message ?? error.detail) : notSaved,
        },
      ]);
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  const errorFor = (fieldId: string) =>
    problems.find((problem) => problem.fieldId === fieldId)?.message;

  // The running total follows what is typed; a box that holds no amount yet counts as nothing.
  const spentOn = (index: number) =>
    spend.closed ? (spend.lines[index]?.actualMinor ?? 0) : (amountOf(drafts[index]) ?? 0);
  const committed = spend.lines.reduce((sum, line) => sum + committedOf(line), 0);
  const spent = spend.lines.reduce((sum, _, index) => sum + spentOn(index), 0);
  const groups = groupsOf(spend.lines);

  const row = (index: number) => {
    const line = spend.lines[index];
    if (line === undefined) return null;
    const lineCommitted = committedOf(line);
    const lineSpent = spentOn(index);
    const error = errorFor(box(index));
    return (
      <tr key={line.id} className="border-b border-divider">
        <th scope="row" className={cx(cell, 'pl-0 text-left font-normal')}>
          <span className="block min-w-24 hyphens-auto break-words">{line.category}</span>
          <span className="block text-sm text-muted">
            {periodOf(line)}
            {line.contractedMinor !== null && line.contractedMinor !== line.plannedMinor
              ? `. Planned ${pounds(line.plannedMinor, spend.currency)}`
              : ''}
          </span>
        </th>
        <td className={number}>{pounds(lineCommitted, spend.currency)}</td>
        <td className={cx(cell, 'w-32 sm:w-auto sm:min-w-40')}>
          {spend.closed ? (
            <span className="block text-right tabular-nums">
              {pounds(line.actualMinor, spend.currency)}
            </span>
          ) : (
            <FormField
              id={box(index)}
              label={
                <span className="sr-only">
                  Spent so far on {line.category}, {periodOf(line)}
                </span>
              }
              error={error}
            >
              <CurrencyInput
                currency={spend.currency}
                value={drafts[index] ?? null}
                onChange={(value) => {
                  setDrafts((current) =>
                    current.map((draft, at) => (at === index ? value : draft)),
                  );
                }}
              />
            </FormField>
          )}
        </td>
        <td className={cx(number, wide)}>
          <Left spent={lineSpent} committed={lineCommitted} currency={spend.currency} />
        </td>
        <td className={cx(number, wide, 'pr-0')}>{used(lineSpent, lineCommitted)}</td>
      </tr>
    );
  };

  const subtotal = (indexes: readonly number[]) => {
    const groupCommitted = indexes.reduce(
      (sum, index) => sum + committedOf(spend.lines[index] as BudgetLine),
      0,
    );
    const groupSpent = indexes.reduce((sum, index) => sum + spentOn(index), 0);
    return { groupCommitted, groupSpent };
  };

  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {spend.lines.length === 0 ? (
        <Block title="Your budget">
          <p className="max-w-prose text-body text-ink">
            The funder has no budget on this grant, so there is nothing to report against.
          </p>
        </Block>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ErrorSummary key={attempt} errors={problems} />
          {!spend.closed && (
            <DateInput
              id={DATE_BOX}
              legend="Your spending is up to"
              hint="Usually today, or the last day of the period you are reporting on."
              error={errorFor(DATE_BOX)}
              value={periodEnd}
              onChange={setPeriodEnd}
            />
          )}
          {!spend.closed && (
            <div
              role="status"
              className="flex max-w-prose flex-col gap-2 text-body text-ink empty:hidden"
            >
              {sameDate !== undefined && (
                <p>
                  You have already reported {pounds(sameDate.actualMinor, spend.currency)} up to{' '}
                  {dateWords(sameDate.periodEnd)}. Saving again for that date replaces it, and the
                  funder can see that it was replaced.
                </p>
              )}
              {earlier && (
                <p>
                  Your latest report is up to {dateWords(latest.periodEnd)}. Enter what you had
                  spent by the earlier date. What you have spent so far stays as it is.
                </p>
              )}
            </div>
          )}
          <div
            role="region"
            aria-labelledby={captionId}
            tabIndex={0}
            className="overflow-x-auto rounded-lg border border-divider bg-surface px-4 focus-visible:outline-2 focus-visible:outline-focus"
          >
            <table className="w-full sm:min-w-[36rem] border-collapse text-body text-ink">
              <caption id={captionId} className="sr-only">
                Spending against each line of the budget
              </caption>
              <thead>
                <tr className="border-b border-divider text-left text-sm text-muted">
                  <th scope="col" className={cx(cell, 'pl-0 font-medium')}>
                    Budget line
                  </th>
                  <th scope="col" className={cx(number, 'font-medium')}>
                    Agreed
                  </th>
                  <th scope="col" className={cx(cell, 'font-medium')}>
                    Spent so far
                  </th>
                  <th scope="col" className={cx(number, wide, 'font-medium')}>
                    Left
                  </th>
                  <th scope="col" className={cx(number, wide, 'pr-0 font-medium')}>
                    Used
                  </th>
                </tr>
              </thead>
              {groups.map(({ year, indexes }) => {
                const { groupCommitted, groupSpent } = subtotal(indexes);
                return (
                  <tbody key={year ?? 'all'}>
                    {year !== null && (
                      <tr className="border-b border-divider bg-sunken">
                        <th
                          scope="colgroup"
                          colSpan={5}
                          className={cx(cell, 'text-left font-semibold')}
                        >
                          {year}
                        </th>
                      </tr>
                    )}
                    {indexes.map(row)}
                    {year !== null && (
                      <tr className="border-b border-divider text-sm text-muted">
                        <th scope="row" className={cx(cell, 'pl-0 text-left font-medium')}>
                          {year} in all
                        </th>
                        <td className={number}>{pounds(groupCommitted, spend.currency)}</td>
                        <td className={number}>{pounds(groupSpent, spend.currency)}</td>
                        <td className={cx(number, wide)}>
                          <Left
                            spent={groupSpent}
                            committed={groupCommitted}
                            currency={spend.currency}
                          />
                        </td>
                        <td className={cx(number, wide, 'pr-0')}>
                          {used(groupSpent, groupCommitted)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                );
              })}
              <tfoot>
                <tr className="font-semibold">
                  <th scope="row" className={cx(cell, 'pl-0 text-left')}>
                    In all
                  </th>
                  <td className={number}>{pounds(committed, spend.currency)}</td>
                  <td className={number}>{pounds(spent, spend.currency)}</td>
                  <td className={cx(number, wide)}>
                    <Left spent={spent} committed={committed} currency={spend.currency} />
                  </td>
                  <td className={cx(number, wide, 'pr-0')}>{used(spent, committed)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {spend.closed ? (
            <p className="max-w-prose text-body text-ink">
              This grant is closed, so its spending can no longer change.
            </p>
          ) : (
            <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 border-t border-divider bg-canvas px-1 py-3">
              <p className="text-body text-ink tabular-nums">
                Spent in all: <strong>{pounds(spent, spend.currency)}</strong> of{' '}
                {pounds(committed, spend.currency)} ({used(spent, committed)})
              </p>
              <Button
                type="submit"
                variant="primary"
                className="w-full sm:w-auto"
                aria-disabled={pending || undefined}
              >
                Save your spending
              </Button>
            </div>
          )}
        </form>
      )}
      {spend.lines.length > 0 && (
        <Block title="Your spending over time">
          <SpendHistory
            history={spend.history}
            lines={spend.lines}
            work={spend.work}
            agreedMinor={committed}
            currency={spend.currency}
          />
        </Block>
      )}
      <div>
        <Link to={grantPath(application.id)} {...buttonLook('secondary', 'w-full sm:w-auto')}>
          Back to your grant
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Your spending',
      ...placeOf(loaded.application, 'Your spending'),
      intro: (
        <p>
          What {loaded.application.organisation.name} has spent on each line of its budget for{' '}
          {nameOf(loaded.application)}. Update it as you go: each date you report is kept, and the
          funder sees it beside the plan. Saving again for the same date replaces what you said for
          it.
        </p>
      ),
    },
    body: <Spend {...loaded} />,
  };
}

function GrantSpend() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, spend] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicantSpend, { params }),
    ]);
    return { application, spend };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Your spending' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** A grantee's spending against its budget: `/applications/:applicationId/spend`. */
export default function SpendPage() {
  return (
    <ApplyScreen>
      <GrantSpend />
    </ApplyScreen>
  );
}
