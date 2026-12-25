// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which member a line on a bank statement looks like it is from, and which of
// the amounts they owe it pays. Banks shorten names and turn them round, so a
// name is only ever a guess. A member's number is as good as a reference gets.

import type { PartyKind } from '../contracts/index.ts';

/** Letters and digits in capitals, without accents, one word at a time. */
const wordsIn = (text: string): string[] =>
  text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

/** What a bank leaves out of an organisation's name, or a payer does. */
const NOISE = new Set(['THE', 'LTD', 'LIMITED', 'CIC', 'CIO', 'PLC', 'LLP', 'AND']);

/** The most letters of a payer's name some banks keep. */
const SHORTENED = 18;
/** An organisation's name shorter than this turns up inside other words. */
const SHORTEST = 5;
/** A number of digits alone and no longer than this could be part of anything. */
const PLAIN = /^\d{1,4}$/;
/** The most words one member number is written as, such as "HCF 2026 014". */
const PIECES = 4;

export interface Payer {
  readonly id: string;
  readonly kind: PartyKind;
  readonly name: string | null;
  readonly number: string | null;
}

export interface Likeness {
  readonly id: string;
  readonly by: 'number' | 'name';
  /** A number so short that the amount has to agree before it means anything. */
  readonly weak: boolean;
}

/** Reads the members once, for a whole statement to be looked up against. */
export function payerIndex(payers: readonly Payer[]) {
  const byNumber = new Map<string, string[]>();
  const byLastName = new Map<string, { id: string; first: string }[]>();
  const organisations: { id: string; name: string }[] = [];
  const add = <T>(map: Map<string, T[]>, key: string, value: T) => {
    map.set(key, [...(map.get(key) ?? []), value]);
  };
  for (const { id, kind, name, number } of payers) {
    const plain = wordsIn(number ?? '').join('');
    if (plain !== '') add(byNumber, plain, id);
    const words = wordsIn(name ?? '');
    if (kind === 'person') {
      const [first, last] = [words[0], words.at(-1)];
      if (first !== undefined && last !== undefined && words.length > 1) {
        add(byLastName, last, { id, first });
      }
    } else {
      const squashed = words.filter((word) => !NOISE.has(word)).join('');
      if (squashed.length >= SHORTEST) {
        organisations.push({ id, name: squashed.slice(0, SHORTENED) });
      }
    }
  }

  /** Everyone a line could be from: by number if it has one, and otherwise by name. */
  return function likenesses(line: string): Likeness[] {
    const words = wordsIn(line);
    const numbered = new Map<string, boolean>();
    words.forEach((_, at) => {
      for (let pieces = 1; pieces <= PIECES && at + pieces <= words.length; pieces += 1) {
        const number = words.slice(at, at + pieces).join('');
        for (const id of byNumber.get(number) ?? []) {
          numbered.set(id, (numbered.get(id) ?? true) && PLAIN.test(number));
        }
      }
    });
    const there = new Set(words);
    const named = new Set<string>();
    for (const word of there) {
      for (const { id, first } of byLastName.get(word) ?? []) {
        if (first !== word && (there.has(first) || there.has(first.charAt(0)))) named.add(id);
      }
    }
    const squashed = words.filter((word) => !NOISE.has(word)).join('');
    for (const { id, name } of organisations) if (squashed.includes(name)) named.add(id);
    const sure = [...numbered].filter(([, weak]) => !weak);
    if (sure.length > 0) return sure.map(([id]) => ({ id, by: 'number', weak: false }));
    return [
      ...[...numbered].map(([id]) => ({ id, by: 'number' as const, weak: true })),
      ...[...named]
        .filter((id) => !numbered.has(id))
        .map((id) => ({ id, by: 'name' as const, weak: false })),
    ];
  };
}

export interface Owed {
  readonly id: string;
  /** What is still to pay, above nought. */
  readonly left: number;
}

export interface Share {
  readonly id: string;
  readonly amount: number;
}

/**
 * What a payment goes towards: an amount it pays exactly, or else the longest
 * due first. Null where it is more than there is to pay, for a person to look
 * at. `owed` is in the order it was due.
 */
export function shareOut(owed: readonly Owed[], paid: number): Share[] | null {
  const exact = owed.find(({ left }) => left === paid);
  if (exact !== undefined) return [{ id: exact.id, amount: paid }];
  const shares: Share[] = [];
  let rest = paid;
  for (const { id, left } of owed) {
    if (rest === 0) break;
    const amount = Math.min(left, rest);
    shares.push({ id, amount });
    rest -= amount;
  }
  return rest === 0 ? shares : null;
}

/** Takes out the amounts that make up one payment, or says that none do. */
export function takeOut(amounts: number[], total: number): boolean {
  const ways = new Map<number, readonly number[]>([[0, []]]);
  amounts.forEach((amount, index) => {
    for (const [sum, used] of [...ways]) {
      const next = sum + amount;
      if (next <= total && !ways.has(next)) ways.set(next, [...used, index]);
    }
  });
  const whole = amounts.indexOf(total);
  const used = whole === -1 ? ways.get(total) : [whole];
  if (used === undefined) return false;
  for (const index of used.toReversed()) amounts.splice(index, 1);
  return true;
}
