// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0530: why there was no award, and the applicant's feedback. Each
// tenant sees and changes only its own, an award has no reasons, nothing
// changes once the decision is released but by a correction that keeps what it
// said (migration 0587), and the erasure job takes the feedback away only from
// an erased applicant.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
} from '../tenants.ts';
import { addReleased, addSubmission, decisionRow, release } from './decision-fixtures.ts';

const DECLINED = { outcome: 'declined', amount_minor: null, currency: null };

/** A tenant with an unreleased decision, and a row of what it says. */
async function decided(change: Row = DECLINED) {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const submission = await addSubmission(client, tenant);
    const decision = await insertRow(
      client,
      'grants.decision',
      decisionRow(tenant, submission, change),
    );
    const said = (more: Row = {}): Row => ({
      tenant_id: tenant.id,
      decision_id: decision,
      reasons: ['need_unclear'],
      feedback: 'Synthetic feedback.',
      created_by: submission.manager,
      updated_by: submission.manager,
      ...more,
    });
    return { tenant, submission, decision, said };
  });
}

describe('decision reasons and feedback', { timeout: 60_000 }, () => {
  it("keeps each tenant's feedback and reasons from every other tenant", async () => {
    await expectCrossTenantDenial('grants.decision_feedback', async (client, owner) => {
      const submission = await addSubmission(client, owner);
      const row = decisionRow(owner, submission, DECLINED);
      return {
        tenant_id: owner.id,
        decision_id: await insertRow(client, 'grants.decision', row),
        reasons: ['other'],
        feedback: 'Synthetic feedback.',
        created_by: submission.manager,
        updated_by: submission.manager,
      };
    });
    await expectCrossTenantDenial('grants.feedback_correction', async (client, owner) => {
      const { decision, manager: member } = await addReleased(client, owner);
      return { tenant_id: owner.id, decision_id: decision, why: 'A slip.', corrected_by: member };
    });
    await expectCrossTenantDenial('grants.decision_reason_setting', async (client, owner) => ({
      tenant_id: owner.id,
      reasons: JSON.stringify([{ key: 'other', label: 'Other', about: '', used: true }]),
      updated_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it.each([
    ['takes reasons and feedback', {}, 'ok'],
    ['takes neither', { reasons: [], feedback: '' }, 'ok'],
    ['refuses a reason that is no key', { reasons: ['Need, unclear'] }, '23514'],
    ['refuses more than ten reasons', { reasons: 'abcdefghijk'.split('') }, '23514'],
    ['refuses feedback over 3,000 characters', { feedback: 'x'.repeat(3_001) }, '23514'],
  ])('%s', async (_, change: Row, expected) => {
    const { tenant, said } = await decided();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const insert = insertStatement(client, 'grants.decision_feedback', said(change));
      expect(await outcome(client, insert.text, insert.values)).toBe(expected);
    });
  });

  it('gives an award feedback and no reasons', async () => {
    const { tenant, said } = await decided({});
    await asRoleIn('app_api', tenant.id, async (client) => {
      const insert = insertStatement(client, 'grants.decision_feedback', said());
      expect(await outcome(client, insert.text, insert.values)).toBe('23514');
      const alone = insertStatement(client, 'grants.decision_feedback', said({ reasons: [] }));
      expect(await outcome(client, alone.text, alone.values)).toBe('ok');
    });
  });

  it('changes while the decision is unreleased, and never after', async () => {
    const { tenant, submission, decision, said } = await decided();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'grants.decision_feedback', said());
      const change = "UPDATE grants.decision_feedback SET feedback = 'Changed.' WHERE id = $1";
      expect(await outcome(client, change, [id])).toBe('ok');
      const remove = 'DELETE FROM grants.decision_feedback WHERE id = $1';
      expect(await outcome(client, remove, [id])).toBe('42501');
      await release(client, decision, submission.manager);
      expect(await outcome(client, change, [id])).toBe('55000');
    });
  });

  it('is not written for the first time once the decision is released', async () => {
    const { tenant, submission, decision, said } = await decided();
    await asRoleIn('app_api', tenant.id, async (client) => {
      await release(client, decision, submission.manager);
      const insert = insertStatement(client, 'grants.decision_feedback', said());
      expect(await outcome(client, insert.text, insert.values)).toBe('55000');
    });
  });

  it('is corrected after the release only beside a record of what it said', async () => {
    const { tenant, submission, decision, said } = await decided();
    const correction = {
      tenant_id: tenant.id,
      decision_id: decision,
      corrected_by: submission.manager,
    };
    const change = 'UPDATE grants.decision_feedback SET feedback = $2 WHERE decision_id = $1';
    const correct = (why: string): Row => ({ ...correction, why });
    await asRoleIn('app_api', tenant.id, async (client) => {
      await insertRow(client, 'grants.decision_feedback', said());
      const early = insertStatement(client, 'grants.feedback_correction', correct('A slip.'));
      expect(await outcome(client, early.text, early.values)).toBe('55000');
      await release(client, decision, submission.manager);
      const silent = insertStatement(client, 'grants.feedback_correction', correct(''));
      expect(await outcome(client, silent.text, silent.values)).toBe('23514');

      const id = await insertRow(client, 'grants.feedback_correction', correct('A slip.'));
      const { rows } = await client.query<{ feedback_before: string }>(
        'SELECT feedback_before FROM grants.feedback_correction WHERE id = $1',
        [id],
      );
      expect(rows).toEqual([{ feedback_before: 'Synthetic feedback.' }]);
      const reasons =
        "UPDATE grants.decision_feedback SET feedback = 'New.', reasons = '{other}' WHERE decision_id = $1";
      expect(await outcome(client, reasons, [decision])).toBe('55000');
      await client.query(change, [decision, 'Corrected.']);
      // One correction is for one change.
      expect(await outcome(client, change, [decision, 'Again.'])).toBe('55000');
      const rewrite = "UPDATE grants.feedback_correction SET why = 'Other.' WHERE id = $1";
      expect(await outcome(client, rewrite, [id])).toBe('42501');
      const remove = 'DELETE FROM grants.feedback_correction WHERE id = $1';
      expect(await outcome(client, remove, [id])).toBe('42501');
    });
  });

  it('is not changed after the release by an earlier correction', async () => {
    const { tenant, submission, decision, said } = await decided();
    await asMigratorIn(tenant.id, async (client) => {
      await insertRow(client, 'grants.decision_feedback', said());
      await release(client, decision, submission.manager);
      await insertRow(client, 'grants.feedback_correction', {
        tenant_id: tenant.id,
        decision_id: decision,
        why: 'A slip.',
        corrected_by: submission.manager,
      });
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const change = "UPDATE grants.decision_feedback SET feedback = 'New.' WHERE decision_id = $1";
      expect(await outcome(client, change, [decision])).toBe('55000');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const clear = "UPDATE grants.feedback_correction SET feedback_before = '', why = ''";
      expect(await outcome(client, clear, [])).toBe('55000');
    });
  });

  it('is not taken away by the erasure job while the applicant is not erased', async () => {
    const { tenant, said } = await decided();
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'grants.decision_feedback', said()),
    );
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const clear = "UPDATE grants.decision_feedback SET feedback = '' WHERE id = $1";
      expect(await outcome(client, clear, [id])).toBe('55000');
    });
  });
});
