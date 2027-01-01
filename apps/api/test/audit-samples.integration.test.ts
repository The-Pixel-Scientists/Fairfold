// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Random audit samples (#210), through the whole API against the test
// database, as app_api: the pool counts only grants made and released, a
// draw with a given seed picks the same grants again, outcomes are recorded
// and shown on the grant, and another tenant sees none of it.

import { randomUUID } from 'node:crypto';

import { auditMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted, declined, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { earlierWordsOf, expectOlderCopyRefused } from './grants-older-copy.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41481');
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Pool {
  population: number;
  awardedMinor: number;
  programmes: { id: string; title: string; grants: number }[];
  years: number[];
}

interface Sample {
  id: string;
  seed: string;
  method: string;
  requested: number;
  population: number;
  picked: number;
  done: number;
  issues: number;
  programmeTitle: string | null;
  grants: { position: number; outcome: string; note: string; submission: { id: string } }[];
}

const SAMPLES = '/console/audit-samples';

/** A programme with four grants made (£5k, £10k, £15k, £20k), one declined and one unreleased. */
async function grantsMade() {
  const round = await t.reviewRound();
  const roundId = round.open.round.id;
  const made: string[] = [];
  for (const amount of [5_000, 10_000, 15_000, 20_000]) {
    const id = await t.submission(round);
    await t.recorded(id, accepted(amount));
    made.push(id);
  }
  const turnedDown = await t.submission(round);
  await t.recorded(turnedDown, declined);
  await answer(t.release(roundId));
  const later = await t.submission(round);
  await t.recorded(later, accepted(7_000));
  return { programmeId: round.open.programmeId, made, turnedDown, later };
}

const pool = (rules: object, member = t.managerA) =>
  t.send(member, 'POST', `${SAMPLES}/pool`, rules);

const drawn = (body: object) => answer<Sample>(t.send(t.managerA, 'POST', SAMPLES, body), 201);

