// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  ConfirmButton,
  DataTable,
  DateField,
  FormDialog,
  Nothing,
  Panel,
  Tag,
  TextField,
  useSubmit,
  useTenantToday,
} from '@pixel-scientists/ui';
import type { Column } from '@pixel-scientists/ui';
import { useOpened, hasChanged } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import type { Milestone, Project } from '../../contracts/index.ts';
import { loadProject, removeMilestone, saveMilestone } from '../loaders.ts';
import { formatDate } from '../words.ts';
import type { PartProps } from './shared.ts';

function MilestoneDialog({
  projectId,
  milestone,
  onClose,
  onSaved,
}: {
  projectId: string;
  milestone: Milestone | null;
  onClose: () => void;
  onSaved: (project: Project) => void;
}) {
  const [name, setName] = useState(milestone?.name ?? '');
  const [dueOn, setDueOn] = useState(milestone?.dueOn ?? null);
  const [doneOn, setDoneOn] = useState(milestone?.doneOn ?? null);
  const [note, setNote] = useState(milestone?.note ?? '');
  const opened = useOpened(milestone);
  const form = useSubmit(['name', 'dueOn', 'doneOn', 'note'], async () => {
    onSaved(
      await opened((options) =>
        saveMilestone(
          projectId,
          milestone?.id ?? null,
          { name, dueOn: dueOn ?? '', doneOn, note },
          options,
        ),
      ),
    );
  });
  return (
    <FormDialog
      title={milestone === null ? 'Add a milestone' : 'Change a milestone'}
      submit={milestone === null ? 'Add milestone' : 'Save milestone'}
      form={form}
      onClose={onClose}
    >
      <TextField form={form} id="name" label="Name" value={name} onChange={setName} />
      <DateField form={form} id="dueOn" label="Due on" value={dueOn} onChange={setDueOn} />
      <DateField
        form={form}
        id="doneOn"
        label="Reached on"
        optional
        hint="Leave it empty until it is."
        value={doneOn}
        onChange={setDoneOn}
      />
      <TextField
        form={form}
        id="note"
        label="Note"
        optional
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** A project's milestones, with what is late. */
export function Plan({ project, editable, onSaved, onRead }: PartProps) {
  const today = useTenantToday();
  const [open, setOpen] = useState<Milestone | 'new' | null>(null);
  const met = project.milestones.filter((milestone) => milestone.doneOn !== null).length;
  const reached = async ({ id, name, dueOn, note, updatedAt }: Milestone) => {
    try {
      return await saveMilestone(
        project.id,
        id,
        { name, dueOn, doneOn: today, note },
        { openedAt: updatedAt },
      );
    } catch (error) {
      // There is no form here to keep, so the plan is read again and the next press goes by that.
      if (hasChanged(error)) onRead((await loadProject(project.id)).project);
      throw error;
    }
  };
  const columns: readonly Column<Milestone>[] = [
    {
      key: 'name',
      header: 'Milestone',
      rowHeader: true,
      cell: (milestone) => (
        <span className="block min-w-48 wrap-anywhere whitespace-normal">
          {milestone.name}
          {milestone.note !== '' && (
            <span className="block text-sm font-normal text-muted">{milestone.note}</span>
          )}
        </span>
      ),
    },
    { key: 'due', header: 'Due', cell: (milestone) => formatDate(milestone.dueOn) },
    {
      key: 'state',
      header: 'State',
      cell: (milestone) =>
        milestone.doneOn !== null ? (
          <>
            <Tag tone="success">Reached</Tag> {formatDate(milestone.doneOn)}
          </>
        ) : milestone.late ? (
          <Tag tone="danger">Late</Tag>
        ) : (
          <Tag tone="info">To come</Tag>
        ),
    },
    ...(editable
      ? [
          {
            key: 'change',
            header: 'Change',
            cell: (milestone: Milestone) => (
              <span className="flex gap-1">
                {milestone.doneOn === null && (
                  <ConfirmButton
                    label="Reached"
                    about={milestone.name}
                    title="Reached today?"
                    detail={`${milestone.name} is recorded as reached on ${formatDate(today)}. For another day, choose Change instead.`}
                    submit="Record as reached"
                    tone="primary"
                    action={() => reached(milestone)}
                    onDone={(saved) => {
                      onSaved(saved, `${milestone.name} recorded as reached.`);
                    }}
                  />
                )}
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen(milestone);
                  }}
                >
                  Change<span className="sr-only"> {milestone.name}</span>
                </Button>
                <ConfirmButton
                  label="Take out"
                  about={milestone.name}
                  title="Take out this milestone?"
                  detail={`${milestone.name} leaves the plan. The history keeps a note that it was here.`}
                  submit="Take out milestone"
                  action={() => removeMilestone(project.id, milestone.id)}
                  onDone={(saved) => {
                    onSaved(saved, `${milestone.name} taken out.`);
                  }}
                />
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <Panel
      title="Plan"
      actions={
        editable && (
          <Button
            onClick={() => {
              setOpen('new');
            }}
          >
            Add a milestone
          </Button>
        )
      }
    >
      {project.milestones.length > 0 && (
        <p className="text-body text-muted">
          {String(met)} of {String(project.milestones.length)} reached.
        </p>
      )}
      <DataTable
        caption="Milestones, soonest first"
        captionHidden
        columns={columns}
        rows={project.milestones}
        rowKey={(milestone) => milestone.id}
        empty={
          <Nothing>
            No milestones yet. Add the days that matter, and this page says when one is late.
          </Nothing>
        }
      />
      {open !== null && (
        <MilestoneDialog
          projectId={project.id}
          milestone={open === 'new' ? null : open}
          onClose={() => {
            setOpen(null);
          }}
          onSaved={(saved) => {
            setOpen(null);
            onSaved(saved, 'Plan saved.');
          }}
        />
      )}
    </Panel>
  );
}
