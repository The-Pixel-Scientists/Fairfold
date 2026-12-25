// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a certificate of membership says (ADR 0078). It is made when it is
// asked for, from the record as it stands, and never kept, so one that says
// something else is out of date and not wrong. Only somebody whose term is
// running has one: it says when that ends, and nothing about money.

import { helpers, type MembershipDependencies, type Tx } from './context.ts';
import { latestOf, memberReads, standingFor, type MemberRow } from './rows.ts';
import { gradesById, readRules, type RulesRow } from './settings.ts';

/** Whether a member can have one now. */
export const hasCertificate = (
  row: MemberRow,
  rules: Pick<RulesRow, 'certificates' | 'grace_days'> | null,
  today: string,
): boolean =>
  rules !== null && rules.certificates && standingFor(row, today, rules.grace_days) === 'current';

export function certificates(deps: MembershipDependencies) {
  const { refuse, today: todayFor } = helpers(deps);
  const reads = memberReads(deps);

  return async (tx: Tx, row: MemberRow) => {
    const rules = await readRules(tx);
    const today = await todayFor(tx);
    const party = (await reads.parties(tx, [row])).get(row.id);
    if (rules === null || !party?.name || !party.current) throw deps.notFound();
    if (!hasCertificate(row, rules, today)) throw refuse('noCertificate');
    const pdf = await deps.certificatePdf(tx, {
      name: party.name,
      grade: row.grade_name,
      number: row.number,
      postNominals: (await gradesById(tx)).get(row.grade_id)?.postNominals ?? '',
      joinedOn: row.joined_on,
      endsOn: latestOf(row).endsOn,
      words: rules.certificate_words,
      signer: rules.certificate_signer,
      madeOn: today,
    });
    if (pdf === null) throw refuse('certificateLetters');
    return pdf;
  };
}
