// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Partners on applications and grants (#195), through the whole API against
// the test database, as app_api: the lead is never a partner, a partner is
// never added twice, shares add up against the award, each partner shows on
// its own record, changes are audited without the note, and another tenant
// sees none of it.

import { randomUUID } from 'node:crypto';

import { partnerMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41482');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface PartnerList {
  lead: { id: string; name: string };
  partners: {
    id: string;
    role: string;
    organisation: { id: string; current: boolean } | null;
    person: { id: string } | null;
    shareMinor: number | null;
    note: string;
  }[];
  sharedMinor: number;
  awardMinor: number | null;
}

interface Partnerships {
  partnerships: {
    partnerId: string;
    role: string;
    submission: {
      id: string;
      lead: { id: string };
      awardMinor: number | null;
      offerWithdrawn?: true;
    };
  }[];
}

const path = (id: string, tail = '') => `/console/submissions/${id}/partners${tail}`;
const list = (id: string, member = t.managerA) =>
  answer<PartnerList>(t.send(member, 'GET', path(id)));

/** Two submissions in one round, each from its own organisation, the first awarded £20,000. */
async function twoSubmissions() {
  const round = await t.reviewRound();
  const [first, second] = [await t.submission(round), await t.submission(round)];
  await t.recorded(first, accepted(20_000));
  await answer(t.release(round.open.round.id));
  const [lead, other] = [(await list(first)).lead.id, (await list(second)).lead.id];
  const [person] = await t.rows<{ id: string }>('SELECT id FROM party.person WHERE user_id = $1', [
    t.ann.userId,
  ]);
  return { first, second, lead, other, person: person?.id ?? '' };
}

