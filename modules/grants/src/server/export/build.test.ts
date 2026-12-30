// SPDX-License-Identifier: AGPL-3.0-or-later

import type { IdentifierScheme } from '@pixel-scientists/party/contracts';
import { describe, expect, it } from 'vitest';

import { withVariations } from './awards.ts';
import { buildExport, ExportInvalid, type AwardRow } from './build.ts';

const publisher = {
  funderIdentifier: 'GB-CHC-7654321',
  funderName: 'Northfield Foundation',
  identifierPrefix: '360G-northfield',
};

const organisationId = '5d1c2b7a-3e4f-4a8b-9c0d-1e2f3a4b5c6d';
const applicationId = '0b3f6b1e-6d2a-4c47-9a51-2f0a3c1d9e10';

const row: AwardRow = {
  application_id: applicationId,
  organisation_id: organisationId,
  amount_minor: '2500050',
  currency: 'GBP',
  released_at: new Date('2027-05-14T23:30:00Z'),
  decision_updated_at: new Date('2027-05-14T23:30:00Z'),
  round_title: 'Spring 2027',
  round_updated_at: new Date('2027-05-20T08:00:00Z'),
  programme_title: 'Community grants',
  programme_summary: 'Small grants for community groups.',
  programme_updated_at: new Date('2027-01-01T00:00:00Z'),
};

const organisation = (
  name: string,
  identifiers: { scheme: IdentifierScheme; identifier: string; verified?: boolean }[] = [],
) =>
  new Map([
    [
      organisationId,
      {
        id: organisationId,
        name,
        identifiers: identifiers.map((held) => ({ verified: true, ...held })),
      },
    ],
  ]);

describe('buildExport', () => {
  it('builds one grant from the award, writing the day in the tenant time zone', () => {
    const { file, summary } = buildExport(
      [row],
      publisher,
      organisation('Riverside Food Bank', [{ scheme: 'GB-CHC', identifier: '1234567' }]),
      'Europe/London',
    );

    expect(file.grants).toEqual([
      {
        id: `360G-northfield-${applicationId}`,
        title: 'Spring 2027',
        description: 'Small grants for community groups.',
        currency: 'GBP',
        amountAwarded: 25000.5,
        awardDate: '2027-05-15',
        recipientOrganization: [
          { id: 'GB-CHC-1234567', name: 'Riverside Food Bank', charityNumber: '1234567' },
        ],
        fundingOrganization: [{ id: 'GB-CHC-7654321', name: 'Northfield Foundation' }],
        grantProgramme: [{ title: 'Community grants' }],
        dateModified: '2027-05-20T08:00:00.000Z',
      },
    ]);
    expect(summary).toEqual({ grants: 1, unverifiedRecipients: [] });
  });

  it('publishes an award to an individual with no name or identifier of theirs (#209)', () => {
    const { file, summary } = buildExport(
      [{ ...row, organisation_id: null }],
      publisher,
      new Map(),
      'Europe/London',
    );
    expect(file.grants[0]).not.toHaveProperty('recipientOrganization');
    expect(file.grants[0]?.recipientIndividual).toEqual([
      { id: `360G-northfield-IND-${applicationId}`, name: 'Individual Recipient' },
    ]);
    expect(summary.unverifiedRecipients).toEqual([]);
  });

  it('publishes an organisation with no identifier under the prefix, and names it once as unverified', () => {
    const other = { ...row, application_id: '7a1f6b1e-6d2a-4c47-9a51-2f0a3c1d9e11' };
    const { file, summary } = buildExport(
      [row, other],
      publisher,
      organisation('Riverside Food Bank'),
      'Europe/London',
    );

    expect(file.grants.map((grant) => grant.recipientOrganization?.[0]?.id)).toEqual([
      `360G-northfield-${organisationId}`,
      `360G-northfield-${organisationId}`,
    ]);
    expect(summary.unverifiedRecipients).toEqual([
      { id: organisationId, name: 'Riverside Food Bank' },
    ]);
  });

  it('withholds an unverified identifier from the id and from both number fields', () => {
    const { file, summary } = buildExport(
      [row],
      publisher,
      organisation('Riverside Food Bank', [
        { scheme: 'GB-CHC', identifier: '1234567', verified: false },
        { scheme: 'GB-COH', identifier: '01234567', verified: false },
      ]),
      'Europe/London',
    );

    expect(file.grants[0]?.recipientOrganization).toEqual([
      { id: `360G-northfield-${organisationId}`, name: 'Riverside Food Bank' },
    ]);
    expect(summary.unverifiedRecipients).toHaveLength(1);
  });

  it('publishes the first verified scheme when an earlier one is unverified', () => {
    const { file, summary } = buildExport(
      [row],
      publisher,
      organisation('Riverside Food Bank', [
        { scheme: 'GB-CHC', identifier: '1234567', verified: false },
        { scheme: 'GB-SC', identifier: 'SC123456', verified: true },
        { scheme: 'GB-COH', identifier: '01234567', verified: true },
      ]),
      'Europe/London',
    );

    expect(file.grants[0]?.recipientOrganization).toEqual([
      {
        id: 'GB-SC-SC123456',
        name: 'Riverside Food Bank',
        charityNumber: 'SC123456',
        companyNumber: '01234567',
      },
    ]);
    expect(summary.unverifiedRecipients).toEqual([]);
  });

  it('keeps a hostile organisation name as text in the JSON', () => {
    const name = `"}],"grants":[{"x":1}]}<script>alert('é')</script>\\`;
    const { file } = buildExport([row], publisher, organisation(name), 'Europe/London');

    const parsed = JSON.parse(JSON.stringify(file)) as typeof file;
    expect(parsed.grants).toHaveLength(1);
    expect(parsed.grants[0]?.recipientOrganization?.[0]?.name).toBe(name);
  });

  it('fails the whole file, with a code and no value, when a grant does not match the schema', () => {
    const bad = [
      { ...row, amount_minor: null },
      { ...row, released_at: null },
      { ...row, programme_summary: 'x'.repeat(301) },
    ];
    for (const award of bad) {
      expect(() =>
        buildExport([row, award], publisher, organisation('Riverside Food Bank'), 'Europe/London'),
      ).toThrow(ExportInvalid);
    }
    const failure = new ExportInvalid();
    expect(failure.code).toBe('export_invalid');
    expect(failure.message).not.toContain('Riverside');
    expect(() => buildExport([row], publisher, new Map(), 'Europe/London')).toThrow(ExportInvalid);
  });
});

describe('an award changed by a variation', () => {
  const recipient = organisation('Riverside Food Bank', [
    { scheme: 'GB-CHC', identifier: '1234567' },
  ]);

  it('is published with the amount it was changed to, and the day it changed as its last change', () => {
    const variedAt = new Date('2027-08-02T10:15:00Z');
    const rows = withVariations(
      [row],
      new Map([[applicationId, { amountMinor: '2750000', at: variedAt }]]),
    );
    const [grant] = buildExport(rows, publisher, recipient, 'Europe/London').file.grants;

    expect(grant?.amountAwarded).toBe(27500);
    expect(grant?.dateModified).toBe(variedAt.toISOString());
    // The award date stays the day the award was released.
    expect(grant?.awardDate).toBe('2027-05-15');
  });

  it('keeps the amount decided for an award nobody varied', () => {
    const rows = withVariations([row], new Map());
    const [grant] = buildExport(rows, publisher, recipient, 'Europe/London').file.grants;

    expect(grant?.amountAwarded).toBe(25000.5);
    expect(grant?.dateModified).toBe('2027-05-20T08:00:00.000Z');
  });
});
