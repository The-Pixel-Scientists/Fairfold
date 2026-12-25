// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The gaps staff note on the map (ADR 0086). Noting one keeps the figures of
// the day beside it, worked out here and never taken from the request, so its
// page can say what has moved since. What a gap is about never changes. The
// tool only ever counts: what to do about a gap is for people.

import {
  atlasMessages,
  type Gap,
  type GapInput,
  type GapList,
  type GapNote,
  type GapNoteInput,
  type GapsQuery,
  type GapSummary,
  type GapUpdate,
  type MapQuery,
  type RegionCode,
} from '../contracts/index.ts';
import {
  atlasDb,
  blank,
  changesBetween,
  fieldProblem,
  iso,
  isoOrNull,
  num,
  type Args,
  type AtlasDependencies,
  type Tx,
} from './context.ts';
import { addUp, ownFacts } from './own.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { firstDayOf, lastDayOf, named, others, totalOf, viewOf, yearOf } from './view.ts';

export function gapHandlers(deps: AtlasDependencies) {
  const problem = fieldProblem(deps);

  const figuresOf = async (tx: Tx, query: MapQuery, start?: number) => {
    const view = await viewOf(tx, deps, query, start);
    const { grants, amountMinor } = await totalOf(others(tx, view), view.currency);
    const own = addUp(await ownFacts(tx, deps, view));
    return { figures: { grants, amountMinor, ...own }, currency: view.currency };
  };

  const rows = (tx: Tx) =>
    atlasDb(tx)
      .selectFrom('atlas.gap as g')
      .innerJoin('atlas.gap_stage as s', 's.id', 'g.stage_id')
      .leftJoin('atlas.theme as t', 't.id', 'g.theme_id')
      .select((eb) => [
        'g.id',
        'g.title',
        'g.region_code',
        'g.theme_id',
        't.name as theme',
        'g.stage_id',
        's.name as stage',
        's.closes',
        'g.owner_id',
        eb.cast<string | null>('g.review_on', 'text').as('review_on'),
        'g.closed_at',
        'g.created_at',
      ]);
  type Row = Awaited<ReturnType<ReturnType<typeof rows>['execute']>>[number];

  const summaryOf =
    (today: string, names: ReadonlyMap<string, string | null>) =>
    (row: Row): GapSummary => ({
      id: row.id,
      title: row.title,
      place: row.region_code,
      theme: row.theme_id === null ? null : { id: row.theme_id, name: row.theme ?? '' },
      stage: { id: row.stage_id, name: row.stage, closes: row.closes },
      owner:
        row.owner_id === null ? null : { id: row.owner_id, name: names.get(row.owner_id) ?? null },
      reviewOn: row.review_on,
      reviewDue: row.closed_at === null && row.review_on !== null && row.review_on <= today,
      notedAt: iso(row.created_at),
    });

  const readNotes = async (tx: Tx, gapId: string, noteId?: string): Promise<GapNote[]> => {
    let query = atlasDb(tx)
      .selectFrom('atlas.gap_note')
      .select(['id', 'body', 'created_by', 'created_at'])
      .where('gap_id', '=', gapId)
      .orderBy('created_at', 'desc')
      .orderBy('id');
    if (noteId !== undefined) query = query.where('id', '=', noteId);
    const notes = await query.execute();
    const names = await deps.members(tx, [...new Set(notes.map((note) => note.created_by))]);
    return notes.map((note) => ({
      id: note.id,
      body: note.body,
      by: names.get(note.created_by) ?? null,
      at: iso(note.created_at),
    }));
  };

  const readNote = async (tx: Tx, gapId: string, noteId: string): Promise<GapNote> => {
    const [note] = await readNotes(tx, gapId, noteId);
    if (note === undefined) throw deps.notFound();
    return note;
  };

  const readGap = async (tx: Tx, gapId: string): Promise<Gap> => {
    const row = await rows(tx)
      .select((eb) => [
        'g.why',
        'g.updated_at',
        'g.created_by',
        'g.currency',
        eb.cast<string>('g.first_year_on', 'text').as('first_year_on'),
        eb.cast<string>('g.last_year_on', 'text').as('last_year_on'),
        'g.grants_then',
        'g.amount_then_minor',
        'g.own_grants_then',
        'g.own_amount_then_minor',
      ])
      .where('g.id', '=', gapId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const today = await deps.today(tx);
    // Its years stay the ones it was noted in, wherever the workspace starts a year now.
    const yearStart = Number(row.first_year_on.slice(5, 7));
    const names = await deps.members(
      tx,
      [row.created_by, row.owner_id].filter((id) => id !== null),
    );
    const about = {
      ...(row.region_code === null ? {} : { place: row.region_code as RegionCode }),
      ...(row.theme_id === null ? {} : { theme: row.theme_id }),
    };
    const [from, to] = [yearOf(row.first_year_on, yearStart), yearOf(row.last_year_on, yearStart)];
    const now = await figuresOf(tx, { ...about, from, to }, yearStart);
    const thisYear = yearOf(today, yearStart);
    const since =
      thisYear > to
        ? await figuresOf(tx, { ...about, from: to + 1, to: thisYear }, yearStart)
        : null;
    const comparable = now.currency === row.currency;
    return {
      ...summaryOf(today, names)(row),
      why: row.why,
      notedBy: names.get(row.created_by) ?? null,
      currency: row.currency,
      from: named(from, yearStart),
      to: named(to, yearStart),
      then: {
        grants: row.grants_then,
        amountMinor: num(row.amount_then_minor),
        ownGrants: row.own_grants_then,
        ownAmountMinor: num(row.own_amount_then_minor),
      },
      now: comparable ? now.figures : null,
      since:
        since === null || !comparable
          ? null
          : {
              from: named(to + 1, yearStart),
              to: named(thisYear, yearStart),
              ...since.figures,
            },
      updatedAt: iso(row.updated_at),
      closedAt: isoOrNull(row.closed_at),
      notes: await readNotes(tx, gapId),
    };
  };

  const checkOwner = async (tx: Tx, ownerId: string | null, before: string | null = null) => {
    if (ownerId === null || ownerId === before) return;
    if (!(await deps.gapOwners(tx)).includes(ownerId)) {
      throw problem('ownerId', atlasMessages.gapOwner);
    }
  };

  return {
    readGap,
    readNote,

    listGaps: async ({ tx, context, input }: Args<{ query: GapsQuery }>): Promise<GapList> => {
      const { state = 'open', stage, cursor } = input.query;
      const offset = decodeCursor(cursor);
      if (offset === null) throw deps.notFound();
      const today = await deps.today(tx);
      let query = rows(tx).where('g.closed_at', state === 'closed' ? 'is not' : 'is', null);
      if (state === 'due') {
        query = query.where((eb) => eb('g.review_on', '<=', eb.cast<Date>(eb.val(today), 'date')));
      }
      if (state === 'mine') query = query.where('g.owner_id', '=', context.membership.id);
      if (stage !== undefined) query = query.where('g.stage_id', '=', stage);
      const found = await query
        .orderBy('g.review_on', (order) => order.asc().nullsLast())
        .orderBy('g.created_at', 'desc')
        .orderBy('g.id')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const owners = found.map((row) => row.owner_id).filter((id) => id !== null);
      const names = await deps.members(tx, [...new Set(owners)]);
      const { items, nextCursor } = toPage(found.map(summaryOf(today, names)), offset);
      return { gaps: items, nextCursor };
    },

    getGap: ({ tx, input }: Args<{ params: { gapId: string } }>) => readGap(tx, input.params.gapId),

    noteGap: async ({ tx, context, input }: Args<{ body: GapInput }>): Promise<Gap> => {
      const { title, why, place, themeId, from, to, ownerId, reviewOn } = input.body;
      if (themeId !== null) {
        const theme = await atlasDb(tx)
          .selectFrom('atlas.theme')
          .select('id')
          .where('id', '=', themeId)
          .where('archived_at', 'is', null)
          .executeTakeFirst();
        if (theme === undefined) throw problem('themeId', atlasMessages.gapTheme);
      }
      await checkOwner(tx, ownerId);
      const stage = await atlasDb(tx)
        .selectFrom('atlas.gap_stage')
        .select('id')
        .where('archived_at', 'is', null)
        .where('closes', '=', false)
        .orderBy('position')
        .orderBy('name')
        .executeTakeFirst();
      if (stage === undefined) throw deps.refuse(409, atlasMessages.stageLast);
      const { yearStart } = await deps.books(tx);
      const { figures, currency } = await figuresOf(tx, {
        from,
        to,
        ...(place === null ? {} : { place }),
        ...(themeId === null ? {} : { theme: themeId }),
      });
      const { id } = await atlasDb(tx)
        .insertInto('atlas.gap')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          title,
          why: blank(why),
          region_code: place,
          theme_id: themeId,
          stage_id: stage.id,
          owner_id: ownerId,
          review_on: reviewOn,
          first_year_on: firstDayOf(from, yearStart),
          last_year_on: lastDayOf(to, yearStart),
          currency,
          grants_then: figures.grants,
          amount_then_minor: String(figures.amountMinor),
          own_grants_then: figures.ownGrants,
          own_amount_then_minor: String(figures.ownAmountMinor),
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'atlas.gap.noted',
        entityId: id,
        changes: {
          'atlas.gap.region_code': { after: place },
          'atlas.gap.theme_id': { after: themeId },
          'atlas.gap.grants_then': { after: figures.grants },
        },
      });
      return readGap(tx, id);
    },

    updateGap: async ({
      tx,
      context,
      input,
    }: Args<{ params: { gapId: string }; body: GapUpdate }>): Promise<Gap> => {
      const { gapId } = input.params;
      const { title, why, stageId, ownerId, reviewOn } = input.body;
      const before = await rows(tx)
        .select('g.why')
        .where('g.id', '=', gapId)
        .forUpdate('g')
        .executeTakeFirst();
      if (before === undefined) throw deps.notFound();
      await checkOwner(tx, ownerId, before.owner_id);
      const stage = await atlasDb(tx)
        .selectFrom('atlas.gap_stage')
        .select(['id', 'closes', 'archived_at'])
        .where('id', '=', stageId)
        .executeTakeFirst();
      if (stage === undefined || (stage.archived_at !== null && stageId !== before.stage_id)) {
        throw problem('stageId', atlasMessages.gapStage);
      }
      const after = {
        title,
        why: blank(why),
        stage_id: stageId,
        owner_id: ownerId,
        review_on: reviewOn,
      };
      const changes = changesBetween('atlas.gap', { ...before }, after, [
        'stage_id',
        'owner_id',
        'review_on',
      ]);
      if (Object.keys(changes).length > 0) {
        await atlasDb(tx)
          .updateTable('atlas.gap')
          .set((eb) => ({
            ...after,
            closed_at: stage.closes ? eb.fn.coalesce('closed_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', gapId)
          .execute();
        await context.audit.record({ action: 'atlas.gap.changed', entityId: gapId, changes });
      }
      return readGap(tx, gapId);
    },

    addGapNote: async ({
      tx,
      context,
      input,
    }: Args<{ params: { gapId: string }; body: GapNoteInput }>): Promise<GapNote> => {
      const { gapId } = input.params;
      if ((await rows(tx).where('g.id', '=', gapId).executeTakeFirst()) === undefined) {
        throw deps.notFound();
      }
      const { id } = await atlasDb(tx)
        .insertInto('atlas.gap_note')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          gap_id: gapId,
          body: input.body.body,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({ action: 'atlas.gap.note_added', entityId: gapId });
      return readNote(tx, gapId, id);
    },

    listGapOwners: async ({ tx }: Pick<Args<unknown>, 'tx'>) => {
      const ids = await deps.gapOwners(tx);
      const names = await deps.members(tx, ids);
      const members = ids.map((id) => ({ id, name: names.get(id) ?? null }));
      return { members: members.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')) };
    },
  };
}
