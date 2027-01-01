// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks a round makes for itself (issue 179): when an application enters
// one of its stages, when its award is released, or when the grantee accepts
// the agreement. Each is due some days later, for the application's owner,
// a chosen colleague or nobody yet. Staff who manage programmes change the
// list; the change applies to what happens next, never to tasks already made.

import { call } from '@pixel-scientists/domain/api';
import {
  asProblem,
  Button,
  DataTable,
  ErrorSummary,
  FormField,
  Input,
  memberWords,
  RadioGroup,
  Select,
  Textarea,
  useCan,
  useLoad,
  useSubmit,
  WhenLoaded,
  SaidNotice,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  getTaskTemplates,
  setTaskTemplates,
  taskAssignees,
  taskTriggers,
} from '../../contracts/index.ts';
import type {
  TaskAssignee,
  TaskTemplate,
  TaskTemplates,
  TaskTrigger,
} from '../../contracts/index.ts';
import { naming, topField } from './problems.ts';
import { Section } from './Page.tsx';

const loadTemplates = (roundId: string) => call(getTaskTemplates, { params: { roundId } });

const BOXES = [
  'template-trigger',
  'template-stage',
  'template-title',
  'template-due',
  'template-who',
  'template-member',
  'template-detail',
];

function boxFor(field: string): string {
  const name = field.replace(/^body\.templates\.\d+\./, '');
  switch (topField(name)) {
    case 'trigger':
      return 'template-trigger';
    case 'stageId':
      return 'template-stage';
    case 'dueDays':
      return 'template-due';
    case 'assignTo':
      return 'template-who';
    case 'assigneeId':
      return 'template-member';
    case 'detail':
      return 'template-detail';
    default:
      return 'template-title';
  }
}

/** A saved template as the list sends it back. */
const asInput = (template: TaskTemplate) => ({
  id: template.id,
  trigger: template.trigger,
  stageId: template.stageId,
  title: template.title,
  detail: template.detail,
  dueDays: template.dueDays,
  assignTo: template.assignTo,
  assigneeId: template.assignee?.membershipId ?? null,
});

const dayWords = (days: number) =>
  days === 0 ? 'The same day' : days === 1 ? 'The next day' : `${String(days)} days later`;

