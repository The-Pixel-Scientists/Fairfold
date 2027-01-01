// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member can do from a volunteer's page, each in a dialog of its own.

import { call } from '@pixel-scientists/domain/api';
import { todayIn } from '@pixel-scientists/domain/platform';
import { Checkbox, Notice, useSubmit, useTenantTimeZone } from '@pixel-scientists/ui';
import {
  AreaField,
  ChoiceField,
  FormDialog,
  TextField,
  chosen,
  counted,
  named,
  naming,
  titled,
  topField,
  useOpened,
} from '@pixel-scientists/ui/tool';
import { useState } from 'react';

import {
  addVolunteerToRole,
  changeEvidence,
  evidenceStatuses,
  formatDay,
  giveThanks,
  moveVolunteer,
  recordEvidence,
  recordVolunteerLeft,
  updateVolunteer,
} from '../contracts/index.ts';
import type { Evidence, EvidenceStatus, Involvement, Volunteer } from '../contracts/index.ts';
import type { Choices } from './loaders.ts';
import { nameOf } from './PersonName.tsx';
import { evidenceStatusWords } from './words.ts';

interface DialogProps {
  volunteer: Volunteer;
  choices: Choices;
  onSaved: (volunteer: Volunteer) => void;
  onClose: () => void;
}

