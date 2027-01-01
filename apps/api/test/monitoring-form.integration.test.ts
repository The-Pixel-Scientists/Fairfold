// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Choosing a round's equality monitoring form and answering it (ADR 0032),
// through the routes against the test database, for two tenants: who may call
// each route, the pinned form version, the closing time, that the
// application form stays the one applicants start from, that the answer is
// kept once and never shown in an audit event, and that the audit log hides
// the events from a reader without `grants.monitoring.disclose`.

import { randomUUID } from 'node:crypto';

import { monitoringTemplate } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { expectOlderCopyRefused } from './grants-older-copy.ts';
import { startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { formsApi, type FormsApi } from './forms-api.ts';
import { answer } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 60_000 });

const GROUP = 'f_ethnicgroup';
const CHOICE = 'prefer_not_to_say';

let t: DecisionsApi;
let f: FormsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41084');
  f = formsApi(t);
}, 60_000);

afterAll(async () => {
  await t.close();
});

type Prepared = Awaited<ReturnType<typeof prepared>>;

/** A round with a submitted application of ann's, and a published monitoring form version (not yet chosen). */
async function prepared() {
  const round = await t.reviewRound();
  const roundId = round.open.round.id;
  const applicationId = await t.submission(round);
  const draft = await f.start(round.open.round);
  await answer(f.save(t.managerA, draft.id, monitoringTemplate()));
  const version = await f.publish(t.managerA, draft.id);
  return { round, roundId, applicationId, versionId: version.id };
}

const choose = (roundId: string, formVersionId: string | null, member = t.managerA) =>
  t.send(member, 'PUT', `/console/rounds/${roundId}/monitoring-form`, { formVersionId });

/** A prepared round whose monitoring form is chosen. */
async function chosen(): Promise<Prepared> {
  const made = await prepared();
  await answer(choose(made.roundId, made.versionId));
  return made;
}

const path = (applicationId: string) => `/portal/applications/${applicationId}/monitoring`;

const body = (versionId: string, change: object = {}) => ({
  formVersionId: versionId,
  answers: { [GROUP]: CHOICE },
  consent: true,
  privacyNoticeVersion: '1.0',
  ...change,
});

const responses = (applicationId: string) =>
  t.rows('SELECT 1 FROM grants.monitoring_response WHERE application_id = $1', [applicationId]);

