// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The count, and what staff make of it (#119, ADR 0068). A count is worked
// out from the ballots and never typed. Staff then say which submissions go
// forward, with a reason where that departs from the count. Neither awards
// anything: decisions are recorded and released on the round, as ever.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  ChartPanel,
  Checkbox,
  DataTable,
  FormField,
  HorizontalBars,
  Input,
  Link,
  Notice,
  Panel,
  Tag,
  Textarea,
  useCan,
  useSubmit,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  confirmVote,
  countVote,
  FEW_BALLOTS,
  passedOver,
  publishVote,
  voteMessages,
} from '../../contracts/index.ts';
import type { VoteCount, VoteDetail, VoteOption } from '../../contracts/index.ts';
import { countOf, nameOf } from '../assessment/words.ts';
import { decisionsPath } from '../decisions/paths.ts';
import { OutcomeTag } from '../decisions/words.tsx';
import { useStepUp } from '../decisions/useStepUp.tsx';
import { pounds } from '../finance/drafts.ts';
import { formatMoment } from '../programme/format.ts';
import { naming } from '../programme/problems.ts';
import { AskFirst, box, FormFrame } from './parts.tsx';
import type { PartProps } from './parts.tsx';
import { number, share } from './words.ts';

interface ResultRow {
  readonly id: string;
  readonly title: string;
  readonly place: number;
  readonly tied: boolean;
  readonly votes: number;
  readonly score: number;
  readonly costMinor: number | null;
  readonly withdrawn: boolean;
}

function rowsOf(vote: VoteDetail, count: VoteCount): ResultRow[] {
  const options = new Map(vote.options.map((option) => [option.id, option]));
  return count.results.map((result) => ({
    id: result.optionId,
    title: options.get(result.optionId)?.title ?? 'Taken off',
    costMinor: options.get(result.optionId)?.costMinor ?? null,
    withdrawn: options.get(result.optionId)?.withdrawn === true,
    place: result.place,
    tied: result.tied,
    votes: result.votes,
    score: result.score,
  }));
}

/** A project whose place on the results differs from what its applicant was told. */
const disagrees = ({ outcome, decision }: VoteOption) =>
  decision !== undefined && (outcome?.goesForward === true) !== (decision === 'accepted');

const placeWords = (row: ResultRow) => `${String(row.place)}${row.tied ? ' (tied)' : ''}`;

function Results({ vote, count }: { vote: VoteDetail; count: VoteCount }) {
  const ranked = vote.kind === 'ranked';
  const rows = rowsOf(vote, count);
  const columns: readonly Column<ResultRow>[] = [
    { key: 'title', header: 'Submission', rowHeader: true, cell: (row) => row.title },
    { key: 'place', header: 'Place', cell: placeWords },
    ...(ranked
      ? [
          {
            key: 'score',
            header: 'Points',
            align: 'end' as const,
            cell: (row: ResultRow) => number(row.score),
          },
        ]
      : []),
    { key: 'votes', header: 'Ballots naming it', align: 'end', cell: (row) => number(row.votes) },
    {
      key: 'share',
      header: 'Share of ballots',
      align: 'end',
      cell: (row) => share(row.votes, count.ballots),
    },
  ];
  const first = rows.filter(({ place }) => place === 1);
  const unit = ranked ? 'point' : 'vote';
  return (
    <ChartPanel
      title="The count"
      takeaway={
        first.length === 1
          ? `${first[0]?.title ?? ''} came first with ${countOf(first[0]?.score ?? 0, unit)}, from ${countOf(count.ballots, 'ballot')}.`
          : `${String(first.length)} tied for first with ${countOf(first[0]?.score ?? 0, unit)} each, from ${countOf(count.ballots, 'ballot')}. People break a tie, not the count.`
      }
      summary={`Bars for each submission. ${rows.map((row) => `${row.title}: ${countOf(row.score, unit)}`).join('. ')}.`}
      footnote={
        ranked
          ? `A first choice earns ${countOf(vote.maxChoices ?? 0, 'point')}, a second one fewer, and so on.`
          : undefined
      }
      numbers={
        <DataTable
          caption="The count, in numbers"
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
        />
      }
    >
      <HorizontalBars
        series={[{ name: ranked ? 'Points' : 'Votes', fill: 'fill-accent' }]}
        max={Math.max(1, ...rows.map(({ score }) => score))}
        rows={rows.map((row) => ({
          key: row.id,
          label: `${placeWords(row)}. ${row.title}`,
          values: [{ value: row.score, text: number(row.score) }],
        }))}
      />
    </ChartPanel>
  );
}

