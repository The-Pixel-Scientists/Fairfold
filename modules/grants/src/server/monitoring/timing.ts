// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When equality monitoring closes for one application, by the database's
// clock (ADR 0032): the contract's two rules, so what the applicant is told
// and what the server enforces cannot drift apart.

import {
  monitoringClosingTime,
  shownMonitoringClosingTime,
  type AdjustmentTiming,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { monitoringDb } from './tables.ts';

export interface MonitoringTiming {
  /** The later of the round's closing time and any extension in it: what the server enforces. */
  readonly closed: boolean;
  /** The round's closing time and the application's own extensions only: what the applicant is shown. */
  readonly shownClosesAt: Date;
}

export async function monitoringTiming(
  tx: Tx,
  application: {
    readonly id: string;
    readonly roundId: string;
    readonly organisationId: string | null;
  },
  round: { readonly closesAt: Date },
): Promise<MonitoringTiming> {
  const db = monitoringDb(tx);
  const rows = await db
    .selectFrom('grants.adjustment')
    .select(['round_id', 'organisation_id', 'application_id', 'kind', 'closes_at', 'revoked_at'])
    .where('round_id', '=', application.roundId)
    .where('kind', '=', 'deadline_extension')
    .execute();
  const timings: AdjustmentTiming[] = rows.map((row) => ({
    roundId: row.round_id,
    organisationId: row.organisation_id,
    applicationId: row.application_id,
    kind: row.kind,
    closesAt: row.closes_at,
    revoked: row.revoked_at !== null,
  }));
  const { now } = await db
    .selectNoFrom((eb) => eb.fn<Date>('now', []).as('now'))
    .executeTakeFirstOrThrow();
  return {
    closed:
      now >= monitoringClosingTime({ id: application.roundId, closesAt: round.closesAt }, timings),
    shownClosesAt: shownMonitoringClosingTime(
      {
        roundId: application.roundId,
        organisationId: application.organisationId,
        id: application.id,
        roundClosesAt: round.closesAt,
      },
      timings,
    ),
  };
}
