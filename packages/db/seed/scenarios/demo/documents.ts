// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One import of files from the demo funder's old grants system (#213, #244),
// so Documents shows an import part-way through rather than none. The
// administrator loaded a manifest for the Neighbourhood Fund's first round
// five days before seeding: most of its rows are matched to an application
// by the old system's reference and wait for their file, one file was
// refused as a type Fairfold does not keep, and one row names a reference
// that matches nothing. No file is stored, so the demo needs no objects in
// storage; a visitor can upload one against a waiting row.
//
// The first round's applications get the old system's references, as
// staff bringing records over would give them (archive.ts writes the round).

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

/** What each matched row holds, in manifest order: file name ending, label, and its date's offset in days from submission. */
const files: readonly (readonly [ending: string, label: string, days: number])[] = [
  ['application.pdf', 'Application form', 0],
  ['budget.pdf', 'Budget', 0],
  ['grant-agreement.pdf', 'Signed grant agreement', 70],
  ['end-of-grant-report.pdf', 'End of grant report', 430],
  ['application.pdf', 'Application form', 0],
  ['budget-workings.xlsm', 'Budget workings', 0],
];

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export async function writeDocumentImport(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const admin = writer.member('tenant_admin');
  // The first three grants the funder made from the Neighbourhood Fund, so
  // the first one's files can run from application to end of grant report.
  const { rows } = await client.query<{ id: string; submitted_at: Date }>(
    `SELECT a.id, a.submitted_at
       FROM grants.application a
       JOIN grants.round r ON r.id = a.round_id
       JOIN grants.programme p ON p.id = r.programme_id
       LEFT JOIN grants.decision d ON d.application_id = a.id AND d.outcome = 'accepted'
      WHERE p.title = 'Neighbourhood Fund' AND a.submitted_at IS NOT NULL
      ORDER BY d.id IS NULL, a.submitted_at, a.id
      LIMIT 3`,
  );
  if (rows.length < 3) return;
  const references = rows.map(
    (row, index) =>
      `NF-${String(row.submitted_at.getUTCFullYear())}-${String(147 + index * 31).padStart(4, '0')}`,
  );
  for (const [index, row] of rows.entries()) {
    await client.query('UPDATE grants.application SET external_reference = $2 WHERE id = $1', [
      row.id,
      references[index],
    ]);
  }

  const loaded = new Date(Date.now() - 5 * DAY);
  await backdated(
    client,
    [
      ['grants.historic_import', 'set_created_at'],
      ['grants.historic_file', 'set_created_at'],
    ],
    async () => {
      const importId = await insert('grants.historic_import', {
        tenant_id: tenantId,
        title: 'Neighbourhood Fund files from the old grants system',
        match_on: 'application',
        created_by: admin,
        created_at: loaded,
      });
      // Four files for the first application, two for the second; the third
      // application's own row names a reference the old system mistyped.
      const owners = [0, 0, 0, 0, 1, 1];
      for (const [index, [ending, label, days]] of files.entries()) {
        const owner = owners[index] ?? 0;
        const application = rows[owner];
        const reference = references[owner];
        if (application === undefined || reference === undefined) continue;
        const refused = ending.endsWith('.xlsm');
        await insert('grants.historic_file', {
          tenant_id: tenantId,
          import_id: importId,
          row_number: index + 1,
          file_name: `${reference}-${ending}`,
          reference,
          label,
          document_on: isoDay(new Date(application.submitted_at.getTime() + days * DAY)),
          application_id: application.id,
          state: refused ? 'refused' : 'waiting',
          refusal: refused ? 'type_not_allowed' : null,
          created_at: loaded,
        });
      }
      const third = rows[2];
      const mistyped = references[2]?.replace(/\d$/, (digit) => String((Number(digit) + 1) % 10));
      if (third !== undefined && mistyped !== undefined) {
        await insert('grants.historic_file', {
          tenant_id: tenantId,
          import_id: importId,
          row_number: files.length + 1,
          file_name: `${mistyped}-application.pdf`,
          reference: mistyped,
          label: 'Application form',
          document_on: isoDay(third.submitted_at),
          state: 'unmatched',
          created_at: loaded,
        });
      }
    },
  );
}
