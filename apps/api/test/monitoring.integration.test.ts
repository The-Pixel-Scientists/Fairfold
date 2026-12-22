// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring answers against the test database, as app_api, for two
// tenants: the applicant's own read and withdrawal through their routes, who
// may call them, that the audit log hides their events (ADR 0032), that
// nothing else in grants shows an answer or that anyone answered, and the
// counts insight reads. The responses are seeded as the migrator; answering
// is in monitoring-form.integration.test.ts.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant, type Transaction } from '@pixel-scientists/db';
import type { SubmissionPage } from '@pixel-scientists/grants/contracts';
import { monitoringCounts } from '@pixel-scientists/grants/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { monitoringHandlers } from '../../../modules/grants/src/server/monitoring/handlers.ts';
import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { reviewAnswers, reviewFields } from './assessment-api.ts';
import {
  accepted,
  declined,
  startDecisionsApi,
  waitlisted,
  type DecisionsApi,
} from './decisions-api.ts';
import { question } from './forms-api.ts';
import { switchModule } from './modules-on.ts';
import { answer } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

/** An option no other test data contains, so a leak is easy to find. */
const MARKER = 'zz_marker_option';
const FREE_TEXT = 'FREE-TEXT-SECRET';

const group = question('f_group', 'single_choice', 'Your group', {
  options: [
    { value: MARKER, label: 'Marker' },
    { value: 'other_group', label: 'Another group' },
    { value: 'prefer_not_to_say', label: 'Prefer not to say' },
  ],
});

let t: DecisionsApi;
let counts: ReturnType<typeof createDatabase<unknown>>;

beforeAll(async () => {
  t = await startDecisionsApi('41082');
  const settings = databaseSettings('app_api', 2);
  counts = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_api',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
}, 60_000);

afterAll(async () => {
  await counts.destroy();
  await t.close();
});

/** A submission in a new round, with a monitoring response seeded on it. */
async function answered(answers: object = { f_group: MARKER }) {
  const round = await t.reviewRound({ fields: [...reviewFields, group] });
  const applicationId = await t.submission(round);
  const response = await responseOn(applicationId, answers);
  return { round, roundId: round.open.round.id, applicationId, response };
}

const responseOn = async (applicationId: string, answers: object, tenant = t.tenantA) =>
  (
    await asMigratorIn(tenant.id, async (client) =>
      client.query<{ id: string }>(
        `INSERT INTO grants.monitoring_response
           (tenant_id, round_id, application_id, form_version_id, answers, privacy_notice_version)
         SELECT tenant_id, round_id, id, form_version_id, $2::jsonb, '2026-11'
           FROM grants.application WHERE id = $1
         RETURNING id`,
        [applicationId, JSON.stringify(answers)],
      ),
    )
  ).rows[0]?.id ?? '';

const monitoringPath = (applicationId: string) =>
  `/portal/applications/${applicationId}/monitoring`;

const responses = (applicationId: string) =>
  t.rows('SELECT 1 FROM grants.monitoring_response WHERE application_id = $1', [applicationId]);

