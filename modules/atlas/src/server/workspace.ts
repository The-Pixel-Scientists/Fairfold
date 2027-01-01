// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a workspace sets up (ADR 0086): its settings, its themes, the stages
// a gap moves through, where a place belongs that the lookup could not put
// anywhere, and the views its members save. Themes and stages start as the
// usual ones and are the workspace's own from then on. Nothing in use is
// deleted: it is archived.

import {
  atlasMessages,
  leftOutReasons,
  type AtlasSettings,
  type LeftOutReason,
  type LoadFailure,
  type PlaceChoice,
  type RegionCode,
  type SavedView,
  type SavedViewInput,
  type SettingsInput,
  type SourceList,
  type Stage,
  type StageInput,
  type StageUpdate,
  type Theme,
  type ThemeInput,
  type ThemeUpdate,
  type Unplaced,
  type UnplacedList,
} from '../contracts/index.ts';
import {
  atlasDb,
  blank,
  changesBetween,
  fieldProblem,
  iso,
  isoOrNull,
  NEVER,
  num,
  takenBy,
  type Args,
  type AtlasContext,
  type AtlasDependencies,
  type Tx,
} from './context.ts';
import { usualStages, usualThemes } from './defaults.ts';
import { decodeCursor, PAGE_SIZE, toPage } from './page.ts';
import { ownUnplaced } from './own.ts';
import { openGrants, readSettings } from './view.ts';

const MOST_VIEWS = 50;

/** When staff last said where the place the body names belongs (ADR 0089). */
export async function placeChange(
  tx: Tx,
  _params: Readonly<Record<string, string>>,
  body: unknown,
): Promise<Date> {
  const row = await atlasDb(tx)
    .selectFrom('atlas.place_choice')
    .select('updated_at')
    .where('place_key', '=', (body as PlaceChoice).key)
    .forUpdate()
    .executeTakeFirst();
  return row?.updated_at ?? NEVER;
}

/** Whether somebody has set the tool up: the first settings row is that mark. */
export async function isSetUp(tx: Tx): Promise<boolean> {
  const { theme, stage } = await atlasDb(tx)
    .selectNoFrom((eb) => [
      eb.exists(eb.selectFrom('atlas.theme').select('id')).as('theme'),
      eb.exists(eb.selectFrom('atlas.gap_stage').select('id')).as('stage'),
    ])
    .executeTakeFirstOrThrow();
  return Boolean(theme) && Boolean(stage);
}