/** Whether the count can be trusted, in words, and the fingerprint anybody can check it by. */
function Checks({ vote, count }: { vote: VoteDetail; count: VoteCount }) {
  return (
    <Panel title="Checks on the count">
      <div className="flex flex-col gap-4">
        {count.agrees ? (
          <Notice tone="success" title="The numbers agree">
            {`${countOf(count.ballots, 'ballot')}, the same number of voters marked as having voted, and the same number of entries in the audit log.`}
          </Notice>
        ) : (
          <Notice tone="danger" title="The numbers do not agree">
            The ballots, the voters marked as having voted and the entries in the audit log should
            be the same number, and they are not. Do not confirm an outcome until you know why.
          </Notice>
        )}
        {count.ballots > 0 && count.ballots < FEW_BALLOTS && (
          <Notice tone="warning" title={`Only ${countOf(count.ballots, 'ballot')}`}>
            With so few, somebody who knows who voted may be able to work out how. Think about that
            before you publish the numbers.
          </Notice>
        )}
        <ul className="flex flex-col divide-y divide-divider">
          {vote.counts.map((item) => (
            <li key={item.number} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <span className="text-body text-ink">
                Count {item.number}: {countOf(item.ballots, 'ballot')} from{' '}
                {countOf(item.voters, 'voter')}
              </span>
              <span className="text-sm text-muted">
                {nameOf(item.countedBy.name)}, {formatMoment(item.countedAt, vote.timeZone)}
              </span>
              <span className="text-xs text-muted">
                Fingerprint <code className="break-all">{item.digest}</code>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          The fingerprint is worked out from the ballots, so two counts of the same ballots have the
          same one.
        </p>
      </div>
    </Panel>
  );
}

const reasonBox = (optionId: string) => box(`reason-${optionId}`);
const NOTE = box('note');

function OutcomeForm({
  vote,
  count,
  onSaved,
  onCancel,
}: Pick<PartProps, 'vote' | 'onSaved'> & { count: VoteCount; onCancel: () => void }) {
  const opened = useOpened(vote);
  const rows = rowsOf(vote, count);
  const before = new Map(vote.options.map(({ id, outcome }) => [id, outcome]));
  const [forward, setForward] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        vote.options
          .filter(({ outcome, withdrawn }) => outcome?.goesForward && withdrawn !== true)
          .map(({ id }) => id),
      ),
  );
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(vote.options.map(({ id }) => [id, before.get(id)?.reason ?? ''])),
  );
  const [note, setNote] = useState(vote.outcomeNote);
  const gone = new Set(rows.filter(({ withdrawn }) => withdrawn).map(({ id }) => id));
  const over = new Set(passedOver(count.results, forward).filter((id) => !gone.has(id)));
  const cost = rows
    .filter(({ id }) => forward.has(id))
    .reduce((sum, { costMinor }) => sum + (costMinor ?? 0), 0);
  const form = useSubmit(
    [...rows.map(({ id }) => reasonBox(id)), NOTE],
    naming(
      (field) => {
        const at = /^body\.options\.(\d+)\.reason$/.exec(field)?.[1];
        return at === undefined ? NOTE : reasonBox(rows[Number(at)]?.id ?? '');
      },
      async () => {
        const body = {
          options: rows.map(({ id }) => ({
            optionId: id,
            goesForward: forward.has(id),
            reason: over.has(id) ? (reasons[id] ?? '') : '',
          })),
          note,
        };
        const saved = await opened((options) =>
          call(confirmVote, { params: { voteId: vote.id }, body }, options),
        );
        onSaved(saved, 'The outcome is confirmed. No decision has been recorded.');
      },
    ),
  );
  return (
    <FormFrame label="Confirm the outcome" form={form} submit="Confirm" onCancel={onCancel}>
      <p className="max-w-prose text-body text-muted">
        Tick each one that goes forward. This records what the vote came to. It awards nothing: you
        still record a decision for each submission on the round.
      </p>
      <ul className="flex flex-col divide-y divide-divider">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {row.withdrawn ? (
                <span className="text-body text-ink">{`${placeWords(row)}. ${row.title}`}</span>
              ) : (
                <Checkbox
                  label={`${placeWords(row)}. ${row.title}`}
                  className="justify-start"
                  checked={forward.has(row.id)}
                  onCheckedChange={(ticked) => {
                    setForward((current) => {
                      const next = new Set(current);
                      if (ticked) next.add(row.id);
                      else next.delete(row.id);
                      return next;
                    });
                  }}
                />
              )}
              <span className="text-sm text-muted tabular-nums">
                {countOf(row.score, vote.kind === 'ranked' ? 'point' : 'vote')}
                {row.costMinor !== null && `, ${pounds(row.costMinor, vote.currency)}`}
              </span>
              {row.withdrawn && <Tag tone="warning">Withdrawn, so it cannot go forward</Tag>}
            </span>
            {over.has(row.id) && (
              <FormField
                id={reasonBox(row.id)}
                label={`Why ${row.title} does not go forward`}
                hint="One with less support does. Only staff see this."
                error={form.errorFor(reasonBox(row.id))}
                className="max-w-prose"
              >
                <Input
                  value={reasons[row.id] ?? ''}
                  onChange={(event) => {
                    const reason = event.currentTarget.value;
                    setReasons((current) => ({ ...current, [row.id]: reason }));
                  }}
                />
              </FormField>
            )}
          </li>
        ))}
      </ul>
      {vote.budgetMinor !== null && forward.size > 0 && (
        <p
          role="status"
          className={cost > vote.budgetMinor ? 'text-body text-danger' : 'text-body text-ink'}
        >
          {`Going forward: ${pounds(cost, vote.currency)} of the ${pounds(vote.budgetMinor, vote.currency)} budget${cost > vote.budgetMinor ? ', which is more than there is' : ''}.`}
        </p>
      )}
      <FormField
        id={NOTE}
        label="A note to publish with the results"
        optional
        hint="Such as what happens next, thanks to everybody who voted, or why a decision differs from the vote."
        error={form.errorFor(NOTE)}
      >
        <Textarea
          rows={3}
          value={note}
          onChange={(event) => {
            setNote(event.currentTarget.value);
          }}
        />
      </FormField>
    </FormFrame>
  );
}

