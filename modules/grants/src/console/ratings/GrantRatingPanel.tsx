// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One grant's rating (ADR 0126): what it is and why, every check that is
// made with the thresholds it goes by, and the way to set it by hand, with a
// reason and a last day, or to go back to the worked-out one.

import {
  Button,
  DateInput,
  Disclosure,
  FormField,
  Notice,
  Panel,
  RadioGroup,
  Textarea,
  useAnnounce,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { FormDialog, naming, useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  ratingByHandInputSchema,
  ratingChecks,
  ratings,
  ratingWords,
} from '../../contracts/index.ts';
import type {
  GrantRating,
  Rating,
  RatingRulesInput,
  SubmissionRating,
} from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { refuseUnless } from '../programme/problems.ts';
import { formatDay } from '../submissions/words.tsx';
import { clearRating, loadGrantRating, setRating } from './loaders.ts';
import { RatingMark, ratingName, RatingTag } from './RatingTag.tsx';
import { checkRule, whyRated } from './words.ts';

/** A grant's rating as its page holds it, so the heading and the panel always agree. */
export function useGrantRating(submissionId: string) {
  const { state, retry } = useLoad(loadGrantRating, submissionId);
  const [changed, setChanged] = useState<SubmissionRating | null>(null);
  return {
    state,
    retry,
    shown: changed ?? (state.status === 'ready' ? state.value.rating : null),
    onChange: setChanged,
  };
}

const boxFor = (field: string) => `rating-${field.replace(/^body\./, '')}`;
const FIELDS = ['rating-rating', 'rating-reason', 'rating-until'];
const ORDER = ['rating', 'reason', 'until'];

function SetByHand({
  submissionId,
  updatedAt,
  current,
  onDone,
  onClose,
}: {
  submissionId: string;
  updatedAt: string | null;
  current: GrantRating;
  onDone: (next: SubmissionRating) => void;
  onClose: () => void;
}) {
  const [rating, setChosen] = useState<Rating | null>(current.byHand?.rating ?? null);
  const [reason, setReason] = useState(current.byHand?.reason ?? '');
  const [until, setUntil] = useState<string | null>(current.byHand?.until ?? null);
  const opened = useOpened({ updatedAt });
  const form = useSubmit(
    FIELDS,
    naming(boxFor, async () => {
      const body = { rating: rating as Rating, reason, until: until ?? '' };
      refuseUnless(ratingByHandInputSchema, body, [], (field) => ORDER.indexOf(field));
      onDone(await opened((options) => setRating(submissionId, body, options)));
    }),
  );
  return (
    <FormDialog
      title="Set the rating by hand"
      description="For what the records do not show. It counts until the day you choose, and then the worked-out rating takes over again."
      submit="Set the rating"
      form={form}
      onClose={onClose}
    >
      <RadioGroup
        id="rating-rating"
        name="rating"
        legend="Rating"
        options={ratings.map((value) => ({
          value,
          label: `${ratingWords[value].name}: ${ratingWords[value].means.toLowerCase()}`,
        }))}
        value={rating ?? ''}
        onValueChange={(value) => {
          setChosen(value as Rating);
        }}
        error={form.errorFor('rating-rating')}
      />
      <FormField
        id="rating-reason"
        label="Why"
        hint="Everyone who sees the rating sees this. Leave out anything private about a person."
        error={form.errorFor('rating-reason')}
      >
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
        />
      </FormField>
      <DateInput
        id="rating-until"
        legend="Until"
        hint="The last day it counts, within the next year."
        value={until}
        onChange={setUntil}
        error={form.errorFor('rating-until')}
      />
    </FormDialog>
  );
}

function Checks({ checks, rules }: { checks: GrantRating['checks']; rules: RatingRulesInput }) {
  return (
    <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
      {checks.map(({ check, rating, words }) => (
        <li key={check} className="flex items-start gap-3 py-2.5">
          <span className="pt-0.5">
            <RatingMark rating={rating ?? 'none'} />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-body text-ink">
              <span className="font-medium">{ratingChecks[check].label}</span>
              <span className="sr-only">
                : {rating === null ? 'Not checked' : ratingName(rating)}
              </span>
              <span className="block text-muted">{words}</span>
            </span>
            {rating !== null && (
              <span className="text-sm text-muted">{checkRule(check, rules.checks[check])}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function History({ history }: { history: SubmissionRating['history'] }) {
  if (history.length === 0) return null;
  return (
    <Disclosure label="Ratings set by hand">
      <ul role="list" className="flex flex-col gap-3 pt-2">
        {history.map((set) => (
          <li key={set.at} className="flex flex-col gap-0.5 text-body">
            <RatingTag rating={set.rating} />
            <span className="text-ink">{set.reason}</span>
            <span className="text-sm text-muted">
              {set.by ?? 'A former member'}, {formatDay(set.at)},{' '}
              {set.endedAt === null
                ? `until ${formatDate(set.until)}`
                : `ended ${formatDay(set.endedAt)}`}
            </span>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

function Rated({
  submissionId,
  rating: { current, history, updatedAt },
  rules,
  onChange,
}: {
  submissionId: string;
  rating: SubmissionRating;
  rules: RatingRulesInput;
  onChange: (next: SubmissionRating) => void;
}) {
  const canSet = useCan('grants.applications.triage');
  const announce = useAnnounce();
  const [setting, setSetting] = useState(false);
  const back = useSubmit([], async () => {
    onChange(await clearRating(submissionId));
    announce('Back to the worked-out rating');
  });
  // Before a grant is live, and once it has closed, there is nothing to rate.
  if (current === null) return null;
  const { byHand, workedOut } = current;
  return (
    <Panel
      title="Rating"
      actions={
        canSet && (
          <Button
            onClick={() => {
              setSetting(true);
            }}
          >
            {byHand === null ? 'Set by hand' : 'Change'}
          </Button>
        )
      }
    >
      <div className="-mt-2 flex flex-col gap-1">
        <span className="text-lg">
          <RatingTag rating={current.rating} />
        </span>
        <p className="max-w-prose text-body text-ink">{whyRated(current)}</p>
      </div>
      {byHand !== null && (
        <Notice
          tone="info"
          title={`Set by hand until ${formatDate(byHand.until)}`}
          action={
            canSet && (
              <form onSubmit={back.onSubmit}>
                <Button type="submit" variant="quiet" aria-disabled={back.pending || undefined}>
                  Go back to the worked-out one
                </Button>
              </form>
            )
          }
        >
          {byHand.by ?? 'A former member'} set it on {formatDay(byHand.at)}. Worked out from its
          records, it is {workedOut === null ? 'not rated' : ratingName(workedOut).toLowerCase()}.
          {back.errors[0] && (
            <span role="alert" className="block font-medium text-danger">
              {back.errors[0].message}
            </span>
          )}
        </Notice>
      )}
      <Checks checks={current.checks} rules={rules} />
      <History history={history} />
      {setting && (
        <SetByHand
          submissionId={submissionId}
          updatedAt={updatedAt ?? null}
          current={current}
          onClose={() => {
            setSetting(false);
          }}
          onDone={(next) => {
            setSetting(false);
            onChange(next);
            announce('Rating set');
          }}
        />
      )}
    </Panel>
  );
}

export function GrantRatingPanel({
  submissionId,
  state,
  retry,
  shown,
  onChange,
}: { submissionId: string } & ReturnType<typeof useGrantRating>) {
  return (
    <WhenLoaded state={state} label="Loading the rating" retry={retry}>
      {({ rating, rules }) => (
        <Rated
          submissionId={submissionId}
          rating={shown ?? rating}
          rules={rules}
          onChange={onChange}
        />
      )}
    </WhenLoaded>
  );
}
