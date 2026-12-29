// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a case can go from here, as buttons beside its title. Each asks in
// a dialog for what that step needs, and nothing moves by itself.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  DateInput,
  Notice,
  RadioGroup,
  useAnnounce,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useState } from 'react';

import {
  addToCase,
  caseMessages,
  closeCase,
  moveCase,
  nextStates,
  outcomeResults,
} from '../../contracts/index.ts';
import type { CaseMoveInput, CaseState, OutcomeResult } from '../../contracts/index.ts';
import { lastField, naming, refuse } from '../forms.ts';
import { FormDialog, LongBox, SelectBox } from '../Page.tsx';
import { counted, offered, resultWords } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

type Step = CaseMoveInput['to'];

const steps: Readonly<
  Record<Step, { button: string; title: string; description: string; submit: string; done: string }>
> = {
  open: {
    button: 'Start working with them',
    title: 'Start working with them',
    description: 'Their wait ends on this day, and the first review is set from it.',
    submit: 'Start',
    done: 'You have started working with them.',
  },
  waiting: {
    button: 'Put on the waiting list',
    title: 'Put on the waiting list',
    description: 'You have agreed to help, but not yet. They stay in the count of people waiting.',
    submit: 'Put on the list',
    done: 'They are on the waiting list.',
  },
  declined: {
    button: 'Turn down',
    title: 'Turn this referral down',
    description:
      'Nothing is sent to anyone. Tell the person or whoever referred them yourself, and add a note of what you said before you do this.',
    submit: 'Turn down',
    done: 'The referral is turned down.',
  },
  referred: {
    button: 'Look at this again',
    title: 'Look at this referral again',
    description: 'It goes back to the referrals waiting for a decision.',
    submit: 'Look again',
    done: 'The referral is waiting for a decision again.',
  },
};

const reopen = {
  button: 'Open again',
  title: 'Open this case again',
  description: 'How it ended is kept in the history. You will be asked again when it next closes.',
  submit: 'Open again',
  done: 'The case is open again.',
};

const wordsFor = (from: CaseState, to: Step) =>
  from === 'closed' && to === 'open' ? reopen : steps[to];

function MoveDialog({
  to,
  record,
  choices,
  onChanged,
  onClose,
}: PartProps & { to: Step; onClose: () => void }) {
  const words = wordsFor(record.state, to);
  // The dialog closes and only a tag beside the title changes, so the step is said in words.
  const announce = useAnnounce();
  const needsSomeone = to === 'open' && !record.on.some(({ kind }) => kind === 'assigned');
  const [on, setOn] = useState<string | null>(todayIn(useTenantTimeZone()));
  const [reason, setReason] = useState('');
  const [memberId, setMemberId] = useState('');
  const form = useSubmit(
    ['memberId', 'reason', 'on'],
    naming(lastField, async () => {
      if (needsSomeone && memberId === '') {
        refuse([{ field: 'body.memberId', message: caseMessages.staff }]);
      }
      const params = { caseId: record.id };
      if (needsSomeone) {
        await call(addToCase, { params, body: { kind: 'assigned', memberId, teamId: null } });
      }
      onChanged(
        await call(moveCase, {
          params,
          body: { to, on: on ?? '', reason: to === 'declined' && reason !== '' ? reason : null },
        }),
      );
      announce(words.done);
      onClose();
    }),
  );
  return (
    <FormDialog
      title={words.title}
      description={words.description}
      submit={words.submit}
      tone={to === 'declined' ? 'danger' : 'primary'}
      form={form}
      onClose={onClose}
    >
      {needsSomeone && (
        <SelectBox
          id="memberId"
          label="Who will work with them"
          hint="It goes in this person's caseload. You can add others afterwards."
          value={memberId}
          none="Choose someone"
          options={choices.options.members.map(({ id, name }) => ({
            value: id,
            label: name ?? 'Not named yet',
          }))}
          error={form.errorFor('memberId')}
          onChange={setMemberId}
        />
      )}
      {to === 'declined' && (
        <SelectBox
          id="reason"
          label="Why"
          value={reason}
          none="Choose a reason"
          options={offered(choices.lists, 'declineReasons').map(({ code, label }) => ({
            value: code,
            label,
          }))}
          error={form.errorFor('reason')}
          onChange={setReason}
        />
      )}
      <DateInput id="on" legend="Date" value={on} error={form.errorFor('on')} onChange={setOn} />
    </FormDialog>
  );
}

interface Answer {
  result: OutcomeResult | '';
  note: string;
}

