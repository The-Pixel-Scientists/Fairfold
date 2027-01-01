// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One review: how its members were picked, who has sent their record, and
// what was decided about each. Someone here decides every one.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  DataTable,
  Link,
  PageHeader,
  Panel,
  SaidNotice,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  chosen,
  ConfirmDialog,
  count,
  counted,
  FormDialog,
  naming,
  None,
  Section,
  topField,
  useOpened,
  useParam,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  closeDevelopmentReview,
  decideDevelopmentReview,
  formatAmount,
  formatDay,
  formatDevelopmentYear,
  formatInstantDay,
} from '../contracts/index.ts';
import type { DecideReview, Review, ReviewMember } from '../contracts/index.ts';
import { ReviewTag, useReadsDevelopment } from './development.tsx';
import { loadReview } from './loaders.ts';
import { Gate } from './Page.tsx';
import { DEVELOPMENT_PATH, memberDevelopmentPath, MEMBERSHIP_PATH, REVIEWS_PATH } from './paths.ts';
import { nameOf } from './words.ts';

const outcomes: readonly Readonly<{ value: DecideReview['outcome']; label: string }>[] = [
  { value: 'met', label: 'Met' },
  { value: 'not_met', label: 'Not met' },
  { value: 'returned', label: 'Send it back for more' },
  { value: 'excused', label: 'Excuse them from this review' },
];

