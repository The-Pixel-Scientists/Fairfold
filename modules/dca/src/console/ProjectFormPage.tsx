// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  CheckboxGroup,
  ChoiceField,
  DateField,
  ErrorSummary,
  FormButtons,
  Link,
  PageHeader,
  Panel,
  TextField,
  useCan,
  useLoad,
  useNavigate,
  useSubmit,
  WhenLoaded,
  wordChoices,
} from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { currencyName } from '@pixel-scientists/domain/platform';
import { useState } from 'react';

import type { ProjectInput } from '../contracts/index.ts';
import { loadProjectForm, saveProject } from './loaders.ts';
import { ActivitiesScreen, ReadOnly, useParam } from './parts.tsx';
import { ACTIVITIES_PATH, projectPath, SETTINGS_PATH } from './paths.ts';
import { personName } from './words.ts';

const FIELDS = [
  'name',
  'reference',
  'kindKey',
  'stageKey',
  'leadId',
  'summary',
  'startsOn',
  'endsOn',
  'currency',
  'activityKey',
  'frameworkIds',
];

function ProjectForm({ loaded }: { loaded: Awaited<ReturnType<typeof loadProjectForm>> }) {
  const { settings, choices, project } = loaded;
  const { words } = settings;
  const navigate = useNavigate();
  const kinds = wordChoices(words.kinds, project?.kind);
  const stages = wordChoices(words.stages, project?.stage);
  const [name, setName] = useState(project?.name ?? '');
  const [reference, setReference] = useState(project?.reference ?? choices.nextReference);
  const [kindKey, setKindKey] = useState(project?.kind.key ?? kinds[0]?.value ?? '');
  const [stageKey, setStageKey] = useState(project?.stage.key ?? stages[0]?.value ?? '');
  const [leadId, setLeadId] = useState(project?.lead?.membershipId ?? '');
  const [summary, setSummary] = useState(project?.summary ?? '');
  const [startsOn, setStartsOn] = useState(project?.startsOn ?? null);
  const [endsOn, setEndsOn] = useState(project?.endsOn ?? null);
  const [currency, setCurrency] = useState<string>(
    project?.currency ?? choices.currencies[0] ?? 'GBP',
  );
  const [activityKey, setActivityKey] = useState(project?.activity?.key ?? '');
  const [frameworkIds, setFrameworkIds] = useState<string[]>(project?.frameworkIds ?? []);

  const lead = project?.lead ?? null;
  const staff = [
    ...choices.staff,
    // Someone who has left still leads it until somebody else is chosen.
    ...(lead === null || choices.staff.some((each) => each.membershipId === lead.membershipId)
      ? []
      : [lead]),
  ].map((each) => ({ value: each.membershipId, label: personName(each) }));

  const opened = useOpened(project);
  const form = useSubmit(FIELDS, async () => {
    const saved = await opened((options) =>
      saveProject(
        project?.id ?? null,
        {
          name,
          reference,
          kindKey,
          stageKey,
          activityKey: activityKey === '' ? null : activityKey,
          leadId: leadId === '' ? null : leadId,
          summary,
          startsOn,
          endsOn,
          currency: currency as ProjectInput['currency'],
          frameworkIds,
        },
        options,
      ),
    );
    navigate(projectPath(saved.id));
  });

  return (
    <form noValidate onSubmit={form.onSubmit} className="flex max-w-3xl flex-col gap-stack">
      <ErrorSummary key={form.attempt} errors={form.errors} />
      <Panel title="The project">
        <div className="flex flex-col gap-5">
          <TextField form={form} id="name" label="Name" value={name} onChange={setName} />
          <TextField
            form={form}
            id="reference"
            label="Reference"
            hint="What your organisation knows it by. Change the one offered if you have your own."
            className="max-w-64"
            value={reference}
            onChange={setReference}
          />
          <ChoiceField
            form={form}
            id="kindKey"
            label="Kind of project"
            value={kindKey}
            onChange={setKindKey}
            options={kinds}
          />
          <ChoiceField
            form={form}
            id="stageKey"
            label="Stage"
            value={stageKey}
            onChange={setStageKey}
            options={stages}
          />
          <ChoiceField
            form={form}
            id="leadId"
            label="Led by"
            optional
            value={leadId}
            onChange={setLeadId}
            options={staff}
            none="Nobody yet"
          />
          <TextField
            form={form}
            id="summary"
            label="What it is for"
            optional
            hint="For your colleagues. Leave out personal details."
            rows={5}
            value={summary}
            onChange={setSummary}
          />
          <DateField
            form={form}
            id="startsOn"
            label="First day"
            optional
            value={startsOn}
            onChange={setStartsOn}
          />
          <DateField
            form={form}
            id="endsOn"
            label="Last day"
            optional
            value={endsOn}
            onChange={setEndsOn}
          />
          <ChoiceField
            form={form}
            id="currency"
            label="Currency"
            hint="What its budget and costs are in. It stays as it is once the project has either."
            value={currency}
            onChange={setCurrency}
            options={[...new Set([currency, ...choices.currencies])].map((each) => ({
              value: each,
              label: currencyName(each as ProjectInput['currency']),
            }))}
          />
        </div>
      </Panel>
      <Panel title="How it is reported">
        <div className="flex flex-col gap-5">
          <ChoiceField
            form={form}
            id="activityKey"
            label="Charitable activity"
            optional
            hint="Where its costs go in the report on charitable activities, beside the grants made for the same purpose."
            value={activityKey}
            onChange={setActivityKey}
            options={wordChoices(words.activities, project?.activity ?? null)}
            none="Not chosen yet"
          />
          {choices.frameworks.length > 0 && (
            <CheckboxGroup
              id="frameworkIds"
              name="frameworkIds"
              legend="Impact frameworks"
              hint="The ones its outcomes are reported against, the same as your grants use."
              values={frameworkIds}
              onValuesChange={setFrameworkIds}
              options={choices.frameworks.map((each) => ({ value: each.id, label: each.name }))}
              error={form.errorFor('frameworkIds')}
            />
          )}
          <p className="text-body text-muted">
            The kinds, stages and activities are your organisation's own.{' '}
            <Link to={SETTINGS_PATH}>Change them in settings</Link>.
          </p>
        </div>
      </Panel>
      <FormButtons
        submit={project === null ? 'Add project' : 'Save project'}
        form={form}
        cancel={project === null ? ACTIVITIES_PATH : projectPath(project.id)}
      />
    </form>
  );
}

/** Adds a project, or changes one. */
export default function ProjectFormPage() {
  const projectId = useParam('projectId');
  const title = projectId === '' ? 'Add a project' : 'Change a project';
  const { state, retry } = useLoad(loadProjectForm, projectId);
  const canManage = useCan('dca.projects.manage');
  return (
    <ActivitiesScreen title={title}>
      <PageHeader
        title={title}
        breadcrumbs={[
          { label: 'Activities', to: ACTIVITIES_PATH },
          ...(projectId === '' ? [] : [{ label: 'Project', to: projectPath(projectId) }]),
          { label: title },
        ]}
      />
      {canManage ? (
        <WhenLoaded state={state} label="Loading the form" retry={retry}>
          {(loaded) => <ProjectForm key={projectId} loaded={loaded} />}
        </WhenLoaded>
      ) : (
        <ReadOnly what="projects" />
      )}
    </ActivitiesScreen>
  );
}
