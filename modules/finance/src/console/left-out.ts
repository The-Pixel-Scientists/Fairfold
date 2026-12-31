// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a run could not take, from the page that made it to the run's own
// page (#1141). The API tells it once, as the run is made, so it is kept here
// until the browser reads the console again.

import type { PaymentRequest, PaymentRunCreated } from '../contracts/index.ts';
import { skipReasons } from '../contracts/index.ts';

export interface LeftOut {
  readonly runId: string;
  /** One line for each payment and why: who it is to, how much and the reason. */
  readonly lines: readonly {
    readonly id: string;
    /** Null where the list on the page was cut short, so the payment was not on it. */
    readonly payment: Pick<PaymentRequest, 'payeeName' | 'amountMinor' | 'currency'> | null;
    readonly why: string;
  }[];
}

let last: LeftOut | null = null;

export function keepLeftOut(
  { id, skipped }: Pick<PaymentRunCreated, 'id' | 'skipped'>,
  waiting: readonly PaymentRequest[],
): void {
  last = {
    runId: id,
    lines: skipped.map(({ requestId, reason }) => ({
      id: requestId,
      payment: waiting.find((request) => request.id === requestId) ?? null,
      why: skipReasons[reason],
    })),
  };
}

export const leftOutOf = (runId: string): LeftOut['lines'] =>
  last?.runId === runId ? last.lines : [];
