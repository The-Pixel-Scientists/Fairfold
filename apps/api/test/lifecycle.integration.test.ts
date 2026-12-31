// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grant's lifecycle status and staff roles over time (#205), through the
// whole API against the test database, as app_api: statuses are added with
// their dates and never lost, a new holder of a role ends the last one's the
// day before, and the audit log holds keys, ids and dates only.

import { lifecycleMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41438');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Lifecycle {
  status: { status: string; effectiveOn: string } | null;
  next: { status: string; effectiveOn: string } | null;
  history: { status: string; effectiveOn: string; recordedBy: { membershipId: string } }[];
  roles: {
    id: string;
    role: string;
    member: { membershipId: string };
    startsOn: string;
    endsOn: string | null;
  }[];
}

const path = (id: string, tail = '') => `/console/submissions/${id}/lifecycle${tail}`;

describe('a grant over time', () => {
  it('keeps every status and who held each role when', async () => {
    const made = await t.submitted();
    const early = await t.send(t.managerA, 'POST', path(made.id, '/status'), {
      status: 'under_offer',
      effectiveOn: '2026-10-05',
    });
    expect(early.statusCode).toBe(409);
    expect(early.json<Problem>().detail).toBe(lifecycleMessages.notAwarded);

    await t.recorded(made.id, accepted(25_000));
    const empty = await answer<Lifecycle>(t.send(t.managerA, 'GET', path(made.id)));
    expect(empty).toEqual({ status: null, next: null, history: [], roles: [] });

    await answer(
      t.send(t.managerA, 'POST', path(made.id, '/status'), {
        status: 'under_offer',
        effectiveOn: '2026-10-05',
      }),
    );
    const awarded = await answer<Lifecycle>(
      t.send(t.managerA, 'POST', path(made.id, '/status'), {
        status: 'awarded',
        effectiveOn: '2026-11-02',
      }),
    );
    expect(awarded.status).toEqual({ status: 'awarded', effectiveOn: '2026-11-02' });
    expect(awarded.history.map((row) => row.status)).toEqual(['awarded', 'under_offer']);
    expect(awarded.history[0]?.recordedBy.membershipId).toBe(t.managerA.membershipId);

    const first = await answer<Lifecycle>(
      t.send(t.managerA, 'POST', path(made.id, '/roles'), {
        role: 'case_officer',
        membershipId: t.managerA.membershipId,
        startsOn: '2027-02-01',
      }),
    );
    expect(first.roles).toEqual([
      expect.objectContaining({ role: 'case_officer', startsOn: '2027-02-01', endsOn: null }),
    ]);
    const same = await t.send(t.managerA, 'POST', path(made.id, '/roles'), {
      role: 'case_officer',
      membershipId: t.managerA.membershipId,
      startsOn: '2027-03-01',
    });
    expect(same.statusCode).toBe(409);
    const applicant = await t.send(t.managerA, 'POST', path(made.id, '/roles'), {
      role: 'lead',
      membershipId: t.ann.membershipId,
      startsOn: '2027-03-01',
    });
    expect(applicant.statusCode).toBe(400);

    const roleId = first.roles[0]?.id ?? '';
    const ended = await answer<Lifecycle>(
      t.send(t.managerA, 'POST', path(made.id, `/roles/${roleId}/end`), { endsOn: '2027-06-30' }),
    );
    expect(ended.roles[0]?.endsOn).toBe('2027-06-30');
    const again = await t.send(t.managerA, 'POST', path(made.id, `/roles/${roleId}/end`), {
      endsOn: '2027-07-30',
    });
    expect(again.statusCode).toBe(409);

    await answer(
      t.send(t.managerA, 'POST', path(made.id, '/roles'), {
        role: 'budget_holder',
        membershipId: t.managerA.membershipId,
        startsOn: '2027-02-01',
      }),
    );
    const events = await t.rows<{ action: string }>(
      `SELECT action FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.%_changed'`,
      [made.id],
    );
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'grants.application.status_changed',
        'grants.application.role_changed',
      ]),
    );

    const other = await t.send(t.managerB, 'GET', path(made.id));
    expect(other.statusCode).toBe(404);

    // The grant's history, newest first, narrowed to one field or one person.
    type History = { events: { action: string; changes: Record<string, unknown> }[] };
    const history = (query = '') =>
      answer<History>(t.send(t.managerA, 'GET', `/console/submissions/${made.id}/history${query}`));
    const all = await history();
    expect(all.events.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'grants.application.status_changed',
        'grants.application.role_changed',
      ]),
    );
    const statuses = await history('?field=grants.grant_status.status');
    expect(statuses.events).toHaveLength(2);
    expect(statuses.events[0]?.changes['grants.grant_status.status']).toEqual({
      before: 'under_offer',
      after: 'awarded',
    });
    const nobody = await history('?by=00000000-0000-4000-8000-000000000000');
    expect(nobody.events).toEqual([]);
    const elsewhere = await t.send(t.managerB, 'GET', `/console/submissions/${made.id}/history`);
    expect(elsewhere.statusCode).toBe(404);
  });
});

describe('a status from a day to come (#1134)', () => {
  it('waits for its day, and never hides one given since', async () => {
    const made = await t.submitted();
    await t.recorded(made.id, accepted(25_000));
    const give = (status: string, effectiveOn: string) =>
      answer<Lifecycle>(
        t.send(t.managerA, 'POST', path(made.id, '/status'), { status, effectiveOn }),
      );
    const waiting = await give('completed', '2090-06-30');
    expect(waiting.status).toBeNull();
    expect(waiting.next).toEqual({ status: 'completed', effectiveOn: '2090-06-30' });

    const now = await give('offer_withdrawn', '2026-12-01');
    expect(now.status).toEqual({ status: 'offer_withdrawn', effectiveOn: '2026-12-01' });
    expect(now.next).toEqual({ status: 'completed', effectiveOn: '2090-06-30' });
    expect(now.history).toHaveLength(2);
  });
});

describe('the officer on the register (#241)', () => {
  type Register = {
    grants: { id: string; officer: { membershipId: string; name: string | null } | null }[];
  };
  const officerOn = async (id: string, query = '', member = t.managerA) =>
    (
      await answer<Register>(t.send(member, 'GET', `/console/grants?sort=decided${query}`))
    ).grants.find((grant) => grant.id === id)?.officer?.membershipId ?? null;

  it('is the grant’s case officer today, else whoever owned the submission', async () => {
    const made = await t.submitted();
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${made.id}/owner`, {
        ownerId: t.managerA.membershipId,
      }),
    );
    await t.recorded(made.id, accepted(25_000));
    expect(await officerOn(made.id)).toBe(t.managerA.membershipId);

    await answer(
      t.send(t.managerA, 'POST', path(made.id, '/roles'), {
        role: 'case_officer',
        membershipId: t.ada.membershipId,
        startsOn: '2026-01-01',
      }),
    );
    expect(await officerOn(made.id)).toBe(t.ada.membershipId);
    expect(await officerOn(made.id, '&officer=me', t.ada)).toBe(t.ada.membershipId);
    expect(await officerOn(made.id, '&officer=me')).toBeNull();
  });
});
