// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Linked documents and historic files (#213) through the whole API against
// the test database, as app_api, with the development SeaweedFS and clamd
// for the uploads: a link held against a grant and checked against the
// funder's hosts, a manifest matched row by row and sent again without
// change, a file stored against its row and downloaded, a wrong file
// refused, and all of it out of another tenant's and a reviewer's reach.

import { randomUUID } from 'node:crypto';

import type {
  DocumentList,
  HistoricImport,
  HistoricRow,
  HistoricRows,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { expectOlderCopyRefused } from './grants-older-copy.ts';
import { answer, type Problem } from './programme-api.ts';
import { events } from './settings-api.ts';

// Each upload scans, writes and records in one request, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi(
    '41488',
    undefined,
    createFileService(loadFileSettings(process.env)),
  );
}, 60_000);

afterAll(async () => {
  await t.close();
});

const pdf = (body = randomUUID()) =>
  Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${body}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  );

/** A submitted application, as staff see it. */
async function aSubmission(): Promise<string> {
  const open = await t.openRound();
  const draft = await t.aDraft(t.ann, open.round.id);
  const filled = await t.saved(t.ann, draft, complete);
  await answer(t.submit(t.ann, filled));
  return draft.id;
}

const documents = (query: string, member = t.managerA) =>
  t.send(member, 'GET', `/console/documents?${query}`);

describe('linked documents', () => {
  it('holds a link against a grant, within the hosts the funder allows, and removes it', async () => {
    const submission = await aSubmission();
    const link = (url: string) =>
      t.send(t.managerA, 'POST', '/console/documents/links', {
        record: { submission },
        url,
        label: 'Signed grant agreement',
      });

    const first = await answer<DocumentList>(link('https://files.example.org/grants/42'));
    expect(first.links).toMatchObject([
      { url: 'https://files.example.org/grants/42', host: 'files.example.org' },
    ]);
    const notHttps = await answer<Problem>(link('http://files.example.org/x'), 400);
    expect(notHttps.errors?.[0]?.field).toBe('url');

    await answer(
      t.send(t.adminA, 'PUT', '/console/document-hosts', {
        hosts: ['Contoso.SharePoint.com'],
      }),
    );
    const elsewhere = await answer<Problem>(link('https://files.example.org/grants/43'), 400);
    expect(elsewhere.detail).toContain('contoso.sharepoint.com');
    const sub = await answer<DocumentList>(link('https://northfield.contoso.sharepoint.com/a'));
    expect(sub.links).toHaveLength(2);
    expect(sub.hosts).toEqual(['contoso.sharepoint.com']);

    const linkId = first.links[0]?.id ?? '';
    expect(
      (await t.send(t.managerA, 'DELETE', `/console/documents/links/${linkId}`)).statusCode,
    ).toBe(204);
    const after = await answer<DocumentList>(documents(`submission=${submission}`));
    expect(after.links.map((item) => item.host)).toEqual(['northfield.contoso.sharepoint.com']);

    const linked = await events(t.tenantA, 'grants.document.linked');
    expect(JSON.stringify(linked)).not.toContain('/grants/42');
    expect(await events(t.tenantA, 'grants.document.unlinked')).toHaveLength(1);

    await answer(t.send(t.adminA, 'PUT', '/console/document-hosts', { hosts: [] }));
  });

  it('refuses a list of hosts written over one changed since, an empty one too (ADR 0089)', async () => {
    const hosts = (...names: string[]) => ({
      hosts: names.map((name) => `${name}.example.org`),
    });
    const url = '/console/document-hosts';
    const changes = [
      [hosts('a', 'b', 'c'), hosts('a')],
      // Taking off the one added first leaves the newest as it was.
      [hosts('b', 'c'), hosts('c')],
      [hosts(), hosts('d')],
      [hosts('e'), hosts()],
    ] as const;
    for (const bodies of changes) {
      await expectOlderCopyRefused(t, { member: t.adminA, url, bodies });
    }

    const many = Array.from({ length: 30 }, (_, index) => `h${String(index)}`);
    await answer(t.send(t.adminA, 'PUT', url, hosts(...many)));
    await answer(t.send(t.adminA, 'PUT', url, hosts(...many.slice(1))));
    const said = await events(t.tenantA, 'grants.document.hosts_set');
    expect(said.at(-1)?.changes).toEqual({
      'grants.document_host.host': { before: hosts('h0').hosts, after: [] },
    });
    await answer(t.send(t.adminA, 'PUT', url, hosts()));
  });

  it("is out of another tenant's reach and refused to a reviewer", async () => {
    const submission = await aSubmission();
    await answer(documents(`submission=${submission}`, t.managerB), 404);
    await answer(
      t.send(t.managerB, 'POST', '/console/documents/links', {
        record: { submission },
        url: 'https://files.example.org/x',
        label: 'Probe',
      }),
      404,
    );
    await answer(
      t.send(t.reviewerA, 'POST', '/console/documents/links', {
        record: { submission },
        url: 'https://files.example.org/x',
        label: 'Probe',
      }),
      403,
    );
  });
});

