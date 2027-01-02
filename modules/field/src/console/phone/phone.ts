// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One phone and what it holds (ADR 0080), apart from any screen, so the
// rules can be tested without one: it locks, counts wrong passcodes, wipes
// itself, runs records out, and sends what is ready. The page subscribes to
// `state`; every action leaves the store and the state saying the same.

import { ProblemError } from '@pixel-scientists/domain/api';
import { LANGUAGE, type FormatCountry } from '@pixel-scientists/domain/platform';

import type { SubmissionStatus, TakeOutInput, WorkItem } from '../../contracts/index.ts';
import { failureOf } from './api.ts';
import type { Failure, PhoneApi } from './api.ts';
import { hasWork, newHeld, sendBody, statusOf, withPhotos } from './held.ts';
import type { Held } from './held.ts';
import type { PhoneStore, SealedRecord, Setup } from './store.ts';
import { createVault, openVault, ROUNDS } from './vault.ts';
import type { Vault } from './vault.ts';

export interface SentRecord {
  readonly packetId: string;
  readonly title: string;
  readonly status: SubmissionStatus;
  readonly submissionId: string;
}

/** What a locked phone may say: how much is not sent, and the days records run out. */
export interface Outline {
  readonly total: number;
  readonly unsent: number;
  readonly firstEnds: string | null;
}

export type PhoneState =
  | { readonly status: 'opening' }
  | { readonly status: 'new' }
  | {
      readonly status: 'locked';
      readonly setup: Setup;
      readonly outline: Outline;
    }
  | {
      readonly status: 'open';
      readonly setup: Setup;
      readonly records: readonly Held[];
      /** Sent since the phone was unlocked. */
      readonly sent: readonly SentRecord[];
      /** The record going to the server now, which cannot be changed until it has. */
      readonly sending: string | null;
      /** Whether what was typed is on the phone yet, or could not be put there. */
      readonly saving: 'saved' | 'saving' | 'failed';
      /** Why the last try at sending stopped, when it was not the record's fault. */
      readonly held: Exclude<Failure['kind'], 'refused'> | null;
    }
  | { readonly status: 'wiped'; readonly why: 'stopped' | 'tries' | 'asked' };

type Open = Extract<PhoneState, { status: 'open' }>;

export type Unlock = 'open' | 'wrong' | 'wiped';

const MINUTE = 60_000;
/** Typing is written down once it pauses this long, and at once on locking or leaving. */
const WRITE_AFTER_MS = 300;

const PHOTO_LOST = 'A photo could not be read from this phone. Remove it, then send again.';

const bytesOf = new TextEncoder();
const textOf = new TextDecoder();
const recordName = (id: string) => `record:${id}`;
const photoName = (id: string) => `photo:${id}`;

export class Phone {
  state: PhoneState = { status: 'opening' };
  private vault: Vault | null = null;
  private lastUsed = 0;
  private readonly listeners = new Set<() => void>();
  /** Records typed in since they were last written. */
  private readonly unwritten = new Map<string, Held>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Writes happen one after another, so an older one never lands last. */
  private writes: Promise<unknown> = Promise.resolve();
  private readonly store: PhoneStore;
  private readonly api: PhoneApi;
  private readonly now: () => number;
  private readonly rounds: number;