function Lines({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="list-disc pl-5">
      {lines.map((line, index) => (
        <li key={index} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}

function DecideDialog({
  review,
  row,
  onSaved,
  onClose,
}: {
  review: Review;
  row: ReviewMember;
  onSaved: (review: Review) => void;
  onClose: () => void;
}) {
  const timeZone = useTenantTimeZone();
  const [outcome, setOutcome] = useState('');
  const [answer, setAnswer] = useState(row.answer);
  const [note, setNote] = useState(row.note);
  const opened = useOpened(row);
  const form = useSubmit(
    ['outcome', 'answer', 'note'],
    naming(topField, async () => {
      const body = {
        outcome: chosen('outcome', outcome, 'Choose what you decided.'),
        answer,
        note,
      };
      const params = { reviewId: review.id, memberId: row.member.id };
      onSaved(await opened((options) => call(decideDevelopmentReview, { params, body }, options)));
    }),
  );
  return (
    <FormDialog
      title={`Decide: ${nameOf(row.member.party)}`}
      description={
        row.sentAt === null
          ? 'They have not sent their record yet, so you can only excuse them.'
          : `They logged ${formatAmount(row.done, review.unit)}${row.target === null ? '' : ` of ${formatAmount(row.target, review.unit)}`}, with ${counted(row.files, 'file', 'files')} of evidence.`
      }
      submit="Save"
      form={form}
      onClose={onClose}
    >
      {row.sentBack !== null && (
        <div className="flex flex-col gap-2 text-body text-ink">
          <h3 className="font-semibold">
            {`It was sent back on ${formatInstantDay(row.sentBack.at, timeZone)}`}
          </h3>
          {row.sentBack.question !== '' && (
            <p className="whitespace-pre-line">{row.sentBack.question}</p>
          )}
          <h3 className="font-semibold">What has changed since</h3>
          {row.sentBack.changes.length === 0 ? (
            <p>Nothing they logged has changed.</p>
          ) : (
            <Lines lines={row.sentBack.changes} />
          )}
        </div>
      )}
      {row.pointedOut.length > 0 && (
        <div className="flex flex-col gap-2 text-body text-ink">
          <h3 className="font-semibold">Look at these again</h3>
          <Lines lines={row.pointedOut} />
        </div>
      )}
      <ChoiceField
        form={form}
        id="outcome"
        label="What you decided"
        value={outcome}
        onChange={setOutcome}
        options={outcomes.filter(({ value }) => row.sentAt !== null || value === 'excused')}
      />
      <AreaField
        form={form}
        id="answer"
        label="What they read (optional)"
        hint="On the portal, beside the outcome."
        value={answer}
        onChange={setAnswer}
      />
      <AreaField
        form={form}
        id="note"
        label="Note for staff (optional)"
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function ReviewView({ initial }: { initial: Review }) {
  const timeZone = useTenantTimeZone();
  const [review, setReview] = useState(initial);
  const [deciding, setDeciding] = useState<ReviewMember | null>(null);
  const [closing, setClosing] = useState(false);
  const [said, setSaid] = useState('');
  const manage = useCan('membership.development.manage') && !review.closed;
  const reads = useReadsDevelopment();
  useRecordTitle(review.title);
  const saved = (next: Review, words: string) => {
    setReview(next);
    setSaid(words);
  };
  const year = Number(review.startsOn.slice(0, 4));
  const undecided = review.waiting + review.toCheck;
  const columns: readonly Column<ReviewMember>[] = [
    {
      key: 'member',
      header: 'Member',
      rowHeader: true,
      cell: (row) => (
        <span className="block max-w-64 min-w-32 wrap-anywhere whitespace-normal">
          <Link to={memberDevelopmentPath(row.member.id, year)}>{nameOf(row.member.party)}</Link>
          {row.member.number !== null && (
            <span className="block text-sm text-muted">{row.member.number}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Where it stands',
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <ReviewTag status={row.status} />
          {row.decidedAt !== null && (
            <span className="text-sm text-muted">
              {`${formatInstantDay(row.decidedAt, timeZone)}, by ${row.decidedBy ?? 'someone no longer here'}`}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'done',
      header: 'Logged',
      align: 'end',
      cell: (row) =>
        `${formatAmount(row.done, '')}${row.target === null ? '' : ` of ${formatAmount(row.target, review.unit)}`}`,
    },
    { key: 'files', header: 'Evidence', align: 'end', cell: (row) => count(row.files) },
    {
      key: 'sent',
      header: 'Sent',
      cell: (row) =>
        row.sentAt === null ? <None words="Not yet" /> : formatInstantDay(row.sentAt, timeZone),
    },
    ...(manage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            cell: (row: ReviewMember) => (
              <Button
                onClick={() => {
                  setDeciding(row);
                }}
              >
                {row.decidedAt === null ? 'Decide' : 'Change'}
                <span className="sr-only">{` for ${nameOf(row.member.party)}`}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader
        title={review.title}
        breadcrumbs={[
          { label: 'Membership', to: MEMBERSHIP_PATH },
          { label: 'Development', ...(reads && { to: DEVELOPMENT_PATH }) },
          { label: 'Reviews', to: REVIEWS_PATH },
          { label: review.title },
        ]}
        eyebrow={review.closed ? <Tag tone="neutral">Closed</Tag> : <Tag tone="success">Open</Tag>}
        description={`Of ${formatDevelopmentYear(review.startsOn, review.endsOn)}. Members reply by ${formatDay(review.replyBy)}.`}
        actions={
          manage && (
            <Button
              disabled={undecided > 0}
              onClick={() => {
                setClosing(true);
              }}
            >
              Close review
            </Button>
          )
        }
      />
      <SaidNotice>{said}</SaidNotice>
      <Stats
        label="Where it stands"
        items={[
          { label: 'Waiting for them', value: count(review.waiting) },
          { label: 'To check', value: count(review.toCheck) },
          { label: 'Met', value: count(review.met) },
          { label: 'Not met', value: count(review.notMet) },
          { label: 'Excused', value: count(review.excused) },
        ]}
      />
      <Section title="Members picked">
        <DataTable
          caption="Members in this review, in the order they were picked"
          captionHidden
          columns={columns}
          rows={review.members}
          rowKey={(row) => row.id}
        />
      </Section>
      <Panel title="How they were picked">
        <SummaryList
          items={[
            {
              term: 'Picked',
              value: `${count(review.sampled)} at random, from ${counted(review.population, 'member', 'members')}`,
            },
            {
              term: 'From',
              value:
                review.grades.length === 0 ? 'Every grade with a target' : review.grades.join(', '),
            },
            {
              term: 'Left out',
              value:
                review.skipYears === 0
                  ? 'Nobody'
                  : `Anyone reviewed in the last ${counted(review.skipYears, 'year', 'years')}`,
            },
            ...(review.words === ''
              ? []
              : [
                  {
                    term: 'What they were asked',
                    value: <span className="whitespace-pre-line">{review.words}</span>,
                  },
                ]),
            {
              term: 'To draw it again',
              value: (
                <span className="[overflow-wrap:anywhere]">
                  {`${review.method}, starting from ${review.seed}`}
                </span>
              ),
            },
          ]}
        />
      </Panel>
      {deciding !== null && (
        <DecideDialog
          key={deciding.id}
          review={review}
          row={deciding}
          onClose={() => {
            setDeciding(null);
          }}
          onSaved={(next) => {
            setDeciding(null);
            saved(next, 'Your decision is saved.');
          }}
        />
      )}
      {closing && (
        <ConfirmDialog
          title="Close this review?"
          description="Nothing in it can be changed after that."
          submit="Close review"
          onClose={() => {
            setClosing(false);
          }}
          action={async () => {
            const next = await call(closeDevelopmentReview, { params: { reviewId: review.id } });
            setClosing(false);
            saved(next, 'The review is closed.');
          }}
        />
      )}
    </>
  );
}

function Loaded() {
  const { state, retry } = useLoad(loadReview, useParam('reviewId'));
  return (
    <WhenLoaded state={state} label="Loading the review" retry={retry}>
      {(review) => <ReviewView key={review.id} initial={review} />}
    </WhenLoaded>
  );
}

export default function ReviewPage() {
  return (
    <Gate permission="membership.development.read" title="Review">
      <Loaded />
    </Gate>
  );
}
