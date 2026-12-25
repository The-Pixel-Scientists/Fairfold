// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people schema's entries in the catalogue test (index.ts).

import type { SchemaCatalogue } from './index.ts';

const columns = (verb: string, table: string, names: readonly string[]) =>
  names.map((column) => `${verb} on column ${table}.${column}`);

export const people: SchemaCatalogue = {
  executableBy: [
    // An organisation's open jobs by slug, with no tenant set (ADR 0035, migration 0427).
    ['people.public_vacancies(text)', ['app_api']],
    // Deleting what is held about a candidate whose time is up, or who is erased (ADR 0077).
    ['people.clear_candidate(uuid)', ['app_worker']],
  ],
  definerFunctions: [
    [
      'people.public_vacancies(text)',
      {
        owner: 'owner_people_public_vacancies',
        // Read only, and never why the post is needed, who runs it, who
        // scores, what the panel listens for or anything about a candidate.
        rights: [
          'USAGE on schema app',
          'USAGE on schema people',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status', 'timezone']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'people.vacancy', [
            'tenant_id',
            'id',
            'title',
            'reference',
            'summary',
            'description',
            'place',
            'hours',
            'contract_id',
            'salary_from_minor',
            'salary_to_minor',
            'currency',
            'salary_per',
            'salary_note',
            'posts',
            'closes_at',
            'status',
            'opened_at',
          ]),
          ...columns('SELECT', 'people.criterion', [
            'tenant_id',
            'id',
            'vacancy_id',
            'name',
            'essential',
            'position',
          ]),
          ...columns('SELECT', 'people.wanted_document', ['tenant_id', 'vacancy_id', 'item_id']),
          ...columns('SELECT', 'people.list_item', ['tenant_id', 'id', 'name', 'position']),
          ...columns('SELECT', 'people.setting', ['tenant_id', 'intro']),
        ],
        policies: [
          'app.tenant',
          'app.tenant_module',
          'people.vacancy',
          'people.criterion',
          'people.wanted_document',
          'people.list_item',
          'people.setting',
        ].map((table) => `${table} policy public_vacancies_select`),
      },
    ],
    [
      'people.clear_candidate(uuid)',
      {
        owner: 'owner_people_clear_candidate',
        // It clears and deletes, and never adds a row or reads an answer,
        // a file's name or an equality answer.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema forms',
          'USAGE on schema people',
          'EXECUTE on function app.current_tenant_id()',
          'EXECUTE on function app.release_file(uuid)',
          'EXECUTE on function party.is_erased(uuid,uuid)',
          'EXECUTE on function forms.answers_are_clean(jsonb)',
          'SELECT on people.candidate',
          ...columns('UPDATE', 'people.candidate', [
            'person_id',
            'response_id',
            'message',
            'note',
            'ended_at',
            'cleared_at',
            'created_by',
            'updated_by',
          ]),
          // Which account is the candidate's own.
          ...columns('SELECT', 'app.membership', ['tenant_id', 'id', 'user_id']),
          ...columns('SELECT', 'party.person', ['tenant_id', 'id', 'user_id']),
          ...columns('SELECT', 'people.setting', ['tenant_id', 'keep_months', 'keep_hired_months']),
          ...columns('SELECT', 'people.stage', ['tenant_id', 'id', 'kind']),
          ...['people.monitoring_response', 'people.document', 'people.offer_check'].flatMap(
            (table) => [
              ...columns('SELECT', table, ['tenant_id', 'candidate_id']),
              `DELETE on ${table}`,
            ],
          ),
          ...columns('SELECT', 'people.named_referee', ['tenant_id', 'candidate_id']),
          'DELETE on people.named_referee',
          ...columns('SELECT', 'people.reference', ['tenant_id', 'id', 'candidate_id']),
          'DELETE on people.reference',
          ...columns('SELECT', 'people.reference_answer', ['tenant_id', 'reference_id']),
          'DELETE on people.reference_answer',
          ...columns('SELECT', 'people.slot', [
            'tenant_id',
            'vacancy_id',
            'candidate_id',
            'starts_at',
            'updated_by',
          ]),
          ...columns('UPDATE', 'people.slot', ['candidate_id', 'booked_at', 'updated_by']),
          ...columns('SELECT', 'people.offer', [
            'tenant_id',
            'candidate_id',
            'status',
            'updated_by',
          ]),
          ...columns('UPDATE', 'people.offer', ['terms', 'answer_note', 'status', 'updated_by']),
          ...columns('SELECT', 'people.sheet', [
            'tenant_id',
            'id',
            'candidate_id',
            'submitted_at',
            'comment',
          ]),
          ...columns('UPDATE', 'people.sheet', ['comment']),
          ...columns('SELECT', 'people.score', ['tenant_id', 'sheet_id', 'note']),
          ...columns('UPDATE', 'people.score', ['note']),
          ...columns('SELECT', 'people.stage_move', [
            'tenant_id',
            'candidate_id',
            'note',
            'created_by',
          ]),
          ...columns('UPDATE', 'people.stage_move', ['note', 'created_by']),
          ...columns('SELECT', 'forms.response', ['tenant_id', 'id', 'answers']),
          ...columns('UPDATE', 'forms.response', ['answers']),
          ...columns('SELECT', 'app.file', ['tenant_id', 'id', 'released_at']),
          ...columns('UPDATE', 'app.file', ['released_at']),
        ],
        policies: [],
      },
    ],
  ],
};
