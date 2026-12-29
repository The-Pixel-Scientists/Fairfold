// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A donor's statement of their fund between two days (ADR 0133), worked out
// from the same entries as the fund's own page and stored nowhere. It is
// made to be given away, so it names no other giver and no person a grant
// was made to.

import { addDays } from '@pixel-scientists/domain/platform';

import {
  fundsMessages,
  fundsRefusals,
  spendable,
  statementSums,
  type FundFlow,
  type Statement,
} from '../contracts/index.ts';
import { movedAll, readBook, type FundedUse } from './book.ts';
import { readFundCharges } from './charges.ts';
import { fundsDb, type Args, type FundsDependencies } from './context.ts';

type Award = Statement['awards'][number];

const sum = (flows: readonly FundFlow[]) =>
  flows.reduce((all, { amountMinor }) => all + amountMinor, 0);

/** A fund's part of one award between two days. None where it had nothing to do with them. */
function awardIn({ use, flows }: FundedUse, fundId: string, from: string, to: string): Award[] {
  const parts = flows.filter((flow) => flow.fundId === fundId);
  if (parts.length === 0) return [];
  const of = (state: FundFlow['state'], when: (on: string) => boolean = () => true) =>
    sum(parts.filter((flow) => flow.state === state && when(flow.on ?? '')));
  const within = (on: string) => on >= from && on <= to;
  const { awardedOn } = use;
  const paid = parts.some(({ state, on }) => state !== 'promised' && within(on ?? ''));
  // One awarded since those days owed nothing then. What has been paid since was still to pay.
  // An award can be told to its grantee after its first payment, where it came from another system.
  const awarded =
    awardedOn === null ||
    awardedOn <= to ||
    parts.some(({ state, on }) => state === 'spent' && on !== null && on <= to);
  const toPayMinor = awarded ? of('promised') + of('spent', (on) => on > to) : 0;
  if (!paid && toPayMinor === 0 && (awardedOn === null || !within(awardedOn))) return [];
  return [
    {
      id: use.id,
      name: use.individual ? null : use.name,
      programme: use.programme?.title ?? null,
      awardedOn,
      awardMinor: of('spent') + of('promised'),
      paidMinor: of('spent', within) - of('returned', within),
      toPayMinor,
    },
  ];
}

export function statementHandlers(deps: FundsDependencies) {
  async function getFundStatement({
    tx,
    input,
  }: Args<{
    params: { fundId: string };
    query: { from: string; to: string };
  }>): Promise<Statement> {
    const { fundId } = input.params;
    const { from, to } = input.query;
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    if (to > book.today) {
      throw deps.refuse(400, fundsMessages.statementPast, [
        { field: 'query.to', message: fundsMessages.statementPast },
      ]);
    }
    const sums = statementSums(
      { before: addDays(from, -1), to },
      book.figuresOf(fundId),
      movedAll(book, fundId),
      fund.keepsCapital,
    );
    if (sums === null) throw deps.refuse(409, fundsRefusals.statementStart);
    const { restriction } = await fundsDb(tx)
      .selectFrom('funds.fund')
      .select('restriction')
      .where('id', '=', fundId)
      .executeTakeFirstOrThrow();
    const donor =
      fund.donorId === null
        ? null
        : ((await deps.partyNames(tx, [fund.donorId])).get(fund.donorId) ?? '');
    const rules = new Map(
      (await readFundCharges(tx, book.funds)).map(({ id, rule }) => [id, rule.name]),
    );
    const awards = book.uses
      .flatMap((use) => awardIn(use, fundId, from, to))
      .toSorted(
        (a, b) => b.awardMinor - a.awardMinor || (a.name ?? '').localeCompare(b.name ?? ''),
      );
    const promisedMinor = awards.reduce((all, { toPayMinor }) => all + toPayMinor, 0);
    const mayMinor = spendable(sums.closing, fund.keepsCapital);
    return {
      fund: { id: fundId, name: fund.name, restriction, donor, keepsCapital: fund.keepsCapital },
      currency: fund.currency,
      from,
      to,
      opening: sums.opening,
      lines: [...sums.lines],
      closing: sums.closing,
      differences: [...sums.differences],
      charges: book
        .entriesOf(fundId)
        .filter(
          (entry) =>
            entry.fundId === fundId &&
            entry.kind === 'charge' &&
            entry.on >= from &&
            entry.on <= to,
        )
        .toReversed()
        .map((entry) => ({
          on: entry.on,
          // One taken by hand says what it is for in its note.
          name: entry.due === null ? entry.note : (rules.get(entry.due.fundChargeId) ?? ''),
          from: entry.due?.from ?? null,
          to: entry.due?.to ?? null,
          amountMinor: entry.amountMinor,
        })),
      awards,
      promisedMinor,
      freeMinor: mayMinor === null ? null : mayMinor - promisedMinor,
    };
  }

  return { getFundStatement };
}
