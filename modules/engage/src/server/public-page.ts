// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers behind the public page's own screen (#400, ADR 0071): its
// words, what it shows, the awards it lists, and the ones staff keep off it
// with a reason. Publishing is its own step, so saving a change to a page
// nobody can see yet shows nothing to anyone. Audit events are the page's,
// and name an award by its id; the reason for holding one back stays in its
// row, because it can be confidential.

import type {
  HoldBack,
  PageAwardPage,
  PageAwardQuery,
  PageSettings,
  PublicPage,
} from '../contracts/index.ts';
import { AWARDS_PER_PAGE, engageRefusals } from '../contracts/index.ts';
import {
  engageDb,
  iso,
  type Args,
  type AwardParams,
  type EngageDependencies,
  type Tx,
} from './context.ts';
import { countLiveStories } from './live.ts';

/** What a page that nobody has saved starts from. Not published, and no awards to people. */
const DEFAULTS: PageSettings = {
  heading: 'What we fund',
  introduction: '',
  showStories: true,
  showAwards: true,
  showAmounts: true,
  includeIndividuals: false,
  awardsFrom: null,
};

/** Each setting's column. */
const COLUMNS = {
  heading: 'heading',
  introduction: 'introduction',
  showStories: 'show_stories',
  showAwards: 'show_awards',
  showAmounts: 'show_amounts',
  includeIndividuals: 'include_individuals',
  awardsFrom: 'awards_from',
} as const satisfies Record<keyof PageSettings, string>;

const fields = Object.keys(COLUMNS) as (keyof PageSettings)[];

/** A cursor is only ever where the next page starts. */
const cursorOf = (skip: number): string => `from-${String(skip)}`;

