// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recording an incident, adding to it as people deal with it, and naming the
// outside bodies that were told.

import { call } from '@pixel-scientists/domain/api';
import { useSubmit } from '@pixel-scientists/ui';
import { useOpened } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addIncidentNotice,
  createIncident,
  SEVERITIES,
  updateIncident,
} from '../../contracts/index.ts';
import type { Incident, RegisterChoices, RegisterSettings } from '../../contracts/index.ts';
import { refuse } from '../forms.ts';
import { FormDialog } from '../Page.tsx';
import { naming, topField } from '../problems.ts';
import { DayBox, namedOptions, orNull, PickBox, TextArea, TextBox, wordOptions } from './parts.tsx';

const FIELDS = [
  'title',
  'kind',
  'severity',
  'happenedOn',
  'reportedOn',
  'description',
  'done',
  'lessons',
  'ownerId',
  'riskId',
];

export function IncidentDialog({
  incident,
  settings,
  today,
  choices,
  onClose,
  onSaved,
}: {
  incident?: Incident;
  settings: RegisterSettings;
  today: string;
  choices: RegisterChoices;
  onClose: () => void;
  onSaved: (incident: Incident) => void;
}) {
  const [title, setTitle] = useState(incident?.title ?? '');
  const [kind, setKind] = useState(incident?.kind ?? '');
  const [severity, setSeverity] = useState(String(incident?.severity ?? ''));
  const [happenedOn, setHappenedOn] = useState(incident?.happenedOn ?? '');
  const [reportedOn, setReportedOn] = useState(incident?.reportedOn ?? today);
  const [description, setDescription] = useState(incident?.description ?? '');
  const [done, setDone] = useState(incident?.done ?? '');
  const [lessons, setLessons] = useState(incident?.lessons ?? '');
  const [ownerId, setOwnerId] = useState(incident?.owner?.id ?? '');
  const [riskId, setRiskId] = useState(incident?.risk?.id ?? '');

  const opened = useOpened(incident);
  const form = useSubmit(
    FIELDS,
    naming(topField, async () => {
      refuse([
        ...(kind === '' ? [{ field: 'kind', message: 'Choose what kind it was.' }] : []),
        ...(severity === '' ? [{ field: 'severity', message: 'Choose how serious it was.' }] : []),
        ...(happenedOn === ''
          ? [{ field: 'happenedOn', message: 'Enter the date it happened.' }]
          : []),
        ...(reportedOn === ''
          ? [{ field: 'reportedOn', message: 'Enter the date it was reported.' }]
          : []),
      ]);
      const body = {
        title,
        kind,
        severity: Number(severity),
        happenedOn,
        reportedOn,
        description,
        done,
        lessons,
        ownerId: orNull(ownerId),
        riskId: orNull(riskId),
      };
      onSaved(
        incident === undefined
          ? await call(createIncident, { body })
          : await opened((options) =>
              call(updateIncident, { params: { incidentId: incident.id }, body }, options),
            ),
      );
    }),
  );

  return (
    <FormDialog
      title={incident === undefined ? 'Record an incident' : 'Change this incident'}
      description="Say what happened without naming the people involved. Do not record a safeguarding concern about a person here: follow your safeguarding policy."
      submit={incident === undefined ? 'Record incident' : 'Save incident'}
      form={form}
      onClose={onClose}
    >
      <TextBox
        form={form}
        id="title"
        label="What happened, in a line"
        value={title}
        onChange={setTitle}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          form={form}
          id="kind"
          label="Kind"
          none="Choose from the list"
          options={wordOptions(settings.incidentKinds, incident?.kind)}
          value={kind}
          onChange={setKind}
        />
        <PickBox
          form={form}
          id="severity"
          label="How serious"
          none="Choose from the list"
          options={SEVERITIES.map(
            (level) => [String(level), settings.severityWords[level - 1] ?? ''] as const,
          )}
          value={severity}
          onChange={setSeverity}
        />
        <DayBox
          form={form}
          id="happenedOn"
          label="Happened on"
          value={happenedOn}
          onChange={setHappenedOn}
        />
        <DayBox
          form={form}
          id="reportedOn"
          label="Reported on"
          value={reportedOn}
          onChange={setReportedOn}
        />
      </div>
      <TextArea
        form={form}
        id="description"
        label="The details"
        optional
        value={description}
        onChange={setDescription}
      />
      <TextArea
        form={form}
        id="done"
        label="What was done about it"
        hint="Needed before you can close it."
        optional
        value={done}
        onChange={setDone}
      />
      <TextArea
        form={form}
        id="lessons"
        label="What was learned"
        optional
        value={lessons}
        onChange={setLessons}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PickBox
          form={form}
          id="ownerId"
          label="Who is dealing with it"
          none="Nobody yet"
          options={namedOptions(choices.people, incident?.owner)}
          value={ownerId}
          onChange={setOwnerId}
        />
        <PickBox
          form={form}
          id="riskId"
          label="Risk it bears on"
          none="None"
          options={namedOptions(choices.risks, incident?.risk)}
          value={riskId}
          onChange={setRiskId}
        />
      </div>
    </FormDialog>
  );
}

/** Names an outside body that was told. Fairfold tells nobody by itself. */
export function NoticeDialog({
  incident,
  onClose,
  onSaved,
}: {
  incident: Incident;
  onClose: () => void;
  onSaved: (incident: Incident) => void;
}) {
  const [told, setTold] = useState('');
  const [toldOn, setToldOn] = useState(incident.today);
  const [reference, setReference] = useState('');
  const form = useSubmit(
    ['told', 'toldOn', 'reference'],
    naming(topField, async () => {
      refuse(toldOn === '' ? [{ field: 'toldOn', message: 'Enter the date you told them.' }] : []);
      onSaved(
        await call(addIncidentNotice, {
          params: { incidentId: incident.id },
          body: { told, toldOn, reference },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title="Record who was told"
      description="Record a report you have already made. Fairfold does not send anything."
      submit="Record it"
      form={form}
      onClose={onClose}
    >
      <TextBox
        form={form}
        id="told"
        label="Who was told"
        hint="Such as your charity regulator, the police or your insurer."
        value={told}
        onChange={setTold}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <DayBox form={form} id="toldOn" label="Told on" value={toldOn} onChange={setToldOn} />
        <TextBox
          form={form}
          id="reference"
          label="Their reference"
          optional
          value={reference}
          onChange={setReference}
        />
      </div>
    </FormDialog>
  );
}
