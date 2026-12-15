// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's flow (migration 0321) on its open round and the last one
// it assessed, so the flow designer opens on something real: match-funded
// bids start in Assessment, a bid of £10,000 or more needs sign-off to go to
// Panel, anything can go back to Intake, and arriving in Assessment or Panel
// gives it an owner or a label. Rounds without the three usual stages, and
// labels the seed did not make, are left alone.

import type { PartWriter } from '../wave1/write.ts';

/** The rounds that get a flow, by programme and round title. */
const ROUNDS = [
  { programme: 'Skills for Tomorrow Fund', round: 'Winter 2026' },
  { programme: 'Digital Inclusion Fund', round: 'Autumn 2026' },
] as const;

const SIGN_OFF_FROM_MINOR = 10_000_00;

export async function writeDemoFlow(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  const owner = writer.member('programme_manager');
  const label = await client.query<{ id: string }>(
    "SELECT id FROM grants.label WHERE tenant_id = $1 AND name = 'Strong bid'",
    [tenantId],
  );
  const strong = label.rows[0]?.id;
  for (const { programme, round } of ROUNDS) {
    const found = await client.query<{ id: string; name: string }>(
      `SELECT s.id, s.name
         FROM grants.stage s
         JOIN grants.round r ON r.id = s.round_id
         JOIN grants.programme p ON p.id = r.programme_id
        WHERE r.tenant_id = $1 AND p.title = $2 AND r.title = $3
        ORDER BY s.position`,
      [tenantId, programme, round],
    );
    const stage = new Map(found.rows.map((row) => [row.name, row.id]));
    const intake = stage.get('Intake');
    const assessment = stage.get('Assessment');
    const panel = stage.get('Panel');
    if (intake === undefined || assessment === undefined || panel === undefined) continue;
    const flow = {
      open: false,
      arrival: [
        {
          id: 'match_funded',
          when: [{ source: 'grant_field', ref: 'match_funded', test: 'is', value: true }],
          to: assessment,
        },
      ],
      paths: [
        {
          id: 'to_assessment',
          from: intake,
          to: assessment,
          label: 'Send to assessment',
          when: [],
          signOff: 'never',
          signOffWhen: [],
        },
        {
          id: 'to_panel',
          from: assessment,
          to: panel,
          label: 'Send to panel',
          when: [],
          signOff: 'when',
          signOffWhen: [
            { source: 'amount', ref: '', test: 'at_least', value: SIGN_OFF_FROM_MINOR },
          ],
        },
        {
          id: 'back_to_intake',
          from: 'any',
          to: intake,
          label: 'Back to intake',
          when: [],
          signOff: 'never',
          signOffWhen: [],
        },
      ],
      actions: [
        { id: 'assessment_owner', stage: assessment, do: 'owner', member: owner },
        ...(strong === undefined
          ? []
          : [{ id: 'panel_label', stage: panel, do: 'label', label: strong }]),
      ],
      layout: {},
    };
    await client.query(
      `UPDATE grants.round SET flow = $3
        WHERE tenant_id = $1 AND id = (SELECT round_id FROM grants.stage WHERE id = $2)`,
      [tenantId, intake, JSON.stringify(flow)],
    );
  }
}