function Outcome({ vote }: { vote: VoteDetail }) {
  const forward = vote.options.filter(({ outcome }) => outcome?.goesForward === true);
  const withdrawn = vote.options.filter((option) => option.withdrawn === true);
  const reasons = vote.options.filter(({ outcome }) => (outcome?.reason ?? '') !== '');
  return (
    <div className="flex flex-col gap-4">
      {forward.length === 0 ? (
        <p className="text-body text-ink">None of them goes forward.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {forward.map((option) => (
            <li
              key={option.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0"
            >
              <span className="text-body text-ink">{option.title}</span>
              {option.withdrawn === true ? (
                <Tag tone="warning">Withdrawn</Tag>
              ) : (
                <Tag tone={option.decisionReleased ? 'success' : 'neutral'}>
                  {option.decisionReleased ? 'Decision released' : 'No decision released yet'}
                </Tag>
              )}
            </li>
          ))}
        </ul>
      )}
      {reasons.map((option) => (
        <p key={option.id} className="max-w-prose text-body text-muted">
          {option.title} does not go forward: {option.outcome?.reason}
        </p>
      ))}
      {withdrawn
        .filter(({ outcome }) => outcome?.goesForward !== true)
        .map((option) => (
          <p key={option.id} className="max-w-prose text-body text-muted">
            {option.title} was withdrawn, so it cannot go forward and needs no decision.
          </p>
        ))}
      {vote.outcomeNote !== '' && (
        <p className="max-w-prose text-body text-ink">
          Published with the results: {vote.outcomeNote}
        </p>
      )}
    </div>
  );
}

function Publish({ vote, onSaved }: Pick<PartProps, 'vote' | 'onSaved'>) {
  const mayRelease = useCan('grants.decisions.release');
  const mayDecide = useCan('grants.decisions.record');
  const stepUp = useStepUp();
  const [problem, setProblem] = useState('');
  const standing = vote.options.filter(({ withdrawn }) => withdrawn !== true);
  const undecided = standing.filter(({ decisionReleased }) => !decisionReleased);
  if (vote.options.some(({ outcome, withdrawn }) => withdrawn === true && outcome?.goesForward)) {
    return (
      <Notice tone="warning" title="A submission that goes forward has been withdrawn">
        {voteMessages.withdrawnSince}
      </Notice>
    );
  }
  if (undecided.length > 0) {
    return (
      <Notice
        tone="info"
        title={`${countOf(undecided.length, 'applicant')} on the ballot still to hear from you`}
        action={
          mayDecide ? <Link to={decisionsPath(vote.round.id)}>Go to the decisions</Link> : undefined
        }
      >
        {voteMessages.undecided}
      </Notice>
    );
  }
  if (!mayRelease) {
    return (
      <p className="text-body text-muted">
        Everybody on the ballot has their decision. Somebody who can release decisions publishes the
        results.
      </p>
    );
  }
  const differ = standing.filter(disagrees);
  return (
    <div className="flex flex-col items-start gap-3">
      <DataTable
        caption="The results beside the decisions"
        columns={[
          { key: 'title', header: 'Submission', rowHeader: true, cell: ({ title }) => title },
          {
            key: 'forward',
            header: 'Goes forward',
            cell: ({ outcome }) => (outcome?.goesForward === true ? 'Yes' : 'No'),
          },
          {
            key: 'decision',
            header: 'Decision',
            cell: ({ decision }) =>
              decision === undefined ? '' : <OutcomeTag decision={{ outcome: decision }} />,
          },
        ]}
        rows={standing}
        rowKey={({ id }) => id}
      />
      {differ.length > 0 && (
        <Notice
          tone="warning"
          title={`The results and the decisions disagree about ${countOf(differ.length, 'submission')}`}
        >
          {`${differ.map(({ title }) => title).join(', ')}. The voting page will say what goes forward, and the public can compare that with what you fund. Choose “Change the outcome” to put it right, or to say why in the note published with the results.`}
        </Notice>
      )}
      <p className="max-w-prose text-body text-ink">
        Everybody on the ballot has their decision, so the results can go on the voting page:
        turnout, every submission&rsquo;s votes and which ones go forward.
      </p>
      <AskFirst
        button="Publish the results"
        title="Publish the results?"
        confirm="Publish"
        onConfirm={async () => {
          setProblem('');
          const saved = await stepUp
            .run(() => call(publishVote, { params: { voteId: vote.id } }))
            .catch((error: unknown) => {
              setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
              return null;
            });
          if (saved !== null) onSaved(saved, 'The results are published.');
        }}
      >
        {differ.length > 0 &&
          (vote.outcomeNote === ''
            ? 'The results and the decisions disagree, and there is no note to say why. '
            : 'The results and the decisions disagree. Check that your note says why. ')}
        Anybody with the address of the voting page can read them, and you cannot take them back.
      </AskFirst>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      {stepUp.dialog}
    </div>
  );
}

export function ResultPanel({ vote, run, busy, onSaved, open, setOpen }: PartProps) {
  const mayDecide = useCan('grants.decisions.record');
  const confirming = open === 'outcome';
  const [latest] = vote.counts;
  const again = (label: string) => (
    <Button
      variant={latest === undefined ? 'primary' : 'secondary'}
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) run(call(countVote, { params: { voteId: vote.id } }), 'The votes are counted.');
      }}
    >
      {label}
    </Button>
  );
  if (latest === undefined) {
    return vote.state === 'closed' ? (
      <Panel title="Count the votes">
        <div className="flex flex-col items-start gap-3">
          <p className="max-w-prose text-body text-ink">
            Voting has closed. The count is worked out from the ballots, and kept.
          </p>
          {mayDecide ? (
            again('Count the votes')
          ) : (
            <p className="text-body text-muted">Somebody who records decisions counts the votes.</p>
          )}
        </div>
      </Panel>
    ) : (
      <p className="text-body text-muted">
        {vote.state === 'cancelled'
          ? 'The vote was cancelled before it was counted.'
          : 'The count shows here once voting has closed.'}
      </p>
    );
  }
  const settled = vote.state === 'confirmed' || vote.state === 'published';
  const canChange = vote.state === 'counted' || vote.state === 'confirmed';
  return (
    <div className="flex flex-col gap-6">
      <Results vote={vote} count={latest} />
      <Panel
        title="Outcome"
        actions={
          mayDecide && canChange && !confirming ? (
            <Button
              variant={settled ? 'secondary' : 'primary'}
              data-opens="outcome"
              onClick={() => {
                setOpen('outcome');
              }}
            >
              {settled ? 'Change the outcome' : 'Confirm the outcome'}
            </Button>
          ) : undefined
        }
      >
        {confirming ? (
          <OutcomeForm
            vote={vote}
            count={latest}
            onSaved={onSaved}
            onCancel={() => {
              setOpen(null);
            }}
          />
        ) : settled ? (
          <div className="flex flex-col gap-6">
            <Outcome vote={vote} />
            {vote.state === 'confirmed' && <Publish vote={vote} onSaved={onSaved} />}
          </div>
        ) : (
          <p className="text-body text-muted">
            Nobody has said yet which submissions go forward.
            {!mayDecide && ' Somebody who records decisions does.'}
          </p>
        )}
      </Panel>
      <Checks vote={vote} count={latest} />
      {mayDecide && canChange && <div>{again('Count again')}</div>}
    </div>
  );
}
