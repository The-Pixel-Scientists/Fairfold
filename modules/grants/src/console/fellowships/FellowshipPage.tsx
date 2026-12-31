// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One fellowship (#119): where the fellow is based and until when, what
// needs doing, their reviews, who supports them, the stipend on the award's
// payment schedule, and every change to the dates since it was set up.

import { call } from '@pixel-scientists/domain/api';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import {
  Button,
  ConfirmButton,
  buttonClassName,
  DataTable,
  EmptyState,
  Link,
  LongText,
  Meter,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  Stats,
  SummaryList,
  Tag,
  useCan,
  useLoad,
  useRecordTitle,
  useWording,
  WhenLoaded,
  useTenantDay,
  SaidNotice,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  fellowshipChangeKinds,
  fellowshipStandings,
  getSubmissionHistory,
  pauseToReturnFrom,
  removeFellowshipPerson,
  removeFellowshipReview,
} from '../../contracts/index.ts';
import type {
  FellowshipChange,
  FellowshipDetail,
  FellowshipPerson,
  FellowshipReview,
  FellowshipView,
} from '../../contracts/index.ts';
import { formatDate, nameOf } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { grantPath } from '../finance/paths.ts';
import { useParam } from '../programme/Page.tsx';
import { ReadPage } from '../submissions/ReadPage.tsx';
import {
  ChangeForm,
  DetailsForm,
  OutcomeForm,
  PersonForm,
  ReviewsForm,
  StipendForm,
} from './forms.tsx';
import type { FormProps } from './forms.tsx';
import {
  FELLOWSHIPS_PATH,
  loadFellowship,
  outcomeTones,
  standingTones,
  useFellowshipWord,
} from './words.ts';

/** The one form open on the page, so ids and focus never clash. */
type Open =
  | { form: 'details' }
  | { form: 'person'; person: FellowshipPerson | null }
  | { form: 'reviews' }
  | { form: 'outcome'; review: FellowshipReview }
  | { form: 'change'; kind: FellowshipChange['kind'] }
  | { form: 'stipend' }
  | null;

interface PartProps {
  view: FellowshipView;
  fellowship: FellowshipDetail;
  open: Open;
  setOpen: (open: Open) => void;
  form: FormProps;
  canChange: boolean;
  today: string;
  /** Runs a change that has no form of its own. */
}

const personName = (person: FellowshipPerson) => person.person.name || 'Name gone';

/** The changes oldest first, as the sums take them; the page shows them newest first. */
const oldestFirst = (fellowship: FellowshipDetail) => [...fellowship.changes].reverse();

function Warnings({ view, fellowship, today }: PartProps) {
  const words = useWording();
  const pause = pauseToReturnFrom(oldestFirst(fellowship));
  const overdue = fellowship.reviews.filter((review) => review.overdue);
  const over = fellowship.standing === 'finished' || fellowship.standing === 'ended_early';
  const { stipend } = view;
  const unscheduled = (stipend.awardMinor ?? 0) - stipend.scheduledMinor;
  const stipendWord = words('fellowship.stipend').toLowerCase();
  const notices = [
    ...(fellowship.standing === 'paused' &&
    pause?.expectedBackOn !== undefined &&
    pause.expectedBackOn !== null &&
    pause.expectedBackOn < today
      ? [
          {
            key: 'back',
            title: `They were expected back on ${formatDate(pause.expectedBackOn)}`,
            detail: 'Record the return, or check when it will be.',
          },
        ]
      : []),
    ...(overdue.length > 0
      ? [
          {
            key: 'review',
            title: overdue.length === 1 ? 'A review is overdue' : 'Several reviews are overdue',
            detail: `${overdue.map(({ title, dueOn }) => `${title}, due ${formatDate(dueOn)}`).join('. ')}.`,
          },
        ]
      : []),
    ...(stipend.afterEndMinor > 0
      ? [
          {
            key: 'after',
            title: `${pounds(stipend.afterEndMinor, stipend.currency)} is due after the last day`,
            detail:
              'The last day moved after these instalments were scheduled. Change them on the grant if they should not be paid.',
          },
        ]
      : []),
    ...(!over && unscheduled > 0 && stipend.changes !== 'never'
      ? [
          {
            key: 'stipend',
            title: `${pounds(unscheduled, stipend.currency)} of the ${stipendWord} has no payment date`,
            detail:
              stipend.changes === 'directly'
                ? 'Lay out the instalments below.'
                : 'The agreement is accepted, so ask for a variation on the grant.',
          },
        ]
      : []),
  ];
  if (notices.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="What needs doing">
      {notices.map(({ key, title, detail }) => (
        <li key={key}>
          <Notice tone="warning" title={title}>
            {detail}
          </Notice>
        </li>
      ))}
    </ul>
  );
}

