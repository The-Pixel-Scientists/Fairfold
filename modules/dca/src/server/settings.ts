// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words and buying rules. A tenant that has saved
// none has what ships. Every key once saved is kept, so a record never
// loses its word: one that is no longer wanted is archived.

import {
  dcaMessages,
  dcaSettingsSchema,
  savedDcaSettingsSchema,
  shippedDcaSettings,
  wordLists,
  type BuyingRule,
  type Category,
  type DcaSettings,
  type DcaSettingsInput,
  type Keyed,
  type Phase,
  type SavedDcaSettings,
  type WordList,
} from '../contracts/index.ts';
import { dcaDb, fieldProblem, iso, type Args, type DcaDependencies, type Tx } from './context.ts';

type Words = Pick<DcaSettings, 'words'>;

/** The words alone, which is all the shared warehouse may read. */
export async function readWords(tx: Tx): Promise<Words> {
  const row = await dcaDb(tx).selectFrom('dca.settings').select('words').executeTakeFirst();
  return row === undefined
    ? shippedDcaSettings
    : { words: dcaSettingsSchema.shape.words.parse(row.words) };
}

export async function readSettings(tx: Tx): Promise<SavedDcaSettings & { id: string | null }> {
  const row = await dcaDb(tx)
    .selectFrom('dca.settings')
    .select(['id', 'words', 'buying_rules', 'programme_activities', 'warn_days', 'updated_at'])
    .executeTakeFirst();
  if (row === undefined) return { id: null, updatedAt: null, ...shippedDcaSettings };
  return {
    id: row.id,
    updatedAt: iso(row.updated_at),
    ...dcaSettingsSchema.parse({
      words: row.words,
      buyingRules: row.buying_rules,
      programmeActivities: Object.entries(row.programme_activities as Record<string, string>).map(
        ([programmeId, activityKey]) => ({ programmeId, activityKey }),
      ),
      warnDays: row.warn_days,
    }),
  };
}

/** The organisation's word for a key. One with no entry left reads as the key itself. */
export function wordOf(settings: Words, list: WordList, key: string): Keyed {
  const found = settings.words[list].find((entry) => entry.key === key);
  return { key, label: found?.label ?? key };
}

export function stageOf(settings: Words, key: string): Keyed & { phase: Phase } {
  const found = settings.words.stages.find((entry) => entry.key === key);
  return { key, label: found?.label ?? key, phase: found?.phase ?? 'during' };
}

/** Whether a cost in this category is a support cost in the report. */
export const isSupport = (settings: Words, key: string): boolean =>
  settings.words.costCategories.some((entry: Category) => entry.key === key && entry.support);

/** Whether a key may be chosen: one of the list's own that is not archived, or the one it already had. */
export const mayUse = (
  settings: DcaSettings,
  list: WordList,
  key: string,
  had: string | null = null,
): boolean =>
  key === had || settings.words[list].some((entry) => entry.key === key && !entry.archived);

/** A rule as the audit log keeps it: its note is the organisation's own words. */
const withoutNote = ({ fromMinor, quotes, approval }: BuyingRule) => ({
  fromMinor,
  quotes,
  approval,
});

export function settingsHandlers(deps: DcaDependencies) {
  const field = fieldProblem(deps);

  async function getDcaSettings({ tx }: Args<unknown>): Promise<SavedDcaSettings> {
    return savedDcaSettingsSchema.parse(await readSettings(tx));
  }

  async function setDcaSettings({
    tx,
    context,
    input,
  }: Args<{ body: DcaSettingsInput }>): Promise<SavedDcaSettings> {
    const { words, buyingRules, programmeActivities, warnDays } = input.body;
    const before = await readSettings(tx);
    for (const list of wordLists) {
      const keys = new Set(words[list].map((entry) => entry.key));
      if (before.words[list].some((entry) => !keys.has(entry.key))) {
        throw field(`words.${list}`, dcaMessages.wordKept);
      }
    }
    if (programmeActivities.length > 0) {
      const known = new Set((await deps.programmes(tx)).map(({ id }) => id));
      const had = new Set(before.programmeActivities.map(({ programmeId }) => programmeId));
      if (programmeActivities.some(({ programmeId: id }) => !known.has(id) && !had.has(id))) {
        throw field('programmeActivities', dcaMessages.programmes);
      }
    }
    const values = {
      words: JSON.stringify(words),
      buying_rules: JSON.stringify(buyingRules),
      programme_activities: JSON.stringify(
        Object.fromEntries(
          programmeActivities.map(({ programmeId, activityKey }) => [programmeId, activityKey]),
        ),
      ),
      warn_days: warnDays,
      updated_by: context.membership.id,
    };
    const { id } = await dcaDb(tx)
      .insertInto('dca.settings')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
    await context.audit.record({
      action: 'dca.settings.changed',
      entityId: id,
      changes: {
        ...(changed(before.words, words) ? { 'dca.settings.words': {} } : {}),
        ...(changed(before.buyingRules, buyingRules)
          ? {
              'dca.settings.buying_rules': {
                before: before.buyingRules.map(withoutNote),
                after: buyingRules.map(withoutNote),
              },
            }
          : {}),
        ...(changed(before.programmeActivities, programmeActivities)
          ? { 'dca.settings.programme_activities': {} }
          : {}),
        ...(before.warnDays === warnDays
          ? {}
          : { 'dca.settings.warn_days': { before: before.warnDays, after: warnDays } }),
      },
    });
    return savedDcaSettingsSchema.parse(await readSettings(tx));
  }

  return { getDcaSettings, setDcaSettings };
}
