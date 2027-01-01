// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What is on the ballot (#119): submissions in the round, in words written
// for voters that each applicant has agreed to.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  CurrencyInput,
  FormField,
  Input,
  Link,
  LongText,
  Panel,
  Select,
  Tag,
  Textarea,
  useLoad,
  WhenLoaded,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useCallback, useState } from 'react';

import {
  addVoteOption,
  changeVoteOption,
  listVoteCandidates,
  orderVoteOptions,
  removeVoteOption,
  voteMessages,
} from '../../contracts/index.ts';
import type { VoteCandidate, VoteOption } from '../../contracts/index.ts';
import { ProblemError } from '@pixel-scientists/domain/api';
import { messages } from '@pixel-scientists/domain/platform';
import { countOf } from '../assessment/words.ts';
import { pounds } from '../finance/drafts.ts';
import { ConfirmDialog } from '../forms/ConfirmDialog.tsx';
import { refuse } from '../programme/problems.ts';
import { submissionPath } from '../submissions/paths.ts';
import { box, FormFrame, useVoteForm } from './parts.tsx';
import type { PartProps } from './parts.tsx';
import { optionBody } from './voteDraft.ts';
import type { OptionDraft } from './voteDraft.ts';

/** A submission to put on the ballot. The search shows once there are more than fit one list. */
function Candidates({
  voteId,
  value,
  error,
  onPick,
}: {
  voteId: string;
  value: string;
  error: string | undefined;
  onPick: (candidate: VoteCandidate | null) => void;
}) {
  const [typed, setTyped] = useState('');
  const [term, setTerm] = useState('');
  const load = useCallback(
    (q: string) => call(listVoteCandidates, { params: { voteId }, query: q === '' ? {} : { q } }),
    [voteId],
  );
  const { state, retry } = useLoad(load, term);
  return (
    <WhenLoaded state={state} label="Loading the submissions" retry={retry}>
      {({ candidates, more }) => (
        <div className="flex flex-col gap-4">
          {(more || term !== '') && (
            <div role="search" className="flex flex-wrap items-end gap-2">
              <FormField id={box('candidate-q')} label="Find an applicant" className="w-64">
                <Input
                  type="search"
                  value={typed}
                  onChange={(event) => {
                    setTyped(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    setTerm(typed.trim());
                  }}
                />
              </FormField>
              <Button
                onClick={() => {
                  setTerm(typed.trim());
                }}
              >
                Search
              </Button>
            </div>
          )}
          <FormField
            id={box('submissionId')}
            label="Submission"
            hint={
              more
                ? 'The latest 50 in the round. Search for any others by applicant.'
                : 'Submissions in this round that are not on the ballot yet.'
            }
            error={error}
            className="w-full max-w-md"
          >
            <Select
              value={value}
              onChange={(event) => {
                const picked = event.currentTarget.value;
                onPick(candidates.find(({ submissionId }) => submissionId === picked) ?? null);
              }}
            >
              <option value="">
                {candidates.length === 0 ? 'None to choose from' : 'Choose a submission'}
              </option>
              {candidates.map((candidate) => (
                <option key={candidate.submissionId} value={candidate.submissionId}>
                  {candidate.applicant || 'Name gone'} ({candidate.stage})
                </option>
              ))}
            </Select>
          </FormField>
        </div>
      )}
    </WhenLoaded>
  );
}

function OptionForm({ vote, setOpen, onSaved, option }: PartProps & { option: VoteOption | null }) {
  const opened = useOpened({ updatedAt: option?.updatedAt ?? null });
  const [candidate, setCandidate] = useState<VoteCandidate | null>(null);
  const [draft, setDraft] = useState<OptionDraft>({
    title: option?.title ?? '',
    summary: option?.summary ?? '',
    cost:
      option === null || option.costMinor === null
        ? null
        : { amountMinor: option.costMinor, currency: vote.currency },
    agreed: option?.agreed ?? false,
  });
  const edit = (change: Partial<OptionDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const form = useVoteForm(
    ['submissionId', 'title', 'summary', 'costMinor', 'agreed'],
    async () => {
      const { body, problems } = optionBody(draft, vote.kind, vote.currency);
      refuse(problems);
      if (option !== null) {
        const params = { voteId: vote.id, voteOptionId: option.id };
        const saved = await opened((options) => call(changeVoteOption, { params, body }, options));
        onSaved(saved, `${body.title} is saved.`);
        return;
      }
      if (candidate === null) {
        throw new ProblemError(400, messages.fixFields, {
          errors: [{ field: 'body.submissionId', message: voteMessages.notInRound }],
        });
      }
      const saved = await call(addVoteOption, {
        params: { voteId: vote.id },
        body: { ...body, submissionId: candidate.submissionId },
      });
      onSaved(saved, `${body.title} is on the ballot.`);
    },
  );
  return (
    <FormFrame
      label={option === null ? 'Put a submission on the ballot' : `Change ${option.title}`}
      form={form}
      submit={option === null ? 'Add to the ballot' : 'Save'}
      onCancel={() => {
        setOpen(null);
      }}
    >
      {option === null && (
        <Candidates
          voteId={vote.id}
          value={candidate?.submissionId ?? ''}
          error={form.errorFor(box('submissionId'))}
          onPick={setCandidate}
        />
      )}
      <FormField
        id={box('title')}
        label="Title voters see"
        hint="The project's name, or the group's."
        error={form.errorFor(box('title'))}
      >
        <Input
          value={draft.title}
          onChange={(event) => {
            edit({ title: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField
        id={box('summary')}
        label="What voters read about it"
        hint="Who it is for and what the money pays for, in words anybody can follow. Leave out anything personal from the application."
        error={form.errorFor(box('summary'))}
      >
        <Textarea
          rows={5}
          value={draft.summary}
          onChange={(event) => {
            edit({ summary: event.currentTarget.value });
          }}
        />
      </FormField>
      {vote.kind === 'budget' && (
        <FormField
          id={box('costMinor')}
          label="What it costs"
          hint={`In ${vote.currency}. Voters fit their choices inside ${pounds(vote.budgetMinor, vote.currency)}.`}
          error={form.errorFor(box('costMinor'))}
          className="w-full max-w-sm"
        >
          <CurrencyInput
            currency={vote.currency}
            value={draft.cost}
            onChange={(cost) => {
              edit({ cost });
            }}
          />
        </FormField>
      )}
      <Checkbox
        id={box('agreed')}
        label="The applicant has agreed to these words being public"
        className="justify-start"
        checked={draft.agreed}
        onCheckedChange={(agreed) => {
          edit({ agreed });
        }}
      />
    </FormFrame>
  );
}

function Moves({
  vote,
  option,
  index,
  run,
  busy,
}: PartProps & { option: VoteOption; index: number }) {
  const swap = (other: number) => {
    const ids = vote.options.map(({ id }) => id);
    const [moved = ''] = ids.splice(index, 1);
    ids.splice(other, 0, moved);
    run(
      call(
        orderVoteOptions,
        { params: { voteId: vote.id }, body: { optionIds: ids } },
        typeof vote.optionsUpdatedAt === 'string' ? { openedAt: vote.optionsUpdatedAt } : {},
      ),
      `${option.title} is now number ${String(other + 1)}.`,
    );
  };
  return (
    <>
      {index > 0 && (
        <Button
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) swap(index - 1);
          }}
        >
          Move up<span className="sr-only"> {option.title}</span>
        </Button>
      )}
      {index < vote.options.length - 1 && (
        <Button
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) swap(index + 1);
          }}
        >
          Move down<span className="sr-only"> {option.title}</span>
        </Button>
      )}
    </>
  );
}

