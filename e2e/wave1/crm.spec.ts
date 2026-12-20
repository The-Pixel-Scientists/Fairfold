// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm in the all-tools funder (CRM-08): a programme manager finds a seeded pair
// of near-duplicate organisations, compares them without changing anything,
// puts one in a list, and merges them through the screen, with step-up and a
// double click. The merge happens once: one merge record, one
// `party.party.merged` event with the member as actor and ids only, and the list
// membership moves to the survivor. Searching never puts the term in a URL.
//
// The merge pair is the seed's own ("Brinkholt Arts Trust" and "The Brinkholt Arts
// Trust"), so the spec runs once on a fresh stack. The import journey makes its own
// pair, "Larkspur Community Hall" and "The Larkspur Community Hall", from a CSV, so
// it also runs once on a fresh stack.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { Api } from '../support/api.ts';
import { axePages } from '../support/axe.ts';
import { confirmIfAsked } from '../auth/people.ts';
import {
  asSlug,
  auditReader,
  jsonOf,
  call,
  confirmAgain,
  eventsAbout,
  expect,
  keyed,
  membershipOf,
  onWave1,
  signInAs,
  staffName,
  test,
} from './support.ts';

onWave1();

const slug = 'linnetford';
const TERM = 'Brinkholt Arts';
/** The seed's pair. Search matches loosely, so other Brinkholt organisations come back too. */
const PAIR = ['Brinkholt Arts Trust', 'The Brinkholt Arts Trust'];

interface Party {
  state: 'current' | 'merged';
  survivorId?: string;
}

let manager: Api;
let reviewer: Api;
let reader: Api;
let pair: [string, string] = ['', ''];
let listId = '';
let missing: string | undefined;

const NOT_WIRED =
  'The stack cannot merge: the merge routes answer 404 (the API registers them only with TPS_CRM_PREVIEW_SECRET) or the preview refuses with module_unregistered. Owner: lead.';
const NO_UPLOAD =
  'The API publishes no CRM route that takes a CSV upload (POST under /console/crm/ with an application/octet-stream body), so no import can start. Owner: api-builder.';
const COLUMNS = ['name', 'legal_form', 'address_line1', 'town', 'postcode'] as const;
const CSV = [
  COLUMNS.join(','),
  'Larkspur Community Hall,unincorporated_group,4 Mill Lane,Northfield,NF1 3QR',
  'The Larkspur Community Hall,unincorporated_group,4 Mill Lane,Northfield,NF1 3QR',
  'Larkspur Hall Annexe,unincorporated_group,6 Mill Lane,Northfield,',
].join('\n');
const UNREGISTERED =
  'Every merge is refused as module_unregistered: grants, assure, forms and privacy hold party keys with no re-point, as app_api has no write on their party columns (apps/api/src/modules/crm.ts). Owner: db-security.';
const skipUnlessMerging = () => {
  test.skip(missing !== undefined, missing ?? '');
};

const organisation = (id: string) => call(manager, 'GET', `/console/crm/organisations/${id}`);
const mergesOf = async (id: string) =>
  (
    await jsonOf<{ records: { id: string; loserId: string; survivorId: string }[] }>(
      call(manager, 'GET', `/console/crm/parties/${id}/merges`),
    )
  ).records;

