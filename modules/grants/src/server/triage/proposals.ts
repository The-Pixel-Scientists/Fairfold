// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a person reads an owner or a set of labels an agent proposes for an
// application (ADR 0082). owners.ts and labels.ts make the change. Triage
// data says who is looking at an application and how staff sort it: nothing
// here touches a status, a stage, a score or a decision.

import type { Proposable } from '@pixel-scientists/domain/api';
import { LANGUAGE } from '@pixel-scientists/domain/platform';

import type { LabelChangeInput, OwnerInput } from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { grantLabels } from '../award/grantee.ts';
import type { Tx } from '../programme/tables.ts';
import { submissionsDb } from '../submissions/tables.ts';
import type { TriageContext, TriageDependencies } from './context.ts';
import { lockSubmissions } from './submissions.ts';
import { triageDb } from './tables.ts';

type Submission = { readonly submissionId: string };

export function triageProposals(deps: Pick<TriageDependencies, 'notFound'>) {
  async function record(tx: Tx, submissionId: string) {
    await lockSubmissions(tx, deps, [submissionId]);
    const found = await submissionsDb(tx)
      .selectFrom('grants.application as a')
      .select((eb) =>
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('applicant_id'),
      )
      .where('a.id', '=', submissionId)
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    const labels = await grantLabels(tx, [submissionId]);
    return {
      id: submissionId,
      label: labels.get(submissionId) ?? 'An application',
      path: `/submissions/${submissionId}`,
      partyId: found.applicant_id,
    };
  }

  const owner: Proposable<Tx, TriageContext, Submission, OwnerInput, OwnerInput> = {
    async read({ tx, params: { submissionId } }) {
      const about = await record(tx, submissionId);
      const row = await triageDb(tx)
        .selectFrom('grants.application_owner')
        .select('membership_id')
        .where('application_id', '=', submissionId)
        .executeTakeFirst();
      return { record: about, now: { ownerId: row?.membership_id ?? null } };
    },
    async words({ tx, values }) {
      const id = values['ownerId'];
      if (typeof id !== 'string') return { ownerId: null };
      return { ownerId: (await namesOf(tx, [id])).get(id) ?? 'A member with no name on record' };
    },
  };

  const sorted = (ids: Iterable<string>): string[] => [...new Set(ids)].sort();
  const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

  const labels: Proposable<Tx, TriageContext, Submission, LabelChangeInput, LabelChangeInput> = {
    async read({ tx, params: { submissionId } }) {
      const about = await record(tx, submissionId);
      const rows = await triageDb(tx)
        .selectFrom('grants.application_label')
        .select('label_id')
        .where('application_id', '=', submissionId)
        .execute();
      return { record: about, now: { labels: sorted(rows.map((row) => row.label_id)) } };
    },
    becomes(now, { add = [], remove = [] }) {
      const on = listOf(now['labels']).filter((id) => !remove.includes(id));
      return { labels: sorted([...on, ...add]) };
    },
    body: (_now, change) => change,
    async words({ tx, values }) {
      const ids = listOf(values['labels']);
      if (ids.length === 0) return { labels: null };
      const rows = await triageDb(tx)
        .selectFrom('grants.label')
        .select(['id', 'name'])
        .where('id', 'in', ids)
        .execute();
      const names = rows.map((row) => row.name).sort((a, b) => a.localeCompare(b, LANGUAGE));
      return { labels: names.length === 0 ? 'Labels that no longer exist' : names.join(', ') };
    },
  };

  return { owner, labels };
}
