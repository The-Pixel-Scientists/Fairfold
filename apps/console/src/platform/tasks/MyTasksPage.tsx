// SPDX-License-Identifier: AGPL-3.0-or-later
//
// My tasks (issue 179): every open task given to the signed-in member,
// across applications, organisations, payments and board meetings, soonest
// due first, with how late the late ones are. Each links to its record,
// where the rest of its story is; one press marks it done.

import { call } from '@pixel-scientists/domain/api';
import { changeTask, getMyTasks } from '@pixel-scientists/domain/tasks';
import type { MyTasks, Task } from '@pixel-scientists/domain/tasks';
import {
  Button,
  DataTable,
  EmptyState,
  Link,
  NotFoundPage,
  PageHeader,
  Stats,
  Tag,
  WhenLoaded,
  asProblem,
  dueTone,
  standing,
  taskDay,
  useCan,
  useLoad,
  useListView,
  useWording,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

const loadMine = () => call(getMyTasks, {});

/** The first letter in capitals. */
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Mine({ loaded }: { loaded: MyTasks }) {
  const words = useWording();
  const [tasks, setTasks] = useState(loaded.tasks);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');

  const kinds: Record<string, string> = {
    application: 'Application',
    organisation: upper(words('applicant.organisation')),
    payment: 'Payment',
    meeting: 'Board meeting',
  };
  const kindOf = (task: Task) =>
    task.about === null ? 'Other' : (kinds[task.about.kind] ?? upper(task.about.kind));

  async function finish(task: Task) {
    setSaid('');
    setProblem('');
    try {
      await call(
        changeTask,
        { params: { taskId: task.id }, body: { status: 'done' } },
        task.updatedAt === undefined ? {} : { openedAt: task.updatedAt },
      );
      setTasks((now) => now.filter((one) => one.id !== task.id));
      setSaid('Task marked as done. It no longer shows here.');
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      // Show the tasks as they are now, and the next press is made from that.
      if (hasChanged(error)) {
        await loadMine().then(
          (now) => {
            setTasks(now.tasks);
          },
          () => undefined,
        );
      }
    }
  }

  const late = tasks.filter((task) => (task.overdueDays ?? 0) > 0);
  const thisWeek = tasks.filter(
    (task) => task.overdueDays !== null && task.overdueDays <= 0 && task.overdueDays > -7,
  );
  const kindsHeld = [...new Set(tasks.map(kindOf))].sort();

  const columns: readonly Column<Task>[] = [
    {
      key: 'title',
      header: 'Task',
      rowHeader: true,
      sortable: true,
      cell: (task) => (
        <span className="flex flex-col gap-1">
          <span>{task.title}</span>
          {task.automatic && <span className="text-sm text-muted">Made by the round</span>}
        </span>
      ),
    },
    {
      key: 'about',
      header: 'On',
      cell: (task) =>
        task.about === null ? (
          <span className="text-muted">A record you cannot open</span>
        ) : (
          <span className="flex flex-col gap-1">
            <Link to={task.about.path}>{task.about.label}</Link>
            <span className="text-sm text-muted">{kindOf(task)}</span>
          </span>
        ),
    },
    {
      key: 'due',
      header: 'Due',
      sortable: true,
      cell: (task) => (task.dueOn === null ? 'No date' : taskDay(task.dueOn)),
    },
    {
      key: 'standing',
      header: 'Where it stands',
      cell: (task) => <Tag tone={dueTone(task)}>{standing(task)}</Tag>,
    },
    {
      key: 'done',
      header: <span className="sr-only">Actions</span>,
      cell: (task) => (
        <Button
          onClick={() => {
            void finish(task);
          }}
        >
          Mark as done<span className="sr-only">: {task.title}</span>
        </Button>
      ),
    },
  ];

  const view = useListView({
    list: 'my_tasks',
    noun: { one: 'task', other: 'tasks' },
    fileName: 'my-tasks',
    rows: tasks,
    search: { label: 'Task', text: (task) => `${task.title} ${task.about?.label ?? ''}` },
    filters: [
      {
        key: 'when',
        label: 'When',
        all: 'Any time',
        options: [
          { value: 'late', label: 'Late' },
          { value: 'week', label: 'Due within a week' },
          { value: 'none', label: 'No date' },
        ],
        matches: (task, value) =>
          value === 'late'
            ? (task.overdueDays ?? 0) > 0
            : value === 'week'
              ? task.overdueDays !== null && task.overdueDays <= 0 && task.overdueDays > -7
              : task.dueOn === null,
      },
      {
        key: 'on',
        label: 'On',
        all: 'Any record',
        options: kindsHeld.map((kind) => ({ value: kind, label: kind })),
        matches: (task, value) => kindOf(task) === value,
      },
    ],
    sorts: {
      title: (task) => task.title,
      due: (task) => task.dueOn ?? '9999-12-31',
    },
    defaultSort: { key: 'due', direction: 'ascending' },
    csv: [
      { header: 'Task', value: (task) => task.title },
      { header: 'On', value: (task) => task.about?.label ?? '' },
      { header: 'Kind', value: kindOf },
      { header: 'Due', value: (task) => task.dueOn ?? '' },
      { header: 'Where it stands', value: standing },
    ],
  });

  const next = late[0] ?? thisWeek[0];

  return (
    <div className="flex flex-col gap-stack">
      <Stats
        label="Your open tasks"
        items={[
          { label: 'Open', value: String(tasks.length) },
          {
            label: 'Late',
            value: String(late.length),
            detail: late.length === 0 ? 'Nothing is late.' : 'Start with these.',
          },
          { label: 'Due within a week', value: String(thisWeek.length) },
          {
            label: 'No date',
            value: String(tasks.filter((task) => task.dueOn === null).length),
          },
        ]}
      />
      {next?.about !== undefined && next.about !== null && (
        <p className="text-body text-ink">
          Next: {next.title}, on <Link to={next.about.path}>{next.about.label}</Link>
          {next.dueOn === null ? '.' : `, ${standing(next).toLowerCase()}.`}
        </p>
      )}
      <SaidNotice>{said}</SaidNotice>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <section className="flex flex-col gap-3">
        {tasks.length > 0 && view.toolbar}
        <DataTable
          caption="Your open tasks, soonest due first"
          captionHidden
          columns={columns}
          rows={view.rows}
          rowKey={(task) => task.id}
          sort={view.sort}
          onSortChange={view.onSortChange}
          empty={
            tasks.length === 0 ? (
              <EmptyState title="Nothing to do" headingLevel="h2">
                <p>
                  When a colleague gives you a task, or a round makes one for you, it appears here.
                </p>
              </EmptyState>
            ) : (
              <p className="text-body text-muted">No tasks match.</p>
            )
          }
        />
        {view.pager}
      </section>
    </div>
  );
}

/** The signed-in member's own open tasks. */
export default function MyTasksPage() {
  const { state, retry } = useLoad(loadMine);
  if (!useCan('platform.tasks.use')) return <NotFoundPage />;
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title="My tasks"
        description="The work given to you on any record, the late ones first. Open a record to see the rest of its story."
      />
      <WhenLoaded state={state} label="Loading your tasks" retry={retry}>
        {(loaded) => <Mine loaded={loaded} />}
      </WhenLoaded>
    </div>
  );
}
