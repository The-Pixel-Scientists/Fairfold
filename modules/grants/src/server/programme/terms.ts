// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's standard agreement terms (migration 0575, #736), matched with
// their contracts in apps/api/src/modules.ts. The audit records that they
// changed, never the words.

import type { ProgrammeTerms, ProgrammeTermsInput } from '../../contracts/index.ts';
import type { AwardContext } from '../award/handlers.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { Tx } from './tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type TermsTables = {
  'grants.programme_terms': {
    id: Generated<string>;
    tenant_id: string;
    programme_id: string;
    terms: string;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.programme': { id: string };
  'grants.round': { id: string; programme_id: string };
  'grants.application': { id: string; round_id: string };
};

const termsDb = (tx: Tx) => tx.$extendTables<TermsTables>();

type Args<I> = { readonly tx: Tx; readonly context: AwardContext; readonly input: I };
type OneProgramme = { params: { programmeId: string } };

const TERMS = 'grants.programme_terms.id';

/** The standard terms of the programme an application is to; empty where it has none. */
export async function standardTermsFor(tx: Tx, applicationId: string): Promise<string> {
  const row = await termsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme_terms as t', 't.programme_id', 'r.programme_id')
    .select('t.terms')
    .where('a.id', '=', applicationId)
    .executeTakeFirst();
  return row?.terms ?? '';
}

export function programmeTermsHandlers(deps: Pick<MessageDependencies, 'notFound'>) {
  const selectTerms = (tx: Tx, programmeId: string) =>
    termsDb(tx)
      .selectFrom('grants.programme_terms')
      .select(['id', 'terms', 'updated_at'])
      .where('programme_id', '=', programmeId)
      .executeTakeFirst();

  async function view(tx: Tx, programmeId: string): Promise<ProgrammeTerms> {
    const row = await selectTerms(tx, programmeId);
    return { terms: row?.terms ?? '', updatedAt: row?.updated_at.toISOString() ?? null };
  }

  async function getProgrammeTerms({ tx, input }: Args<OneProgramme>): Promise<ProgrammeTerms> {
    const { programmeId } = input.params;
    const programme = await termsDb(tx)
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    return view(tx, programmeId);
  }

  async function saveProgrammeTerms({
    tx,
    context,
    input,
  }: Args<OneProgramme & { body: ProgrammeTermsInput }>): Promise<ProgrammeTerms> {
    const { programmeId } = input.params;
    const { terms } = input.body;
    const db = termsDb(tx);
    const programme = await db
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const before = await selectTerms(tx, programmeId);
    if ((before?.terms ?? '') === terms) return view(tx, programmeId);

    const values = { terms, updated_by: context.membership.id };
    const { id } =
      before === undefined
        ? await db
            .insertInto('grants.programme_terms')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              programme_id: programmeId,
              ...values,
              created_by: context.membership.id,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('grants.programme_terms')
            .set(values)
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.programme.terms_changed',
      entityId: programmeId,
      changes: { [TERMS]: before === undefined ? { after: id } : { before: id, after: id } },
    });
    return view(tx, programmeId);
  }

  return { getProgrammeTerms, saveProgrammeTerms };
}
