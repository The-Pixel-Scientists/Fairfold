// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Help given to grantees beside their money. A record names a grantee from
// the shared record, and may name one of its grants and a project; the
// grants come from the grant tool, which answers for them. What was said
// stays out of the audit log.

import { holdsWords, searchPattern } from '@pixel-scientists/domain/platform';
import {
  dcaMessages,
  dcaRefusals,
  SUPPORT_PAGE_SIZE,
  type GranteeGrants,
  type Support,
  type SupportInput,
  type SupportList,
} from '../contracts/index.ts';
import {
  changesBetween,
  dcaDb,
  fieldProblem,
  iso,
  onlyChanged,
  refusing,
  type Args,
  type DcaDependencies,
  type Tx,
} from './context.ts';
import { staffOf } from './projects.ts';
import { mayUse, readSettings, wordOf } from './settings.ts';

export interface SupportListQuery {
  readonly q: string;
  readonly kind: string;
  readonly grantee?: string | undefined;
  readonly grant?: string | undefined;
  readonly project?: string | undefined;
  readonly page: number;
}

export interface SupportParams {
  readonly params: { readonly supportId: string };
}

/** In words, so an audit event names the field and never its value. */
const UNKEPT = ['note'];

const values = (body: SupportInput) => ({
  grantee_party_id: body.granteeId,
  grant_id: body.grantId,
  project_id: body.projectId,
  kind_key: body.kindKey,
  given_on: body.givenOn,
  minutes: body.minutes,
  given_by: body.givenById,
  note: body.note,
});

