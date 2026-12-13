// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a grantee has spent against each line of its budget, once its award
// is released: each line's planned amount, what the award contracted, and a
// box for what has been spent so far. Saving sends every line. Once the
// award is closed, the page shows the figures and nothing to change.

import { ProblemError } from '@pixel-scientists/domain/api';
import { formatMoney } from '@pixel-scientists/domain/platform';
import {
  getApplication,
  getApplicantSpend,
  reportApplicantSpend,
} from '@pixel-scientists/grants/contracts';
import type { ApplicantSpend, Application } from '@pixel-scientists/grants/contracts';
import {
  Button,
  CurrencyInput,
  ErrorSummary,
  FormField,
  Link,
  buttonClassName,
  useParams,
} from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { applicationPath } from '../paths.ts';
import { periodOf } from './budgetDraft.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { crumbs, loadingApplication, nameOf, noApplication } from './views.tsx';

interface Loaded {
  application: Application;
  spend: ApplicantSpend;
}

const pounds = (amountMinor: number | null) =>
  amountMinor === null ? 'Not set' : formatMoney({ amountMinor, currency: 'GBP' });

const box = (index: number) => `spend-${String(index)}`;
const notSaved = 'Your spending was not saved. Check your connection and select Save again.';

/** What CurrencyInput holds: an amount, or what was typed when it is not one, or null. */
const amountOf = (value: unknown): number | null | undefined => {
  if (value === null || value === '') return null;
  if (typeof value === 'object' && 'amountMinor' in value) {
    const { amountMinor } = value;
    if (typeof amountMinor === 'number') return amountMinor;
  }
  return undefined;
};

function Spend({ application, spend: first }: Loaded) {
  const [spend, setSpend] = useState(first);
  const [drafts, setDrafts] = useState<unknown[]>(() =>
    first.lines.map((line) =>
      line.actualMinor === null ? null : { amountMinor: line.actualMinor, currency: 'GBP' },
    ),
  );
  const [problems, setProblems] = useState<{ fieldId: string; message: string }[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');

  async function save() {
    if (pending) return;
    setNotice('');
    const found: { fieldId: string; message: string }[] = [];
    const lines = spend.lines.map((line, index) => {
      const actualMinor = amountOf(drafts[index]);
      if (actualMinor === undefined) {
        found.push({
          fieldId: box(index),
          message: `Enter the amount spent on ${line.category}, such as 1250 or 1250.50.`,
        });
      }
      return { id: line.id, actualMinor: actualMinor ?? null };
    });
    if (found.length > 0) {
      setProblems(found);
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      setSpend(
        await callApi(reportApplicantSpend, {
          params: { applicationId: application.id },
          body: { lines },
        }),
      );
      setProblems([]);
      setNotice('Your spending is saved. The funder can see it.');
    } catch (error) {
      setProblems([
        { fieldId: box(0), message: error instanceof ProblemError ? error.detail : notSaved },
      ]);
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  const errorFor = (index: number) =>
    problems.find((problem) => problem.fieldId === box(index))?.message;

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
          <ol role="list" className="flex flex-col gap-4">
            {spend.lines.map((line, index) => (
              <li key={line.id}>
                <Block title={`${line.category}, ${periodOf(line)}`}>
                  <div className="flex flex-col gap-3">
                    <p className="text-body text-ink">
                      Planned {pounds(line.plannedMinor)}
                      {line.contractedMinor !== null && `. Agreed ${pounds(line.contractedMinor)}`}.
                    </p>
                    {spend.closed ? (
                      <p className="text-body text-ink">Spent {pounds(line.actualMinor)}.</p>
                    ) : (
                      <FormField
                        id={box(index)}
                        label={
                          <>
                            Spent so far{' '}
                            <span className="sr-only">
                              on {line.category}, {periodOf(line)}
                            </span>
                          </>
                        }
                        hint="Leave it empty if you have spent nothing on this yet."
                        error={errorFor(index)}
                        className="w-56"
                      >
                        <CurrencyInput
                          value={drafts[index] ?? null}
                          onChange={(value) => {
                            setDrafts((current) =>
                              current.map((draft, at) => (at === index ? value : draft)),
                            );
                          }}
                        />
                      </FormField>
                    )}
                  </div>
                </Block>
              </li>
            ))}
          </ol>
          <p className="text-body text-ink">
            Spent in all: {pounds(spend.totals.actualMinor)} of{' '}
            {pounds(spend.totals.contractedMinor)}.
          </p>
          {spend.closed ? (
            <p className="max-w-prose text-body text-ink">
              This grant is closed, so its spending can no longer change.
            </p>
          ) : (
            <div>
              <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
                Save your spending
              </Button>
            </div>
          )}
        </form>
      )}
      <div>
        <Link
          to={applicationPath(application.id)}
          className={buttonClassName('secondary', 'w-full sm:w-auto')}
        >
          Back to your application
        </Link>
      </div>
    </>
  );
}

function view(loaded: Loaded): View {
  return {
    heading: {
      title: 'Your spending',
      breadcrumbs: crumbs(loaded.application, 'Your spending'),
      intro: (
        <p>
          What {nameOf(loaded.application)} has spent on each line of its budget. Update it as you
          go: the funder sees it beside the plan.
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
