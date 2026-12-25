// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Something a group is asked to decide between its meetings (ADR 0091): who
// has answered and how, what members asked about it, and what came of it.

import { call } from '@pixel-scientists/domain/api';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  formatWhen,
  Input,
  Link,
  Notice,
  PageHeader,
  Select,
  Tag,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  useTenantTimeZone,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { Column, TagTone } from '@pixel-scientists/ui';
import { useId, useState } from 'react';

import {
  commentOnProposal,
  decideProposal,
  remindProposal,
  suggestedOutcomes,
  voteChoiceLabels,
  voteChoices,
  withdrawProposal,
} from '../contracts/index.ts';
import type { Proposal, VoteChoice } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { loadProposal } from './loaders.ts';
import { FormDialog, Gate, None, RemoveDialog, Section, useParam } from './Page.tsx';
import { boardPath, GOVERNANCE_PATH, TRUSTEES_PATH } from './paths.ts';
import { naming, topField } from './problems.ts';
import { ProposalDialog } from './ProposalDialog.tsx';
import { ProposalTag } from './ProposalsSection.tsx';
import { formatDay, personWords } from './words.ts';

type Person = Proposal['people'][number];

const choiceTones = {
  for: 'success',
  against: 'danger',
  abstained: 'neutral',
  recused: 'neutral',
} as const satisfies Record<VoteChoice, TagTone>;

const NOT_ANSWERED = '';

