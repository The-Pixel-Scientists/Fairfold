// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The risk register (#198), through the whole API against the test database,
// as app_api: a risk keeps every review, the register rolls risks up across
// applications and by organisation, the owner must be able to read
// submissions, and the audit log holds ids, keys and scores only.

import { riskMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41480');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Review {
  likelihood: number;
  impact: number;
  rating: number;
  status: string;
  mitigation: string;
  reviewOn: string | null;
}

interface RiskList {
  risks: {
    id: string;
    category: string;
    title: string;
    owner: { membershipId: string } | null;
    current: Review;
    history: Review[];
  }[];
}

interface Register {
  risks: {
    id: string;
    rating: number;
    previousRating: number | null;
    status: string;
    submission: { id: string; organisation: { id: string }; awarded: boolean };
  }[];
  totals: { open: number; managed: number; closed: number; serious: number; overdue: number };
}

const path = (id: string, tail = '') => `/console/submissions/${id}/risks${tail}`;

describe('the risk register', () => {
  it('records risks, keeps every review and rolls them up', async () => {
    const made = await t.submitted();
    const empty = await answer<RiskList>(t.send(t.managerA, 'GET', path(made.id)));
    expect(empty).toEqual({ risks: [] });

    const first = await answer<RiskList>(
      t.send(t.managerA, 'POST', path(made.id), {
        category: 'delivery',
        title: 'Lead partner withdraws',
        description: 'The partner holding the venue may pull out.',
        ownerId: t.managerA.membershipId,
        review: { likelihood: 4, impact: 4, status: 'open', reviewOn: '2020-01-01' },
      }),
    );
    expect(first.risks).toHaveLength(1);
    const risk = first.risks[0];
    expect(risk?.current).toMatchObject({ likelihood: 4, impact: 4, rating: 16, status: 'open' });
    expect(risk?.owner?.membershipId).toBe(t.managerA.membershipId);

    await answer(
      t.send(t.managerA, 'POST', path(made.id), {
        category: 'financial',
        title: 'Match funding falls short',
        review: { likelihood: 2, impact: 2, status: 'managed' },
      }),
    );

    const reviewed = await answer<RiskList>(
      t.send(t.managerA, 'POST', path(made.id, `/${risk?.id ?? ''}/reviews`), {
        likelihood: 2,
        impact: 4,
        status: 'managed',
        mitigation: 'A second venue is on hold.',
      }),
    );
    const after = reviewed.risks.find((each) => each.id === risk?.id);
    expect(after?.current).toMatchObject({ rating: 8, status: 'managed' });
    expect(after?.history.map((review) => review.rating)).toEqual([8, 16]);

    const changed = await answer<RiskList>(
      t.send(t.managerA, 'PUT', path(made.id, `/${risk?.id ?? ''}`), {
        category: 'compliance',
        title: 'Venue licence lapses',
        ownerId: null,
      }),
    );
    expect(changed.risks.find((each) => each.id === risk?.id)).toMatchObject({
      category: 'compliance',
      title: 'Venue licence lapses',
      owner: null,
    });

    const applicant = await t.send(t.managerA, 'PUT', path(made.id, `/${risk?.id ?? ''}`), {
      category: 'delivery',
      title: 'Someone else owns it',
      ownerId: t.ann.membershipId,
    });
    expect(applicant.statusCode).toBe(400);
    expect(applicant.json<Problem>().detail).toBe(riskMessages.ownerCannotView);

    const register = await answer<Register>(t.send(t.managerA, 'GET', `/console/risks?status=all`));
    const mine = register.risks.filter((row) => row.submission.id === made.id);
    expect(mine.map((row) => row.rating)).toEqual([8, 4]);
    expect(mine[0]?.previousRating).toBe(16);
    expect(mine[0]?.submission.awarded).toBe(false);

    const organisation = mine[0]?.submission.organisation.id ?? '';
    const theirs = await answer<Register>(
      t.send(t.managerA, 'GET', `/console/risks?organisation=${organisation}&status=managed`),
    );
    expect(theirs.risks.every((row) => row.status === 'managed')).toBe(true);
    expect(theirs.risks.every((row) => row.submission.organisation.id === organisation)).toBe(true);

    const events = await t.rows<{ action: string; changes: Record<string, unknown> }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.risk_%'
        ORDER BY occurred_at`,
      [made.id],
    );
    expect(events.map((event) => event.action)).toEqual([
      'grants.application.risk_added',
      'grants.application.risk_added',
      'grants.application.risk_reviewed',
      'grants.application.risk_changed',
    ]);
    expect(JSON.stringify(events)).not.toContain('Lead partner');
    expect(JSON.stringify(events)).not.toContain('second venue');

    const other = await t.send(t.managerB, 'GET', path(made.id));
    expect(other.statusCode).toBe(404);
    const otherRegister = await answer<Register>(
      t.send(t.managerB, 'GET', '/console/risks?status=all'),
    );
    expect(otherRegister.risks.some((row) => row.submission.id === made.id)).toBe(false);
  });
});
