// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee asking to change their grant (#242): more time, moving money
// between budget lines, a different award, a later report or another change,
// with what they want and why, in the funder's own names for each. Each ask shows where it stands and, once the funder
// answers, the reply. An ask the funder has not answered can be withdrawn.
// The applicant, and colleagues they let submit, may ask; other colleagues
// read.

import { ProblemError } from '@pixel-scientists/domain/api';
import { dateFormatOf, formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import {
  askForVariation,
  getApplication,
  listApplicantVariationRequests,
  labelInSentence,
  variationRequestStates,
  withdrawVariationRequest,
} from '@pixel-scientists/grants/contracts';
import type {
  Application,
  VariationRequest,
  VariationRequestKind,
  VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import {
  Button,
  CurrencyInput,
  DateInput,
  Dialog,
  ErrorSummary,
  FormField,
  Link,
  RadioGroup,
  Select,
  Tag,
  Textarea,
  buttonLook,
  useParams,
} from '@pixel-scientists/ui';
import type { TagTone } from '@pixel-scientists/ui';
import { useCallback, useState } from 'react';

import { callApi } from '../api.ts';
import { useRead } from '../party/useRead.ts';
import { grantPath } from '../paths.ts';
import { dateOf } from './format.ts';
import { ApplyPage, ApplyScreen, Block } from './parts.tsx';
import type { View } from './parts.tsx';
import { loadingApplication, noApplication, placeOf } from './views.tsx';

const TITLE = 'Changes to your grant';

interface Loaded {
  application: Application;
  list: VariationRequestList;
}

const tones: Record<VariationRequest['state'], TagTone> = {
  waiting: 'warning',
  accepted: 'success',
  declined: 'neutral',
  withdrawn: 'neutral',
};

const notSent = 'Your ask was not sent. Check your connection and try again.';

const problemOf = (error: unknown) =>
  error instanceof ProblemError && error.status >= 400 && error.status < 500
    ? error.detail
    : notSent;

const dayWords = (day: string) =>
  dateFormatOf({ dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00Z`));

const isDay = (day: string | null): day is string =>
  day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day);

interface Errors {
  kind?: string;
  details?: string;
  report?: string;
  dueOn?: string;
  endOn?: string;
  amount?: string;
  form?: string;
}

function Ask({
  applicationId,
  award,
  kinds,
  reports,
  onAsked,
}: {
  applicationId: string;
  award: NonNullable<VariationRequestList['award']>;
  kinds: VariationRequestList['kinds'];
  reports: VariationRequestList['reports'];
  onAsked: (list: VariationRequestList) => void;
}) {
  const [kind, setKind] = useState<VariationRequestKind | ''>('');
  const [details, setDetails] = useState('');
  const [reportId, setReportId] = useState('');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [endOn, setEndOn] = useState<string | null>(null);
  const [amount, setAmount] = useState<unknown>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const currency = isCurrency(award.currency) ? award.currency : 'GBP';

  function check(): Errors {
    const found: Errors = {};
    if (kind === '') found.kind = 'Choose what you want to change.';
    if (details.trim() === '') found.details = 'Say what you want to change and why.';
    if (kind === 'report' && reportId === '') found.report = 'Choose the report.';
    if (kind === 'report' && !isDay(dueOn)) found.dueOn = 'Enter the new date for the report.';
    if (kind === 'time' && !isDay(endOn)) {
      found.endOn = 'Enter the date you would now finish by.';
    }
    if (
      kind === 'amount' &&
      (typeof amount !== 'object' || amount === null || !('amountMinor' in amount))
    ) {
      found.amount = 'Enter the award you are asking for.';
    }
    return found;
  }

  async function ask() {
    if (pending) return;
    const found = check();
    if (Object.keys(found).length > 0 || kind === '') {
      setErrors(found);
      setAttempt((count) => count + 1);
      return;
    }
    setPending(true);
    try {
      const amountMinor =
        kind === 'amount' &&
        typeof amount === 'object' &&
        amount !== null &&
        'amountMinor' in amount
          ? Number(amount.amountMinor)
          : null;
      onAsked(
        await callApi(askForVariation, {
          params: { applicationId },
          body: {
            kind,
            details: details.trim(),
            reportId: kind === 'report' ? reportId : null,
            proposedDueOn: kind === 'report' ? dueOn : null,
            proposedEndOn: kind === 'time' ? endOn : null,
            proposedAwardMinor: amountMinor,
          },
        }),
      );
      setKind('');
      setDetails('');
      setReportId('');
      setDueOn(null);
      setEndOn(null);
      setAmount(null);
      setErrors({});
    } catch (error) {
      setErrors({ form: problemOf(error) });
      setAttempt((count) => count + 1);
    } finally {
      setPending(false);
    }
  }

  const summary = [
    ...(errors.form === undefined ? [] : [{ fieldId: 'change-kind', message: errors.form }]),
    ...(errors.kind === undefined ? [] : [{ fieldId: 'change-kind', message: errors.kind }]),
    ...(errors.report === undefined ? [] : [{ fieldId: 'change-report', message: errors.report }]),
    ...(errors.dueOn === undefined ? [] : [{ fieldId: 'change-due', message: errors.dueOn }]),
    ...(errors.endOn === undefined ? [] : [{ fieldId: 'change-end', message: errors.endOn }]),
    ...(errors.amount === undefined ? [] : [{ fieldId: 'change-amount', message: errors.amount }]),
    ...(errors.details === undefined
      ? []
      : [{ fieldId: 'change-details', message: errors.details }]),
  ];

  return (
    <form
      noValidate
      className="flex max-w-prose flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void ask();
      }}
    >
      <ErrorSummary key={attempt} errors={summary} />
      <RadioGroup
        id="change-kind"
        name="change-kind"
        legend="What do you want to change?"
        value={kind}
        onValueChange={(value) => {
          setKind(value as VariationRequestKind);
        }}
        options={kinds.map((one) => ({
          value: one.kind,
          label: one.label,
          hint: one.about || undefined,
        }))}
        error={errors.kind}
      />
      {kind === 'report' && (
        <>
          <FormField id="change-report" label="Which report?" error={errors.report}>
            <Select
              value={reportId}
              onChange={(event) => {
                setReportId(event.currentTarget.value);
              }}
            >
              <option value="">Choose a report</option>
              {reports.map((report) => (
                <option key={report.id} value={report.id}>
                  {report.title}, due {dayWords(report.dueOn)}
                </option>
              ))}
            </Select>
          </FormField>
          <DateInput
            id="change-due"
            legend="When would you now send it?"
            value={dueOn}
            onChange={setDueOn}
            error={errors.dueOn}
          />
        </>
      )}
      {kind === 'time' && (
        <DateInput
          id="change-end"
          legend="When would you now finish?"
          hint="For example, 30 9 2027."
          value={endOn}
          onChange={setEndOn}
          error={errors.endOn}
        />
      )}
      {kind === 'amount' && (
        <FormField
          id="change-amount"
          label="The award you are asking for"
          hint={`Your award is ${formatMoney({ amountMinor: award.amountMinor, currency })} now.`}
          error={errors.amount}
        >
          <CurrencyInput value={amount} onChange={setAmount} currency={currency} />
        </FormField>
      )}
      <FormField
        id="change-details"
        label="What do you want to change, and why?"
        hint="The funder reads this with the rest of your messages. Up to 4,000 characters."
        error={errors.details}
      >
        <Textarea
          rows={6}
          value={details}
          onChange={(event) => {
            setDetails(event.currentTarget.value);
          }}
        />
      </FormField>
      <div>
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          {pending ? 'Sending…' : 'Send your ask'}
        </Button>
      </div>
    </form>
  );
}

function proposalOf(request: VariationRequest, currency: string): string | null {
  if (request.proposedDueOn !== null) {
    const day = dayWords(request.proposedDueOn);
    return request.report === null ? `To ${day}` : `${request.report.title}, to ${day}`;
  }
  if (request.proposedEndOn !== null) return `To finish by ${dayWords(request.proposedEndOn)}`;
  if (request.proposedAwardMinor !== null) {
    return `For an award of ${formatMoney({
      amountMinor: request.proposedAwardMinor,
      currency: isCurrency(currency) ? currency : 'GBP',
    })}`;
  }
  return null;
}

function Requests({
  application,
  list,
  onChanged,
}: {
  application: Application;
  list: VariationRequestList;
  onChanged: (list: VariationRequestList, notice: string) => void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // The ask being withdrawn, while the applicant is asked if they are sure: it cannot be undone.
  const [leaving, setLeaving] = useState<VariationRequest | null>(null);
  const currency = list.award?.currency ?? 'GBP';

  async function withdraw(request: VariationRequest) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      const next = await callApi(withdrawVariationRequest, {
        params: { applicationId: application.id, requestId: request.id },
      });
      setLeaving(null);
      onChanged(next, 'You have withdrawn your ask.');
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Block title="Your asks">
      <Dialog
        open={leaving !== null}
        onOpenChange={(next) => {
          if (!next && !pending) setLeaving(null);
        }}
        title="Withdraw this ask?"
        description={
          <p>
            The funder will not answer your ask
            {leaving === null ? '' : ` for ${labelInSentence(leaving.label)}`}. You cannot undo
            this, but you can ask again.
          </p>
        }
        actions={
          <>
            <Button
              variant="danger"
              aria-disabled={pending || undefined}
              onClick={() => {
                if (leaving !== null) void withdraw(leaving);
              }}
            >
              {pending ? 'Withdrawing…' : 'Withdraw this ask'}
            </Button>
            <Button
              variant="primary"
              data-autofocus
              onClick={() => {
                if (!pending) setLeaving(null);
              }}
            >
              Keep my ask
            </Button>
          </>
        }
      >
        {problem !== null && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </Dialog>
      <ul role="list" aria-label="Your asks" className="flex flex-col divide-y divide-divider">
        {list.requests.map((request) => {
          const proposal = proposalOf(request, currency);
          return (
            <li key={request.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-4">
                <span className="min-w-0 sm:flex-1">
                  <span className="block font-medium text-ink">{request.label}</span>
                  <span className="block text-sm text-muted">
                    Asked {dateOf(request.requestedAt)}
                    {request.by === null ? '' : ` by ${request.by}`}
                    {proposal === null ? '' : `. ${proposal}`}
                  </span>
                </span>
                <Tag tone={tones[request.state]}>{variationRequestStates[request.state]}</Tag>
              </div>
              {request.details !== '' && (
                <p className="max-w-prose whitespace-pre-line text-body text-ink">
                  {request.details}
                </p>
              )}
              {request.reply !== null && (
                <div className="max-w-prose rounded-md border border-divider bg-surface p-4">
                  <p className="text-sm font-medium text-muted">
                    The funder’s answer
                    {request.decidedAt === null ? '' : `, ${dateOf(request.decidedAt)}`}
                  </p>
                  <p className="whitespace-pre-line text-body text-ink">{request.reply}</p>
                </div>
              )}
              {request.state === 'waiting' && list.mayAsk && (
                <div>
                  <Button
                    className="w-full sm:w-auto"
                    onClick={() => {
                      setProblem(null);
                      setLeaving(request);
                    }}
                  >
                    Withdraw this ask
                    <span className="sr-only"> for {labelInSentence(request.label)}</span>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Block>
  );
}

function Changes({ application, list: first }: Loaded) {
  const [list, setList] = useState(first);
  const [notice, setNotice] = useState('');
  // With no report still to send, there is no date to move.
  const kinds = list.kinds.filter(({ kind }) => kind !== 'report' || list.reports.length > 0);
  return (
    <>
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {list.requests.length > 0 && (
        <Requests
          application={application}
          list={list}
          onChanged={(next, words) => {
            setList(next);
            setNotice(words);
          }}
        />
      )}
      {list.open && list.mayAsk && list.award !== null && kinds.length > 0 ? (
        <Block title="Ask for a change">
          <p className="max-w-prose text-body text-ink">
            Tell the funder what you need and why. They will reply here, and we will email you when
            they do. Any change they agree goes through their own approval before it takes effect.
          </p>
          <Ask
            applicationId={application.id}
            award={list.award}
            kinds={kinds}
            reports={list.reports}
            onAsked={(next) => {
              setList(next);
              setNotice('Your ask is with the funder. We will email you when they reply.');
            }}
          />
        </Block>
      ) : (
        <Block title="Ask for a change">
          <p className="max-w-prose text-body text-ink">
            {!list.open
              ? 'You can ask for a change once your grant has started, until it closes.'
              : list.mayAsk
                ? 'Your funder does not take asks here. Write to them in your messages instead.'
                : 'Only the applicant, or a colleague they let submit, can ask the funder for a change.'}
          </p>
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
      title: TITLE,
      ...placeOf(loaded.application, TITLE),
      intro: <p>Ask the funder for more time, to move money, or for another change.</p>,
    },
    body: <Changes {...loaded} />,
  };
}

function Page() {
  const { applicationId = '' } = useParams();
  const read = useCallback(async (): Promise<Loaded> => {
    const params = { applicationId };
    const [application, list] = await Promise.all([
      callApi(getApplication, { params }),
      callApi(listApplicantVariationRequests, { params }),
    ]);
    return { application, list };
  }, [applicationId]);
  const { read: loaded, retry } = useRead(read);
  return (
    <ApplyPage
      read={loaded}
      retry={retry}
      loading={{ ...loadingApplication, title: TITLE }}
      missing={noApplication}
      view={view}
    />
  );
}

/** A grantee's asks to change their grant: `/applications/:applicationId/changes`. */
export default function ChangesPage() {
  return (
    <ApplyScreen>
      <Page />
    </ApplyScreen>
  );
}
