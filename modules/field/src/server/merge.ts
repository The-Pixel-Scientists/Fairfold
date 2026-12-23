// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What happens when two people changed the same record (ADR 0080). For each
// answer the phone changed there are three: as it was taken out, known here
// only by its digest, as the record holds it now, and as the phone sends it.
// The phone's is applied when nobody else touched the answer or both gave
// the same one. Otherwise it clashes. Lines to add and photos never clash.

import {
  MAX_ADDITION,
  type FieldAnswer,
  type FieldAnswers,
  type FieldDefinition,
} from '../contracts/index.ts';

const text = (answer: FieldAnswer | undefined): string => JSON.stringify(answer ?? '');

export const sameAnswer = (a: FieldAnswer | undefined, b: FieldAnswer | undefined): boolean =>
  text(a) === text(b);

/** SHA-256 of a text, in base64url, which the API gives this module. */
export type Sha256 = (text: string) => string;

/** An answer's digest, salted with the packet's own id so two packets' digests never match. */
export const digest = (
  sha256: Sha256,
  packetId: string,
  fieldId: string,
  answer: FieldAnswer,
): string => sha256(`${packetId}\n${fieldId}\n${text(answer)}`);

export const digests = (
  sha256: Sha256,
  packetId: string,
  answers: FieldAnswers,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(answers).map(([fieldId, answer]) => [
      fieldId,
      digest(sha256, packetId, fieldId, answer),
    ]),
  );

const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isDate = (value: string): boolean =>
  DATE.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** Whether a value answers the field as it is defined now. An empty one does unless the field is required. */
export function answers(field: FieldDefinition, value: FieldAnswer): boolean {
  if (field.kind === 'photos') return false;
  if (field.kind === 'additions') {
    const limit = Math.min(field.maxLength, MAX_ADDITION);
    return Array.isArray(value) && value.every((line) => line.length <= limit);
  }
  if (typeof value !== 'string') return false;
  if (value === '') return !field.required;
  switch (field.kind) {
    case 'choice':
      return field.options.some((option) => option.value === value);
    case 'date':
      return isDate(value);
    case 'line':
      return value.length <= field.maxLength && !value.includes('\n');
    case 'paragraphs':
      return value.length <= field.maxLength;
  }
}

export interface Merged {
  /** The phone's answers that change nothing but the record's own, and can be applied. */
  readonly clean: FieldAnswers;
  /** Lines to add, applied whatever else happens. */
  readonly additions: FieldAnswers;
  /** The fields whose answer changed on both sides, to different answers. */
  readonly clashed: readonly string[];
}

/**
 * Compares what a phone sent with the record as it is now. Every field in
 * `sent` must be one of `fields`. An answer the record already holds is left
 * out: there is nothing to apply.
 */
export function merge(input: {
  readonly packetId: string;
  readonly fields: readonly FieldDefinition[];
  readonly base: Readonly<Record<string, string>>;
  readonly now: Readonly<Record<string, FieldAnswer>>;
  readonly sent: FieldAnswers;
  readonly sha256: Sha256;
}): Merged {
  const { packetId, sha256 } = input;
  const kinds = new Map(input.fields.map(({ id, kind }) => [id, kind]));
  const clean: FieldAnswers = {};
  const additions: FieldAnswers = {};
  const clashed: string[] = [];
  for (const [fieldId, value] of Object.entries(input.sent)) {
    if (kinds.get(fieldId) === 'additions') {
      if (value.length > 0) additions[fieldId] = value;
      continue;
    }
    const now = input.now[fieldId] ?? '';
    if (sameAnswer(now, value)) continue;
    // A field with no digest was not on the form when it was taken out, so what it held then is unknown.
    if (input.base[fieldId] === digest(sha256, packetId, fieldId, now)) clean[fieldId] = value;
    else clashed.push(fieldId);
  }
  return { clean, additions, clashed };
}