describe('partners', () => {
  it('adds, changes and removes partners, and shows them on their records', async () => {
    const { first, lead, other, person } = await twoSubmissions();

    const empty = await list(first);
    expect(empty).toMatchObject({ partners: [], sharedMinor: 0, awardMinor: 2_000_000 });

    const asLead = await t.send(t.managerA, 'POST', path(first), {
      role: 'delivery_partner',
      organisationId: lead,
    });
    expect(asLead.statusCode).toBe(409);
    expect(asLead.json<Problem>().detail).toBe(partnerMessages.lead);

    const added = await answer<PartnerList>(
      t.send(t.managerA, 'POST', path(first), {
        role: 'delivery_partner',
        organisationId: other,
        personId: person,
        shareMinor: 500_000,
        note: 'Runs the evening sessions.',
      }),
    );
    expect(added.partners).toHaveLength(1);
    expect(added.partners[0]).toMatchObject({
      role: 'delivery_partner',
      organisation: { id: other, current: true },
      person: { id: person },
      shareMinor: 500_000,
    });
    expect(added.sharedMinor).toBe(500_000);

    const twice = await t.send(t.managerA, 'POST', path(first), {
      role: 'adviser',
      organisationId: other,
    });
    expect(twice.statusCode).toBe(409);
    expect(twice.json<Problem>().detail).toBe(partnerMessages.twice);

    const unknown = await t.send(t.managerA, 'POST', path(first), {
      role: 'adviser',
      organisationId: randomUUID(),
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<Problem>().detail).toBe(partnerMessages.unknownOrganisation);

    const alone = await answer<PartnerList>(
      t.send(t.managerA, 'POST', path(first), { role: 'adviser', personId: person }),
    );
    expect(alone.partners).toHaveLength(2);

    const partnerId = added.partners[0]?.id ?? '';
    const changed = await answer<PartnerList>(
      t.send(t.managerA, 'PUT', path(first, `/${partnerId}`), {
        role: 'joint_applicant',
        personId: null,
        shareMinor: 800_000,
        note: '',
      }),
    );
    expect(changed.partners.find((each) => each.id === partnerId)).toMatchObject({
      role: 'joint_applicant',
      person: null,
      shareMinor: 800_000,
      note: '',
    });

    const theirs = await answer<Partnerships>(
      t.send(t.managerA, 'GET', `/console/partnerships?organisation=${other}`),
    );
    expect(theirs.partnerships).toHaveLength(1);
    const [only] = theirs.partnerships;
    expect(only?.partnerId).toBe(partnerId);
    expect(only?.role).toBe('joint_applicant');
    expect(only?.submission.id).toBe(first);
    expect(only?.submission.lead.id).toBe(lead);
    expect(only?.submission.awardMinor).toBe(2_000_000);
    expect(only?.submission.offerWithdrawn).toBeUndefined();
    const people = await answer<Partnerships>(
      t.send(t.managerA, 'GET', `/console/partnerships?person=${person}`),
    );
    expect(people.partnerships.map((row) => row.submission.id)).toContain(first);
    const both = await t.send(
      t.managerA,
      'GET',
      `/console/partnerships?organisation=${other}&person=${person}`,
    );
    expect(both.statusCode).toBe(400);

    const removed = await answer<PartnerList>(
      t.send(t.managerA, 'DELETE', path(first, `/${partnerId}`)),
    );
    expect(removed.partners.map((each) => each.id)).not.toContain(partnerId);

    const events = await t.events<{ action: string; changes: Record<string, unknown> }>(
      'grants.application.partner_added',
      [first],
    );
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain('evening');
    expect(await t.events('grants.application.partner_removed', [first])).toHaveLength(1);
  });

  it('says that an offer was withdrawn, and measures no share against it (#1207)', async () => {
    const { first, other } = await twoSubmissions();
    await answer(
      t.send(t.managerA, 'POST', path(first), {
        role: 'delivery_partner',
        organisationId: other,
        shareMinor: 500_000,
      }),
    );
    await answer(
      t.send(t.managerA, 'POST', `/console/submissions/${first}/lifecycle/status`, {
        status: 'offer_withdrawn',
        effectiveOn: '2026-12-01',
      }),
    );
    expect(await list(first)).toMatchObject({ sharedMinor: 500_000, awardMinor: null });
    const { partnerships } = await answer<Partnerships>(
      t.send(t.managerA, 'GET', `/console/partnerships?organisation=${other}`),
    );
    expect(partnerships.map(({ submission }) => submission.offerWithdrawn)).toEqual([true]);
  });

  it('refuses a change made from an older copy, and keeps what the note said', async () => {
    const { first, other } = await twoSubmissions();
    const added = await answer<PartnerList>(
      t.send(t.managerA, 'POST', path(first), {
        role: 'co_funder',
        organisationId: other,
        note: 'Runs the evening sessions.',
      }),
    );
    const url = path(first, `/${added.partners[0]?.id ?? ''}`);
    const noted = (note: string) => ({
      role: 'co_funder',
      personId: null,
      shareMinor: null,
      note,
    });
    await expectOlderCopyRefused<{ partners: { updatedAt: string }[] }>(t, {
      member: t.managerA,
      url,
      read: path(first),
      bodies: [noted('Runs the morning sessions.'), noted('Lends the hall.')],
      timeOf: ({ partners }) => partners[0]?.updatedAt,
    });
    await answer(t.send(t.managerA, 'DELETE', url));
    const kept = await t.rows<{ value: string }>(
      `SELECT value FROM app.earlier_value WHERE entity_id = $1 AND field_id = 'grants.application_partner.note'`,
      [first],
    );
    expect(kept.map(({ value }) => value).toSorted()).toEqual([
      'Lends the hall.',
      'Runs the evening sessions.',
      'Runs the morning sessions.',
    ]);
  });

  it('shows another tenant nothing', async () => {
    const { first, other } = await twoSubmissions();
    const added = await answer<PartnerList>(
      t.send(t.managerA, 'POST', path(first), { role: 'co_funder', organisationId: other }),
    );
    const partnerId = added.partners[0]?.id ?? '';
    const unknown = randomUUID();
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(first)),
      await t.send(t.managerB, 'GET', path(unknown)),
    );
    expectLooksMissing(
      await t.send(t.managerB, 'DELETE', path(first, `/${partnerId}`)),
      await t.send(t.managerB, 'DELETE', path(unknown, `/${unknown}`)),
    );
    const seen = await answer<Partnerships>(
      t.send(t.managerB, 'GET', `/console/partnerships?organisation=${other}`),
    );
    expect(seen.partnerships).toEqual([]);
  });
});
