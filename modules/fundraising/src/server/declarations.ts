// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gift Aid declarations. Each keeps the words the donor agreed to and the
// name and home address they gave, because HMRC asks to see both. Nobody
// deletes one: a donor ends it, and it goes on covering the gifts before
// that day.

import {
  DECLARATION_YEARS_BACK,
  fundraisingMessages,
  fundraisingRefusals,
  monthsAfter,
  type Declaration,
  type DeclarationChange,
  type DeclarationInput,
  type DeclarationWay,
  type EndDeclaration,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  fundraisingDb,
  iso,
  refusing,
  type Args,
  type FundraisingDependencies,
  type Tx,
} from './context.ts';

export interface DeclarationParams {
  readonly params: { readonly declarationId: string };
}

/** Who the donor is and where they live: named in an audit event and never repeated. */
const UNKEPT = [
  'wording',
  'title',
  'first_name',
  'last_name',
  'house',
  'address',
  'postcode',
] as const;

/** A declaration's name and address, emptied. */
export const NO_NAME = {
  title: null,
  first_name: null,
  last_name: null,
  house: null,
  address: null,
  postcode: null,
} as const;

const declarations = (tx: Tx) =>
  fundraisingDb(tx)
    .selectFrom('fundraising.declaration')
    .select((eb) => [
      'id',
      'donor_party_id',
      'way',
      eb.cast<string>('given_on', 'text').as('given_on'),
      'gift_id',
      eb.cast<string | null>('from_on', 'text').as('from_on'),
      'wording',
      'title',
      'first_name',
      'last_name',
      'house',
      'address',
      'postcode',
      'overseas',
      eb.cast<string | null>('confirmed_on', 'text').as('confirmed_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      eb.cast<string | null>('keep_until', 'text').as('keep_until'),
      'emptied_at',
      'created_at',
      'updated_at',
    ]);

type Row = Awaited<ReturnType<ReturnType<typeof declarations>['execute']>>[number];

const described = (row: Row): Declaration => ({
  id: row.id,
  donorId: row.donor_party_id,
  way: row.way as DeclarationWay,
  givenOn: row.given_on,
  giftId: row.gift_id,
  fromOn: row.from_on,
  wording: row.wording,
  person:
    row.emptied_at !== null
      ? null
      : {
          title: row.title ?? '',
          firstName: row.first_name ?? '',
          lastName: row.last_name ?? '',
          house: row.house ?? '',
          address: row.address ?? '',
          postcode: row.postcode,
          overseas: row.overseas,
        },
  confirmedOn: row.confirmed_on,
  endedOn: row.ended_on,
  keepUntil: row.keep_until,
  recordedAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** A donor's declarations, latest first. */
export async function readDeclarations(tx: Tx, donorId: string): Promise<Declaration[]> {
  const rows = await declarations(tx)
    .where('donor_party_id', '=', donorId)
    .orderBy('given_on', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute();
  return rows.map(described);
}

const identity = (body: DeclarationChange) => ({
  title: body.title,
  first_name: body.firstName,
  last_name: body.lastName,
  house: body.house,
  address: body.address,
  postcode: body.postcode,
  overseas: body.overseas,
  confirmed_on: body.confirmedOn,
});

export function declarationHandlers(deps: FundraisingDependencies) {
  const field = fieldProblem(deps);
  const refused = refusing(deps, fundraisingRefusals);

  async function readDeclaration(tx: Tx, declarationId: string): Promise<Declaration> {
    const row = await declarations(tx).where('id', '=', declarationId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return described(row);
  }

  async function recordDeclaration({
    tx,
    context,
    input: { body },
  }: Args<{ body: DeclarationInput }>): Promise<Declaration> {
    const today = await deps.today(tx);
    const donor = (await deps.supporters(tx, [body.donorId])).get(body.donorId);
    if (donor === undefined) throw field('donorId', fundraisingMessages.donor);
    if (donor.kind !== 'person') throw deps.refuse(409, fundraisingRefusals.declarationPerson);
    if (body.givenOn > today) throw field('givenOn', fundraisingMessages.givenOn);
    if (body.confirmedOn !== null && body.confirmedOn > today) {
      throw field('confirmedOn', fundraisingMessages.confirmedOn);
    }
    const reach = monthsAfter(body.givenOn, -12 * DECLARATION_YEARS_BACK);
    if (body.fromOn !== null && body.fromOn < reach) {
      throw field('fromOn', fundraisingMessages.fromOn);
    }
    if (body.giftId !== null) {
      const gift = await fundraisingDb(tx)
        .selectFrom('fundraising.gift')
        .select((eb) => ['donor_party_id', eb.cast<string>('received_on', 'text').as('received')])
        .where('id', '=', body.giftId)
        .where('status', '=', 'recorded')
        .executeTakeFirst();
      if (gift?.donor_party_id !== body.donorId || gift.received < reach) {
        throw field('giftId', fundraisingMessages.coveredGift);
      }
    }
    const row = {
      donor_party_id: body.donorId,
      way: body.way,
      given_on: body.givenOn,
      gift_id: body.giftId,
      from_on: body.fromOn,
      wording: body.wording,
      ...identity(body),
    };
    const { id } = await refused(() =>
      fundraisingDb(tx)
        .insertInto('fundraising.declaration')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...row,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'fundraising.declaration.recorded',
      entityId: id,
      changes: changesBetween('fundraising.declaration', {}, row, UNKEPT),
    });
    return readDeclaration(tx, id);
  }

  async function locked(tx: Tx, declarationId: string): Promise<Row> {
    const row = await declarations(tx)
      .where('id', '=', declarationId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.emptied_at !== null) throw deps.refuse(409, fundraisingRefusals.declarationEmptied);
    return row;
  }

  /** The latest gift claimed on under a declaration, or null where none was. */
  async function lastClaimed(tx: Tx, declarationId: string): Promise<string | null> {
    const row = await fundraisingDb(tx)
      .selectFrom('fundraising.claim_line')
      .select((eb) => eb.cast<string | null>(eb.fn.max('given_on'), 'text').as('last'))
      .where('declaration_id', '=', declarationId)
      .where('kind', '=', 'gift')
      .executeTakeFirst();
    return row?.last ?? null;
  }

  async function write(
    tx: Tx,
    context: Args<unknown>['context'],
    action: 'fundraising.declaration.changed' | 'fundraising.declaration.ended',
    before: Row,
    after: Partial<ReturnType<typeof identity>> & { ended_on?: string },
  ): Promise<void> {
    const changes = changesBetween('fundraising.declaration', before, after, UNKEPT);
    if (Object.keys(changes).length === 0) return;
    await fundraisingDb(tx)
      .updateTable('fundraising.declaration')
      .set({ ...after, updated_by: context.membership.id })
      .where('id', '=', before.id)
      .execute();
    const was = UNKEPT.flatMap((column) =>
      `fundraising.declaration.${column}` in changes
        ? [[`fundraising.declaration.${column}`, before[column]] as const]
        : [],
    );
    await context.audit.record({
      action,
      entityId: before.id,
      changes,
      ...(was.length === 0 ? {} : { earlier: Object.fromEntries(was) }),
    });
  }

  async function updateDeclaration({
    tx,
    context,
    input: { params, body },
  }: Args<DeclarationParams & { body: DeclarationChange }>): Promise<Declaration> {
    const before = await locked(tx, params.declarationId);
    const { confirmedOn } = body;
    if (
      confirmedOn === null
        ? // HMRC was told of gifts that only the confirmation covers.
          before.confirmed_on !== null && (await lastClaimed(tx, before.id)) !== null
        : before.way !== 'spoken' ||
          confirmedOn < before.given_on ||
          confirmedOn > (await deps.today(tx))
    ) {
      throw field('confirmedOn', fundraisingMessages.confirmedOn);
    }
    await write(tx, context, 'fundraising.declaration.changed', before, identity(body));
    return readDeclaration(tx, before.id);
  }

  async function endDeclaration({
    tx,
    context,
    input: { params, body },
  }: Args<DeclarationParams & { body: EndDeclaration }>): Promise<Declaration> {
    const before = await locked(tx, params.declarationId);
    if (before.ended_on !== null) throw deps.refuse(409, fundraisingRefusals.declarationEnded);
    if (body.endedOn > (await deps.today(tx))) {
      throw field('endedOn', fundraisingMessages.endedOn);
    }
    const claimed = await lastClaimed(tx, before.id);
    if (claimed !== null && (before.gift_id !== null || claimed >= body.endedOn)) {
      throw deps.refuse(409, fundraisingRefusals.declarationClaimed);
    }
    await write(tx, context, 'fundraising.declaration.ended', before, { ended_on: body.endedOn });
    return readDeclaration(tx, before.id);
  }

  return { readDeclaration, recordDeclaration, updateDeclaration, endDeclaration };
}
