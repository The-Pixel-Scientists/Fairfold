// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a phone keeps its records: the browser's IndexedDB, one database for
// each organisation. In the clear are the phone's own id, name and rules,
// the member's number and date formats, which record is not sent, and the day
// each runs out; everything else is sealed (./vault.ts). `memoryStore` keeps the same in memory, for tests.

import type { FormatCountry } from '@pixel-scientists/domain/platform';

import type { PhoneRules } from '../../contracts/index.ts';
import type { Sealed, VaultParts } from './vault.ts';

export interface Setup extends VaultParts {
  readonly deviceId: string;
  readonly name: string;
  readonly membershipId: string;
  readonly rules: PhoneRules;
  /** Whose number and date formats the member last used, absent until the phone first checks in. */
  readonly formats?: FormatCountry | undefined;
  /** Wrong passcodes in a row, written before each is tried. */
  readonly wrongTries: number;
}

export interface SealedRecord extends Sealed {
  readonly id: string;
  readonly expiresAt: string;
  /** Whether it holds work that is nowhere else. */
  readonly unsent: boolean;
}

export interface SealedPhoto extends Sealed {
  readonly id: string;
  readonly packetId: string;
}

export interface PhoneStore {
  readonly readSetup: () => Promise<Setup | null>;
  readonly writeSetup: (setup: Setup) => Promise<void>;
  readonly records: () => Promise<SealedRecord[]>;
  readonly putRecord: (record: SealedRecord) => Promise<void>;
  /** The record and every photo of it. */
  readonly removeRecord: (id: string) => Promise<void>;
  readonly readPhoto: (id: string) => Promise<SealedPhoto | null>;
  readonly putPhoto: (photo: SealedPhoto) => Promise<void>;
  readonly removePhoto: (id: string) => Promise<void>;
  /** Everything, the key with it. */
  readonly wipe: () => Promise<void>;
}

export function memoryStore(): PhoneStore {
  let setup: Setup | null = null;
  const records = new Map<string, SealedRecord>();
  const photos = new Map<string, SealedPhoto>();
  const done = Promise.resolve();
  return {
    readSetup: () => Promise.resolve(setup),
    writeSetup(next) {
      setup = next;
      return done;
    },
    records: () => Promise.resolve([...records.values()]),
    putRecord(record) {
      records.set(record.id, record);
      return done;
    },
    removeRecord(id) {
      records.delete(id);
      for (const photo of [...photos.values()]) if (photo.packetId === id) photos.delete(photo.id);
      return done;
    },
    readPhoto: (id) => Promise.resolve(photos.get(id) ?? null),
    putPhoto(photo) {
      photos.set(photo.id, photo);
      return done;
    },
    removePhoto(id) {
      photos.delete(id);
      return done;
    },
    wipe() {
      setup = null;
      records.clear();
      photos.clear();
      return done;
    },
  };
}

const VERSION = 1;
const SETUP = 'setup';
const RECORDS = 'records';
const PHOTOS = 'photos';
const BY_PACKET = 'packet';
const ONLY = 'phone';

const failure = (error: DOMException | null) =>
  error ?? new Error('The browser refused its storage.');

function answered<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(failure(request.error));
    };
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore(SETUP);
    db.createObjectStore(RECORDS, { keyPath: 'id' });
    db.createObjectStore(PHOTOS, { keyPath: 'id' }).createIndex(BY_PACKET, 'packetId');
  };
  return answered(request);
}

/** The browser's own storage for the organisation at `slug`. */
export async function browserStore(slug: string): Promise<PhoneStore> {
  const db = await openDatabase(`fairfold-field-${slug}`);

  /** Runs `work` in one transaction, and settles once the browser has written it down. */
  function change(stores: readonly string[], work: (tx: IDBTransaction) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction([...stores], 'readwrite', { durability: 'strict' });
      tx.oncomplete = () => {
        resolve();
      };
      tx.onabort = () => {
        reject(failure(tx.error));
      };
      work(tx);
    });
  }
  const read = <T>(store: string, ask: (from: IDBObjectStore) => IDBRequest<T>) =>
    answered(ask(db.transaction(store).objectStore(store)));

  return {
    readSetup: async () =>
      ((await read(SETUP, (from) => from.get(ONLY))) as Setup | undefined) ?? null,
    writeSetup: (setup) =>
      change([SETUP], (tx) => {
        tx.objectStore(SETUP).put(setup, ONLY);
      }),
    records: () => read(RECORDS, (from) => from.getAll() as IDBRequest<SealedRecord[]>),
    putRecord: (record) =>
      change([RECORDS], (tx) => {
        tx.objectStore(RECORDS).put(record);
      }),
    removeRecord: (id) =>
      change([RECORDS, PHOTOS], (tx) => {
        tx.objectStore(RECORDS).delete(id);
        const photos = tx.objectStore(PHOTOS);
        const keys = photos.index(BY_PACKET).getAllKeys(id);
        keys.onsuccess = () => {
          for (const key of keys.result) photos.delete(key);
        };
      }),
    readPhoto: async (id) =>
      ((await read(PHOTOS, (from) => from.get(id))) as SealedPhoto | undefined) ?? null,
    putPhoto: (photo) =>
      change([PHOTOS], (tx) => {
        tx.objectStore(PHOTOS).put(photo);
      }),
    removePhoto: (id) =>
      change([PHOTOS], (tx) => {
        tx.objectStore(PHOTOS).delete(id);
      }),
    wipe: () =>
      change([SETUP, RECORDS, PHOTOS], (tx) => {
        for (const store of [SETUP, RECORDS, PHOTOS]) tx.objectStore(store).clear();
      }),
  };
}
