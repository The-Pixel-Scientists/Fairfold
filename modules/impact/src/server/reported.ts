// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures grantees report against their indicators, and staff's review of
// them. A grantee reaches only its own grant with a released award, through
// grants (ADR 0016), and reports only for the indicators its programme has
// a target for. Evidence is uploaded with the figure: the file service
// scans it and the database links it (ADR 0030). Staff accept a figure,
// which records it as a result from the grantee's report, or send it back
// with a question. The audit events hold the figure and name the other
// fields changed, never a note or a question.

import { fileTypes, fileRefusalMessages, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import type { FileView } from '@pixel-scientists/domain/files';

import {
  FIGURES_PAGE_SIZE,
  impactMessages,
  impactRefusals,
  MAX_FIGURE_EVIDENCE,
  type ApplicantFigures,
  type FigureQuestion,
  type GrantFigures,
  type GrantFiguresQuery,
  type ReportableIndicator,
  type ReportedFigure,
  type ReportedFigureInput,
  type ReportedFigureList,
  type ReportedFigureQuery,
  type ReportedFigureUpdate,
  type ReportedState,
} from '../contracts/index.ts';
import {
  figure,
  impactDb,
  iso,
  measureOf,
  type Args,
  type ImpactDb,
  type ImpactDependencies,
  type Tx,
} from './context.ts';
import { readFrameworkRow, writeChecks } from './read.ts';
import { decodeCursor, encodeCursor } from './results.ts';

export interface Grant {
  readonly params: { readonly applicationId: string };
}
export interface OwnFigure {
  readonly params: { readonly applicationId: string; readonly figureId: string };
}
export interface OwnEvidence {
  readonly params: {
    readonly applicationId: string;
    readonly figureId: string;
    readonly fileId: string;
  };
}
export interface StaffFigure {
  readonly params: { readonly figureId: string };
}
export interface StaffEvidence {
  readonly params: { readonly figureId: string; readonly fileId: string };
}

/** The most figures staff's list holds; the latest come first. */
export const MAX_LISTED_FIGURES = 500;

/** Figures with their dates as text, so no time zone touches them. */
const selectFigures = (db: ImpactDb) =>
  db
    .selectFrom('impact.reported_figure as f')
    .select((eb) => [
      'f.id',
      'f.framework_id',
      'f.indicator_id',
      'f.application_id',
      'f.programme_id',
      'f.report_id',
      eb.cast<string>('f.period_start', 'text').as('period_start'),
      eb.cast<string>('f.period_end', 'text').as('period_end'),
      'f.value',
      'f.note',
      'f.state',
      'f.question',
      'f.result_id',
      'f.created_at',
      'f.updated_at',
    ]);

type FigureRow = Awaited<ReturnType<ReturnType<typeof selectFigures>['executeTakeFirstOrThrow']>>;

const toFigure = (
  row: FigureRow,
  evidence: readonly FileView[],
  reports: ReadonlyMap<string, string>,
): ReportedFigure => ({
  id: row.id,
  frameworkId: row.framework_id,
  indicatorId: row.indicator_id,
  applicationId: row.application_id,
  programmeId: row.programme_id,
  reportId: row.report_id,
  report: row.report_id === null ? null : (reports.get(row.report_id) ?? null),
  periodStart: row.period_start,
  periodEnd: row.period_end,
  value: figure(row.value),
  note: row.note,
  state: row.state as ReportedState,
  question: row.question,
  resultId: row.result_id,
  evidence: [...evidence],
  reportedAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** Each figure's evidence files, oldest first. */
async function evidenceOf(
  db: ImpactDb,
  figureIds: readonly string[],
): Promise<ReadonlyMap<string, FileView[]>> {
  const files = new Map<string, FileView[]>();
  if (figureIds.length === 0) return files;
  const rows = await db
    .selectFrom('impact.reported_figure_evidence as e')
    .innerJoin('app.file as file', 'file.id', 'e.file_id')
    .select([
      'e.figure_id',
      'file.id',
      'file.name',
      'file.content_type',
      'file.size_bytes',
      'file.created_at',
    ])
    .where('e.figure_id', 'in', figureIds)
    .orderBy('e.created_at')
    .orderBy('e.id')
    .execute();
  for (const row of rows) {
    const type = fileTypes.find((candidate) => candidate === row.content_type);
    if (type === undefined) continue;
    const list = files.get(row.figure_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      type,
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
    });
    files.set(row.figure_id, list);
  }
  return files;
}

interface Period {
  readonly periodStart: string;
  readonly periodEnd: string;
}

/** Whether two periods share a day. */
const overlaps = (one: Period, other: Period): boolean =>
  one.periodStart <= other.periodEnd && other.periodStart <= one.periodEnd;

/** The grants' figures that count or may come to. One whose result staff have removed does not. */
async function countedFor(tx: Tx, applicationIds: readonly string[]) {
  if (applicationIds.length === 0) return [];
  const rows = await selectFigures(impactDb(tx))
    .where('f.application_id', 'in', applicationIds)
    .where((eb) => eb.or([eb('f.state', '<>', 'accepted'), eb('f.result_id', 'is not', null)]))
    .orderBy('f.period_start')
    .orderBy('f.created_at')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    applicationId: row.application_id,
    indicatorId: row.indicator_id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    value: figure(row.value),
    accepted: row.state === 'accepted',
  }));
}

