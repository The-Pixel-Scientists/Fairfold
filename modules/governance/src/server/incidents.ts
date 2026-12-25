// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Incidents' handlers (#394, ADR 0069). An incident often says who was
// involved, so reading one writes a read event, and the list shows its
// title and dates alone. Audit events name the wording that changed, never
// the wording.

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  addMonths,
  governanceMessages,
  governanceRefusals,
  INCIDENT_MONTHS,
  INCIDENT_PAGE_SIZE,
  SERIOUS_FROM,
} from '../contracts/index.ts';
import type {
  Incident,
  IncidentInput,
  IncidentList,
  IncidentNeed,
  IncidentNoticeInput,
  IncidentQuery,
  IncidentRow,
} from '../contracts/index.ts';
import {
  changesBetween,
  daysBetween,
  fieldProblem,
  governanceDb,
  matches,
  pageOf,
  todayFor,
  type Args,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';
import { checkNamed, openTaskCounts, ownerNames } from './names.ts';
import { readSettings } from './settings.ts';

export interface IncidentParams {
  readonly params: { readonly incidentId: string };
}

const selectIncidents = (tx: Tx) =>
  governanceDb(tx)
    .selectFrom('governance.incident')
    .select((eb) => [
      'id',
      'title',
      'kind',
      'severity',
      eb.cast<string>('happened_on', 'text').as('happened_on'),
      eb.cast<string>('reported_on', 'text').as('reported_on'),
      'description',
      'done',
      'lessons',
      'owner_id',
      'risk_id',
      eb.cast<string | null>('closed_on', 'text').as('closed_on'),
      'updated_at',
    ]);

type IncidentRecord = Awaited<
  ReturnType<ReturnType<typeof selectIncidents>['executeTakeFirstOrThrow']>
>;

const UNKEPT = ['title', 'description', 'done', 'lessons'] as const;

const written = (input: IncidentInput) => ({
  title: input.title,
  kind: input.kind,
  severity: input.severity,
  happened_on: input.happenedOn,
  reported_on: input.reportedOn,
  description: input.description,
  done: input.done,
  lessons: input.lessons,
  owner_id: input.ownerId,
  risk_id: input.riskId,
});

const noticesOf = (tx: Tx, incidentId?: string) => {
  const query = governanceDb(tx)
    .selectFrom('governance.incident_notice')
    .select((eb) => [
      'id',
      'incident_id',
      'told',
      eb.cast<string>('told_on', 'text').as('told_on'),
      'reference',
    ])
    .orderBy('told_on')
    .orderBy('id');
  return (incidentId === undefined ? query : query.where('incident_id', '=', incidentId)).execute();
};

export function incidentHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function findIncident(tx: Tx, incidentId: string, lock = false): Promise<IncidentRecord> {
    const query = selectIncidents(tx).where('id', '=', incidentId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function openIncident(tx: Tx, incidentId: string): Promise<IncidentRecord> {
    const incident = await findIncident(tx, incidentId, true);
    if (incident.closed_on !== null) throw deps.refuse(409, governanceRefusals.incidentClosed);
    return incident;
  }

  const taskLinks = (tx: Tx, incidentId?: string) => {
    const query = governanceDb(tx)
      .selectFrom('governance.incident_task')
      .select(['incident_id as record', 'task_id as task']);
    return (
      incidentId === undefined ? query : query.where('incident_id', '=', incidentId)
    ).execute();
  };

  const toRow = (
    incident: IncidentRecord,
    owner: IncidentRow['owner'],
    told: number,
    openTasks: number,
  ): IncidentRow => ({
    id: incident.id,
    title: incident.title,
    kind: incident.kind,
    severity: incident.severity,
    happenedOn: incident.happened_on,
    reportedOn: incident.reported_on,
    owner,
    told,
    openTasks,
    closedOn: incident.closed_on,
  });

  async function listIncidents({
    tx,
    input,
  }: Args<{ query: IncidentQuery }>): Promise<IncidentList> {
    const { query } = input;
    const [settings, today, incidents, notices, links] = await Promise.all([
      readSettings(tx),
      todayFor(deps, tx),
      selectIncidents(tx).orderBy('happened_on', 'desc').orderBy('id').execute(),
      noticesOf(tx),
      taskLinks(tx),
    ]);
    const [owners, openTasks] = await Promise.all([
      ownerNames(
        deps,
        tx,
        incidents.map((incident) => incident.owner_id),
      ),
      openTaskCounts(deps, tx, links),
    ]);
    const told = new Map<string, number>();
    for (const { incident_id: id } of notices) told.set(id, (told.get(id) ?? 0) + 1);

    const isOpen = (incident: IncidentRecord) => incident.closed_on === null;
    const has: Record<IncidentNeed, (incident: IncidentRecord) => boolean> = {
      no_owner: (incident) => isOpen(incident) && incident.owner_id === null,
      serious: (incident) => isOpen(incident) && incident.severity >= SERIOUS_FROM,
      no_lessons: (incident) => !isOpen(incident) && incident.lessons === '',
    };
    const yearAgo = addMonths(today, -12);
    const twoYearsAgo = addMonths(today, -24);
    const within = incidents.filter((incident) => incident.happened_on > yearAgo);
    const closedLately = incidents.filter((incident) => (incident.closed_on ?? '') > yearAgo);
    const thisMonth = `${today.slice(0, 7)}-01`;
    const kinds = new Map<string, number>();
    for (const { kind } of within) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);

    const shown = pageOf(
      incidents.filter(
        (incident) =>
          (query.state === undefined || isOpen(incident) === (query.state === 'open')) &&
          (query.kind === undefined || incident.kind === query.kind) &&
          (query.severity === undefined || incident.severity === Number(query.severity)) &&
          (query.need === undefined || has[query.need](incident)) &&
          matches(
            query.search,
            incident.title,
            incident.kind,
            incident.description,
            incident.done,
            incident.lessons,
          ),
      ),
      INCIDENT_PAGE_SIZE,
      query.page,
    );
    return {
      today,
      settings,
      incidents: shown.shown.map((incident) =>
        toRow(
          incident,
          owners(incident.owner_id),
          told.get(incident.id) ?? 0,
          openTasks(incident.id),
        ),
      ),
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
      figures: {
        open: incidents.filter(isOpen).length,
        closed: incidents.filter((incident) => !isOpen(incident)).length,
        serious: incidents.filter(has.serious).length,
        noOwner: incidents.filter(has.no_owner).length,
        noLessons: incidents.filter(has.no_lessons).length,
        year: within.length,
        yearBefore: incidents.filter(({ happened_on: on }) => on > twoYearsAgo && on <= yearAgo)
          .length,
        daysToClose:
          closedLately.length === 0
            ? null
            : Math.round(
                closedLately.reduce(
                  (sum, incident) =>
                    sum + daysBetween(incident.reported_on, incident.closed_on ?? today),
                  0,
                ) / closedLately.length,
              ),
      },
      months: Array.from({ length: INCIDENT_MONTHS }, (_unused, index) => {
        const month = addMonths(thisMonth, index - INCIDENT_MONTHS + 1).slice(0, 7);
        const then = incidents.filter((incident) => incident.happened_on.startsWith(month));
        return {
          month,
          count: then.length,
          serious: then.filter((incident) => incident.severity >= SERIOUS_FROM).length,
        };
      }),
      kinds: [...kinds]
        .map(([kind, count]) => ({ kind, count }))
        .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind, LANGUAGE)),
      allKinds: [...new Set(incidents.map((incident) => incident.kind))].sort((a, b) =>
        a.localeCompare(b, LANGUAGE),
      ),
    };
  }

  async function readIncident(tx: Tx, incidentId: string): Promise<Incident> {
    const incident = await findIncident(tx, incidentId);
    const [settings, today, notices, links, owner, risk] = await Promise.all([
      readSettings(tx),
      todayFor(deps, tx),
      noticesOf(tx, incidentId),
      taskLinks(tx, incidentId),
      ownerNames(deps, tx, [incident.owner_id]),
      incident.risk_id === null
        ? undefined
        : governanceDb(tx)
            .selectFrom('governance.risk')
            .select(['id', 'title'])
            .where('id', '=', incident.risk_id)
            .executeTakeFirst(),
    ]);
    const openTasks = await openTaskCounts(deps, tx, links);
    return {
      ...toRow(incident, owner(incident.owner_id), notices.length, openTasks(incidentId)),
      settings,
      today,
      updatedAt: incident.updated_at.toISOString(),
      description: incident.description,
      done: incident.done,
      lessons: incident.lessons,
      risk: risk === undefined ? null : { id: risk.id, name: risk.title },
      notices: notices.map((notice) => ({
        id: notice.id,
        told: notice.told,
        toldOn: notice.told_on,
        reference: notice.reference,
      })),
    };
  }

  async function getIncident({ tx, context, input }: Args<IncidentParams>): Promise<Incident> {
    const incident = await readIncident(tx, input.params.incidentId);
    await context.audit.read({ action: 'governance.incident.viewed', entityId: incident.id });
    return incident;
  }

  async function check(tx: Tx, body: IncidentInput, before?: IncidentRecord): Promise<void> {
    const today = await todayFor(deps, tx);
    if (body.happenedOn > today) throw field('happenedOn', governanceMessages.happenedOn);
    if (body.reportedOn > today) throw field('reportedOn', governanceMessages.reportedOn);
    await checkNamed(deps, tx, field, body, before);
    if (body.riskId !== null && body.riskId !== before?.risk_id) {
      const risk = await governanceDb(tx)
        .selectFrom('governance.risk')
        .select('id')
        .where('id', '=', body.riskId)
        .executeTakeFirst();
      if (risk === undefined) throw field('riskId', governanceMessages.incidentRisk);
    }
  }

  async function createIncident({
    tx,
    context,
    input,
  }: Args<{ body: IncidentInput }>): Promise<Incident> {
    const actor = context.membership.id;
    await check(tx, input.body);
    const values = written(input.body);
    const { id } = await governanceDb(tx)
      .insertInto('governance.incident')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...values,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.incident.recorded',
      entityId: id,
      changes: changesBetween('governance.incident', {}, values, UNKEPT),
    });
    return readIncident(tx, id);
  }

  async function updateIncident({
    tx,
    context,
    input,
  }: Args<IncidentParams & { body: IncidentInput }>): Promise<Incident> {
    const { incidentId } = input.params;
    const found = await openIncident(tx, incidentId);
    await check(tx, input.body, found);
    const values = written(input.body);
    const changes = changesBetween('governance.incident', { ...found }, values, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await governanceDb(tx)
        .updateTable('governance.incident')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', incidentId)
        .execute();
      await context.audit.record({
        action: 'governance.incident.changed',
        entityId: incidentId,
        changes,
      });
    }
    return readIncident(tx, incidentId);
  }

  async function closeIncident({ tx, context, input }: Args<IncidentParams>): Promise<Incident> {
    const { incidentId } = input.params;
    const found = await openIncident(tx, incidentId);
    if (found.done === '') throw deps.refuse(409, governanceRefusals.incidentUnfinished);
    const today = await todayFor(deps, tx);
    await governanceDb(tx)
      .updateTable('governance.incident')
      .set({ closed_on: today, updated_by: context.membership.id })
      .where('id', '=', incidentId)
      .execute();
    await context.audit.record({
      action: 'governance.incident.closed',
      entityId: incidentId,
      changes: { 'governance.incident.closed_on': { before: null, after: today } },
    });
    return readIncident(tx, incidentId);
  }

  async function reopenIncident({ tx, context, input }: Args<IncidentParams>): Promise<Incident> {
    const { incidentId } = input.params;
    const found = await findIncident(tx, incidentId, true);
    if (found.closed_on === null) throw deps.refuse(409, governanceRefusals.incidentOpen);
    await governanceDb(tx)
      .updateTable('governance.incident')
      .set({ closed_on: null, updated_by: context.membership.id })
      .where('id', '=', incidentId)
      .execute();
    await context.audit.record({
      action: 'governance.incident.reopened',
      entityId: incidentId,
      changes: { 'governance.incident.closed_on': { before: found.closed_on, after: null } },
    });
    return readIncident(tx, incidentId);
  }

  async function addIncidentNotice({
    tx,
    context,
    input,
  }: Args<IncidentParams & { body: IncidentNoticeInput }>): Promise<Incident> {
    const { incidentId } = input.params;
    const { told, toldOn, reference } = input.body;
    const found = await openIncident(tx, incidentId);
    if (toldOn > (await todayFor(deps, tx)) || toldOn < found.happened_on) {
      throw field('toldOn', governanceMessages.toldOn);
    }
    await governanceDb(tx)
      .insertInto('governance.incident_notice')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        incident_id: incidentId,
        told,
        told_on: toldOn,
        reference,
        created_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'governance.incident.notice_added',
      entityId: incidentId,
      changes: { 'governance.incident_notice.told_on': { after: toldOn } },
    });
    return readIncident(tx, incidentId);
  }

  async function removeIncidentNotice({
    tx,
    context,
    input,
  }: Args<{ params: { incidentId: string; noticeId: string } }>): Promise<Incident> {
    const { incidentId, noticeId } = input.params;
    await openIncident(tx, incidentId);
    const removed = await governanceDb(tx)
      .deleteFrom('governance.incident_notice')
      .where('id', '=', noticeId)
      .where('incident_id', '=', incidentId)
      .returning('id')
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'governance.incident.notice_removed',
      entityId: incidentId,
    });
    return readIncident(tx, incidentId);
  }

  return {
    listIncidents,
    getIncident,
    createIncident,
    updateIncident,
    closeIncident,
    reopenIncident,
    addIncidentNotice,
    removeIncidentNotice,
    /** For a replay: the incident as it reads now, with no read event of its own. */
    replayIncident: (tx: Tx, incidentId: string) => readIncident(tx, incidentId),
  };
}
