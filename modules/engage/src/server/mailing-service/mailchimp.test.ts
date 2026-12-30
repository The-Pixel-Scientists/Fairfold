// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Mailchimp adapter against a stand-in made from Mailchimp's published
// description of its API: what each call sends, how each refusal is read,
// and that nothing it sends could subscribe somebody again.

import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { ServiceFailure, type Change, type LeaversPage } from './client.ts';
import { mailchimpClient } from './mailchimp.ts';
import { MailchimpStandIn, standInAudience, standInKey } from './mailchimp-stand-in.ts';
import { openServices } from './services.ts';

const md5 = (words: string) => createHash('md5').update(words, 'utf8').digest('hex');
const EMAIL = 'Ada.Synthetic@Example.org';
const ADA = { email: EMAIL, firstName: 'Ada', lastName: 'Morgan' };

let mailchimp: MailchimpStandIn;
const client = () => mailchimpClient({ key: standInKey, fetch: mailchimp.fetch, md5 });
const audience = () => client().audience(standInAudience);
const id = () => client().idOf(EMAIL);

const failure = async (work: Promise<unknown>): Promise<ServiceFailure> => {
  const error: unknown = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ServiceFailure)) throw new Error('It did not fail as it should.');
  return error;
};

beforeEach(() => {
  mailchimp = new MailchimpStandIn(md5);
});

describe('the key', () => {
  it.each([
    'not a key',
    standInKey.slice(0, 32),
    `${standInKey}.evil.example.org`,
    `${standInKey.slice(0, 33)}@evil.example.org/`,
    `${standInKey.slice(0, 33)}us21/`,
    `${standInKey}\n`,
  ])('is refused before any call when it could name another host: %j', (key) => {
    expect(() => mailchimpClient({ key, fetch: mailchimp.fetch, md5 })).toThrow(ServiceFailure);
    expect(mailchimp.calls).toEqual([]);
  });

  it('is needed for Mailchimp and not for the practice service', () => {
    const open = openServices(mailchimp.fetch, md5);
    expect(() => open('mailchimp', null)).toThrow(ServiceFailure);
    expect(open('practice', null).idOf(EMAIL)).toMatch(/^practice-[0-9a-f]{32}$/);
  });
});

it('reads the account and its audiences, and nothing about anyone in them', async () => {
  mailchimp.add('someone@example.org');
  expect(await client().account()).toEqual({ name: 'Northfield Trust' });
  expect(await client().audiences()).toEqual([
    { id: standInAudience, name: 'Newsletter', people: 1 },
  ]);
  expect(mailchimp.calls.map(({ path }) => path)).toEqual(['/', '/lists']);
});

it('knows an address by its hash, whatever its capitals', () => {
  expect(id()).toBe(client().idOf(` ${EMAIL.toLowerCase()} `));
  expect(id()).toMatch(/^[0-9a-f]{32}$/);
});

it('adds somebody with their address and names alone, and as new only', async () => {
  await audience().add(id(), ADA);
  expect(mailchimp.changes()).toHaveLength(1);
  expect(mailchimp.changes()[0]?.body).toEqual({
    email_address: EMAIL,
    status_if_new: 'subscribed',
    merge_fields: { FNAME: 'Ada', LNAME: 'Morgan' },
  });
  expect(mailchimp.member(EMAIL)?.status).toBe('subscribed');
});

it('leaves out a name nobody recorded, so that it never blanks one there', async () => {
  await audience().add(id(), { email: EMAIL, firstName: null, lastName: null });
  expect(mailchimp.changes()[0]?.body).toMatchObject({ merge_fields: {} });
});

it.each(['unsubscribed', 'cleaned', 'archived', 'pending'])(
  'cannot subscribe again somebody who is %s, even by adding them',
  async (status) => {
    mailchimp.add(EMAIL, status);
    await audience().add(id(), ADA);
    await audience().rename(id(), ADA);
    await audience().tag(id(), { on: ['News'], off: [] });
    expect(mailchimp.member(EMAIL)?.status).toBe(status);
    for (const { body } of mailchimp.changes()) expect(body?.['status']).toBeUndefined();
  },
);

it('says how somebody stands, with their names and tags', async () => {
  expect(await audience().find(id(), true)).toBeNull();
  await audience().add(id(), ADA);
  await audience().tag(id(), { on: ['News', 'Trustees'], off: [] });
  await audience().tag(id(), { on: [], off: ['News'] });
  expect(await audience().find(id(), true)).toEqual({
    standing: 'subscribed',
    firstName: 'Ada',
    lastName: 'Morgan',
    tags: ['Trustees'],
    leftAt: null,
    changedAt: mailchimp.member(EMAIL)?.changed,
  });
  expect(mailchimp.calls.at(-3)?.body).toMatchObject({ is_syncing: true });
});

