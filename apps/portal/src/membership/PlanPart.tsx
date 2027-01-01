// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's plan for the year: what they are aiming for, their goals, and
// what they make of it at the end.

import {
  addMyGoal,
  formatDay,
  removeMyGoal,
  saveMyGoal,
  saveMyPlan,
} from '@pixel-scientists/membership/contracts';
import type { Goal, GoalInput, MyDevelopment } from '@pixel-scientists/membership/contracts';
import {
  Button,
  ErrorSummary,
  FormField,
  Input,
  Tag,
  Textarea,
  useSubmit,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import { callApi } from '../api.ts';
import { Block, Paragraphs } from '../apply/parts.tsx';
import { AskFirst, naming } from '../own/parts.tsx';
import type { ChangeRecord } from './ActivityPart.tsx';

const lastPart = (field: string): string => field.split('.').at(-1) ?? field;

/** The year a record starts in, which its routes know it by. */
const yearOf = (record: MyDevelopment): number => Number(record.year.startsOn.slice(0, 4));

type Saved = (record: MyDevelopment, done: string) => void;

function FormButtons({
  pending,
  label,
  onCancel,
}: {
  pending: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      <Button
        type="submit"
        variant="primary"
        className="w-full sm:w-auto"
        aria-disabled={pending || undefined}
      >
        {label}
      </Button>
      <Button className="w-full sm:w-auto" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function PlanForm({
  record,
  onSaved,
  onCancel,
}: {
  record: MyDevelopment;
  onSaved: Saved;
  onCancel: () => void;
}) {
  const [aims, setAims] = useState(record.year.plan?.aims ?? '');
  const [lookingBack, setLookingBack] = useState(record.year.plan?.lookingBack ?? '');
  const opened = useOpened(record.year.plan);
  const form = useSubmit(
    ['aims', 'lookingBack'],
    naming(lastPart, async () => {
      onSaved(
        await opened((options) =>
          callApi(
            saveMyPlan,
            { query: { year: yearOf(record) }, body: { aims, lookingBack } },
            options,
          ),
        ),
        'Your plan is saved.',
      );
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField
        id="aims"
        label="What do you want to get better at this year?"
        error={form.errorFor('aims')}
      >
        <Textarea
          rows={5}
          maxLength={4000}
          value={aims}
          onChange={(event) => {
            setAims(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormField
        id="lookingBack"
        label="Looking back (optional)"
        hint="For the end of the year: what changed in how you work, and what comes next."
        error={form.errorFor('lookingBack')}
      >
        <Textarea
          rows={5}
          maxLength={4000}
          value={lookingBack}
          onChange={(event) => {
            setLookingBack(event.currentTarget.value);
          }}
        />
      </FormField>
      <FormButtons pending={form.pending} label="Save plan" onCancel={onCancel} />
    </form>
  );
}

function GoalForm({
  record,
  goal,
  onSaved,
  onCancel,
}: {
  record: MyDevelopment;
  goal: Goal | null;
  onSaved: Saved;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState({
    words: goal?.words ?? '',
    how: goal?.how ?? '',
    dueOn: goal?.dueOn ?? '',
    doneOn: goal?.doneOn ?? '',
    cameOfIt: goal?.cameOfIt ?? '',
  });
  const opened = useOpened(goal);
  const set = (key: keyof typeof draft) => (change: { currentTarget: { value: string } }) => {
    setDraft({ ...draft, [key]: change.currentTarget.value });
  };
  const form = useSubmit(
    ['words', 'how', 'dueOn', 'doneOn', 'cameOfIt'],
    naming(lastPart, async () => {
      const body: GoalInput = {
        ...draft,
        dueOn: draft.dueOn === '' ? null : draft.dueOn,
        doneOn: draft.doneOn === '' ? null : draft.doneOn,
      };
      onSaved(
        goal === null
          ? await callApi(addMyGoal, { query: { year: yearOf(record) }, body })
          : await opened((options) =>
              callApi(saveMyGoal, { params: { goalId: goal.id }, body }, options),
            ),
        goal === null ? 'Your goal is added.' : 'Your goal is saved.',
      );
    }),
  );
  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-prose flex-col gap-5">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <FormField id="words" label="What is the goal?" error={form.errorFor('words')}>
        <Input autoComplete="off" maxLength={300} value={draft.words} onChange={set('words')} />
      </FormField>
      <FormField id="how" label="How will you do it? (optional)" error={form.errorFor('how')}>
        <Textarea rows={3} maxLength={1000} value={draft.how} onChange={set('how')} />
      </FormField>
      <FormField id="dueOn" label="Done by (optional)" error={form.errorFor('dueOn')}>
        <Input type="date" value={draft.dueOn} onChange={set('dueOn')} />
      </FormField>
      {goal !== null && (
        <>
          <FormField
            id="doneOn"
            label="The day you did it (optional)"
            hint="Leave it empty while there is more to do."
            error={form.errorFor('doneOn')}
          >
            <Input type="date" max={record.today} value={draft.doneOn} onChange={set('doneOn')} />
          </FormField>
          <FormField
            id="cameOfIt"
            label="What came of it (optional)"
            error={form.errorFor('cameOfIt')}
          >
            <Textarea rows={3} maxLength={1000} value={draft.cameOfIt} onChange={set('cameOfIt')} />
          </FormField>
        </>
      )}
      <FormButtons
        pending={form.pending}
        label={goal === null ? 'Add goal' : 'Save goal'}
        onCancel={onCancel}
      />
    </form>
  );
}

function GoalRow({
  goal,
  record,
  pending,
  run,
  onChange,
}: {
  goal: Goal;
  record: MyDevelopment;
  pending: boolean;
  run: ChangeRecord;
  onChange: () => void;
}) {
  const late = goal.doneOn === null && goal.dueOn !== null && goal.dueOn < record.today;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">
          {goal.words}
        </h3>
        {goal.doneOn !== null ? (
          <Tag tone="success">{`Done ${formatDay(goal.doneOn)}`}</Tag>
        ) : (
          goal.dueOn !== null && (
            <Tag tone={late ? 'warning' : 'neutral'}>{`By ${formatDay(goal.dueOn)}`}</Tag>
          )
        )}
      </div>
      {goal.how !== '' && <Paragraphs text={goal.how} />}
      {goal.cameOfIt !== '' && <Paragraphs text={goal.cameOfIt} />}
      {record.open && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button className="w-full sm:w-auto" onClick={onChange}>
            {goal.doneOn === null ? 'Change or mark as done' : 'Change'}{' '}
            <span className="sr-only">{goal.words}</span>
          </Button>
          <AskFirst
            label="Remove"
            about={goal.words}
            title="Remove this goal?"
            description="It comes out of your plan. What you logged for it stays in your record."
            confirm="Remove goal"
            keep="Keep it"
            pending={pending}
            action={() =>
              run(
                () => callApi(removeMyGoal, { params: { goalId: goal.id } }),
                'Your goal is removed.',
              )
            }
          />
        </div>
      )}
    </>
  );
}

/** What is being written: the plan itself, a new goal, or one goal by its id. */
type Writing = 'plan' | 'goal' | `goal:${string}` | null;

export function PlanPart({
  record,
  pending,
  run,
}: {
  record: MyDevelopment;
  pending: boolean;
  run: ChangeRecord;
}) {
  const [writing, setWriting] = useState<Writing>(null);
  const { plan } = record.year;
  const goals = plan?.goals ?? [];
  const written = plan !== null && (plan.aims !== '' || plan.lookingBack !== '');
  const saved: Saved = (next, done) => {
    setWriting(null);
    void run(() => Promise.resolve(next), done);
  };
  const cancel = () => {
    setWriting(null);
  };
  return (
    <Block title="Your plan">
      {writing === 'plan' ? (
        <PlanForm record={record} onSaved={saved} onCancel={cancel} />
      ) : (
        <>
          {written ? (
            <>
              <Paragraphs text={plan.aims} />
              {plan.lookingBack !== '' && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-body font-semibold text-ink">Looking back</h3>
                  <Paragraphs text={plan.lookingBack} />
                </div>
              )}
            </>
          ) : (
            <p className="max-w-prose text-body text-ink">
              {record.open
                ? 'Say what you want to get better at this year, then add a goal or two.'
                : 'You did not write a plan for this year.'}
            </p>
          )}
          {record.open && writing === null && (
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Button
                className="w-full sm:w-auto"
                onClick={() => {
                  setWriting('plan');
                }}
              >
                {written ? 'Change your plan' : 'Write your plan'}
              </Button>
              <Button
                className="w-full sm:w-auto"
                onClick={() => {
                  setWriting('goal');
                }}
              >
                Add a goal
              </Button>
            </div>
          )}
        </>
      )}
      {writing === 'goal' && (
        <GoalForm record={record} goal={null} onSaved={saved} onCancel={cancel} />
      )}
      {goals.length > 0 && (
        <ul role="list" className="flex flex-col divide-y divide-divider border-y border-divider">
          {goals.map((goal) => (
            <li key={goal.id} className="flex flex-col gap-3 py-4">
              {writing === `goal:${goal.id}` ? (
                <GoalForm record={record} goal={goal} onSaved={saved} onCancel={cancel} />
              ) : (
                <GoalRow
                  goal={goal}
                  record={record}
                  pending={pending}
                  run={run}
                  onChange={() => {
                    setWriting(`goal:${goal.id}`);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
