// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A record on a phone and what its member has done to it: the packet as it
// was taken out, only the answers that differ from it, and the photos. All
// of it is sealed; see ./vault.ts.

import { todayIn } from '@pixel-scientists/domain/platform';

import type {
  FieldAnswer,
  FieldAnswers,
  FieldDefinition,
  Packet,
  SendInput,
} from '../../contracts/index.ts';

export interface HeldPhoto {
  /** The phone's own id for it, and the key of its upload. */
  readonly id: string;
  readonly fieldId: string | null;
  readonly caption: string;
  /** The server's file once it is uploaded. */
  readonly fileId: string | null;
}

export interface Held {
  readonly packet: Packet;
  /** The answers that differ from the packet's. */
  readonly changes: FieldAnswers;
  readonly photos: readonly HeldPhoto[];
  /** When the member said it was ready to send, or null while they fill it in. */
  readonly finishedAt: string | null;
  /** The id of exactly this content, from the first try at sending it. */
  readonly sendId: string | null;
  /** What the server said when it refused it. */
  readonly problem: string | null;
}

export const newHeld = (packet: Packet): Held => ({
  packet,
  changes: {},
  photos: [],
  finishedAt: null,
  sendId: null,
  problem: null,
});

export const answerOf = (held: Held, fieldId: string): FieldAnswer =>
  held.changes[fieldId] ?? held.packet.answers[fieldId] ?? '';

const same = (left: FieldAnswer, right: FieldAnswer): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

const isEmpty = (answer: FieldAnswer): boolean =>
  typeof answer === 'string' ? answer.trim() === '' : answer.every((line) => line.trim() === '');

/** New content gets a new send id, and waits for its member to say it is ready again. */
const edited = (held: Held): Held => ({ ...held, finishedAt: null, sendId: null, problem: null });

/** The record with one answer given. An answer put back as it was is no longer a change. */
export function withAnswer(held: Held, field: FieldDefinition, answer: FieldAnswer): Held {
  const before = held.packet.answers[field.id] ?? '';
  const unchanged = same(answer, before) || (isEmpty(answer) && isEmpty(before));
  const others = Object.entries(held.changes).filter(([id]) => id !== field.id);
  return edited({
    ...held,
    changes: Object.fromEntries(unchanged ? others : [...others, [field.id, answer]]),
  });
}

export const withPhotos = (held: Held, photos: readonly HeldPhoto[]): Held =>
  edited({ ...held, photos });

/** Whether the question is asked, given what its member has answered so far. */
const isAsked = (held: Held, { askedWhen }: FieldDefinition): boolean =>
  askedWhen === undefined || answerOf(held, askedWhen.fieldId) === askedWhen.value;

export const askedFields = (held: Held): FieldDefinition[] =>
  held.packet.fields.filter((field) => isAsked(held, field));

/** The changed answers to send: none to a question that is no longer asked. */
function changesToSend(held: Held): [string, FieldAnswer][] {
  const fields = new Map(held.packet.fields.map((field) => [field.id, field]));
  return Object.entries(held.changes).filter(([id]) => {
    const field = fields.get(id);
    return field === undefined || isAsked(held, field);
  });
}

/** Whether there is anything here that is nowhere else. */
export const hasWork = (held: Held): boolean =>
  changesToSend(held).length > 0 || held.photos.length > 0;

export type HeldStatus = 'untouched' | 'started' | 'ready' | 'refused';

export function statusOf(held: Held): HeldStatus {
  if (!hasWork(held)) return 'untouched';
  if (held.problem !== null) return 'refused';
  return held.finishedAt === null ? 'started' : 'ready';
}

/** The questions that must be answered and are not. */
export const missing = (held: Held): FieldDefinition[] =>
  askedFields(held).filter(
    (field) =>
      field.required &&
      (field.kind === 'photos'
        ? !held.photos.some(({ fieldId }) => fieldId === field.id)
        : isEmpty(answerOf(held, field.id))),
  );

function isDay(text: string): boolean {
  const at = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

/** The dates typed that are not real ones, which cannot be sent. */
export const badDates = (held: Held): FieldDefinition[] =>
  askedFields(held).filter((field) => {
    const given = held.changes[field.id];
    return field.kind === 'date' && typeof given === 'string' && given !== '' && !isDay(given);
  });

/**
 * The days asked for that have to have come, and are missing or still ahead.
 * A phone whose clock is behind the moment the record was taken out cannot
 * say what today is, so there the server's check is the one that counts.
 */
export function daysNotCome(held: Held, now: number): FieldDefinition[] {
  const today = todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(now));
  const behind = now < Date.parse(held.packet.takenOutAt);
  return askedFields(held).filter((field) => {
    if (field.past !== true) return false;
    const given = answerOf(held, field.id);
    return isEmpty(given) || (!behind && given > today);
  });
}

/** What is sent back. Only for a record that is ready, with every photo uploaded. */
export function sendBody(held: Held, sendId: string, finishedAt: string): SendInput {
  const answers = Object.fromEntries(
    changesToSend(held).map(([id, answer]) => [
      id,
      typeof answer === 'string' ? answer : answer.filter((line) => line.trim() !== ''),
    ]),
  );
  return {
    sendId,
    capturedAt: finishedAt,
    answers,
    photos: held.photos.flatMap(({ fileId, fieldId, caption }) =>
      fileId === null ? [] : [{ fileId, fieldId, caption: caption.trim() || 'Photo' }],
    ),
  };
}
