// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The legal hold routes' handlers (#398, ADR 0070). A member places, reviews
// and lifts each hold (rule 9): passing its review date only marks it. The
// events hold the reason's code and the dates, never the details.

import type {
  LegalHold,
  LegalHoldInput,
  LegalHoldQuery,
  LegalHoldUpdate,
} from '../../contracts/index.ts';
import {
  changedColumns,
  isMissingReference,
  isRefusedByState,
  iso,
  privacyDb,
  refusals,
  type Args,
  type PrivacyDb,
  type PrivacyDependencies,
  type ReplayArgs,
} from '../context.ts';
import { decodeCursor, PAGE_SIZE, toPage } from '../page.ts';
import { clockEnv } from '../requests/read.ts';
import { privacyMessages } from '../../contracts/index.ts';
import { lockHolds } from './open.ts';

export interface HoldParams {
  readonly params: { readonly holdId: string };
}

const TABLE = 'privacy.legal_hold';

const selectHolds = (db: PrivacyDb) =>
  db
    .selectFrom('privacy.legal_hold as h')
    .select((eb) => [
      'h.id',
      'h.person_id',
      'h.reason',
      'h.details',
      eb.cast<string>('h.review_on', 'text').as('review_on'),
      'h.created_at',
      'h.created_by',
      'h.lifted_at',
      'h.lifted_by',
      'h.updated_at',
    ]);

type HoldRow = Awaited<ReturnType<ReturnType<typeof selectHolds>['executeTakeFirstOrThrow']>>;

const toHold = (
  row: HoldRow,
  names: ReadonlyMap<string, string | null>,
  today: string,
): LegalHold => ({
  id: row.id,
  personId: row.person_id,
  personName: names.get(row.person_id) ?? null,
  reason: row.reason as LegalHold['reason'],
  details: row.details ?? '',
  reviewOn: row.review_on,
  state: row.lifted_at !== null ? 'lifted' : row.review_on <= today ? 'review_due' : 'open',
  placedAt: iso(row.created_at),
  placedBy: row.created_by,
  liftedAt: row.lifted_at === null ? null : iso(row.lifted_at),
  liftedBy: row.lifted_by,
  updatedAt: iso(row.updated_at),
});

