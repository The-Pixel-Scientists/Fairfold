// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's flow as stored (migration 0321), the facts its conditions read
// about an application, the checks a flow passes before it is saved, and the
// actions taken when an application arrives in a stage. Every read and write
// is in the request's tenant transaction.

import {
  fieldsFor,
  mergeCustomValues,
  readCustomValues,
  type CustomField,
} from '@pixel-scientists/domain/platform';
import { questionsOf, type FormDefinition } from '@pixel-scientists/domain/forms';
import type { AuditChanges } from '@pixel-scientists/db';
import { storedCustomValues } from '@pixel-scientists/party/server';

import {
  flowSchema,
  type Flow,
  type FlowAction,
  type FlowCondition,
} from '../../contracts/index.ts';
import type { GrantsAuditAction } from '../../contracts/index.ts';
import { answersUnderChange } from '../applications/kept.ts';
import { earlierGrantFields, tenantFields } from '../award/fields.ts';
import { newestApplicationForm } from '../forms/application-form.ts';
import type { Tx } from '../programme/tables.ts';
import { actionsFor, type Facts } from './evaluate.ts';

type Json = { __select__: unknown; __insert__: string | null; __update__: string | null };

type FlowTables = {
  'app.tenant': { id: string; custom_fields: unknown };
  'app.membership': { id: string; status: string; user_id: string };
  'app.team': { id: string; name: string; archived_at: Date | null };
  'app.team_member': { team_id: string; membership_id: string; removed_at: Date | null };
  'grants.round': { id: string; flow: Json; monitoring_form_version_id: string | null };
  'grants.stage': { id: string; round_id: string; name: string; position: number };
  'grants.label': { id: string; name: string; archived: boolean };
  'grants.application': {
    id: string;
    round_id: string;
    stage_id: string | null;
    status: string;
    organisation_id: string;
    form_version_id: string;
    answers: unknown;
    custom: { __select__: unknown; __insert__: never; __update__: string };
    updated_by: string;
  };
  'grants.form_version': {
    id: string;
    round_id: string;
    version: number;
    definition: unknown;
    status: string;
    created_at: Date;
  };
  'grants.budget_line': { application_id: string; planned_minor: string | number };
  'grants.application_owner': {
    tenant_id: { __select__: string; __insert__: unknown; __update__: never };
    application_id: string;
    membership_id: string;
    assigned_by: string;
  };
  'grants.application_label': {
    tenant_id: { __select__: string; __insert__: unknown; __update__: never };
    application_id: string;
    label_id: string;
    added_by: string;
  };
};

export const flowDb = (tx: Tx) => tx.$extendTables<FlowTables>();

/** The round's flow, or null for a round with none (or one that no longer parses). */
export async function readFlow(tx: Tx, roundId: string, lock = false): Promise<Flow | null> {
  const query = flowDb(tx).selectFrom('grants.round').select('flow').where('id', '=', roundId);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined || row.flow === null) return null;
  const parsed = flowSchema.safeParse(row.flow);
  return parsed.success ? parsed.data : null;
}

/** The round's stages in order. */
export const stagesOf = (tx: Tx, roundId: string) =>
  flowDb(tx)
    .selectFrom('grants.stage')
    .select(['id', 'name'])
    .where('round_id', '=', roundId)
    .orderBy('position')
    .execute();

/** What conditions read about an application. */
export async function factsFor(tx: Tx, applicationId: string): Promise<Facts> {
  const db = flowDb(tx);
  const application = await db
    .selectFrom('grants.application')
    .select(['answers', 'custom', 'organisation_id'])
    .where('id', '=', applicationId)
    .executeTakeFirstOrThrow();
  const lines = await db
    .selectFrom('grants.budget_line')
    .select('planned_minor')
    .where('application_id', '=', applicationId)
    .execute();
  const submitted = (await answersUnderChange(tx, [applicationId])).get(applicationId);
  const answers =
    submitted ??
    (application.answers !== null && typeof application.answers === 'object'
      ? (application.answers as Record<string, unknown>)
      : {});
  return {
    answers,
    grant: readCustomValues(application.custom),
    organisation: await storedCustomValues(tx, 'organisation', application.organisation_id),
    amountMinor:
      lines.length === 0 ? null : lines.reduce((sum, line) => sum + Number(line.planned_minor), 0),
  };
}

/**
 * The questions of the round's latest application form, newest version first. Its equality
 * monitoring form is never one a flow can read.
 */