describe('choosing the round’s monitoring form', () => {
  it('sets it, reads it back, records a configuration version and an audit event, and clears it', async () => {
    const { roundId, versionId } = await prepared();
    const url = `/console/rounds/${roundId}/monitoring-form`;
    expect(await answer(t.send(t.managerA, 'GET', url))).toMatchObject({ formVersionId: null });

    expect(await answer(choose(roundId, versionId))).toMatchObject({ formVersionId: versionId });
    expect(await answer(t.send(t.managerA, 'GET', url))).toMatchObject({
      formVersionId: versionId,
    });
    const versions = () =>
      t.rows<{ diff: { changes: object[] } }>(
        `SELECT diff FROM app.config_version
          WHERE entity_type = 'grants.round' AND entity_id = $1 ORDER BY version DESC`,
        [roundId],
      );
    const [latest] = await versions();
    expect(latest?.diff.changes).toEqual([
      { path: 'monitoringFormVersionId', from: null, to: versionId },
    ]);
    const events = await t.rows<{ changes: Record<string, { before: unknown; after: unknown }> }>(
      `SELECT changes FROM app.audit_event
        WHERE action = 'grants.round.updated' AND entity_id = $1 ORDER BY occurred_at DESC`,
      [roundId],
    );
    expect(events[0]?.changes['grants.round.monitoring_form_version_id']).toEqual({
      before: null,
      after: versionId,
    });

    const count = (await versions()).length;
    await answer(choose(roundId, versionId));
    expect(await versions()).toHaveLength(count);

    expect(await answer(choose(roundId, null))).toMatchObject({ formVersionId: null });
    expect((await versions()).length).toBe(count + 1);
  });

  it('refuses a choice made from an older copy of the round', async () => {
    const { roundId, versionId } = await prepared();
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url: `/console/rounds/${roundId}/monitoring-form`,
      bodies: [{ formVersionId: versionId }, { formVersionId: null }],
    });
  });

  it('is for members who manage programmes only', async () => {
    const { roundId, versionId } = await prepared();
    const url = `/console/rounds/${roundId}/monitoring-form`;
    for (const member of [t.reviewerA, t.applicantA]) {
      expect((await t.send(member, 'GET', url)).statusCode).toBe(403);
      expect((await choose(roundId, versionId, member)).statusCode).toBe(403);
    }
    expect((await t.send(undefined, 'GET', url)).statusCode).toBe(401);
    expect(
      (await t.send(undefined, 'PUT', url, { formVersionId: versionId }, 'console')).statusCode,
    ).toBe(401);
    expect(await answer(t.send(t.managerA, 'GET', url))).toMatchObject({ formVersionId: null });
  });

  it('looks missing to another tenant, and refuses a version from another tenant', async () => {
    const { roundId, versionId } = await prepared();
    const missing = await t.send(
      t.managerA,
      'GET',
      `/console/rounds/${randomUUID()}/monitoring-form`,
    );
    expectLooksMissing(
      await t.send(t.managerB, 'GET', `/console/rounds/${roundId}/monitoring-form`),
      missing,
    );
    expect((await choose(roundId, versionId, t.managerB)).statusCode).toBe(404);

    const theirs = await t.openRound(t.managerB);
    expect((await choose(roundId, theirs.versionId)).statusCode).toBe(400);
    expect(
      await t.rows(
        'SELECT 1 FROM grants.round WHERE id = $1 AND monitoring_form_version_id IS NOT NULL',
        [roundId],
      ),
    ).toHaveLength(0);
  });

  it('refuses a version that is a draft, another round’s, or not a monitoring form', async () => {
    const { round, roundId, applicationId } = await prepared();
    const draft = await f.start(round.open.round);
    await answer(f.save(t.managerA, draft.id, monitoringTemplate()));
    expect((await choose(roundId, draft.id)).statusCode).toBe(400);

    const other = await prepared();
    expect((await choose(roundId, other.versionId)).statusCode).toBe(400);

    const notMonitoring = await choose(roundId, round.open.versionId);
    expect(notMonitoring.statusCode).toBe(400);
    expect(notMonitoring.body).not.toContain('f_');
    expect((await choose(roundId, randomUUID())).statusCode).toBe(400);
    expect(await responses(applicationId)).toHaveLength(0);
  });
});

describe('the application form beside it', () => {
  it('is still what the round shows, what a new application pins and what a new draft starts from', async () => {
    const { round, roundId, versionId } = await chosen();
    const applicationForm = round.open.versionId;
    expect(applicationForm).not.toBe(versionId);

    const detail = await answer<{ form: { id: string } }>(
      t.send(t.ben, 'GET', `/portal/rounds/${roundId}`),
    );
    expect(detail.form.id).toBe(applicationForm);
    const draft = await t.aDraft(t.ben, roundId);
    expect(draft.form.id).toBe(applicationForm);

    const next = await f.start(round.open.round);
    expect(next.definition).toEqual((await f.read(applicationForm)).definition);
  });

  it('is still all of those when a monitoring form is published and not chosen, or was once', async () => {
    const { round, roundId } = await prepared();
    const applicationForm = round.open.versionId;
    const pinned = async () => ({
      shown: (
        await answer<{ form: { id: string } }>(t.send(t.ben, 'GET', `/portal/rounds/${roundId}`))
      ).form.id,
      applied: (await t.aDraft(t.ben, roundId)).form.id,
    });
    expect(await pinned()).toEqual({ shown: applicationForm, applied: applicationForm });

    // A second monitoring version, chosen, leaves the first published beside it.
    const again = await f.start(round.open.round);
    expect(again.definition).toEqual((await f.read(applicationForm)).definition);
    await answer(f.save(t.managerA, again.id, monitoringTemplate()));
    const second = await f.publish(t.managerA, again.id);
    await answer(choose(roundId, second.id));

    const detail = await answer<{ form: { id: string } }>(
      t.send(t.ben, 'GET', `/portal/rounds/${roundId}`),
    );
    expect(detail.form.id).toBe(applicationForm);
  });
});

