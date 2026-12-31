// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation's or a person's values for the funder's own fields
// (migrations 0261 and 0320). The definitions are the tenant's
// (app.tenant.custom_fields); the values sit on party.organisation.custom and
// party.person.custom. A person's values are their personal data. A read answers only the fields defined for
// organisations now, and a value that no longer suits its field reads as
// empty; a change keeps every value it does not name, so a field taken away
// and put back finds its values again.

import { figureGroups } from '@pixel-scientists/db';
import {
  currencyOf,
  customValueProblem,
  customValueWords,
  fieldsFor,
  mergeCustomValues,
  readCustomValues,
  readCustomFields,
  shownCustomValues,
  type CustomFieldValues,
  type CustomValues,
} from '@pixel-scientists/domain/platform';

import { savedValues, type Answers, type FormDefinition } from '@pixel-scientists/domain/forms';

import { writeHistory, type FieldChange } from './history.ts';
import type { SnapshotContext } from './snapshot.ts';
import { partyDb, type Tx } from './tables.ts';

type FieldTables = {
  'app.tenant': { id: string; custom_fields: unknown; base_currency: string };
  'party.organisation': {
    id: string;
    custom: { __select__: unknown; __insert__: never; __update__: string };
  };
  'party.person': {
    id: string;
    custom: { __select__: unknown; __insert__: never; __update__: string };
  };
};

/** The two party records that hold values, by the field record they answer to. */
const tables = { organisation: 'party.organisation', person: 'party.person' } as const;

export type PartyFieldRecord = keyof typeof tables;

const fieldsDb = (tx: Tx) => tx.$extendTables<FieldTables>();

/** The tenant's own fields: the session's tenant is the one row the transaction sees. */
async function definitions(tx: Tx) {
  const row = await fieldsDb(tx)
    .selectFrom('app.tenant')
    .select('custom_fields')
    .executeTakeFirst();
  return readCustomFields(row?.custom_fields);
}

/** The funder's base currency, which its money fields are in (#238). */
async function baseCurrency(tx: Tx) {
  const row = await fieldsDb(tx)
    .selectFrom('app.tenant')
    .select('base_currency')
    .executeTakeFirst();
  return currencyOf(row?.base_currency ?? 'GBP');
}

/** The record's fields and values, or null for an id this tenant does not hold. */
/** A record's stored values for the funder's own fields, for another module's rules to read. */
export async function storedCustomValues(
  tx: Tx,
  record: PartyFieldRecord,
  id: string,
): Promise<CustomValues> {
  const row = await fieldsDb(tx)
    .selectFrom(tables[record])
    .select('custom')
    .where('id', '=', id)
    .executeTakeFirst();
  return readCustomValues(row?.custom);
}

export async function partyFields(
  tx: Tx,
  record: PartyFieldRecord,
  id: string,
  lock = false,
): Promise<(CustomFieldValues & { stored: unknown }) | null> {
  const query = fieldsDb(tx).selectFrom(tables[record]).select('custom').where('id', '=', id);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined) return null;
  const all = await definitions(tx);
  return {
    fields: fieldsFor(all, record),
    values: shownCustomValues(all, record, row.custom),
    currency: await baseCurrency(tx),
    // Figures from the funder's warehouse are never about a person (ADR 0130).
    figures: record === 'organisation' ? await figureGroups(tx, 'organisation', id) : [],
    stored: row.custom,
  };
}

/**
 * Writes the values and keeps what each one said before in value history, in
 * words, as the built-in details are kept (#1156). `changedBy` is null for an
 * answer on a form, which no member of staff typed.
 */
async function writeValues(
  tx: Tx,
  record: PartyFieldRecord,
  id: string,
  current: CustomFieldValues & { stored: unknown },
  next: CustomValues,
  changedBy: string | null,
): Promise<void> {
  await fieldsDb(tx)
    .updateTable(tables[record])
    .set({ custom: JSON.stringify(next) })
    .where('id', '=', id)
    .execute();
  const before = readCustomValues(current.stored);
  const changes = current.fields.flatMap((field): FieldChange[] => {
    const words = (values: CustomValues) =>
      customValueWords(field, values[field.key], current.currency) || null;
    const [was, now] = [words(before), words(next)];
    return was === now ? [] : [{ field: `${record}.custom.${field.key}`, before: was, after: now }];
  });
  await writeHistory(partyDb(tx), { id, kind: record }, changedBy, changes);
}

/** Applies a change (CustomValueError when a value does not suit its field) and answers what changed. */
export async function changePartyFields(
  tx: Tx,
  record: PartyFieldRecord,
  id: string,
  change: CustomValues,
  changedBy: string,
): Promise<{ changed: boolean } | null> {
  const current = await partyFields(tx, record, id, true);
  if (current === null) return null;
  const next = mergeCustomValues(current.fields, record, current.stored, change);
  const changed = JSON.stringify(next) !== JSON.stringify(current.stored ?? {});
  if (changed) await writeValues(tx, record, id, current, next, changedBy);
  return { changed };
}

export const organisationFields = (tx: Tx, organisationId: string, lock = false) =>
  partyFields(tx, 'organisation', organisationId, lock);

export const changeOrganisationFields = (
  tx: Tx,
  organisationId: string,
  change: CustomValues,
  changedBy: string,
) => changePartyFields(tx, 'organisation', organisationId, change, changedBy);

/**
 * Saves answers a sent form gave for the funder's own fields
 * (forms/saves.ts): the values given, already checked against the fields,
 * over the record's own. Another module calls it in its own transaction, so
 * the record changes with the application or report that carried the answers.
 * A value that no longer suits its field is left out, never refused.
 */
export async function saveAnsweredFields(
  context: Pick<SnapshotContext, 'tx' | 'audit'>,
  record: PartyFieldRecord,
  id: string,
  values: CustomValues,
): Promise<void> {
  if (Object.keys(values).length === 0) return;
  const { tx, audit } = context;
  const current = await partyFields(tx, record, id, true);
  if (current === null) return;
  const suited = Object.fromEntries(
    Object.entries(values).filter(([key, value]) => {
      const field = current.fields.find((item) => item.key === key);
      return field !== undefined && customValueProblem(field, value) === null;
    }),
  );
  const next = mergeCustomValues(current.fields, record, current.stored, suited);
  if (JSON.stringify(next) === JSON.stringify(current.stored ?? {})) return;
  await writeValues(tx, record, id, current, next, null);
  await audit.record({
    action: record === 'organisation' ? 'party.organisation.updated' : 'party.person.updated',
    entityId: id,
    changes: { [`${tables[record]}.custom`]: {} },
  });
}

/**
 * Saves a sent form's answers that are fields on people or organisations
 * (forms/saves.ts) to the person who answered and, where there is one, their
 * organisation. For a form outside grants, such as one in the Forms tool.
 */
export async function savePartyAnswers(
  context: Pick<SnapshotContext, 'tx' | 'audit'>,
  to: { readonly personId?: string | null; readonly organisationId?: string | null },
  definition: FormDefinition,
  answers: Answers,
): Promise<void> {
  const all = await definitions(context.tx);
  if (all.length === 0) return;
  const saved = savedValues(definition, answers, all, await baseCurrency(context.tx));
  if (to.personId !== null && to.personId !== undefined) {
    await saveAnsweredFields(context, 'person', to.personId, saved.person);
  }
  if (to.organisationId !== null && to.organisationId !== undefined) {
    await saveAnsweredFields(context, 'organisation', to.organisationId, saved.organisation);
  }
}