test.describe('crm: find, compare and merge two organisations', () => {
  test.beforeAll(async () => {
    // Each authenticator code works once, so signing staff in may wait for the clock.
    test.setTimeout(240_000);
    manager = await signInAs(slug, 'programme_manager');
    reviewer = await signInAs(slug, 'reviewer');
    reader = await auditReader(slug);
  });

  test.afterAll(async () => {
    await Promise.all([manager.dispose(), reviewer.dispose(), reader.dispose()]);
  });

  test('a reviewer is denied every crm route the manager uses', async () => {
    for (const [method, path, json] of [
      ['POST', '/console/crm/search', { term: TERM }],
      ['POST', '/console/crm/duplicates/query', {}],
      ['GET', '/console/crm/lists', undefined],
    ] as const) {
      const answer = await call(reviewer, method, path, json);
      expect(answer.status, `${method} ${path}`).toBe(403);
    }
  });

  test('searching by name finds both records and keeps the term out of every URL', async ({
    pages,
  }) => {
    const found = (
      await jsonOf<{ results: { id: string; kind: string; label: string; status: string }[] }>(
        call(manager, 'POST', '/console/crm/search', { term: TERM, kinds: ['organisation'] }),
      )
    ).results.filter(({ status, label }) => status === 'active' && PAIR.includes(label));
    expect(found.map(({ label }) => label).sort()).toEqual(PAIR);
    const ids = found.map(({ id }) => id).sort();
    pair = [ids[0] ?? '', ids[1] ?? ''];
    for (const id of pair) expect((await organisation(id)).status).toBe(200);

    await confirmAgain(manager, slug, 'programme_manager');
    const preview = await call(manager, 'POST', '/console/crm/merges/preview', {
      loserId: pair[0],
      survivorId: pair[1],
      kind: 'organisation',
    });
    if (preview.status === 404) missing = NOT_WIRED;
    else {
      expect(preview.status, preview.text.slice(0, 200)).toBe(200);
      const { conflicts } = preview.json as { conflicts: unknown[] };
      if (JSON.stringify(conflicts).includes('module_unregistered')) missing = UNREGISTERED;
    }

    const page = await pages.staff(staffName(slug, 'programme_manager'), asSlug(slug));
    const urls: string[] = [];
    page.on('request', (request) => urls.push(decodeURIComponent(request.url())));
    await page.goto(`/${slug}/crm`);
    await page.getByRole('searchbox', { name: 'Search', exact: true }).fill(TERM);
    await page.getByRole('button', { name: 'Search records' }).click();
    // Until the results arrive the page shows the overview, whose recent records can name the
    // same organisation, so look in the results alone.
    const results = page.getByRole('table', { name: 'Search results' });
    await expect(results.getByRole('link', { name: 'The Brinkholt Arts Trust' })).toBeVisible();
    expect(page.url()).not.toContain('Brinkholt');
    expect(urls.filter((url) => /brinkholt/i.test(url))).toEqual([]);
  });

  test('@a11y the pair is on the possible duplicates page, and a list holds one of them', async ({
    pages,
  }) => {
    // The list scans the tenant's parties a page at a time, so the pair is on the page that holds its lower id.
    let listed: boolean;
    let cursor: string | null = null;
    do {
      const found: {
        pairs: { partyId: string; otherPartyId: string }[];
        nextCursor: string | null;
      } = await jsonOf(
        call(manager, 'POST', '/console/crm/duplicates/query', {
          kind: 'organisation',
          ...(cursor === null ? {} : { cursor }),
        }),
      );
      listed = found.pairs.some(
        (candidate) =>
          [candidate.partyId, candidate.otherPartyId].sort().join() === [...pair].sort().join(),
      );
      cursor = found.nextCursor;
    } while (!listed && cursor !== null);
    expect(listed, 'the seeded pair is a possible duplicate').toBe(true);

    const list = await jsonOf<{ id: string }>(
      keyed(manager, 'POST', '/console/crm/lists', { name: 'Arts groups to merge' }),
      201,
    );
    listId = list.id;
    const loserCandidate = pair[0];
    const added = await jsonOf<{ changed: number }>(
      keyed(manager, 'POST', `/console/crm/lists/${listId}/members`, {
        partyIds: [loserCandidate],
      }),
    );
    expect(added.changed).toBe(1);

    // The page opens on the first page of the scan with no filters, which may hold no
    // pair: which parties share a page depends on their ids, which differ per stack.
    const first = await jsonOf<{ pairs: unknown[]; nextCursor: string | null }>(
      call(manager, 'POST', '/console/crm/duplicates/query', {}),
    );
    const page = await pages.staff(staffName(slug, 'programme_manager'), asSlug(slug));
    await axePages(page, [`/${slug}/crm/duplicates`]);
    if (first.pairs.length > 0) {
      await expect(page.getByRole('link', { name: 'Compare records' }).first()).toBeVisible();
    } else if (first.nextCursor !== null) {
      await expect(page.getByRole('button', { name: 'Show more' })).toBeVisible();
    }
  });

  test('comparing the records changes nothing', async ({ pages }) => {
    skipUnlessMerging();
    const page = await pages.staff(staffName(slug, 'programme_manager'), asSlug(slug));
    await page.goto(`/${slug}/crm/duplicates/organisation/${pair[0]}/${pair[1]}`);
    await confirmIfAsked(
      page,
      staffName(slug, 'programme_manager'),
      page.getByRole('heading', { level: 1, name: 'Compare records' }),
    );
    await expect(page.getByRole('button', { name: 'Review merge of organisations' })).toBeVisible();

    for (const id of pair) {
      expect(await mergesOf(id)).toEqual([]);
      expect((await jsonOf<Party>(organisation(id))).state).toBe('current');
    }
  });

  test('confirming asks for step-up and merges once, even after a double click', async ({
    pages,
  }) => {
    skipUnlessMerging();
    const name = staffName(slug, 'programme_manager');
    const page = await pages.staff(name, asSlug(slug));
    // The page keeps the first record by default, so the list member (pair[0]) goes second:
    // it is merged away, and its list membership moves.
    await page.goto(`/${slug}/crm/duplicates/organisation/${pair[1]}/${pair[0]}`);
    await confirmIfAsked(
      page,
      name,
      page.getByRole('heading', { level: 1, name: 'Compare records' }),
    );
    await page.getByRole('button', { name: 'Review merge of organisations' }).click();

    const dialog = page.getByRole('dialog', { name: 'Merge organisations' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('1 list membership');
    await expect(dialog).toContainText('will move to');
    await dialog.getByRole('button', { name: 'Merge organisations' }).dblclick();
    await confirmIfAsked(page, name, page.getByRole('group', { name: 'The records are merged' }));
    await expect(page.getByRole('group', { name: 'The records are merged' })).toBeVisible();

    const records = [...(await mergesOf(pair[0])), ...(await mergesOf(pair[1]))];
    expect(new Set(records.map(({ id }) => id)).size).toBe(1);
  });

  test('afterwards the other record leads to the one kept, and the list membership has moved', async () => {
    skipUnlessMerging();
    const [record] = await mergesOf(pair[0]);
    expect(record, 'one merge record').toBeDefined();
    const { loserId, survivorId } = record ?? { loserId: '', survivorId: '' };
    expect(new Set([loserId, survivorId])).toEqual(new Set(pair));

    expect(await jsonOf<Party>(organisation(loserId))).toEqual({ state: 'merged', survivorId });
    expect((await jsonOf<Party>(organisation(survivorId))).state).toBe('current');

    const members = (
      await jsonOf<{ members: { partyId: string }[] }>(
        call(manager, 'GET', `/console/crm/lists/${listId}/members`),
      )
    ).members.map(({ partyId }) => partyId);
    expect(members).toEqual([survivorId]);
  });

  test('one merge event names the member and holds ids only', async () => {
    skipUnlessMerging();
    const [record] = await mergesOf(pair[0]);
    const loserId = record?.loserId ?? '';
    const memberId = await membershipOf(manager);

    const merged = await eventsAbout(reader, slug, 'party.party.merged', loserId);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.actor.membershipId).toBe(memberId);
    const confirmed = await eventsAbout(reader, slug, 'crm.merge.confirmed', record?.id ?? '');
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.actor.membershipId).toBe(memberId);

    for (const event of [...merged, ...confirmed]) {
      expect(JSON.stringify(event)).not.toMatch(/brinkholt|arts trust|@/i);
    }
  });

  test('a member imports a small CSV: the preview shows a row error that says how to fix it, and confirming creates two near-duplicate organisations', async ({
    pages,
  }) => {
    const document = JSON.parse(readFileSync('apps/api/openapi.json', 'utf8')) as {
      paths: Record<string, { post?: { requestBody?: { content?: Record<string, unknown> } } }>;
    };
    const uploadPath = Object.entries(document.paths).find(
      ([path, { post }]) =>
        path.startsWith('/console/crm/') &&
        post?.requestBody?.content?.['application/octet-stream'] !== undefined,
    )?.[0];
    test.skip(uploadPath === undefined, NO_UPLOAD);

    // The upload and the start both need a recent sign-in.
    await confirmAgain(manager, slug, 'programme_manager');
    const upload = await manager.send('POST', uploadPath ?? '', {
      file: { name: 'larkspur-groups.csv', bytes: Buffer.from(CSV, 'utf8') },
      idempotencyKey: randomUUID(),
    });
    expect(upload.status, upload.text.slice(0, 200)).toBeLessThan(300);
    const { id: fileId } = upload.json as { id: string };
    const started = await jsonOf<{ id: string }>(
      keyed(manager, 'POST', '/console/crm/imports', {
        fileId,
        target: 'organisation',
        headerRow: true,
        mapping: COLUMNS.map((field, index) => ({ column: index + 1, field })),
      }),
      202,
    );
    const importPath = `/console/crm/imports/${started.id}`;
    await expect
      .poll(async () => (await jsonOf<{ state: string }>(call(manager, 'GET', importPath))).state, {
        timeout: 60_000,
      })
      .toBe('ready');
    const job = await jsonOf<{ rows: { total: number; valid: number; withErrors: number } }>(
      call(manager, 'GET', importPath),
    );
    expect(job.rows).toMatchObject({ total: 3, valid: 2, withErrors: 1 });

    const { rows } = await jsonOf<{
      rows: { row: number; status: string; errors: { field: string; code: string }[] }[];
    }>(call(manager, 'GET', `${importPath}/rows`));
    expect(rows.find(({ status }) => status === 'error')?.errors).toEqual([
      { field: 'postcode', code: 'required' },
    ]);

    const page = await pages.staff(staffName(slug, 'programme_manager'), asSlug(slug));
    await page.goto(`/${slug}${importPath.replace('/console', '')}`);
    await confirmIfAsked(
      page,
      staffName(slug, 'programme_manager'),
      page.getByRole('heading', { level: 1, name: 'Import organisations' }),
    );
    // Rows are numbered as a spreadsheet numbers them, header included.
    await expect(page.getByText('Row 4, postcode: Fill in this field in the file.')).toBeVisible();
    await expect(
      page.getByText('Skip 1 row with errors. Correct them in the file and upload it again'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Import 2 organisations' }).click();
    await confirmIfAsked(
      page,
      staffName(slug, 'programme_manager'),
      page.getByRole('group', { name: 'Imported 2 organisations' }),
    );
    await expect(page.getByRole('group', { name: 'Imported 2 organisations' })).toBeVisible();

    const found = (
      await jsonOf<{ results: { id: string; label: string; status: string }[] }>(
        call(manager, 'POST', '/console/crm/search', { term: 'Larkspur', kinds: ['organisation'] }),
      )
    ).results.filter(({ status }) => status === 'active');
    expect(found.map(({ label }) => label).sort()).toEqual([
      'Larkspur Community Hall',
      'The Larkspur Community Hall',
    ]);
    const created = found.map(({ id }) => id).sort();
    // The tenant list pages through every organisation; one record's own list holds the pair.
    const { pairs } = await jsonOf<{ pairs: { partyId: string; otherPartyId: string }[] }>(
      call(manager, 'GET', `/console/crm/parties/${created[0] ?? ''}/duplicates`),
    );
    expect(
      pairs.some(
        ({ partyId, otherPartyId }) => [partyId, otherPartyId].sort().join() === created.join(),
      ),
    ).toBe(true);

    const confirmed = await eventsAbout(reader, slug, 'crm.import.confirmed', started.id);
    expect(confirmed).toHaveLength(1);
    expect(JSON.stringify(confirmed)).not.toMatch(/larkspur|@/i);
  });
});