export function holdHandlers(deps: PrivacyDependencies) {
  async function read({ tx, context, input }: Args<HoldParams>): Promise<LegalHold> {
    const row = await selectHolds(privacyDb(tx))
      .where('h.id', '=', input.params.holdId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const { today } = await clockEnv(deps, tx, context);
    return toHold(row, await deps.personNames(tx, [row.person_id]), today);
  }

  function checkReview(reviewOn: string, today: string) {
    if (reviewOn > today) return;
    const message = privacyMessages.holdReview;
    throw deps.refuse(400, message, [{ field: 'body.reviewOn', message }]);
  }

  /** The hold, locked, if it is there and still open. */
  async function openHold({ tx, input }: Args<HoldParams>): Promise<HoldRow> {
    const row = await selectHolds(privacyDb(tx))
      .where('h.id', '=', input.params.holdId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.lifted_at !== null) throw deps.refuse(409, refusals.holdLifted);
    return row;
  }

  async function listLegalHolds({ tx, context, input }: Args<{ query: LegalHoldQuery }>) {
    const { state, personId, cursor } = input.query;
    const offset = decodeCursor(cursor);
    if (offset === null) throw deps.refuse(400, refusals.page);
    const { today } = await clockEnv(deps, tx, context);
    let query = selectHolds(privacyDb(tx));
    if (personId !== undefined) query = query.where('h.person_id', '=', personId);
    if (state === 'lifted') query = query.where('h.lifted_at', 'is not', null);
    if (state === 'open' || state === 'review_due') query = query.where('h.lifted_at', 'is', null);
    if (state === 'review_due') query = query.where('h.review_on', '<=', today);
    const rows = await query
      .orderBy('h.lifted_at', (order) => order.desc().nullsFirst())
      .orderBy('h.review_on')
      .orderBy('h.id')
      .limit(PAGE_SIZE + 1)
      .offset(offset)
      .execute();
    const { items, nextCursor } = toPage(rows, offset);
    const names = await deps.personNames(tx, [...new Set(items.map((row) => row.person_id))]);
    return {
      holds: items.map((row) => {
        const {
          id,
          personId: held,
          personName,
          reason,
          reviewOn,
          state: is,
          placedAt,
          liftedAt,
        } = toHold(row, names, today);
        return { id, personId: held, personName, reason, reviewOn, state: is, placedAt, liftedAt };
      }),
      nextCursor,
    };
  }

  async function placeLegalHold({
    tx,
    context,
    input,
  }: Args<{ body: LegalHoldInput }>): Promise<LegalHold> {
    const { personId, reason, details, reviewOn } = input.body;
    const { today } = await clockEnv(deps, tx, context);
    checkReview(reviewOn, today);
    const actor = context.membership.id;
    // An erasure of theirs under way finishes first, and then there is nobody to hold.
    await lockHolds(tx, [personId]);
    let id: string;
    try {
      ({ id } = await privacyDb(tx)
        .insertInto(TABLE)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          person_id: personId,
          reason,
          details: details === '' ? null : details,
          review_on: reviewOn,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      // A person who is missing, in another tenant or erased reads the same.
      if (isMissingReference(error) || isRefusedByState(error)) {
        const message = refusals.person;
        throw deps.refuse(400, message, [{ field: 'body.personId', message }]);
      }
      throw error;
    }
    await context.audit.record({
      action: 'privacy.legal_hold.placed',
      entityId: id,
      changes: {
        [`${TABLE}.reason`]: { after: reason },
        [`${TABLE}.review_on`]: { after: reviewOn },
      },
    });
    return read({ tx, context, input: { params: { holdId: id } } });
  }

  async function getLegalHold(args: Args<HoldParams>): Promise<LegalHold> {
    const hold = await read(args);
    await args.context.audit.read({ action: 'privacy.legal_hold.viewed', entityId: hold.id });
    return hold;
  }

  async function updateLegalHold(
    args: Args<HoldParams & { body: LegalHoldUpdate }>,
  ): Promise<LegalHold> {
    const { tx, context, input } = args;
    const { reason, reviewOn } = input.body;
    const details = input.body.details === '' ? null : input.body.details;
    const found = await openHold(args);
    const { today } = await clockEnv(deps, tx, context);
    if (reviewOn !== found.review_on) checkReview(reviewOn, today);
    const after = { reason, review_on: reviewOn, details };
    const changes = changedColumns(TABLE, found, after, ['reason', 'review_on'], ['details']);
    if (Object.keys(changes).length > 0) {
      await privacyDb(tx)
        .updateTable(TABLE)
        .set({ ...after, updated_by: context.membership.id })
        .where('id', '=', found.id)
        .execute();
      await context.audit.record({
        action: 'privacy.legal_hold.updated',
        entityId: found.id,
        changes,
      });
    }
    return read(args);
  }

  async function liftLegalHold(args: Args<HoldParams>): Promise<LegalHold> {
    const { tx, context } = args;
    const found = await openHold(args);
    const actor = context.membership.id;
    await privacyDb(tx)
      .updateTable(TABLE)
      .set({ lifted_by: actor, updated_by: actor })
      .where('id', '=', found.id)
      .execute();
    await context.audit.record({
      action: 'privacy.legal_hold.lifted',
      entityId: found.id,
      changes: { [`${TABLE}.lifted_by`]: { before: null, after: actor } },
    });
    return read(args);
  }

  /** A replayed placing or lifting answers with the hold as it reads now, and writes nothing. */
  const replayHold = ({ tx, context, id }: ReplayArgs<unknown>) =>
    id === null
      ? Promise.reject(deps.notFound())
      : read({ tx, context, input: { params: { holdId: id } } });

  return {
    listLegalHolds,
    placeLegalHold,
    getLegalHold,
    updateLegalHold,
    liftLegalHold,
    replayHold,
  };
}
