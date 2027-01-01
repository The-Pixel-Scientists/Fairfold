// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Community votes (#119, ADR 0068), through the whole API against the test
// database: staff set a vote up, people sign up by email, are listed or are
// handed a code, each casts one ballot with no session, and staff count,
// confirm and publish. While voting is open nothing staff can read says who
// voted; nothing ever says for what; and another tenant sees none of it.

import { randomUUID } from 'node:crypto';

import { withTenant } from '@pixel-scientists/db';
import {
  closingTimeWords,
  publicVoteMessages,
  voteMessages,
  type PublicVote,
  type VoteCandidate,
  type VoteDetail,
  type VoteList,
  type VoterList,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { reminderScanJob } from '../src/reminders.ts';
import { voteLinkJob, voteLinksJob } from '../src/vote-emails.ts';
import type { ModuleJob } from '../src/worker/registry.ts';
import {
  accepted,
  declined,
  PORTAL,
  startDecisionsApi,
  type DecisionsApi,
} from './decisions-api.ts';
import { earlierWordsOf, expectOlderCopyRefused } from './grants-older-copy.ts';
import { answer, type Problem } from './programme-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: DecisionsApi;

beforeAll(async () => {
  t = await startDecisionsApi('41543', (database) => ({ database }));
}, 60_000);

afterAll(async () => {
  await t.close();
});

const DAY = 24 * 60 * 60 * 1000;
/** A time on the London clock, `days` from now. */
const at = (days: number) =>
  new Date(Date.now() + days * DAY)
    .toLocaleString('sv-SE', { timeZone: 'Europe/London' })
    .slice(0, 16)
    .replace(' ', 'T');

const vote = (change: object = {}) => ({
  title: 'Choose the Shoreline projects',
  introduction: 'Three projects, and room for one.',
  kind: 'one',
  opensAt: at(-1),
  closesAt: at(5),
  ...change,
});
const path = (id: string, tail = '') => `/console/votes/${id}${tail}`;
const read = (id: string) => answer<VoteDetail>(t.send(t.managerA, 'GET', path(id)));
const post = (id: string, tail: string, body?: object) =>
  t.send(t.managerA, 'POST', path(id, tail), body);
const move = (id: string, to: string, more: object = {}) => post(id, '/move', { to, ...more });
const voters = (id: string, query = '') =>
  answer<VoterList>(t.send(t.managerA, 'GET', path(id, `/voters${query}`)));

const page = (id: string, tail = '') =>
  `/public/tenants/${t.managerA.tenant.slug}/votes/${id}${tail}`;
const anyone = (id: string, tail: string, body: object) =>
  t.send(undefined, 'POST', page(id, tail), body);
const cast = (id: string, key: string, choices: string[]) =>
  anyone(id, '/ballot', { key, choices });
const signUp = (id: string, email: string, more: object = {}) =>
  anyone(id, '/sign-up', { email, agrees: true, ...more });

async function refused(response: ReturnType<typeof t.send>, status: number, detail: string) {
  const given = await response;
  expect(given.statusCode, given.body).toBe(status);
  const problem = given.json<Problem & { errors?: { message: string }[] }>();
  expect([problem.detail, ...(problem.errors ?? []).map(({ message }) => message)]).toContain(
    detail,
  );
}

/** A round with submissions from three organisations, and a draft vote with each on the ballot. */
async function drafted(change: object = {}, cost?: number) {
  const round = await t.reviewRound();
  const submissions = [
    await t.submission(round),
    await t.submission(round),
    await t.submission(round),
  ];
  const { id } = await answer<VoteDetail>(
    t.send(t.managerA, 'POST', `/console/rounds/${round.open.round.id}/votes`, vote(change)),
    201,
  );
  for (const [index, submissionId] of submissions.entries()) {
    await answer(
      post(id, '/options', {
        submissionId,
        title: ['Garden', 'Hall roof', 'Kitchen'][index],
        agreed: true,
        ...(cost === undefined ? {} : { costMinor: cost * (index + 1) }),
      }),
    );
  }
  const detail = await read(id);
  const [garden = '', hall = '', kitchen = ''] = detail.options.map((option) => option.id);
  return { id, roundId: round.open.round.id, submissions, options: { garden, hall, kitchen } };
}

/** The same with `codes` printed, set and open. */
async function open(codes = 3, change: object = {}) {
  const made = await drafted(change);
  const printed = await answer<{ codes: string[] }>(
    post(made.id, '/codes', { codes, batch: 'Harbour fair' }),
  );
  await answer(move(made.id, 'set'));
  return { ...made, codes: printed.codes };
}

/** Runs what is queued for `job`, as the worker does. */
async function work(job: ModuleJob) {
  const tenant = t.managerA.tenant.id;
  const waiting = await t.rows<{ id: string; data: Record<string, unknown> }>(
    "DELETE FROM pgboss.job WHERE name = $1 AND data->>'tenantId' = $2 RETURNING id, data",
    [job.queue.name, tenant],
  );
  for (const { id, data } of waiting) {
    const { tenantId, requestId, causingUserId, ...rest } = data;
    await withTenant(t.worker, trustedTenantId(tenantId as string), (trx) =>
      job.handler(trx, {
        id,
        data: rest,
        context: {
          sender: t.jobs,
          requestId: requestId as string,
          causingUserId: causingUserId as string | null,
        },
      }),
    );
  }
  return waiting.length;
}
const emailLinks = async () => {
  await work(voteLinksJob());
  return work(voteLinkJob({ sender: t.mail.sender, portalOrigin: PORTAL }));
};
const emailsTo = (address: string) => t.sent.filter(({ to }) => to === address);
const keyIn = (text = '') => /#([A-Za-z0-9_-]{43})\s/.exec(text)?.[1] ?? '';

describe('setting a vote up', () => {
  it('finds submissions in the round alone, and says what is left to do', async () => {
    const round = await t.reviewRound();
    const submissionId = await t.submission(round);
    const elsewhere = await t.submission(await t.reviewRound());
    const created = await answer<VoteDetail>(
      t.send(
        t.managerA,
        'POST',
        `/console/rounds/${round.open.round.id}/votes`,
        vote({ opensAt: at(3) }),
      ),
      201,
    );
    expect(created).toMatchObject({
      state: 'draft',
      timeZone: 'Europe/London',
      publicUrl: `${PORTAL}/${t.managerA.tenant.slug}/votes/${created.id}`,
      toFinish: [voteMessages.needsTwo, voteMessages.needsWayIn],
    });
    const found = await answer<{ candidates: VoteCandidate[] }>(
      t.send(t.managerA, 'GET', path(created.id, '/candidates')),
    );
    expect(found.candidates.map((candidate) => candidate.submissionId)).toEqual([submissionId]);

    await refused(
      post(created.id, '/options', { submissionId: elsewhere, title: 'Pool' }),
      400,
      voteMessages.notInRound,
    );
    await answer(post(created.id, '/options', { submissionId, title: 'Pool' }));
    await refused(
      post(created.id, '/options', { submissionId, title: 'Pool' }),
      400,
      voteMessages.optionTwice,
    );
    await refused(move(created.id, 'set'), 409, voteMessages.needsAgreement);
    expect((await expectList({ need: 'finish' })).map(({ id }) => id)).toContain(created.id);
  });

  it('keeps what voters see once it is set, and lets staff undo that before it opens', async () => {
    const { id, options } = await drafted({
      opensAt: at(2),
      signUp: true,
      eligibility: 'I live here.',
    });
    await answer(
      t.send(t.managerA, 'PUT', path(id, '/options'), {
        optionIds: [options.kitchen, options.garden, options.hall],
      }),
    );
    const set = await answer<VoteDetail>(move(id, 'set'));
    expect(set.state).toBe('upcoming');
    expect(set.options.map(({ title }) => title)).toEqual(['Kitchen', 'Garden', 'Hall roof']);
    await refused(
      t.send(t.managerA, 'PUT', path(id), vote({ title: 'Changed' })),
      409,
      voteMessages.notDraft,
    );
    expect((await answer<VoteDetail>(move(id, 'draft'))).state).toBe('draft');
    await answer(t.send(t.managerA, 'PUT', path(id), vote({ title: 'Changed', closesAt: at(4) })));
    expect((await read(id)).title).toBe('Changed');
    const [event] = await t.events('grants.vote.changed', [id]);
    expect(event).toMatchObject({
      changes: {
        'grants.vote.title': { before: vote().title, after: 'Changed' },
        'grants.vote.sign_up': { before: true, after: false },
        'grants.vote.eligibility': { before: 'I live here.', after: '' },
      },
    });
  });

  it('refuses each part written over one a colleague has changed since (ADR 0089)', async () => {
    const { id, options } = await drafted();
    const { garden, hall, kitchen } = options;
    const member = t.managerA;
    await expectOlderCopyRefused(t, {
      member,
      url: path(id),
      bodies: [vote({ introduction: 'One of three.' }), vote({ introduction: 'Pick one.' })],
    });
    await expectOlderCopyRefused<VoteDetail>(t, {
      member,
      url: path(id, '/options'),
      read: path(id),
      bodies: [{ optionIds: [hall, garden, kitchen] }, { optionIds: [kitchen, hall, garden] }],
      timeOf: (copy) => copy.optionsUpdatedAt,
    });
    await expectOlderCopyRefused<VoteDetail>(t, {
      member,
      url: path(id, `/options/${garden}`),
      read: path(id),
      bodies: [
        { title: 'Garden', summary: 'Beds for all.', agreed: true },
        { title: 'The garden', summary: '', agreed: true },
      ],
      timeOf: (copy) => copy.options.find((option) => option.id === garden)?.updatedAt,
    });
    expect(
      (await t.events<{ changes: object }>('grants.vote.changed', [id])).map(
        ({ changes }) => changes,
      ),
    ).toMatchObject([
      { 'grants.vote.introduction': { before: vote().introduction, after: 'One of three.' } },
      { 'grants.vote.introduction': { before: 'One of three.', after: 'Pick one.' } },
    ]);
    expect(
      (await t.events<{ changes: object }>('grants.vote.option_changed', [id])).map(
        ({ changes }) => changes,
      ),
    ).toMatchObject([
      { 'grants.vote_option.summary': { before: '', after: 'Beds for all.' } },
      { 'grants.vote_option.title': { before: 'Garden', after: 'The garden' } },
    ]);
    expect(await earlierWordsOf(t, id)).toEqual([
      { field_id: 'grants.vote_option.position', value: '1. Garden\n2. Hall roof\n3. Kitchen' },
      { field_id: 'grants.vote_option.position', value: '1. Hall roof\n2. Garden\n3. Kitchen' },
    ]);
  });

  it('only moves a closing time later, and never opens a vote again', async () => {
    const { id } = await open();
    await refused(move(id, 'extended', { closesAt: at(4) }), 400, voteMessages.closesLater);
    expect((await answer<VoteDetail>(move(id, 'extended', { closesAt: at(9) }))).closesAt).toBe(
      at(9),
    );
    expect((await answer<VoteDetail>(move(id, 'closed'))).state).toBe('closed');
    await refused(move(id, 'extended', { closesAt: at(12) }), 409, voteMessages.registerClosed);
    await refused(post(id, '/codes', { codes: 1 }), 409, voteMessages.registerClosed);
  });
});

const expectList = async (query: Record<string, string>) =>
  (
    await answer<VoteList>(
      t.send(t.managerA, 'GET', `/console/votes?${new URLSearchParams(query).toString()}`),
    )
  ).votes;

describe('the public page', () => {
  it('shows an open vote to anyone, and one 404 for every vote they cannot see', async () => {
    const { id } = await open();
    const shown = await answer<PublicVote>(t.send(undefined, 'GET', page(id)));
    expect(shown).toMatchObject({ state: 'open', results: null, outcomeNote: null });
    expect(shown.options.map(({ title }) => title)).toEqual(['Garden', 'Hall roof', 'Kitchen']);
    expect(JSON.stringify(shown)).not.toContain('Allotment');

    const draft = await drafted();
    for (const url of [
      page(draft.id),
      page(randomUUID()),
      `/public/tenants/${t.tenantB.slug}/votes/${id}`,
    ]) {
      const missing = await t.send(undefined, 'GET', url);
      expect(missing.statusCode).toBe(404);
      expect(missing.body).not.toContain(id);
    }
  });

  it('takes one ballot from each code, however it is typed, and says why it refuses another', async () => {
    const { id, codes, options } = await open();
    const [first = '', second = ''] = codes;
    const check = (key: string) =>
      answer<{ voter: string }>(anyone(id, '/voter', { key })).then(({ voter }) => voter);
    expect(await check(first.toLowerCase().replaceAll('-', ' '))).toBe('ready');
    expect(await check('AAAA-BBBB-CCCC')).toBe('unknown');
    await refused(cast(id, first, [options.garden, options.hall]), 400, publicVoteMessages.invalid);
    await answer(cast(id, first, [options.garden]));
    expect(await check(first)).toBe('voted');
    await refused(cast(id, first, [options.hall]), 409, publicVoteMessages.voted);
    await refused(cast(id, 'AAAA-BBBB-CCCC', [options.hall]), 400, publicVoteMessages.unknown);

    const raced = await Promise.all([
      cast(id, second, [options.garden]),
      cast(id, second, [options.kitchen]),
    ]);
    expect(raced.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
  });

  it('answers the same whoever signs up, and emails each address what is true of it', async () => {
    const { id, options } = await open(1, {
      signUp: true,
      eligibility: 'I live in the harbour area.',
      postcodeAreas: ['ex4', 'TQ'],
    });
    await refused(signUp(id, 'no@example.org'), 400, publicVoteMessages.postcode);
    const answers = [
      await signUp(id, 'Sam+vote@example.org', { postcode: 'ex4 3sr' }),
      await signUp(id, 'sam@example.org', { postcode: 'EX4 3SR' }),
      await signUp(id, 'far@example.org', { postcode: 'M1 1AE' }),
    ];
    expect(new Set(answers.map(({ body }) => body)).size).toBe(1);
    // The second is the same person within two minutes, so nothing more goes.
    expect(emailsTo('sam@example.org')).toHaveLength(0);
    expect(emailsTo('far@example.org')[0]?.text).toContain('not in the area');
    const [email] = emailsTo('Sam+vote@example.org');
    expect(email?.text).toContain(`${PORTAL}/${t.managerA.tenant.slug}/votes/${id}#`);

    await answer(cast(id, keyIn(email?.text), [options.hall]));
    await asMigratorIn(t.managerA.tenant.id, (client) =>
      client.query("UPDATE grants.vote_voter SET link_sent_at = now() - interval '1 hour'"),
    );
    await signUp(id, 'sam@example.org', { postcode: 'EX4 3SR' });
    expect(emailsTo('sam@example.org')[0]?.text).toContain('already voted');
    expect(keyIn(emailsTo('sam@example.org')[0]?.text)).toBe('');
    // The postcode is checked and dropped.
    const rows = await t.rows('SELECT * FROM grants.vote_voter WHERE vote_id = $1', [id]);
    expect(JSON.stringify(rows)).not.toContain('3SR');
  });
});

describe('listed voters', () => {
  it('writes the closing time the way the funder chose, to somebody listed and somebody who asked', async () => {
    const formats = (to: string) =>
      asMigratorIn(t.managerA.tenant.id, (client) =>
        client.query('UPDATE app.tenant SET formats = $2 WHERE id = $1', [
          t.managerA.tenant.id,
          to,
        ]),
      );
    await formats('en-US');
    try {
      const { id } = await open(1, { signUp: true, eligibility: 'I live here.' });
      await answer(post(id, '/voters', { voters: [{ email: 'listed@example.net' }] }));
      await answer(post(id, '/links', { to: 'waiting' }));
      await emailLinks();
      await signUp(id, 'asked@example.net');
      const { closesAt, timeZone } = await read(id);
      const closes = closingTimeWords(new Date(closesAt), timeZone, 'en-US');
      expect(closes).not.toBe(closingTimeWords(new Date(closesAt), timeZone));
      for (const address of ['listed@example.net', 'asked@example.net']) {
        expect(emailsTo(address)[0]?.text, address).toContain(closes);
      }
    } finally {
      await formats('en-GB');
    }
  });

  it('emails a link to each once, reminds those who have not voted, and shows staff neither who nor when', async () => {
    const { id, options } = await open();
    const list = [
      { email: 'ada@example.net', name: 'Ada' },
      { email: 'ADA+2@example.net' },
      { email: 'bo@example.net' },
    ];
    expect(await answer(post(id, '/voters', { voters: list }))).toEqual({ added: 2, already: 1 });
    expect((await read(id)).register).toMatchObject({ voters: 5, listed: 2, codes: 3, waiting: 2 });
    await answer(post(id, '/links', { to: 'waiting' }));
    expect((await read(id)).register).toMatchObject({ waiting: 0, sending: 2 });
    expect(await emailLinks()).toBe(2);
    expect((await read(id)).register).toMatchObject({ waiting: 0, sending: 0 });
    await refused(post(id, '/links', { to: 'waiting' }), 409, voteMessages.nobodyWaiting);

    const bo = keyIn(emailsTo('bo@example.net')[0]?.text);
    await answer(cast(id, bo, [options.garden]));
    const before = await voters(id);
    expect(before.voters.every(({ voted }) => voted === null)).toBe(true);

    await answer(post(id, '/links', { to: 'not_voted' }));
    await emailLinks();
    expect(emailsTo('bo@example.net')).toHaveLength(1);
    const ada = t.sent.filter(({ to }) => to.toLowerCase().startsWith('ada'));
    expect(ada).toHaveLength(2);
    expect(ada[1]?.subject).toContain('Reminder');
    expect((await voters(id)).voters).toEqual(before.voters);
    await refused(post(id, '/links', { to: 'not_voted' }), 409, voteMessages.remindedToday);
    // The first link stopped working when the second was made.
    await refused(cast(id, keyIn(ada[0]?.text), [options.garden]), 400, publicVoteMessages.unknown);
    await answer(cast(id, keyIn(ada[1]?.text), [options.kitchen]));
  });

  it('marks an address the mail server refuses, and tries again when it cannot be reached', async () => {
    const { id } = await open();
    await answer(post(id, '/voters', { voters: [{ email: 'gone@example.net' }] }));
    await answer(post(id, '/links', { to: 'waiting' }));
    await work(voteLinksJob());
    t.sendWith(() => Promise.resolve({ sent: false, code: 'connection_failed' }));
    const link = voteLinkJob({ sender: t.mail.sender, portalOrigin: PORTAL });
    await expect(work(link)).rejects.toThrow();
    expect((await read(id)).register).toMatchObject({ sending: 1, failed: 0 });
    t.sendWith(() => Promise.resolve({ sent: false, code: 'recipient_refused' }));
    await answer(post(id, '/links', { to: 'waiting' }));
    await emailLinks();
    t.restore();
    expect((await read(id)).register).toMatchObject({ sending: 0, failed: 1 });
    expect((await voters(id, '?link=failed')).voters.map(({ email }) => email)).toEqual([
      'gone@example.net',
    ]);
  });

  it('takes somebody off before voting opens, and only their details after', async () => {
    const early = await drafted({ opensAt: at(2) });
    await answer(post(early.id, '/voters', { voters: [{ email: 'cy@example.net', name: 'Cy' }] }));
    const [cy] = (await voters(early.id)).voters;
    const off = (id: string, voterId = '') =>
      t.send(t.managerA, 'DELETE', path(id, `/voters/${voterId}`));
    expect(await answer(off(early.id, cy?.id))).toEqual({ removed: 'voter' });
    expect((await read(early.id)).register.voters).toBe(0);

    const late = await open();
    await answer(post(late.id, '/voters', { voters: [{ email: 'di@example.net', name: 'Di' }] }));
    const [di] = (await voters(late.id, '?q=di@')).voters;
    expect(await answer(off(late.id, di?.id))).toEqual({ removed: 'details' });
    expect((await read(late.id)).register.voters).toBe(4);
    const [row] = await t.rows('SELECT email, name FROM grants.vote_voter WHERE id = $1', [di?.id]);
    expect(row).toEqual({ email: null, name: '' });
  });

  it('deletes a register once its time is up, and says so in the audit log', async () => {
    const { id, codes, options } = await open(2, { keepVotersDays: 1 });
    await answer(cast(id, codes[0] ?? '', [options.garden]));
    await answer(move(id, 'closed'));
    await answer(post(id, '/count'));
    await asMigratorIn(t.managerA.tenant.id, async (client) => {
      await client.query('ALTER TABLE grants.vote DISABLE TRIGGER keep_vote');
      await client.query(
        `UPDATE grants.vote SET opens_at = opens_at - interval '9 days',
                closes_at = closes_at - interval '9 days' WHERE id = $1`,
        [id],
      );
      await client.query('ALTER TABLE grants.vote ENABLE TRIGGER keep_vote');
    });
    const tenant = t.managerA.tenant.id;
    await withTenant(t.worker, trustedTenantId(tenant), (trx) =>
      reminderScanJob().handler(trx, {
        id: randomUUID(),
        data: { slot: randomUUID() },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      }),
    );
    const kept = await read(id);
    expect(kept.register.voters).toBe(0);
    expect(kept.counts[0]).toMatchObject({ voters: 2, ballots: 1, agrees: true });
    expect(await t.events('grants.vote.voters_deleted', [id])).toHaveLength(1);
  });
});

describe('counting and after', () => {
  it('counts what was cast, confirms with reasons, and publishes once every applicant knows', async () => {
    const { id, codes, options, submissions, roundId } = await open(3);
    const [one = '', two = '', three = ''] = codes;
    await answer(cast(id, one, [options.hall]));
    await answer(cast(id, two, [options.hall]));
    const during = await read(id);
    expect(during.turnout.map(({ ballots }) => ballots)).toEqual([2]);
    await refused(post(id, '/count'), 409, voteMessages.notClosed);
    await answer(move(id, 'closed'));
    await refused(cast(id, three, [options.garden]), 409, publicVoteMessages.closed);
    expect((await expectList({ need: 'count' })).map((row) => row.id)).toContain(id);

    const counted = await answer<VoteDetail>(post(id, '/count'));
    expect(counted.state).toBe('counted');
    expect(counted.counts[0]).toMatchObject({ number: 1, voters: 3, ballots: 2, agrees: true });
    expect(counted.counts[0]?.results[0]).toEqual({
      optionId: options.hall,
      votes: 2,
      score: 2,
      place: 1,
      tied: false,
    });
    const again = await answer<VoteDetail>(post(id, '/count'));
    expect(again.counts.map(({ number }) => number)).toEqual([2, 1]);
    expect(again.counts[0]?.digest).toBe(again.counts[1]?.digest);
    // Who voted is known now. For what is not, and never was.
    expect((await voters(id)).voters.map(({ voted }) => voted).sort()).toEqual([false, true, true]);

    const outcome = (reason: string) =>
      t.send(t.managerA, 'PUT', path(id, '/outcome'), {
        note: 'Thank you to everybody who voted.',
        options: [
          { optionId: options.garden, goesForward: true },
          { optionId: options.hall, goesForward: false, reason },
          { optionId: options.kitchen, goesForward: false },
        ],
      });
    await refused(outcome(''), 400, voteMessages.reasonNeeded);
    expect((await answer<VoteDetail>(outcome('The hall has been sold.'))).state).toBe('confirmed');
    const forward = (ids: string[], note: string) => ({
      note,
      options: Object.values(options).map((optionId) => ({
        optionId,
        goesForward: ids.includes(optionId),
        reason: ids.includes(options.hall) || optionId !== options.hall ? '' : 'It is sold.',
      })),
    });
    await expectOlderCopyRefused(t, {
      member: t.managerA,
      url: path(id, '/outcome'),
      read: path(id),
      bodies: [
        forward([options.hall], 'The hall won.'),
        forward([options.garden], 'Thank you to everybody who voted.'),
      ],
    });
    expect(await earlierWordsOf(t, id)).toEqual([
      {
        field_id: 'grants.vote_option.outcome_reason',
        value: 'Garden: goes forward\nHall roof: does not go forward. The hall has been sold.',
      },
      {
        field_id: 'grants.vote_option.outcome_reason',
        value: 'Garden: does not go forward\nHall roof: goes forward',
      },
    ]);
    // Confirming recorded no decision and moved no application.
    expect(await t.decisions('d.application_id = ANY($1)', [submissions])).toEqual([]);

    const publish = (fresh = true) =>
      fresh
        ? t.send(t.managerA, 'POST', path(id, '/publish'), undefined, 'console', new Date())
        : t.send(t.managerA, 'POST', path(id, '/publish'));
    expect((await publish(false)).statusCode).toBe(403);
    await refused(publish(), 409, voteMessages.undecided);
    const [garden = '', hall = '', kitchen = ''] = submissions;
    await t.recorded(garden, accepted());
    await t.recorded(hall, declined);
    await t.recorded(kitchen, declined);
    await answer(t.release(roundId));
    expect((await expectList({ need: 'publish' })).map((row) => row.id)).toContain(id);
    const before = await answer<PublicVote>(t.send(undefined, 'GET', page(id)));
    expect(before).toMatchObject({ state: 'closed', results: null, outcomeNote: null });
    expect((await answer<VoteDetail>(publish())).state).toBe('published');

    const after = await answer<PublicVote>(t.send(undefined, 'GET', page(id)));
    expect(after.results).toMatchObject({ ballots: 2, voters: 3 });
    expect(after.options.map(({ goesForward }) => goesForward)).toEqual([true, false, false]);
    expect(JSON.stringify(after)).not.toContain('sold');
    await refused(move(id, 'cancelled'), 409, voteMessages.published);
  });

  it('marks a submission withdrawn during the vote, keeps it from going forward, and publishes without it (#1146)', async () => {
    const { id, codes, options, submissions, roundId } = await open(1);
    const [garden = '', hall = '', kitchen = ''] = submissions;
    await answer(cast(id, codes[0] ?? '', [options.hall]));
    const shown = async () =>
      (await answer<PublicVote>(t.send(undefined, 'GET', page(id)))).options.map(
        ({ withdrawn }) => withdrawn,
      );
    expect(await shown()).toEqual([undefined, undefined, undefined]);
    await answer(t.send(t.ann, 'POST', t.path(hall, '/withdraw')));
    expect(await shown()).toEqual([undefined, true, undefined]);
    expect((await read(id)).options.map(({ withdrawn }) => withdrawn)).toEqual([
      undefined,
      true,
      undefined,
    ]);

    await answer(move(id, 'closed'));
    await answer(post(id, '/count'));
    const outcome = (forward: string) =>
      t.send(t.managerA, 'PUT', path(id, '/outcome'), {
        options: Object.values(options).map((optionId) => ({
          optionId,
          goesForward: optionId === forward,
        })),
      });
    await refused(outcome(options.hall), 400, voteMessages.withdrawnForward);
    // It had the most support, and needs no reason: it was withdrawn.
    await answer(outcome(options.garden));

    const publish = () =>
      t.send(t.managerA, 'POST', path(id, '/publish'), undefined, 'console', new Date());
    await refused(publish(), 409, voteMessages.undecided);
    await t.recorded(garden, declined);
    await t.recorded(kitchen, accepted());
    await answer(t.release(roundId));
    // Staff read what each was told beside its result (#1152).
    expect((await read(id)).options.map(({ decision }) => decision)).toEqual([
      'declined',
      undefined,
      'accepted',
    ]);
    expect((await expectList({ need: 'publish' })).map((row) => row.id)).toContain(id);
    expect((await answer<VoteDetail>(publish())).state).toBe('published');
  });

  it('will not publish one as going forward that was withdrawn after the outcome was confirmed (#1146)', async () => {
    const { id, options, submissions } = await open(1);
    await answer(move(id, 'closed'));
    await answer(post(id, '/count'));
    await answer(
      t.send(t.managerA, 'PUT', path(id, '/outcome'), {
        options: Object.values(options).map((optionId) => ({
          optionId,
          goesForward: optionId === options.garden,
        })),
      }),
    );
    await answer(t.send(t.ann, 'POST', t.path(submissions[0] ?? '', '/withdraw')));
    await refused(
      t.send(t.managerA, 'POST', path(id, '/publish'), undefined, 'console', new Date()),
      409,
      voteMessages.withdrawnSince,
    );
  });

  it('scores a ranked ballot by points, and shares out a budget', async () => {
    const ranked = await open(2, { kind: 'ranked', maxChoices: 3 });
    const { garden, hall, kitchen } = ranked.options;
    await answer(cast(ranked.id, ranked.codes[0] ?? '', [kitchen, garden, hall]));
    await answer(cast(ranked.id, ranked.codes[1] ?? '', [garden]));
    await answer(move(ranked.id, 'closed'));
    const { counts } = await answer<VoteDetail>(post(ranked.id, '/count'));
    expect(counts[0]?.results.map(({ optionId, score }) => [optionId, score])).toEqual([
      [garden, 5],
      [kitchen, 3],
      [hall, 1],
    ]);

    const budget = await drafted({ kind: 'budget', budgetMinor: 300_00 }, 100_00);
    const { codes } = await answer<{ codes: string[] }>(post(budget.id, '/codes', { codes: 1 }));
    await answer(move(budget.id, 'set'));
    const { options } = budget;
    await refused(
      cast(budget.id, codes[0] ?? '', [options.hall, options.kitchen]),
      400,
      publicVoteMessages.invalid,
    );
    await answer(cast(budget.id, codes[0] ?? '', [options.garden, options.hall]));
  });
});

describe('who may do what', () => {
  it('lets a reviewer do none of it, and shows another tenant nothing', async () => {
    const { id } = await open();
    expect((await t.send(t.grace, 'GET', path(id, '/voters'))).statusCode).toBe(403);
    expect((await t.send(t.grace, 'POST', path(id, '/count'))).statusCode).toBe(403);
    expectLooksMissing(
      await t.send(t.managerB, 'GET', path(id)),
      await t.send(t.managerB, 'GET', path(randomUUID())),
    );
    expect((await t.send(t.managerB, 'POST', path(id, '/move'), { to: 'closed' })).statusCode).toBe(
      404,
    );
  });

  it('keeps addresses, codes and choices out of the audit log', async () => {
    const { id, codes, options } = await open();
    await answer(post(id, '/voters', { voters: [{ email: 'eve@example.net', name: 'Eve' }] }));
    await answer(cast(id, codes[0] ?? '', [options.kitchen]));
    const log = JSON.stringify(
      await t.rows('SELECT * FROM app.audit_event WHERE entity_id = $1', [id]),
    );
    expect(log).toContain('grants.vote.ballot_cast');
    expect(log).not.toContain('eve@');
    expect(log).not.toContain(codes[0]);
    const [ballot] = await t.rows<{ changes: object; actor_kind: string }>(
      "SELECT changes, actor_kind FROM app.audit_event WHERE entity_id = $1 AND action = 'grants.vote.ballot_cast'",
      [id],
    );
    expect(ballot).toEqual({ changes: {}, actor_kind: 'system' });
  });
});