function CloseDialog({ record, choices, onChanged, onClose }: PartProps & { onClose: () => void }) {
  const outcomes =
    choices.options.services.find(({ id }) => id === record.service.id)?.outcomes ?? [];
  const announce = useAnnounce();
  const [on, setOn] = useState<string | null>(todayIn(useTenantTimeZone()));
  const [reason, setReason] = useState('');
  const [summary, setSummary] = useState('');
  const [answers, setAnswers] = useState<Readonly<Record<string, Answer>>>(() =>
    Object.fromEntries(
      outcomes.map(({ id }) => {
        const before = record.outcomes.find(({ outcomeId }) => outcomeId === id);
        return [id, { result: before?.result ?? '', note: before?.note ?? '' }];
      }),
    ),
  );
  const goals = record.goals.filter(({ state }) => state === 'active').length;
  const concerns = record.flags.filter(({ endedOn }) => endedOn === null).length;
  const booked = record.appointments.filter(({ state }) => state === 'booked').length;
  const loose = [
    goals > 0 && counted(goals, 'goal still being worked on', 'goals still being worked on'),
    concerns > 0 && counted(concerns, 'concern still open', 'concerns still open'),
    booked > 0 && counted(booked, 'appointment still booked', 'appointments still booked'),
  ].filter((text) => text !== false);
  const form = useSubmit(
    ['reason', ...outcomes.map(({ id }) => `result-${id}`), 'summary', 'on'],
    naming(lastField, async () => {
      refuse(
        outcomes
          .filter(({ id }) => answers[id]?.result === '')
          .map(({ id, name }) => ({
            field: `body.result-${id}`,
            // One line for each outcome, so each says which it is about.
            message:
              name === null || name === ''
                ? caseMessages.result
                : `Choose whether this outcome was reached: ${name}.`,
          })),
      );
      onChanged(
        await call(closeCase, {
          params: { caseId: record.id },
          body: {
            on: on ?? '',
            reason,
            summary,
            outcomes: outcomes.map(({ id }) => ({
              outcomeId: id,
              result: answers[id]?.result as OutcomeResult,
              note: answers[id]?.note ?? '',
            })),
          },
        }),
      );
      announce('The case is closed.');
      onClose();
    }),
  );
  const answer = (id: string, next: Partial<Answer>) => {
    setAnswers((now) => ({ ...now, [id]: { result: '', note: '', ...now[id], ...next } }));
  };
  return (
    <FormDialog
      title="Close this case"
      description="Say how things ended for them. It can be opened again if they come back."
      submit="Close the case"
      form={form}
      onClose={onClose}
    >
      {loose.length > 0 && (
        <Notice tone="warning" title="Some things are not finished">
          <p>{`There ${loose[0]?.startsWith('1 ') === true ? 'is' : 'are'} ${loose.join(', ')}. You can close it anyway, and they stay as they are.`}</p>
        </Notice>
      )}
      <SelectBox
        id="reason"
        label="Why it is ending"
        value={reason}
        none="Choose a reason"
        options={offered(choices.lists, 'endReasons').map(({ code, label }) => ({
          value: code,
          label,
        }))}
        error={form.errorFor('reason')}
        onChange={setReason}
      />
      {outcomes.map(({ id, name }) => (
        <div key={id} className="flex flex-col gap-3 border-l-2 border-divider pl-4">
          <RadioGroup
            id={`result-${id}`}
            name={`result-${id}`}
            legend={name ?? 'An outcome'}
            value={answers[id]?.result ?? ''}
            error={form.errorFor(`result-${id}`)}
            onValueChange={(value) => {
              answer(id, { result: value as OutcomeResult });
            }}
            options={outcomeResults.map((value) => ({ value, label: resultWords[value].label }))}
          />
          <LongBox
            id={`note-${id}`}
            label="What changed"
            optional
            rows={2}
            value={answers[id]?.note ?? ''}
            onChange={(note) => {
              answer(id, { note });
            }}
          />
        </div>
      ))}
      <LongBox
        id="summary"
        label="Summary"
        hint="What you did together, how things are now, and what happens next for them."
        rows={6}
        value={summary}
        error={form.errorFor('summary')}
        onChange={setSummary}
      />
      <DateInput id="on" legend="Date" value={on} error={form.errorFor('on')} onChange={setOn} />
    </FormDialog>
  );
}

export function NextSteps(part: PartProps) {
  const { record } = part;
  const [asked, setAsked] = useState<Step | 'close' | null>(null);
  const moves = record.can.allocate ? nextStates[record.state] : [];
  const order: readonly Step[] = ['open', 'waiting', 'referred', 'declined'];
  const close = record.state === 'open' && record.can.work;
  const shown = order.filter((to) => moves.includes(to));
  return (
    <>
      {close && (
        <Button
          variant="primary"
          onClick={() => {
            setAsked('close');
          }}
        >
          Close the case
        </Button>
      )}
      {shown.map((to, index) => (
        <Button
          key={to}
          variant={
            to === 'declined' ? 'dangerOutline' : index === 0 && !close ? 'primary' : 'secondary'
          }
          onClick={() => {
            setAsked(to);
          }}
        >
          {wordsFor(record.state, to).button}
        </Button>
      ))}
      {asked === 'close' && (
        <CloseDialog
          {...part}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
      {asked !== null && asked !== 'close' && (
        <MoveDialog
          {...part}
          to={asked}
          onClose={() => {
            setAsked(null);
          }}
        />
      )}
    </>
  );
}