describe('audit samples', () => {
  it('counts the pool, draws reproducibly and records each audit', async () => {
    const { programmeId, made, turnedDown, later } = await grantsMade();
    const year = new Date().getUTCFullYear();

    const all = await answer<Pool>(pool({ programmeId }));
    expect(all.population).toBe(4);
    expect(all.awardedMinor).toBe(5_000_000);
    expect(all.programmes.find((each) => each.id === programmeId)?.grants).toBe(4);
    expect(all.years).toContain(year);

    const band = await answer<Pool>(
      pool({ programmeId, decidedYear: year, minAwardMinor: 1_000_000, maxAwardMinor: 1_500_000 }),
    );
    expect(band.population).toBe(2);

    const refused = await pool({ programmeId, minAwardMinor: 2_000_000, maxAwardMinor: 1 });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().detail).toBe(auditMessages.band);

    const first = await drawn({
      title: 'Year-end audit',
      rules: { programmeId },
      size: 3,
      seed: 'fair-draw',
    });
    expect(first).toMatchObject({
      seed: 'fair-draw',
      method: 'sha256_rank_v1',
      requested: 3,
      population: 4,
      picked: 3,
      done: 0,
    });
    expect(first.programmeTitle).not.toBeNull();
    expect(first.grants.map((pick) => pick.position)).toEqual([1, 2, 3]);
    const picked = first.grants.map((pick) => pick.submission.id);
    for (const id of picked) expect(made).toContain(id);
    expect(picked).not.toContain(turnedDown);
    expect(picked).not.toContain(later);

    const again = await drawn({
      title: 'The same audit, drawn again',
      rules: { programmeId },
      size: 3,
      seed: 'fair-draw',
    });
    expect(again.grants.map((pick) => pick.submission.id)).toEqual(picked);

    const random = await drawn({ title: 'Spot check', rules: { programmeId }, size: 10 });
    expect(random.seed).toMatch(/^[0-9a-f]{24}$/);
    expect(random.picked).toBe(4);

    const empty = await t.send(t.managerA, 'POST', SAMPLES, {
      title: 'Nothing',
      rules: { programmeId, minAwardMinor: 99_000_000 },
      size: 2,
    });
    expect(empty.statusCode).toBe(409);
    expect(empty.json<Problem>().detail).toBe(auditMessages.emptyPool);

    const [one] = picked as [string];
    const saved = await answer<Sample>(
      t.send(t.managerA, 'PUT', `${SAMPLES}/${first.id}/grants/${one}`, {
        outcome: 'issues_found',
        note: 'Two invoices missing.',
      }),
    );
    expect(saved).toMatchObject({ done: 1, issues: 1 });
    expect(saved.grants[0]).toMatchObject({
      outcome: 'issues_found',
      note: 'Two invoices missing.',
    });

    const notPicked = made.find((id) => !picked.includes(id)) ?? randomUUID();
    const stray = await t.send(t.managerA, 'PUT', `${SAMPLES}/${first.id}/grants/${notPicked}`, {
      outcome: 'no_issues',
    });
    expect(stray.statusCode).toBe(404);

    const audits = await answer<{ audits: { sampleId: string; outcome: string }[] }>(
      t.send(t.managerA, 'GET', `/console/submissions/${one}/audits`),
    );
    expect(audits.audits).toContainEqual(
      expect.objectContaining({ sampleId: first.id, outcome: 'issues_found' }),
    );

    const list = await answer<{ samples: Sample[] }>(t.send(t.managerA, 'GET', SAMPLES));
    expect(list.samples.map((sample) => sample.id)).toEqual(
      expect.arrayContaining([first.id, again.id, random.id]),
    );

    const events = await t.events<{ changes: Record<string, unknown> }>(
      'grants.application.audit_recorded',
      [one],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]?.changes)).not.toContain('invoices');
  });

  it('draws from an offer withdrawn only where something was paid on it (#1207)', async () => {
    const { programmeId, made } = await grantsMade();
    const before = await drawn({ title: 'Before', rules: { programmeId }, size: 4 });
    const [unpaid = '', paid = ''] = made;
    const grant = (id: string, tail: string) => `/console/submissions/${id}${tail}`;
    const instalment = (amountMinor: number, paidOn: string | null) => ({
      payments: [{ dueOn: '2026-04-01', amountMinor, basis: 'liability', paidOn }],
    });
    await answer(t.send(t.managerA, 'PUT', grant(unpaid, '/payments'), instalment(500_000, null)));
    await answer(
      t.send(t.managerA, 'PUT', grant(paid, '/payments'), instalment(400_000, '2026-04-02')),
    );
    // All of it came back, and it had still left the funder.
    await answer(
      t.send(t.managerA, 'POST', grant(paid, '/repayments'), {
        amountMinor: 400_000,
        receivedOn: '2026-06-01',
      }),
    );
    for (const id of [unpaid, paid]) {
      await answer(
        t.send(t.managerA, 'POST', grant(id, '/lifecycle/status'), {
          status: 'offer_withdrawn',
          effectiveOn: '2026-12-01',
        }),
      );
    }

    // The £5,000 award goes, and the £10,000 one stays at its whole amount.
    const now = await answer<Pool>(pool({ programmeId }));
    expect(now).toMatchObject({ population: 3, awardedMinor: 4_500_000 });
    expect(now.programmes.find(({ id }) => id === programmeId)?.grants).toBe(3);
    const after = await drawn({ title: 'After', rules: { programmeId }, size: 4 });
    expect(after.population).toBe(3);
    const picked = after.grants.map(({ submission }) => submission.id);
    expect(picked).toContain(paid);
    expect(picked).not.toContain(unpaid);

    // A sample drawn before keeps both.
    const kept = await answer<Sample>(t.send(t.managerA, 'GET', `${SAMPLES}/${before.id}`));
    expect(kept.grants.map(({ submission }) => submission.id)).toEqual(
      expect.arrayContaining([unpaid, paid]),
    );
  });

  it('refuses an outcome written over one recorded since, and keeps the note it replaced (ADR 0089)', async () => {
    const { programmeId } = await grantsMade();
    const sample = await drawn({ title: 'Two people', rules: { programmeId }, size: 1 });
    const grant = sample.grants[0]?.submission.id ?? '';
    const audited = (note: string) => ({ outcome: 'issues_found', note });
    await expectOlderCopyRefused<{ grants: { updatedAt?: string }[] }>(t, {
      member: t.managerA,
      url: `${SAMPLES}/${sample.id}/grants/${grant}`,
      read: `${SAMPLES}/${sample.id}`,
      bodies: [audited('Two invoices missing.'), audited('One invoice missing.')],
      timeOf: ({ grants }) => grants[0]?.updatedAt,
    });
    expect(await earlierWordsOf(t, grant)).toEqual([
      { field_id: 'grants.audit_sample_grant.note', value: 'Two invoices missing.' },
    ]);
  });

  it('shows another tenant nothing', async () => {
    const { programmeId, made } = await grantsMade();
    const sample = await drawn({ title: 'Ours', rules: { programmeId }, size: 1, seed: 'ours' });
    const unknown = randomUUID();
    expectLooksMissing(
      await t.send(t.managerB, 'GET', `${SAMPLES}/${sample.id}`),
      await t.send(t.managerB, 'GET', `${SAMPLES}/${unknown}`),
    );
    const theirs = await answer<{ samples: Sample[] }>(t.send(t.managerB, 'GET', SAMPLES));
    expect(theirs.samples.map((each) => each.id)).not.toContain(sample.id);
    const [grant] = made as [string];
    expect(
      (await t.send(t.managerB, 'GET', `/console/submissions/${grant}/audits`)).statusCode,
    ).toBe(404);
    const theirPool = await answer<Pool>(pool({ programmeId }, t.managerB));
    expect(theirPool.population).toBe(0);
  });
});
