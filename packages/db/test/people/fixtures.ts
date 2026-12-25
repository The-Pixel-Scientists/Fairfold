// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the people tests (migrations 0425 to 0427), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator.

import { randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { LoginRole } from '../../scripts/roles.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asRoleIn,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const by = (member: string): Row => ({ created_by: member, updated_by: member });

export const settingRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  score_words: ['Not shown', 'Shown'],
  ...by(member),
  ...change,
});

export const stageRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic stage ${randomUUID().slice(0, 8)}`,
  kind: 'sift',
  position: 0,
  ...by(member),
  ...change,
});

export const listItemRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  list: 'document',
  name: `Synthetic item ${randomUUID().slice(0, 8)}`,
  position: 0,
  ...by(member),
  ...change,
});

export const vacancyRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic project officer',
  summary: 'Run the synthetic project.',
  blind: true,
  scorers_needed: 2,
  score_words: ['Not shown', 'Shown'],
  ...by(member),
  ...change,
});

export interface VacancyParts {
  readonly member: string;
  readonly stage: string;
  readonly item: string;
  readonly vacancy: string;
  readonly panelMember: string;
  readonly criterion: string;
}

/** A member, and one stage, list item and vacancy of theirs with its panel and a criterion. */
export async function addVacancyParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<VacancyParts> {
  const member = await addMember(client, tenant, ['tenant_admin']);
  const vacancy = await insertRow(client, 'people.vacancy', vacancyRow(tenant, member));
  return {
    member,
    vacancy,
    stage: await insertRow(client, 'people.stage', stageRow(tenant, member)),
    item: await insertRow(client, 'people.list_item', listItemRow(tenant, member)),
    panelMember: await insertRow(
      client,
      'people.panel_member',
      panelMemberRow(tenant, { member, vacancy }),
    ),
    criterion: await insertRow(
      client,
      'people.criterion',
      criterionRow(tenant, { member, vacancy }),
    ),
  };
}

type OnVacancy = Pick<VacancyParts, 'member' | 'vacancy'>;

export const panelMemberRow = (tenant: TestTenant, parts: OnVacancy, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  membership_id: parts.member,
  ...by(parts.member),
  ...change,
});

export const criterionRow = (tenant: TestTenant, parts: OnVacancy, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  name: 'Synthetic skill',
  position: 0,
  ...by(parts.member),
  ...change,
});

export const questionRow = (tenant: TestTenant, parts: VacancyParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  criterion_id: parts.criterion,
  words: 'Tell us about a synthetic project.',
  position: 0,
  ...by(parts.member),
  ...change,
});

export const wantedDocumentRow = (
  tenant: TestTenant,
  parts: Pick<VacancyParts, 'member' | 'vacancy' | 'item'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  item_id: parts.item,
  created_by: parts.member,
  ...change,
});

export interface CandidateParts extends VacancyParts {
  readonly person: string;
  readonly candidate: string;
}

export const candidateRow = (
  tenant: TestTenant,
  parts: VacancyParts,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  number: 1,
  person_id: person,
  source: 'portal',
  stage_id: parts.stage,
  ...by(parts.member),
  ...change,
});

/** The same, with someone who has applied. */
export async function addCandidateParts(
  client: pg.ClientBase,
  tenant: TestTenant,
  change: Row = {},
): Promise<CandidateParts> {
  const parts = await addVacancyParts(client, tenant);
  const person = await addPerson(client, tenant);
  return {
    ...parts,
    person,
    candidate: await insertRow(
      client,
      'people.candidate',
      candidateRow(tenant, parts, person, change),
    ),
  };
}

export const moveRow = (tenant: TestTenant, parts: CandidateParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  to_stage_id: parts.stage,
  created_by: parts.member,
  ...change,
});

export const sheetRow = (tenant: TestTenant, parts: CandidateParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  panel_member_id: parts.panelMember,
  step: 'sift',
  ...by(parts.member),
  ...change,
});

export const scoreRow = (
  tenant: TestTenant,
  parts: CandidateParts,
  sheet: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  sheet_id: sheet,
  criterion_id: parts.criterion,
  score: 1,
  ...change,
});

export const slotRow = (tenant: TestTenant, parts: VacancyParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  stage_id: parts.stage,
  starts_at: '2026-11-25T10:00:00Z',
  ends_at: '2026-11-25T10:45:00Z',
  ...by(parts.member),
  ...change,
});

/** What a candidate's own rows need of who they are and what they applied for. */
type OnCandidate = Pick<CandidateParts, 'member' | 'candidate' | 'vacancy' | 'item'>;

export const offerRow = (tenant: TestTenant, parts: OnCandidate, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  ...by(parts.member),
  ...change,
});

export const offerCheckRow = (
  tenant: TestTenant,
  parts: CandidateParts,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  item_id: parts.item,
  ...by(parts.member),
  ...change,
});

export const namedRefereeRow = (tenant: TestTenant, parts: OnCandidate, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  name: 'Synthetic Referee',
  email: 'referee@example.org',
  capacity: 'Synthetic manager',
  ask_first: false,
  created_by: parts.member,
  ...change,
});

export const referenceRow = (tenant: TestTenant, parts: OnCandidate, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  name: 'Synthetic Referee',
  email: 'referee@example.org',
  token_hash: randomBytes(32),
  ...by(parts.member),
  ...change,
});

export const referenceAnswerRow = (
  tenant: TestTenant,
  reference: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  reference_id: reference,
  position: 0,
  question: 'Synthetic question',
  ...change,
});

export const documentRow = (
  tenant: TestTenant,
  parts: OnCandidate,
  file: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  item_id: parts.item,
  file_id: file,
  created_by: parts.member,
  ...change,
});

export const monitoringRow = (tenant: TestTenant, parts: OnCandidate, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  vacancy_id: parts.vacancy,
  candidate_id: parts.candidate,
  questions: ['synthetic_question'],
  answers: JSON.stringify({ synthetic_question: 'synthetic_answer' }),
  privacy_notice_version: '1.0',
  ...change,
});

export const noticeRow = (tenant: TestTenant, parts: CandidateParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  candidate_id: parts.candidate,
  kind: 'received',
  ...change,
});

/** The SQLSTATE of inserting `row` into `table` as `role`, always undone, or ok. */
export function insertOutcome(
  role: LoginRole,
  tenant: TestTenant,
  table: string,
  row: Row,
): Promise<string> {
  return asRoleIn(role, tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });
}
