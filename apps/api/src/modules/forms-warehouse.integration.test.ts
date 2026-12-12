// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's warehouse contribution against the test database, as
// app_api in one tenant's transaction: every form, every submitted response
// not marked as spam, signed-in and anonymous alike, and their answers to
// questions classified public or internal. A draft, a spam response, a
// personal answer and another tenant's rows stay out.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addFormsParts,
  anonymousRow,
  responseRow,
} from '../../../../packages/db/test/forms/fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow } from '../../../../packages/db/test/tenants.ts';
import { formsWarehouse } from './forms-warehouse.ts';

let db: ReturnType<typeof createDatabase<unknown>>;
const tenant = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };

beforeAll(() => {
  const { host, port, database, password } = databaseSettings('app_api', 2);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('the forms warehouse contribution', { timeout: 120_000 }, () => {
  it('sends every form and each kept, submitted response, without answers', async () => {
    const mine = await createTestTenant();
    const other = await createTestTenant();
    const fixture = await asMigratorIn(mine.id, async (client) => {
      const parts = await addFormsParts(client, mine);
      return {
        parts,
        signedIn: await insertRow(client, 'forms.response', responseRow(mine, parts)),
        anonymous: await insertRow(client, 'forms.response', anonymousRow(mine, parts)),
        draft: await insertRow(
          client,
          'forms.response',
          responseRow(mine, parts, { status: 'draft' }),
        ),
        spam: await insertRow(
          client,
          'forms.response',
          anonymousRow(mine, parts, {
            spam_reason: 'automated',
            spam_marked_by: parts.member,
            spam_marked_at: new Date().toISOString(),
          }),
        ),
      };
    });
    await asMigratorIn(other.id, async (client) => {
      const parts = await addFormsParts(client, other);
      await insertRow(client, 'forms.response', responseRow(other, parts));
    });

    const { forms, responses, answers } = await withTenant(
      db,
      trustedTenantId(mine.id),
      async (tx) => ({
        forms: await formsWarehouse.tables.forms_form(tx, tenant),
        responses: await formsWarehouse.tables.forms_response(tx, tenant),
        answers: await formsWarehouse.tables.forms_answer(tx, tenant),
      }),
    );

    expect(forms).toEqual([expect.objectContaining({ id: fixture.parts.form, archived_at: null })]);
    expect(new Set(responses.map(({ id }) => id))).toEqual(
      new Set([fixture.signedIn, fixture.anonymous]),
    );
    const byId = new Map(responses.map((row) => [row.id, row]));
    expect(byId.get(fixture.signedIn)).toMatchObject({
      form_id: fixture.parts.form,
      form_version_id: fixture.parts.version,
      route: 'signed_in',
      respondent_person_id: fixture.parts.person,
    });
    expect(byId.get(fixture.anonymous)).toMatchObject({
      route: 'anonymous',
      respondent_person_id: null,
    });
    for (const row of responses) {
      expect(Object.keys(row).sort()).toEqual([
        'form_id',
        'form_version_id',
        'id',
        'respondent_person_id',
        'route',
        'submitted_at',
      ]);
      expect(Number.isNaN(Date.parse(row.submitted_at))).toBe(false);
    }

    // The rating (internal) and the venue (public), never the name (personal).
    expect(answers).toHaveLength(4);
    for (const response of [fixture.signedIn, fixture.anonymous]) {
      expect(answers.filter((row) => row.response_id === response)).toEqual([
        {
          id: `${response}:f_rating`,
          response_id: response,
          form_id: fixture.parts.form,
          field_id: 'f_rating',
          question: 'Synthetic question f_rating',
          classification: 'internal',
          value: '4',
        },
        {
          id: `${response}:f_venue`,
          response_id: response,
          form_id: fixture.parts.form,
          field_id: 'f_venue',
          question: 'Synthetic question f_venue',
          classification: 'public',
          value: 'north',
        },
      ]);
    }
    expect(JSON.stringify(answers)).not.toContain('Synthetic Person');
  });
});
