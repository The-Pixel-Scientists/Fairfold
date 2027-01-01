// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  FormDialog,
  LinkButton,
  LongText,
  Notice,
  PageHeader,
  Panel,
  RecordHistory,
  RecordTasksPanel,
  SummaryList,
  Tag,
  TextField,
  useAction,
  useCan,
  useLoad,
  useRecordTitle,
  useSubmit,
  WhenLoaded,
} from '@pixel-scientists/ui';
import type { RecordHistoryQuery } from '@pixel-scientists/domain/platform/audit-log';
import { useCallback, useState } from 'react';

import { dcaRoutes } from '../contracts/index.ts';
import type { Project } from '../contracts/index.ts';
import { DocumentsPanel } from './DocumentsPanel.tsx';
import { useProjectExtensions } from './extensions.tsx';
import { closeProject, loadProject, loadProjectHistory, reopenProject } from './loaders.ts';
import { ActivitiesScreen, FigureStats, useParam } from './parts.tsx';
import { ACTIVITIES_PATH, changeProjectPath } from './paths.ts';
import { Budget, Costs } from './project/Money.tsx';
import { Partners, Team } from './project/People.tsx';
import { Plan } from './project/Plan.tsx';
import { Records } from './project/Records.tsx';
import { SpendingMonths } from './SpendingMonths.tsx';
import { count, personName, phaseTones, span } from './words.ts';

function CloseDialog({
  project,
  onClose,
  onClosed,
}: {
  project: Project;
  onClose: () => void;
  onClosed: (project: Project) => void;
}) {
  const [note, setNote] = useState('');
  const form = useSubmit(['note'], async () => {
    onClosed(await closeProject(project.id, note));
  });
  return (
    <FormDialog
      title="Close this project"
      description="Nothing about it changes after this, though you can open it again. End its contracts and settle its purchases first."
      submit="Close project"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="note"
        label="What came of it"
        optional
        hint="For whoever looks back at it. Leave out personal details."
        rows={5}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function About({ project }: { project: Project }) {
  return (
    <Panel title="About this project">
      <SummaryList
        items={[
          { term: 'Led by', value: personName(project.lead) },
          { term: 'Dates', value: span(project.startsOn, project.endsOn) },
          { term: 'Kind', value: project.kind.label },
          {
            term: 'Charitable activity',
            value:
              project.activity?.label ?? 'Not chosen yet, so the report cannot place its costs',
          },
          ...(project.frameworks.length === 0
            ? []
            : [
                {
                  term: 'Outcomes reported against',
                  value: project.frameworks.map((each) => each.name).join(', '),
                },
              ]),
          {
            term: 'What it is for',
            value:
              project.summary === '' ? (
                'Not described yet'
              ) : (
                <LongText label="what this project is for">{project.summary}</LongText>
              ),
          },
        ]}
      />
    </Panel>
  );
}

function ProjectRecord({ loaded }: { loaded: Awaited<ReturnType<typeof loadProject>> }) {
  const [project, setProject] = useState(loaded.project);
  const [closing, setClosing] = useState(false);
  const action = useAction();
  const canManage = useCan('dca.projects.manage');
  const extensions = useProjectExtensions();
  useRecordTitle(project.name);
  const loadHistory = useCallback(
    (query: RecordHistoryQuery) => loadProjectHistory(project.id, query),
    [project.id],
  );
  const open = project.closedAt === null;
  const over = project.figures.leftMinor !== null && project.figures.leftMinor < 0;
  const part = {
    project,
    offered: { settings: loaded.settings, choices: loaded.choices },
    editable: canManage && open,
    onSaved: (saved: Project, said: string) => {
      setProject(saved);
      action.say(said);
    },
    onRead: setProject,
  };
  return (
    <>
      <PageHeader
        title={project.name}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            {project.reference}
            {open ? (
              <Tag tone={phaseTones[project.stage.phase]}>{project.stage.label}</Tag>
            ) : (
              <Tag tone="neutral">Closed</Tag>
            )}
          </span>
        }
        breadcrumbs={[{ label: 'Activities', to: ACTIVITIES_PATH }, { label: project.name }]}
        actions={
          canManage &&
          (open ? (
            <>
              <Button
                onClick={() => {
                  setClosing(true);
                }}
              >
                Close project
              </Button>
              <LinkButton to={changeProjectPath(project.id)} variant="primary">
                Change project
              </LinkButton>
            </>
          ) : (
            <Button
              onClick={() =>
                void action.run(
                  () => reopenProject(project.id),
                  (opened) => {
                    setProject(opened);
                    return 'Project opened again.';
                  },
                )
              }
            >
              Open again
            </Button>
          ))
        }
      />
      {action.said}
      {!open && (
        <Notice tone="info" title="This project is closed">
          {project.closeNote === '' ? (
            'Its records stay as they were.'
          ) : (
            <LongText label="what came of it">{project.closeNote}</LongText>
          )}
        </Notice>
      )}
      {open && over && (
        <Notice tone="danger" title="Over budget">
          More is spent and agreed than this project's budget. Change the budget, or look at what it
          is about to buy.
        </Notice>
      )}
      {open && project.milestonesLate > 0 && (
        <Notice tone="warning" title={`${count(project.milestonesLate, 'milestone')} late`}>
          Say when it was reached, or give it a new day, under Plan.
        </Notice>
      )}
      <FigureStats
        label="Where this project's money stands"
        figures={project.figures}
        currency={project.currency}
      />
      <Plan {...part} />
      <Budget {...part} />
      <SpendingMonths months={project.months} currency={project.currency} of="this project" />
      <Costs {...part} />
      <Records project={project} open={open} />
      <div className="grid gap-stack xl:grid-cols-2">
        <Team {...part} />
        <Partners {...part} />
      </div>
      {extensions.map(({ key, Panels }) => (
        // What it is worth to them changes with its budget and what it spends.
        <Panels
          key={`${key}-${String(project.figures.budgetMinor)}-${String(project.figures.spentMinor)}`}
          projectId={project.id}
        />
      ))}
      <DocumentsPanel
        place={{ projectId: project.id }}
        documents={project.documents}
        editable={open}
      />
      <About project={project} />
      <RecordTasksPanel
        routes={{ list: dcaRoutes.listProjectTasks, add: dcaRoutes.addProjectTask }}
        params={{ projectId: project.id }}
        record="this project"
      />
      <RecordHistory load={loadHistory} what="this project" currency={project.currency} />
      {closing && (
        <CloseDialog
          project={project}
          onClose={() => {
            setClosing(false);
          }}
          onClosed={(closed) => {
            setClosing(false);
            setProject(closed);
            action.say('Project closed.');
          }}
        />
      )}
    </>
  );
}

/** One project: its plan, its money, what it buys, who is on it, and what came of it. */
export default function ProjectPage() {
  const projectId = useParam('projectId');
  const { state, retry } = useLoad(loadProject, projectId);
  return (
    <ActivitiesScreen title="Project">
      <WhenLoaded state={state} label="Loading this project" retry={retry}>
        {(loaded) => <ProjectRecord key={loaded.project.id} loaded={loaded} />}
      </WhenLoaded>
    </ActivitiesScreen>
  );
}
