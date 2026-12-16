// SPDX-License-Identifier: AGPL-3.0-or-later

import { CSV_BYTE_ORDER_MARK } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { registerCsv } from './register.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('the register as a CSV file', () => {
  it('lists each activity, then each table, under the Article 30 headings, safe for a spreadsheet', () => {
    const text = registerCsv(
      {
        generatedAt: '2027-01-04T10:00:00.000Z',
        tables: [
          {
            table: 'party.person',
            module: 'crm',
            dataCategories: ['identity', 'contact'],
            sensitivity: 'personal',
            retention: { rule: 'while_active', days: null },
            subjectPaths: ['id'],
            purpose: 'Contacts',
            legalBasis: 'legitimate_interests',
            processorIds: [id(1)],
          },
        ],
      },
      [
        {
          id: id(2),
          name: '=Grant administration',
          purpose: 'Running grants, with "care"',
          legalBasis: 'contract',
          specialCategoryCondition: null,
          dataCategories: ['financial'],
          subjectCategories: ['beneficiaries'],
          recipients: 'Auditors',
          processorIds: [id(1)],
          transfersAbroad: '',
          retention: 'Six years',
          securityMeasures: 'Encryption',
          updatedAt: '2027-01-04T10:00:00.000Z',
        },
      ],
      [
        {
          id: id(1),
          name: 'Synthetic Hosting Ltd',
          service: 'Hosting',
          countryCode: 'GB',
          contractSignedOn: null,
          transferSafeguard: null,
          updatedAt: '2027-01-04T10:00:00.000Z',
        },
      ],
    );
    expect(text.startsWith(CSV_BYTE_ORDER_MARK)).toBe(true);
    const lines = text.slice(CSV_BYTE_ORDER_MARK.length).split('\r\n');
    expect(lines[0]).toBe(
      'Record,Kind,Purpose,Lawful basis,Special category condition,Kinds of data,Whose data,Recipients,Processors,Transfers abroad,Retention,Security measures',
    );
    expect(
      lines[1]?.startsWith(`'=Grant administration,Activity,"Running grants, with ""care""",`),
    ).toBe(true);
    expect(lines[1]).toContain('Synthetic Hosting Ltd');
    expect(lines[2]?.startsWith('party.person (')).toBe(true);
    expect(lines[2]).toContain('"while active, no fixed period"');
  });
});