export function supportHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, dcaRefusals);

  const rowsOf = (tx: Tx) =>
    dcaDb(tx)
      .selectFrom('dca.support as s')
      .leftJoin('dca.project as j', 'j.id', 's.project_id')
      .select((eb) => [
        's.id',
        's.grantee_party_id',
        's.grant_id',
        's.project_id',
        'j.name as project_name',
        's.kind_key',
        eb.cast<string>('s.given_on', 'text').as('given_on'),
        's.minutes',
        's.given_by',
        's.note',
        's.updated_at',
      ]);

  type Row = Awaited<ReturnType<ReturnType<typeof rowsOf>['execute']>>[number];

  async function described(tx: Tx, rows: readonly Row[]): Promise<Support[]> {
    const settings = await readSettings(tx);
    const names = await deps.partyNames(
      tx,
      rows.map((row) => row.grantee_party_id),
    );
    const staff = await deps.memberNames(
      tx,
      rows.map((row) => row.given_by),
    );
    const grants = rows.some((row) => row.grant_id !== null)
      ? new Map((await deps.awards(tx)).map((award) => [award.id, award.title]))
      : new Map<string, string>();
    return rows.map((row) => {
      const title = row.grant_id === null ? undefined : grants.get(row.grant_id);
      return {
        id: row.id,
        grantee: { id: row.grantee_party_id, name: names.get(row.grantee_party_id) ?? '' },
        grant: row.grant_id === null || title === undefined ? null : { id: row.grant_id, title },
        project:
          row.project_id === null ? null : { id: row.project_id, name: row.project_name ?? '' },
        kind: wordOf(settings, 'supportKinds', row.kind_key),
        givenOn: row.given_on,
        minutes: row.minutes,
        givenBy: staffOf(staff, row.given_by),
        note: row.note,
        updatedAt: iso(row.updated_at),
      };
    });
  }

  async function readSupport(tx: Tx, supportId: string): Promise<Support> {
    const [found] = await described(tx, await rowsOf(tx).where('s.id', '=', supportId).execute());
    if (found === undefined) throw deps.notFound();
    return found;
  }

  /** The grantees whose name holds what someone searched for. */
  async function named(tx: Tx, q: string): Promise<string[]> {
    const ids = await dcaDb(tx)
      .selectFrom('dca.support')
      .select('grantee_party_id')
      .distinct()
      .execute();
    const names = await deps.partyNames(
      tx,
      ids.map((row) => row.grantee_party_id),
    );
    return [...names].flatMap(([id, name]) => (holdsWords(q, name) ? [id] : []));
  }

  async function listSupport({
    tx,
    input,
  }: Args<{ query: SupportListQuery }>): Promise<SupportList> {
    const { q, kind, grantee, grant, project, page } = input.query;
    let query = dcaDb(tx).selectFrom('dca.support as s');
    if (kind !== '') query = query.where('s.kind_key', '=', kind);
    if (grantee !== undefined) query = query.where('s.grantee_party_id', '=', grantee);
    if (grant !== undefined) query = query.where('s.grant_id', '=', grant);
    if (project !== undefined) query = query.where('s.project_id', '=', project);
    if (q !== '') {
      const words = searchPattern(q);
      const who = await named(tx, q);
      query = query.where((eb) =>
        eb.or([
          eb('s.note', '~*', words),
          ...(who.length === 0 ? [] : [eb('s.grantee_party_id', 'in', who)]),
        ]),
      );
    }
    const totals = await query
      .select((eb) => [
        eb.fn.countAll<string>().as('count'),
        eb.fn.coalesce(eb.fn.sum<string>('s.minutes'), eb.val('0')).as('minutes'),
        eb.fn.count<string>('s.grantee_party_id').distinct().as('grantees'),
      ])
      .executeTakeFirstOrThrow();
    const total = Number(totals.count);
    const shown = Math.min(page, Math.max(1, Math.ceil(total / SUPPORT_PAGE_SIZE)));
    const ids = await query
      .select('s.id')
      .orderBy('s.given_on', 'desc')
      .orderBy('s.id')
      .limit(SUPPORT_PAGE_SIZE)
      .offset((shown - 1) * SUPPORT_PAGE_SIZE)
      .execute();
    const rows =
      ids.length === 0
        ? []
        : await rowsOf(tx)
            .where(
              's.id',
              'in',
              ids.map((row) => row.id),
            )
            .orderBy('s.given_on', 'desc')
            .orderBy('s.id')
            .execute();
    return {
      support: await described(tx, rows),
      total,
      page: shown,
      pageSize: SUPPORT_PAGE_SIZE,
      minutes: Number(totals.minutes),
      grantees: Number(totals.grantees),
    };
  }

  async function check(
    tx: Tx,
    body: SupportInput,
    had: ReturnType<typeof values> | null,
  ): Promise<void> {
    if (!mayUse(await readSettings(tx), 'supportKinds', body.kindKey, had?.kind_key)) {
      throw field('kindKey', dcaMessages.supportKind);
    }
    if (body.givenOn > (await deps.today(tx))) throw field('givenOn', dcaMessages.supportDate);
    if (!(await deps.partyNames(tx, [body.granteeId])).has(body.granteeId)) {
      throw field('granteeId', dcaMessages.grantee);
    }
    const kept = had?.grant_id === body.grantId && had.grantee_party_id === body.granteeId;
    if (body.grantId !== null && !kept) {
      const own = await deps.awards(tx, body.granteeId);
      if (!own.some((award) => award.id === body.grantId)) {
        throw field('grantId', dcaMessages.grant);
      }
    }
    if (body.projectId !== null && body.projectId !== had?.project_id) {
      const project = await dcaDb(tx)
        .selectFrom('dca.project')
        .select('id')
        .where('id', '=', body.projectId)
        .executeTakeFirst();
      if (project === undefined) throw field('projectId', dcaMessages.project);
    }
    if (body.givenById !== had?.given_by && !(await deps.staff(tx)).includes(body.givenById)) {
      throw field('givenById', dcaMessages.member);
    }
  }

  async function recordSupport({
    tx,
    context,
    input: { body },
  }: Args<{ body: SupportInput }>): Promise<Support> {
    await check(tx, body, null);
    const row = values(body);
    const { id } = await dcaDb(tx)
      .insertInto('dca.support')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        ...row,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'dca.support.recorded',
      entityId: id,
      changes: changesBetween('dca.support', {}, row, UNKEPT),
    });
    return readSupport(tx, id);
  }

  async function locked(tx: Tx, supportId: string) {
    const row = await dcaDb(tx)
      .selectFrom('dca.support')
      .select((eb) => [
        'grantee_party_id',
        'grant_id',
        'project_id',
        'kind_key',
        eb.cast<string>('given_on', 'text').as('given_on'),
        'minutes',
        'given_by',
        'note',
      ])
      .where('id', '=', supportId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function updateSupport({
    tx,
    context,
    input: { params, body },
  }: Args<SupportParams & { body: SupportInput }>): Promise<Support> {
    const { supportId } = params;
    const before = await locked(tx, supportId);
    await check(tx, body, before);
    const after = values(body);
    const changes = changesBetween('dca.support', before, after, UNKEPT);
    if (Object.keys(changes).length > 0) {
      await refused(() =>
        dcaDb(tx)
          .updateTable('dca.support')
          .set({ ...onlyChanged(before, after), updated_by: context.membership.id })
          .where('id', '=', supportId)
          .execute(),
      );
      await context.audit.record({
        action: 'dca.support.changed',
        entityId: supportId,
        changes,
        ...(before.note === after.note ? {} : { earlier: { 'dca.support.note': before.note } }),
      });
    }
    return readSupport(tx, supportId);
  }

  async function removeSupport({ tx, context, input }: Args<SupportParams>): Promise<undefined> {
    const { supportId } = input.params;
    const before = await locked(tx, supportId);
    // Recorded first, because the record names who it is about.
    await context.audit.record({
      action: 'dca.support.removed',
      entityId: supportId,
      changes: {
        'dca.support.kind_key': { before: before.kind_key },
        'dca.support.given_on': { before: before.given_on },
      },
    });
    await dcaDb(tx).deleteFrom('dca.support').where('id', '=', supportId).execute();
    return undefined;
  }

  async function listGranteeGrants({
    tx,
    input,
  }: Args<{ params: { granteeId: string } }>): Promise<GranteeGrants> {
    const { granteeId } = input.params;
    if (!(await deps.partyNames(tx, [granteeId])).has(granteeId)) throw deps.notFound();
    const grants = await deps.awards(tx, granteeId);
    return { grants: grants.map(({ id, title }) => ({ id, title })) };
  }

  return {
    listSupport,
    recordSupport,
    updateSupport,
    removeSupport,
    listGranteeGrants,
    /** For the platform: what a repeated request to record the same help answers with. */
    readSupport,
  };
}
