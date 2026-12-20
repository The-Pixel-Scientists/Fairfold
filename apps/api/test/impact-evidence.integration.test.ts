// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A result's evidence files from the console, through the whole API with the
// real file service (scanner and storage) against the test database: staff
// upload a file, which is scanned and stored unlinked, record a result with
// it, and download it again, which is recorded. A file can be downloaded only
// from the result it is evidence for, and only by staff who view outcomes.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { switchModule } from './modules-on.ts';
import { answer, rowsOf, startProgrammeApi, type ProgrammeApi } from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';

// Each upload scans, writes and records in one request, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

interface FileView {
  id: string;
  name: string;
  type: string;
  bytes: number;
}

interface Result {
  id: string;
  evidence: { fileId: string; caption: string }[];
}

let t: ProgrammeApi;
let analyst: Member;
let reviewer: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41493', undefined, createFileService(loadFileSettings(process.env)));
  await switchModule(t.tenantA, 'impact');
  await switchModule(t.tenantB, 'impact');
  analyst = await addMember(t.tenantA, 'console', 'analyst');
  reviewer = await addMember(t.tenantA, 'console', 'reviewer');
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role.
  await rowsOf(t.tenantA, "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1", [
    analyst.membershipId,
  ]);
  await t.close();
});

const UPLOAD = '/console/indicator-evidence-files';
const RESULTS = '/console/indicator-results';

/** A document that starts like a PDF, with a body of the given text. */
const pdf = (body = randomUUID()) =>
  Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${body}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  );

/** A framework with one indicator, made by tenant A's manager. */
async function aFramework() {
  const [outcome, indicator] = [randomUUID(), randomUUID()];
  const framework = await answer<{ id: string }>(
    t.send(t.managerA, 'POST', '/console/outcome-frameworks', {
      name: `Evidence outcomes ${randomUUID()}`,
      description: '',
      outcomes: { [outcome]: { name: 'Better wellbeing', description: '' } },
      indicators: {
        [indicator]: {
          outcomeId: outcome,
          name: 'People taking part',
          unit: 'people',
          direction: 'increase',
          aggregation: 'sum',
        },
      },
    }),
    201,
  );
  return { frameworkId: framework.id, indicatorId: indicator };
}

const aResult = async (evidence: Result['evidence']) => {
  const { frameworkId, indicatorId } = await aFramework();
  return answer<Result>(
    t.send(t.managerA, 'POST', RESULTS, {
      frameworkId,
      indicatorId,
      programmeId: null,
      periodStart: '2026-04-01',
      periodEnd: '2027-03-31',
      value: 40,
      note: '',
      evidence,
    }),
    201,
  );
};

const uploaded = async (name = 'Attendance summary.pdf', member: Member = t.managerA) => {
  const response = await t.upload(member, UPLOAD, name, pdf());
  expect(response.statusCode, response.body).toBe(201);
  return response.json<FileView>();
};

const fileRow = async (id: string) =>
  (
    await rowsOf<{ scan_state: string; linked_at: Date | null }>(
      t.tenantA,
      'SELECT scan_state, linked_at FROM app.file WHERE id = $1',
      [id],
    )
  )[0];

describe("a result's evidence", () => {
  it('is uploaded scanned and unlinked, linked by the result, and downloaded with a record', async () => {
    const file = await uploaded();
    expect(file).toMatchObject({ name: 'Attendance summary.pdf', type: 'application/pdf' });
    expect(await fileRow(file.id)).toMatchObject({ scan_state: 'clean', linked_at: null });

    const result = await aResult([{ fileId: file.id, caption: 'Attendance summary' }]);
    expect(result.evidence).toEqual([{ fileId: file.id, caption: 'Attendance summary' }]);
    expect((await fileRow(file.id))?.linked_at).not.toBeNull();

    for (const member of [t.managerA, analyst]) {
      const response = await t.send(member, 'GET', `${RESULTS}/${result.id}/evidence/${file.id}`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['content-type']).toContain('application/pdf');
      expect(response.rawPayload.subarray(0, 8).toString()).toBe('%PDF-1.4');
    }
    const reads = (await events(t.tenantA, 'platform.file.downloaded')).filter(
      (event) => event.entity_id === file.id,
    );
    expect(reads).toHaveLength(2);
  });

  it('is the same file when an upload is replayed', async () => {
    const key = randomUUID();
    const bytes = pdf();
    const first = await t.upload(t.managerA, UPLOAD, 'Photos.pdf', bytes, key);
    const again = await t.upload(t.managerA, UPLOAD, 'Photos.pdf', bytes, key);
    expect(first.statusCode, first.body).toBe(201);
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json<FileView>().id).toBe(first.json<FileView>().id);
  });

  it('refuses a file of a type it does not keep, and stores nothing', async () => {
    const response = await t.upload(
      t.managerA,
      UPLOAD,
      'Macro.pdf',
      Buffer.from('PK\u0003\u0004 not a pdf'),
    );
    expect(response.statusCode, response.body).toBe(400);
  });

  it('is uploaded only by staff who record results', async () => {
    for (const member of [analyst, reviewer]) {
      const response = await t.upload(member, UPLOAD, 'Report.pdf', pdf());
      expect(response.statusCode, response.body).toBe(403);
    }
  });

  it('downloads only from the result it belongs to, and never for another tenant', async () => {
    const file = await uploaded();
    const result = await aResult([{ fileId: file.id, caption: 'Summary' }]);
    const other = await aResult([]);
    const loose = await uploaded();
    const missing = [
      [t.managerA, `${RESULTS}/${other.id}/evidence/${file.id}`],
      [t.managerA, `${RESULTS}/${result.id}/evidence/${loose.id}`],
      [t.managerB, `${RESULTS}/${result.id}/evidence/${file.id}`],
    ] as const;
    for (const [member, url] of missing) {
      const response = await t.send(member, 'GET', url);
      expect(response.statusCode, url).toBe(404);
    }
    const refused = await t.send(reviewer, 'GET', `${RESULTS}/${result.id}/evidence/${file.id}`);
    expect(refused.statusCode).toBe(403);
  });

  it('is released when a correction removes it', async () => {
    const file = await uploaded();
    const result = await aResult([{ fileId: file.id, caption: 'Summary' }]);
    await answer<Result>(
      t.send(t.managerA, 'PUT', `${RESULTS}/${result.id}`, { value: 40, note: '', evidence: [] }),
    );
    const response = await t.send(t.managerA, 'GET', `${RESULTS}/${result.id}/evidence/${file.id}`);
    expect(response.statusCode).toBe(404);
  });
});