export function reportedHandlers(deps: ImpactDependencies) {
  const checks = writeChecks(deps);

  /** What the progress reports these figures came from are called. */
  const reportsOf = (tx: Tx, rows: readonly { report_id: string | null }[]) =>
    deps.reportTitles(tx, [
      ...new Set(rows.flatMap((row) => (row.report_id === null ? [] : [row.report_id]))),
    ]);

  /** The caller's own funded grant, or no record at all. */
  async function grantOf(
    tx: Tx,
    userId: string,
    applicationId: string,
    lock = false,
  ): Promise<{ id: string; programmeId: string; closed: boolean; startsOn: string | null }> {
    const grant = await deps.ownGrant(tx, userId, applicationId, lock);
    if (grant === null) throw deps.notFound();
    return grant;
  }

  /** The grant, which must still take reports. */
  async function openGrant(tx: Tx, userId: string, applicationId: string) {
    const grant = await grantOf(tx, userId, applicationId, true);
    if (grant.closed) throw deps.refuse(409, impactRefusals.grantClosed);
    return grant;
  }

  /** The indicators the programme has a target for, in frameworks that are not archived. */
  async function reportable(tx: Tx, programmeId: string): Promise<ReportableIndicator[]> {
    const rows = await impactDb(tx)
      .selectFrom('impact.target as t')
      .innerJoin('impact.indicator as i', 'i.id', 't.indicator_id')
      .innerJoin('impact.outcome as o', 'o.id', 'i.outcome_id')
      .innerJoin('impact.framework as fw', 'fw.id', 't.framework_id')
      .select((eb) => [
        't.framework_id',
        'i.id',
        'i.name',
        'i.unit',
        'i.unit_label',
        'i.currency',
        'o.name as outcome',
        eb.cast<string>('t.period_start', 'text').as('period_start'),
        eb.cast<string>('t.period_end', 'text').as('period_end'),
        't.target',
      ])
      .where('t.programme_id', '=', programmeId)
      .where('fw.archived_at', 'is', null)
      .orderBy('fw.name')
      .orderBy('o.position')
      .orderBy('i.position')
      .orderBy('t.period_start')
      .execute();
    const indicators = new Map<string, ReportableIndicator>();
    for (const row of rows) {
      const indicator = indicators.get(row.id) ?? {
        frameworkId: row.framework_id,
        id: row.id,
        name: row.name,
        outcome: row.outcome,
        ...measureOf(row),
        targets: [],
      };
      indicator.targets.push({
        periodStart: row.period_start,
        periodEnd: row.period_end,
        value: figure(row.target),
      });
      indicators.set(row.id, indicator);
    }
    return [...indicators.values()];
  }

  /**
   * With the indicators a progress report asked for that the programme has no
   * target for, so each figure given shows under its name. They have no
   * targets, and take no figure outside a report.
   */
  async function withReported(
    tx: Tx,
    offered: ReportableIndicator[],
    rows: readonly { indicator_id: string }[],
  ): Promise<ReportableIndicator[]> {
    const listed = new Set(offered.map(({ id }) => id));
    const missing = [...new Set(rows.map((row) => row.indicator_id))].filter(
      (id) => !listed.has(id),
    );
    if (missing.length === 0) return offered;
    const found = await impactDb(tx)
      .selectFrom('impact.indicator as i')
      .innerJoin('impact.outcome as o', 'o.id', 'i.outcome_id')
      .select([
        'i.framework_id',
        'i.id',
        'i.name',
        'i.unit',
        'i.unit_label',
        'i.currency',
        'o.name as outcome',
      ])
      .where('i.id', 'in', missing)
      .orderBy('i.name')
      .execute();
    return [
      ...offered,
      ...found.map((row) => ({
        frameworkId: row.framework_id,
        id: row.id,
        name: row.name,
        outcome: row.outcome,
        ...measureOf(row),
        targets: [],
      })),
    ];
  }

  async function readFigure(tx: Tx, figureId: string): Promise<ReportedFigure> {
    const db = impactDb(tx);
    const row = await selectFigures(db).where('f.id', '=', figureId).executeTakeFirstOrThrow();
    const evidence = await evidenceOf(db, [row.id]);
    return toFigure(row, evidence.get(row.id) ?? [], await reportsOf(tx, [row]));
  }

  /** One of the grant's figures, locked, or no record at all. */
  async function ownFigure(tx: Tx, applicationId: string, figureId: string) {
    const row = await selectFigures(impactDb(tx))
      .where('f.id', '=', figureId)
      .where('f.application_id', '=', applicationId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** One of the grant's figures that may still change. */
  async function changeableFigure(tx: Tx, applicationId: string, figureId: string) {
    const row = await ownFigure(tx, applicationId, figureId);
    if (row.state === 'accepted') throw deps.refuse(409, impactRefusals.figureAccepted);
    await checks.openFramework(tx, row.framework_id);
    return row;
  }

  async function getApplicantFigures({
    tx,
    context,
    input,
  }: Args<Grant>): Promise<ApplicantFigures> {
    const grant = await grantOf(tx, context.session.userId, input.params.applicationId);
    const db = impactDb(tx);
    const rows = await selectFigures(db)
      .where('f.application_id', '=', grant.id)
      .orderBy('f.period_end', 'desc')
      .orderBy('f.created_at', 'desc')
      .execute();
    const evidence = await evidenceOf(
      db,
      rows.map((row) => row.id),
    );
    const reports = await reportsOf(tx, rows);
    return {
      indicators: await withReported(tx, await reportable(tx, grant.programmeId), rows),
      figures: rows.map((row) => toFigure(row, evidence.get(row.id) ?? [], reports)),
      closed: grant.closed,
    };
  }

  async function reportFigure({
    tx,
    context,
    input,
  }: Args<Grant & { body: ReportedFigureInput }>): Promise<ReportedFigure> {
    const grant = await openGrant(tx, context.session.userId, input.params.applicationId);
    const { frameworkId, indicatorId, periodStart, periodEnd, value, note } = input.body;
    const offered = await reportable(tx, grant.programmeId);
    if (!offered.some((item) => item.frameworkId === frameworkId && item.id === indicatorId)) {
      throw checks.field('indicatorId', impactMessages.reportedIndicator);
    }
    await checks.openFramework(tx, frameworkId);
    // A result is what happened, so the period it is for has to be over.
    if (periodEnd > (await deps.today(tx))) {
      throw checks.field('periodEnd', impactMessages.periodOver);
    }
    if (grant.startsOn !== null && periodStart < grant.startsOn) {
      throw checks.field('periodStart', impactMessages.beforeGrant);
    }
    const held = await countedFor(tx, [grant.id]);
    if (held.some((one) => one.indicatorId === indicatorId && overlaps(one, input.body))) {
      throw checks.field('periodStart', impactMessages.reportedAlready);
    }
    checks.checkFigures(await checks.indicatorUnit(tx, frameworkId, indicatorId), [value]);
    const actor = context.membership.id;
    const { id } = await impactDb(tx)
      .insertInto('impact.reported_figure')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        framework_id: frameworkId,
        indicator_id: indicatorId,
        application_id: grant.id,
        programme_id: grant.programmeId,
        period_start: periodStart,
        period_end: periodEnd,
        value,
        note,
        reported_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'impact.figure.reported',
      entityId: id,
      changes: {
        'impact.reported_figure.indicator_id': { after: indicatorId },
        'impact.reported_figure.application_id': { after: grant.id },
        'impact.reported_figure.period_start': { after: periodStart },
        'impact.reported_figure.period_end': { after: periodEnd },
        'impact.reported_figure.value': { after: value },
      },
    });
    return readFigure(tx, id);
  }

  /**
   * When a figure on the caller's own grant last changed, held for the save
   * (ADR 0089). Anybody else's reads as missing, as it does to the save.
   */
  async function figureChanged(
    tx: Tx,
    userId: string,
    applicationId: string,
    figureId: string,
  ): Promise<Date | null> {
    const grant = await deps.ownGrant(tx, userId, applicationId, true);
    if (grant === null) return null;
    const row = await impactDb(tx)
      .selectFrom('impact.reported_figure')
      .select('updated_at')
      .where('id', '=', figureId)
      .where('application_id', '=', grant.id)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  }

  async function changeFigure({
    tx,
    context,
    input,
  }: Args<OwnFigure & { body: ReportedFigureUpdate }>): Promise<ReportedFigure> {
    const { applicationId, figureId } = input.params;
    const { value, note } = input.body;
    await openGrant(tx, context.session.userId, applicationId);
    const row = await changeableFigure(tx, applicationId, figureId);
    checks.checkFigures(await checks.indicatorUnit(tx, row.framework_id, row.indicator_id), [
      value,
    ]);
    await impactDb(tx)
      .updateTable('impact.reported_figure')
      .set({ value, note, state: 'submitted', reviewed_by: null, reviewed_at: null })
      .where('id', '=', figureId)
      .execute();
    await context.audit.record({
      action: 'impact.figure.changed',
      entityId: figureId,
      changes: {
        ...(figure(row.value) === value
          ? {}
          : { 'impact.reported_figure.value': { before: figure(row.value), after: value } }),
        ...(row.note === note ? {} : { 'impact.reported_figure.note': {} }),
        ...(row.state === 'submitted'
          ? {}
          : { 'impact.reported_figure.state': { before: row.state, after: 'submitted' } }),
      },
      ...(row.note === note ? {} : { earlier: { 'impact.reported_figure.note': row.note } }),
    });
    return readFigure(tx, figureId);
  }

  async function withdrawFigure({ tx, context, input }: Args<OwnFigure>): Promise<undefined> {
    const { applicationId, figureId } = input.params;
    await grantOf(tx, context.session.userId, applicationId, true);
    await changeableFigure(tx, applicationId, figureId);
    await impactDb(tx).deleteFrom('impact.reported_figure').where('id', '=', figureId).execute();
    await context.audit.record({ action: 'impact.figure.withdrawn', entityId: figureId });
    return undefined;
  }

  async function addFigureEvidence({
    tx,
    context,
    input,
  }: Args<OwnFigure & { body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const { applicationId, figureId } = input.params;
    const db = impactDb(tx);
    const roomFor = async () => {
      const row = await changeableFigure(tx, applicationId, figureId);
      const held = (await evidenceOf(db, [figureId])).get(figureId)?.length ?? 0;
      if (held >= MAX_FIGURE_EVIDENCE) throw deps.refuse(409, impactRefusals.evidenceFull);
      return row;
    };
    await openGrant(tx, context.session.userId, applicationId);
    await roomFor();

    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }

    const row = await roomFor();
    await db
      .insertInto('impact.reported_figure_evidence')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        framework_id: row.framework_id,
        figure_id: figureId,
        file_id: stored.file.id,
        added_by: context.membership.id,
      }))
      .execute();
    await context.audit.record({
      action: 'impact.figure.evidence_added',
      entityId: figureId,
      changes: { 'impact.reported_figure_evidence.file_id': { after: stored.file.id } },
    });
    return stored.file;
  }

  async function removeFigureEvidence({
    tx,
    context,
    input,
  }: Args<OwnEvidence>): Promise<undefined> {
    const { applicationId, figureId, fileId } = input.params;
    await openGrant(tx, context.session.userId, applicationId);
    await changeableFigure(tx, applicationId, figureId);
    const removed = await impactDb(tx)
      .deleteFrom('impact.reported_figure_evidence')
      .where('figure_id', '=', figureId)
      .where('file_id', '=', fileId)
      .executeTakeFirst();
    if (removed.numDeletedRows === 0n) throw deps.notFound();
    await context.audit.record({
      action: 'impact.figure.evidence_removed',
      entityId: figureId,
      changes: { 'impact.reported_figure_evidence.file_id': { before: fileId } },
    });
    return undefined;
  }

  /** Whether the file is evidence for the figure. */
  const isEvidence = async (tx: Tx, figureId: string, fileId: string): Promise<boolean> =>
    (await impactDb(tx)
      .selectFrom('impact.reported_figure_evidence')
      .select('id')
      .where('figure_id', '=', figureId)
      .where('file_id', '=', fileId)
      .executeTakeFirst()) !== undefined;

  async function downloadFigureEvidence({ tx, context, input }: Args<OwnEvidence>) {
    const { applicationId, figureId, fileId } = input.params;
    await grantOf(tx, context.session.userId, applicationId);
    const owned = await selectFigures(impactDb(tx))
      .where('f.id', '=', figureId)
      .where('f.application_id', '=', applicationId)
      .executeTakeFirst();
    if (owned === undefined || !(await isEvidence(tx, figureId, fileId))) throw deps.notFound();
    return context.files.send(fileId, { audit: false });
  }

  async function listReportedFigures({
    tx,
    input,
  }: Args<{ query: ReportedFigureQuery }>): Promise<ReportedFigureList> {
    const { frameworkId, state, cursor } = input.query;
    if ((await readFrameworkRow(tx, frameworkId)) === undefined) throw deps.notFound();
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (after === null) throw deps.refuse(400, impactRefusals.page);
    const db = impactDb(tx);
    let query = selectFigures(db).where('f.framework_id', '=', frameworkId);
    if (state === 'open') query = query.where('f.state', 'in', ['submitted', 'queried']);
    else if (state !== undefined) query = query.where('f.state', '=', state);
    if (after !== undefined) {
      query = query.where((eb) =>
        eb.or([
          eb(eb.cast<string>('f.period_end', 'text'), '<', after.periodEnd),
          eb.and([
            eb(eb.cast<string>('f.period_end', 'text'), '=', after.periodEnd),
            eb('f.id', '<', after.id),
          ]),
        ]),
      );
    }
    const [rows, states] = await Promise.all([
      query
        .orderBy('f.period_end', 'desc')
        .orderBy('f.id', 'desc')
        .limit(FIGURES_PAGE_SIZE + 1)
        .execute(),
      db
        .selectFrom('impact.reported_figure')
        .select(['state', (eb) => eb.fn.countAll<string>().as('count')])
        .where('framework_id', '=', frameworkId)
        .groupBy('state')
        .execute(),
    ]);
    const page = rows.slice(0, FIGURES_PAGE_SIZE);
    const last = page.at(-1);
    const evidence = await evidenceOf(
      db,
      page.map((row) => row.id),
    );
    const reports = await reportsOf(tx, page);
    const applicationIds = [...new Set(page.map((row) => row.application_id))];
    const grants = await deps.grantLabels(tx, applicationIds);
    const counted = await countedFor(tx, applicationIds);
    const overlapping = (row: FigureRow) =>
      row.state === 'accepted'
        ? []
        : counted
            .filter(
              (one) =>
                one.id !== row.id &&
                one.applicationId === row.application_id &&
                one.indicatorId === row.indicator_id &&
                overlaps(one, { periodStart: row.period_start, periodEnd: row.period_end }),
            )
            .map(({ periodStart, periodEnd, value, accepted }) => ({
              periodStart,
              periodEnd,
              value,
              accepted,
            }));
    const count = (of: ReportedState) => Number(states.find((row) => row.state === of)?.count ?? 0);
    return {
      figures: page.map((row) => ({
        ...toFigure(row, evidence.get(row.id) ?? [], reports),
        grant: grants.get(row.application_id) ?? '',
        overlaps: overlapping(row),
      })),
      counts: {
        submitted: count('submitted'),
        queried: count('queried'),
        accepted: count('accepted'),
      },
      nextCursor:
        rows.length > FIGURES_PAGE_SIZE && last !== undefined
          ? encodeCursor(last.period_end, last.id)
          : null,
    };
  }

  /** One grant's figures across every framework, each with its framework and indicator named (#275). */
  async function listGrantFigures({
    tx,
    input,
  }: Args<{ query: GrantFiguresQuery }>): Promise<GrantFigures> {
    const db = impactDb(tx);
    const rows = await selectFigures(db)
      .where('f.application_id', '=', input.query.applicationId)
      .orderBy('f.period_end', 'desc')
      .orderBy('f.created_at', 'desc')
      .limit(MAX_LISTED_FIGURES)
      .execute();
    if (rows.length === 0) return { figures: [] };
    const frameworkIds = [...new Set(rows.map((row) => row.framework_id))];
    const frameworks = new Map(
      (
        await db
          .selectFrom('impact.framework')
          .select(['id', 'name'])
          .where('id', 'in', frameworkIds)
          .execute()
      ).map((row) => [row.id, row.name]),
    );
    const indicators = new Map(
      (
        await db
          .selectFrom('impact.indicator')
          .select(['framework_id', 'id', 'name', 'unit', 'unit_label', 'currency'])
          .where('framework_id', 'in', frameworkIds)
          .execute()
      ).map((row) => [`${row.framework_id}:${row.id}`, row]),
    );
    const evidence = await evidenceOf(
      db,
      rows.map((row) => row.id),
    );
    const reports = await reportsOf(tx, rows);
    return {
      figures: rows.map((row) => {
        const { evidence: files, ...shown } = toFigure(row, evidence.get(row.id) ?? [], reports);
        const indicator = indicators.get(`${row.framework_id}:${row.indicator_id}`);
        return {
          ...shown,
          evidenceCount: files.length,
          framework: { id: row.framework_id, name: frameworks.get(row.framework_id) ?? '' },
          indicator: {
            name: indicator?.name ?? '',
            ...measureOf(indicator ?? { unit: 'number', unit_label: '', currency: null }),
          },
        };
      }),
    };
  }

  /** A figure staff may still review, locked. */
  async function waitingFigure(tx: Tx, figureId: string) {
    const row = await selectFigures(impactDb(tx))
      .where('f.id', '=', figureId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.state === 'accepted') throw deps.refuse(409, impactRefusals.figureAccepted);
    await checks.openFramework(tx, row.framework_id);
    return row;
  }

  async function acceptFigure({ tx, context, input }: Args<StaffFigure>): Promise<ReportedFigure> {
    const { figureId } = input.params;
    const row = await waitingFigure(tx, figureId);
    const actor = context.membership.id;
    const db = impactDb(tx);
    const { id: resultId } = await db
      .insertInto('impact.result')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        framework_id: row.framework_id,
        indicator_id: row.indicator_id,
        programme_id: row.programme_id,
        application_id: row.application_id,
        report_id: row.report_id,
        source: 'monitoring_report',
        period_start: row.period_start,
        period_end: row.period_end,
        value: row.value,
        note: row.note,
        recorded_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('impact.reported_figure')
      .set((eb) => ({
        state: 'accepted',
        result_id: resultId,
        reviewed_by: actor,
        reviewed_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', figureId)
      .execute();
    await context.audit.record({
      action: 'impact.result.recorded',
      entityId: resultId,
      changes: {
        'impact.result.indicator_id': { after: row.indicator_id },
        'impact.result.programme_id': { after: row.programme_id },
        'impact.result.application_id': { after: row.application_id },
        ...(row.report_id === null ? {} : { 'impact.result.report_id': { after: row.report_id } }),
        'impact.result.period_start': { after: row.period_start },
        'impact.result.period_end': { after: row.period_end },
        'impact.result.value': { after: figure(row.value) },
      },
    });
    await context.audit.record({
      action: 'impact.figure.accepted',
      entityId: figureId,
      changes: {
        'impact.reported_figure.state': { before: row.state, after: 'accepted' },
        'impact.reported_figure.result_id': { after: resultId },
      },
    });
    return readFigure(tx, figureId);
  }

  async function queryFigure({
    tx,
    context,
    input,
  }: Args<StaffFigure & { body: FigureQuestion }>): Promise<ReportedFigure> {
    const { figureId } = input.params;
    const row = await waitingFigure(tx, figureId);
    await impactDb(tx)
      .updateTable('impact.reported_figure')
      .set((eb) => ({
        state: 'queried',
        question: input.body.question,
        reviewed_by: context.membership.id,
        reviewed_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', figureId)
      .execute();
    await context.audit.record({
      action: 'impact.figure.queried',
      entityId: figureId,
      changes: {
        'impact.reported_figure.state': { before: row.state, after: 'queried' },
        'impact.reported_figure.question': {},
      },
    });
    return readFigure(tx, figureId);
  }

  async function downloadReportedEvidence({ tx, context, input }: Args<StaffEvidence>) {
    const { figureId, fileId } = input.params;
    if (!(await isEvidence(tx, figureId, fileId))) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  /** The figure a replayed report made, for the idempotency store. */
  const replayFigure = (tx: Tx, figureId: string): Promise<ReportedFigure> =>
    readFigure(tx, figureId);

  /** The file a replayed upload added, if it is still the figure's evidence. */
  const replayFigureEvidence = async (
    tx: Tx,
    figureId: string,
    fileId: string,
  ): Promise<FileView | undefined> =>
    (await evidenceOf(impactDb(tx), [figureId])).get(figureId)?.find((file) => file.id === fileId);

  return {
    getApplicantFigures,
    reportFigure,
    changeFigure,
    figureChanged,
    withdrawFigure,
    addFigureEvidence,
    removeFigureEvidence,
    downloadFigureEvidence,
    listReportedFigures,
    listGrantFigures,
    acceptFigure,
    queryFigure,
    downloadReportedEvidence,
    replayFigure,
    replayFigureEvidence,
  };
}