export function publicPageHandlers(deps: EngageDependencies) {
  async function readRow(tx: Tx) {
    const row = await engageDb(tx)
      .selectFrom('engage.public_page')
      .select((eb) => [
        'id',
        'heading',
        'introduction',
        'show_stories',
        'show_awards',
        'show_amounts',
        'include_individuals',
        eb.cast<string | null>('awards_from', 'text').as('awards_from'),
        'published',
        'updated_at',
      ])
      .executeTakeFirst();
    if (row === undefined) return null;
    const settings: PageSettings = {
      heading: row.heading,
      introduction: row.introduction,
      showStories: row.show_stories,
      showAwards: row.show_awards,
      showAmounts: row.show_amounts,
      includeIndividuals: row.include_individuals,
      awardsFrom: row.awards_from,
    };
    return { id: row.id, published: row.published, updatedAt: iso(row.updated_at), settings };
  }

  const heldBackIds = async (tx: Tx): Promise<string[]> =>
    (await engageDb(tx).selectFrom('engage.unlisted_award').select('application_id').execute()).map(
      (row) => row.application_id,
    );

  const listed = (settings: PageSettings, except: readonly string[]) => ({
    individuals: settings.includeIndividuals,
    from: settings.awardsFrom,
    except,
  });

  async function answer(tx: Tx): Promise<PublicPage> {
    const saved = await readRow(tx);
    const settings = saved?.settings ?? DEFAULTS;
    const [hasGrants, held] = [await deps.awards.on(tx), await heldBackIds(tx)];
    return {
      id: saved?.id ?? null,
      settings,
      published: saved?.published ?? false,
      updatedAt: saved?.updatedAt ?? null,
      address: await deps.publicAddress(tx),
      hasGrants,
      figures: {
        awards:
          hasGrants && settings.showAwards
            ? await deps.awards.count(tx, listed(settings, held))
            : 0,
        stories: settings.showStories ? await countLiveStories(tx, deps) : 0,
        heldBack: held.length,
      },
    };
  }

  /** Saves the settings and records which of them changed. The page's words are public, so their field is named and no value kept. */
  async function save(tx: Tx, context: Args<unknown>['context'], settings: PageSettings) {
    const before = await readRow(tx);
    const values = {
      heading: settings.heading,
      introduction: settings.introduction,
      show_stories: settings.showStories,
      show_awards: settings.showAwards,
      show_amounts: settings.showAmounts,
      include_individuals: settings.includeIndividuals,
      awards_from: settings.awardsFrom,
      updated_by: context.membership.id,
    };
    const changed = fields.filter(
      (key) => before === null || before.settings[key] !== settings[key],
    );
    if (before !== null && changed.length === 0) return before.id;
    const { id } = await engageDb(tx)
      .insertInto('engage.public_page')
      .values((eb) => ({ ...values, tenant_id: eb.fn<string>('app.current_tenant_id', []) }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'engage.public_page.changed',
      entityId: id,
      changes: Object.fromEntries(
        changed.map((key) => [
          `engage.public_page.${COLUMNS[key]}`,
          key === 'heading' || key === 'introduction'
            ? {}
            : { before: before?.settings[key] ?? null, after: settings[key] },
        ]),
      ),
    });
    return id;
  }

  const getPublicPage = ({ tx }: Args<unknown>): Promise<PublicPage> => answer(tx);

  async function updatePublicPage({
    tx,
    context,
    input,
  }: Args<{ body: PageSettings }>): Promise<PublicPage> {
    const { body } = input;
    if (!body.showStories && !body.showAwards && (await readRow(tx))?.published === true) {
      throw deps.refuse(400, engageRefusals.pageShowsNothing, [
        { field: 'body.showStories', message: engageRefusals.pageShowsNothing },
      ]);
    }
    await save(tx, context, body);
    return answer(tx);
  }

  async function setPublished(
    { tx, context }: Args<unknown>,
    published: boolean,
  ): Promise<PublicPage> {
    const page = await readRow(tx);
    if (page === null) throw deps.refuse(409, engageRefusals.pageNotSaved);
    if (page.published === published) return answer(tx);
    if (published && !page.settings.showStories && !page.settings.showAwards) {
      throw deps.refuse(409, engageRefusals.pageShowsNothing);
    }
    await engageDb(tx)
      .updateTable('engage.public_page')
      .set({ published, updated_by: context.membership.id })
      .where('id', '=', page.id)
      .execute();
    await context.audit.record({
      action: published ? 'engage.public_page.published' : 'engage.public_page.unpublished',
      entityId: page.id,
    });
    return answer(tx);
  }

  async function listPageAwards({
    tx,
    input,
  }: Args<{ query: PageAwardQuery }>): Promise<PageAwardPage> {
    if (!(await deps.awards.on(tx))) return { awards: [], total: 0, nextCursor: null };
    const { view, search, cursor } = input.query;
    const skip = cursor === undefined ? 0 : Number(/^from-(\d{1,6})$/.exec(cursor)?.[1] ?? NaN);
    if (Number.isNaN(skip)) throw deps.refuse(400, engageRefusals.page);
    const settings = (await readRow(tx))?.settings ?? DEFAULTS;
    const held = await engageDb(tx)
      .selectFrom('engage.unlisted_award')
      .select(['application_id', 'reason', 'created_at'])
      .execute();
    const ids = held.map((row) => row.application_id);
    const filter = {
      // One kept off the page is listed whatever the page shows, so that it can be put back.
      ...(view === 'shown' ? listed(settings, ids) : { individuals: true, from: null, only: ids }),
      ...(search === undefined ? {} : { search }),
    };
    const total = await deps.awards.count(tx, filter);
    const found = await deps.awards.list(tx, filter, { skip, limit: AWARDS_PER_PAGE });
    const why = new Map(held.map((row) => [row.application_id, row]));
    return {
      awards: found.map((award) => {
        const row = why.get(award.applicationId);
        return {
          ...award,
          heldBack: row === undefined ? null : { reason: row.reason, at: iso(row.created_at) },
        };
      }),
      total,
      nextCursor: skip + AWARDS_PER_PAGE < total ? cursorOf(skip + AWARDS_PER_PAGE) : null,
    };
  }

  /** The page an award's event belongs to, saved with what it starts from if nobody has yet. */
  const pageId = async (tx: Tx, context: Args<unknown>['context']): Promise<string> =>
    (await readRow(tx))?.id ?? save(tx, context, DEFAULTS);

  async function holdBackAward({
    tx,
    context,
    input,
  }: Args<AwardParams & { body: HoldBack }>): Promise<undefined> {
    const { applicationId } = input.params;
    const released =
      (await deps.awards.on(tx)) &&
      (await deps.awards.count(tx, { individuals: true, from: null, only: [applicationId] })) === 1;
    if (!released) throw deps.notFound();
    const entityId = await pageId(tx, context);
    const added = await engageDb(tx)
      .insertInto('engage.unlisted_award')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        reason: input.body.reason,
        created_by: context.membership.id,
      }))
      .onConflict((conflict) => conflict.columns(['tenant_id', 'application_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added === undefined) throw deps.refuse(409, engageRefusals.alreadyHeldBack);
    await context.audit.record({
      action: 'engage.public_page.award_held_back',
      entityId,
      changes: { 'engage.unlisted_award.application_id': { after: applicationId } },
    });
    return undefined;
  }

  async function listAwardAgain({ tx, context, input }: Args<AwardParams>): Promise<undefined> {
    const { applicationId } = input.params;
    const gone = await engageDb(tx)
      .deleteFrom('engage.unlisted_award')
      .where('application_id', '=', applicationId)
      .returning('id')
      .executeTakeFirst();
    if (gone === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'engage.public_page.award_listed',
      entityId: await pageId(tx, context),
      changes: { 'engage.unlisted_award.application_id': { after: applicationId } },
    });
    return undefined;
  }

  return {
    getPublicPage,
    updatePublicPage,
    publishPublicPage: (args: Args<unknown>) => setPublished(args, true),
    unpublishPublicPage: (args: Args<unknown>) => setPublished(args, false),
    listPageAwards,
    holdBackAward,
    listAwardAgain,
  };
}
