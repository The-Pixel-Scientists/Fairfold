// SPDX-License-Identifier: AGPL-3.0-or-later
//
// grants.public_round_checks() and grants.programme_area (migration 0531,
// ADR 0116): what a visitor's browser gets for each open round, that it only
// ever names a round grants.public_open_rounds() shows, who may call it, and
// that a programme's area stays in its own tenant and holds only places.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addProgramme } from '../grants/fixtures.ts';
import { addMember, asMigratorIn, insertRow, outcome, type Row, testSlug } from '../tenants.ts';
import {
  addOpenRound,
  changeIn,
  createGrantsTenant,
  DEFINITION,
  type GrantsTenant,
} from './fixtures.ts';

/** The function's rows for `slug` as app_api, with no tenant set. */
const checks = (slug: string, role: 'app_api' | 'app_worker' = 'app_api') =>
  withClient(role, async (client) => {
    const { rows } = await client.query<Row>('SELECT * FROM grants.public_round_checks($1)', [
      slug,
    ]);
    return rows;
  });

const CHARITY = {
  label: 'Are you a registered charity?',
  explanation: 'Only registered charities can apply.',
  answers: [
    { label: 'Yes', stops: false },
    { label: 'No', stops: true },
  ],
};
const AREA = {
  label: 'Where do you work?',
  explanation: 'This round funds the north.',
  answers: [
    { label: 'North', stops: false },
    { label: 'Elsewhere', stops: true },
  ],
};

/** Says where the tenant's programmes fund. */
const setArea = (tenant: GrantsTenant, words: string, postcodes: readonly (string | null)[]) =>
  changeIn(
    tenant,
    `INSERT INTO grants.programme_area
       (tenant_id, programme_id, words, postcodes, created_by, updated_by)
     SELECT tenant_id, id, $2, $3, $1, $1 FROM grants.programme`,
    [tenant.member, words, postcodes],
  );

let tenant: GrantsTenant;
let round: string;
beforeAll(async () => {
  tenant = await createGrantsTenant();
  round = await addOpenRound(tenant);
}, 60_000);

describe('grants.public_round_checks()', { timeout: 60_000 }, () => {
  it('gives each eligibility question with its answers and which stop someone', async () => {
    expect(await checks(tenant.slug)).toEqual([
      {
        round_id: round,
        applicants: 'organisations',
        area_words: '',
        area_postcodes: [],
        questions: [CHARITY, AREA],
      },
    ]);
  });

  it('gives where the programme funds and who applies, from its own tenant alone', async () => {
    const own = await createGrantsTenant();
    const id = await addOpenRound(own);
    await setArea(own, 'The North East', ['NE', 'DH1']);
    await asMigratorIn(own.id, (client) =>
      insertRow(client, 'grants.round_entry', {
        tenant_id: own.id,
        round_id: id,
        applicants: 'individuals',
        created_by: own.member,
        updated_by: own.member,
      }),
    );
    expect(await checks(own.slug)).toMatchObject([
      {
        round_id: id,
        applicants: 'individuals',
        area_words: 'The North East',
        area_postcodes: ['NE', 'DH1'],
      },
    ]);
    expect(await checks(tenant.slug)).toMatchObject([{ area_words: '', area_postcodes: [] }]);
  });

  it('leaves out a question only some applicants are asked, by its own condition or its section’s', async () => {
    const own = await createGrantsTenant();
    const [about, work] = DEFINITION.sections;
    const when = [{ field: 'name', equals: 'x' }];
    await addOpenRound(
      own,
      {},
      {
        sections: [
          {
            ...about,
            conditions: [],
            fields: about?.fields.map((field) => ({ ...field, conditions: [] })),
          },
          { ...work, conditions: when },
          { ...work, fields: work?.fields.map((field) => ({ ...field, conditions: when })) },
        ],
      },
    );
    expect(await checks(own.slug)).toMatchObject([{ questions: [CHARITY] }]);
  });

  it('gives nothing for any round the open list hides', async () => {
    const own = await createGrantsTenant();
    const id = await addOpenRound(own);
    expect(await checks(own.slug)).toHaveLength(1);
    await asMigratorIn(own.id, (client) =>
      insertRow(client, 'grants.round_entry', {
        tenant_id: own.id,
        round_id: id,
        access: 'invited',
        created_by: own.member,
        updated_by: own.member,
      }),
    );
    expect(await checks(own.slug)).toEqual([]);
    expect(await checks(testSlug())).toEqual([]);
  });

  it('gives no private value', async () => {
    const text = JSON.stringify(await checks(tenant.slug));
    for (const hidden of [
      'elsewhere',
      'Hint stays private',
      'Private description text',
      'How much do you need?',
      '9876543',
      tenant.id,
      tenant.member,
    ]) {
      expect(text).not.toContain(hidden);
    }
  });

  it('is callable by app_api alone', async () => {
    const as = (role: 'app_auth' | 'app_worker' | 'app_queue') =>
      withClient(role, async (client) => {
        await client.query('BEGIN');
        try {
          return await outcome(client, 'SELECT * FROM grants.public_round_checks($1)', ['x']);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    expect(await Promise.all([as('app_auth'), as('app_worker'), as('app_queue')])).toEqual([
      '42501',
      '42501',
      '42501',
    ]);
  });
});

describe('where a programme funds', { timeout: 60_000 }, () => {
  it("keeps each tenant's areas from every other tenant", async () => {
    await expectCrossTenantDenial('grants.programme_area', async (client, owner) => {
      const member = await addMember(client, owner, ['programme_manager']);
      return {
        tenant_id: owner.id,
        programme_id: await addProgramme(client, owner),
        words: 'The North East',
        postcodes: ['NE'],
        created_by: member,
        updated_by: member,
      };
    });
  });

  it.each([
    ['a whole postcode', ['NE1 4LP']],
    ['a word', ['Leeds']],
    ['small letters', ['ne']],
    ['nothing at all', ['']],
    ['a null', [null]],
  ])('refuses %s as a place', async (_, postcodes) => {
    const own = await createGrantsTenant();
    await addOpenRound(own);
    await expect(setArea(own, 'Here', postcodes)).rejects.toThrow(/programme_area_postcodes_form/);
  });
});