/** Moves someone to another stage in a role, after saying what is still missing. */
export function MoveDialog({
  volunteer,
  involvement,
  choices,
  onSaved,
  onClose,
}: DialogProps & { involvement: Involvement }) {
  const [stageId, setStageId] = useState('');
  const [note, setNote] = useState('');
  const [goAhead, setGoAhead] = useState(false);
  const missing = involvement.readiness.filter(({ met }) => !met);
  const stage = choices.settings.stages.find(({ id }) => id === stageId);
  const gated = missing.length > 0 && stage !== undefined && stage.gate !== 'none';
  const form = useSubmit(
    ['stageId', 'goAhead', 'note'],
    naming(topField, async () => {
      onSaved(
        await call(moveVolunteer, {
          params: { involvementId: involvement.id },
          body: { stageId: chosen('stageId', stageId, 'Choose a stage.'), note, goAhead },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={`Move ${nameOf(volunteer.person)} on`}
      description={`${involvement.role.title}. They are at “${involvement.stage.name}” now.`}
      submit="Move"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="stageId"
        label="Stage"
        value={stageId}
        onChange={(value) => {
          setStageId(value);
          setGoAhead(false);
        }}
        options={named(choices.settings.stages.filter(({ id }) => id !== involvement.stage.id))}
        {...(stage === undefined || stage.portalWords === ''
          ? {}
          : { hint: `They will read: “${stage.portalWords}”` })}
      />
      {gated && (
        <Notice
          tone="warning"
          title={
            stage.gate === 'block'
              ? 'They cannot move to this stage yet'
              : 'Something this role asks for is missing'
          }
        >
          <ul className="list-disc ps-5">
            {missing.map((item) => (
              <li key={item.requirementId}>
                {item.name}: {item.good} of {item.needed}
              </li>
            ))}
          </ul>
          {stage.gate === 'warn' && (
            <Checkbox
              id="goAhead"
              label="Move them anyway. The record will say what was missing."
              checked={goAhead}
              onCheckedChange={setGoAhead}
            />
          )}
        </Notice>
      )}
      <AreaField
        form={form}
        id="note"
        label="Why (optional)"
        hint="Staff read this. The volunteer does not see it here, but they can ask for a copy of what is held about them."
        rows={3}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

/** Records something asked for or seen, or corrects what was recorded. */
export function EvidenceDialog({
  volunteer,
  evidence,
  requirementId,
  choices,
  onSaved,
  onClose,
}: DialogProps & { evidence?: Evidence; requirementId?: string }) {
  const today = todayIn(useTenantTimeZone());
  const status: EvidenceStatus = evidence?.status ?? 'seen';
  const [draft, setDraft] = useState({
    requirementId: evidence?.requirement.id ?? requirementId ?? '',
    status,
    level: evidence?.level ?? '',
    detail: evidence?.detail ?? '',
    seenOn: evidence?.seenOn ?? today,
    expiresOn: evidence?.expiresOn ?? '',
  });
  const set = (key: keyof typeof draft) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  const requirement = choices.settings.requirements.find(({ id }) => id === draft.requirementId);
  const validMonths = requirement?.validMonths ?? null;
  const seen = draft.status !== 'asked';
  const opened = useOpened(evidence);
  const form = useSubmit(
    ['requirementId', 'status', 'level', 'seenOn', 'expiresOn', 'detail'],
    naming(topField, async () => {
      const body = {
        requirementId: chosen('requirementId', draft.requirementId, 'Choose what it is.'),
        status: draft.status,
        level: draft.level,
        detail: draft.detail,
        seenOn: seen ? draft.seenOn : null,
        expiresOn: draft.status === 'seen' && draft.expiresOn !== '' ? draft.expiresOn : null,
      };
      const params = { volunteerId: volunteer.id };
      onSaved(
        evidence === undefined
          ? await call(recordEvidence, { params, body })
          : await opened((options) =>
              call(
                changeEvidence,
                { params: { ...params, evidenceId: evidence.id }, body },
                options,
              ),
            ),
      );
    }),
  );
  return (
    <FormDialog
      title={evidence === undefined ? 'Record a reference or check' : 'Correct what was recorded'}
      submit="Save"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="requirementId"
        label="What it is"
        value={draft.requirementId}
        onChange={(value) => {
          setDraft({ ...draft, requirementId: value, level: '' });
        }}
        options={named(choices.settings.requirements)}
      />
      {requirement !== undefined && requirement.guidance !== '' && (
        <p className="text-body whitespace-pre-line text-muted">{requirement.guidance}</p>
      )}
      <ChoiceField
        form={form}
        id="status"
        label="Where it stands"
        value={draft.status}
        none={null}
        onChange={(value) => {
          setDraft({
            ...draft,
            status: evidenceStatuses.find((status) => status === value) ?? 'asked',
          });
        }}
        options={evidenceStatuses.map((value) => ({ value, label: evidenceStatusWords[value] }))}
      />
      {requirement !== undefined && requirement.levels.length > 0 && (
        <ChoiceField
          form={form}
          id="level"
          label="Level"
          value={draft.level}
          onChange={set('level')}
          options={requirement.levels.map((level) => ({ value: level, label: level }))}
        />
      )}
      {seen && (
        <TextField
          form={form}
          id="seenOn"
          type="date"
          label="Day it was seen"
          max={today}
          value={draft.seenOn}
          onChange={set('seenOn')}
        />
      )}
      {draft.status === 'seen' && (
        <TextField
          form={form}
          id="expiresOn"
          type="date"
          label="Lapses on (optional)"
          hint={
            validMonths === null
              ? 'Leave empty if it does not lapse.'
              : `Leave empty and it stays good for ${counted(validMonths, 'month', 'months')}.`
          }
          value={draft.expiresOn}
          onChange={set('expiresOn')}
        />
      )}
      <TextField
        form={form}
        id="detail"
        label="Which one (optional)"
        hint="Such as “Former manager”. Never a certificate number, and never what a certificate or reference says."
        value={draft.detail}
        onChange={set('detail')}
      />
    </FormDialog>
  );
}

export function ThanksDialog({ volunteer, choices, onSaved, onClose }: DialogProps) {
  const today = todayIn(useTenantTimeZone());
  const kinds = choices.settings.lists.filter(({ list }) => list === 'thanks_kind');
  const [kindId, setKindId] = useState(kinds[0]?.id ?? '');
  const [givenOn, setGivenOn] = useState(today);
  const [message, setMessage] = useState('');
  const [shown, setShown] = useState(true);
  const form = useSubmit(
    ['kindId', 'givenOn', 'message', 'shown'],
    naming(topField, async () => {
      onSaved(
        await call(giveThanks, {
          params: { volunteerId: volunteer.id },
          body: {
            kindId: chosen('kindId', kindId, 'Choose how you thanked them.'),
            givenOn,
            message,
            shown,
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={`Thank ${nameOf(volunteer.person)}`}
      submit="Save thank-you"
      form={form}
      onClose={onClose}
    >
      <ChoiceField
        form={form}
        id="kindId"
        label="How"
        value={kindId}
        onChange={setKindId}
        options={named(kinds)}
      />
      <TextField
        form={form}
        id="givenOn"
        type="date"
        label="Day"
        max={today}
        value={givenOn}
        onChange={setGivenOn}
      />
      <AreaField
        form={form}
        id="message"
        label="Message (optional)"
        value={message}
        onChange={setMessage}
      />
      <Checkbox
        id="shown"
        label="Show it to them on the portal"
        checked={shown}
        onCheckedChange={setShown}
      />
    </FormDialog>
  );
}

export function AddRoleDialog({ volunteer, choices, onSaved, onClose }: DialogProps) {
  const now = new Set(
    volunteer.involvements.flatMap(({ endedOn, role }) => (endedOn === null ? [role.id] : [])),
  );
  const stages = choices.settings.stages.filter(({ kind }) => kind !== 'ended');
  const [roleId, setRoleId] = useState('');
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const form = useSubmit(
    ['roleId', 'stageId'],
    naming(topField, async () => {
      onSaved(
        await call(addVolunteerToRole, {
          params: { volunteerId: volunteer.id },
          body: {
            roleId: chosen('roleId', roleId, 'Choose a role.'),
            stageId: chosen('stageId', stageId, 'Choose a stage.'),
          },
        }),
      );
    }),
  );
  return (
    <FormDialog title="Add another role" submit="Add role" form={form} onClose={onClose}>
      <ChoiceField
        form={form}
        id="roleId"
        label="Role"
        value={roleId}
        onChange={setRoleId}
        options={titled(choices.roles.filter(({ id }) => !now.has(id)))}
      />
      <ChoiceField
        form={form}
        id="stageId"
        label="Stage they start at"
        value={stageId}
        onChange={setStageId}
        options={named(stages)}
      />
    </FormDialog>
  );
}

export function LeaveDialog({ volunteer, choices, onSaved, onClose }: DialogProps) {
  const today = todayIn(useTenantTimeZone());
  const stages = choices.settings.stages.filter(({ kind }) => kind === 'ended');
  const reasons = choices.settings.lists.filter(({ list }) => list === 'leaving_reason');
  const [leftOn, setLeftOn] = useState(today);
  const [reasonId, setReasonId] = useState('');
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const form = useSubmit(
    ['leftOn', 'reasonId', 'stageId'],
    naming(topField, async () => {
      onSaved(
        await call(recordVolunteerLeft, {
          params: { volunteerId: volunteer.id },
          body: {
            leftOn,
            reasonId: reasonId === '' ? null : reasonId,
            stageId: chosen('stageId', stageId, 'Choose a stage.'),
          },
        }),
      );
    }),
  );
  return (
    <FormDialog
      title={`Record that ${nameOf(volunteer.person)} has left`}
      description="Their roles end and they give up their places on shifts to come. Their hours, checks and thank-yous are kept."
      submit="Record leaving"
      form={form}
      onClose={onClose}
    >
      <TextField
        form={form}
        id="leftOn"
        type="date"
        label="Last day"
        max={today}
        value={leftOn}
        onChange={setLeftOn}
      />
      <ChoiceField
        form={form}
        id="reasonId"
        label="Why (optional)"
        value={reasonId}
        none="Not said"
        onChange={setReasonId}
        options={named(reasons)}
      />
      <ChoiceField
        form={form}
        id="stageId"
        label="How their roles end"
        value={stageId}
        onChange={setStageId}
        options={named(stages)}
      />
    </FormDialog>
  );
}

export function DetailsDialog({
  volunteer,
  onSaved,
  onClose,
}: Pick<DialogProps, 'volunteer' | 'onSaved' | 'onClose'>) {
  const [sinceOn, setSinceOn] = useState(volunteer.sinceOn);
  const [note, setNote] = useState(volunteer.note);
  const opened = useOpened(volunteer);
  const form = useSubmit(
    ['sinceOn', 'note'],
    naming(topField, async () => {
      onSaved(
        await opened((options) =>
          call(
            updateVolunteer,
            {
              params: { volunteerId: volunteer.id },
              body: { sinceOn, note },
            },
            options,
          ),
        ),
      );
    }),
  );
  return (
    <FormDialog title="Change details" submit="Save" form={form} onClose={onClose}>
      <TextField
        form={form}
        id="sinceOn"
        type="date"
        label="Volunteering since"
        hint={`${formatDay(volunteer.sinceOn)} now.`}
        value={sinceOn}
        onChange={setSinceOn}
      />
      <AreaField
        form={form}
        id="note"
        label="Working note (optional)"
        hint="For staff, such as which days suit them. Leave out health and anything a check said."
        rows={5}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}
