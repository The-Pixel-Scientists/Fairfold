// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { peopleMessages } from './messages.ts';
import { nameRefereeSchema, referenceInputSchema } from './references.ts';

const named = (name: string) =>
  nameRefereeSchema.safeParse({
    name,
    email: 'rowan@example.org',
    capacity: 'My last manager',
    askFirst: false,
  });
const asked = (name: string) =>
  referenceInputSchema.safeParse({ name, email: 'rowan@example.org', capacity: '' });

describe('a referee’s name', () => {
  it.each(['Rowan Referee', 'Dr. Rowan Referee', 'R.J. Referee', "Rowan O'Referee-Lloyd"])(
    'is taken from a candidate and from staff: %s',
    (name) => {
      expect(named(name).success).toBe(true);
      expect(asked(name).success).toBe(true);
    },
  );

  it.each(['Rowan example.test', 'www.example.test', 'rowan@example.test', 'Rowan /example'])(
    'is a name only: %s',
    (name) => {
      for (const result of [named(name), asked(name)]) {
        expect(result.success).toBe(false);
        expect(result.error?.issues.map(({ message }) => message)).toEqual([
          peopleMessages.refereeNameOnly,
        ]);
      }
    },
  );

  it('is still needed', () => {
    expect(named(' ').error?.issues[0]?.message).toBe(peopleMessages.refereeOwnName);
    expect(asked(' ').error?.issues[0]?.message).toBe(peopleMessages.refereeName);
  });
});
