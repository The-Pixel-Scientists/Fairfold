// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts taken in from a file. A first request says what each row looks
// like: whose it is, whether it is already here, and the regular gift or
// pledge it belongs to. A second records what the person kept. The file
// itself never reaches the server, and only its name is kept.

import { searchKey, toLookFor, whoIs } from '@pixel-scientists/domain/platform';

import {
  fundraisingMessages,
  fundraisingRefusals,
  noteNaming,
  promiseStanding,
  type GiftImport,
  type GiftImported,
  type GiftImportList,
  type ImportCheck,
  type ImportChecked,
  type NewDonor,
} from '../contracts/index.ts';
import {
  fieldProblem,
  fundraisingDb,
  iso,
  present,
  type Args,
  type FundraisingContext,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';
import { checkMoney } from './money.ts';
import { isLive, readPromises, type PromiseWork } from './promises.ts';
import { mayUse, readSettings } from './settings.ts';

const IMPORTS_SHOWN = 20;

interface Known {
  readonly donorId: string | null;
  readonly receivedOn: string;
  readonly amountMinor: number;
  readonly reference: string | null;
  /** Its note, as names are compared, where it came from a file and names nobody. */
  readonly unnamed: string | null;
}

/** The gifts already here on the days a file covers, or with its references. */
async function known(
  tx: Tx,
  currency: string,
  rows: readonly { receivedOn: string; reference: string | null }[],
): Promise<Known[]> {
  const references = present(rows.map(({ reference }) => reference));
  const days = present(rows.map(({ receivedOn }) => receivedOn));
  const found = await fundraisingDb(tx)
    .selectFrom('fundraising.gift')
    .select((eb) => [
      'donor_party_id',
      eb.cast<string>('received_on', 'text').as('received_day'),
      'amount_minor',
      'reference',
      'note',
      'import_id',
    ])
    .where('status', '=', 'recorded')
    .where('currency', '=', currency)
    .where((eb) =>
      eb.or([
        eb('received_on', 'in', days),
        ...(references.length === 0 ? [] : [eb('reference', 'in', references)]),
      ]),
    )
    .orderBy('received_on', 'desc')
    .execute();
  return found.map((row) => ({
    donorId: row.donor_party_id,
    receivedOn: row.received_day,
    amountMinor: Number(row.amount_minor),
    reference: row.reference,
    // Only words tell one such gift from another: with none, nothing says it is the same gift.
    unnamed:
      row.import_id !== null && row.donor_party_id === null && row.reference === null
        ? searchKey(row.note) || null
        : null,
  }));
}

/** A name as it is compared: O’Brien is O'Brien, whichever apostrophe a file holds. */
const fullName = ({ firstName, lastName }: NewDonor): string =>
  searchKey(`${firstName} ${lastName}`);

/** What tells one new donor of a file from another. */
const donorKey = ({ firstName, lastName, email }: NewDonor): string =>
  email === '' ? fullName({ firstName, lastName, email }) : email.toLowerCase();

export function importHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);

  /** What every gift in a file has in common, held to the same rules as one recorded by hand. */
  async function checkShared(
    tx: Tx,
    body: Pick<ImportCheck, 'currency' | 'methodKey' | 'campaignId' | 'fundId'> & {
      readonly rows: readonly { readonly receivedOn: string }[];
    },
  ): Promise<void> {
    if (!mayUse(await readSettings(tx), 'methods', body.methodKey)) {
      throw field('methodKey', fundraisingMessages.method);
    }
    await checkMoney(deps, tx, body, null);
    const today = await deps.today(tx);
    const late = body.rows.findIndex(({ receivedOn }) => receivedOn > today);
    if (late !== -1) {
      throw field(`rows.${String(late)}.receivedOn`, fundraisingMessages.receivedOn);
    }
  }

  async function checkGiftImport({
    tx,
    input: { body },
  }: Args<{ body: ImportCheck }>): Promise<ImportChecked> {
    await checkShared(tx, body);
    const { rows, currency } = body;
    const already = await known(tx, currency, rows);
    const byReference = new Map<string, string>();
    for (const { reference, donorId } of already) {
      if (reference !== null && donorId !== null && !byReference.has(reference)) {
        byReference.set(reference, donorId);
      }
    }
    const byEmail = await deps.byEmail(tx, toLookFor(rows.map(({ email }) => email)));
    const byName = await deps.byName(tx, toLookFor(rows.map(({ name }) => name)));
    const matched = rows.map((row) => {
      const of = row.reference === null ? undefined : byReference.get(row.reference);
      if (of !== undefined) return { donorId: of, by: 'reference' as const };
      const { id: donorId, by } = whoIs(row, byEmail, byName);
      return { donorId, by };
    });
    const donors = await deps.supporters(tx, present(matched.map(({ donorId }) => donorId)));
    const { lateDays } = await readSettings(tx);
    const today = await deps.today(tx);
    const live = new Map<string, PromiseWork[]>();
    for (const work of await readPromises(tx, today, lateDays)) {
      if (!isLive(work) || work.currency !== currency) continue;
      live.set(work.donorId, [...(live.get(work.donorId) ?? []), work]);
    }
    // Each earlier row counts, so a year of one regular gift goes on filling it.
    const counted = new Map<string, number>();
    const promiseFor = (donorId: string, amountMinor: number): string | null => {
      const work = (live.get(donorId) ?? []).find(({ id, facts }) => {
        if (facts.kind === 'regular') return facts.amountMinor === amountMinor;
        const receivedMinor = facts.receivedMinor + (counted.get(id) ?? 0);
        const { next } = promiseStanding({ ...facts, receivedMinor }, today, lateDays);
        return next?.amountMinor === amountMinor;
      });
      if (work === undefined) return null;
      counted.set(work.id, (counted.get(work.id) ?? 0) + amountMinor);
      return work.id;
    };
    return {
      rows: rows.map((row, index) => {
        const { donorId, by } = matched[index] ?? { donorId: null, by: 'none' as const };
        const donor = donorId === null ? undefined : donors.get(donorId);
        const words = searchKey(noteNaming(row));
        const duplicate = already.some(
          (gift) =>
            gift.receivedOn === row.receivedOn &&
            gift.amountMinor === row.amountMinor &&
            ((row.reference !== null && gift.reference === row.reference) ||
              (donorId !== null && gift.donorId === donorId) ||
              // A gift from nobody we know, with no reference: the same words in an earlier
              // file. With no words at all it may be another gift of the same sum that day,
              // such as two collectors' sheets, so it is not taken for a repeat.
              (row.reference === null &&
                donorId === null &&
                words !== '' &&
                gift.unnamed === words)),
        );
        return {
          donor: donor ?? null,
          by: donor === undefined && by !== 'several' ? 'none' : by,
          duplicate,
          promiseId: donorId === null || duplicate ? null : promiseFor(donorId, row.amountMinor),
        };
      }),
    };
  }

  /**
   * The people to add, each once, so two rows from one person are one person:
   * by email address, or by name for those without one.
   */
  async function addDonors(
    tx: Tx,
    context: FundraisingContext,
    wanted: readonly NewDonor[],
  ): Promise<ReadonlyMap<string, string>> {
    // Two people can share an address, and a gift is never put down to the wrong one.
    const people = new Map<string, NewDonor>();
    for (const person of wanted) {
      const earlier = people.get(donorKey(person));
      if (earlier !== undefined && fullName(earlier) !== fullName(person)) {
        throw deps.refuse(409, fundraisingRefusals.addressHeld);
      }
      people.set(donorKey(person), person);
    }
    if (people.size === 0) return new Map();
    if (!deps.mayAddPeople(context)) throw deps.refuse(409, fundraisingRefusals.newPeople);
    const ids = new Map(
      await deps.byEmail(
        tx,
        [...people.values()].flatMap(({ email }) => (email === '' ? [] : [email.toLowerCase()])),
      ),
    );
    const names = await deps.supporters(tx, [...ids.values()]);
    for (const [key, person] of people) {
      const holder = ids.get(key);
      if (holder === undefined) ids.set(key, await deps.addPerson(tx, context, person));
      else if (searchKey(names.get(holder)?.name ?? '') !== fullName(person)) {
        throw deps.refuse(409, fundraisingRefusals.addressHeld);
      }
    }
    return ids;
  }

  async function importGifts({
    tx,
    context,
    input: { body },
  }: Args<{ body: GiftImport }>): Promise<GiftImported> {
    await checkShared(tx, body);
    const db = fundraisingDb(tx);
    const { rows } = body;
    const donors = await deps.supporters(tx, present(rows.map(({ donorId }) => donorId)));
    const promised = present(rows.map(({ promiseId }) => promiseId));
    const promises = new Map(
      promised.length === 0
        ? []
        : (
            await db
              .selectFrom('fundraising.promise')
              .select(['id', 'donor_party_id', 'currency'])
              .where('id', 'in', promised)
              .execute()
          ).map((promise) => [promise.id, promise]),
    );
    rows.forEach(({ donorId, newDonor, promiseId }, index) => {
      if (donorId !== null && (!donors.has(donorId) || newDonor !== null)) {
        throw field(`rows.${String(index)}.donorId`, fundraisingMessages.donor);
      }
      if (promiseId === null) return;
      const promise = promises.get(promiseId);
      if (promise?.donor_party_id !== donorId || promise.currency !== body.currency) {
        throw field(`rows.${String(index)}.promiseId`, fundraisingMessages.promise);
      }
    });
    // A row with the reference, day and amount of a gift that is here was imported before.
    const already = new Set(
      (await known(tx, body.currency, rows)).map((gift) =>
        JSON.stringify([gift.reference, gift.receivedOn, gift.amountMinor]),
      ),
    );
    if (
      rows.some(
        (row) =>
          row.reference !== null &&
          already.has(JSON.stringify([row.reference, row.receivedOn, row.amountMinor])),
      )
    ) {
      throw deps.refuse(409, fundraisingRefusals.importTaken);
    }
    const added = await addDonors(
      tx,
      context,
      rows.flatMap(({ newDonor }) => (newDonor === null ? [] : [newDonor])),
    );
    const { id, created_at: at } = await db
      .insertInto('fundraising.gift_import')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        file_name: body.fileName,
        gifts: rows.length,
        created_by: context.membership.id,
      }))
      .returning(['id', 'created_at'])
      .executeTakeFirstOrThrow();
    await db
      .insertInto('fundraising.gift')
      .values((eb) =>
        rows.map((row) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          donor_party_id:
            row.newDonor === null ? row.donorId : (added.get(donorKey(row.newDonor)) ?? null),
          received_on: row.receivedOn,
          amount_minor: row.amountMinor,
          currency: body.currency,
          method_key: body.methodKey,
          reference: row.reference,
          campaign_id: body.campaignId,
          fund_id: body.fundId,
          promise_id: row.promiseId,
          note: row.note,
          import_id: id,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'fundraising.gifts.imported',
      entityId: id,
      changes: { 'fundraising.gift_import.gifts': { after: rows.length } },
    });
    return { id, fileName: body.fileName, gifts: rows.length, at: iso(at) };
  }

  async function readGiftImport(tx: Tx, importId: string): Promise<GiftImported> {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.gift_import')
      .select(['id', 'file_name', 'gifts', 'created_at'])
      .where('id', '=', importId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return { id: row.id, fileName: row.file_name, gifts: row.gifts, at: iso(row.created_at) };
  }

  async function listGiftImports({ tx }: Args<unknown>): Promise<GiftImportList> {
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.gift_import')
      .select(['id', 'file_name', 'gifts', 'created_at'])
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(IMPORTS_SHOWN)
      .execute();
    return {
      imports: rows.map((row) => ({
        id: row.id,
        fileName: row.file_name,
        gifts: row.gifts,
        at: iso(row.created_at),
      })),
    };
  }

  return { checkGiftImport, importGifts, readGiftImport, listGiftImports };
}
