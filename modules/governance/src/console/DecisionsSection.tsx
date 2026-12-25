// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { FieldProblem } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  Link,
  LongText,
  Select,
  Tag,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import type { FoundPerson } from '@pixel-scientists/ui/tool';
import { useId, useState } from 'react';

import {
  MAX_SUBJECTS,
  createDecision,
  removeDecision,
  suggestedOutcomes,
  updateDecision,
  voteChoiceLabels,
  voteChoices,
} from '../contracts/index.ts';
import type { Decision, Member, VoteChoice } from '../contracts/index.ts';
import { refuse } from './forms.ts';
import { OrganisationField } from './OrganisationField.tsx';
import { FormDialog, RemoveDialog, Section } from './Page.tsx';
import { meetingPath } from './paths.ts';
import { naming, topField } from './problems.ts';
import { formatDay, namedVotesLines, parseWhole, personWords, votesText } from './words.ts';

/** A meeting a decision can be recorded at or is shown against. */
export interface MeetingChoice {
  readonly id: string;
  readonly title: string;
  readonly heldOn: string;
  /** Whether its minutes are approved, so it takes no more decisions. */
  readonly closed: boolean;
}

const FIELDS = [
  'meetingId',
  'title',
  'outcome',
  'decidedOn',
  'text',
  'for',
  'against',
  'abstained',
  'subjectIds',
  'namedVotes',
  'conflictsConfirmed',
];
const OUTSIDE = '';
const NOT_RECORDED = '';

/** Someone whose vote can be named: anyone who sits, or sat, on the group, once each. */
interface Voter {
  readonly personId: string;
  readonly name: string;
}

function votersOf(members: readonly Member[], decision: Decision | undefined): Voter[] {
  const voters = new Map<string, string>();
  for (const member of members) voters.set(member.personId, personWords(member.personName));
  for (const vote of decision?.namedVotes ?? []) {
    if (!voters.has(vote.personId)) voters.set(vote.personId, personWords(vote.personName));
  }
  return [...voters].map(([personId, name]) => ({ personId, name }));
}

const VOTES = 'Enter a whole number from 0 to 500 for each count, or leave all three empty.';