it('reads when somebody left from what they did, not from the last change to them', async () => {
  const left = new Date('2027-01-05T10:00:00Z');
  mailchimp.add(EMAIL, 'unsubscribed', left).changed = new Date('2027-02-01T10:00:00Z');
  expect(await audience().find(id(), true)).toMatchObject({
    standing: 'unsubscribed',
    leftAt: left,
    changedAt: mailchimp.member(EMAIL)?.changed,
  });
});

it('unsubscribes, archives and deletes for good', async () => {
  await audience().add(id(), ADA);
  await audience().unsubscribe(id());
  expect(mailchimp.member(EMAIL)?.status).toBe('unsubscribed');
  await audience().archive(id());
  expect(mailchimp.member(EMAIL)?.status).toBe('archived');
  await audience().erase(id());
  expect(mailchimp.member(EMAIL)).toBeUndefined();
  // Doing it again, as a run that was cut short does, is no failure.
  await audience().erase(id());
  expect(await failure(audience().add(id(), ADA))).toMatchObject({
    then: 'refused',
    code: 'deleted_before',
  });
});

it('brings back everyone who stopped being subscribed since a time, however many', async () => {
  const since = new Date('2027-01-05T10:00:00Z');
  const at = (minutes: number) => new Date(since.getTime() + minutes * 60_000);
  mailchimp.add('before@example.org', 'unsubscribed', at(-1));
  for (let one = 0; one < 1001; one += 1) {
    mailchimp.add(`gone-${String(one)}@example.org`, 'unsubscribed', at(one + 1));
  }
  mailchimp.add('bounced@example.org', 'cleaned', at(5));
  mailchimp.add('archived@example.org', 'archived', at(6));
  mailchimp.add('still@example.org', 'subscribed', at(7));
  const changes: Change[] = [];
  let next: LeaversPage | null = null;
  let pages = 0;
  do {
    const page = await audience().leftSince(since, next);
    changes.push(...page.changes);
    next = page.next;
    pages += 1;
  } while (next !== null);
  expect(pages).toBe(4);
  // Each page starts a little before the last one ended, so somebody can come twice and never not at all.
  expect(new Set(changes.map(({ externalId }) => externalId)).size).toBe(1003);
  expect(changes.map(({ externalId }) => externalId)).not.toContain(
    client().idOf('before@example.org'),
  );
  expect(new Set(changes.map(({ standing }) => standing))).toEqual(
    new Set(['unsubscribed', 'bounced', 'archived']),
  );
  // The answer is asked to leave out everything but ids, standings and times.
  for (const { query } of mailchimp.calls) {
    expect(query.get('fields')).toBe('members.id,members.status,members.last_changed');
  }
});

describe('a refusal', () => {
  it.each([
    [401, 'API Key Invalid', { then: 'stops', problem: 'key_refused' }],
    [403, 'User Disabled', { then: 'stops', problem: 'not_allowed' }],
    [429, 'Too Many Requests', { then: 'later', waitSeconds: 30 }],
    [500, 'Internal Server Error', { then: 'later' }],
    [503, 'Compliance Related', { then: 'later' }],
    [400, 'Member In Compliance State', { then: 'refused', code: 'left_before' }],
    [400, 'Forgotten Email Not Subscribed', { then: 'refused', code: 'deleted_before' }],
    [400, 'Invalid Resource', { then: 'refused', code: 'not_taken' }],
  ])('of %i %s is read as what to do next', async (status, title, expected) => {
    mailchimp.faults.push({ status, title });
    expect(await failure(audience().add(id(), ADA))).toMatchObject(expected);
  });

  it('waits as long as it is asked to', async () => {
    mailchimp.faults.push({ status: 429, title: 'Slow', headers: { 'retry-after': '90' } });
    expect(await failure(client().account())).toMatchObject({ waitSeconds: 90 });
  });

  it('tells a missing audience from a missing person', async () => {
    mailchimp.audienceThere = false;
    const gone = { then: 'stops', problem: 'audience_gone' };
    expect(await failure(audience().find(id(), true))).toMatchObject(gone);
    expect(await failure(audience().leftSince(new Date(), null))).toMatchObject(gone);
    expect(await failure(audience().add(id(), ADA))).toMatchObject(gone);
  });

  it('is something to try again when nothing answers, or the answer is not JSON', async () => {
    for (const fetch of [
      () => Promise.reject(new Error('Down')),
      () => Promise.resolve(new Response('<html>', { status: 200 })),
      () => Promise.resolve(new Response('{}', { status: 200 })),
    ]) {
      const down = mailchimpClient({ key: standInKey, fetch, md5 });
      expect(await failure(down.account())).toMatchObject({ then: 'later' });
    }
  });

  it('never repeats an address, a name or the key', async () => {
    for (const status of [400, 401, 403, 429, 500]) {
      mailchimp.faults.push({ status, title: `Bad ${EMAIL}` });
      const { message } = await failure(audience().add(id(), ADA));
      expect(message).not.toMatch(/ada|morgan|example/i);
      expect(message).not.toContain(standInKey);
    }
  });
});