export async function latestQuestions(tx: Tx, roundId: string) {
  const versions = await flowDb(tx)
    .selectFrom('grants.form_version')
    .select('definition')
    .where('round_id', '=', roundId)
    .where('definition', 'is not', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.round as r')
            .select('r.id')
            .whereRef('r.monitoring_form_version_id', '=', 'grants.form_version.id'),
        ),
      ),
    )
    .orderBy('created_at', 'desc')
    .orderBy('version', 'desc')
    .execute();
  const definition = newestApplicationForm(versions)?.definition as
    FormDefinition | null | undefined;
  if (definition === null || definition === undefined || !Array.isArray(definition.sections)) {
    return [];
  }
  return questionsOf(definition);
}

/** Members who may read applications, teams and labels a flow can name. */
export async function flowTargets(tx: Tx, readers: readonly string[]) {
  const db = flowDb(tx);
  const teams = await db
    .selectFrom('app.team')
    .select(['id', 'name'])
    .where('archived_at', 'is', null)
    .orderBy('name')
    .execute();
  const counts = await db
    .selectFrom('app.team_member')
    .select(['team_id', 'membership_id'])
    .where('removed_at', 'is', null)
    .execute();
  const labels = await db
    .selectFrom('grants.label')
    .select(['id', 'name'])
    .where('archived', '=', false)
    .orderBy('name')
    .execute();
  return {
    teams: teams.map((team) => ({
      ...team,
      members: counts.filter((row) => row.team_id === team.id).length,
    })),
    labels,
    readers: new Set(readers),
  };
}

/** A problem with a saved flow, at the path the designer shows it. */
export interface FlowProblem {
  readonly field: string;
  readonly message: string;
}

/** Everything in a flow that names something the round or the tenant does not have. */
export function flowProblems(
  flow: Flow,
  known: {
    readonly stages: ReadonlySet<string>;
    readonly questions: ReadonlyMap<string, string>;
    readonly fields: readonly CustomField[];
    readonly members: ReadonlySet<string>;
    readonly teams: ReadonlySet<string>;
    readonly labels: ReadonlySet<string>;
  },
): FlowProblem[] {
  const problems: FlowProblem[] = [];
  const stage = (id: string, field: string) => {
    if (!known.stages.has(id))
      problems.push({ field, message: 'Choose one of the round’s stages' });
  };
  const condition = (item: FlowCondition, field: string) => {
    if (item.source === 'answer' && !known.questions.has(item.ref)) {
      problems.push({ field, message: 'Choose a question on the round’s form' });
    }
    if (item.source === 'grant_field' || item.source === 'organisation_field') {
      const record = item.source === 'grant_field' ? 'grant' : 'organisation';
      if (!fieldsFor(known.fields, record).some(({ key }) => key === item.ref)) {
        problems.push({ field, message: 'Choose one of your fields' });
      }
    }
  };
  flow.arrival.forEach((rule, index) => {
    stage(rule.to, `body.flow.arrival.${String(index)}.to`);
    rule.when.forEach((item, at) => {
      condition(item, `body.flow.arrival.${String(index)}.when.${String(at)}`);
    });
  });
  flow.paths.forEach((path, index) => {
    if (path.from !== 'any') stage(path.from, `body.flow.paths.${String(index)}.from`);
    stage(path.to, `body.flow.paths.${String(index)}.to`);
    [...path.when, ...path.signOffWhen].forEach((item, at) => {
      condition(item, `body.flow.paths.${String(index)}.when.${String(at)}`);
    });
  });
  flow.actions.forEach((action, index) => {
    const at = `body.flow.actions.${String(index)}`;
    stage(action.stage, `${at}.stage`);
    if (action.do === 'owner' && !known.members.has(action.member)) {
      problems.push({ field: `${at}.member`, message: 'Choose someone who may read applications' });
    }
    if (action.do === 'team' && !known.teams.has(action.team)) {
      problems.push({ field: `${at}.team`, message: 'Choose one of your teams' });
    }
    if (action.do === 'label' && !known.labels.has(action.label)) {
      problems.push({ field: `${at}.label`, message: 'Choose one of your labels' });
    }
    if (action.do === 'field') {
      try {
        mergeCustomValues(known.fields, 'grant', {}, { [action.key]: action.value });
      } catch {
        problems.push({ field: `${at}.value`, message: 'Give a value that suits the field' });
      }
    }
  });
  for (const id of Object.keys(flow.layout)) {
    if (!known.stages.has(id))
      problems.push({ field: 'body.flow.layout', message: 'Lay out only the round’s stages' });
  }
  return problems;
}

