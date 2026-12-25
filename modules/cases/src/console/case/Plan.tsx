// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The plan: what the person wants to change, and who does what by when.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  Button,
  Checkbox,
  DateInput,
  EmptyState,
  Panel,
  RadioGroup,
  Tag,
  useSubmit,
  useTenantTimeZone,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addCaseAction,
  addCaseGoal,
  goalStates,
  isLive,
  updateCaseAction,
  updateCaseGoal,
} from '../../contracts/index.ts';
import type { ActionInput, CaseAction, CaseGoal, GoalState } from '../../contracts/index.ts';
import { lastField, naming } from '../forms.ts';
import { FormDialog, LongBox, nameOf, RowButton, SelectBox, TextBox } from '../Page.tsx';
import { dueWords, formatDay, goalWords } from '../words.ts';
import type { PartProps } from './CasePage.tsx';

function GoalDialog({
  record,
  goal,
  onChanged,
  onClose,
}: PartProps & { goal: CaseGoal | null; onClose: () => void }) {
  const opened = useOpened(goal);
  const [title, setTitle] = useState(goal?.title ?? '');
  const [detail, setDetail] = useState(goal?.detail ?? '');
  const [state, setState] = useState<GoalState>(goal?.state ?? 'active');
  const [dueOn, setDueOn] = useState(goal?.dueOn ?? null);
  const form = useSubmit(
    ['title', 'detail', 'dueOn', 'state'],
    naming(lastField, async () => {
      const body = { title, detail, state, dueOn };
      onChanged(
        goal === null
          ? await call(addCaseGoal, { params: { caseId: record.id }, body })
          : await opened((options) =>
              call(
                updateCaseGoal,
                { params: { caseId: record.id, goalId: goal.id }, body },
                options,
              ),
            ),
      );
      onClose();
    }),
  );
  return (
    <FormDialog
      title={goal === null ? 'Add a goal' : 'Change this goal'}
      submit={goal === null ? 'Add goal' : 'Save goal'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        id="title"
        label="What they want to change"
        hint="In their own words where you can, such as “Get my own front door key”."
        value={title}
        error={form.errorFor('title')}
        onChange={setTitle}
      />
      <LongBox
        id="detail"
        label="More about it"
        optional
        hint="Such as how you will both know it has been met."
        value={detail}
        error={form.errorFor('detail')}
        onChange={setDetail}
      />
      <DateInput
        id="dueOn"
        legend="Aiming for (optional)"
        value={dueOn}
        error={form.errorFor('dueOn')}
        onChange={setDueOn}
      />
      {goal !== null && (
        <SelectBox
          id="state"
          label="How it stands"
          value={state}
          options={goalStates.map((value) => ({ value, label: goalWords[value].label }))}
          error={form.errorFor('state')}
          onChange={(next) => {
            setState(next as GoalState);
          }}
        />
      )}
    </FormDialog>
  );
}

type DoneBy = ActionInput['doneBy'];

function ActionDialog({
  record,
  choices,
  goal,
  action,
  onChanged,
  onClose,
}: PartProps & { goal: CaseGoal; action: CaseAction | null; onClose: () => void }) {
  const today = todayIn(useTenantTimeZone());
  const opened = useOpened(action);
  const [title, setTitle] = useState(action?.title ?? '');
  const [doneBy, setDoneBy] = useState<DoneBy>(action?.doneBy ?? 'staff');
  const [memberId, setMemberId] = useState(action?.member?.id ?? '');
  const [otherName, setOtherName] = useState(action?.otherName ?? '');
  const [dueOn, setDueOn] = useState(action?.dueOn ?? null);
  const [done, setDone] = useState(action !== null && action.doneOn !== null);
  const [doneOn, setDoneOn] = useState<string | null>(action?.doneOn ?? today);
  const form = useSubmit(
    ['title', 'doneBy', 'memberId', 'otherName', 'dueOn', 'doneOn'],
    naming(lastField, async () => {
      const body: ActionInput = {
        title,
        doneBy,
        memberId: doneBy === 'staff' && memberId !== '' ? memberId : null,
        otherName: doneBy === 'other' ? otherName : '',
        dueOn,
        doneOn: done ? doneOn : null,
      };
      onChanged(
        action === null
          ? await call(addCaseAction, { params: { caseId: record.id, goalId: goal.id }, body })
          : await opened((options) =>
              call(
                updateCaseAction,
                { params: { caseId: record.id, actionId: action.id }, body },
                options,
              ),
            ),
      );
      onClose();
    }),
  );
  const offeredMembers = choices.options.members.map(({ id, name }) => ({
    value: id,
    label: name ?? 'Not named yet',
  }));
  return (
    <FormDialog
      title={action === null ? 'Add an action' : 'Change this action'}
      description={`For the goal “${goal.title}”.`}
      submit={action === null ? 'Add action' : 'Save action'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        id="title"
        label="What needs doing"
        value={title}
        error={form.errorFor('title')}
        onChange={setTitle}
      />
      <RadioGroup
        id="doneBy"
        name="doneBy"
        legend="Who will do it"
        value={doneBy}
        onValueChange={(next) => {
          setDoneBy(next as DoneBy);
        }}
        options={[
          { value: 'staff', label: 'Someone in your team' },
          { value: 'client', label: record.clientName },
          { value: 'other', label: 'Someone else' },
        ]}
        error={form.errorFor('doneBy')}
      />
      {doneBy === 'staff' && (
        <SelectBox
          id="memberId"
          label="Which member of the team"
          hint="It shows on their first page here, once they can open the case."
          value={memberId}
          none="Choose someone"
          options={offeredMembers}
          error={form.errorFor('memberId')}
          onChange={setMemberId}
        />
      )}
      {doneBy === 'other' && (
        <TextBox
          id="otherName"
          label="Who"
          value={otherName}
          error={form.errorFor('otherName')}
          onChange={setOtherName}
        />
      )}
      <DateInput
        id="dueOn"
        legend="Due (optional)"
        value={dueOn}
        error={form.errorFor('dueOn')}
        onChange={setDueOn}
      />
      <div>
        <Checkbox label="It is done" checked={done} onCheckedChange={setDone} />
      </div>
      {done && (
        <DateInput
          id="doneOn"
          legend="Done on"
          value={doneOn}
          error={form.errorFor('doneOn')}
          onChange={setDoneOn}
        />
      )}
    </FormDialog>
  );
}

const doer = (action: CaseAction, client: string) =>
  action.doneBy === 'staff'
    ? nameOf(action.member)
    : action.doneBy === 'client'
      ? client
      : action.otherName;

function ActionRow({
  action,
  client,
  onChange,
}: {
  action: CaseAction;
  client: string;
  onChange: (() => void) | null;
}) {
  const today = todayIn(useTenantTimeZone());
  const due = action.dueOn === null ? null : dueWords(action.dueOn, today);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <span className="flex min-w-0 flex-col">
        <span className="wrap-anywhere text-ink">{action.title}</span>
        <span className="text-sm text-muted">{doer(action, client)}</span>
      </span>
      <span className="flex items-center gap-3 text-sm text-muted">
        {action.doneOn !== null ? (
          <Tag tone="success">{`Done ${formatDay(action.doneOn)}`}</Tag>
        ) : due === null ? (
          'No date set'
        ) : due.late ? (
          <Tag tone="warning">{due.text}</Tag>
        ) : (
          due.text
        )}
        {onChange !== null && <RowButton label="Change" target={action.title} onClick={onChange} />}
      </span>
    </li>
  );
}

type Asked =
  | { kind: 'goal'; goal: CaseGoal | null }
  | { kind: 'action'; goal: CaseGoal; action: CaseAction | null };

export function Plan(part: PartProps) {
  const { record } = part;
  const [asked, setAsked] = useState<Asked | null>(null);
  const may = record.can.work && isLive(record.state);
  const close = () => {
    setAsked(null);
  };
  const add = may && (
    <Button
      variant="primary"
      onClick={() => {
        setAsked({ kind: 'goal', goal: null });
      }}
    >
      Add a goal
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {record.goals.length === 0 ? (
        <EmptyState title="No plan yet" action={add}>
          <p>Agree with them what they want to change, then who will do what towards it.</p>
        </EmptyState>
      ) : (
        <>
          {add && <div>{add}</div>}
          {record.goals.map((goal) => (
            <Panel
              key={goal.id}
              title={goal.title}
              actions={
                <>
                  <Tag tone={goalWords[goal.state].tone}>{goalWords[goal.state].label}</Tag>
                  {may && (
                    <RowButton
                      label="Change"
                      target={`the goal ${goal.title}`}
                      onClick={() => {
                        setAsked({ kind: 'goal', goal });
                      }}
                    />
                  )}
                </>
              }
            >
              <div className="flex flex-col gap-3">
                {goal.detail !== '' && (
                  <p className="max-w-prose whitespace-pre-line wrap-anywhere text-body text-ink">
                    {goal.detail}
                  </p>
                )}
                {(goal.dueOn !== null || goal.endedOn !== null) && (
                  <p className="text-sm text-muted">
                    {goal.endedOn !== null
                      ? `Ended ${formatDay(goal.endedOn)}`
                      : `Aiming for ${formatDay(goal.dueOn ?? '')}`}
                  </p>
                )}
                {goal.actions.length > 0 && (
                  <ul
                    role="list"
                    aria-label={`Actions for ${goal.title}`}
                    className="flex flex-col divide-y divide-divider"
                  >
                    {goal.actions.map((action) => (
                      <ActionRow
                        key={action.id}
                        action={action}
                        client={record.clientName}
                        onChange={
                          may
                            ? () => {
                                setAsked({ kind: 'action', goal, action });
                              }
                            : null
                        }
                      />
                    ))}
                  </ul>
                )}
                {may && (
                  <div>
                    <RowButton
                      label="Add an action"
                      target={`for ${goal.title}`}
                      onClick={() => {
                        setAsked({ kind: 'action', goal, action: null });
                      }}
                    />
                  </div>
                )}
              </div>
            </Panel>
          ))}
        </>
      )}
      {asked?.kind === 'goal' && <GoalDialog {...part} goal={asked.goal} onClose={close} />}
      {asked?.kind === 'action' && (
        <ActionDialog {...part} goal={asked.goal} action={asked.action} onClose={close} />
      )}
    </div>
  );
}
