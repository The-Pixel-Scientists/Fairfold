// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Demo: a random audit sample, part worked through.
//
// The grants team drew six of this year's larger grants to check, by the same
// rule the console uses (the SHA-256 of the seed, a colon and the grant's id,
// lowest first), so drawing again with the seed shows the same grants. Three
// are done: one clean, one with something to follow up, and one in hand.

import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';

const SEED = 'hollinsea-year-end-check';
const SIZE = 6;
const MIN_AWARD_MINOR = 500_000;

const rankOf = (applicationId: string) =>
  createHash('sha256').update(`${SEED}:${applicationId}`).digest('hex');

const RESULTS = [
  {
    outcome: 'no_issues',
    note: 'Receipts match the spending report. Saw the sessions running on a visit in November.',
  },
  {
    outcome: 'issues_found',
    note: 'Two invoices for room hire are in a trustee’s name. Asked the group for the hall’s own receipts and a note from the treasurer.',
  },
  { outcome: 'in_progress', note: 'Bank statements asked for; due back after Christmas.' },
] as const;

export async function writeAudits(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const year = new Date().getUTCFullYear();
  const { rows } = await client.query<{ id: string }>(
    `SELECT a.id
       FROM grants.decision d
       JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.amount_minor IS NOT NULL
        AND d.released_at IS NOT NULL AND d.amount_minor >= $2
        AND extract(year FROM d.recorded_at AT TIME ZONE 'UTC') = $3`,
    [tenantId, MIN_AWARD_MINOR, year],
  );
  if (rows.length === 0) return;
  const picks = rows
    .map(({ id }) => ({ id, rank: rankOf(id) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .slice(0, SIZE);
  const manager = writer.member('programme_manager');
  const sample = await insert('grants.audit_sample', {
    tenant_id: tenantId,
    title: `Year-end check of ${String(year)} grants over £5,000`,
    rules: JSON.stringify({
      programmeId: null,
      decidedYear: year,
      minAwardMinor: MIN_AWARD_MINOR,
      maxAwardMinor: null,
    }),
    method: 'sha256_rank_v1',
    seed: SEED,
    requested: SIZE,
    population: rows.length,
    drawn_by: manager,
  });
  for (const [index, pick] of picks.entries()) {
    const result = RESULTS[index];
    await insert('grants.audit_sample_grant', {
      tenant_id: tenantId,
      sample_id: sample,
      application_id: pick.id,
      position: index + 1,
      ...(result === undefined
        ? {}
        : {
            outcome: result.outcome,
            note: result.note,
            recorded_by: manager,
            recorded_at: new Date(Date.now() - (3 - index) * 86_400_000),
          }),
    });
  }
}