export function BallotPanel(props: PartProps) {
  const { vote, open, setOpen, canManage, run, busy } = props;
  const editable = canManage && vote.state === 'draft';
  /** The submission staff asked to take off the ballot, until they confirm or keep it. */
  const [removing, setRemoving] = useState<VoteOption | null>(null);
  return (
    <Panel
      title="On the ballot"
      actions={
        editable && open !== 'add-option' ? (
          <Button
            data-opens="add-option"
            onClick={() => {
              setOpen('add-option');
            }}
          >
            Add a submission
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {!editable && canManage && vote.state === 'upcoming' && (
          <p className="text-body text-muted">
            The vote is set, so the ballot is fixed. Undo setting it to change anything.
          </p>
        )}
        {open === 'add-option' && <OptionForm {...props} option={null} />}
        {vote.options.length === 0 ? (
          <p className="text-body text-muted">
            Nothing is on the ballot yet. Add at least two submissions from this round.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">
              {countOf(vote.options.length, 'submission')}, in the order voters see them.
            </p>
            <ol className="flex flex-col divide-y divide-divider">
              {vote.options.map((option, index) => (
                <li key={option.id} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
                  {open === `option-${option.id}` ? (
                    <OptionForm {...props} option={option} />
                  ) : (
                    <>
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <strong className="font-medium text-ink">
                          {String(index + 1)}. {option.title}
                        </strong>
                        {option.costMinor !== null && (
                          <span className="text-body text-ink tabular-nums">
                            {pounds(option.costMinor, vote.currency)}
                          </span>
                        )}
                        {vote.kind === 'budget' && option.costMinor === null && (
                          <Tag tone="warning">No cost yet</Tag>
                        )}
                        {option.withdrawn === true && <Tag tone="warning">Withdrawn</Tag>}
                        <Tag tone={option.agreed ? 'success' : 'warning'}>
                          {option.agreed ? 'Wording agreed' : 'Wording not agreed yet'}
                        </Tag>
                      </span>
                      <span className="text-sm text-muted">
                        From{' '}
                        <Link to={submissionPath(option.submission.id)}>
                          {option.submission.applicant || 'Name gone'}
                        </Link>
                      </span>
                      {option.summary !== '' && <LongText>{option.summary}</LongText>}
                      {editable && (
                        <span className="flex flex-wrap gap-2">
                          <Button
                            data-opens={`option-${option.id}`}
                            onClick={() => {
                              setOpen(`option-${option.id}`);
                            }}
                          >
                            Change<span className="sr-only"> {option.title}</span>
                          </Button>
                          <Moves {...props} option={option} index={index} />
                          <Button
                            variant="dangerOutline"
                            aria-disabled={busy || undefined}
                            onClick={() => {
                              if (!busy) setRemoving(option);
                            }}
                          >
                            Remove<span className="sr-only"> {option.title}</span>
                          </Button>
                        </span>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <ConfirmDialog
        open={removing !== null}
        title={`Take ${removing?.title ?? 'this submission'} off the ballot?`}
        description="The words voters would read, its cost and whether the applicant agreed the wording go with it. To put it back you add the submission and enter them again."
        confirm="Take it off the ballot"
        cancel="Keep it on the ballot"
        danger
        onConfirm={() => {
          if (removing === null) return;
          setRemoving(null);
          run(
            call(removeVoteOption, { params: { voteId: vote.id, voteOptionId: removing.id } }),
            `${removing.title} is off the ballot.`,
          );
        }}
        onClose={() => {
          setRemoving(null);
        }}
      />
    </Panel>
  );
}
