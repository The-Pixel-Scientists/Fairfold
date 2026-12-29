// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which regular gift or pledge money counts towards, for a row of a file or
// a payment from a service.

import { promiseStanding } from '../contracts/index.ts';
import type { FundraisingDependencies, Tx } from './context.ts';
import { isLive, readPromises, type PromiseWork } from './promises.ts';
import { readSettings } from './settings.ts';

export interface PromiseFinder {
  /** The live promise an amount from this donor fits, counting what was found before it. */
  find(donorId: string, currency: string, amountMinor: number): string | null;
  /** Whether a promise is still being paid in this currency. */
  live(promiseId: string, currency: string): boolean;
}

export async function promiseFinder(
  deps: Pick<FundraisingDependencies, 'today'>,
  tx: Tx,
): Promise<PromiseFinder> {
  const { lateDays } = await readSettings(tx);
  const today = await deps.today(tx);
  const live = (await readPromises(tx, today, lateDays)).filter(isLive);
  const ofDonor = new Map<string, PromiseWork[]>();
  for (const work of live) {
    const key = `${work.donorId} ${work.currency}`;
    ofDonor.set(key, [...(ofDonor.get(key) ?? []), work]);
  }
  // Each earlier row counts, so a year of one regular gift goes on filling it.
  const counted = new Map<string, number>();
  return {
    find(donorId, currency, amountMinor) {
      const work = (ofDonor.get(`${donorId} ${currency}`) ?? []).find(({ id, facts }) => {
        if (facts.kind === 'regular') return facts.amountMinor === amountMinor;
        const receivedMinor = facts.receivedMinor + (counted.get(id) ?? 0);
        const { next } = promiseStanding({ ...facts, receivedMinor }, today, lateDays);
        return next?.amountMinor === amountMinor;
      });
      if (work === undefined) return null;
      counted.set(work.id, (counted.get(work.id) ?? 0) + amountMinor);
      return work.id;
    },
    live: (promiseId, currency) =>
      live.some((work) => work.id === promiseId && work.currency === currency),
  };
}
