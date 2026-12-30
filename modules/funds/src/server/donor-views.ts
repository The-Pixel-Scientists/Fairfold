// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a fund's donor said about an application or award (ADR 0133). Staff
// record it, before the award is decided or after. It stops nothing: it
// warns whoever chooses the fund.

import {
  fundsMessages,
  fundsRefusals,
  type DonorViewInput,
  type DonorViews,
} from '../contracts/index.ts';
import { readFundRecords, readViews, standingViews } from './book.ts';
import {
  fieldProblem,
  fundsDb,
  isErasedParty,
  type Args,
  type FundsDependencies,
  type Tx,
  type UseSource,
} from './context.ts';

export interface AwardParams {
  readonly params: { readonly awardId: string };
}

export function donorViewHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function sourceOf(tx: Tx, id: string): Promise<UseSource> {
    const source = await deps.source(tx, id);
    if (source === null) throw deps.notFound();
    return source;
  }

  async function read(tx: Tx, source: UseSource, id: string): Promise<DonorViews> {
    const funds = await readFundRecords(tx);
    const views = await readViews(tx, { source, id });
    const standing = new Set([...standingViews(views, funds).values()].map((view) => view.id));
    const given = [...funds.values()].filter(
      ({ closedAt, donorId }) => closedAt === null && donorId !== null,
    );
    const donors = await deps.partyNames(tx, [
      ...new Set([
        ...views.map(({ donorId }) => donorId),
        ...given.flatMap(({ donorId }) => (donorId === null ? [] : [donorId])),
      ]),
    ]);
    const members = await deps.memberNames(tx, [...new Set(views.map(({ addedBy }) => addedBy))]);
    return {
      views: views.map((view) => ({
        id: view.id,
        fund: { id: view.fundId, name: funds.get(view.fundId)?.name ?? '' },
        donor: donors.get(view.donorId) ?? '',
        answer: view.answer,
        on: view.on,
        note: view.note,
        latest: standing.has(view.id),
        addedBy: members.get(view.addedBy) ?? null,
        addedAt: view.addedAt,
      })),
      funds: given.map(({ id: fundId, name, donorId, askDonor }) => ({
        id: fundId,
        name,
        donor: donors.get(donorId ?? '') ?? '',
        asked: askDonor,
      })),
    };
  }

  async function listDonorViews({ tx, input }: Args<AwardParams>): Promise<DonorViews> {
    const { awardId } = input.params;
    return read(tx, await sourceOf(tx, awardId), awardId);
  }

  async function addDonorView({
    tx,
    context,
    input,
  }: Args<AwardParams & { body: DonorViewInput }>): Promise<DonorViews> {
    const { awardId } = input.params;
    const { fundId, answer, on, note } = input.body;
    const source = await sourceOf(tx, awardId);
    const fund = await fundsDb(tx)
      .selectFrom('funds.fund')
      .select(['donor_party_id', 'closed_at'])
      .where('id', '=', fundId)
      .executeTakeFirst();
    const donor = fund?.donor_party_id ?? null;
    if (fund === undefined || fund.closed_at !== null || donor === null) {
      throw field('fundId', fundsMessages.donorFund);
    }
    if (on > (await deps.today(tx))) throw field('on', fundsMessages.entryDay);
    try {
      await fundsDb(tx)
        .insertInto('funds.donor_view')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          donor_party_id: donor,
          source_module: source.module,
          source_kind: source.kind,
          source_id: awardId,
          answer,
          given_on: on,
          note,
          created_by: context.membership.id,
        }))
        .execute();
    } catch (error) {
      if (isErasedParty(error)) throw field('fundId', fundsMessages.donorFund);
      throw error;
    }
    await context.audit.record({
      action: 'funds.fund.donor_view_added',
      entityId: fundId,
      changes: {
        'funds.donor_view.source_id': { after: awardId },
        'funds.donor_view.answer': { after: answer },
        'funds.donor_view.given_on': { after: on },
        ...(note === '' ? {} : { 'funds.donor_view.note': {} }),
      },
    });
    return read(tx, source, awardId);
  }

  async function removeDonorView({
    tx,
    context,
    input,
  }: Args<{ params: { awardId: string; viewId: string } }>): Promise<DonorViews> {
    const { awardId, viewId } = input.params;
    const source = await sourceOf(tx, awardId);
    const db = fundsDb(tx);
    const row = await db
      .selectFrom('funds.donor_view')
      .select(['fund_id', 'answer', 'removed_at'])
      .where('id', '=', viewId)
      .where('source_module', '=', source.module)
      .where('source_kind', '=', source.kind)
      .where('source_id', '=', awardId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.removed_at !== null) throw deps.refuse(409, fundsRefusals.viewRemoved);
    await db
      .updateTable('funds.donor_view')
      // The database sets the time itself.
      .set({ removed_at: new Date(), removed_by: context.membership.id })
      .where('id', '=', viewId)
      .execute();
    await context.audit.record({
      action: 'funds.fund.donor_view_removed',
      entityId: row.fund_id,
      changes: {
        'funds.donor_view.source_id': { before: awardId },
        'funds.donor_view.answer': { before: row.answer },
      },
    });
    return read(tx, source, awardId);
  }

  return { listDonorViews, addDonorView, removeDonorView };
}
