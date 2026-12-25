// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's own words, letters and Gift Aid details. A tenant that
// has saved none has what ships. Every key once saved is kept, so a record
// never loses its word: one that is no longer wanted is archived.

import {
  fundraisingMessages,
  fundraisingSettingsSchema,
  savedFundraisingSettingsSchema,
  shippedFundraisingSettings,
  wordLists,
  type AskOutcome,
  type FundraisingSettings,
  type FundraisingSettingsInput,
  type Keyed,
  type LegacyOutcome,
  type SavedFundraisingSettings,
  type WordList,
} from '../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  iso,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';

type Words = Pick<FundraisingSettings, 'words'>;

/** The words alone, which is all the shared warehouse may read. */
export async function readWords(tx: Tx): Promise<Words> {
  const row = await fundraisingDb(tx)
    .selectFrom('fundraising.settings')
    .select('words')
    .executeTakeFirst();
  return row === undefined
    ? shippedFundraisingSettings
    : { words: fundraisingSettingsSchema.shape.words.parse(row.words) };
}

export async function readSettings(
  tx: Tx,
): Promise<SavedFundraisingSettings & { id: string | null }> {
  const row = await fundraisingDb(tx)
    .selectFrom('fundraising.settings')
    .select([
      'id',
      'words',
      'letters',
      'gift_aid',
      'contact_purposes',
      'thank_days',
      'warn_days',
      'late_days',
      'lapse_months',
      'updated_at',
    ])
    .executeTakeFirst();
  if (row === undefined) return { id: null, updatedAt: null, ...shippedFundraisingSettings };
  return {
    id: row.id,
    updatedAt: iso(row.updated_at),
    ...fundraisingSettingsSchema.parse({
      words: row.words,
      letters: row.letters,
      giftAid: row.gift_aid,
      contactPurposes: row.contact_purposes,
      thankDays: row.thank_days,
      warnDays: row.warn_days,
      lateDays: row.late_days,
      lapseMonths: row.lapse_months,
    }),
  };
}

/** The organisation's word for a key. One with no entry left reads as the key itself. */
export function wordOf(settings: Words, list: WordList, key: string): Keyed {
  const found = settings.words[list].find((entry) => entry.key === key);
  return { key, label: found?.label ?? key };
}

export function askStageOf(settings: Words, key: string): Keyed & { outcome: AskOutcome } {
  const found = settings.words.askStages.find((entry) => entry.key === key);
  return { key, label: found?.label ?? key, outcome: found?.outcome ?? 'open' };
}

export function legacyStageOf(settings: Words, key: string): Keyed & { outcome: LegacyOutcome } {
  const found = settings.words.legacyStages.find((entry) => entry.key === key);
  return { key, label: found?.label ?? key, outcome: found?.outcome ?? 'open' };
}

/** Whether a key may be chosen: one of the list's own that is not archived, or the one it already had. */
export const mayUse = (
  settings: Words,
  list: WordList,
  key: string,
  had: string | null = null,
): boolean =>
  key === had || settings.words[list].some((entry) => entry.key === key && !entry.archived);

const changed = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

export function settingsHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);

  async function getFundraisingSettings({ tx }: Args<unknown>): Promise<SavedFundraisingSettings> {
    return savedFundraisingSettingsSchema.parse(await readSettings(tx));
  }

  async function setFundraisingSettings({
    tx,
    context,
    input: { body },
  }: Args<{ body: FundraisingSettingsInput }>): Promise<SavedFundraisingSettings> {
    const before = await readSettings(tx);
    for (const list of wordLists) {
      const keys = new Set(body.words[list].map((entry) => entry.key));
      if (before.words[list].some((entry) => !keys.has(entry.key))) {
        throw field(`words.${list}`, fundraisingMessages.wordKept);
      }
    }
    if (body.contactPurposes.length > 0) {
      const known = new Set((await deps.purposes(tx)).map(({ key }) => key));
      if (body.contactPurposes.some((key) => !known.has(key))) {
        throw field('contactPurposes', fundraisingMessages.purposes);
      }
    }
    const values = {
      words: JSON.stringify(body.words),
      letters: JSON.stringify(body.letters),
      gift_aid: JSON.stringify(body.giftAid),
      contact_purposes: body.contactPurposes,
      thank_days: body.thankDays,
      warn_days: body.warnDays,
      late_days: body.lateDays,
      lapse_months: body.lapseMonths,
      updated_by: context.membership.id,
    };
    const { id } = await fundraisingDb(tx)
      .insertInto('fundraising.settings')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    // Words, letters and the wording of a declaration are named and not repeated.
    const named = {
      words: changed(before.words, body.words),
      letters: changed(before.letters, body.letters),
      gift_aid: changed(before.giftAid, body.giftAid),
    };
    const kept = {
      contact_purposes: [before.contactPurposes, body.contactPurposes],
      thank_days: [before.thankDays, body.thankDays],
      warn_days: [before.warnDays, body.warnDays],
      late_days: [before.lateDays, body.lateDays],
      lapse_months: [before.lapseMonths, body.lapseMonths],
    };
    await context.audit.record({
      action: 'fundraising.settings.changed',
      entityId: id,
      changes: Object.fromEntries([
        ...Object.entries(named).flatMap(([column, is]) =>
          is ? [[`fundraising.settings.${column}`, {}] as const] : [],
        ),
        ...Object.entries(kept).flatMap(([column, [was, now]]) =>
          changed(was, now)
            ? [[`fundraising.settings.${column}`, { before: was, after: now }] as const]
            : [],
        ),
      ]),
    });
    return getFundraisingSettings({ tx, context, input: undefined });
  }

  return { getFundraisingSettings, setFundraisingSettings };
}
