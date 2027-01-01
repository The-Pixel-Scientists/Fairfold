// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { describe, expect, it, vi } from 'vitest';

import type { Packet, SendInput, Submission } from '../../contracts/index.ts';
import type { PhoneApi } from './api.ts';
import { answerOf, hasWork, withAnswer } from './held.ts';
import { Phone } from './phone.ts';
import { memoryStore } from './store.ts';
import type { PhoneStore } from './store.ts';

const PASSCODE = 'heron and otter';
const DEVICE = '7b1c5a1e-0f0e-4c57-9d0b-6a4f3e2d1c0b';
const MEMBER = '1f7a4f0e-4a39-4a55-8b9d-2f0a6f0b7c11';
const START = Date.parse('2027-03-01T09:00:00Z');
const DAY = 86_400_000;
const rules = { holdDays: 7, lockMinutes: 10, passcodeTries: 5, photos: true };

const packet = (id: string, title = 'Riverside Trust'): Packet => ({
  id,
  kind: 'assure.visit',
  kindLabel: 'Monitoring visit',
  recordId: id.replace(/^./, 'a'),
  title,
  detail: 'In person',
  on: '2027-03-02',
  about: [],
  fields: [
    {
      id: 'findings',
      label: 'Findings',
      help: '',
      kind: 'paragraphs',
      required: false,
      maxLength: 9000,
      options: [],
    },
    {
      id: 'followUps',
      label: 'Actions',
      help: '',
      kind: 'additions',
      required: false,
      maxLength: 300,
      options: [],
    },
  ],
  answers: { findings: 'Booked in.' },
  photoRoom: 5,
  takenOutAt: new Date(START).toISOString(),
  expiresAt: new Date(START + 7 * DAY).toISOString(),
});

const ONE = '0b0d9f5c-6f0a-4c40-8f0c-0d2b6e1f0a01';
const TWO = '0b0d9f5c-6f0a-4c40-8f0c-0d2b6e1f0a02';

const noSignal = () => Promise.reject(new ProblemError(0, 'No connection.'));

function fakeApi() {
  const sent: { packetId: string; body: SendInput }[] = [];
  let next = packet(ONE);
  const api = {
    setUp: vi.fn((name: string) =>
      Promise.resolve({ deviceId: DEVICE, name, stopped: false, rules }),
    ),
    checkIn: vi.fn(() =>
      Promise.resolve({ deviceId: DEVICE, name: 'Work phone', stopped: false, rules }),
    ),
    stopped: vi.fn(() => Promise.resolve(false)),
    stop: vi.fn(() => Promise.resolve()),
    work: vi.fn(() => Promise.resolve([])),
    takeOut: vi.fn(() => Promise.resolve(next)),
    remove: vi.fn(() => Promise.resolve()),
    upload: vi.fn((_packetId: string, key: string) => Promise.resolve(key.replace(/^./, 'f'))),
    send: vi.fn((packetId: string, body: SendInput) => {
      sent.push({ packetId, body });
      return Promise.resolve({ id: packetId, status: 'applied' } as Submission);
    }),
  } satisfies PhoneApi;
  return {
    api,
    sent,
    offer: (other: Packet) => {
      next = other;
    },
  };
}

async function setUp(store: PhoneStore = memoryStore()) {
  const clock = { now: START };
  const fake = fakeApi();
  const make = () => new Phone(store, fake.api, { now: () => clock.now, rounds: 1000 });
  const phone = make();
  await phone.start();
  await phone.setUp({ name: 'Work phone', passcode: PASSCODE, membershipId: MEMBER });
  await phone.takeOut({ kind: 'assure.visit', recordId: ONE });
  return { ...fake, store, clock, phone, make };
}

const open = (phone: Phone) => {
  if (phone.state.status !== 'open') throw new Error(`The phone is ${phone.state.status}.`);
  return phone.state;
};
const write = (phone: Phone, text: string, id = ONE) => {
  phone.edit(id, (held) => {
    const field = held.packet.fields[0];
    return field === undefined ? held : withAnswer(held, field, text);
  });
};

describe('checking in', () => {
  it("keeps the member's formats for when there is no session, and leaves them alone when none are said", async () => {
    const { phone, store, make } = await setUp();
    await phone.checkIn('en-US');
    expect((await store.readSetup())?.formats).toBe('en-US');
    await phone.checkIn();
    expect(open(phone).setup.formats).toBe('en-US');
    await phone.lock();
    const later = make();
    await later.start();
    expect(later.state).toMatchObject({ status: 'locked', setup: { formats: 'en-US' } });
  });
});

