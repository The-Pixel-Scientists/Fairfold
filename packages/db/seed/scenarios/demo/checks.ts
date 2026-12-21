// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's due diligence checklist (ADR 0051): the checks its
// officer makes before a grant is paid, as version 1 of a checklist for the
// Digital Inclusion Fund, with answers for the applications at panel: one
// complete, one with the insurance date still to come, and one just started.
// Every time is counted from the day the seed runs.

import { randomUUID } from 'node:crypto';

import type { PartWriter } from '../wave1/write.ts';

const DAY = 86_400_000;
const dateFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

type Kind = 'yes_no' | 'date' | 'short_text';

const items: readonly (readonly [
  key: string,
  label: string,
  help: string,
  kind: Kind,
  required: boolean,
])[] = [
  [
    'governing',
    'Governing document seen and signed',
    'Constitution, rules or articles, signed and dated.',
    'yes_no',
    true,
  ],
  [
    'accounts',
    'Year end of the latest accounts',
    'Accounts must be no more than 18 months old.',
    'date',
    true,
  ],
  [
    'bank',
    'Bank account in the organisation’s name, two unrelated signatories',
    '',
    'yes_no',
    true,
  ],
  ['safeguarding', 'Safeguarding policy seen, reviewed in the last two years', '', 'yes_no', true],
  ['lead', 'Safeguarding lead', 'Their role, not their name.', 'short_text', true],
  ['insurance', 'Public liability insurance expires on', '', 'date', true],
  [
    'partners',
    'Partnership agreements in place',
    'Where the project depends on a partner.',
    'yes_no',
    false,
  ],
];

type Answer =
  | { kind: 'yes_no'; value: 'yes' | 'no' | 'not_applicable' }
  | { kind: 'date' | 'short_text'; value: string };

/** Answers by group, keyed as in `items`. */
const answers: Readonly<Record<string, Readonly<Record<string, Answer>>>> = {
  'Brantmoor Digital Den': {
    governing: { kind: 'yes_no', value: 'yes' },
    accounts: { kind: 'date', value: dateFromNow(-250) },
    bank: { kind: 'yes_no', value: 'yes' },
    safeguarding: { kind: 'yes_no', value: 'yes' },
    lead: { kind: 'short_text', value: 'Coordinator' },
    insurance: { kind: 'date', value: dateFromNow(200) },
    partners: { kind: 'yes_no', value: 'yes' },
  },
  'Edderby Colliery Learning Partnership': {
    governing: { kind: 'yes_no', value: 'yes' },
    accounts: { kind: 'date', value: dateFromNow(-160) },
    bank: { kind: 'yes_no', value: 'yes' },
    safeguarding: { kind: 'yes_no', value: 'yes' },
    lead: { kind: 'short_text', value: 'Partnership manager' },
    partners: { kind: 'yes_no', value: 'no' },
  },
  'Hollinsea Sea Cadets': {
    governing: { kind: 'yes_no', value: 'yes' },
    bank: { kind: 'yes_no', value: 'yes' },
  },
};

export async function writeChecks(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const officer = writer.member('due_diligence_officer');
  const { rows: programmes } = await client.query<{ id: string }>(
    "SELECT id FROM grants.programme WHERE title = 'Digital Inclusion Fund'",
  );
  const ids = new Map(items.map(([key]) => [key, randomUUID()]));
  const name = 'Before we pay a grant';
  const checklistId = await insert('assure.checklist', {
    tenant_id: tenantId,
    programme_id: programmes[0]?.id ?? null,
    name,
    created_by: officer,
    updated_by: officer,
  });
  const versionId = await insert('assure.checklist_version', {
    tenant_id: tenantId,
    checklist_id: checklistId,
    version: 1,
    name,
    description:
      'The checks the due diligence officer makes on every award before the first payment.',
    items: JSON.stringify(
      items.map(([key, label, help, kind, required]) => ({
        id: ids.get(key),
        label,
        help,
        kind,
        required,
      })),
    ),
    published_by: officer,
  });
  await client.query('UPDATE assure.checklist SET current_version = 1 WHERE id = $1', [
    checklistId,
  ]);

  const { rows } = await client.query<{ id: string; name: string }>(
    `SELECT a.id, o.name FROM grants.application a
       JOIN party.organisation o ON o.id = a.organisation_id
      WHERE a.status = 'submitted'`,
  );
  const required = items.filter(([, , , , needed]) => needed).map(([key]) => key);
  for (const [group, given] of Object.entries(answers)) {
    const application = rows.find((row) => row.name === group)?.id;
    if (application === undefined)
      throw new Error(`The demo funder has no application from ${group}.`);
    await insert('assure.checklist_response', {
      tenant_id: tenantId,
      application_id: application,
      checklist_id: checklistId,
      checklist_version_id: versionId,
      answers: JSON.stringify(
        Object.fromEntries(Object.entries(given).map(([key, answer]) => [ids.get(key), answer])),
      ),
      saved_by: officer,
      // As a save through the console does: every required item answered finishes the check.
      completed_at: required.every((key) => key in given) ? new Date() : null,
    });
  }
}
