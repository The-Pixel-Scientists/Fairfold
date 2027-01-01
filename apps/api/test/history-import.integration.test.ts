// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants history from another system (#215) through the whole API against
// the test database, as app_api: a file of applications checked (every
// problem kept by row, nothing loaded), then loaded as submitted and
// withdrawn applications on a legacy form version with their decisions
// released on the file's days; the same page loaded again changing nothing;
// a payments file loaded against the loaded applications; the form editor
// never offered the legacy version; and all of it out of another tenant's,
// a programme manager's and an applicant's reach.

import { randomUUID } from 'node:crypto';

import type {
  HistoryImport,
  HistoryPageResult,
  HistoryPayments,
  HistoryRows,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { earlierWordsOf, expectOlderCopyRefused } from './grants-older-copy.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, events } from './settings-api.ts';

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi('41491');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const headings = {
  reference: 'Application ID',
  round: 'Funding round',
  organisationName: 'Organisation',
  submittedOn: 'Received',
  outcome: 'Status',
  awarded: 'Amount awarded',
  decidedOn: 'Decision date',
  summary: 'Project summary',
};

const mappingFor = (roundId: string | null) => ({
  kind: 'applications',
  columns: {
    reference: headings.reference,
    round: roundId === null ? headings.round : null,
    organisation: null,
    organisationName: headings.organisationName,
    contactEmail: null,
    submittedOn: headings.submittedOn,
    outcome: headings.outcome,
    awarded: headings.awarded,
    decidedOn: headings.decidedOn,
    answers: [headings.summary],
  },
  roundId,
  outcomes: [
    { value: 'Approved', outcome: 'accepted' },
    { value: 'Rejected', outcome: 'declined' },
    { value: 'Reserve', outcome: 'waitlisted' },
    { value: 'Withdrawn', outcome: 'withdrawn' },
  ],
  dates: 'day_first',
});

const columns = Object.keys(headings) as (keyof typeof headings)[];

const row = (number: number, cells: Partial<Record<keyof typeof headings, string>>) => ({
  row: number,
  cells: columns.map((key) => cells[key] ?? ''),
});

/** A page of rows, as the console sends it. */
const pageOf = (...rows: (ReturnType<typeof row> & { line?: number })[]) => ({
  headings: columns.map((key) => headings[key]),
  rows,
});

/** A programme with a round, and organisations of applicants in the CRM. */
async function history() {
  const open = await t.openRound();
  const tag = randomUUID().slice(0, 8);
  const names = ['Ashby', 'Brook', 'Cotton', 'Dale'].map((name) => `${name} Trust ${tag}`);
  for (const name of names) {
    await t.organisationOf(await addMember(t.tenantA, 'portal', 'applicant'), name);
  }
  return { ...open, names, tag };
}

const start = (programmeId: string, mapping: object, rowCount = 10, member = t.adminA) =>
  t.send(member, 'POST', '/console/history-imports', {
    title: 'Applications 2015 to 2020',
    programmeId,
    mapping,
    rowCount,
  });

describe('grants history: applications', () => {
  it('checks a page, keeping every problem by row and loading nothing', async () => {
    const h = await history();
    const started = await answer<HistoryImport>(start(h.programmeId, mappingFor(null)), 201);
    expect(started.counts).toEqual({
      unchecked: 10,
      ready: 0,
      decisions: 0,
      problem: 0,
      loaded: 0,
      known: 0,
    });

    const ref = (n: number) => `OLD-${h.tag}-${String(n)}`;
    const title = h.round.title;
    const checked = await answer<HistoryPageResult>(
      t.send(
        t.adminA,
        'POST',
        `/console/history-imports/${started.id}/check`,
        pageOf(
          row(1, {
            reference: ref(1),
            round: title,
            organisationName: h.names[0],
            submittedOn: '03/04/2019',
            outcome: 'Approved',
            awarded: '£12,500',
            decidedOn: '2019-06-01',
            summary: 'A new roof for the hall.',
          }),
          row(2, {
            reference: ref(2),
            round: 'Nowhere',
            organisationName: 'Nobody',
            submittedOn: '31/02/2019',
          }),
          row(3, {
            reference: ref(1),
            round: title,
            organisationName: h.names[1],
            submittedOn: '2019-04-03',
            outcome: 'Maybe',
          }),
          row(4, {
            reference: ref(4),
            round: title,
            organisationName: h.names[1],
            submittedOn: '2019-04-03',
            outcome: 'Approved',
          }),
        ),
      ),
    );
    expect(checked.rows.map((item) => [item.row, item.state, item.problems])).toEqual([
      [1, 'ready', []],
      [
        2,
        'problem',
        [
          { field: 'round', code: 'unknown' },
          { field: 'organisation', code: 'unknown' },
          { field: 'submittedOn', code: 'invalid' },
        ],
      ],
      [
        3,
        'problem',
        [
          { field: 'reference', code: 'repeated' },
          { field: 'outcome', code: 'unmatched_value' },
        ],
      ],
      [4, 'problem', [{ field: 'awarded', code: 'missing' }]],
    ]);
    expect(checked.import.counts).toEqual({
      unchecked: 6,
      ready: 1,
      decisions: 0,
      problem: 3,
      loaded: 0,
      known: 0,
    });
    const loaded = await t.rows<{ count: string }>(
      'SELECT count(*) FROM grants.application WHERE external_reference = $1',
      [ref(1)],
    );
    expect(loaded[0]?.count).toBe('0');
    const audit = JSON.stringify(await events(t.tenantA, 'grants.history_import.checked'));
    expect(audit).not.toContain(h.names[0]);
  });

  it('keeps the row of the spreadsheet each row is on, and takes a page that names none', async () => {
    const h = await history();
    const started = await answer<HistoryImport>(start(h.programmeId, mappingFor(null)), 201);
    const ref = (n: number) => `LINE-${h.tag}-${String(n)}`;
    const good = (n: number) => ({
      reference: ref(n),
      round: h.round.title,
      organisationName: h.names[n - 1],
      submittedOn: '03/04/2019',
      outcome: 'Rejected',
    });
    const path = `/console/history-imports/${started.id}`;
    const lines = (result: { rows: readonly { row: number; line: number | null }[] }) =>
      result.rows.map((item) => [item.row, item.line]);

    // Row 2 has two blank rows above it in the file; row 3 comes from a browser
    // on an earlier release, which says no line.
    const first = await answer<HistoryPageResult>(
      t.send(
        t.adminA,
        'POST',
        `${path}/check`,
        pageOf({ ...row(1, good(1)), line: 2 }, { ...row(2, good(2)), line: 5 }, row(3, good(3))),
      ),
    );
    expect(lines(first)).toEqual([
      [1, 2],
      [2, 5],
      [3, null],
    ]);

    // Checked again: a row sent without its line keeps the one it had, and a
    // row sent with one takes it.
    const second = await answer<HistoryPageResult>(
      t.send(
        t.adminA,
        'POST',
        `${path}/check`,
        pageOf(row(2, good(2)), { ...row(3, good(3)), line: 9 }),
      ),
    );
    expect(lines(second)).toEqual([
      [2, 5],
      [3, 9],
    ]);

    // Loaded from a file with one more blank row above it, the row is kept on
    // the row that file shows. Once loaded it never changes.
    const loaded = await answer<HistoryPageResult>(
      t.send(t.adminA, 'POST', `${path}/load`, pageOf({ ...row(1, good(1)), line: 3 })),
    );
    expect(loaded.rows.map((item) => [item.row, item.line, item.state])).toEqual([
      [1, 3, 'loaded'],
    ]);
    const after = await answer<HistoryPageResult>(
      t.send(t.adminA, 'POST', `${path}/check`, pageOf({ ...row(1, good(1)), line: 7 })),
    );
    expect(lines(after)).toEqual([[1, 3]]);

    // The page opened later, without the file, reads each row with its line.
    const listed = await answer<HistoryPageResult>(t.send(t.adminA, 'GET', `${path}/rows`));
    expect(lines(listed)).toEqual([
      [1, 3],
      [2, 5],
      [3, 9],
    ]);

    // The headings are row 1, so no row of history is on it.
    const refused = await t.send(
      t.adminA,
      'POST',
      `${path}/check`,
      pageOf({ ...row(1, good(1)), line: 1 }),
    );
    expect(refused.statusCode).toBe(400);
  });

  it('loads applications on a legacy form with released decisions, once', async () => {
    const h = await history();
    const started = await answer<HistoryImport>(
      start(h.programmeId, mappingFor(h.round.id), 5),
      201,
    );
    const ref = (n: number) => `LOAD-${h.tag}-${String(n)}`;
    const page = pageOf(
      row(1, {
        reference: ref(1),
        organisationName: h.names[0],
        submittedOn: '03/04/2019',
        outcome: 'Approved',
        awarded: '12,500.50',
        decidedOn: '01/06/2019',
        summary: 'A new roof for the hall.',
      }),
      row(2, {
        reference: ref(2),
        organisationName: h.names[1],
        submittedOn: '2019-04-05',
        outcome: 'Rejected',
      }),
      row(3, {
        reference: ref(3),
        organisationName: h.names[2],
        submittedOn: '2019-04-06',
        outcome: 'Withdrawn',
        decidedOn: '2019-04-20',
      }),
      row(4, { reference: ref(4), organisationName: h.names[3], submittedOn: '2019-04-07' }),
      row(5, { reference: ref(5), organisationName: 'Unknown Society', submittedOn: '2019-04-07' }),
    );
    const path = `/console/history-imports/${started.id}/load`;
    const first = await answer<HistoryPageResult>(t.send(t.adminA, 'POST', path, page));
    expect(first.rows.map((item) => item.state)).toEqual([
      'loaded',
      'loaded',
      'loaded',
      'loaded',
      'problem',
    ]);
    expect(first.rows[0]?.application?.name).toBe(h.names[0]);
    expect(first.import.counts).toEqual({
      unchecked: 0,
      ready: 0,
      decisions: 0,
      problem: 1,
      loaded: 4,
      known: 0,
    });

    const apps = await t.rows<{
      external_reference: string;
      status: string;
      submission_route: string;
      submitted_at: Date;
      withdrawn_at: Date | null;
      form_status: string;
      outcome: string | null;
      amount_minor: string | null;
      released_at: Date | null;
      recorded_at: Date | null;
    }>(
      `SELECT a.external_reference, a.status, a.submission_route, a.submitted_at, a.withdrawn_at,
              f.status AS form_status, d.outcome, d.amount_minor, d.released_at, d.recorded_at
         FROM grants.application a
         JOIN grants.form_version f ON f.id = a.form_version_id
         LEFT JOIN grants.decision d ON d.application_id = a.id
        WHERE a.external_reference LIKE $1 ORDER BY a.external_reference`,
      [`LOAD-${h.tag}-%`],
    );
    expect(apps.map((app) => [app.external_reference, app.status, app.outcome])).toEqual([
      [ref(1), 'submitted', 'accepted'],
      [ref(2), 'submitted', 'declined'],
      [ref(3), 'withdrawn', null],
      [ref(4), 'submitted', null],
    ]);
    expect(new Set(apps.map((app) => app.submission_route))).toEqual(new Set(['imported']));
    expect(new Set(apps.map((app) => app.form_status))).toEqual(new Set(['legacy']));
    expect(apps[0]?.amount_minor).toBe('1250050');
    expect(apps[0]?.submitted_at.toISOString()).toBe('2019-04-03T11:00:00.000Z');
    expect(apps[0]?.released_at?.toISOString()).toBe('2019-06-01T11:00:00.000Z');
    expect(apps[0]?.recorded_at?.toISOString()).toBe('2019-06-01T11:00:00.000Z');
    expect(apps[2]?.withdrawn_at?.toISOString()).toBe('2019-04-20T11:00:00.000Z');

    // Staff read it as any other submission, answers and all.
    const submission = await answer<{
      answers: Record<string, unknown>;
      form: { definition: unknown };
    }>(t.send(t.managerA, 'GET', `/console/submissions/${first.rows[0]?.application?.id ?? ''}`));
    expect(submission.answers).toMatchObject({ f_h1: 'A new roof for the hall.' });
    expect(JSON.stringify(submission.form.definition)).toContain(headings.summary);

    // The page again: nothing new, and the problem row stays a problem.
    const again = await answer<HistoryPageResult>(t.send(t.adminA, 'POST', path, page));
    expect(again.import.counts).toEqual(first.import.counts);
    const count = await t.rows<{ count: string }>(
      'SELECT count(*) FROM grants.application WHERE external_reference LIKE $1',
      [`LOAD-${h.tag}-%`],
    );
    expect(count[0]?.count).toBe('4');

    // A page whose every row is loaded already, as when a load is carried on
    // from the start of the file: checked or loaded again, it changes nothing.
    const loadedOnly = pageOf(
      row(1, {
        reference: ref(1),
        organisationName: h.names[0],
        submittedOn: '03/04/2019',
        outcome: 'Approved',
        awarded: '12,500.50',
        decidedOn: '01/06/2019',
        summary: 'A new roof for the hall.',
      }),
    );
    for (const run of ['check', 'load']) {
      const carried = await answer<HistoryPageResult>(
        t.send(t.adminA, 'POST', `/console/history-imports/${started.id}/${run}`, loadedOnly),
      );
      expect(carried.rows.map((item) => item.state)).toEqual(['loaded']);
      expect(carried.import.counts).toEqual(first.import.counts);
    }

    const problems = await answer<HistoryRows>(
      t.send(t.adminA, 'GET', `/console/history-imports/${started.id}/rows?state=problem`),
    );
    expect(problems.rows.map((item) => item.row)).toEqual([5]);

    // The form editor never offers the legacy version, and a new draft follows it.
    const versions = await answer<{ versions: { status: string; version: number }[] }>(
      t.send(t.managerA, 'GET', `/console/rounds/${h.round.id}/form-versions`),
    );
    expect(versions.versions.map((version) => version.status)).toEqual(['published']);
    const draft = await answer<{ version: number }>(
      t.send(t.managerA, 'POST', `/console/rounds/${h.round.id}/form-versions`),
      201,
    );
    expect(draft.version).toBe(3);

    // A payments file against them.
    const payments = await answer<HistoryImport>(
      t.send(t.adminA, 'POST', '/console/history-imports', {
        title: 'Payments 2019',
        programmeId: null,
        mapping: {
          kind: 'payments',
          columns: {
            reference: 'Payment',
            application: 'Grant',
            paidOn: 'Paid',
            amount: 'Amount',
            currency: null,
          },
          dates: 'day_first',
        },
        rowCount: 3,
      }),
      201,
    );
    const paid = await answer<HistoryPageResult>(
      t.send(t.adminA, 'POST', `/console/history-imports/${payments.id}/load`, {
        headings: ['Payment', 'Grant', 'Paid', 'Amount'],
        rows: [
          { row: 1, cells: [`PAY-${h.tag}-1`, ref(1), '01/07/2019', '6,250.25'] },
          { row: 2, cells: [`PAY-${h.tag}-2`, ref(1), '01/10/2019', '6250.25'] },
          { row: 3, cells: [`PAY-${h.tag}-3`, 'NOPE-1', '01/10/2019', '10'] },
        ],
      }),
    );
    expect(paid.rows.map((item) => [item.state, item.problems])).toEqual([
      ['loaded', []],
      ['loaded', []],
      ['problem', [{ field: 'application', code: 'unknown' }]],
    ]);
    const listed = await answer<HistoryPayments>(
      t.send(
        t.managerA,
        'GET',
        `/console/submissions/${first.rows[0]?.application?.id ?? ''}/history-payments`,
      ),
    );
    expect(listed.payments.map((item) => [item.paidOn, item.amountMinor, item.currency])).toEqual([
      ['2019-07-01', 625025, 'GBP'],
      ['2019-10-01', 625025, 'GBP'],
    ]);
    expect(await events(t.tenantA, 'grants.history_import.loaded')).not.toHaveLength(0);
  });

  it('knows what an earlier file loaded, adds a later decision and refuses a difference', async () => {
    const h = await history();
    const ref = (n: number) => `AGAIN-${h.tag}-${String(n)}`;
    const begin = () => answer<HistoryImport>(start(h.programmeId, mappingFor(h.round.id), 4), 201);
    const send = (importId: string, step: 'check' | 'load', page: object) =>
      answer<HistoryPageResult>(
        t.send(t.adminA, 'POST', `/console/history-imports/${importId}/${step}`, page),
      );
    const awarded = {
      reference: ref(1),
      organisationName: h.names[0],
      submittedOn: '2019-04-03',
      outcome: 'Approved',
      awarded: '500',
      decidedOn: '2019-06-01',
    };
    const open = { reference: ref(2), organisationName: h.names[1], submittedOn: '2019-04-04' };
    const gone = {
      reference: ref(3),
      organisationName: h.names[2],
      submittedOn: '2019-04-05',
      outcome: 'Withdrawn',
      decidedOn: '2019-04-20',
    };
    const first = await begin();
    await send(first.id, 'load', pageOf(row(1, awarded), row(2, open), row(3, gone)));

    // The next export: the same three, one of them decided since, and a new one.
    const decided = { ...open, outcome: 'Approved', awarded: '750', decidedOn: '2019-07-01' };
    const added = { reference: ref(4), organisationName: h.names[3], submittedOn: '2019-08-01' };
    const second = await begin();
    const page = pageOf(row(1, awarded), row(2, decided), row(3, gone), row(4, added));
    const checked = await send(second.id, 'check', page);
    expect(checked.rows.map((item) => [item.state, item.application?.name ?? null])).toEqual([
      ['known', h.names[0]],
      ['ready', h.names[1]],
      ['known', h.names[2]],
      ['ready', null],
    ]);
    expect(checked.import.counts).toEqual({
      unchecked: 0,
      ready: 2,
      decisions: 1,
      problem: 0,
      loaded: 0,
      known: 2,
    });
    const loaded = await send(second.id, 'load', page);
    expect(loaded.rows.map((item) => item.state)).toEqual(['known', 'loaded', 'known', 'loaded']);
    const apps = await t.rows<{ external_reference: string; amount_minor: string | null }>(
      `SELECT a.external_reference, d.amount_minor FROM grants.application a
         LEFT JOIN grants.decision d ON d.application_id = a.id
        WHERE a.external_reference LIKE $1 ORDER BY a.external_reference`,
      [`AGAIN-${h.tag}-%`],
    );
    expect(apps).toEqual([
      { external_reference: ref(1), amount_minor: '50000' },
      { external_reference: ref(2), amount_minor: '75000' },
      { external_reference: ref(3), amount_minor: null },
      { external_reference: ref(4), amount_minor: null },
    ]);
    expect(JSON.stringify(await events(t.tenantA, 'grants.decision.recorded'))).toContain('75000');

    // A third says something else about them. A file with no outcome says nothing.
    const third = await begin();
    const differing = await send(
      third.id,
      'load',
      pageOf(
        row(1, { ...awarded, awarded: '501', submittedOn: '2019-04-02' }),
        row(2, open),
        row(3, { ...gone, outcome: 'Rejected' }),
      ),
    );
    expect(differing.rows.map((item) => [item.state, item.problems])).toEqual([
      [
        'problem',
        [
          { field: 'submittedOn', code: 'differs' },
          { field: 'awarded', code: 'differs' },
        ],
      ],
      ['known', []],
      ['problem', [{ field: 'outcome', code: 'differs' }]],
    ]);

    const paymentsImport = () =>
      answer<HistoryImport>(
        t.send(t.adminA, 'POST', '/console/history-imports', {
          title: 'Payments',
          programmeId: null,
          mapping: {
            kind: 'payments',
            columns: {
              reference: 'Payment',
              application: 'Grant',
              paidOn: 'Paid',
              amount: 'Amount',
              currency: null,
            },
            dates: 'day_first',
          },
          rowCount: 2,
        }),
        201,
      );
    const paymentsPage = (amount: string) => ({
      headings: ['Payment', 'Grant', 'Paid', 'Amount'],
      rows: [
        { row: 1, cells: [`AP-${h.tag}-1`, ref(1), '01/07/2019', '250'] },
        { row: 2, cells: [`AP-${h.tag}-2`, ref(1), '01/10/2019', amount] },
      ],
    });
    await send((await paymentsImport()).id, 'load', paymentsPage('250'));
    const again = await send((await paymentsImport()).id, 'load', paymentsPage('251'));
    expect(again.rows.map((item) => [item.state, item.problems])).toEqual([
      ['known', []],
      ['problem', [{ field: 'amount', code: 'differs' }]],
    ]);
    expect(again.rows[0]?.application?.name).toBe(h.names[0]);
  });

  it('keeps each day the day it is where the funder is, however far ahead of UTC (#1023)', async () => {
    const h = await history();
    const zoneIs = (zone: string) =>
      asMigratorIn(t.tenantA.id, (client) =>
        client.query('UPDATE app.tenant SET timezone = $1 WHERE id = $2', [zone, t.tenantA.id]),
      );
    await zoneIs('Pacific/Auckland');
    try {
      const reference = `FAR-${h.tag}`;
      const page = pageOf(
        row(1, {
          reference,
          organisationName: h.names[0],
          submittedOn: '2019-01-10',
          outcome: 'Approved',
          awarded: '500',
          decidedOn: '2019-03-31',
        }),
      );
      const send = async () => {
        const { id } = await answer<HistoryImport>(
          start(h.programmeId, mappingFor(h.round.id), 1),
          201,
        );
        return answer<HistoryPageResult>(
          t.send(t.adminA, 'POST', `/console/history-imports/${id}/load`, page),
        );
      };
      expect((await send()).rows[0]?.state).toBe('loaded');
      expect(
        await t.rows(
          `SELECT (a.submitted_at AT TIME ZONE 'Pacific/Auckland')::date::text AS submitted,
                  (d.released_at AT TIME ZONE 'Pacific/Auckland')::date::text AS decided
             FROM grants.application a JOIN grants.decision d ON d.application_id = a.id
            WHERE a.external_reference = $1`,
          [reference],
        ),
      ).toEqual([{ submitted: '2019-01-10', decided: '2019-03-31' }]);
      // The same file again has nothing new to say.
      expect((await send()).rows[0]).toMatchObject({ state: 'known', problems: [] });
    } finally {
      await zoneIs('Europe/London');
    }
  });

  it('refuses a mapping without a round, and a mapping of the wrong kind', async () => {
    const h = await history();
    const noRound = { ...mappingFor(null), columns: { ...mappingFor(null).columns, round: null } };
    await answer<Problem>(start(h.programmeId, noRound), 400);
    const started = await answer<HistoryImport>(start(h.programmeId, mappingFor(h.round.id)), 201);
    await answer<Problem>(
      t.send(t.adminA, 'PUT', `/console/history-imports/${started.id}/mapping`, {
        mapping: {
          kind: 'payments',
          columns: { reference: 'a', application: 'b', paidOn: 'c', amount: 'd', currency: null },
          dates: 'day_first',
        },
        rowCount: 1,
      }),
      409,
    );
  });

  it('refuses a mapping written over one changed since, and keeps what it said (ADR 0089)', async () => {
    const h = await history();
    const mapping = mappingFor(h.round.id);
    const { id } = await answer<HistoryImport>(start(h.programmeId, mapping), 201);
    await expectOlderCopyRefused(t, {
      member: t.adminA,
      url: `/console/history-imports/${id}/mapping`,
      read: `/console/history-imports/${id}`,
      bodies: [
        { mapping: { ...mapping, outcomes: mapping.outcomes.slice(0, 1) }, rowCount: 10 },
        { mapping: { ...mapping, dates: 'month_first', outcomes: [] }, rowCount: 10 },
      ],
    });
    const said = (...outcomes: string[]) =>
      [
        'Reference: Application ID',
        'Organisation name: Organisation',
        'Date submitted: Received',
        'Outcome: Status',
        'Amount awarded: Amount awarded',
        'Date decided: Decision date',
        'Answers: Project summary',
        `Every row in the round: ${h.round.id}`,
        ...outcomes,
        'Dates: day_first',
      ].join('\n');
    expect(await earlierWordsOf(t, id)).toEqual([
      {
        field_id: 'grants.history_import.mapping',
        value: said(
          '"Approved" means: Awarded',
          '"Rejected" means: Declined',
          '"Reserve" means: Waiting list',
          '"Withdrawn" means: Withdrawn',
        ),
      },
      { field_id: 'grants.history_import.mapping', value: said('"Approved" means: Awarded') },
    ]);
  });

  it("is out of another tenant's, a programme manager's and an applicant's reach", async () => {
    const h = await history();
    const started = await answer<HistoryImport>(start(h.programmeId, mappingFor(h.round.id)), 201);
    const adminB = await addMember(t.tenantB, 'console', 'tenant_admin');
    await answer(t.send(adminB, 'GET', `/console/history-imports/${started.id}`), 404);
    await answer(
      t.send(
        adminB,
        'POST',
        `/console/history-imports/${started.id}/check`,
        pageOf(row(1, { reference: 'X-1' })),
      ),
      404,
    );
    const elsewhere = await answer<{
      imports: HistoryImport[];
      programmes: { id: string }[];
    }>(t.send(adminB, 'GET', '/console/history-imports'));
    expect(elsewhere.imports.map((item) => item.id)).not.toContain(started.id);
    expect(elsewhere.programmes.map((item) => item.id)).not.toContain(h.programmeId);
    // The admin who loads history sees where a file can go without managing programmes.
    const here = await answer<{
      programmes: { id: string; rounds: { id: string }[] }[];
    }>(t.send(t.adminA, 'GET', '/console/history-imports'));
    const programme = here.programmes.find((item) => item.id === h.programmeId);
    expect(programme?.rounds.map((item) => item.id)).toContain(h.round.id);
    await answer(start(h.programmeId, mappingFor(h.round.id), 1, adminB), 404);
    await answer(t.send(t.managerA, 'GET', '/console/history-imports'), 403);
    await answer(t.send(t.ann, 'GET', '/console/history-imports'), 403);
  });
});
