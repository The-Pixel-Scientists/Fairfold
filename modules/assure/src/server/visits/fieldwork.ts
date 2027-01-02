// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Monitoring visits in the Field App (ADR 0080): a planned visit as the
// short form a phone fills in, and what the phone sent back saved through
// the same path as the console's own form, so the same checks, limits and
// audit events apply. Taking a visit out is a read of it, audited as one.
//
// A member takes out the planned visits they are going on. The phone gets
// the visit's findings, its checklist and the names of whom to meet, and
// never another visit, the organisation's record or a file already kept.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';
import {
  MAX_ADDITION,
  MAX_ANSWER,
  type FieldAnswer,
  type FieldDefinition,
} from '@pixel-scientists/field/contracts';
import type { FieldChange, FieldRecord, FieldSource } from '@pixel-scientists/field/server';
import { organisationSummaries } from '@pixel-scientists/party/server';

import {
  MAX_FOLLOW_UPS,
  MAX_VISIT_FILES,
  visitTypes,
  yesNoValues,
  type ChecklistVersion,
  type Visit,
  type VisitUpdate,
} from '../../contracts/index.ts';
import type { ChecklistContext, Tx } from '../checklists/context.ts';
import type { VisitDependencies, visitHandlers } from './handlers.ts';
import { plannedFor, visitsByIds } from './store.ts';

export const VISIT_KIND = 'assure.visit';

/** The most planned visits a member is offered at once. */
const MAX_OFFERED = 200;
const NO_NAME = 'Organisation with no name on record';
const ITEM = 'item.';
const NOT_YET =
  "A visit that has taken place can't have a day after today. Change the date to the day it took place, then try again.";
const TOO_MANY_ACTIONS = `This visit would have more than ${String(MAX_FOLLOW_UPS)} follow-up actions, the most it can hold. Remove some in the console, then send again.`;

const typeWords: Readonly<Record<(typeof visitTypes)[number], string>> = {
  in_person: 'In person',
  video_call: 'Video call',
  phone_call: 'Phone call',
};
const yesNoWords: Readonly<Record<(typeof yesNoValues)[number], string>> = {
  yes: 'Yes',
  no: 'No',
  not_applicable: 'Not applicable',
};

const optionsOf = <T extends string>(words: Readonly<Record<T, string>>) =>
  (Object.entries(words) as [T, string][]).map(([value, label]) => ({ value, label }));

const field = (
  change: Pick<FieldDefinition, 'id' | 'label' | 'kind'> & Partial<FieldDefinition>,
): FieldDefinition => ({ help: '', required: false, maxLength: 1, options: [], ...change });

type Item = ChecklistVersion['items'][number];

function itemField({ id, label, help, kind, required }: Item): FieldDefinition {
  const base = { id: `${ITEM}${id}`, label, help, required };
  switch (kind) {
    case 'yes_no':
      return field({ ...base, kind: 'choice', options: optionsOf(yesNoWords) });
    case 'date':
      return field({ ...base, kind: 'date', maxLength: 10 });
    case 'short_text':
      return field({ ...base, kind: 'line', maxLength: 500 });
    case 'file':
      return field({ ...base, kind: 'photos', maxLength: 200 });
  }
}

const fieldsOf = (visit: Visit): FieldDefinition[] => [
  field({
    id: 'made',
    label: 'Has the visit taken place?',
    kind: 'choice',
    required: true,
    options: [
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'Not yet' },
    ],
  }),
  // The two days are asked apart, so the planned one is never taken for the one it was made on (#1204).
  field({
    id: 'madeOn',
    label: 'Day it took place',
    help: 'No later than today.',
    kind: 'date',
    maxLength: 10,
    askedWhen: { fieldId: 'made', value: 'yes' },
    past: true,
  }),
  field({
    id: 'visitedOn',
    label: 'Day it is booked for',
    help: 'Change it if the visit has moved.',
    kind: 'date',
    required: true,
    maxLength: 10,
    askedWhen: { fieldId: 'made', value: 'no' },
  }),
  field({
    id: 'type',
    label: 'How it took place',
    kind: 'choice',
    required: true,
    options: optionsOf(typeWords),
  }),
  ...(visit.checklist?.version.items ?? []).map(itemField),
  field({
    id: 'findings',
    label: 'Findings',
    help: 'What you saw and heard. This may name people, so keep to what the visit needs.',
    kind: 'paragraphs',
    maxLength: MAX_ANSWER,
  }),
  field({
    id: 'followUps',
    label: 'Follow-up actions to add',
    help: 'Each is added to the actions the visit already has.',
    kind: 'additions',
    maxLength: MAX_ADDITION,
  }),
];

