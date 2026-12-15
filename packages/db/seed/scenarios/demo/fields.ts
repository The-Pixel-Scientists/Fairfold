// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's own fields (issue 180): a region and an income band on
// each organisation, and a region, themes and whether it is match funded on
// each application and grant. Values are spread by a hash of each record's
// id, so every seed gives the same records the same values, and about one
// record in eight is left without, as real records are.

import type { PartWriter } from '../wave1/write.ts';

const REGIONS = [
  { key: 'coast', label: 'Coast' },
  { key: 'town', label: 'Town centre' },
  { key: 'north', label: 'Rural north' },
  { key: 'south', label: 'Rural south' },
];

const INCOMES = [
  { key: 'small', label: 'Under £100,000' },
  { key: 'medium', label: '£100,000 to £1 million' },
  { key: 'large', label: 'Over £1 million' },
];

const THEMES = [
  { key: 'health', label: 'Health and wellbeing' },
  { key: 'arts', label: 'Arts and heritage' },
  { key: 'environment', label: 'Environment' },
  { key: 'young', label: 'Young people' },
  { key: 'older', label: 'Older people' },
];

export const demoFields = [
  {
    key: 'region',
    label: 'Region',
    help: 'Where most of the work happens',
    type: 'choice',
    records: ['organisation', 'grant'],
    classification: 'public',
    options: REGIONS,
  },
  {
    key: 'income_band',
    label: 'Annual income',
    help: 'From the latest accounts',
    type: 'choice',
    records: ['organisation'],
    classification: 'internal',
    options: INCOMES,
  },
  {
    key: 'themes',
    label: 'Themes',
    help: '',
    type: 'multi_choice',
    records: ['grant'],
    classification: 'public',
    options: THEMES,
  },
  {
    key: 'match_funded',
    label: 'Match funded',
    help: 'Another funder pays part of the cost',
    type: 'yes_no',
    records: ['grant'],
    classification: 'internal',
    options: [],
  },
] as const;

const keys = (list: readonly { key: string }[]) =>
  `ARRAY[${list.map(({ key }) => `'${key}'`).join(', ')}]`;

/** A steady number from the row's id and a salt, never negative. */
const hash = (salt: string) => `(hashtext(id::text || '${salt}') & 2147483647)`;

export async function writeOwnFields(writer: PartWriter): Promise<void> {
  const { client, tenantId } = writer;
  await client.query('UPDATE app.tenant SET custom_fields = $2 WHERE id = $1', [
    tenantId,
    JSON.stringify({ fields: demoFields }),
  ]);
  await client.query(
    `UPDATE party.organisation
        SET custom = CASE WHEN ${hash('none')} % 8 = 0 THEN '{}'::jsonb ELSE jsonb_build_object(
              'region', (${keys(REGIONS)})[1 + ${hash('region')} % ${String(REGIONS.length)}],
              'income_band', (${keys(INCOMES)})[1 + ${hash('income')} % ${String(INCOMES.length)}]
            ) END
      WHERE tenant_id = $1`,
    [tenantId],
  );
  await client.query(
    `UPDATE grants.application
        SET custom = CASE WHEN ${hash('none')} % 8 = 0 THEN '{}'::jsonb ELSE jsonb_build_object(
              'region', (${keys(REGIONS)})[1 + ${hash('region')} % ${String(REGIONS.length)}],
              'themes', to_jsonb(ARRAY(
                SELECT theme FROM unnest(${keys(THEMES)}) WITH ORDINALITY AS t(theme, n)
                 WHERE (${hash('themes')} >> (n::int - 1)) % 3 = 0 OR n = 1 + ${hash('theme')} % ${String(THEMES.length)}
                 ORDER BY n)),
              'match_funded', ${hash('match')} % 3 = 0
            ) END
      WHERE tenant_id = $1 AND status = 'submitted'`,
    [tenantId],
  );
}