describe('locking', () => {
  it('keeps nothing readable, and opens again with the passcode alone', async () => {
    const { phone, store, make } = await setUp();
    write(phone, 'The boiler is broken.');
    await phone.lock();
    const stored = await store.records();
    const clear = JSON.stringify({
      setup: await store.readSetup(),
      records: stored.map((record) => ({ ...record, data: new TextDecoder().decode(record.data) })),
    });
    expect(clear).not.toContain('Riverside');
    expect(clear).not.toContain('boiler');
    expect(phone.state).toMatchObject({ status: 'locked', outline: { total: 1, unsent: 1 } });

    const later = make();
    await later.start();
    expect(await later.unlock('heron and badger')).toBe('wrong');
    expect(await later.unlock(PASSCODE)).toBe('open');
    const [held] = open(later).records;
    expect(held && answerOf(held, 'findings')).toBe('The boiler is broken.');
    expect(open(later).setup.wrongTries).toBe(0);
  });

  it('cannot be opened without the key the browser holds', async () => {
    const { phone, store, make } = await setUp();
    await phone.lock();
    const setup = await store.readSetup();
    if (setup === null) throw new Error('There is no set-up.');
    expect(setup.deviceKey.extractable).toBe(false);
    const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    await store.writeSetup({ ...setup, deviceKey });
    const copied = make();
    await copied.start();
    await expect(copied.unlock(PASSCODE)).rejects.toThrow();
  });

  it('erases itself at the last wrong passcode, counting tries across visits', async () => {
    const { phone, store, make } = await setUp();
    await phone.lock();
    for (let tries = 1; tries < rules.passcodeTries; tries += 1) {
      const visit = make();
      await visit.start();
      expect(await visit.unlock('wrong one')).toBe('wrong');
    }
    const last = make();
    await last.start();
    expect(await last.unlock('wrong one')).toBe('wiped');
    expect(last.state).toEqual({ status: 'wiped', why: 'tries' });
    expect(await store.readSetup()).toBeNull();
    expect(await store.records()).toEqual([]);
  });

  it('locks after the minutes set, and not while someone is using it', async () => {
    const { phone, clock } = await setUp();
    clock.now += 9 * 60_000;
    phone.touch();
    clock.now += 9 * 60_000;
    await phone.tick();
    expect(phone.state.status).toBe('open');
    clock.now += 60_000;
    await phone.tick();
    expect(phone.state.status).toBe('locked');
  });
});

describe('running out', () => {
  it('deletes a record with nothing on it, and never one with work that was not sent', async () => {
    const { phone, clock, store, offer } = await setUp();
    offer(packet(TWO, 'Hilltop Club'));
    await phone.takeOut({ kind: 'assure.visit', recordId: TWO });
    write(phone, 'Not sent yet.');
    await phone.lock();
    clock.now += 8 * DAY;
    await phone.start();
    expect(phone.state).toMatchObject({ status: 'locked', outline: { total: 1, unsent: 1 } });
    expect((await store.records()).map(({ id }) => id)).toEqual([ONE]);
  });
});