describe('historic files', () => {
  it('matches a manifest by organisation identifier, stores each file and serves it back', async () => {
    const submission = await aSubmission();
    const organisation = (
      await t.rows<{ organisation_id: string }>(
        'SELECT organisation_id FROM grants.application WHERE id = $1',
        [submission],
      )
    )[0]?.organisation_id;

    const started = await answer<HistoricImport>(
      t.send(t.managerA, 'POST', '/console/historic-imports', {
        title: 'Earlier grants system',
        matchOn: 'organisation',
      }),
      201,
    );
    const rows = {
      rows: [
        {
          row: 1,
          fileName: 'annual-report.pdf',
          reference: organisation,
          label: 'Annual report 2019',
          documentOn: '2019-06-30',
        },
        {
          row: 2,
          fileName: 'other.pdf',
          reference: 'GB-CHC-9999999',
          label: null,
          documentOn: null,
        },
        // An identifier, in any case, as the earlier system wrote it.
        {
          row: 3,
          fileName: 'deed.pdf',
          reference: 'gb-chc-1234567',
          label: null,
          documentOn: null,
        },
      ],
    };
    const path = `/console/historic-imports/${started.id}/rows`;
    const added = await answer<HistoricImport>(t.send(t.managerA, 'POST', path, rows));
    expect(added.counts).toEqual({ unmatched: 1, waiting: 2, stored: 0, refused: 0 });
    // Sent again, as a browser carrying on after a dropped connection would: nothing changes.
    const again = await answer<HistoricImport>(t.send(t.managerA, 'POST', path, rows));
    expect(again.rows).toBe(3);
    expect(again.counts).toEqual(added.counts);

    const listed = await answer<HistoricRows>(t.send(t.managerA, 'GET', `${path}?state=waiting`));
    expect(listed.rows.map((row) => row.row)).toEqual([1, 3]);
    const waiting = listed.rows[0] as HistoricRow;
    expect(waiting.record).toMatchObject({ kind: 'organisation', id: organisation });

    const wrong = await t.upload(
      t.managerA,
      `/console/historic-files/${waiting.id}`,
      'something-else.pdf',
      pdf(),
    );
    expect(wrong.statusCode).toBe(400);

    const bytes = pdf();
    const stored = await answer<HistoricRow>(
      t.upload(t.managerA, `/console/historic-files/${waiting.id}`, 'annual-report.pdf', bytes),
    );
    expect(stored.state).toBe('stored');

    const list = await answer<DocumentList>(documents(`organisation=${organisation}`));
    expect(list.files).toMatchObject([
      { id: waiting.id, fileName: 'annual-report.pdf', documentOn: '2019-06-30' },
    ]);
    const download = await t.send(t.managerA, 'GET', `/console/documents/files/${waiting.id}`);
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(bytes)).toBe(true);

    const second = await t.upload(
      t.managerA,
      `/console/historic-files/${waiting.id}`,
      'annual-report.pdf',
      pdf(),
    );
    expect(second.statusCode).toBe(409);

    await answer(t.send(t.managerB, 'GET', `/console/documents/files/${waiting.id}`), 404);
    await answer(t.send(t.managerB, 'GET', path), 404);
    expect(await events(t.tenantA, 'grants.historic_file.stored')).toHaveLength(1);

    // The manifest put right and sent again: the row that matched no record is
    // read again and now waits for its file. A row that had its record, and the
    // one whose file is stored, stay as they were whatever the file now says.
    const putRight = {
      rows: [
        { ...rows.rows[0], reference: 'GB-CHC-9999999', label: 'Changed' },
        { ...rows.rows[1], reference: 'GB-CHC-1234567', label: 'Deed of 2018' },
        { ...rows.rows[2], reference: 'GB-CHC-9999999' },
      ],
    };
    const corrected = await answer<HistoricImport>(t.send(t.managerA, 'POST', path, putRight));
    expect(corrected.rows).toBe(3);
    expect(corrected.counts).toEqual({ unmatched: 0, waiting: 2, stored: 1, refused: 0 });
    const kept = await t.rows<{
      row_number: number;
      reference: string;
      label: string | null;
      state: string;
      organisation_id: string | null;
    }>(
      `SELECT row_number, reference, label, state, organisation_id
         FROM grants.historic_file WHERE import_id = $1 ORDER BY row_number`,
      [started.id],
    );
    // The organisation the made-up charity number belongs to, as row 3 found it.
    const charity = kept[2]?.organisation_id;
    expect(charity).toEqual(expect.any(String));
    expect(kept).toEqual([
      {
        row_number: 1,
        reference: organisation,
        label: 'Annual report 2019',
        state: 'stored',
        organisation_id: organisation,
      },
      {
        row_number: 2,
        reference: 'GB-CHC-1234567',
        label: 'Deed of 2018',
        state: 'waiting',
        organisation_id: charity,
      },
      {
        row_number: 3,
        reference: 'gb-chc-1234567',
        label: null,
        state: 'waiting',
        organisation_id: charity,
      },
    ]);
    // Its file can now be sent, which it could not be while no record matched.
    const other = await answer<HistoricRows>(t.send(t.managerA, 'GET', `${path}?state=waiting`));
    const otherRow = other.rows.find((row) => row.row === 2) as HistoricRow;
    const otherStored = await answer<HistoricRow>(
      t.upload(t.managerA, `/console/historic-files/${otherRow.id}`, 'other.pdf', pdf()),
    );
    expect(otherStored.state).toBe('stored');
  });

  it('reads an unmatched row again once the grant it names is loaded', async () => {
    const submission = await aSubmission();
    const started = await answer<HistoricImport>(
      t.send(t.managerA, 'POST', '/console/historic-imports', {
        title: 'Award letters',
        matchOn: 'application',
      }),
      201,
    );
    const path = `/console/historic-imports/${started.id}/rows`;
    const rows = {
      rows: [{ row: 7, fileName: 'award.pdf', reference: 'OLD-7', label: null, documentOn: null }],
    };
    const first = await answer<HistoricImport>(t.send(t.managerA, 'POST', path, rows));
    expect(first.counts).toEqual({ unmatched: 1, waiting: 0, stored: 0, refused: 0 });

    // The grant arrives afterwards (as a history import would load it), and the
    // same manifest is sent again.
    await t.rows(`UPDATE grants.application SET external_reference = 'OLD-7' WHERE id = $1`, [
      submission,
    ]);
    const second = await answer<HistoricImport>(t.send(t.managerA, 'POST', path, rows));
    expect(second.rows).toBe(1);
    expect(second.counts).toEqual({ unmatched: 0, waiting: 1, stored: 0, refused: 0 });
    const listed = await answer<HistoricRows>(t.send(t.managerA, 'GET', `${path}?state=waiting`));
    expect(listed.rows[0]?.record).toMatchObject({ kind: 'application', id: submission });
  });
});
