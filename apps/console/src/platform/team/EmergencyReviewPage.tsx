// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One use of emergency access, for whoever checks it: who opened what kind of
// record, why in their own words, and everything they did with it. It never
// says which record, since the reader may not be on it.

import { messages } from '@pixel-scientists/domain/platform';
import { auditActionLabel } from '@pixel-scientists/domain/platform/audit-log';
import { readBreakGlassReview, reviewBreakGlass } from '@pixel-scientists/domain/platform/team';
import type { BreakGlassOutcome } from '@pixel-scientists/domain/platform/team';
import {
  Button,
  EmptyState,
  Notice,
  PageHeader,
  PageHeading,
  Panel,
  RadioGroup,
  SummaryList,
  WhenLoaded,
  asProblem,
  breakGlassReasonLabels,
  formatUkTime,
  useCan,
  useLoad,
  useParams,
  useSession,
  useTenantTimeZone,
  ErrorSummary,
} from '@pixel-scientists/ui';
import { useState } from 'react';
import type { SyntheticEvent } from 'react';

import { callApi } from '../../api.ts';
import { recordKind } from './GrantsTable.tsx';
import { EMERGENCY_ACCESS_PATH } from './paths.ts';

const load = (grantId: string) => callApi(readBreakGlassReview, { params: { grantId } });

type Review = Awaited<ReturnType<typeof load>>;

const outcomeWords: Record<BreakGlassOutcome, string> = {
  justified: 'It was justified',
  not_justified: 'It was not justified',
};

const NOBODY = 'Someone with no name yet';

const MISSING = 'Choose whether it was justified.';

function Decide({ grantId, onDone }: { grantId: string; onDone: () => void }) {
  const [outcome, setOutcome] = useState('');
  /** How many times it was sent with nothing chosen; 0 once something is. */
  const [missing, setMissing] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(event: SyntheticEvent) {
    event.preventDefault();
    if (pending) return;
    const chosen = outcome === 'justified' || outcome === 'not_justified' ? outcome : null;
    if (chosen === null) {
      setMissing((times) => times + 1);
      return;
    }
    setMissing(0);
    setPending(true);
    setProblem(null);
    try {
      await callApi(reviewBreakGlass, { params: { grantId }, body: { outcome: chosen } });
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? messages.serviceFailed);
      setPending(false);
    }
  }

  return (
    <Panel title="Your answer">
      <form
        noValidate
        onSubmit={(event) => {
          void send(event);
        }}
        className="flex flex-col items-start gap-4"
      >
        <ErrorSummary
          key={missing}
          errors={missing > 0 ? [{ fieldId: 'outcome', message: MISSING }] : []}
        />
        {problem !== null && (
          <Notice tone="danger" title="Your answer was not recorded">
            {problem}
          </Notice>
        )}
        <RadioGroup
          legend="Was opening it justified?"
          id="outcome"
          name="outcome"
          value={outcome}
          onValueChange={setOutcome}
          {...(missing > 0 && { error: MISSING })}
          options={[
            {
              value: 'justified',
              label: 'Yes',
              hint: 'It could not wait for somebody on the record, and they read what they needed.',
            },
            {
              value: 'not_justified',
              label: 'No',
              hint: 'Every other administrator is told.',
            },
          ]}
        />
        <Button type="submit" variant="primary" aria-disabled={pending || undefined}>
          Record your answer
        </Button>
        <p className="text-sm text-muted">It is recorded with your name and cannot be changed.</p>
      </form>
    </Panel>
  );
}

function Details({ review, onDone }: { review: Review; onDone: () => void }) {
  const [now] = useState(() => Date.now());
  const zone = useTenantTimeZone();
  const { state } = useSession();
  const me = state.status === 'ready' ? state.session.activeMembership?.id : undefined;
  return (
    <>
      {review.review !== null && (
        <Notice
          tone={review.review.outcome === 'justified' ? 'success' : 'warning'}
          title={outcomeWords[review.review.outcome]}
        >
          {`Checked by ${review.review.reviewer.name ?? NOBODY}, ${formatUkTime(review.review.reviewedAt, zone)}.`}
        </Notice>
      )}
      <Panel title="What happened">
        <SummaryList
          items={[
            { term: 'Who', value: review.requester.name ?? NOBODY },
            { term: 'Kind of record', value: recordKind(review.recordType) },
            { term: 'Opened', value: formatUkTime(review.grantedAt, zone) },
            {
              term: Date.parse(review.expiresAt) > now ? 'Ends' : 'Ended',
              value: formatUkTime(review.expiresAt, zone),
            },
            { term: 'Reason', value: breakGlassReasonLabels[review.reasonCode] },
            {
              term: 'In their words',
              value:
                review.reasonText === null ? (
                  <span className="text-muted">
                    This can no longer be read: the key it was kept under has changed.
                  </span>
                ) : (
                  <span className="whitespace-pre-line wrap-anywhere">{review.reasonText}</span>
                ),
            },
          ]}
        />
      </Panel>
      <Panel title="What they did with it">
        {review.reads.length === 0 ? (
          <p className="text-body text-muted">They have not read anything on it.</p>
        ) : (
          <ul role="list" className="flex flex-col divide-y divide-divider">
            {review.reads.map((read) => (
              <li
                key={read.auditEventId}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
              >
                <span className="text-ink">{auditActionLabel(read.action)}</span>
                <span className="text-sm text-muted">{formatUkTime(read.occurredAt, zone)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {review.review === null &&
        (review.requester.membershipId === me ? (
          <Notice tone="neutral" title="Somebody else checks this one">
            You opened it, so you cannot check it yourself.
          </Notice>
        ) : (
          <Decide grantId={review.id} onDone={onDone} />
        ))}
    </>
  );
}

function ReviewView({ grantId }: { grantId: string }) {
  const { state, retry } = useLoad(load, grantId);
  return (
    <>
      <PageHeader
        title="Check emergency access"
        breadcrumbs={[
          { label: 'Emergency access', to: EMERGENCY_ACCESS_PATH },
          { label: 'Check one' },
        ]}
        description="Decide whether it was right to open the record. You are not shown which record it was, or what is in it."
      />
      <WhenLoaded state={state} label="Loading what happened" retry={retry}>
        {(review) => <Details review={review} onDone={retry} />}
      </WhenLoaded>
    </>
  );
}

function Cannot() {
  return (
    <>
      <PageHeading>Check emergency access</PageHeading>
      <EmptyState title="You cannot check emergency access">
        <p>Ask an administrator at your organisation if you need this.</p>
      </EmptyState>
    </>
  );
}

export default function EmergencyReviewPage() {
  const allowed = useCan('platform.break_glass.review');
  const { grantId } = useParams();
  return (
    <div className="flex flex-col gap-stack">
      {allowed && grantId !== undefined ? <ReviewView grantId={grantId} /> : <Cannot />}
    </div>
  );
}
