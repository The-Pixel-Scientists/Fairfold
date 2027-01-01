// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The periods budgets are set for. The database refuses two that share a
// day, and a change to a closed one's dates.

import {
  fundsRefusals,
  type Period,
  type PeriodInput,
  type PeriodList,
} from '../contracts/index.ts';
import {
  changesBetween,
  constraintOf,
  fundsDb,
  iso,
  isoOrNull,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';

/** Every period, latest first. */
export async function readPeriods(tx: Tx, today: string): Promise<Period[]> {
  const rows = await fundsDb(tx)
    .selectFrom('funds.period')
    .select((eb) => [
      'id',
      'name',
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string>('ends_on', 'text').as('ends_on'),
      'closed_at',
      'updated_at',
    ])
    .orderBy('funds.period.starts_on', 'desc')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    closedAt: isoOrNull(row.closed_at),
    updatedAt: iso(row.updated_at),
    current: row.starts_on <= today && today <= row.ends_on,
  }));
}

/** The period asked for, or the one today falls in, or the latest that has started, or the first. */
export function choosePeriod(
  deps: FundsDependencies,
  periods: readonly Period[],
  today: string,
  asked: string | undefined,
): Period | null {
  if (asked !== undefined) {
    const found = periods.find((period) => period.id === asked);
    if (found === undefined) throw deps.notFound();
    return found;
  }
  return (
    periods.find((period) => period.current) ??
    periods.find((period) => period.startsOn <= today) ??
    periods.at(-1) ??
    null
  );
}

const refusals: Readonly<Record<string, string>> = {
  period_name_once: fundsRefusals.periodNameTaken,
  period_overlap: fundsRefusals.periodOverlap,
  period_closed: fundsRefusals.periodClosed,
};

export function periodHandlers(deps: FundsDependencies) {
  async function refused<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      const detail = refusals[constraintOf(error) ?? ''];
      throw detail === undefined ? error : deps.refuse(409, detail);
    }
  }

  async function readPeriod(tx: Tx, periodId: string): Promise<Period> {
    const found = (await readPeriods(tx, await deps.today(tx))).find(({ id }) => id === periodId);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function listPeriods({ tx }: Args<unknown>): Promise<PeriodList> {
    return { periods: await readPeriods(tx, await deps.today(tx)) };
  }

  const getPeriod = ({ tx, input }: Args<{ params: { periodId: string } }>) =>
    readPeriod(tx, input.params.periodId);

  async function createPeriod({
    tx,
    context,
    input,
  }: Args<{ body: PeriodInput }>): Promise<Period> {
    const { name, startsOn, endsOn } = input.body;
    const values = { name, starts_on: startsOn, ends_on: endsOn };
    const { id } = await refused(() =>
      fundsDb(tx)
        .insertInto('funds.period')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'funds.period.created',
      entityId: id,
      changes: changesBetween('funds.period', {}, values),
    });
    return readPeriod(tx, id);
  }

  async function updatePeriod({
    tx,
    context,
    input,
  }: Args<{ params: { periodId: string }; body: PeriodInput }>): Promise<Period> {
    const { periodId } = input.params;
    const before = await readPeriod(tx, periodId);
    const { name, startsOn, endsOn } = input.body;
    const values = { name, starts_on: startsOn, ends_on: endsOn };
    const changes = changesBetween(
      'funds.period',
      { name: before.name, starts_on: before.startsOn, ends_on: before.endsOn },
      values,
    );
    if (Object.keys(changes).length === 0) return before;
    if (before.closedAt !== null) throw deps.refuse(409, fundsRefusals.periodClosed);
    await refused(() =>
      fundsDb(tx)
        .updateTable('funds.period')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', periodId)
        .execute(),
    );
    await context.audit.record({ action: 'funds.period.changed', entityId: periodId, changes });
    return readPeriod(tx, periodId);
  }

  const setClosed =
    (closed: boolean) =>
    async ({ tx, context, input }: Args<{ params: { periodId: string } }>): Promise<Period> => {
      const { periodId } = input.params;
      const before = await readPeriod(tx, periodId);
      if ((before.closedAt !== null) === closed) return before;
      await fundsDb(tx)
        .updateTable('funds.period')
        // The database sets the time itself.
        .set({ closed_at: closed ? new Date() : null, updated_by: context.membership.id })
        .where('id', '=', periodId)
        .execute();
      await context.audit.record({
        action: closed ? 'funds.period.closed' : 'funds.period.reopened',
        entityId: periodId,
      });
      return readPeriod(tx, periodId);
    };

  return {
    listPeriods,
    getPeriod,
    createPeriod,
    updatePeriod,
    closePeriod: setClosed(true),
    reopenPeriod: setClosed(false),
  };
}
