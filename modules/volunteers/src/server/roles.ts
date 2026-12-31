// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Roles people volunteer in: made as a draft, opened on the portal, closed,
// and removed only while nobody has ever been in one.

import { addDays } from '@pixel-scientists/domain/platform';
import { funderToday } from '@pixel-scientists/db';

import { MAX_LISTED_ROLES } from '../contracts/index.ts';
import type {
  Role,
  RoleChoices,
  RoleInput,
  RoleList,
  RoleStatusInput,
  RoleSummary,
} from '../contracts/index.ts';
import {
  auditLines,
  constraintOf,
  helpers,
  iso,
  volunteersDb,
  type Args,
  type Tx,
  type VolunteersDependencies,
} from './context.ts';
import { readRequirements, readRules } from './settings.ts';

export interface RoleParams {
  readonly params: { readonly roleId: string };
}

const columns = [
  'id',
  'title',
  'summary',
  'description',
  'place',
  'commitment',
  'status',
  'places',
  'application_form_id',
  'lead_id',
  'opened_at',
  'created_at',
  'updated_at',
] as const;

export function roleHandlers(deps: VolunteersDependencies) {
  const { refuse, field, now } = helpers(deps);

  const readRows = (tx: Tx) =>
    volunteersDb(tx)
      .selectFrom('volunteers.role')
      .select(columns)
      .select((eb) => eb.cast<string | null>('closes_on', 'text').as('closes_on'));

  async function readRow(tx: Tx, roleId: string) {
    const row = await readRows(tx).where('id', '=', roleId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  type Row = Awaited<ReturnType<typeof readRow>>;

  /** People in each role now, by the kind of stage they are at. */
  async function peopleIn(tx: Tx): Promise<Map<string, Record<string, number>>> {
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.involvement as i')
      .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
      .select((eb) => ['i.role_id', 's.kind', eb.fn.countAll<string>().as('n')])
      .where('i.ended_on', 'is', null)
      .groupBy(['i.role_id', 's.kind'])
      .execute();
    const found = new Map<string, Record<string, number>>();
    for (const row of rows) {
      found.set(row.role_id, { ...found.get(row.role_id), [row.kind]: Number(row.n) });
    }
    return found;
  }

  function summary(
    row: Row,
    people: Readonly<Record<string, number>> | undefined,
    names: ReadonlyMap<string, string | null>,
  ): RoleSummary {
    return {
      id: row.id,
      title: row.title,
      summary: row.summary,
      place: row.place,
      commitment: row.commitment,
      status: row.status as RoleSummary['status'],
      places: row.places,
      closesOn: row.closes_on,
      lead:
        row.lead_id === null
          ? null
          : { id: row.lead_id, name: names.get(row.lead_id) ?? 'Someone who has left' },
      applying: people?.['applying'] ?? 0,
      active: people?.['active'] ?? 0,
      paused: people?.['paused'] ?? 0,
      updatedAt: iso(row.updated_at),
    };
  }

  async function toRole(tx: Tx, row: Row): Promise<Role> {
    const db = volunteersDb(tx);
    const yearAgo = addDays(await funderToday(tx, now()), -365);
    const people = await peopleIn(tx);
    const names = await deps.memberNames(tx, row.lead_id === null ? [] : [row.lead_id]);
    const requirements = await db
      .selectFrom('volunteers.role_requirement as link')
      .innerJoin('volunteers.requirement as need', 'need.id', 'link.requirement_id')
      .select(['need.id', 'need.name', 'need.kind'])
      .where('link.role_id', '=', row.id)
      .where('need.archived_at', 'is', null)
      .orderBy('need.position')
      .execute();
    const hours = await db
      .selectFrom('volunteers.hours')
      .select((eb) => [
        eb.fn.sum<string | null>('minutes').as('all'),
        eb.fn.sum<string | null>('minutes').filterWhere('worked_on', '>', yearAgo).as('year'),
      ])
      .where('role_id', '=', row.id)
      .where('status', '=', 'confirmed')
      .executeTakeFirstOrThrow();
    const shifts = await db
      .selectFrom('volunteers.shift as s')
      .select((eb) => [
        's.places',
        eb
          .selectFrom('volunteers.booking as b')
          .select((inner) => inner.fn.countAll<string>().as('n'))
          .whereRef('b.shift_id', '=', 's.id')
          .where('b.status', '<>', 'cancelled')
          .as('taken'),
      ])
      .where('s.role_id', '=', row.id)
      .where('s.status', '=', 'planned')
      .where('s.starts_at', '>', now())
      .execute();
    const used = await db
      .selectFrom('volunteers.involvement')
      .select('id')
      .where('role_id', '=', row.id)
      .limit(1)
      .executeTakeFirst();
    const anyShift = await db
      .selectFrom('volunteers.shift')
      .select('id')
      .where('role_id', '=', row.id)
      .limit(1)
      .executeTakeFirst();
    return {
      ...summary(row, people.get(row.id), names),
      description: row.description,
      applicationFormId: row.application_form_id,
      applicationForm:
        row.application_form_id === null
          ? null
          : await deps.forms.title(tx, row.application_form_id),
      requirements: requirements.map((need) => ({
        ...need,
        kind: need.kind as Role['requirements'][number]['kind'],
      })),
      openedAt: row.opened_at === null ? null : iso(row.opened_at),
      createdAt: iso(row.created_at),
      minutes: Number(hours.all ?? 0),
      minutesLastYear: Number(hours.year ?? 0),
      shiftsToCome: shifts.length,
      placesToFill: shifts.reduce(
        (sum, shift) => sum + Math.max(0, shift.places - Number(shift.taken ?? 0)),
        0,
      ),
      removable: used === undefined && anyShift === undefined,
    };
  }

  async function listVolunteerRoles({ tx }: Args<unknown>): Promise<RoleList> {
    // One more than a list holds, to know whether it is cut short.
    const found = await readRows(tx)
      .orderBy('title')
      .orderBy('id')
      .limit(MAX_LISTED_ROLES + 1)
      .execute();
    const rows = found.slice(0, MAX_LISTED_ROLES);
    const people = await peopleIn(tx);
    const names = await deps.memberNames(
      tx,
      rows.flatMap((row) => (row.lead_id === null ? [] : [row.lead_id])),
    );
    return {
      roles: rows.map((row) => summary(row, people.get(row.id), names)),
      truncated: found.length > MAX_LISTED_ROLES,
    };
  }

  async function getVolunteerRoleChoices({ tx }: Args<unknown>): Promise<RoleChoices> {
    const requirements = await readRequirements(tx);
    return {
      forms: [...(await deps.forms.options(tx))],
      members: [...(await deps.leads(tx))],
      requirements: requirements
        .filter((need) => need.archived_at === null)
        .map(({ id, name, kind }) => ({
          id,
          name,
          kind: kind as RoleChoices['requirements'][number]['kind'],
        })),
    };
  }

  async function getVolunteerRole({ tx, input }: Args<RoleParams>): Promise<Role> {
    return toRole(tx, await readRow(tx, input.params.roleId));
  }

  /** The columns the input gives, once everything it names is there to name. */
  async function valuesOf(tx: Tx, input: RoleInput, kept?: Row) {
    if (
      input.applicationFormId !== null &&
      input.applicationFormId !== kept?.application_form_id &&
      !(await deps.forms.takes(tx, input.applicationFormId))
    ) {
      throw field('applicationFormId', 'noForm');
    }
    if (
      input.leadId !== null &&
      input.leadId !== kept?.lead_id &&
      !(await deps.leads(tx)).some((member) => member.id === input.leadId)
    ) {
      throw field('leadId', 'noLead');
    }
    const requirements = new Set(
      (await readRequirements(tx)).flatMap((need) => (need.archived_at === null ? [need.id] : [])),
    );
    if (input.requirementIds.some((id) => !requirements.has(id))) {
      throw field('requirementIds', 'itemGone');
    }
    return {
      title: input.title,
      summary: input.summary,
      description: input.description,
      place: input.place,
      commitment: input.commitment,
      places: input.places,
      closes_on: input.closesOn,
      application_form_id: input.applicationFormId,
      lead_id: input.leadId,
    };
  }

  async function writeRequirements(
    tx: Tx,
    roleId: string,
    by: string,
    ids: readonly string[],
  ): Promise<void> {
    const db = volunteersDb(tx);
    await db.deleteFrom('volunteers.role_requirement').where('role_id', '=', roleId).execute();
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return;
    await db
      .insertInto('volunteers.role_requirement')
      .values((eb) =>
        wanted.map((requirementId) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          role_id: roleId,
          requirement_id: requirementId,
          created_by: by,
        })),
      )
      .execute();
  }

  /** What a role asks for, by name: the history says which checks were taken off it. */
  async function requirementNames(tx: Tx, roleId: string): Promise<string[]> {
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.role_requirement as a')
      .innerJoin('volunteers.requirement as r', 'r.id', 'a.requirement_id')
      .select('r.name')
      .where('a.role_id', '=', roleId)
      .orderBy('r.position')
      .orderBy('r.id')
      .execute();
    return rows.map(({ name }) => name);
  }

  async function createVolunteerRole({ tx, context, input }: Args<{ body: RoleInput }>) {
    if ((await readRules(tx)) === null) throw refuse('notSetUp');
    const by = context.membership.id;
    const values = await valuesOf(tx, input.body);
    const { id } = await volunteersDb(tx)
      .insertInto('volunteers.role')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeRequirements(tx, id, by, input.body.requirementIds);
    await deps.recordConfig(tx, by, 'volunteers.role', id, input.body);
    await context.audit.record({ action: 'volunteers.role.created', entityId: id });
    return toRole(tx, await readRow(tx, id));
  }

  async function updateVolunteerRole({
    tx,
    context,
    input,
  }: Args<RoleParams & { body: RoleInput }>) {
    const { roleId } = input.params;
    const before = await readRow(tx, roleId);
    const values = await valuesOf(tx, input.body, before);
    if (before.status !== 'draft' && values.summary === '') throw field('summary', 'roleNotReady');
    const by = context.membership.id;
    await volunteersDb(tx)
      .updateTable('volunteers.role')
      .set({ ...values, updated_by: by })
      .where('id', '=', roleId)
      .execute();
    const asked = await requirementNames(tx, roleId);
    await writeRequirements(tx, roleId, by, input.body.requirementIds);
    const asks = await requirementNames(tx, roleId);
    await deps.recordConfig(tx, by, 'volunteers.role', roleId, input.body);
    await context.audit.record({
      action: 'volunteers.role.changed',
      entityId: roleId,
      changes: {
        ...(before.title === values.title ? {} : { 'volunteers.role.title': {} }),
        ...(before.places === values.places
          ? {}
          : { 'volunteers.role.places': { before: before.places, after: values.places } }),
        ...(before.closes_on === values.closes_on
          ? {}
          : { 'volunteers.role.closes_on': { before: before.closes_on, after: values.closes_on } }),
        ...(asked.join() === asks.join()
          ? {}
          : {
              'volunteers.role_requirement.requirement_id': {
                before: auditLines(asked),
                after: auditLines(asks),
              },
            }),
      },
    });
    return toRole(tx, await readRow(tx, roleId));
  }

  async function setVolunteerRoleStatus({
    tx,
    context,
    input,
  }: Args<RoleParams & { body: RoleStatusInput }>) {
    const { roleId } = input.params;
    const { status } = input.body;
    const row = await readRow(tx, roleId);
    if (row.status === status) return toRole(tx, row);
    if (status === 'open') {
      if (row.summary === '') throw refuse('roleNotReady');
      if (
        row.application_form_id !== null &&
        !(await deps.forms.takes(tx, row.application_form_id))
      ) {
        throw refuse('formNotOpen');
      }
    }
    await volunteersDb(tx)
      .updateTable('volunteers.role')
      .set({
        status,
        ...(row.opened_at === null ? { opened_at: now() } : {}),
        updated_by: context.membership.id,
      })
      .where('id', '=', roleId)
      .execute();
    await context.audit.record({
      action: status === 'open' ? 'volunteers.role.opened' : 'volunteers.role.closed',
      entityId: roleId,
      changes: { 'volunteers.role.status': { before: row.status, after: status } },
    });
    return toRole(tx, await readRow(tx, roleId));
  }

  async function removeVolunteerRole({ tx, context, input }: Args<RoleParams>): Promise<undefined> {
    const { roleId } = input.params;
    await readRow(tx, roleId);
    await context.audit.record({ action: 'volunteers.role.removed', entityId: roleId });
    try {
      await volunteersDb(tx).deleteFrom('volunteers.role').where('id', '=', roleId).execute();
    } catch (error) {
      if (constraintOf(error)?.endsWith('_fkey') === true) throw refuse('roleUsed');
      throw error;
    }
    return undefined;
  }

  return {
    listVolunteerRoles,
    getVolunteerRoleChoices,
    getVolunteerRole,
    createVolunteerRole,
    updateVolunteerRole,
    setVolunteerRoleStatus,
    removeVolunteerRole,
  };
}