describe('the applicant’s form', () => {
  it('shows the round’s form with the notice version and closing time, only for a submitted application of their own', async () => {
    const { applicationId, versionId, round } = await chosen();
    const url = `${path(applicationId)}-form`;
    const form = await answer<{
      formVersionId: string;
      privacyNoticeVersion: string;
      timeZone: string;
      closesAt: string;
      definition: unknown;
    }>(t.send(t.ann, 'GET', url));
    expect(form).toMatchObject({ formVersionId: versionId, privacyNoticeVersion: '1.0' });
    expect(form.closesAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(form.definition).toMatchObject({ sections: [{ id: 's_monitoring' }] });

    const draft = await t.aDraft(t.ben, round.open.round.id);
    expect((await t.send(t.ben, 'GET', `${path(draft.id)}-form`)).statusCode).toBe(404);
    const missing = await t.send(t.ann, 'GET', `${path(randomUUID())}-form`);
    expectLooksMissing(await t.send(t.ben, 'GET', url), missing);
    expectLooksMissing(await t.send(t.cat, 'GET', url), missing);
    expect((await t.send(t.managerA, 'GET', url)).statusCode).toBe(403);
    expect((await t.send(undefined, 'GET', url)).statusCode).toBe(401);
  });

  it('is a 404 while the round has no monitoring form', async () => {
    const { applicationId } = await prepared();
    expect((await t.send(t.ann, 'GET', `${path(applicationId)}-form`)).statusCode).toBe(404);
    expect((await t.send(t.ann, 'PUT', path(applicationId), body(randomUUID()))).statusCode).toBe(
      404,
    );
  });
});

describe('answering', () => {
  it('keeps the answers once against the pinned version, and audits it without an answer', async () => {
    const { applicationId, versionId } = await chosen();
    const saved = await answer<{
      formVersionId: string;
      answers: object;
      privacyNoticeVersion: string;
      consentGivenAt: string;
    }>(t.send(t.ann, 'PUT', path(applicationId), body(versionId)), 201);
    expect(saved).toMatchObject({
      formVersionId: versionId,
      answers: { [GROUP]: CHOICE },
      privacyNoticeVersion: '1.0',
    });
    const rows = await t.rows<{ form_version_id: string; answers: object }>(
      'SELECT form_version_id, answers FROM grants.monitoring_response WHERE application_id = $1',
      [applicationId],
    );
    expect(rows).toEqual([{ form_version_id: versionId, answers: { [GROUP]: CHOICE } }]);

    const events = await t.rows<{ changes: object }>(
      "SELECT changes FROM app.audit_event WHERE action = 'grants.monitoring.saved' AND entity_id = $1",
      [applicationId],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(CHOICE);
    expect(JSON.stringify(events)).not.toContain(GROUP);

    const again = await t.send(t.ann, 'PUT', path(applicationId), body(versionId));
    expect(again.statusCode).toBe(409);
    expect(again.body).not.toContain(CHOICE);
    expect(await responses(applicationId)).toHaveLength(1);

    expect((await t.send(t.ann, 'DELETE', path(applicationId))).statusCode).toBe(204);
    expect((await t.send(t.ann, 'PUT', path(applicationId), body(versionId))).statusCode).toBe(201);
  });

  it('is the applicant’s own: staff, other applicants and other tenants cannot answer', async () => {
    const { applicationId, versionId } = await chosen();
    const url = path(applicationId);
    const send = (member: Parameters<typeof t.send>[0]) =>
      t.send(member, 'PUT', url, body(versionId), member?.app === 'console' ? 'portal' : undefined);
    for (const staff of [t.managerA, t.adminA, t.reviewerA]) {
      expect((await send(staff)).statusCode).toBe(403);
    }
    expect((await t.send(undefined, 'PUT', url, body(versionId), 'portal')).statusCode).toBe(401);
    const missing = await t.send(t.ann, 'PUT', path(randomUUID()), body(versionId));
    expectLooksMissing(await send(t.ben), missing);
    expectLooksMissing(await send(t.cat), missing);
    expect(await responses(applicationId)).toHaveLength(0);
  });

  it('refuses a version that is not the round’s, including another tenant’s', async () => {
    const { applicationId, versionId } = await chosen();
    const theirs = await t.openRound(t.managerB);
    for (const formVersionId of [theirs.versionId, randomUUID()]) {
      const refused = await t.send(
        t.ann,
        'PUT',
        path(applicationId),
        body(versionId, { formVersionId }),
      );
      expect(refused.statusCode).toBe(409);
    }
    expect(await responses(applicationId)).toHaveLength(0);
  });

  it('refuses no consent, an old notice, an unknown option and extra fields', async () => {
    const { applicationId, versionId } = await chosen();
    const put = (change: object) =>
      t.send(t.ann, 'PUT', path(applicationId), body(versionId, change));
    expect((await put({ consent: false })).statusCode).toBe(400);
    expect((await put({ privacyNoticeVersion: '0.9' })).statusCode).toBe(409);
    expect((await put({ answers: { [GROUP]: 'not_an_option' } })).statusCode).toBe(400);
    expect((await put({ applicantId: randomUUID() })).statusCode).toBe(400);
    expect(await responses(applicationId)).toHaveLength(0);
  });

  it('refuses answers once the round has closed for monitoring, and still lets them be withdrawn', async () => {
    const { applicationId, roundId, versionId } = await chosen();
    await t.send(t.ann, 'PUT', path(applicationId), body(versionId));
    await t.send(t.ann, 'DELETE', path(applicationId));
    await t.changeRound(roundId, "closes_at = now() - interval '1 hour'");
    const closed = await t.send(t.ann, 'PUT', path(applicationId), body(versionId));
    expect(closed.statusCode).toBe(409);
    expect(await responses(applicationId)).toHaveLength(0);
  });

  it('stays open while another organisation�s extension runs, without showing it', async () => {
    const { applicationId, roundId, versionId, round } = await chosen();
    // Another organisation applies while the round is open; it closes for both.
    const other = await t.submission(round, t.ben);
    await t.changeRound(roundId, "closes_at = now() - interval '1 hour'");
    const form = () =>
      answer<{ closesAt: string }>(t.send(t.ann, 'GET', `${path(applicationId)}-form`));
    const shown = (await form()).closesAt;
    expect((await t.send(t.ann, 'PUT', path(applicationId), body(versionId))).statusCode).toBe(409);

    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.adjustment
           (tenant_id, round_id, organisation_id, kind, closes_at, reason_code, granted_by)
         SELECT tenant_id, round_id, organisation_id, 'deadline_extension',
                now() + interval '1 day', 'other', $2
           FROM grants.application WHERE id = $1`,
        [other, t.managerA.membershipId],
      ),
    );
    expect((await form()).closesAt).toBe(shown);
    expect((await t.send(t.ann, 'PUT', path(applicationId), body(versionId))).statusCode).toBe(201);
  });
});

describe('the audit log', () => {
  it('hides the saved event from a reader without grants.monitoring.disclose', async () => {
    const { applicationId, versionId } = await chosen();
    await answer(t.send(t.ann, 'PUT', path(applicationId), body(versionId)), 201);
    const lead = await addMember(t.tenantA, 'console', 'tenant_admin');
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE app.membership SET roles = ARRAY['tenant_admin','data_protection_lead'] WHERE id = $1",
        [lead.membershipId],
      ),
    );
    const events = async (member: typeof lead) =>
      (
        await answer<{ events: { action: string }[] }>(
          t.send(
            member,
            'GET',
            `/console/audit-events?entityType=grants.monitoring&entityId=${applicationId}`,
          ),
        )
      ).events.map(({ action }) => action);
    expect(await events(t.adminA)).toEqual([]);
    expect(await events(lead)).toEqual(['grants.monitoring.saved']);
  });
});
