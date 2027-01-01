// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The project budget an applicant gives with their application, where its
// round asks for one: what they plan to spend, a line for each category in a
// year or a quarter of it. The budget is saved whole when they select "Save
// budget", and until then lives in this page only. Once the application is
// submitted the page reads the budget back and changes nothing.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import {
  getApplicantBudget,
  getApplication,
  MAX_BUDGET_LINES,
  setApplicantBudget,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantBudget, Application } from '@pixel-scientists/grants/contracts';
import {
  Button,
  CurrencyInput,
  ErrorSummary,
  FormField,
  Input,
  Link,
  Select,
  buttonLook,
  useLeaveGuard,
  useNavigate,
  useParams,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import {
  budgetBody,
  LINE_BOXES,
  lineBox,
  lineBoxFor,
  lineDraftsOf,
  periodOf,
  totalOf,
} from './budgetDraft.ts';
import type { LineDraft } from './budgetDraft.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, nameOf, noApplication, placeOf } from './views.tsx';

interface Loaded {
  application: Application;
  budget: ApplicantBudget;
}

/** An amount in the round's currency (#144). */
const pounds = (amountMinor: number, currency: string) =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** "pounds" for GBP, the code for any other currency. */
const unitWords = (currency: string) => (currency === 'GBP' ? 'pounds' : currency);

const backLook = buttonLook('secondary', 'w-full sm:w-auto');

function Back({ applicationId }: { applicationId: string }) {
  return (
    <Link to={applicationPath(applicationId)} {...backLook}>
      Back to your application
    </Link>
  );
}

/** The budget read back, for an application that can no longer change. */
function ReadBack({ application, budget }: Loaded) {
  return (
    <>
      {budget.lines.length === 0 ? (
        <p className="max-w-prose text-body text-ink">No budget was given with this application.</p>
      ) : (
        <div
          role="region"
          aria-label="Your project budget"
          tabIndex={0}
          className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <table className="w-full max-w-2xl border-collapse text-body text-ink">
            <caption className="sr-only">Your project budget</caption>
            <thead>
              <tr className="border-b border-divider text-left">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Category
                </th>
                <th scope="col" className="py-2 pr-4 font-medium">
                  Period
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {budget.lines.map((line) => (
                <tr key={`${line.category}|${periodOf(line)}`} className="border-b border-divider">
                  <th scope="row" className="py-2 pr-4 text-left font-normal">
                    {line.category}
                  </th>
                  <td className="py-2 pr-4">{periodOf(line)}</td>
                  <td className="py-2 text-right tabular-nums">
                    {pounds(line.plannedMinor, budget.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2} className="py-2 pr-4 text-left font-semibold">
                  Total
                </th>
                <td className="py-2 text-right font-semibold tabular-nums">
                  {pounds(budget.totalMinor, budget.currency)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="max-w-prose text-body text-muted">
        Your application has been sent, so its budget can no longer change here. Send the funder a
        message if it needs to change.
      </p>
      <div>
        <Back applicationId={application.id} />
      </div>
    </>
  );
}

function Editor({ application, budget }: Loaded) {
  const navigate = useNavigate();
  const [initial] = useState(() => JSON.stringify(lineDraftsOf(budget.lines, budget.currency)));
  const [drafts, setDrafts] = useState(() => lineDraftsOf(budget.lines, budget.currency));
  const [done, setDone] = useState(false);
  const opened = useOpened({ updatedAt: budget.updatedAt ?? null });
  const nextKey = useRef(0);
  const focusAfter = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useLeaveGuard(JSON.stringify(drafts) !== initial && !done);

  // Leaves once the save is recorded, so the guard above has let go first.
  useEffect(() => {
    if (done) navigate(applicationPath(application.id));
  }, [done, navigate, application.id]);

  useEffect(() => {
    if (focusAfter.current === null) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  }, [drafts]);

  const form = useSubmit(
    [...drafts.flatMap((_, index) => LINE_BOXES.map((box) => lineBox(index, box))), 'add-line'],
    async () => {
      try {
        const body = budgetBody(drafts);
        const params = { applicationId: application.id };
        await opened((options) => callApi(setApplicantBudget, { params, body }, options));
      } catch (error) {
        if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
        // The API names a field by its path in the request, and the page by the id of its box.
        throw new ProblemError(error.status, error.detail, {
          errors: error.errors.map(({ field, message }) => ({
            field: field.startsWith('body.') ? lineBoxFor(field) : field,
            message,
          })),
        });
      }
      setDone(true);
    },
  );

  const nameOfLine = (line: LineDraft, index: number) =>
    line.category.trim() || `line ${String(index + 1)}`;

  function edit(key: string, patch: Partial<LineDraft>) {
    setDrafts((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }

  function add() {
    if (drafts.length >= MAX_BUDGET_LINES) return;
    nextKey.current += 1;
    const last = drafts.at(-1);
    focusAfter.current = lineBox(drafts.length, 'category');
    setAnnouncement(`Line ${String(drafts.length + 1)} added`);
    setDrafts([
      ...drafts,
      {
        key: `new-${String(nextKey.current)}`,
        category: '',
        year: last?.year ?? String(new Date().getFullYear()),
        quarter: last?.quarter ?? '',
        plannedMinor: null,
      },
    ]);
  }

  function remove(index: number) {
    const line = drafts[index];
    if (line === undefined) return;
    focusAfter.current =
      drafts.length > 1 ? lineBox(Math.min(index, drafts.length - 2), 'category') : 'add-line';
    setAnnouncement(`${nameOfLine(line, index)} removed`);
    setDrafts(drafts.filter((_, position) => position !== index));
  }

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {drafts.length === 0 ? (
        <p className="max-w-prose text-body text-ink">
          No lines yet. Add a line for each kind of cost.
        </p>
      ) : (
        <ol role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {drafts.map((line, index) => (
            <li key={line.key} className="flex flex-wrap items-end gap-x-4 gap-y-3 py-4">
              <FormField
                id={lineBox(index, 'category')}
                label={
                  <>
                    What the money is for<span className="sr-only">, line {index + 1}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'category'))}
                className="min-w-48 flex-1"
              >
                <Input
                  value={line.category}
                  autoComplete="off"
                  maxLength={60}
                  onChange={(event) => {
                    edit(line.key, { category: event.currentTarget.value });
                  }}
                />
              </FormField>
              <FormField
                id={lineBox(index, 'year')}
                label={
                  <>
                    Year<span className="sr-only"> for {nameOfLine(line, index)}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'year'))}
                className="w-24"
              >
                <Input
                  value={line.year}
                  inputMode="numeric"
                  autoComplete="off"
                  className="tabular-nums"
                  onChange={(event) => {
                    edit(line.key, { year: event.currentTarget.value });
                  }}
                />
              </FormField>
              <FormField
                id={lineBox(index, 'quarter')}
                label={
                  <>
                    Part of the year<span className="sr-only"> for {nameOfLine(line, index)}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'quarter'))}
                className="w-40"
              >
                <Select
                  value={line.quarter}
                  onChange={(event) => {
                    edit(line.key, { quarter: event.currentTarget.value });
                  }}
                >
                  <option value="">Whole year</option>
                  {['1', '2', '3', '4'].map((quarter) => (
                    <option key={quarter} value={quarter}>
                      Quarter {quarter}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField
                id={lineBox(index, 'plannedMinor')}
                label={
                  <>
                    Amount<span className="sr-only"> for {nameOfLine(line, index)}</span>
                  </>
                }
                error={form.errorFor(lineBox(index, 'plannedMinor'))}
                className="w-44"
              >
                <CurrencyInput
                  currency={budget.currency}
                  value={line.plannedMinor}
                  onChange={(answer) => {
                    edit(line.key, { plannedMinor: answer });
                  }}
                />
              </FormField>
              <Button
                variant="quiet"
                onClick={() => {
                  remove(index);
                }}
              >
                Remove<span className="sr-only"> {nameOfLine(line, index)}</span>
              </Button>
            </li>
          ))}
        </ol>
      )}
      <div>
        <Button
          id="add-line"
          aria-disabled={drafts.length >= MAX_BUDGET_LINES || undefined}
          onClick={add}
        >
          Add a line
        </Button>
      </div>
      <p className="text-lg font-semibold text-ink">
        Total: <span className="tabular-nums">{pounds(totalOf(drafts), budget.currency)}</span>
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          aria-disabled={form.pending || undefined}
          className="w-full sm:w-auto"
        >
          Save budget
        </Button>
        <Back applicationId={application.id} />
      </div>
    </form>
  );
}

function view(loaded: Loaded): View {
  const { application, budget } = loaded;
  if (budget.request === 'none' && budget.lines.length === 0) {
    return {
      heading: { title: 'Project budget', ...placeOf(application, 'Project budget') },
      body: (
        <Block title="No budget to give">
          <p className="max-w-prose text-body text-ink">
            This application does not ask for a project budget.
          </p>
          <div>
            <Back applicationId={application.id} />
          </div>
        </Block>
      ),
    };
  }
  return {
    heading: {
      title: 'Project budget',
      ...placeOf(application, 'Project budget'),
      intro: budget.canChange ? (
        <>
          <p>
            Say what {nameOf(application)} would pay for. Add a line for each kind of cost, such as
            staff or equipment, in each year. Use quarters if your costs change through the year.
          </p>
          <p>
            Amounts are in {unitWords(budget.currency)}.{' '}
            {budget.request === 'required'
              ? 'You need at least one line before you can send your application.'
              : 'You can send your application without a budget.'}
          </p>
        </>
      ) : (
        <p>The budget you gave with your application for {nameOf(application)}.</p>
      ),
    },
    body: budget.canChange ? <Editor {...loaded} /> : <ReadBack {...loaded} />,
  };
}

function Budget() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, budget] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(getApplicantBudget, { params }),
    ]);
    return { application, budget };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: 'Project budget' }}
      missing={noApplication}
      view={view}
    />
  );
}

/** An application's project budget: `/applications/:applicationId/budget`. */
export default function BudgetPage() {
  return (
    <ApplyScreen>
      <Budget />
    </ApplyScreen>
  );
}
