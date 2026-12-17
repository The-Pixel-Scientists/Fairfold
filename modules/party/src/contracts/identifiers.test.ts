// SPDX-License-Identifier: AGPL-3.0-or-later

import { messageForIssue } from '@pixel-scientists/domain/platform';
import { identifierColumnSchemes } from '@pixel-scientists/domain/warehouse';
import { describe, expect, it } from 'vitest';

import {
  identifierInputSchema,
  identifierSchemeIds,
  type IdentifierScheme,
} from './identifiers.ts';
import { partyMessages } from './messages.ts';

function parse(scheme: string, identifier: unknown) {
  return identifierInputSchema.safeParse({ scheme, identifier });
}

const valid: Record<IdentifierScheme, [typed: string, stored: string][]> = {
  'GB-CHC': [
    ['1234567', '1234567'],
    ['202918', '202918'],
    [' 1 234 567 ', '1234567'],
  ],
  'GB-SC': [
    ['SC012345', 'SC012345'],
    ['sc 012345', 'SC012345'],
  ],
  'GB-NIC': [
    ['100123', '100123'],
    ['NIC100123', '100123'],
    ['nic 100 123', '100123'],
  ],
  'GB-COH': [
    ['01234567', '01234567'],
    ['1234567', '01234567'],
    ['sc123456', 'SC123456'],
    ['OC301234', 'OC301234'],
    ['NI012345', 'NI012345'],
    ['R0012345', 'R0012345'],
  ],
  'GB-MPR': [
    ['12345R', '12345R'],
    ['IP 12345R', 'IP12345R'],
    ['RS001234', 'RS001234'],
    ['2468R(S)', '2468R(S)'],
    ['525', '525'],
  ],
  'XI-ROR': [
    ['03h2bxq36', '03H2BXQ36'],
    ['https://ror.org/05d88z031', '05D88Z031'],
    [' 010gf7388 ', '010GF7388'],
  ],
};

const invalid: Record<IdentifierScheme, string[]> = {
  'GB-CHC': ['12345', '0123456', '2234567', '12345678', '1234567-1', 'SC012345', ''],
  'GB-SC': ['012345', 'SC12345', 'SC0123456', 'SX012345', ''],
  'GB-NIC': ['10012', '200123', 'NI100123', '1001234', ''],
  'GB-COH': ['123456', '123456789', 'S1234567', 'SC12345', 'SCO12345', ''],
  'GB-MPR': ['R', 'ABC123', '1234567', '12-345', ''],
  'XI-ROR': ['03h2bxq37', '3h2bxq36', '03h2bxq3', '0ih2bxq36', 'https://ror.org/', ''],
};

const message: Record<IdentifierScheme, string> = {
  'GB-CHC': partyMessages.charityNumber,
  'GB-SC': partyMessages.scottishCharityNumber,
  'GB-NIC': partyMessages.northernIrishCharityNumber,
  'GB-COH': partyMessages.companyNumber,
  'GB-MPR': partyMessages.societyNumber,
  'XI-ROR': partyMessages.rorId,
};

describe('identifiers', () => {
  it('name the registers with their own checks, in order of preference', () => {
    expect(identifierSchemeIds).toEqual([
      'GB-CHC',
      'GB-SC',
      'GB-NIC',
      'GB-COH',
      'GB-MPR',
      'XI-ROR',
    ]);
  });

  it('each have a column of verified identifiers in the warehouse (#214)', () => {
    expect(Object.values(identifierColumnSchemes)).toEqual(identifierSchemeIds);
  });

  it.each(identifierSchemeIds)('store %s numbers as the register writes them', (scheme) => {
    for (const [typed, stored] of valid[scheme] ?? []) {
      expect(parse(scheme, typed).data, typed).toEqual({ scheme, identifier: stored });
    }
  });

  it.each(identifierSchemeIds)(
    'refuse %s numbers in the wrong form, saying how to fix them',
    (scheme) => {
      for (const typed of invalid[scheme] ?? []) {
        const result = parse(scheme, typed);
        expect(result.success, typed).toBe(false);
        const issue = result.error?.issues[0];
        expect(issue?.path).toEqual(['identifier']);
        expect(messageForIssue(issue ?? {})).toBe(message[scheme]);
      }
    },
  );

  it('take a register outside the UK by its org-id.guide code, checking its number for shape', () => {
    expect(parse('us-ein', '12-345 6789').data).toEqual({
      scheme: 'US-EIN',
      identifier: '12-3456789',
    });
    expect(parse('XI-GRID', 'grid.1234.5').data).toEqual({
      scheme: 'XI-GRID',
      identifier: 'GRID.1234.5',
    });
    const number = parse('NL-KVK', '12;34');
    expect(number.error?.issues[0]?.path).toEqual(['identifier']);
    expect(messageForIssue(number.error?.issues[0] ?? {})).toBe(partyMessages.otherIdentifier);
    expect(parse('NL-KVK', 'X'.repeat(41)).success).toBe(false);
  });

  it('refuse a code that is no org-id.guide list, a missing number and extra keys', () => {
    for (const code of ['GBCHC', 'G-CHC', 'GB-', 'GB-C', 'ZZZ-ABC']) {
      const scheme = parse(code, '1234567');
      expect(messageForIssue(scheme.error?.issues[0] ?? {}), code).toBe(partyMessages.scheme);
    }
    expect(parse('GB-CHC', undefined).success).toBe(false);
    expect(parse('GB-CHC', 'x'.repeat(31)).success).toBe(false);
    const extra = { scheme: 'GB-CHC', identifier: '1234567', verified: true };
    expect(identifierInputSchema.safeParse(extra).success).toBe(false);
  });
});