describe('sending', () => {
  it('sends only what changed, then holds nothing', async () => {
    const { phone, sent, store } = await setUp();
    write(phone, 'All well.');
    await phone.addPhoto(ONE, null, 'The hall', new Uint8Array([1, 2, 3]));
    await phone.finish(ONE);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body.answers).toEqual({ findings: 'All well.' });
    expect(sent[0]?.body.photos).toMatchObject([{ fieldId: null, caption: 'The hall' }]);
    expect(open(phone).records).toEqual([]);
    expect(open(phone).sent).toMatchObject([{ title: 'Riverside Trust', status: 'applied' }]);
    expect(await store.records()).toEqual([]);
  });

  it('keeps the same send id while the reply is lost, and a new one once the work changes', async () => {
    const { phone, api } = await setUp();
    write(phone, 'First.');
    api.send.mockImplementationOnce(noSignal);
    await phone.finish(ONE);
    expect(open(phone).held).toBe('offline');
    const first = open(phone).records[0]?.sendId;
    api.send.mockImplementationOnce(noSignal);
    await phone.send();
    expect(open(phone).records[0]?.sendId).toBe(first);
    write(phone, 'Second.');
    expect(open(phone).records[0]).toMatchObject({ sendId: null, finishedAt: null });
    await phone.send();
    expect(open(phone).records).toHaveLength(1);
    await phone.finish(ONE);
    expect(api.send.mock.lastCall?.[1].sendId).not.toBe(first);
    expect(open(phone).records).toEqual([]);
  });

  it('uploads a photo once, however many tries the send takes', async () => {
    const { phone, api } = await setUp();
    await phone.addPhoto(ONE, null, 'The hall', new Uint8Array([1, 2, 3]));
    api.send.mockImplementationOnce(noSignal);
    await phone.finish(ONE);
    await phone.send();
    expect(api.upload).toHaveBeenCalledTimes(1);
    expect(api.send).toHaveBeenCalledTimes(2);
  });

  it('keeps work the server refuses, says why, and sends the rest', async () => {
    const { phone, api, offer, sent } = await setUp();
    offer(packet(TWO, 'Hilltop Club'));
    await phone.takeOut({ kind: 'assure.visit', recordId: TWO });
    write(phone, 'One.', ONE);
    write(phone, 'Two.', TWO);
    api.send.mockImplementation((packetId, body) => {
      if (packetId === TWO) return Promise.reject(new ProblemError(409, 'Someone removed it.'));
      sent.push({ packetId, body });
      return Promise.resolve({ id: packetId, status: 'applied' } as Submission);
    });
    await phone.finish(TWO);
    await phone.finish(ONE);
    expect(sent.map(({ packetId }) => packetId)).toEqual([ONE]);
    const [left] = open(phone).records;
    expect(left?.problem).toBe('Someone removed it.');
    expect(left && hasWork(left)).toBe(true);
  });

  it('says when its member has to sign in, and keeps the work', async () => {
    const { phone, api } = await setUp();
    write(phone, 'One.');
    api.send.mockImplementationOnce(() => Promise.reject(new ProblemError(401, 'Sign in.')));
    await phone.finish(ONE);
    expect(open(phone).held).toBe('signed-out');
    expect(open(phone).records).toHaveLength(1);
  });
});

describe('checking in', () => {
  it('erases a stopped phone, unsent work included, while it is still locked', async () => {
    const { phone, api, store } = await setUp();
    write(phone, 'One.');
    await phone.lock();
    api.checkIn.mockResolvedValueOnce({
      deviceId: DEVICE,
      name: 'Work phone',
      stopped: true,
      rules,
    });
    await phone.checkIn();
    expect(phone.state).toEqual({ status: 'wiped', why: 'stopped' });
    expect(await store.readSetup()).toBeNull();
  });

  it('erases a stopped phone that nobody is signed in on, and no other', async () => {
    const { phone, api, store } = await setUp();
    write(phone, 'One.');
    await phone.lock();
    await phone.eraseIfStopped('fairfold');
    api.stopped.mockImplementationOnce(noSignal);
    await phone.eraseIfStopped('fairfold');
    expect(phone.state.status).toBe('locked');
    api.stopped.mockResolvedValueOnce(true);
    await phone.eraseIfStopped('fairfold');
    expect(api.stopped).toHaveBeenLastCalledWith('fairfold', DEVICE);
    expect(phone.state).toEqual({ status: 'wiped', why: 'stopped' });
    expect(await store.readSetup()).toBeNull();
  });

  it('takes the rules as they are now, and stays as it is with no signal', async () => {
    const { phone, api } = await setUp();
    api.checkIn.mockResolvedValueOnce({
      deviceId: DEVICE,
      name: 'Work phone',
      stopped: false,
      rules: { ...rules, lockMinutes: 3 },
    });
    await phone.checkIn();
    expect(open(phone).setup.rules.lockMinutes).toBe(3);
    api.checkIn.mockImplementationOnce(noSignal);
    expect(await phone.checkIn()).toEqual({ kind: 'offline' });
    expect(phone.state.status).toBe('open');
  });
});

describe('storage that fails', () => {
  it('says a change was not saved, and saves it with the next one', async () => {
    const memory = memoryStore();
    let full = false;
    const { phone } = await setUp({
      ...memory,
      putRecord: (record) =>
        full
          ? Promise.reject(new DOMException('Full', 'QuotaExceededError'))
          : memory.putRecord(record),
    });
    full = true;
    write(phone, 'Lost?');
    await phone.write();
    expect(open(phone).saving).toBe('failed');
    full = false;
    write(phone, 'Lost? No.');
    await phone.write();
    expect(open(phone).saving).toBe('saved');
    expect(await memory.records()).toMatchObject([{ id: ONE, unsent: true }]);
  });
});
