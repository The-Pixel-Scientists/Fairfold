// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migrations 0195 and 0196: review questions and their answers, the names a
// funder gives its own kinds of review, and an application's countries of
// work and benefit. Each tenant sees and changes only its own rows.

import type pg from 'pg';
import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { insertRow, type Row, type TestTenant } from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';
import { addAssignment } from './assessment-fixtures.ts';

/** A question on a stage of `tenant`, as migrator. */
async function aQuestion(client: pg.ClientBase, tenant: TestTenant, stage: string, by: string) {
  return insertRow(client, 'grants.review_question', questionRow(tenant, stage, by));
}

function questionRow(tenant: TestTenant, stage: string, by: string): Row {
  return {
    tenant_id: tenant.id,
    stage_id: stage,
    label: 'What would you ask at interview?',
    position: 1 + Math.floor(Math.random() * 1_000_000),
    created_by: by,
    updated_by: by,
  };
}

describe('the batch A grants tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's review questions from every other tenant", async () => {
    await expectCrossTenantDenial('grants.review_question', async (client, owner) => {
      const { parts } = await addApplication(client, owner);
      return questionRow(owner, parts.stages[1], parts.member);
    });
  });

  it("keeps each tenant's review answers from every other tenant", async () => {
    await expectCrossTenantDenial('grants.review_answer', async (client, owner) => {
      const { id, review } = await addAssignment(client, owner);
      const stage = review.parts.stages[1];
      const question = await aQuestion(client, owner, stage, review.parts.member);
      return {
        tenant_id: owner.id,
        assignment_id: id,
        stage_id: stage,
        question_id: question,
        answer: 'About their volunteers.',
        created_by: review.reviewer,
        updated_by: review.reviewer,
      };
    });
  });

  it("keeps each tenant's names for its kinds of review from every other tenant", async () => {
    await expectCrossTenantDenial('grants.review_kind', async (client, owner) => {
      const { parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        key: `site_visit_${String(Math.floor(Math.random() * 1_000_000))}`,
        name: 'Site visit',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it("keeps each tenant's countries of work and benefit from every other tenant", async () => {
    await expectCrossTenantDenial('grants.application_country', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        role: 'work',
        country_code: 'GB',
        position: 1,
        created_by: parts.member,
      };
    });
  });
});