/** What taking the actions needs of the request. */
export interface ActingContext {
  readonly membership: { readonly id: string };
  readonly audit: {
    record(event: {
      readonly action: GrantsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
  };
}

/** The active member of the team with the fewest applications in the round, ties by id. */
async function sharedOut(tx: Tx, teamId: string, roundId: string): Promise<string | undefined> {
  const db = flowDb(tx);
  const members = await db
    .selectFrom('app.team_member as t')
    .innerJoin('app.membership as m', 'm.id', 't.membership_id')
    .innerJoin('app.team as team', 'team.id', 't.team_id')
    .select('t.membership_id')
    .where('t.team_id', '=', teamId)
    .where('t.removed_at', 'is', null)
    .where('team.archived_at', 'is', null)
    .where('m.status', '=', 'active')
    .execute();
  const ids = [...new Set(members.map((row) => row.membership_id))].sort();
  if (ids.length === 0) return undefined;
  const owned = await db
    .selectFrom('grants.application_owner as o')
    .innerJoin('grants.application as a', 'a.id', 'o.application_id')
    .select('o.membership_id')
    .where('a.round_id', '=', roundId)
    .where('o.membership_id', 'in', ids)
    .execute();
  const load = new Map(ids.map((id) => [id, 0]));
  for (const row of owned) load.set(row.membership_id, (load.get(row.membership_id) ?? 0) + 1);
  return ids.reduce((best, id) => ((load.get(id) ?? 0) < (load.get(best) ?? 0) ? id : best));
}

async function setOwner(tx: Tx, context: ActingContext, applicationId: string, member: string) {
  const db = flowDb(tx);
  const active = await db
    .selectFrom('app.membership')
    .select('id')
    .where('id', '=', member)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (active === undefined) return;
  const before = await db
    .selectFrom('grants.application_owner')
    .select('membership_id')
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  if (before?.membership_id === member) return;
  await db
    .insertInto('grants.application_owner')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: applicationId,
      membership_id: member,
      assigned_by: context.membership.id,
    }))
    .onConflict((oc) =>
      oc.columns(['tenant_id', 'application_id']).doUpdateSet((eb) => ({
        membership_id: eb.ref('excluded.membership_id'),
        assigned_by: eb.ref('excluded.assigned_by'),
      })),
    )
    .execute();
  await context.audit.record({
    action: 'grants.application.owner_changed',
    entityId: applicationId,
    changes: {
      'grants.application_owner.membership_id': {
        before: before?.membership_id ?? null,
        after: member,
      },
    },
  });
}

async function addLabel(tx: Tx, context: ActingContext, applicationId: string, label: string) {
  const db = flowDb(tx);
  const known = await db
    .selectFrom('grants.label')
    .select('id')
    .where('id', '=', label)
    .where('archived', '=', false)
    .executeTakeFirst();
  if (known === undefined) return;
  const has = await db
    .selectFrom('grants.application_label')
    .select('label_id')
    .where('application_id', '=', applicationId)
    .where('label_id', '=', label)
    .executeTakeFirst();
  if (has !== undefined) return;
  await db
    .insertInto('grants.application_label')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: applicationId,
      label_id: label,
      added_by: context.membership.id,
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.labels_changed',
    entityId: applicationId,
    changes: { 'grants.application_label.label_id': { before: [], after: [label] } },
  });
}

async function setField(
  tx: Tx,
  context: ActingContext,
  applicationId: string,
  action: Extract<FlowAction, { do: 'field' }>,
) {
  const db = flowDb(tx);
  const fields = await tenantFields(tx);
  const row = await db
    .selectFrom('grants.application')
    .select('custom')
    .where('id', '=', applicationId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  let next;
  try {
    next = mergeCustomValues(fields, 'grant', row.custom, { [action.key]: action.value });
  } catch {
    // The field changed since the flow was drawn; the move still happens.
    return;
  }
  if (JSON.stringify(next) === JSON.stringify(row.custom ?? {})) return;
  await db
    .updateTable('grants.application')
    .set({ custom: JSON.stringify(next) })
    .where('id', '=', applicationId)
    .execute();
  await context.audit.record({
    action: 'grants.application.fields_changed',
    entityId: applicationId,
    earlier: await earlierGrantFields(tx, row.custom, next),
  });
}

/**
 * Takes the actions the flow gives the stage, in order, for an application
 * that has just arrived in it. An action naming a member, team, label or
 * field that has since gone is skipped, so a change in settings never stops a
 * move.
 */
export async function arrive(
  tx: Tx,
  context: ActingContext,
  flow: Flow | null,
  application: { readonly id: string; readonly roundId: string },
  stageId: string,
): Promise<void> {
  for (const action of actionsFor(flow, stageId)) {
    switch (action.do) {
      case 'owner':
        await setOwner(tx, context, application.id, action.member);
        break;
      case 'team': {
        const member = await sharedOut(tx, action.team, application.roundId);
        if (member !== undefined) await setOwner(tx, context, application.id, member);
        break;
      }
      case 'label':
        await addLabel(tx, context, application.id, action.label);
        break;
      case 'field':
        await setField(tx, context, application.id, action);
        break;
    }
  }
}
