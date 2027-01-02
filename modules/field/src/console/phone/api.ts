// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a phone asks of the server. Tests give their own.

import { call, ProblemError, upload } from '@pixel-scientists/domain/api';

import {
  checkInPhone,
  isPhoneStopped,
  listWork,
  removePacket,
  sendBack,
  setUpPhone,
  stopMyPhone,
  takeOut,
  uploadPhoto,
} from '../../contracts/index.ts';
import type {
  Packet,
  PhoneState,
  SendInput,
  Submission,
  TakeOutInput,
  WorkItem,
} from '../../contracts/index.ts';

export interface PhoneApi {
  readonly setUp: (name: string) => Promise<PhoneState>;
  readonly checkIn: (deviceId: string) => Promise<PhoneState>;
  /** Whether the phone was stopped, asked when its member is not signed in on it. */
  readonly stopped: (slug: string, deviceId: string) => Promise<boolean>;
  readonly stop: (deviceId: string) => Promise<void>;
  readonly work: () => Promise<readonly WorkItem[]>;
  readonly takeOut: (input: TakeOutInput) => Promise<Packet>;
  readonly remove: (packetId: string) => Promise<void>;
  /** Uploads a photo and answers with the server's id for it. A repeat with the same `key` uploads nothing twice. */
  readonly upload: (
    packetId: string,
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
  ) => Promise<string>;
  readonly send: (packetId: string, body: SendInput) => Promise<Submission>;
}

export const serverApi: PhoneApi = {
  setUp: (name) => call(setUpPhone, { body: { name } }),
  checkIn: (deviceId) => call(checkInPhone, { params: { deviceId } }),
  stopped: async (slug, deviceId) =>
    (await call(isPhoneStopped, { params: { slug, deviceId } })).stopped,
  stop: async (deviceId) => {
    await call(stopMyPhone, { params: { deviceId } });
  },
  work: async () => (await call(listWork, {})).items,
  takeOut: (body) => call(takeOut, { body }),
  remove: async (packetId) => {
    await call(removePacket, { params: { packetId } });
  },
  upload: async (packetId, key, bytes) => {
    const file = new File([bytes], 'photo.jpg', { type: 'image/jpeg' });
    const { id } = await upload(uploadPhoto, { params: { packetId } }, file, {
      idempotencyKey: key,
    });
    return id;
  },
  send: (packetId, body) =>
    call(sendBack, { params: { packetId }, body }, { idempotencyKey: body.sendId }),
};

/** Why a request got nowhere: no way through to the server, nobody signed in, or the server said no. */
export type Failure =
  { kind: 'offline' } | { kind: 'signed-out' } | { kind: 'refused'; message: string };

export function failureOf(error: unknown): Failure {
  if (!(error instanceof ProblemError)) throw error;
  const { status, detail, errors } = error;
  if (status === 0 || status >= 500 || status === 429) return { kind: 'offline' };
  if (status === 401) return { kind: 'signed-out' };
  return { kind: 'refused', message: errors[0]?.message ?? detail };
}