/** Records a decision or, given one, corrects it. A decision stays with its group and meeting. */
function DecisionDialog({
  boardId,
  members,
  meetings,
  fixedMeeting,
  decision,
  onClose,
  onSaved,
}: {
  boardId: string;
  members: readonly Member[];
  meetings: readonly MeetingChoice[];
  /** On a meeting's own page, the meeting every new decision belongs to. */
  fixedMeeting: MeetingChoice | null;
  decision?: Decision;
  onClose: () => void;
  onSaved: () => void;
}) {
  const outcomesId = useId();
  const [meetingId, setMeetingId] = useState(fixedMeeting?.id ?? OUTSIDE);
  const [title, setTitle] = useState(decision?.title ?? '');
  const [outcome, setOutcome] = useState(decision?.outcome ?? '');
  const [decidedOn, setDecidedOn] = useState(decision?.decidedOn ?? fixedMeeting?.heldOn ?? '');
  const [text, setText] = useState(decision?.text ?? '');
  const count = (value: number | undefined) => (value === undefined ? '' : String(value));
  const [votesFor, setVotesFor] = useState(count(decision?.votes?.for));
  const [against, setAgainst] = useState(count(decision?.votes?.against));
  const [abstained, setAbstained] = useState(count(decision?.votes?.abstained));
  const [subjects, setSubjects] = useState<readonly FoundPerson[]>(
    (decision?.subjects ?? []).map(({ id, name }) => ({ id, label: name ?? 'Organisation' })),
  );
  const [confirmed, setConfirmed] = useState(false);
  const voters = votersOf(members, decision);
  const [choices, setChoices] = useState<Readonly<Record<string, VoteChoice>>>(
    Object.fromEntries((decision?.namedVotes ?? []).map((vote) => [vote.personId, vote.choice])),
  );
  const namedVotes = voters.flatMap(({ personId }) => {
    const choice = choices[personId];
    return choice === undefined ? [] : [{ personId, choice }];
  });
  /** Named votes set the counts, so the count boxes are for a vote nobody named. */
  const named = namedVotes.length > 0;

  const opened = useOpened(decision);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      const problems: FieldProblem[] = [];
      if (decidedOn === '') {
        problems.push({ field: 'decidedOn', message: 'Enter the date of the decision.' });
      }
      const boxes = { for: votesFor, against, abstained };
      const counted = { for: 0, against: 0, abstained: 0 };
      const voted = !named && Object.values(boxes).some((value) => value.trim() !== '');
      if (voted) {
        for (const key of ['for', 'against', 'abstained'] as const) {
          const parsed = parseWhole(boxes[key], 0, 500, VOTES);
          if ('problem' in parsed) problems.push({ field: key, message: parsed.problem });
          else counted[key] = parsed.value;
        }
      }
      refuse(problems);
      const wording = {
        title,
        text,
        outcome,
        decidedOn,
        votes: voted ? counted : null,
        namedVotes,
        subjectIds: subjects.map(({ id }) => id),
        conflictsConfirmed: confirmed,
      };
      if (decision === undefined) {
        await call(createDecision, {
          body: { boardId, meetingId: meetingId === OUTSIDE ? null : meetingId, ...wording },
        });
      } else {
        await opened((options) =>
          call(updateDecision, { params: { decisionId: decision.id }, body: wording }, options),
        );
      }
      onSaved();
    }),
  );

  const vote = (id: string, label: string, value: string, set: (value: string) => void) => (
    <FormField id={id} label={label} optional error={form.errorFor(id)}>
      <Input
        inputMode="numeric"
        value={value}
        onChange={(event) => {
          set(event.currentTarget.value);
        }}
      />
    </FormField>
  );

  return (
    <FormDialog
      title={decision === undefined ? 'Record a decision' : 'Correct this decision'}
      submit={decision === undefined ? 'Record decision' : 'Save decision'}
      form={form}
      onClose={onClose}
    >
      {decision === undefined && fixedMeeting === null && (
        <FormField id="meetingId" label="Made at" error={form.errorFor('meetingId')}>
          <Select
            value={meetingId}
            onChange={(event) => {
              const chosen = event.currentTarget.value;
              setMeetingId(chosen);
              const meeting = meetings.find((row) => row.id === chosen);
              if (meeting !== undefined && decidedOn === '') setDecidedOn(meeting.heldOn);
            }}
          >
            <option value={OUTSIDE}>No meeting, such as a decision by email</option>
            {meetings
              .filter((meeting) => !meeting.closed)
              .map((meeting) => (
                <option key={meeting.id} value={meeting.id}>
                  {meeting.title}, {formatDay(meeting.heldOn)}
                </option>
              ))}
          </Select>
        </FormField>
      )}
      <FormField id="title" label="What was decided" error={form.errorFor('title')}>
        <Input
          value={title}
          onChange={(event) => {
            setTitle(event.currentTarget.value);
          }}
        />
      </FormField>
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
      <FormField
        id="text"
        label="Wording"
        optional
        hint="The resolution as agreed, with any conditions."
        error={form.errorFor('text')}
      >
        <Textarea
          rows={4}
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
          }}
        />
      </FormField>
      <fieldset id="subjectIds" tabIndex={-1} className="flex flex-col gap-2">
        <legend className="text-body font-semibold text-ink">Who the decision is about</legend>
        <p className="text-sm text-muted">
          Optional. Name the organisations it concerns, such as an applicant. Members&apos; named
          votes are checked against the interests they declared in them.
        </p>
        {form.errorFor('subjectIds') !== undefined && (
          <p className="font-medium text-danger">{form.errorFor('subjectIds')}</p>
        )}
        {subjects.length > 0 && (
          <ul className="flex flex-col gap-1">
            {subjects.map((subject) => (
              <li key={subject.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-body text-ink">{subject.label}</span>
                <button
                  type="button"
                  className="text-link underline"
                  onClick={() => {
                    setSubjects(subjects.filter(({ id }) => id !== subject.id));
                  }}
                >
                  Remove <span className="sr-only">{subject.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {subjects.length < MAX_SUBJECTS && (
          <OrganisationField
            id="subjectSearch"
            label="Add an organisation"
            hint="Search the shared record by name. Choose from the results."
            organisation={null}
            onChange={(chosen) => {
              if (chosen !== null && !subjects.some(({ id }) => id === chosen.id)) {
                setSubjects([...subjects, chosen]);
              }
            }}
            error={undefined}
          />
        )}
      </fieldset>
      {voters.length > 0 && (
        <fieldset id="namedVotes" tabIndex={-1} className="flex flex-col gap-2">
          <legend className="text-body font-semibold text-ink">How each member voted</legend>
          {form.errorFor('namedVotes') !== undefined && (
            <p className="font-medium text-danger">{form.errorFor('namedVotes')}</p>
          )}
          <p className="text-sm text-muted">
            Optional. Choose Took no part for a member who stepped back because of an interest. The
            counts are worked out from what you choose here.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {voters.map(({ personId, name }) => (
              <FormField key={personId} id={`vote-${personId}`} label={name}>
                <Select
                  value={choices[personId] ?? NOT_RECORDED}
                  onChange={(event) => {
                    const chosen = voteChoices.find((value) => value === event.currentTarget.value);
                    const others = Object.fromEntries(
                      Object.entries(choices).filter(([id]) => id !== personId),
                    );
                    setChoices(chosen === undefined ? others : { ...others, [personId]: chosen });
                  }}
                >
                  <option value={NOT_RECORDED}>Not recorded</option>
                  {voteChoices.map((value) => (
                    <option key={value} value={value}>
                      {voteChoiceLabels[value]}
                    </option>
                  ))}
                </Select>
              </FormField>
            ))}
          </div>
          {subjects.length > 0 && named && (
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
                Tick this only if a member with an interest in one of these organisations did vote,
                and your rules allow it.
              </p>
            </div>
          )}
        </fieldset>
      )}
      {!named && (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-body font-semibold text-ink">
            {voters.length > 0 ? 'Or the counts alone' : 'Votes, if one was taken'}
          </legend>
          <div className="grid gap-4 sm:grid-cols-3">
            {vote('for', 'For', votesFor, setVotesFor)}
            {vote('against', 'Against', against, setAgainst)}
            {vote('abstained', 'Abstained', abstained, setAbstained)}
          </div>
        </fieldset>
      )}
    </FormDialog>
  );
}

/** A group's decisions, or one meeting's, latest first, with a way to record, correct and remove them. */
export function DecisionsSection({
  boardId,
  decisions,
  members,
  meetings,
  fixedMeeting = null,
  canChange,
  reload,
}: {
  boardId: string;
  decisions: readonly Decision[];
  /** Everyone who sits, or sat, on the group, whose votes can be named. */
  members: readonly Member[];
  meetings: readonly MeetingChoice[];
  fixedMeeting?: MeetingChoice | null;
  /** Whether the member may record decisions and the group, and this meeting, still take them. */
  canChange: boolean;
  reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState<'new' | { change: Decision } | { remove: Decision } | null>(
    null,
  );
  const close = () => {
    setOpen(null);
  };
  const saved = () => {
    close();
    void reload();
  };
  const meetingOf = (decision: Decision) =>
    meetings.find((meeting) => meeting.id === decision.meetingId);
  const open_ = (decision: Decision) => canChange && meetingOf(decision)?.closed !== true;

  return (
    <Section
      title="Decisions"
      action={
        canChange && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Record a decision
          </Button>
        )
      }
    >
      {decisions.length === 0 ? (
        <EmptyState title="No decisions recorded yet">
          <p>
            {canChange
              ? 'Record each decision with its outcome and, where a vote was taken, how it fell.'
              : 'Decisions appear here once someone who runs meetings records them.'}
          </p>
        </EmptyState>
      ) : (
        <ul className="flex flex-col divide-y divide-divider rounded-lg border border-divider bg-surface">
          {decisions.map((decision) => {
            const meeting = meetingOf(decision);
            return (
              <li key={decision.id} className="flex flex-col gap-1 p-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 className="text-body font-semibold text-ink">{decision.title}</h3>
                  <Tag tone="info">{decision.outcome}</Tag>
                </div>
                <p className="text-sm text-muted">
                  {formatDay(decision.decidedOn)}
                  {fixedMeeting === null && (
                    <>
                      {' · '}
                      {meeting === undefined ? (
                        'Outside a meeting'
                      ) : (
                        <Link to={meetingPath(meeting.id)}>{meeting.title}</Link>
                      )}
                    </>
                  )}
                  {decision.votes !== null && <> · {votesText(decision.votes)}</>}
                </p>
                {decision.subjects.length > 0 && (
                  <p className="text-sm text-muted">
                    About{' '}
                    {decision.subjects.map(({ name }) => name ?? 'an organisation').join(', ')}
                  </p>
                )}
                {decision.text !== '' && (
                  <LongText lines={6} label="the decision" className="text-body text-ink">
                    {decision.text}
                  </LongText>
                )}
                {decision.namedVotes.length > 0 && (
                  <ul className="text-sm text-muted">
                    {namedVotesLines(decision.namedVotes).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
                {open_(decision) && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => {
                        setOpen({ change: decision });
                      }}
                    >
                      Correct <span className="sr-only">{decision.title}</span>
                    </Button>
                    <Button
                      onClick={() => {
                        setOpen({ remove: decision });
                      }}
                    >
                      Remove <span className="sr-only">{decision.title}</span>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open === 'new' && (
        <DecisionDialog
          members={members}
          boardId={boardId}
          meetings={meetings}
          fixedMeeting={fixedMeeting}
          onClose={close}
          onSaved={saved}
        />
      )}
      {open !== null && open !== 'new' && 'change' in open && (
        <DecisionDialog
          members={members}
          boardId={boardId}
          meetings={meetings}
          fixedMeeting={fixedMeeting}
          decision={open.change}
          onClose={close}
          onSaved={saved}
        />
      )}
      {open !== null && open !== 'new' && 'remove' in open && (
        <RemoveDialog
          title="Remove this decision?"
          description={`${open.remove.title}. Remove a decision only if it was recorded by mistake.`}
          submit="Remove decision"
          onClose={close}
          action={async () => {
            await call(removeDecision, { params: { decisionId: open.remove.id } });
            close();
            await reload();
          }}
        />
      )}
    </Section>
  );
}