export function workspaceHandlers(deps: AtlasDependencies) {
  const problem = fieldProblem(deps);

  const readTheme = async (tx: Tx, themeId: string): Promise<Theme> => {
    const [theme] = await themes(tx, themeId);
    if (theme === undefined) throw deps.notFound();
    return theme;
  };

  async function themes(tx: Tx, only?: string): Promise<Theme[]> {
    let query = atlasDb(tx)
      .selectFrom('atlas.theme')
      .select(['id', 'name', 'description', 'words', 'archived_at', 'updated_at'])
      .orderBy('position')
      .orderBy('name');
    if (only !== undefined) query = query.where('id', '=', only);
    const found: Theme[] = [];
    for (const row of await query.execute()) {
      const { grants } = await openGrants(tx)
        .select((eb) => eb.fn.countAll<string>().as('grants'))
        .where((eb) => eb('g.words', '@@', eb.fn<string>('atlas.theme_query', [eb.val(row.words)])))
        .executeTakeFirstOrThrow();
      found.push({
        id: row.id,
        name: row.name,
        description: row.description,
        words: row.words,
        archived: row.archived_at !== null,
        updatedAt: iso(row.updated_at),
        grants: num(grants),
      });
    }
    return found;
  }

  async function stages(tx: Tx, only?: string): Promise<Stage[]> {
    let query = atlasDb(tx)
      .selectFrom('atlas.gap_stage as s')
      .select((eb) => [
        's.id',
        's.name',
        's.closes',
        's.archived_at',
        's.updated_at',
        eb
          .selectFrom('atlas.gap as g')
          .select((inner) => inner.fn.countAll<string>().as('gaps'))
          .whereRef('g.stage_id', '=', 's.id')
          .as('gaps'),
      ])
      .orderBy('s.position')
      .orderBy('s.name');
    if (only !== undefined) query = query.where('s.id', '=', only);
    return (await query.execute()).map((row) => ({
      id: row.id,
      name: row.name,
      closes: row.closes,
      archived: row.archived_at !== null,
      updatedAt: iso(row.updated_at),
      gaps: num(row.gaps),
    }));
  }

  const readStage = async (tx: Tx, stageId: string): Promise<Stage> => {
    const [stage] = await stages(tx, stageId);
    if (stage === undefined) throw deps.notFound();
    return stage;
  };

  const nextPosition = async (tx: Tx, table: 'atlas.theme' | 'atlas.gap_stage') => {
    const { last } = await atlasDb(tx)
      .selectFrom(table)
      .select((eb) => eb.fn.max('position').as('last'))
      .executeTakeFirstOrThrow();
    return Math.min(num(last) + 1, 999);
  };

  const readSettingsView = async (tx: Tx): Promise<AtlasSettings> => {
    const { updatedAt, years, fewGrants, sizeEdges, ownFunder } = await readSettings(tx);
    const { currency } = await deps.books(tx);
    return { updatedAt, years, fewGrants, sizeEdges, ownFunder, currency };
  };

  const saveSettings = async (
    tx: Tx,
    context: AtlasContext,
    input: SettingsInput,
  ): Promise<void> => {
    const values = {
      years: input.years,
      few_grants: input.fewGrants,
      size_edges: input.sizeEdges.map(String),
      own_funder_id: input.ownFunderId,
      updated_by: context.membership.id,
    };
    const before = await readSettings(tx);
    const { id } =
      before.id === null
        ? await atlasDb(tx)
            .insertInto('atlas.setting')
            .values((eb) => ({
              ...values,
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              created_by: context.membership.id,
            }))
            // Two people can press Set up at once. The second waits, then saves over the first.
            .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await atlasDb(tx)
            .updateTable('atlas.setting')
            .set(values)
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    const changes = changesBetween(
      'atlas.setting',
      {
        years: before.years,
        few_grants: before.fewGrants,
        size_edges: before.sizeEdges,
        own_funder_id: before.ownFunder?.id ?? null,
      },
      {
        years: input.years,
        few_grants: input.fewGrants,
        size_edges: input.sizeEdges,
        own_funder_id: input.ownFunderId,
      },
      ['years', 'few_grants', 'own_funder_id'],
    );
    if (before.id === null || Object.keys(changes).length > 0) {
      await context.audit.record({ action: 'atlas.setting.changed', entityId: id, changes });
    }
  };

  const insertTheme = (tx: Tx, membershipId: string, theme: ThemeInput, position: number) =>
    atlasDb(tx)
      .insertInto('atlas.theme')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name: theme.name,
        description: blank(theme.description),
        words: theme.words,
        position,
        created_by: membershipId,
        updated_by: membershipId,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();

  const insertStage = (tx: Tx, membershipId: string, stage: StageInput, position: number) =>
    atlasDb(tx)
      .insertInto('atlas.gap_stage')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name: stage.name,
        closes: stage.closes,
        position,
        created_by: membershipId,
        updated_by: membershipId,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();

  /** Runs a save, turning a name already taken into a problem with the name field. */
  const naming = async <T>(message: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const taken = takenBy(error);
      if (taken === 'theme_name' || taken === 'gap_stage_name' || taken === 'saved_view_name') {
        throw deps.refuse(409, message, [{ field: 'body.name', message }]);
      }
      throw error;
    }
  };

  const readUnplaced = async (tx: Tx, key: string): Promise<Unplaced | null> => {
    const row = await unplaced(tx).where('g.place_key', '=', key).executeTakeFirst();
    if (row !== undefined) return unplacedOf(row);
    const own = await ownUnplaced(tx, deps);
    return own?.places.find((place) => place.key === key) ?? null;
  };

  const unplaced = (tx: Tx) =>
    openGrants(tx)
      .where('g.place_key', 'is not', null)
      .select((eb) => [
        'g.place_key',
        'c.region_code',
        'c.updated_at',
        eb.fn.max('g.place_name').as('name'),
        eb.fn.countAll<string>().as('grants'),
      ])
      .groupBy(['g.place_key', 'c.region_code', 'c.updated_at']);

  const unplacedOf = (row: {
    place_key: string | null;
    region_code: string | null;
    updated_at: Date | null;
    name: string | null;
    grants: string;
  }): Unplaced => ({
    key: row.place_key ?? '',
    name: row.name ?? row.place_key ?? '',
    grants: num(row.grants),
    place: row.region_code,
    updatedAt: iso(row.updated_at ?? NEVER),
  });

  const views = async (
    tx: Tx,
    { id: membershipId, permissions }: AtlasContext['membership'],
    only?: string,
  ): Promise<SavedView[]> => {
    let query = atlasDb(tx)
      .selectFrom('atlas.saved_view')
      .select(['id', 'name', 'filters', 'shared', 'created_by'])
      .where((eb) => eb.or([eb('shared', '=', true), eb('created_by', '=', membershipId)]))
      .orderBy('name');
    if (only !== undefined) query = query.where('id', '=', only);
    const rows = await query.execute();
    const names = await deps.members(tx, [...new Set(rows.map((row) => row.created_by))]);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      filters: row.filters as SavedView['filters'],
      shared: row.shared,
      isMine: row.created_by === membershipId,
      // A shared view outlives whoever saved it, so whoever keeps the settings can clear it away.
      canRemove:
        row.created_by === membershipId || (row.shared && permissions.has('atlas.settings.manage')),
      by: names.get(row.created_by) ?? null,
    }));
  };

  const readView = async (
    tx: Tx,
    membership: AtlasContext['membership'],
    viewId: string,
  ): Promise<SavedView> => {
    const [view] = await views(tx, membership, viewId);
    if (view === undefined) throw deps.notFound();
    return view;
  };

  return {
    readTheme,
    readStage,
    readView,

    /** Writes the usual themes and stages where there are none. A second time changes nothing. */
    startUp: async (tx: Tx, context: AtlasContext): Promise<void> => {
      if (await isSetUp(tx)) return;
      // Saved as they stand, so that a second person setting up waits for the first.
      const settings = await readSettings(tx);
      await saveSettings(tx, context, {
        years: settings.years,
        fewGrants: settings.fewGrants,
        sizeEdges: settings.sizeEdges,
        ownFunderId: settings.ownFunder?.id ?? null,
      });
      if ((await themes(tx)).length === 0) {
        for (const [position, theme] of usualThemes.entries()) {
          const { id } = await insertTheme(tx, context.membership.id, theme, position);
          await context.audit.record({ action: 'atlas.theme.added', entityId: id });
        }
      }
      if ((await stages(tx)).length === 0) {
        for (const [position, stage] of usualStages.entries()) {
          const { id } = await insertStage(tx, context.membership.id, stage, position);
          await context.audit.record({ action: 'atlas.gap_stage.added', entityId: id });
        }
      }
    },

    getSettings: ({ tx }: Pick<Args<unknown>, 'tx'>) => readSettingsView(tx),
    updateSettings: async ({
      tx,
      context,
      input,
    }: Args<{ body: SettingsInput }>): Promise<AtlasSettings> => {
      const { ownFunderId } = input.body;
      if (ownFunderId !== null) {
        const funder = await atlasDb(tx)
          .selectFrom('atlas.open_funder')
          .select('id')
          .where('id', '=', ownFunderId)
          .executeTakeFirst();
        if (funder === undefined) throw problem('ownFunderId', atlasMessages.funder);
      }
      await saveSettings(tx, context, input.body);
      return readSettingsView(tx);
    },

    listThemes: async ({ tx }: Pick<Args<unknown>, 'tx'>) => ({ themes: await themes(tx) }),
    addTheme: async ({ tx, context, input }: Args<{ body: ThemeInput }>): Promise<Theme> => {
      const { id } = await naming(atlasMessages.themeTaken, async () =>
        insertTheme(tx, context.membership.id, input.body, await nextPosition(tx, 'atlas.theme')),
      );
      await context.audit.record({ action: 'atlas.theme.added', entityId: id });
      return readTheme(tx, id);
    },
    updateTheme: async ({
      tx,
      context,
      input,
    }: Args<{ params: { themeId: string }; body: ThemeUpdate }>): Promise<Theme> => {
      const { themeId } = input.params;
      const { archived, name, words, description } = input.body;
      const before = await readTheme(tx, themeId);
      await naming(atlasMessages.themeTaken, () =>
        atlasDb(tx)
          .updateTable('atlas.theme')
          .set((eb) => ({
            name,
            words,
            description: blank(description),
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', themeId)
          .execute(),
      );
      const changes = changesBetween(
        'atlas.theme',
        {
          name: before.name,
          description: before.description,
          words: before.words.join('\n'),
          archived_at: before.archived,
        },
        { name, description: blank(description), words: words.join('\n'), archived_at: archived },
        ['name', 'description', 'words'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({ action: 'atlas.theme.changed', entityId: themeId, changes });
      }
      return readTheme(tx, themeId);
    },

    listStages: async ({ tx }: Pick<Args<unknown>, 'tx'>) => ({ stages: await stages(tx) }),
    addStage: async ({ tx, context, input }: Args<{ body: StageInput }>): Promise<Stage> => {
      const { id } = await naming(atlasMessages.stageTaken, async () =>
        insertStage(
          tx,
          context.membership.id,
          input.body,
          await nextPosition(tx, 'atlas.gap_stage'),
        ),
      );
      await context.audit.record({ action: 'atlas.gap_stage.added', entityId: id });
      return readStage(tx, id);
    },
    updateStage: async ({
      tx,
      context,
      input,
    }: Args<{ params: { stageId: string }; body: StageUpdate }>): Promise<Stage> => {
      const { stageId } = input.params;
      const { name, closes, archived } = input.body;
      const before = await readStage(tx, stageId);
      // Whether a stage closes a gap cannot turn over under gaps already in it.
      if (before.gaps > 0 && closes !== before.closes) {
        throw deps.refuse(409, atlasMessages.stageInUse);
      }
      const left = (await stages(tx)).filter((stage) => stage.id !== stageId && !stage.archived);
      if (!archived) left.push({ ...before, closes });
      if (!left.some((stage) => stage.closes) || left.every((stage) => stage.closes)) {
        throw deps.refuse(409, atlasMessages.stageLast);
      }
      await naming(atlasMessages.stageTaken, () =>
        atlasDb(tx)
          .updateTable('atlas.gap_stage')
          .set((eb) => ({
            name,
            closes,
            archived_at: archived ? eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])) : null,
            updated_by: context.membership.id,
          }))
          .where('id', '=', stageId)
          .execute(),
      );
      const changes = changesBetween(
        'atlas.gap_stage',
        { name: before.name, closes: before.closes, archived_at: before.archived },
        { name, closes, archived_at: archived },
        ['name', 'closes'],
      );
      if (Object.keys(changes).length > 0) {
        await context.audit.record({
          action: 'atlas.gap_stage.changed',
          entityId: stageId,
          changes,
        });
      }
      return readStage(tx, stageId);
    },

    listSources: async ({ tx }: Pick<Args<unknown>, 'tx'>): Promise<SourceList> => {
      const sources = await atlasDb(tx)
        .selectFrom('atlas.source as s')
        .leftJoin('atlas.source_load as l', 'l.id', 's.current_load_id')
        .select((eb) => [
          's.id',
          's.title',
          's.credit',
          's.licence',
          's.licence_url',
          eb.cast<string | null>('s.since', 'text').as('since'),
          's.last_checked_at',
          's.last_failure',
          'l.finished_at',
          'l.grants',
          'l.left_out',
        ])
        .where('s.withdrawn_at', 'is', null)
        .orderBy('s.position')
        .execute();
      const loads = await atlasDb(tx)
        .selectFrom('atlas.source_load')
        .select(['source_id', 'finished_at', 'grants'])
        .where('finished_at', 'is not', null)
        .orderBy('finished_at', 'desc')
        .limit(200)
        .execute();
      const licences = await openGrants(tx)
        .select((eb) => ['g.licence', 'g.licence_url', eb.fn.countAll<string>().as('grants')])
        .where('g.licence', 'is not', null)
        .groupBy(['g.licence', 'g.licence_url'])
        .orderBy('grants', 'desc')
        .limit(50)
        .execute();
      return {
        sources: sources.map((row) => {
          const leftOut = (row.left_out ?? {}) as Partial<Record<LeftOutReason, number>>;
          return {
            id: row.id,
            title: row.title,
            credit: row.credit,
            licence: row.licence,
            licenceUrl: row.licence_url,
            since: row.since,
            loadedAt: isoOrNull(row.finished_at),
            lastCheckedAt: isoOrNull(row.last_checked_at),
            lastFailure: row.last_failure as LoadFailure | null,
            grants: row.grants ?? 0,
            leftOut: leftOutReasons
              .map((reason) => ({ reason, grants: leftOut[reason] ?? 0 }))
              .filter(({ grants }) => grants > 0),
            loads: loads
              .filter((load) => load.source_id === row.id)
              .slice(0, 5)
              .map((load) => ({
                finishedAt: iso(load.finished_at ?? new Date(0)),
                grants: load.grants,
              })),
          };
        }),
        licences: licences.map((row) => ({
          licence: row.licence ?? '',
          licenceUrl: row.licence_url,
          grants: num(row.grants),
        })),
      };
    },

    listUnplaced: async ({
      tx,
      input,
    }: Args<{ query: { cursor?: string | undefined } }>): Promise<UnplacedList> => {
      const offset = decodeCursor(input.query.cursor);
      if (offset === null) throw deps.notFound();
      const rows = await unplaced(tx)
        .orderBy('grants', 'desc')
        .orderBy('g.place_key')
        .offset(offset)
        .limit(PAGE_SIZE + 1)
        .execute();
      const { silent } = await openGrants(tx)
        .select((eb) => eb.fn.countAll<string>().as('silent'))
        .where('g.region_code', 'is', null)
        .where('g.place_key', 'is', null)
        .executeTakeFirstOrThrow();
      const { items, nextCursor } = toPage(rows.map(unplacedOf), offset);
      const own = offset === 0 ? await ownUnplaced(tx, deps) : null;
      return { places: items, nextCursor, silent: num(silent), own };
    },
    choosePlace: async ({ tx, context, input }: Args<{ body: PlaceChoice }>): Promise<Unplaced> => {
      const { key, place } = input.body;
      const before = await readUnplaced(tx, key);
      if (before === null) throw deps.notFound();
      if (before.place === place) return before;
      const choice = atlasDb(tx);
      if (place === null) {
        const { id } = await choice
          .deleteFrom('atlas.place_choice')
          .where('place_key', '=', key)
          .returning('id')
          .executeTakeFirstOrThrow();
        await context.audit.record({
          action: 'atlas.place_choice.removed',
          entityId: id,
          changes: { 'atlas.place_choice.region_code': { before: before.place, after: null } },
        });
      } else {
        const values = {
          region_code: place satisfies RegionCode,
          place_name: before.name,
          updated_by: context.membership.id,
        };
        const { id } = await choice
          .insertInto('atlas.place_choice')
          .values((eb) => ({
            ...values,
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            place_key: key,
            created_by: context.membership.id,
          }))
          .onConflict((conflict) =>
            conflict.columns(['tenant_id', 'place_key']).doUpdateSet(values),
          )
          .returning('id')
          .executeTakeFirstOrThrow();
        await context.audit.record({
          action: 'atlas.place_choice.made',
          entityId: id,
          changes: { 'atlas.place_choice.region_code': { before: before.place, after: place } },
        });
      }
      return (await readUnplaced(tx, key)) ?? { ...before, place };
    },

    listSavedViews: async ({ tx, context }: Pick<Args<unknown>, 'tx' | 'context'>) => ({
      views: await views(tx, context.membership),
    }),
    saveView: async ({
      tx,
      context,
      input,
    }: Args<{ body: SavedViewInput }>): Promise<SavedView> => {
      const { name, filters, shared } = input.body;
      const mine = (await views(tx, context.membership)).filter(({ isMine }) => isMine);
      if (mine.length >= MOST_VIEWS) throw deps.refuse(409, atlasMessages.viewsFull);
      const { id } = await naming(atlasMessages.viewTaken, () =>
        atlasDb(tx)
          .insertInto('atlas.saved_view')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            name,
            filters: JSON.stringify(filters),
            shared,
            created_by: context.membership.id,
          }))
          .returning('id')
          .executeTakeFirstOrThrow(),
      );
      await context.audit.record({ action: 'atlas.saved_view.added', entityId: id });
      return readView(tx, context.membership, id);
    },
    removeView: async ({
      tx,
      context,
      input,
    }: Args<{ params: { viewId: string } }>): Promise<undefined> => {
      const { viewId } = input.params;
      if (!(await readView(tx, context.membership, viewId)).canRemove) throw deps.notFound();
      const removed = await atlasDb(tx)
        .deleteFrom('atlas.saved_view')
        .where('id', '=', viewId)
        .returning('id')
        .executeTakeFirst();
      if (removed === undefined) throw deps.notFound();
      await context.audit.record({ action: 'atlas.saved_view.removed', entityId: removed.id });
      return undefined;
    },
  };
}