describe('the applicant’s own answers', () => {
  /** The handlers the routes will call, as `app_api` in a tenant, with the audit calls kept. */
  const handlers = monitoringHandlers({
    notFound: () => new Error('not found'),
    refuse: (_status, detail) => new Error(detail),
    recordConfig: () => Promise.resolve(),
  });
  const audited: { action: string; entityId: string; changes?: object }[] = [];
  const context = {
    audit: {
      record: (event: (typeof audited)[number]) => Promise.resolve(void audited.push(event)),
      read: (event: (typeof audited)[number]) => Promise.resolve(void audited.push(event)),
    },
    // The applicant's own routes: ann applies in these tests.
    session: {
      get userId() {
        return t.ann.userId;
      },
    },
  };
  const call = (
    tenant: { id: string },
    name: 'getMonitoringResponse' | 'withdrawMonitoringResponse',
    applicationId: string,
  ) =>
    withTenant(counts, trustedTenantId(tenant.id), (tx) =>
      handlers[name]({ tx, context, input: { params: { applicationId } } }),
    );

  it('answers the owner their answers, or none, and records a read without any answer', async () => {
    const { applicationId } = await answered();
    const read = await answer<{ response: { answers: object; privacyNoticeVersion: string } }>(
      t.send(t.ann, 'GET', monitoringPath(applicationId)),
    );
    expect(read.response).toMatchObject({
      answers: { f_group: MARKER },
      privacyNoticeVersion: '2026-11',
    });

    const events = await t.rows<{ changes: unknown }>(
      "SELECT changes FROM app.audit_event WHERE action = 'grants.monitoring.read' AND entity_id = $1",
      [applicationId],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(MARKER);

    const none = await t.submission(await t.reviewRound({ fields: [...reviewFields, group] }));
    expect(await answer(t.send(t.ann, 'GET', monitoringPath(none)))).toEqual({ response: null });
  });

  it('refuses everyone but the owner: staff, no session, and looks missing to other applicants', async () => {
    const { applicationId } = await answered();
    const url = monitoringPath(applicationId);
    for (const method of ['GET', 'DELETE'] as const) {
      for (const staff of [t.managerA, t.adminA, t.reviewerA]) {
        expect((await t.send(staff, method, url, undefined, 'portal')).statusCode).toBe(403);
        expect((await t.send(staff, method, url)).statusCode).toBe(403);
      }
      expect((await t.send(undefined, method, url)).statusCode).toBe(401);

      const missing = await t.send(t.ann, method, monitoringPath(randomUUID()));
      expectLooksMissing(await t.send(t.ben, method, url), missing);
      expectLooksMissing(await t.send(t.cat, method, url), missing);
    }
    expect(await responses(applicationId)).toHaveLength(1);
  });

  it('withdraws for the owner alone, deleting the answers, and a repeat is a 404', async () => {
    const { applicationId } = await answered();
    const url = monitoringPath(applicationId);
    expect((await t.send(t.ann, 'DELETE', url)).statusCode).toBe(204);
    expect(await responses(applicationId)).toHaveLength(0);
    expect((await t.send(t.ann, 'DELETE', url)).statusCode).toBe(404);
    expect(await answer(t.send(t.ann, 'GET', url))).toEqual({ response: null });
  });

  it('reads them, and shows another tenant nothing', async () => {
    const { applicationId } = await answered();
    expect(await call(t.tenantA, 'getMonitoringResponse', applicationId)).toMatchObject({
      response: { answers: { f_group: MARKER }, privacyNoticeVersion: '2026-11' },
    });
    await expect(call(t.tenantB, 'getMonitoringResponse', applicationId)).rejects.toThrow(
      'not found',
    );
  });

  it('answers null when there is none, and 404 before the application is submitted', async () => {
    const round = await t.reviewRound({ fields: [...reviewFields, group] });
    const submitted = await t.submission(round);
    expect(await call(t.tenantA, 'getMonitoringResponse', submitted)).toEqual({ response: null });

    const draft = await t.aDraft(t.ben, round.open.round.id);
    await expect(call(t.tenantA, 'getMonitoringResponse', draft.id)).rejects.toThrow('not found');
    await expect(call(t.tenantA, 'withdrawMonitoringResponse', draft.id)).rejects.toThrow(
      'not found',
    );
  });

  it('withdraws them for good, leaving the application as it was, and audits it without an answer', async () => {
    const { applicationId } = await answered();
    const state = () =>
      t.rows<object>(
        'SELECT status, stage_id, answers, answers_version, submitted_at FROM grants.application WHERE id = $1',
        [applicationId],
      );
    const before = await state();

    await expect(call(t.tenantB, 'withdrawMonitoringResponse', applicationId)).rejects.toThrow(
      'not found',
    );
    expect(await responses(applicationId)).toHaveLength(1);

    await call(t.tenantA, 'withdrawMonitoringResponse', applicationId);
    expect(await responses(applicationId)).toHaveLength(0);
    await expect(call(t.tenantA, 'withdrawMonitoringResponse', applicationId)).rejects.toThrow(
      'not found',
    );
    expect(await state()).toEqual(before);
    const event = audited.find(
      ({ action, entityId }) =>
        action === 'grants.monitoring.withdrawn' && entityId === applicationId,
    );
    expect(event).toBeDefined();
    expect(JSON.stringify(event?.changes)).not.toContain(MARKER);
  });
});

describe('the audit log', () => {
  const events = async (member: Parameters<typeof t.send>[0], applicationId: string) =>
    (
      await answer<{ events: { action: string }[] }>(
        t.send(
          member,
          'GET',
          `/console/audit-events?entityType=grants.monitoring&entityId=${applicationId}`,
        ),
      )
    ).events.map(({ action }) => action);

  it('shows monitoring events to a member with both permissions only, and never another tenant’s', async () => {
    const { applicationId } = await answered();
    await answer(t.send(t.ann, 'GET', monitoringPath(applicationId)));
    await t.send(t.ann, 'DELETE', monitoringPath(applicationId));
    const withBoth = async (tenant: typeof t.tenantA) => {
      const member = await addMember(tenant, 'console', 'tenant_admin');
      await asMigratorIn(tenant.id, (client) =>
        client.query(
          "UPDATE app.membership SET roles = ARRAY['tenant_admin','data_protection_lead'] WHERE id = $1",
          [member.membershipId],
        ),
      );
      return member;
    };
    const lead = await withBoth(t.tenantA);
    const outsider = await withBoth(t.tenantB);

    expect(await events(t.adminA, applicationId)).toEqual([]);
    expect(await events(lead, applicationId)).toEqual([
      'grants.monitoring.withdrawn',
      'grants.monitoring.read',
    ]);
    expect(await events(outsider, applicationId)).toEqual([]);
  });
});

describe('what staff and the exports show', () => {
  it('carries no answer and no sign that anyone answered, in any console route, export or warehouse row', async () => {
    const { roundId, applicationId, round } = await answered({
      f_group: MARKER,
      f_title: FREE_TEXT,
    });
    await t.recorded(applicationId, accepted());
    await answer(t.release(roundId));
    await answer(
      t.send(t.adminA, 'PUT', '/console/exports/360giving/publisher', {
        funderIdentifier: 'GB-CHC-7654321',
        funderName: 'Northfield Foundation',
        identifierPrefix: '360G-northfield',
      }),
    );

    const reads = [
      '/console/submissions',
      `/console/submissions/${applicationId}`,
      `/console/submissions/${applicationId}/adjustments`,
      `/console/submissions/${applicationId}/assignments`,
      `/console/rounds/${roundId}`,
      `/console/rounds/${roundId}/adjustments`,
      `/console/rounds/${roundId}/assisted-applications`,
      `/console/rounds/${roundId}/decisions`,
      `/console/rounds/${roundId}/form-versions`,
      `/console/exports/360giving?roundId=${roundId}`,
      '/console/warehouse/snapshot',
    ];
    for (const path of reads) {
      const response = await t.send(
        path.includes('warehouse') || path.includes('360') ? t.adminA : t.managerA,
        'GET',
        path,
      );
      expect(response.statusCode, `${path} ${response.body}`).toBe(200);
      // The form lists the options, so the answer shows as its key and value together.
      expect(response.body, path).not.toMatch(/"f_group":/);
      expect(response.body, path).not.toContain(FREE_TEXT);
      // When an organisation answered a request for its profile is a column of its own.
      const others = response.body.replaceAll('"answered_at"', '');
      expect(others, path).not.toMatch(/monitoring|consent_given|answered/i);
    }
    const listed = await answer<SubmissionPage>(t.send(t.managerA, 'GET', '/console/submissions'));
    expect(listed.submissions.length).toBeGreaterThan(0);
    expect(round.review.id).toBeDefined();
  });
});

describe('the counts for insight', () => {
  /** Runs `work` in the tenant, as app_api, as a request's transaction would. */
  const inTenant = <T>(tenantId: string, work: (tx: Transaction<unknown>) => Promise<T>) =>
    withTenant(counts, trustedTenantId(tenantId), work);

  const closed = (roundId: string) =>
    t.changeRound(roundId, "closes_at = now() - interval '1 hour'");

  it('counts only rounds closed for monitoring, by field and option, with no id or free text', async () => {
    const first = await answered({ f_group: MARKER, f_title: FREE_TEXT });
    await responseOn(await t.submission(first.round), { f_group: MARKER });
    await responseOn(await t.submission(first.round), { f_group: 'prefer_not_to_say' });

    expect(await inTenant(t.tenantA.id, (tx) => monitoringCounts(tx, [first.roundId]))).toEqual({
      status: 'counted',
      rounds: [],
    });

    await closed(first.roundId);
    const result = await inTenant(t.tenantA.id, (tx) => monitoringCounts(tx, [first.roundId]));
    expect(result).toEqual({
      status: 'counted',
      rounds: [
        {
          roundId: first.roundId,
          responses: 3,
          // Nobody has been told a decision, so nothing is split by one.
          settled: false,
          stages: (await t.stagesOf(first.roundId)).map(({ id, name }) => ({ id, name })),
          groups: [],
          questions: [
            {
              fieldId: 'f_group',
              options: [
                { value: MARKER, count: 2, cells: [] },
                { value: 'other_group', count: 0, cells: [] },
                { value: 'prefer_not_to_say', count: 1, cells: [] },
              ],
            },
          ],
        },
      ],
    });
    const text = JSON.stringify(result);
    for (const id of [first.applicationId, first.response]) expect(text).not.toContain(id);
    expect(text).not.toContain(FREE_TEXT);
  });

  it('splits each count by furthest stage and outcome once every applicant has been told', async () => {
    const { round, roundId, applicationId } = await answered();
    const count = async () => {
      const result = await inTenant(t.tenantA.id, (tx) => monitoringCounts(tx, [roundId]));
      const [counted] = result.status === 'counted' ? result.rounds : [];
      if (counted === undefined) throw new Error('The round was not counted.');
      return counted;
    };
    const cellsOf = ({ questions }: Awaited<ReturnType<typeof count>>, value: string) =>
      questions[0]?.options.find((option) => option.value === value)?.cells;

    // Sent back to the first stage after the review, so the furthest one is still the review.
    const back = await t.submission(round);
    await responseOn(back, { f_group: 'other_group' });
    await answer(
      t.send(t.managerA, 'POST', `/console/stages/${round.intake.id}/submissions`, {
        submissionIds: [back],
      }),
    );
    const left = await t.submission(round);
    await responseOn(left, { f_group: 'other_group' });
    // Someone who chose not to answer still has to hear before anything is split.
    const silent = await t.submission(round);
    await t.recorded(applicationId, accepted());
    await t.recorded(back, declined);
    await closed(roundId);
    await answer(t.release(roundId));
    await t.recorded(silent, waitlisted);
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE grants.application SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1",
        [left],
      ),
    );

    // Recorded, but the applicant has not been told.
    const waiting = await count();
    expect(waiting).toMatchObject({ settled: false, groups: [], responses: 3 });
    expect(cellsOf(waiting, MARKER)).toEqual([]);

    await answer(t.release(roundId));
    const settled = await count();
    expect(settled).toMatchObject({ settled: true, responses: 3 });
    const at = (outcome: string) => settled.groups.findIndex((group) => group.outcome === outcome);
    expect([...settled.groups].sort((a, b) => a.outcome.localeCompare(b.outcome))).toEqual(
      ['accepted', 'declined', 'withdrawn'].map((outcome) => ({
        stageId: round.review.id,
        outcome,
      })),
    );
    expect(cellsOf(settled, MARKER)?.[at('accepted')]).toBe(1);
    expect(cellsOf(settled, MARKER)?.[at('declined')]).toBe(0);
    expect(cellsOf(settled, 'other_group')?.[at('declined')]).toBe(1);
    expect(cellsOf(settled, 'other_group')?.[at('withdrawn')]).toBe(1);
    for (const id of [applicationId, back, left, silent]) {
      expect(JSON.stringify(settled)).not.toContain(id);
    }
  });

  it('never counts another tenant’s responses', async () => {
    const mine = await answered();
    const theirs = await t.openRound(t.managerB, [...reviewFields, group]);
    const draft = await t.aDraft(t.cat, theirs.round.id);
    await answer(t.submit(t.cat, await t.saved(t.cat, draft, reviewAnswers)));
    await responseOn(draft.id, { f_group: MARKER }, t.tenantB);
    await closed(mine.roundId);
    await asMigratorIn(t.tenantB.id, (client) =>
      client.query("UPDATE grants.round SET closes_at = now() - interval '1 hour' WHERE id = $1", [
        theirs.round.id,
      ]),
    );

    const result = await inTenant(t.tenantA.id, (tx) =>
      monitoringCounts(tx, [mine.roundId, theirs.round.id]),
    );
    expect(result).toMatchObject({ status: 'counted' });
    expect('rounds' in result && result.rounds.map(({ roundId }) => roundId)).toEqual([
      mine.roundId,
    ]);
    expect('rounds' in result && result.rounds[0]?.responses).toBe(1);
  });

  it('answers grants_off, and reads no row, while the tenant has grants switched off', async () => {
    const { roundId } = await answered();
    await closed(roundId);
    await switchModule(t.tenantA, 'grants', false);
    try {
      expect(await inTenant(t.tenantA.id, (tx) => monitoringCounts(tx, [roundId]))).toEqual({
        status: 'grants_off',
      });
    } finally {
      await switchModule(t.tenantA, 'grants', true);
    }
  });
});