function Figures({ view, fellowship }: PartProps) {
  const next = fellowship.reviews.find((review) => review.held === null && !review.calledOff);
  const moved = fellowship.endsOn !== fellowship.firstEndsOn;
  return (
    <Stats
      label="The fellowship at a glance"
      items={[
        { label: 'First day', value: formatDate(fellowship.startsOn) },
        {
          label: 'Last day',
          value: formatDate(fellowship.endsOn),
          detail: moved ? `First planned for ${formatDate(fellowship.firstEndsOn)}` : 'As planned',
        },
        {
          label: 'Hours',
          value: `${String(fellowship.timePercent)}%`,
          detail: fellowship.timePercent === 100 ? 'Full time' : 'Of full time',
        },
        {
          label: 'Paid so far',
          value: pounds(view.stipend.paidMinor, view.stipend.currency),
          detail: `Of ${pounds(view.stipend.awardMinor, view.stipend.currency)}`,
        },
        {
          label: 'Next review',
          value: next === undefined ? 'None planned' : formatDate(next.dueOn),
          detail: next?.title,
        },
      ]}
    />
  );
}

function ReviewsPanel({ fellowship, open, setOpen, form, canChange, today }: PartProps) {
  const word = useFellowshipWord();
  return (
    <Panel
      title="Progress reviews"
      actions={
        canChange && open?.form !== 'reviews' ? (
          <Button
            onClick={() => {
              setOpen({ form: 'reviews' });
            }}
          >
            Plan reviews
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {open?.form === 'reviews' && <ReviewsForm {...form} fellowship={fellowship} />}
        {fellowship.reviews.length === 0 ? (
          <p className="text-body text-muted">No reviews are planned yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {fellowship.reviews.map((review) => (
              <li key={review.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <strong className="font-medium text-ink">{review.title}</strong>
                  {review.held === null ? (
                    <Tag tone={review.calledOff ? 'neutral' : review.overdue ? 'danger' : 'info'}>
                      {review.calledOff ? 'Called off' : review.overdue ? 'Overdue' : 'Planned'}
                    </Tag>
                  ) : (
                    <Tag tone={outcomeTones[review.held.outcome] ?? 'neutral'}>
                      {word('outcome', review.held.outcome)}
                    </Tag>
                  )}
                </span>
                <span className="text-sm text-muted">
                  {review.held === null
                    ? review.calledOff
                      ? `Was due ${formatDate(review.dueOn)}, after the last day`
                      : `Due ${formatDate(review.dueOn)}`
                    : `Held ${formatDate(review.held.on)}, recorded by ${nameOf(review.held.recordedBy.name)}`}
                </span>
                {review.held !== null && review.held.note !== '' && (
                  <LongText>{review.held.note}</LongText>
                )}
                {review.held === null &&
                  canChange &&
                  (open?.form === 'outcome' && open.review.id === review.id ? (
                    <OutcomeForm {...form} review={review} today={today} />
                  ) : (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setOpen({ form: 'outcome', review });
                        }}
                      >
                        Record<span className="sr-only"> {review.title}</span>
                      </Button>
                      <ConfirmButton
                        label="Remove"
                        about={review.title}
                        variant="secondary"
                        title={`Remove ${review.title}?`}
                        detail="It is no longer planned, and the date it was due is not kept here."
                        submit="Remove the review"
                        action={() =>
                          call(removeFellowshipReview, {
                            params: {
                              submissionId: form.submissionId,
                              fellowshipReviewId: review.id,
                            },
                          })
                        }
                        onDone={(saved) => {
                          form.onSaved(saved, `${review.title} is no longer planned.`);
                        }}
                      />
                    </span>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function PeoplePanel({ fellowship, open, setOpen, form, canChange }: PartProps) {
  const word = useFellowshipWord();
  return (
    <Panel
      title="Who supports them"
      actions={
        canChange && open?.form !== 'person' ? (
          <Button
            onClick={() => {
              setOpen({ form: 'person', person: null });
            }}
          >
            Add a person
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {open?.form === 'person' && open.person === null && (
          <PersonForm {...form} fellowship={fellowship} person={null} />
        )}
        {fellowship.people.length === 0 ? (
          <p className="text-body text-muted">No supervisor or mentor is recorded yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {fellowship.people.map((person) => (
              <li key={person.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                <span className="flex flex-wrap items-center gap-2">
                  <strong className="font-medium text-ink">{personName(person)}</strong>
                  <Tag tone={person.endsOn === null ? 'info' : 'neutral'}>
                    {word('role', person.role)}
                  </Tag>
                </span>
                <span className="text-sm text-muted">
                  From {formatDate(person.startsOn)}
                  {person.endsOn !== null && ` to ${formatDate(person.endsOn)}`}
                </span>
                {canChange &&
                  (open?.form === 'person' && open.person?.id === person.id ? (
                    <PersonForm {...form} fellowship={fellowship} person={person} />
                  ) : (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => {
                          setOpen({ form: 'person', person });
                        }}
                      >
                        Change<span className="sr-only"> {personName(person)}</span>
                      </Button>
                      <ConfirmButton
                        label="Remove"
                        about={personName(person)}
                        variant="secondary"
                        title={`Remove ${personName(person)} from this fellowship?`}
                        detail="Do this only for somebody added by mistake. For somebody who has left, change them and give the day they left."
                        submit="Remove them"
                        action={() =>
                          call(removeFellowshipPerson, {
                            params: {
                              submissionId: form.submissionId,
                              fellowshipPersonId: person.id,
                            },
                          })
                        }
                        onDone={(saved) => {
                          form.onSaved(saved, `${personName(person)} is removed.`);
                        }}
                      />
                    </span>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function StipendPanel({ view, fellowship, open, setOpen, form, canChange }: PartProps) {
  const words = useWording();
  const { stipend } = view;
  const award = stipend.awardMinor ?? 0;
  const mayLayOut = canChange && stipend.changes === 'directly' && stipend.scheduledMinor < award;
  return (
    <Panel
      title={words('fellowship.stipend')}
      actions={
        <Link to={grantPath(form.submissionId)}>
          See the payments<span className="sr-only"> on the grant</span>
        </Link>
      }
    >
      <div className="flex flex-col gap-4">
        {award > 0 && (
          <>
            <Meter
              label="Scheduled"
              value={stipend.scheduledMinor}
              max={award}
              valueText={`${pounds(stipend.scheduledMinor, stipend.currency)} of ${pounds(award, stipend.currency)}`}
              tone="accent"
            />
            <Meter
              label="Paid"
              value={stipend.paidMinor}
              max={award}
              valueText={`${pounds(stipend.paidMinor, stipend.currency)} of ${pounds(award, stipend.currency)}`}
              tone="success"
            />
          </>
        )}
        {open?.form === 'stipend' ? (
          <StipendForm {...form} fellowship={fellowship} stipend={stipend} />
        ) : (
          mayLayOut && (
            <div>
              <Button
                onClick={() => {
                  setOpen({ form: 'stipend' });
                }}
              >
                Lay out the instalments
              </Button>
            </div>
          )
        )}
      </div>
    </Panel>
  );
}

function ChangesPanel({ fellowship, open, setOpen, form, canChange, today }: PartProps) {
  const tenantDay = useTenantDay();
  const word = useFellowshipWord();
  const pause = pauseToReturnFrom(oldestFirst(fellowship));
  const ended = fellowship.changes[0]?.kind === 'early_end';
  const may = canChange && !ended && open?.form !== 'change';
  const offers: readonly { kind: FellowshipChange['kind']; label: string }[] = [
    { kind: 'extension', label: 'Extend' },
    pause === undefined
      ? { kind: 'pause', label: 'Pause' }
      : { kind: 'return', label: 'Record the return' },
    { kind: 'early_end', label: 'End early' },
  ];
  const columns: readonly Column<FellowshipChange>[] = [
    {
      key: 'what',
      header: 'Change',
      rowHeader: true,
      cell: (change) => (
        <span className="block min-w-28 whitespace-normal">
          {fellowshipChangeKinds[change.kind]}
          <span className="block text-sm text-muted">{word('reason', change.reason)}</span>
        </span>
      ),
    },
    {
      key: 'from',
      header: 'From',
      cell: (change) => (
        <span className="block min-w-28 whitespace-normal">
          {formatDate(change.effectiveOn)}
          {change.kind === 'pause' && ended && change.effectiveOn > fellowship.endsOn ? (
            <span className="block text-sm text-muted">Called off by the early end</span>
          ) : (
            change.expectedBackOn !== null && (
              <span className="block text-sm text-muted">
                Expected back {formatDate(change.expectedBackOn)}
              </span>
            )
          )}
        </span>
      ),
    },
    {
      key: 'end',
      header: 'Last day',
      cell: (change) =>
        change.endsOnAfter === change.endsOnBefore ? (
          <span className="text-muted">Unchanged</span>
        ) : (
          <span className="block min-w-28 whitespace-normal">
            {formatDate(change.endsOnAfter)}
            <span className="block text-sm text-muted">was {formatDate(change.endsOnBefore)}</span>
          </span>
        ),
    },
    {
      key: 'who',
      header: 'Recorded',
      cell: (change) => (
        <span className="block min-w-28 whitespace-normal">
          {nameOf(change.recordedBy.name)}
          <span className="block text-sm text-muted">
            {formatDate(tenantDay(change.recordedAt))}
          </span>
        </span>
      ),
    },
  ];
  return (
    <Panel title="Extensions, pauses and endings">
      <div className="flex flex-col gap-4">
        {may && (
          <div className="flex flex-wrap gap-2">
            {offers.map(({ kind, label }) => (
              <Button
                key={kind}
                onClick={() => {
                  setOpen({ form: 'change', kind });
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {open?.form === 'change' && (
          <ChangeForm
            key={open.kind}
            {...form}
            fellowship={fellowship}
            kind={open.kind}
            pause={pause}
            today={today}
          />
        )}
        {fellowship.changes.length === 0 ? (
          <p className="text-body text-muted">
            Nothing has changed since the fellowship was set up.
          </p>
        ) : (
          <DataTable
            caption="Changes to the dates, the latest first"
            captionHidden
            columns={columns}
            rows={fellowship.changes}
            rowKey={(change) => change.id}
          />
        )}
      </div>
    </Panel>
  );
}

function DetailsPanel({ view, fellowship, open, setOpen, form, canChange }: PartProps) {
  const words = useWording();
  if (open?.form === 'details') {
    return (
      <Panel title="Details">
        <DetailsForm {...form} view={view} />
      </Panel>
    );
  }
  return (
    <Panel
      title="Details"
      actions={
        canChange ? (
          <Button
            onClick={() => {
              setOpen({ form: 'details' });
            }}
          >
            Change<span className="sr-only"> the details</span>
          </Button>
        ) : undefined
      }
    >
      <SummaryList
        items={[
          { term: 'Title', value: fellowship.title || 'Not given' },
          {
            term: words('fellowship.host'),
            value:
              fellowship.host === null
                ? 'None, works independently'
                : fellowship.host.name || 'Name gone',
          },
          { term: 'Cohort', value: fellowship.cohort },
          { term: 'Programme', value: view.submission.programme.title },
          { term: 'Round', value: view.submission.round.title },
        ]}
      />
    </Panel>
  );
}

function History({ submissionId, currency }: { submissionId: string; currency: string }) {
  const load = useCallback(
    (query: RecordHistoryQuery) => call(getSubmissionHistory, { params: { submissionId }, query }),
    [submissionId],
  );
  return <RecordHistory load={load} what="this fellowship" currency={currency} />;
}

function Whole({ submissionId, loaded }: { submissionId: string; loaded: FellowshipView }) {
  const may = useCan('grants.applications.triage');
  const [view, setView] = useState(loaded);
  // A closed award's payments can never change, and the API refuses every
  // change to its fellowship, so the page does not offer one.
  const closed = view.stipend.changes === 'never';
  const canChange = may && !closed;
  const [open, setOpen] = useState<Open>(null);
  const [said, setSaid] = useState('');
  const [saves, setSaves] = useState(0);
  const status = useRef<HTMLElement>(null);
  const today = useTenantToday();
  // The form and the button that saved it are gone, so the keyboard goes to
  // the line that says what happened.
  useEffect(() => {
    if (saves > 0) status.current?.focus();
  }, [saves]);
  const onSaved = (saved: FellowshipView, words: string) => {
    setView(saved);
    setOpen(null);
    setSaves((count) => count + 1);
    setSaid(words);
  };
  const form: FormProps = {
    submissionId,
    onSaved,
    onCancel: () => {
      setOpen(null);
    },
  };
  const { fellowship } = view;
  const messages = <SaidNotice ref={status}>{said}</SaidNotice>;
  if (!view.applies || view.stipend.awardMinor === null) {
    return (
      <EmptyState
        title={view.applies ? 'This application has no award' : 'This award is not a fellowship'}
        headingLevel="h2"
      >
        <p>
          {view.applies
            ? 'A fellowship is set up once a decision awards it an amount.'
            : 'Its programme is of another kind. Change the kind in Programmes to run fellowships in it.'}
        </p>
      </EmptyState>
    );
  }
  if (fellowship === null) {
    return (
      <div className="flex flex-col gap-4">
        {messages}
        {canChange ? (
          open?.form === 'details' ? (
            <DetailsForm {...form} view={view} />
          ) : (
            <EmptyState
              title="This fellowship is not set up yet"
              headingLevel="h2"
              action={
                <Button
                  variant="primary"
                  onClick={() => {
                    setOpen({ form: 'details' });
                  }}
                >
                  Set it up
                </Button>
              }
            >
              <p>
                Give it a host and dates. You can then add supervisors and mentors, plan reviews and
                lay out the stipend.
              </p>
            </EmptyState>
          )
        ) : (
          <EmptyState title="This fellowship is not set up yet" headingLevel="h2">
            <p>
              {may
                ? 'This award is closed, so a fellowship can no longer be set up for it.'
                : 'Someone who can triage submissions sets it up.'}
            </p>
          </EmptyState>
        )}
      </div>
    );
  }
  const props: PartProps = { view, fellowship, open, setOpen, form, canChange, today };
  return (
    <div className="flex flex-col gap-6">
      {messages}
      {may && closed && (
        <Notice
          tone="neutral"
          title="This award is closed, so its fellowship takes no more changes."
        />
      )}
      <Figures {...props} />
      <Warnings {...props} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-6">
          <ReviewsPanel {...props} />
          <ChangesPanel {...props} />
          <StipendPanel {...props} />
        </div>
        <div className="flex flex-col gap-6">
          <DetailsPanel {...props} />
          <PeoplePanel {...props} />
          <History key={saves} submissionId={submissionId} currency={view.stipend.currency} />
        </div>
      </div>
    </div>
  );
}

function Fellowship({ submissionId }: { submissionId: string }) {
  const { state, retry } = useLoad(loadFellowship, submissionId);
  const loaded = state.status === 'ready' ? state.value : null;
  const name = loaded === null ? 'Fellowship' : loaded.submission.fellow.name || 'Name gone';
  const standing = loaded?.fellowship?.standing;
  useRecordTitle(loaded === null ? undefined : name);
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Fellowships', to: FELLOWSHIPS_PATH }, { label: name }]}
        title={name}
        eyebrow={
          loaded && (
            <>
              {standing !== undefined && (
                <Tag tone={standingTones[standing]}>{fellowshipStandings[standing]}</Tag>
              )}
              <span>{loaded.fellowship?.title || loaded.submission.programme.title}</span>
            </>
          )
        }
        actions={
          <Link to={grantPath(submissionId)} className={buttonClassName('secondary')}>
            Open the grant
          </Link>
        }
      />
      <WhenLoaded state={state} label="Loading the fellowship" retry={retry}>
        {(value) => <Whole submissionId={submissionId} loaded={value} />}
      </WhenLoaded>
    </>
  );
}

/** One fellowship, for anyone who can read submissions; changed by those who triage. */
export default function FellowshipPage() {
  const submissionId = useParam('submissionId');
  return (
    <ReadPage title="Fellowship">
      <Fellowship submissionId={submissionId} />
    </ReadPage>
  );
}