function answersOf(visit: Visit): Record<string, FieldAnswer> {
  const answers: Record<string, FieldAnswer> = {
    made: visit.planned ? 'no' : 'yes',
    madeOn: visit.planned ? '' : visit.visitedOn,
    visitedOn: visit.visitedOn,
    type: visit.type,
    findings: visit.findings,
  };
  for (const { id, kind } of visit.checklist?.version.items ?? []) {
    if (kind !== 'file') answers[`${ITEM}${id}`] = visit.checklistAnswers[id]?.value ?? '';
  }
  return answers;
}

/** `country` is whose date formats it is written in. */
const toRecord = (visit: Visit, country: FormatCountry): FieldRecord => ({
  title: visit.organisationName,
  detail: typeWords[visit.type],
  on: visit.visitedOn,
  subjectPartyId: visit.organisationId,
  about: [
    {
      label: 'People to meet',
      value: visit.attendees.flatMap(({ name }) => (name === null ? [] : [name])).join(', '),
    },
    {
      label: 'Going',
      value: visit.members.flatMap(({ name }) => (name === null ? [] : [name])).join(', '),
    },
    {
      label: 'Actions still open',
      value: visit.followUps
        .filter(({ done }) => !done)
        .map(({ action, dueOn }) =>
          dueOn === null ? action : `${action} (${formatDay(dueOn, undefined, country)})`,
        )
        .join('\n'),
    },
  ].filter(({ value }) => value !== ''),
  fields: fieldsOf(visit),
  answers: answersOf(visit),
  photoRoom: Math.max(0, MAX_VISIT_FILES - visit.evidence.length),
});

/** The visit's whole record with the phone's changes made to it. */
export function changedVisit(visit: Visit, change: FieldChange): VisitUpdate {
  const text = (id: string, now: string): string => {
    const given = change.answers[id];
    return typeof given === 'string' ? given : now;
  };
  const items = new Map(visit.checklist?.version.items.map((item) => [item.id, item.kind]) ?? []);
  const answers = new Map(Object.entries(visit.checklistAnswers));
  for (const [fieldId, value] of Object.entries(change.answers)) {
    if (!fieldId.startsWith(ITEM) || typeof value !== 'string') continue;
    const itemId = fieldId.slice(ITEM.length);
    const kind = items.get(itemId);
    if (value === '') answers.delete(itemId);
    else if (kind === 'yes_no') {
      const answer = yesNoValues.find((known) => known === value);
      if (answer !== undefined) answers.set(itemId, { kind, value: answer });
    } else if (kind === 'date' || kind === 'short_text') answers.set(itemId, { kind, value });
  }
  const added = change.answers['followUps'];
  const planned = text('made', visit.planned ? 'no' : 'yes') !== 'yes';
  // A visit taken out before the phone asked for the day it was made has its one date in `visitedOn`.
  const madeOn = planned ? '' : text('madeOn', '');
  return {
    visitedOn: madeOn === '' ? text('visitedOn', visit.visitedOn) : madeOn,
    planned,
    type: visitTypes.find((known) => known === text('type', visit.type)) ?? visit.type,
    attendeePersonIds: visit.attendeePersonIds,
    findings: text('findings', visit.findings),
    followUps: [
      ...visit.followUps,
      ...(Array.isArray(added) ? added : []).map((action) => ({
        action,
        dueOn: null,
        done: false,
      })),
    ],
    evidence: [
      ...visit.evidence.map(({ fileId, caption, itemId }) => ({ fileId, caption, itemId })),
      ...change.photos.map(({ fileId, caption, fieldId }) => ({
        fileId,
        caption,
        itemId: fieldId?.startsWith(ITEM) === true ? fieldId.slice(ITEM.length) : null,
      })),
    ],
    checklistAnswers: Object.fromEntries(answers),
  };
}

/** The column of a visit that each of the phone's own questions fills. */
const COLUMNS: Readonly<Record<string, string>> = {
  made: 'assure.monitoring_visit.planned',
  madeOn: 'assure.monitoring_visit.visited_on',
  visitedOn: 'assure.monitoring_visit.visited_on',
  type: 'assure.monitoring_visit.visit_type',
  findings: 'assure.monitoring_visit.findings',
};
const ANSWERS = 'assure.monitoring_visit.checklist_answers';

