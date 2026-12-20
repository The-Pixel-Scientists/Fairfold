// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One audit sample drawn three weeks ago (#244), so Audit samples shows a
// draw and its findings rather than an empty page. It is drawn as the
// console draws one (sha256_rank_v1, migration 0282): every grant made is
// ranked by the SHA-256 of the seed, a colon and its id, and the lowest
// ranks are taken, so anyone can draw it again from the seed and the rules.
// Two audits found nothing, one found issues, one is under way and the rest
// are still to do.

import { createHash } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const SEED = 'demo-spot-checks';
const SIZE = 8;

const findings: readonly (readonly [outcome: string, note: string, daysAgo: number])[] = [
  ['no_issues', 'Receipts match the spend report. Bank statement seen.', 16],
  ['no_issues', 'Volunteer hours log and invoices agree with the budget lines.', 12],
  [
    'issues_found',
    'Two equipment invoices were paid before the grant agreement was accepted. Asked for an explanation; repayment not needed if it was planned spend.',
    9,
  ],
  ['in_progress', 'Asked for the bank statement covering the first quarter.', 3],
];

const rank = (seed: string, id: string) =>
  createHash('sha256').update(`${seed}:${id}`).digest('hex');

export async function writeAudits(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const { rows } = await client.query<{ id: string }>(
    `SELECT a.id FROM grants.decision d JOIN grants.application a ON a.id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.amount_minor IS NOT NULL
        AND d.released_at IS NOT NULL`,
    [tenantId],
  );
  if (rows.length === 0) return;
  const picks = rows
    .map(({ id }) => ({ id, rank: rank(SEED, id) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .slice(0, SIZE);
  const drawnAt = new Date(Date.now() - 21 * DAY);
  await backdated(client, [['grants.audit_sample', 'set_created_at']], async () => {
    const sample = await insert('grants.audit_sample', {
      tenant_id: tenantId,
      title: 'Spot checks on grants made',
      rules: JSON.stringify({
        programmeId: null,
        decidedYear: null,
        minAwardMinor: null,
        maxAwardMinor: null,
      }),
      method: 'sha256_rank_v1',
      seed: SEED,
      requested: SIZE,
      population: rows.length,
      drawn_by: manager,
      created_at: drawnAt,
    });
    for (const [index, pick] of picks.entries()) {
      const finding = findings[index];
      await insert('grants.audit_sample_grant', {
        tenant_id: tenantId,
        sample_id: sample,
        application_id: pick.id,
        position: index + 1,
        outcome: finding?.[0] ?? 'to_do',
        note: finding?.[1] ?? '',
        recorded_by: finding === undefined ? null : manager,
        recorded_at: finding === undefined ? null : new Date(Date.now() - finding[2] * DAY),
      });
    }
  });
}
