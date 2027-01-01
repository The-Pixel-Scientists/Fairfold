// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks on one record (issue 179): what is open and when it is due,
// late ones first in the eye, who has each, and one press to finish one.
// A member who uses tasks adds one for a colleague who can see the record.
// Finished tasks stay one click away. Each tool gives its own two routes,
// from recordTaskRoutes; changing a task is the platform's route.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import type { JsonRouteContract } from '@pixel-scientists/domain/api';
import { changeTask } from '@pixel-scientists/domain/tasks';
import type { Task, TaskInput, TaskList } from '@pixel-scientists/domain/tasks';
import { useMemo, useState } from 'react';

import { useSubmit } from '../auth/useSubmit.ts';
import { Button } from '../Button.tsx';
import { ErrorSummary } from '../ErrorSummary.tsx';
import { FormField, Input, Select, Textarea } from '../FormField.tsx';
import { DateInput } from '../forms/DateInput.tsx';
import { Panel } from '../layout/Panel.tsx';
import { Tag } from '../layout/Tag.tsx';
import { useLoad } from '../data/useLoad.tsx';
import { asProblem } from '../auth/problems.ts';
import { useCan } from '../session/SessionProvider.tsx';
import { dueTone, memberWords, standing, taskDay } from './words.ts';
import { hasChanged } from '../tool/useOpened.ts';
import { SaidNotice } from '../working/SaidNotice.tsx';

const BOXES = ['task-title', 'task-assignee', 'task-due', 'task-detail'];

/** The box a problem from the API belongs to. */
function boxFor(field: string): string {
  const name = field.replace(/^body\./, '').split('.')[0];
  if (name === 'assigneeId') return 'task-assignee';
  if (name === 'dueOn') return 'task-due';
  if (name === 'detail') return 'task-detail';
  return 'task-title';
}

export interface RecordTasksPanelProps {
  /** The record's two task routes, from recordTaskRoutes. */
  routes: { readonly list: JsonRouteContract; readonly add: JsonRouteContract };
  /** The path parameters naming the record, such as `{ meetingId }`. */
  params: Readonly<Record<string, string>>;
  /** What the record is, for the empty state, such as "this meeting". */
  record: string;
  /** The panel's heading. "Tasks" without one. */
  title?: string;
  headingLevel?: 'h2' | 'h3';
}

const UNEXPECTED = 'Something went wrong. Try again.';