/** What a phone said, in words, by the column it would have changed. */
export function inWords(
  fields: readonly FieldDefinition[],
  answers: FieldChange['answers'],
  country: FormatCountry,
): Record<string, string> {
  const lines = new Map<string, string[]>();
  for (const { id, label, kind, options } of fields) {
    const column = id.startsWith(ITEM) ? ANSWERS : COLUMNS[id];
    const answer = answers[id];
    if (column === undefined || typeof answer !== 'string') continue;
    const said =
      answer === ''
        ? 'Left blank'
        : kind === 'choice'
          ? (options.find(({ value }) => value === answer)?.label ?? answer)
          : kind === 'date'
            ? formatDay(answer, undefined, country)
            : answer;
    const line =
      id === 'findings' || id === 'type'
        ? said
        : `${label}${/[?:]$/.test(label) ? '' : ':'} ${said}`;
    lines.set(column, [...(lines.get(column) ?? []), line]);
  }
  return Object.fromEntries([...lines].map(([column, said]) => [column, said.join('\n')]));
}

/** Monitoring visits as a source for the Field App, over the visit routes' own handlers. */
export function visitFieldSource(
  visits: Pick<
    ReturnType<typeof visitHandlers>,
    'readVisitRecord' | 'holdVisitRecord' | 'changeVisit'
  >,
  deps: Pick<VisitDependencies, 'notFound' | 'refuse'>,
): FieldSource<Tx, ChecklistContext> {
  const named = async (tx: Tx, rows: Awaited<ReturnType<typeof plannedFor>>) => {
    const organisations = new Map(
      (
        await organisationSummaries(
          tx,
          rows.map(({ organisationId }) => organisationId),
        )
      ).map(({ id, name }) => [id, name]),
    );
    return rows.map((row) => ({
      recordId: row.id,
      title: organisations.get(row.organisationId) ?? NO_NAME,
      detail: typeWords[row.type],
      on: row.visitedOn,
    }));
  };
  /** The visit with the phone's changes made, or a refusal of what no visit can hold. */
  const updated = async (tx: Tx, visit: Visit, change: FieldChange): Promise<VisitUpdate> => {
    const update = changedVisit(visit, change);
    const made = !update.planned && (visit.planned || update.visitedOn !== visit.visitedOn);
    if (made && update.visitedOn > (await funderToday(tx))) throw deps.refuse(409, NOT_YET);
    if (update.followUps.length > MAX_FOLLOW_UPS) throw deps.refuse(409, TOO_MANY_ACTIONS);
    return update;
  };
  return {
    kind: VISIT_KIND,
    label: 'Monitoring visit',
    module: 'assure',
    permission: 'assure.visits.manage',
    path: (recordId) => `/assure/visits/${recordId}`,
    offered: async (tx, membershipId) => named(tx, await plannedFor(tx, membershipId, MAX_OFFERED)),
    titles: async (tx, recordIds) =>
      new Map(
        (await named(tx, await visitsByIds(tx, recordIds))).map(({ recordId, title }) => [
          recordId,
          title,
        ]),
      ),
    async read(tx, recordId) {
      if ((await visitsByIds(tx, [recordId])).length === 0) return null;
      return toRecord(await visits.readVisitRecord(tx, recordId), await funderFormats(tx));
    },
    async recordRead(_tx, context, recordId, subjectPartyId) {
      if (subjectPartyId === null) throw deps.notFound();
      await context.audit.read({
        action: 'assure.visit.viewed',
        entityId: recordId,
        subjectPartyId,
      });
    },
    async check(tx, recordId, answers) {
      await updated(tx, await visits.readVisitRecord(tx, recordId), { answers, photos: [] });
    },
    async change(tx, context, recordId, change) {
      // Held, so that another phone's actions are added to and never written over.
      const visit = await visits.holdVisitRecord(tx, recordId);
      await visits.changeVisit(tx, context, recordId, await updated(tx, visit, change));
    },
    async keepUnused(tx, context, recordId, { fields, answers }) {
      const { organisationId } = await visits.readVisitRecord(tx, recordId);
      await context.audit.record({
        action: 'assure.visit.phone_answers_not_used',
        entityId: recordId,
        subjectPartyId: organisationId,
        changes: {},
        earlier: inWords(fields, answers, await funderFormats(tx)),
      });
    },
  };
}