/** Records what came of it. Members who said so some other way, such as by phone, are named here. */
function DecideDialog({
  proposal,
  onClose,
  onSaved,
}: {
  proposal: Proposal;
  onClose: () => void;
  onSaved: (saved: Proposal) => void;
}) {
  const outcomesId = useId();
  const [outcome, setOutcome] = useState('');
  const [decidedOn, setDecidedOn] = useState(proposal.today);
  const [others, setOthers] = useState<Readonly<Record<string, VoteChoice>>>({});
  const [confirmed, setConfirmed] = useState(false);
  const missing = proposal.people.filter((person) => person.choice === null);
  const conflicted = proposal.people.some(
    ({ personId, choice, declaredInterest }) =>
      declaredInterest && (choice ?? others[personId] ?? 'recused') !== 'recused',
  );
  const form = useSubmit(
    ['outcome', 'decidedOn', 'otherVotes', 'conflictsConfirmed'],
    naming(topField, async () => {
      refuse(
        decidedOn === ''
          ? [{ field: 'decidedOn', message: 'Enter the date of the decision.' }]
          : [],
      );
      onSaved(
        await call(decideProposal, {
          params: { proposalId: proposal.id },
          body: {
            outcome,
            decidedOn,
            otherVotes: Object.entries(others).map(([personId, choice]) => ({ personId, choice })),
            conflictsConfirmed: conflicted && confirmed,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Record the outcome"
      description="This adds a decision to the register, with the answers as its votes. Nobody can answer after that."
      submit="Record outcome"
      form={form}
      onClose={onClose}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="outcome"
          label="Outcome"
          hint="Choose a suggestion or use your own word."
          error={form.errorFor('outcome')}
        >
          <Input
            list={outcomesId}
            value={outcome}
            onChange={(event) => {
              setOutcome(event.currentTarget.value);
            }}
          />
        </FormField>
        <FormField id="decidedOn" label="Date" error={form.errorFor('decidedOn')}>
          <Input
            type="date"
            value={decidedOn}
            onChange={(event) => {
              setDecidedOn(event.currentTarget.value);
            }}
          />
        </FormField>
      </div>
      <datalist id={outcomesId}>
        {suggestedOutcomes.map((suggestion) => (
          <option key={suggestion} value={suggestion} />
        ))}
      </datalist>
      {missing.length > 0 && (
        <fieldset id="otherVotes" tabIndex={-1} className="flex flex-col gap-2">
          <legend className="text-body font-semibold text-ink">
            Members who have not answered here
          </legend>
          <p className="text-sm text-muted">
            Optional. Choose how somebody voted if they told you another way, such as by phone.
          </p>
          {form.errorFor('otherVotes') !== undefined && (
            <p className="font-medium text-danger">{form.errorFor('otherVotes')}</p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {missing.map(({ personId, name }) => (
              <FormField key={personId} id={`vote-${personId}`} label={personWords(name)}>
                <Select
                  value={others[personId] ?? NOT_ANSWERED}
                  onChange={(event) => {
                    const chosen = voteChoices.find((value) => value === event.currentTarget.value);
                    const rest = Object.fromEntries(
                      Object.entries(others).filter(([id]) => id !== personId),
                    );
                    setOthers(chosen === undefined ? rest : { ...rest, [personId]: chosen });
                  }}
                >
                  <option value={NOT_ANSWERED}>Did not vote</option>
                  {voteChoices.map((value) => (
                    <option key={value} value={value}>
                      {voteChoiceLabels[value]}
                    </option>
                  ))}
                </Select>
              </FormField>
            ))}
          </div>
        </fieldset>
      )}
      {conflicted && (
        <div id="conflictsConfirmed" tabIndex={-1} className="flex flex-col gap-1">
          {form.errorFor('conflictsConfirmed') !== undefined && (
            <p className="font-medium text-danger">{form.errorFor('conflictsConfirmed')}</p>
          )}
          <Checkbox
            label="Record votes from members with a declared interest"
            checked={confirmed}
            onCheckedChange={setConfirmed}
            className="justify-start"
          />
          <p className="text-sm text-muted">
            Somebody who voted has declared an interest in an organisation this is about. Tick this
            only if your rules allow it.
          </p>
        </div>
      )}
    </FormDialog>
  );
}

const columns = (timeZone: string): readonly Column<Person>[] => [
  { key: 'name', header: 'Name', rowHeader: true, cell: (row) => personWords(row.name) },
  {
    key: 'answer',
    header: 'Answer',
    cell: (row) => (
      <span className="flex flex-wrap items-baseline gap-2">
        {row.choice === null ? (
          <Tag tone="neutral">{row.hasAccess ? 'Not yet' : 'Cannot answer here'}</Tag>
        ) : (
          <Tag tone={choiceTones[row.choice]}>{voteChoiceLabels[row.choice]}</Tag>
        )}
        {row.declaredInterest && <Tag tone="warning">Declared an interest</Tag>}
        {!row.sits && <Tag tone="neutral">Has left the group</Tag>}
      </span>
    ),
  },
  {
    key: 'when',
    header: 'When',
    cell: (row) => (row.answeredAt === null ? <None /> : formatWhen(row.answeredAt, timeZone)),
  },
];

const count = (people: readonly Person[], choice: VoteChoice) =>
  people.filter((person) => person.choice === choice).length;

/** The count so far, and how it sits with the group's quorum. */
function Tally({ proposal }: { proposal: Proposal }) {
  const { people, answered, asked, board } = proposal;
  const recused = count(people, 'recused');
  const voted = answered - recused;
  return (
    <p className="text-body text-ink">
      {answered} of {asked} have answered: {count(people, 'for')} for, {count(people, 'against')}{' '}
      against, {count(people, 'abstained')} abstained
      {recused > 0 && `, ${String(recused)} took no part`}.
      {board.quorum !== null &&
        voted < board.quorum &&
        ` The group's quorum is ${String(board.quorum)}.`}{' '}
      Check what your rules ask of a decision made without a meeting.
    </p>
  );
}

function Comments({
  proposal,
  canAnswer,
  onSaved,
}: {
  proposal: Proposal;
  canAnswer: boolean;
  onSaved: (saved: Proposal) => void;
}) {
  const timeZone = useTenantTimeZone();
  const [text, setText] = useState('');
  const form = useSubmit(
    ['text'],
    naming(topField, async () => {
      const saved = await call(commentOnProposal, {
        params: { proposalId: proposal.id },
        body: { text },
      });
      setText('');
      onSaved(saved);
    }),
  );
  return (
    <Section title="Questions and comments">
      {proposal.comments.length === 0 ? (
        <p className="text-body text-muted">Nobody has asked or said anything yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider bg-surface">
          {proposal.comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1 p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span className="font-semibold text-ink">{personWords(comment.name)}</span>
                {comment.staff && <Tag tone="neutral">Staff</Tag>}
                <span>{formatWhen(comment.at, timeZone)}</span>
              </p>
              <p className="max-w-prose whitespace-pre-line break-words text-body text-ink">
                {comment.text}
              </p>
            </li>
          ))}
        </ul>
      )}
      {canAnswer && (
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-3">
          <FormField
            id="text"
            label="Say something to the group"
            hint="Everybody on the group can read this, with your name."
            error={form.errorFor('text') ?? form.errors[0]?.message}
          >
            <Textarea
              rows={3}
              value={text}
              onChange={(event) => {
                setText(event.currentTarget.value);
              }}
            />
          </FormField>
          <div>
            <Button type="submit" aria-disabled={form.pending || undefined}>
              Send to the group
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

/** Reminds whoever can still answer and has not. */
function Remind({ proposal, onSaved }: { proposal: Proposal; onSaved: (saved: Proposal) => void }) {
  const form = useSubmit([], async () => {
    onSaved(await call(remindProposal, { params: { proposalId: proposal.id } }));
  });
  const waiting = proposal.people.filter(
    ({ sits, hasAccess, choice }) => sits && hasAccess && choice === null,
  ).length;
  if (proposal.remindedOn === proposal.today) {
    return (
      <p role="status" className="text-body text-muted">
        Reminded today.
      </p>
    );
  }
  if (waiting === 0) return null;
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex flex-wrap items-center gap-3">
      <Button type="submit" aria-disabled={form.pending || undefined}>
        Remind {waiting === 1 ? 'the 1 member' : `the ${String(waiting)} members`} still to answer
      </Button>
      {proposal.remindedOn !== null && (
        <span className="text-sm text-muted">Last reminded {formatDay(proposal.remindedOn)}</span>
      )}
      {form.errors[0] !== undefined && (
        <p role="alert" className="text-body font-medium text-danger">
          {form.errors[0].message}
        </p>
      )}
    </form>
  );
}

function ProposalView({ initial }: { initial: Proposal }) {
  const [proposal, setProposal] = useState(initial);
  const [open, setOpen] = useState<'edit' | 'decide' | 'withdraw' | null>(null);
  const timeZone = useTenantTimeZone();
  const { board, people, today, decision } = proposal;
  const isOpen = proposal.status === 'open';
  const closed = proposal.closesOn < today;
  const runs = useCan('governance.meetings.manage') && isOpen;
  const canRun = runs && !board.archived;
  const lets = useCan('governance.trustees.manage');
  const shutOut = isOpen
    ? people.filter(({ sits, hasAccess, choice }) => sits && !hasAccess && choice === null)
    : [];

  const close = () => {
    setOpen(null);
  };
  const saved = (next: Proposal) => {
    setProposal(next);
    close();
  };

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance', to: GOVERNANCE_PATH },
          { label: board.name, to: boardPath(board.id) },
          { label: proposal.title },
        ]}
        title={proposal.title}
        eyebrow={<ProposalTag proposal={proposal} today={today} />}
        description={`${closed ? 'Closed on' : 'Answers by'} ${formatDay(proposal.closesOn)}`}
        actions={
          runs && (
            <>
              {canRun && (
                <>
                  <Button
                    variant={closed ? 'primary' : 'secondary'}
                    onClick={() => {
                      setOpen('decide');
                    }}
                  >
                    Record the outcome
                  </Button>
                  <Button
                    onClick={() => {
                      setOpen('edit');
                    }}
                  >
                    {proposal.answered > 0 ? 'Change the closing day' : 'Change what you ask'}
                  </Button>
                </>
              )}
              <Button
                onClick={() => {
                  setOpen('withdraw');
                }}
              >
                Withdraw
              </Button>
            </>
          )
        }
      />
      {decision !== null && (
        <Notice
          tone="success"
          title={`${decision.outcome} on ${formatDay(decision.decidedOn)}`}
          action={<Link to={boardPath(board.id)}>See the group&apos;s decisions</Link>}
        >
          If the outcome was recorded by mistake, remove that decision and this opens again.
        </Notice>
      )}
      <Section title="What they are asked">
        <p className="max-w-prose whitespace-pre-line break-words text-body text-ink">
          {proposal.text}
        </p>
        {proposal.subjects.length > 0 && (
          <p className="text-sm text-muted">
            About {proposal.subjects.map(({ name }) => name ?? 'an organisation').join(', ')}
          </p>
        )}
      </Section>
      <Section title="Answers">
        {isOpen && <Tally proposal={proposal} />}
        {shutOut.length > 0 && (
          <Notice
            tone="warning"
            title={`${shutOut.map(({ name }) => personWords(name)).join(', ')} cannot answer in the portal`}
            action={lets && <Link to={TRUSTEES_PATH}>Invite them</Link>}
          >
            {shutOut.length === 1 ? 'They have' : 'They each have'} no access to the trustees&apos;
            pages, so no email went to them. You can also add how they voted when you record the
            outcome.
          </Notice>
        )}
        <DataTable
          caption="Members and how they answered"
          captionHidden
          columns={columns(timeZone)}
          rows={people}
          rowKey={(row) => row.personId}
        />
        {canRun && !closed && <Remind proposal={proposal} onSaved={saved} />}
      </Section>
      <Comments proposal={proposal} canAnswer={canRun} onSaved={saved} />
      {open === 'edit' && (
        <ProposalDialog boardId={board.id} proposal={proposal} onClose={close} onSaved={saved} />
      )}
      {open === 'decide' && <DecideDialog proposal={proposal} onClose={close} onSaved={saved} />}
      {open === 'withdraw' && (
        <RemoveDialog
          title="Withdraw this?"
          description="Members can no longer answer, and nothing is decided. What was asked and the answers so far are kept. You cannot undo this."
          submit="Withdraw it"
          onClose={close}
          action={async () => {
            saved(await call(withdrawProposal, { params: { proposalId: proposal.id } }));
          }}
        />
      )}
    </>
  );
}

function LoadedProposal({ proposalId }: { proposalId: string }) {
  const { state, retry } = useLoad(loadProposal, proposalId);
  return (
    <WhenLoaded state={state} label="Loading" retry={retry}>
      {(loaded) => <ProposalView key={loaded.id} initial={loaded} />}
    </WhenLoaded>
  );
}

export default function ProposalPage() {
  return (
    <Gate permission="governance.records.read" title="Decision between meetings">
      <LoadedProposal proposalId={useParam('proposalId')} />
    </Gate>
  );
}