export function RecordTasksPanel({
  routes,
  params,
  record,
  title = 'Tasks',
  headingLevel,
}: RecordTasksPanelProps) {
  const canUse = useCan('platform.tasks.use');
  const paramsKey = JSON.stringify(params);
  // Read once per record: the routes are constants, and the key is the record's parameters.
  const load = useMemo(
    () => (key: string) =>
      call(routes.list, {
        params: JSON.parse(key) as Record<string, string>,
      } as never) as unknown as Promise<TaskList>,
    [routes.list],
  );
  const { state, retry } = useLoad(load, paramsKey);
  const [changed, setList] = useState<TaskList | null>(null);
  const list = changed ?? (state.status === 'ready' ? state.value : null);
  const failed = state.status === 'failed' ? state.message : '';
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [detail, setDetail] = useState('');
  const form = useSubmit(BOXES, async () => {
    const body: TaskInput = {
      title: taskTitle,
      detail,
      assigneeId: assigneeId === '' ? null : assigneeId,
      dueOn,
    };
    try {
      setList(await (call(routes.add, { params, body } as never) as unknown as Promise<TaskList>));
    } catch (error) {
      if (!(error instanceof ProblemError) || error.errors.length === 0) throw error;
      throw new ProblemError(error.status, error.detail, {
        ...(error.requestId === null ? {} : { requestId: error.requestId }),
        errors: error.errors.map(({ field, message }) => ({ field: boxFor(field), message })),
      });
    }
    setAdding(false);
    setSaid('Task added.');
  });

  async function setStatus(task: Task, status: Task['status']) {
    setSaid('');
    setProblem('');
    try {
      const updated = await call(
        changeTask,
        { params: { taskId: task.id }, body: { status } },
        task.updatedAt === undefined ? {} : { openedAt: task.updatedAt },
      );
      if (list !== null) {
        setList({
          ...list,
          tasks: list.tasks.map((one) => (one.id === updated.id ? updated : one)),
        });
      }
      setSaid(status === 'open' ? 'Task opened again.' : 'Task marked as done.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? UNEXPECTED);
      // Show the task as it is now, and the next press is made from that.
      if (hasChanged(error)) await load(paramsKey).then(setList, () => undefined);
    }
  }

  const open = list?.tasks.filter((task) => task.status === 'open') ?? [];
  const closed = list?.tasks.filter((task) => task.status !== 'open') ?? [];
  const late = open.filter((task) => (task.overdueDays ?? 0) > 0).length;

  const row = (task: Task) => (
    <li
      key={task.id}
      className="flex flex-wrap items-start justify-between gap-3 border-t border-divider py-3 first:border-t-0"
    >
      {/* A title or a detail with a long word and no spaces breaks, so the page never scrolls sideways. */}
      <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
        <p className={task.status === 'open' ? 'text-body text-ink' : 'text-body text-muted'}>
          {task.title}
        </p>
        {task.detail !== '' && (
          <p className="text-sm whitespace-pre-line text-muted">{task.detail}</p>
        )}
        <p className="text-sm text-muted">
          {memberWords(task.assignee)}
          {task.dueOn !== null && <> · due {taskDay(task.dueOn)}</>}
          {task.automatic && <> · made by the round</>}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Tag tone={dueTone(task)}>{standing(task)}</Tag>
        {canUse && (
          <Button
            onClick={() => {
              void setStatus(task, task.status === 'open' ? 'done' : 'open');
            }}
          >
            {task.status === 'open' ? 'Mark as done' : 'Open again'}
            <span className="sr-only">: {task.title}</span>
          </Button>
        )}
      </div>
    </li>
  );

  return (
    <Panel
      title={title}
      headingLevel={headingLevel}
      actions={
        canUse && list !== null && !adding ? (
          <Button
            onClick={() => {
              setSaid('');
              setProblem('');
              setTaskTitle('');
              setAssigneeId('');
              setDueOn(null);
              setDetail('');
              setAdding(true);
            }}
          >
            Add a task
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        {failed !== '' && (
          <p className="text-body text-muted">
            The tasks did not load.{' '}
            <Button variant="quiet" onClick={retry}>
              Load the tasks again
            </Button>
          </p>
        )}
        {list === null && failed === '' && <p className="text-body text-muted">Loading tasks…</p>}
        {list !== null && (
          <p className="text-sm text-muted">
            {open.length === 0
              ? `Nothing to do on ${record}.`
              : `${String(open.length)} open${late > 0 ? `, ${String(late)} late` : ''}.`}
          </p>
        )}
        <SaidNotice>{said}</SaidNotice>
        {problem !== '' && (
          <p role="alert" className="text-body text-danger">
            {problem}
          </p>
        )}
        {open.length > 0 && <ul aria-label="Open tasks">{open.map(row)}</ul>}
        {closed.length > 0 && (
          <div>
            <Button
              variant="quiet"
              aria-expanded={showDone}
              onClick={() => {
                setShowDone((now) => !now);
              }}
            >
              {showDone ? 'Hide' : 'Show'} {String(closed.length)} finished{' '}
              {closed.length === 1 ? 'task' : 'tasks'}
            </Button>
            {showDone && <ul aria-label="Finished tasks">{closed.map(row)}</ul>}
          </div>
        )}
        {adding && list !== null && (
          <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
            <ErrorSummary key={form.attempt} errors={form.errors} />
            <FormField
              id="task-title"
              label="What needs doing"
              hint="Such as: Chase the signed agreement."
              error={form.errorFor('task-title')}
            >
              <Input
                value={taskTitle}
                maxLength={200}
                onChange={(event) => {
                  setTaskTitle(event.currentTarget.value);
                }}
              />
            </FormField>
            <FormField
              id="task-assignee"
              label="Who does it"
              hint="Only colleagues who can see this record are listed."
              error={form.errorFor('task-assignee')}
              className="w-full max-w-sm"
            >
              <Select
                value={assigneeId}
                onChange={(event) => {
                  setAssigneeId(event.currentTarget.value);
                }}
              >
                <option value="">Nobody yet</option>
                {list.assignable.map((member) => (
                  <option key={member.membershipId} value={member.membershipId}>
                    {memberWords(member)}
                  </option>
                ))}
              </Select>
            </FormField>
            <DateInput
              legend="Due date (optional)"
              id="task-due"
              hint="For example, 31 3 2027."
              error={form.errorFor('task-due')}
              value={dueOn}
              onChange={setDueOn}
            />
            <FormField
              id="task-detail"
              label="Detail (optional)"
              error={form.errorFor('task-detail')}
            >
              <Textarea
                rows={3}
                value={detail}
                onChange={(event) => {
                  setDetail(event.currentTarget.value);
                }}
              />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                onClick={() => {
                  setAdding(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
                Add the task
              </Button>
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}