  constructor(
    store: PhoneStore,
    api: PhoneApi,
    { now = Date.now, rounds = ROUNDS }: { now?: () => number; rounds?: number } = {},
  ) {
    this.store = store;
    this.api = api;
    this.now = now;
    this.rounds = rounds;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly snapshot = (): PhoneState => this.state;

  private set(state: PhoneState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private patch(change: Partial<Omit<Open, 'status'>>): void {
    if (this.state.status === 'open') this.set({ ...this.state, ...change });
  }

  /** Reads what is on the phone, and deletes what has run out. */
  async start(): Promise<void> {
    const setup = await this.store.readSetup();
    if (setup === null) {
      this.set({ status: 'new' });
      return;
    }
    this.set({ status: 'locked', setup, outline: await this.outline() });
  }

  /** Deletes records that have run out with nothing unsent, and counts the rest. */
  private async outline(): Promise<Outline> {
    const kept: SealedRecord[] = [];
    for (const record of await this.store.records()) {
      if (!record.unsent && Date.parse(record.expiresAt) <= this.now()) {
        await this.store.removeRecord(record.id);
      } else kept.push(record);
    }
    return {
      total: kept.length,
      unsent: kept.filter(({ unsent }) => unsent).length,
      firstEnds: kept.map(({ expiresAt }) => expiresAt).sort()[0] ?? null,
    };
  }

  async setUp(input: { name: string; passcode: string; membershipId: string }): Promise<void> {
    const { deviceId, name, rules } = await this.api.setUp(input.name);
    const { parts, vault } = await createVault(input.passcode, this.rounds);
    const setup: Setup = {
      ...parts,
      deviceId,
      name,
      rules,
      membershipId: input.membershipId,
      wrongTries: 0,
    };
    await this.store.wipe();
    await this.store.writeSetup(setup);
    this.vault = vault;
    this.opened(setup, []);
  }

  private opened(setup: Setup, records: readonly Held[]): void {
    this.touch();
    this.set({
      status: 'open',
      setup,
      records,
      sent: [],
      sending: null,
      saving: 'saved',
      held: null,
    });
  }

  async unlock(passcode: string): Promise<Unlock> {
    const setup = await this.store.readSetup();
    if (setup === null) {
      this.set({ status: 'new' });
      return 'wiped';
    }
    // Counted before it is tried, so closing the page does not give the try back.
    const tried = { ...setup, wrongTries: setup.wrongTries + 1 };
    await this.store.writeSetup(tried);
    const vault = await openVault(passcode, setup);
    if (vault === null) {
      if (tried.wrongTries >= setup.rules.passcodeTries) {
        await this.wipe('tries');
        return 'wiped';
      }
      this.set({ status: 'locked', setup: tried, outline: await this.outline() });
      return 'wrong';
    }
    const right = { ...setup, wrongTries: 0 };
    await this.store.writeSetup(right);
    await this.outline();
    const records: Held[] = [];
    for (const sealed of await this.store.records()) {
      const bytes = await vault.open(recordName(sealed.id), sealed);
      records.push(JSON.parse(textOf.decode(bytes)) as Held);
    }
    this.vault = vault;
    this.opened(right, sorted(records));
    return 'open';
  }

  /** Writes down what was typed, then forgets the key and everything it opened. */
  async lock(): Promise<void> {
    if (this.state.status !== 'open') return;
    const { setup } = this.state;
    await this.write();
    this.unwritten.clear();
    this.vault = null;
    this.set({ status: 'locked', setup, outline: await this.outline() });
  }

  /** The member did something, so the time to locking starts again. */
  readonly touch = (): void => {
    this.lastUsed = this.now();
  };

  /** Locks a phone left alone, and deletes what has run out. Call it now and then, and when the page is seen again. */
  async tick(): Promise<void> {
    if (this.state.status !== 'open' || this.state.sending !== null) return;
    const { setup, records } = this.state;
    if (this.now() - this.lastUsed >= setup.rules.lockMinutes * MINUTE) {
      await this.lock();
      return;
    }
    const over = records.filter(
      (held) => !hasWork(held) && Date.parse(held.packet.expiresAt) <= this.now(),
    );
    for (const { packet } of over) await this.forget(packet.id);
  }

  async wipe(why: 'stopped' | 'tries' | 'asked'): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.unwritten.clear();
    this.vault = null;
    await this.writes.catch(() => undefined);
    await this.store.wipe();
    this.set({ status: 'wiped', why });
  }

  /** The member's own wipe. The server is told when it can be reached, so the phone leaves their list. */
  async eraseAll(): Promise<void> {
    const setup = await this.store.readSetup();
    await this.wipe('asked');
    if (setup !== null) await this.api.stop(setup.deviceId).catch(() => undefined);
  }

  /**
   * Learns whether the phone was stopped, and the rules as they are now. Works
   * while locked. `formats` are the member's now, kept for when there is no
   * session to ask.
   */
  async checkIn(formats?: FormatCountry): Promise<Failure | null> {
    const setup = await this.store.readSetup();
    if (setup === null) return null;
    let told;
    try {
      told = await this.api.checkIn(setup.deviceId);
    } catch (error) {
      return failureOf(error);
    }
    if (told.stopped) {
      await this.wipe('stopped');
      return null;
    }
    // Read again: the passcode may have been tried while the server answered.
    const latest = await this.store.readSetup();
    if (latest === null) return null;
    const next = {
      ...latest,
      name: told.name,
      rules: told.rules,
      formats: formats ?? latest.formats,
    };
    if (JSON.stringify(rulesOf(latest)) !== JSON.stringify(rulesOf(next))) {
      await this.store.writeSetup(next);
      if (this.state.status === 'open' || this.state.status === 'locked') {
        this.set({ ...this.state, setup: next });
      }
    }
    return null;
  }

  /**
   * Erases a stopped phone whose member cannot be signed in on it: they may
   * have been suspended or removed since it was lost. Any other answer, or
   * none, leaves it as it is.
   */
  async eraseIfStopped(slug: string): Promise<void> {
    const setup = await this.store.readSetup();
    if (setup === null) return;
    let stopped;
    try {
      stopped = await this.api.stopped(slug, setup.deviceId);
    } catch (error) {
      failureOf(error);
      return;
    }
    if (stopped) await this.wipe('stopped');
  }

  work(): Promise<readonly WorkItem[]> {
    return this.api.work();
  }

  async takeOut(item: Omit<TakeOutInput, 'deviceId'>): Promise<void> {
    if (this.state.status !== 'open') return;
    const packet = await this.api.takeOut({
      deviceId: this.state.setup.deviceId,
      kind: item.kind,
      recordId: item.recordId,
    });
    const held = newHeld(packet);
    await this.write(held);
    const { records } = this.open();
    this.patch({ records: sorted([...records, held]) });
  }

  private open(): Open {
    if (this.state.status !== 'open') throw new Error('The phone is locked.');
    return this.state;
  }

  find(packetId: string): Held | undefined {
    return this.state.status === 'open'
      ? this.state.records.find(({ packet }) => packet.id === packetId)
      : undefined;
  }

  private replace(held: Held): void {
    const { records } = this.open();
    this.patch({
      records: records.map((other) => (other.packet.id === held.packet.id ? held : other)),
    });
  }

  /** Changes a record on screen at once, and on the phone once typing pauses. */
  edit(packetId: string, change: (held: Held) => Held): void {
    const held = this.find(packetId);
    if (held === undefined || this.open().sending === packetId) return;
    const next = change(held);
    this.replace(next);
    this.unwritten.set(packetId, next);
    this.patch({ saving: 'saving' });
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.write();
    }, WRITE_AFTER_MS);
  }

  /** Seals and writes what is not written yet, and `held` with it. */
  write(held?: Held): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (held !== undefined) this.unwritten.set(held.packet.id, held);
    const due = [...this.unwritten.values()];
    this.unwritten.clear();
    const { vault } = this;
    const run = this.writes.then(async () => {
      if (vault === null) return;
      for (const next of due) {
        const { id, expiresAt } = next.packet;
        const sealed = await vault.seal(recordName(id), bytesOf.encode(JSON.stringify(next)));
        await this.store.putRecord({ id, expiresAt, unsent: hasWork(next), ...sealed });
      }
    });
    // A failure is told to whoever asked for this write, and never holds up the next.
    this.writes = run.catch(() => undefined);
    return run.then(
      () => {
        if (this.unwritten.size === 0) this.patch({ saving: 'saved' });
      },
      (error: unknown) => {
        for (const next of due) {
          if (!this.unwritten.has(next.packet.id)) this.unwritten.set(next.packet.id, next);
        }
        this.patch({ saving: 'failed' });
        if (held !== undefined) throw error;
      },
    );
  }

  async addPhoto(
    packetId: string,
    fieldId: string | null,
    caption: string,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    const { vault } = this;
    if (vault === null || this.find(packetId) === undefined) return;
    if (this.open().sending === packetId) return;
    const id = crypto.randomUUID();
    await this.store.putPhoto({ id, packetId, ...(await vault.seal(photoName(id), bytes)) });
    const held = this.find(packetId);
    if (held === undefined) return;
    const next = withPhotos(held, [...held.photos, { id, fieldId, caption, fileId: null }]);
    this.replace(next);
    await this.write(next);
  }

  async removePhoto(packetId: string, photoId: string): Promise<void> {
    const held = this.find(packetId);
    if (held === undefined || this.open().sending === packetId) return;
    const next = withPhotos(
      held,
      held.photos.filter(({ id }) => id !== photoId),
    );
    this.replace(next);
    await this.write(next);
    await this.store.removePhoto(photoId);
  }

  async photo(photoId: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const { vault } = this;
    const sealed = await this.store.readPhoto(photoId);
    return vault === null || sealed === null ? null : vault.open(photoName(photoId), sealed);
  }

  private async forget(packetId: string): Promise<void> {
    this.unwritten.delete(packetId);
    await this.writes.catch(() => undefined);
    await this.store.removeRecord(packetId);
    if (this.state.status !== 'open') return;
    this.patch({ records: this.state.records.filter(({ packet }) => packet.id !== packetId) });
  }

  /** Deletes a record from the phone, sent or not, and tells the server if it can. */
  async remove(packetId: string): Promise<void> {
    await this.forget(packetId);
    await this.api.remove(packetId).catch(() => undefined);
  }

  /** The member says a record is ready. It goes now if it can, and otherwise when it next can. */
  async finish(packetId: string): Promise<void> {
    const held = this.find(packetId);
    if (held === undefined || !hasWork(held)) return;
    const next = {
      ...held,
      finishedAt: held.finishedAt ?? new Date(this.now()).toISOString(),
      problem: null,
    };
    this.replace(next);
    await this.write(next);
    await this.send();
  }

  /** Sends every record that is ready, one after another, and stops at the first sign of no signal. */
  async send(): Promise<void> {
    if (this.state.status !== 'open' || this.state.sending !== null) return;
    this.patch({ held: null });
    try {
      let next = this.nextReady();
      while (next !== undefined) {
        this.patch({ sending: next.packet.id });
        const failure = await this.sendOne(next.packet.id);
        if (failure !== null) {
          this.patch({ held: failure });
          return;
        }
        // Looked for again each time, for one made ready in the meantime.
        next = this.nextReady();
      }
    } finally {
      this.patch({ sending: null });
    }
  }

  private nextReady(): Held | undefined {
    return this.state.status === 'open'
      ? this.state.records.find((held) => statusOf(held) === 'ready')
      : undefined;
  }

  private async sendOne(packetId: string): Promise<Open['held']> {
    let held = this.find(packetId);
    if (held === undefined) return null;
    // The id is written down before the first try, so a try after a lost reply carries the same one.
    const sendId = held.sendId ?? crypto.randomUUID();
    const finishedAt = held.finishedAt ?? new Date(this.now()).toISOString();
    held = { ...held, sendId, finishedAt };
    this.replace(held);
    await this.write(held);
    try {
      for (const photo of held.photos) {
        if (photo.fileId !== null) continue;
        const bytes = await this.photo(photo.id);
        if (bytes === null) throw new ProblemError(409, PHOTO_LOST);
        const fileId = await this.api.upload(packetId, photo.id, bytes);
        held = {
          ...held,
          photos: held.photos.map((other) =>
            other.id === photo.id ? { ...other, fileId } : other,
          ),
        };
        await this.write(held);
      }
      const { id, status } = await this.api.send(packetId, sendBody(held, sendId, finishedAt));
      const { title } = held.packet;
      await this.forget(packetId);
      if (this.state.status === 'open') {
        this.patch({ sent: [{ packetId, title, status, submissionId: id }, ...this.state.sent] });
      }
      return null;
    } catch (error) {
      const failure = failureOf(error);
      if (this.state.status !== 'open') return 'offline';
      if (failure.kind !== 'refused') {
        this.replace(held);
        return failure.kind;
      }
      // Kept as it was, so the same content sent again is the same send.
      const refused = { ...held, problem: failure.message };
      this.replace(refused);
      await this.write(refused);
      return null;
    }
  }
}

const rulesOf = ({ name, rules, formats }: Pick<Setup, 'name' | 'rules' | 'formats'>) => ({
  name,
  formats,
  rules: [rules.holdDays, rules.lockMinutes, rules.passcodeTries, rules.photos],
});

/** Soonest planned first, and records with no day last. */
const sorted = (records: readonly Held[]): Held[] =>
  [...records].sort(
    (a, b) =>
      (a.packet.on ?? '9999').localeCompare(b.packet.on ?? '9999') ||
      a.packet.title.localeCompare(b.packet.title, LANGUAGE),
  );
