// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation change requests (#197), through the whole API against the
// test database, as app_api: once an organisation has applied its contact
// asks rather than changes, staff approve (writing value history) or
// decline with a reason the applicant sees, a new ask replaces one still
// waiting, and another tenant sees none of it.

import { randomUUID } from 'node:crypto';

import { changeRequestMessages } from '@pixel-scientists/party/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41483');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Status {
  needsApproval: boolean;
  latest: { id: string; state: string; changedFields: string[]; reason: string } | null;
}

interface Request {
  id: string;
  state: string;
  changedFields: string[];
  current: { name: string };
  proposed: { name: string } | null;
}

const details = (name: string, town = 'Northfield') => ({
  name,
  legalForm: 'community_benefit_society',
  registeredAddress: { line1: '1 High Street', town, postcode: 'NF1 2AB' },
});

const own = (organisation: string) => `/portal/organisations/${organisation}`;
const ask = (organisation: string) => `${own(organisation)}/change-request`;
const staff = '/console/organisation-change-requests';

/** An organisation that has applied, through a submission by Ann. */
async function applied() {
  const round = await t.reviewRound();
  const submission = await t.submission(round);
  const [row] = await t.rows<{ organisation_id: string }>(
    'SELECT organisation_id FROM grants.application WHERE id = $1',
    [submission],
  );
  return row?.organisation_id ?? '';
}

describe('organisation change requests', () => {
  it('asks, approves with history, and declines with a reason', async () => {
    const organisation = await applied();

    const before = await answer<Status>(t.send(t.ann, 'GET', ask(organisation)));
    expect(before).toEqual({ needsApproval: true, latest: null });

    const direct = await t.send(t.ann, 'PUT', own(organisation), {
      ...details('Renamed straight away'),
      identifiers: [],
    });
    expect(direct.statusCode).toBe(409);
    expect(direct.json<Problem>().detail).toBe(changeRequestMessages.needsApproval);

    const first = await answer<Status>(
      t.send(t.ann, 'POST', ask(organisation), details('Northfield Garden Trust')),
    );
    expect(first.latest).toMatchObject({ state: 'pending' });
    expect(first.latest?.changedFields).toContain('organisation.name');

    const second = await answer<Status>(
      t.send(t.ann, 'POST', ask(organisation), details('Northfield Garden Trust', 'Eastmere')),
    );
    expect(second.latest?.id).not.toBe(first.latest?.id);
    expect(second.latest?.changedFields).toEqual(
      expect.arrayContaining(['organisation.name', 'organisation.address_town']),
    );

    const waiting = await answer<{ requests: { id: string; state: string }[]; pending: number }>(
      t.send(t.managerA, 'GET', `${staff}?organisation=${organisation}&state=all`),
    );
    expect(waiting.requests.map((each) => each.state)).toEqual(['pending', 'withdrawn']);

    const requestId = second.latest?.id ?? '';
    const shown = await answer<Request>(t.send(t.managerA, 'GET', `${staff}/${requestId}`));
    expect(shown.proposed?.name).toBe('Northfield Garden Trust');
    expect(shown.current.name).not.toBe('Northfield Garden Trust');

    const approved = await answer<Request>(
      t.send(t.managerA, 'POST', `${staff}/${requestId}/approve`),
    );
    expect(approved.state).toBe('approved');
    expect(approved.current.name).toBe('Northfield Garden Trust');
    const history = await t.rows<{ field_id: string }>(
      'SELECT field_id FROM party.value_history WHERE party_id = $1 ORDER BY field_id',
      [organisation],
    );
    expect(history.map((row) => row.field_id)).toEqual(
      expect.arrayContaining(['organisation.address_town', 'organisation.name']),
    );
    const again = await t.send(t.managerA, 'POST', `${staff}/${requestId}/approve`);
    expect(again.statusCode).toBe(409);

    const third = await answer<Status>(
      t.send(t.ann, 'POST', ask(organisation), details('Northfield Garden Trust', 'Westholm')),
    );
    const declined = await answer<Request>(
      t.send(t.managerA, 'POST', `${staff}/${third.latest?.id ?? ''}/decline`, {
        reason: 'Send us proof of the new address.',
      }),
    );
    expect(declined.state).toBe('declined');
    const seen = await answer<Status>(t.send(t.ann, 'GET', ask(organisation)));
    expect(seen.latest).toMatchObject({
      state: 'declined',
      reason: 'Send us proof of the new address.',
    });

    const same = await t.send(
      t.ann,
      'POST',
      ask(organisation),
      details('Northfield Garden Trust', 'Eastmere'),
    );
    expect(same.statusCode).toBe(400);
    expect(same.json<Problem>().detail).toBe(changeRequestMessages.nothingChanged);

    const nothing = await t.send(t.ann, 'DELETE', ask(organisation));
    expect(nothing.statusCode).toBe(409);

    const events = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'party.organisation.change_%' ORDER BY occurred_at`,
      [organisation],
    );
    expect(events.map((event) => event.action)).toContain('party.organisation.change_approved');
    expect(JSON.stringify(events)).not.toContain('Garden Trust');
    expect(JSON.stringify(events)).not.toContain('proof');
  });

  it('shows another tenant nothing', async () => {
    const organisation = await applied();
    const status = await answer<Status>(
      t.send(t.ann, 'POST', ask(organisation), details('Ours alone')),
    );
    const requestId = status.latest?.id ?? '';
    const unknown = randomUUID();
    expectLooksMissing(
      await t.send(t.managerB, 'GET', `${staff}/${requestId}`),
      await t.send(t.managerB, 'GET', `${staff}/${unknown}`),
    );
    expectLooksMissing(
      await t.send(t.managerB, 'POST', `${staff}/${requestId}/approve`),
      await t.send(t.managerB, 'POST', `${staff}/${unknown}/approve`),
    );
    const theirs = await answer<{ requests: { id: string }[] }>(
      t.send(t.managerB, 'GET', `${staff}?state=all`),
    );
    expect(theirs.requests.map((each) => each.id)).not.toContain(requestId);
  });
});

describe('more organisation changes than a list holds', () => {
  it('answers the newest 500 decided changes and says the list is cut short', async () => {
    const organisation = await applied();
    const status = await answer<Status>(
      t.send(t.ann, 'POST', ask(organisation), details('Asked once more')),
    );
    // 500 older asks of the same organisation, all withdrawn, beside the one waiting.
    await t.rows(
      `INSERT INTO party.organisation_change_request
         (tenant_id, organisation_id, proposed, changed_fields, state, requested_by,
          decided_at, created_at)
       SELECT r.tenant_id, r.organisation_id, r.proposed, r.changed_fields, 'withdrawn',
              r.requested_by, now(), r.created_at - n * interval '1 minute'
         FROM party.organisation_change_request r, generate_series(1, 501) AS n
        WHERE r.id = $1`,
      [status.latest?.id ?? ''],
    );
    const path = `${staff}?organisation=${organisation}`;
    const decided = await answer<{ requests: { id: string }[]; truncated?: boolean }>(
      t.send(t.managerA, 'GET', `${path}&state=decided`),
    );
    expect(decided.requests).toHaveLength(500);
    expect(decided.truncated).toBe(true);
    const waiting = await answer<{ requests: { id: string }[]; truncated?: boolean }>(
      t.send(t.managerA, 'GET', `${path}&state=pending`),
    );
    expect(waiting.requests.map((each) => each.id)).toEqual([status.latest?.id]);
    expect(waiting.truncated).toBeUndefined();
  });
});
