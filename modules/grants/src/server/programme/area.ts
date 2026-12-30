// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a programme funds (migration 0531, ADR 0116), matched with its
// contracts in apps/api/src/modules.ts. The words and postcodes are about
// places, never a person, so the audit records both.

import type { ProgrammeArea, ProgrammeAreaInput } from '../../contracts/index.ts';
import type { AwardContext } from '../award/handlers.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { Tx } from './tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type AreaTables = {
  'grants.programme_area': {
    id: Generated<string>;
    tenant_id: string;
    programme_id: string;
    words: string;
    postcodes: string[];
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.programme': { id: string };
};

const areaDb = (tx: Tx) => tx.$extendTables<AreaTables>();

type Args<I> = { readonly tx: Tx; readonly context: AwardContext; readonly input: I };
type OneProgramme = { params: { programmeId: string } };

const WORDS = 'grants.programme_area.words';
const POSTCODES = 'grants.programme_area.postcodes';

export function programmeAreaHandlers(deps: Pick<MessageDependencies, 'notFound'>) {
  const selectArea = (tx: Tx, programmeId: string) =>
    areaDb(tx)
      .selectFrom('grants.programme_area')
      .select(['id', 'words', 'postcodes', 'updated_at'])
      .where('programme_id', '=', programmeId)
      .executeTakeFirst();

  async function view(tx: Tx, programmeId: string): Promise<ProgrammeArea> {
    const row = await selectArea(tx, programmeId);
    return {
      words: row?.words ?? '',
      postcodes: row?.postcodes ?? [],
      updatedAt: row?.updated_at.toISOString() ?? null,
    };
  }

  async function getProgrammeArea({ tx, input }: Args<OneProgramme>): Promise<ProgrammeArea> {
    const { programmeId } = input.params;
    const programme = await areaDb(tx)
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    return view(tx, programmeId);
  }

  async function saveProgrammeArea({
    tx,
    context,
    input,
  }: Args<OneProgramme & { body: ProgrammeAreaInput }>): Promise<ProgrammeArea> {
    const { programmeId } = input.params;
    const { words, postcodes } = input.body;
    const db = areaDb(tx);
    const programme = await db
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    const before = await selectArea(tx, programmeId);
    const was = { words: before?.words ?? '', postcodes: before?.postcodes ?? [] };
    const same = was.words === words && was.postcodes.join() === postcodes.join();
    if (same) return view(tx, programmeId);

    const values = { words, postcodes: [...postcodes], updated_by: context.membership.id };
    if (before === undefined) {
      await db
        .insertInto('grants.programme_area')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          programme_id: programmeId,
          ...values,
          created_by: context.membership.id,
        }))
        .execute();
    } else {
      await db
        .updateTable('grants.programme_area')
        .set(values)
        .where('id', '=', before.id)
        .execute();
    }
    await context.audit.record({
      action: 'grants.programme.area_changed',
      entityId: programmeId,
      changes: {
        ...(was.words === words ? {} : { [WORDS]: { before: was.words, after: words } }),
        ...(was.postcodes.join() === postcodes.join()
          ? {}
          : { [POSTCODES]: { before: was.postcodes.join(' '), after: postcodes.join(' ') } }),
      },
    });
    return view(tx, programmeId);
  }

  return { getProgrammeArea, saveProgrammeArea };
}
