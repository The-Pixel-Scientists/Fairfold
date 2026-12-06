// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance tables' own rules (migration 0163): an archived board and
// a meeting with approved minutes never change, minutes are approved only
// for a held meeting that has them, votes are all given or none, and a
// delegation rule names exactly the holder its kind says.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addGovernanceParts,
  agendaItemRow,
  boardRow,
  decisionRow,
  insertOutcome,
  meetingRow,
  ruleRow,
  type GovernanceParts,
} from './fixtures.ts';

let tenant: TestTenant;
let parts: GovernanceParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addGovernanceParts(client, tenant));
}, 60_000);

/** The SQLSTATE of a statement run by the API's role in the tenant, always undone, or ok. */
const run = (text: string, values: unknown[] = []) =>
  asRoleIn('app_api', tenant.id, (client) => outcome(client, text, values));

describe('governance.board', { timeout: 60_000 }, () => {
  it('takes any word for its kind, refuses a second open board of the same name, and never deletes', async () => {
    const name = 'Synthetic grants panel';
    await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'governance.board',
        boardRow(tenant, parts.member, { name, kind: 'Panel' }),
      ),
    );
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'governance.board',
        boardRow(tenant, parts.member, { name: name.toUpperCase() }),
      ),
    ).toBe('23505');
    expect(await run('DELETE FROM governance.board WHERE id = $1', [parts.board])).toBe('42501');
  });

  it('never changes once archived, and takes the archive time from the database', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'governance.board', boardRow(tenant, parts.member));
      const { rows } = await client.query<{ archived: boolean }>(
        `UPDATE governance.board SET archived_at = '2000-01-01' WHERE id = $1
         RETURNING archived_at > '2026-01-01' AS archived`,
        [id],
      );
      expect(rows[0]?.archived).toBe(true);
      expect(
        await outcome(
          client,
          `UPDATE governance.board SET name = 'Synthetic rename' WHERE id = $1`,
          [id],
        ),
      ).toBe('55000');
    });
  });
});

describe('governance.meeting', { timeout: 60_000 }, () => {
  it('approves minutes only for a held meeting that has them', async () => {
    const approve = `UPDATE governance.meeting
                        SET minutes_approved_at = now(), minutes_approved_by = $2 WHERE id = $1`;
    expect(await run(approve, [parts.meeting, parts.member])).toBe('23514');
  });

  it('changes no more once its minutes are approved, and nor do its agenda and decisions', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const meeting = await insertRow(client, 'governance.meeting', meetingRow(tenant, parts));
      const own = { ...parts, meeting };
      await insertRow(client, 'governance.agenda_item', agendaItemRow(tenant, meeting));
      const decision = await insertRow(
        client,
        'governance.decision_record',
        decisionRow(tenant, own),
      );
      await client.query(
        `UPDATE governance.meeting
            SET status = 'held', minutes = 'Synthetic minutes.',
                minutes_approved_at = now(), minutes_approved_by = $2
          WHERE id = $1`,
        [meeting, parts.member],
      );
      const refused = async (text: string, values: unknown[]) => {
        expect(await outcome(client, text, values), text).toBe('55000');
      };
      await refused(`UPDATE governance.meeting SET title = 'Synthetic change' WHERE id = $1`, [
        meeting,
      ]);
      await refused('DELETE FROM governance.agenda_item WHERE meeting_id = $1', [meeting]);
      await refused(`UPDATE governance.decision_record SET outcome = 'Deferred' WHERE id = $1`, [
        decision,
      ]);
      await refused('DELETE FROM governance.decision_record WHERE id = $1', [decision]);
      const { text, values } = {
        text: `INSERT INTO governance.agenda_item (tenant_id, meeting_id, position, title)
         VALUES ($1, $2, 1, 'Synthetic late item')`,
        values: [tenant.id, meeting],
      };
      await refused(text, values);
    });
  });
});

describe('governance.decision_record', { timeout: 60_000 }, () => {
  it('takes all three vote counts or none, and a decision outside a meeting', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'governance.decision_record',
        decisionRow(tenant, parts, change),
      );
    expect(await insert({ votes_for: 5 })).toBe('23514');
    expect(await insert({ votes_for: 5, votes_against: 1, votes_abstained: 0 })).toBe('ok');
    expect(await insert({ meeting_id: null })).toBe('ok');
  });
});

describe('governance.delegation_rule', { timeout: 60_000 }, () => {
  it('names exactly the holder its kind says, and defaults to two approvers', async () => {
    const insert = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'governance.delegation_rule',
        ruleRow(tenant, parts.member, change),
      );
    expect(await insert({})).toBe('ok');
    expect(await insert({ holder_role: null })).toBe('23514');
    expect(await insert({ holder_board_id: parts.board })).toBe('23514');
    expect(
      await insert({ holder_kind: 'board', holder_role: null, holder_board_id: parts.board }),
    ).toBe('ok');
    expect(await insert({ action: 'spend' })).toBe('23514');
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(
        client,
        'governance.delegation_rule',
        ruleRow(tenant, parts.member),
      );
      const { rows } = await client.query<{ approvers: number }>(
        'SELECT approvers FROM governance.delegation_rule WHERE id = $1',
        [id],
      );
      expect(rows[0]?.approvers).toBe(2);
    });
  });
});