function Templates({ roundId, initial }: { roundId: string; initial: TaskTemplates }) {
  const canManage = useCan('grants.programmes.manage');
  const [loaded, setLoaded] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState('');
  const [trigger, setTrigger] = useState<TaskTrigger>('stage_entered');
  const [stageId, setStageId] = useState('');
  const [title, setTitle] = useState('');
  const [dueDays, setDueDays] = useState('7');
  const [assignTo, setAssignTo] = useState<TaskAssignee>('owner');
  const [assigneeId, setAssigneeId] = useState('');
  const [detail, setDetail] = useState('');
  const stageName = new Map(loaded.stages.map((stage) => [stage.id, stage.name]));

  const save = async (templates: ReturnType<typeof asInput>[] | object[], words: string) => {
    try {
      setLoaded(
        await call(
          setTaskTemplates,
          { params: { roundId }, body: { templates } as never },
          { openedAt: loaded.updatedAt },
        ),
      );
    } catch (error) {
      // The list is sent whole, so the next save starts from the one there is now.
      if (hasChanged(error)) setLoaded(await loadTemplates(roundId));
      throw error;
    }
    setSaid(words);
  };

  const form = useSubmit(
    BOXES,
    naming(boxFor, async () => {
      const days = Number(dueDays);
      await save(
        [
          ...loaded.templates.map(asInput),
          {
            trigger,
            stageId: trigger === 'stage_entered' ? stageId || null : null,
            title,
            detail,
            dueDays: Number.isInteger(days) ? days : Number.NaN,
            assignTo,
            assigneeId: assignTo === 'member' ? assigneeId || null : null,
          },
        ],
        'Task added. The round makes it from now on.',
      );
      setAdding(false);
    }),
  );

  const [problem, setProblem] = useState('');
  async function remove(template: TaskTemplate) {
    setSaid('');
    setProblem('');
    try {
      await save(
        loaded.templates.filter((one) => one.id !== template.id).map(asInput),
        'Task removed. Tasks it made already stay where they are.',
      );
    } catch (error) {
      setProblem(
        hasChanged(error)
          ? (asProblem(error)?.detail ?? '')
          : 'The task was not removed. Reload the page and try again.',
      );
    }
  }

  const when = (template: TaskTemplate) =>
    template.trigger === 'stage_entered'
      ? `When an application enters ${stageName.get(template.stageId ?? '') ?? 'a stage'}`
      : taskTriggers[template.trigger];

  const columns: readonly Column<TaskTemplate>[] = [
    { key: 'title', header: 'Task', rowHeader: true, cell: (template) => template.title },
    { key: 'when', header: 'Made', cell: when },
    { key: 'due', header: 'Due', cell: (template) => dayWords(template.dueDays) },
    {
      key: 'who',
      header: 'For',
      cell: (template) =>
        template.assignTo === 'member'
          ? memberWords(template.assignee)
          : taskAssignees[template.assignTo],
    },
    ...(canManage
      ? [
          {
            key: 'remove',
            header: <span className="sr-only">Actions</span>,
            cell: (template: TaskTemplate) => (
              <Button
                onClick={() => {
                  void remove(template);
                }}
              >
                Remove<span className="sr-only">: {template.title}</span>
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <SaidNotice>{said}</SaidNotice>
      {problem !== '' && (
        <p role="alert" className="text-body text-danger">
          {problem}
        </p>
      )}
      <DataTable
        caption="Tasks this round makes"
        captionHidden
        columns={columns}
        rows={loaded.templates}
        rowKey={(template) => template.id}
        empty={<p className="text-body text-muted">This round makes no tasks yet.</p>}
      />
      {adding ? (
        <form noValidate onSubmit={form.onSubmit} className="flex max-w-2xl flex-col gap-4">
          <ErrorSummary key={form.attempt} errors={form.errors} />
          <RadioGroup
            id="template-trigger"
            name="template-trigger"
            legend="When the round makes it"
            value={trigger}
            onValueChange={(value) => {
              setTrigger(value as TaskTrigger);
            }}
            options={Object.entries(taskTriggers).map(([value, label]) => ({ value, label }))}
            error={form.errorFor('template-trigger')}
          />
          {trigger === 'stage_entered' && (
            <FormField
              id="template-stage"
              label="Stage"
              error={form.errorFor('template-stage')}
              className="w-full max-w-sm"
            >
              <Select
                value={stageId}
                onChange={(event) => {
                  setStageId(event.currentTarget.value);
                }}
              >
                <option value="">Choose a stage</option>
                {loaded.stages.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.name}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <FormField
            id="template-title"
            label="What needs doing"
            hint="Such as: Check the budget against the guidance."
            error={form.errorFor('template-title')}
          >
            <Input
              value={title}
              maxLength={200}
              onChange={(event) => {
                setTitle(event.currentTarget.value);
              }}
            />
          </FormField>
          <FormField
            id="template-due"
            label="Days until it is due"
            hint="From 0, the same day, to 365."
            error={form.errorFor('template-due')}
            className="w-32"
          >
            <Input
              inputMode="numeric"
              value={dueDays}
              onChange={(event) => {
                setDueDays(event.currentTarget.value);
              }}
            />
          </FormField>
          <RadioGroup
            id="template-who"
            name="template-who"
            legend="Who it is for"
            value={assignTo}
            onValueChange={(value) => {
              setAssignTo(value as TaskAssignee);
            }}
            options={Object.entries(taskAssignees).map(([value, label]) => ({ value, label }))}
            error={form.errorFor('template-who')}
          />
          {assignTo === 'member' && (
            <FormField
              id="template-member"
              label="Colleague"
              hint="Only colleagues who can see applications are listed."
              error={form.errorFor('template-member')}
              className="w-full max-w-sm"
            >
              <Select
                value={assigneeId}
                onChange={(event) => {
                  setAssigneeId(event.currentTarget.value);
                }}
              >
                <option value="">Choose a colleague</option>
                {loaded.assignable.map((member) => (
                  <option key={member.membershipId} value={member.membershipId}>
                    {memberWords(member)}
                  </option>
                ))}
              </Select>
            </FormField>
          )}
          <FormField
            id="template-detail"
            label="Detail (optional)"
            error={form.errorFor('template-detail')}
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
      ) : (
        canManage && (
          <div>
            <Button
              onClick={() => {
                setSaid('');
                setProblem('');
                setTrigger('stage_entered');
                setStageId('');
                setTitle('');
                setDueDays('7');
                setAssignTo('owner');
                setAssigneeId('');
                setDetail('');
                setAdding(true);
              }}
            >
              Add a task
            </Button>
          </div>
        )
      )}
    </div>
  );
}

/** The round's own tasks, as a tab of the round page. */
export function RoundTasks({ roundId }: { roundId: string }) {
  const { state, retry } = useLoad(loadTemplates, roundId);
  return (
    <Section title="Tasks the round makes">
      <p className="-mt-2 max-w-prose text-body text-muted">
        Work the round hands out by itself, so nothing waits on someone remembering. A change
        applies from now on; tasks already made stay as they are.
      </p>
      <WhenLoaded state={state} label="Loading the round's tasks" retry={retry}>
        {(loaded) => <Templates roundId={roundId} initial={loaded} />}
      </WhenLoaded>
    </Section>
  );
}
