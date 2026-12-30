// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Erases one tenant's erased people again after a restore (ADR 0027,
// "Re-apply"; ADR 0011, step 10), in the caller's transaction, which carries
// the tenant and runs as app_worker in restore mode. The restored ledger is
// the only list it works from.
//
// app.reapply_erasure_ledger() goes first: it erases each listed party that
// is present, removes their membership, destroys their key and clears their
// applications' answers and files. Every module's own contribution then runs
// for each of those parties, the same code the erasure job runs, so a tool
// cannot be erased by a request and forgotten by a restore. Only party's is
// left out: it needs a running request, and the first step did its work.
//
// Each ledger row names one party, so a contribution gets that party alone,
// never the merge set the restored data may still show. Contributions change
// nothing the second time, so a run may be repeated. A legal hold (ADR 0070)
// is not asked about: the person was erased once already, and a hold the
// restored data still shows was lifted before that.

import type { Transaction } from '@pixel-scientists/db';
import type {
  ErasureCounts,
  ErasureSubject,
} from '@pixel-scientists/domain/platform/subject-access';

import { recordAudit } from '../../audit/writer.ts';
import type { ErasureDependencies } from './job.ts';
import { linkSubjects, runErasure, type Contribution } from './registry.ts';
import { countsAsChanges } from './status.ts';

type Tables = Record<string, Record<string, unknown>>;

/** What app.reapply_erasure_ledger() counts. */
export interface LedgerCounts {
  readonly entries: number;
  readonly re_erased: number;
  readonly keys_destroyed: number;
  readonly absent: number;
  readonly memberships_removed: number;
  readonly answers_cleared: number;
  readonly files_erased: number;
}

export interface Reapplied {
  readonly ledger: LedgerCounts;
  /** Rows the tools changed, by table. */
  readonly tools: ErasureCounts;
}

/** A tool's contribution failed. Its cause may repeat a value, so it is never printed. */
export class ToolFailed extends Error {
  override name = 'ToolFailed';
  readonly module: Contribution['module'];

  constructor(module: Contribution['module'], cause: unknown) {
    super(`The ${module} module could not erase its data again.`, { cause });
    this.module = module;
  }
}

export async function reapplyErasures(
  trx: Transaction<unknown>,
  deps: Pick<ErasureDependencies, 'contributions' | 'target'>,
  restoreRequestId: string,
): Promise<Reapplied> {
  const listed = await trx
    .$extendTables<Tables>()
    .selectFrom('app.erasure_ledger')
    .select('subject_party_id')
    .where('kind', '=', 'party_erased')
    .orderBy('erased_at')
    .orderBy('id')
    .execute();
  // Read before anything is erased, as the job does: a contribution may match
  // by the values the restored data still holds. A party the restore lacks
  // has no rows in any tool.
  const subjects: ErasureSubject[] = [];
  for (const { subject_party_id } of listed) {
    const partyId = String(subject_party_id);
    const target = await deps.target(trx, partyId);
    const subject = target?.subjects.find((each) => each.partyId === partyId);
    if (subject) subjects.push(subject);
  }
  for (const tool of deps.contributions) {
    try {
      await linkSubjects(trx, [tool], subjects);
    } catch (error) {
      throw new ToolFailed(tool.module, error);
    }
  }

  const { ledger } = await trx
    .selectNoFrom((eb) => eb.fn<LedgerCounts>('app.reapply_erasure_ledger', []).as('ledger'))
    .executeTakeFirstOrThrow();

  const tools = deps.contributions.filter(({ module }) => module !== 'party');
  const total: Record<string, number> = {};
  for (const tool of tools) {
    for (const subject of subjects) {
      let counts: ErasureCounts;
      try {
        counts = await runErasure(trx, [tool], [subject]);
      } catch (error) {
        throw new ToolFailed(tool.module, error);
      }
      for (const [table, count] of Object.entries(counts)) {
        total[table] = (total[table] ?? 0) + count;
      }
    }
  }
  await recordAudit(
    trx,
    { kind: 'system', requestId: restoreRequestId },
    {
      action: 'platform.erasure.reapplied',
      entityId: restoreRequestId,
      changes: countsAsChanges(total),
    },
  );
  return { ledger, tools: total };
}
