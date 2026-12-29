// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's start, end and award at the top of its page, each as first
// agreed, as agreed now and as it happened (ADR 0098). Staff who record
// decisions change the dates here: directly until the grantee accepts the
// agreement, and then by asking for new ones, which somebody else approves
// where every variation is approved. Its payments, budget and reports show
// the same three in their own panels.

import {
  Button,
  DataTable,
  DateInput,
  ErrorSummary,
  FormField,
  Link,
  Panel,
  Textarea,
  useCan,
  useSubmit,
  useTenantDay,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { grantDatesInputSchema, newDatesInputSchema } from '../../contracts/index.ts';
import type { Award, Terms } from '../../contracts/index.ts';
import { naming, refuseUnless } from '../programme/problems.ts';
import { submissionPath } from '../submissions/paths.ts';
import { pounds } from './drafts.ts';
import { ShortDate } from './ShortDate.tsx';
import {
  askForDates,
  firstOf,
  newDatesWords,
  NOT_RECORDED,
  originalNote,
  saveGrantDates,
} from './terms.ts';

interface Row {
  readonly key: string;
  readonly what: string;
  readonly original: ReactNode;
  readonly agreed: ReactNode;
  readonly actual: ReactNode;
}

const muted = (words: string) => <span className="text-muted">{words}</span>;

const day = (date: string | null, none: string) =>
  date === null ? muted(none) : <ShortDate date={date} />;

function rowsOf(terms: Terms, today: string): Row[] {
  const { startsOn, endsOn } = terms.dates;
  const money = (minor: number | null) =>
    minor === null ? muted(NOT_RECORDED) : pounds(minor, terms.currency);
  // A day still to come has not happened; one gone by with nothing written down is not recorded.
  const actual = (date: string | null, agreed: string | null) =>
    day(date, agreed !== null && agreed <= today ? NOT_RECORDED : 'Not yet');
  // A fellowship keeps its own first dates, whatever else has been agreed.
  const first = (date: string | null, agreed: string | null) =>
    day(terms.dates.heldBy === 'fellowship' ? date : firstOf(terms, date, agreed), NOT_RECORDED);
  return [
    {
      key: 'starts',
      what: 'Starts',
      original: first(startsOn.original, startsOn.agreed),
      agreed: day(startsOn.agreed, NOT_RECORDED),
      actual: actual(startsOn.actual, startsOn.agreed),
    },
    {
      key: 'ends',
      what: 'Ends',
      original: first(endsOn.original, endsOn.agreed),
      agreed: day(endsOn.agreed, NOT_RECORDED),
      actual: actual(endsOn.actual, endsOn.agreed),
    },
    {
      key: 'award',
      what: 'Award',
      original: money(terms.award.originalMinor),
      agreed: money(terms.award.agreedMinor),
      actual: (
        <>
          {pounds(terms.award.actualMinor, terms.currency)}{' '}
          <span className="text-sm text-muted">paid</span>
        </>
      ),
    },
  ];
}

const cell = (content: ReactNode) => <span className="block whitespace-normal">{content}</span>;

const columns: readonly Column<Row>[] = [
  {
    key: 'what',
    header: <span className="sr-only">What</span>,
    rowHeader: true,
    cell: (row) => row.what,
  },
  { key: 'original', header: 'Original', cell: (row) => cell(row.original) },
  { key: 'agreed', header: 'Agreed now', cell: (row) => cell(row.agreed) },
  { key: 'actual', header: 'Actual', cell: (row) => cell(row.actual) },
];

const FIELDS = {
  'original.startsOn': 'grant-first-starts',
  'original.endsOn': 'grant-first-ends',
  startsOn: 'grant-starts',
  endsOn: 'grant-ends',
  startedOn: 'grant-started',
  endedOn: 'grant-ended',
} as const;

/** The id of the box a problem is about. */
const boxFor = (field: string): string => {
  const name = field.replace(/^body\./, '');
  return name in FIELDS ? FIELDS[name as keyof typeof FIELDS] : FIELDS.endsOn;
};

const order: readonly string[] = Object.keys(FIELDS);
const rank = (field: string) => order.indexOf(field.replace(/^body\./, ''));

function DateGroup({
  legend,
  about,
  children,
}: {
  legend: string;
  about: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-body font-semibold text-ink">{legend}</legend>
      <p className="max-w-prose text-body text-muted">{about}</p>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">{children}</div>
    </fieldset>
  );
}

function DatesForm({
  submissionId,
  terms,
  onSaved,
  onCancel,
}: {
  submissionId: string;
  terms: Terms;
  onSaved: (terms: Terms) => void;
  onCancel: () => void;
}) {
  const { dates } = terms;
  const opened = useOpened(terms);
  const [draft, setDraft] = useState({
    firstStarts: dates.startsOn.original,
    firstEnds: dates.endsOn.original,
    startsOn: dates.startsOn.agreed,
    endsOn: dates.endsOn.agreed,
    startedOn: dates.startsOn.actual,
    endedOn: dates.endsOn.actual,
  });
  // An agreed date already recorded changes here only until the grantee has
  // accepted; one nobody recorded may always be filled in.
  const open = (agreed: string | null) =>
    dates.heldBy === 'grant' && (dates.change === 'directly' || agreed === null);
  const form = useSubmit(
    Object.values(FIELDS),
    naming(boxFor, async () => {
      const body = {
        startsOn: draft.startsOn,
        endsOn: draft.endsOn,
        startedOn: draft.startedOn,
        endedOn: draft.endedOn,
        ...(dates.mayEnterOriginal
          ? { original: { startsOn: draft.firstStarts, endsOn: draft.firstEnds } }
          : {}),
      };
      refuseUnless(grantDatesInputSchema, body, [], rank);
      onSaved(await opened((options) => saveGrantDates(submissionId, body, options)));
    }),
  );
  const box = (key: keyof typeof draft, id: string, legend: string) => (
    <DateInput
      id={id}
      legend={legend}
      value={draft[key]}
      error={form.errorFor(id)}
      onChange={(answer) => {
        setDraft((now) => ({ ...now, [key]: answer }));
      }}
    />
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-6">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      {dates.mayEnterOriginal && (
        <DateGroup
          legend="Original"
          about="Nobody recorded the dates first agreed on this grant. Enter them if you know them, or leave them empty."
        >
          {box('firstStarts', FIELDS['original.startsOn'], 'First agreed start')}
          {box('firstEnds', FIELDS['original.endsOn'], 'First agreed end')}
        </DateGroup>
      )}
      {(open(dates.startsOn.agreed) || open(dates.endsOn.agreed)) && (
        <DateGroup legend="Agreed now" about="When the grant is agreed to start and end.">
          {open(dates.startsOn.agreed) && box('startsOn', FIELDS.startsOn, 'Agreed start')}
          {open(dates.endsOn.agreed) && box('endsOn', FIELDS.endsOn, 'Agreed end')}
        </DateGroup>
      )}
      <DateGroup
        legend="Actual"
        about="The days the work did start and end. Leave a day empty until it comes."
      >
        {box('startedOn', FIELDS.startedOn, 'Actual start')}
        {box('endedOn', FIELDS.endedOn, 'Actual end')}
      </DateGroup>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Save the dates
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const NEW_DATES = {
  startsOn: 'new-starts',
  endsOn: 'new-ends',
  reason: 'new-dates-reason',
} as const;

function NewDatesForm({
  submissionId,
  terms,
  onAsked,
  onCancel,
}: {
  submissionId: string;
  terms: Terms;
  onAsked: (award: Award) => void;
  onCancel: () => void;
}) {
  const now = terms.dates;
  const [startsOn, setStartsOn] = useState(now.startsOn.agreed);
  const [endsOn, setEndsOn] = useState(now.endsOn.agreed);
  const [reason, setReason] = useState('');
  const form = useSubmit(
    Object.values(NEW_DATES),
    naming(
      (field) => {
        const name = field.replace(/^body\./, '');
        return name in NEW_DATES ? NEW_DATES[name as keyof typeof NEW_DATES] : NEW_DATES.endsOn;
      },
      async () => {
        const body = { startsOn, endsOn: endsOn ?? '', reason };
        refuseUnless(newDatesInputSchema, body, [], (field) =>
          Object.keys(NEW_DATES).indexOf(field.replace(/^body\./, '')),
        );
        onAsked(await askForDates(submissionId, body));
      },
    ),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <p className="max-w-prose text-body text-ink">
        The grantee has accepted the agreement, so somebody else approves new dates. The original
        dates, the award and its payments stay as they are.
      </p>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <DateInput
          id={NEW_DATES.startsOn}
          legend="New start"
          value={startsOn}
          error={form.errorFor(NEW_DATES.startsOn)}
          onChange={setStartsOn}
        />
        <DateInput
          id={NEW_DATES.endsOn}
          legend="New end"
          value={endsOn}
          error={form.errorFor(NEW_DATES.endsOn)}
          onChange={setEndsOn}
        />
      </div>
      <FormField
        id={NEW_DATES.reason}
        label="Why the dates are changing"
        hint="Approvers read this. Say what changed and what the grantee asked for."
        error={form.errorFor(NEW_DATES.reason)}
      >
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
          Ask for approval
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function TermsPanel({
  submissionId,
  terms,
  award,
  today,
  onTerms,
  onAward,
}: {
  submissionId: string;
  terms: Terms;
  award: Award;
  today: string;
  onTerms: (terms: Terms) => void;
  onAward: (award: Award) => void;
}) {
  const tenantDay = useTenantDay();
  const canChange = useCan('grants.decisions.record');
  const [doing, setDoing] = useState<'dates' | 'new' | null>(null);
  const [notice, setNotice] = useState('');
  const { dates } = terms;
  const waiting = award.variations.find(
    (variation) =>
      variation.dates !== null &&
      (variation.status === 'waiting' || variation.status === 'approved'),
  );
  const start = (what: 'dates' | 'new') => {
    setNotice('');
    setDoing(what);
  };
  const cancel = () => {
    setDoing(null);
  };
  const recorded = dates.startsOn.agreed !== null || dates.endsOn.agreed !== null;
  return (
    <Panel title="Original, agreed and actual">
      <div className="flex flex-col gap-4">
        <p role="status" className="text-body text-ink empty:hidden">
          {notice}
        </p>
        <DataTable
          caption="The grant’s dates and award as first agreed, as agreed now and as they happened"
          captionHidden
          columns={columns}
          rows={rowsOf(terms, today)}
          rowKey={(row) => row.key}
        />
        <p className="max-w-prose text-sm text-muted">
          {originalNote(terms, tenantDay)}
          {dates.heldBy === 'fellowship' &&
            ' The start and end come from the fellowship, and change there.'}
        </p>
        {waiting !== undefined && waiting.dates !== null && (
          <p className="text-body text-ink">
            New dates are waiting: {newDatesWords(waiting.dates)}.{' '}
            <Link to={`${submissionPath(submissionId)}#finance`}>
              {waiting.status === 'waiting' ? 'Decide on the new dates' : 'Apply the new dates'}
            </Link>
          </p>
        )}
        {doing === 'dates' && (
          <DatesForm
            submissionId={submissionId}
            terms={terms}
            onSaved={(next) => {
              onTerms(next);
              setDoing(null);
              setNotice('Dates saved.');
            }}
            onCancel={cancel}
          />
        )}
        {doing === 'new' && (
          <NewDatesForm
            submissionId={submissionId}
            terms={terms}
            onAsked={(next) => {
              onAward(next);
              setDoing(null);
              setNotice('New dates asked for. They apply once somebody else approves them.');
            }}
            onCancel={cancel}
          />
        )}
        {canChange && doing === null && (
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={() => {
                start('dates');
              }}
            >
              {recorded ? 'Record the dates' : 'Add the dates'}
            </Button>
            {dates.change === 'by_variation' && recorded && waiting === undefined && (
              <Button
                onClick={() => {
                  start('new');
                }}
              >
                Ask for new dates
              </Button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
