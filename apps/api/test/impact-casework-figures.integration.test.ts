// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Results counted from a casework service's cases, through the whole API
// against the test database, as app_api (ADR 0092): Case Management counts,
// Impact records what it comes to. Every date is counted back from today.

import { randomUUID } from 'node:crypto';

import {
  impactMessages,
  impactRefusals,
  type CaseworkFigures,
  type Result,
  type ResultExport,
  type ResultPage,
} from '@pixel-scientists/impact/contracts';
import { addDays, addMonths } from '@pixel-scientists/domain/platform';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  caseRow,
  childRow,
  clientRow,
  serviceRow,
} from '../../../packages/db/test/cases/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { switchModule } from './modules-on.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const FIGURES = '/console/casework-figures';

let t: ProgrammeApi;
/** Records results, and sees case figures. */
let both: Member;
/** This month, `YYYY-MM`. */
let now: string;

const month = (back: number) => addMonths(`${now}-01`, -back).slice(0, 7);

beforeAll(async () => {
  t = await startProgrammeApi('41173');
  for (const tenant of [t.tenantA, t.tenantB]) {
    await switchModule(tenant, 'impact');
    await switchModule(tenant, 'cases');
  }
  both = await addMember(t.tenantA, 'console', 'programme_manager');
  await rowsOf(
    t.tenantA,
    "UPDATE app.membership SET roles = '{programme_manager,case_manager}' WHERE id = $1",
    [both.membershipId],
  );
  const [day] = await rowsOf<{ today: string }>(
    t.tenantA,
    'SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM app.tenant WHERE id = $1',
    [t.tenantA.id],
  );
  now = (day?.today ?? '').slice(0, 7);
}, 60_000);

afterAll(async () => {
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = both) =>
  t.send(member, method, url, body);

/** A framework that counts households and their average income, for one outcome of two. */
async function aFramework() {
  const [housed, settled, people, sum, score] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  const indicator = (name: string, unit: string) => ({
    outcomeId: housed,
    name,
    unit,
    direction: 'increase',
    aggregation: 'sum',
  });
  const { id } = await answer<{ id: string }>(
    send('POST', '/console/outcome-frameworks', {
      name: `Casework outcomes ${randomUUID()}`,
      description: '',
      outcomes: {
        [housed]: { name: 'A safe home', description: '' },
        [settled]: { name: 'Settled for good', description: '' },
      },
      indicators: {
        [people]: indicator('People housed', 'people'),
        [sum]: indicator('Cases helped', 'count'),
        [score]: indicator('Rent saved', 'money'),
      },
    }),
    201,
  );
  return { id, housed, settled, people, sum, score };
}

type Framework = Awaited<ReturnType<typeof aFramework>>;

interface Ended {
  /** Months back from this one it was referred, opened and closed in. */
  readonly back: number;
  readonly result: 'reached' | 'partly' | 'not_reached';
}

/** A service that closes its cases against the framework, with these. */
async function aService(framework: Framework | null, cases: readonly Ended[]) {
  return asMigratorIn(t.tenantA.id, async (client) => {
    const member = both.membershipId;
    const service = await insertRow(
      client,
      'cases.service',
      serviceRow(t.tenantA, member, {
        name: `Housing advice ${randomUUID()}`,
        framework_id: framework?.id ?? null,
      }),
    );
    for (const { back, result } of cases) {
      const person = await insertRow(client, 'cases.client', clientRow(t.tenantA, member));
      const first = `${month(back)}-02`;
      const last = addDays(`${month(back - 1)}-01`, -1);
      const parts = { member, service, client: person };
      const caseId = await insertRow(
        client,
        'cases.case',
        caseRow(t.tenantA, parts, {
          state: 'closed',
          referred_on: first,
          opened_on: first,
          closed_on: last,
          end_reason: 'complete',
        }),
      );
      for (const [state, day] of [
        ['referred', first],
        ['open', first],
        ['closed', last],
      ] as const) {
        await insertRow(
          client,
          'cases.case_event',
          childRow.event(t.tenantA, { ...parts, caseId }, { to_state: state, happened_on: day }),
        );
      }
      if (framework === null) continue;
      await insertRow(
        client,
        'cases.outcome',
        childRow.outcome(
          t.tenantA,
          { ...parts, caseId },
          { framework_id: framework.id, outcome_id: framework.housed, name: 'A safe home', result },
        ),
      );
    }
    return service;
  });
}

const several = (back: number, result: Ended['result'], count: number): Ended[] =>
  Array.from({ length: count }, () => ({ back, result }));

const body = (serviceId: string, framework: Framework, change: object = {}) => ({
  serviceId,
  indicatorId: framework.people,
  measure: 'reached',
  outcomeId: framework.housed,
  from: month(2),
  to: month(1),
  note: '',
  ...change,
});

const countsIn = ({ counts }: CaseworkFigures) =>
  counts.map(({ measure, outcome, count }) => [measure, outcome, count]);

describe("what a service's cases come to", () => {
  it('counts the months asked for, and keeps back a number from 1 to 4', async () => {
    const framework = await aFramework();
    const service = await aService(framework, [
      ...several(1, 'reached', 4),
      ...several(1, 'not_reached', 1),
      ...several(2, 'reached', 2),
      ...several(2, 'partly', 1),
      ...several(3, 'reached', 6),
    ]);
    const last = await answer<CaseworkFigures>(send('GET', `${FIGURES}?serviceId=${service}`));
    expect(last).toMatchObject({
      framework: { id: framework.id },
      lastMonth: month(1),
      results: [],
      moreResults: 0,
    });
    // Money is never a count of cases, so its indicator is not offered.
    expect(last.indicators.map(({ name, outcome }) => [name, outcome])).toEqual([
      ['People housed', 'A safe home'],
      ['Cases helped', 'A safe home'],
    ]);
    expect(countsIn(last)).toEqual([
      ['referred', null, 5],
      ['opened', null, 5],
      ['closed', null, 5],
      ['reached', 'A safe home', null],
      ['reached_or_partly', 'A safe home', null],
      ['reached', 'Settled for good', 0],
      ['reached_or_partly', 'Settled for good', 0],
    ]);
    const two = await answer<CaseworkFigures>(
      send('GET', `${FIGURES}?serviceId=${service}&from=${month(2)}&to=${month(1)}`),
    );
    expect(countsIn(two).slice(2, 5)).toEqual([
      ['closed', null, 8],
      ['reached', 'A safe home', 6],
      ['reached_or_partly', 'A safe home', 7],
    ]);
  });

  it('records a count once for a month, says where it came from and takes it out as CSV', async () => {
    const framework = await aFramework();
    const service = await aService(framework, [
      ...several(1, 'reached', 3),
      ...several(2, 'reached', 3),
    ]);
    const made = await answer<Result>(
      send('POST', FIGURES, body(service, framework, { note: 'Counted from the cases.' })),
      201,
    );
    expect(made).toMatchObject({
      source: 'casework',
      caseServiceId: service,
      formId: null,
      projectId: null,
      programmeId: null,
      periodStart: `${month(2)}-01`,
      periodEnd: addDays(`${now}-01`, -1),
      value: 6,
      note: 'Counted from the cases.',
    });

    const again = await send(
      'POST',
      FIGURES,
      body(service, framework, { measure: 'closed', outcomeId: null, from: month(1) }),
    );
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toBe(impactRefusals.serviceRecorded);
    // Another indicator may count the same months.
    const other = body(service, framework, {
      indicatorId: framework.sum,
      measure: 'closed',
      outcomeId: null,
    });
    expect((await answer<Result>(send('POST', FIGURES, other), 201)).value).toBe(6);
    const so = await answer<CaseworkFigures>(send('GET', `${FIGURES}?serviceId=${service}`));
    expect(so.results.map(({ indicator, value }) => [indicator, value]).sort()).toEqual([
      ['Cases helped', 6],
      ['People housed', 6],
    ]);

    const [event] = (await events(t.tenantA, 'impact.result.recorded')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.changes['impact.result.case_service_id']).toEqual({ after: service });

    const listed = await answer<ResultPage>(
      send('GET', `/console/indicator-results?frameworkId=${framework.id}`),
    );
    for (const { caseService } of listed.results) expect(caseService).toMatch(/^Housing advice/);
    const file = await answer<ResultExport>(
      send('GET', `/console/indicator-results-export?frameworkId=${framework.id}`),
    );
    expect(file.csv).toMatch(/Housing advice [-0-9a-f]+,.*Cases in one of our services/);

    const correct = (value: number) =>
      send('PUT', `/console/indicator-results/${made.id}`, { value, note: '', evidence: [] });
    const few = await correct(3);
    expect(few.statusCode).toBe(409);
    expect(few.json<Problem>().detail).toBe(impactRefusals.tooFewCases);
    expect((await answer<Result>(correct(7))).value).toBe(7);

    // Removing it lets the same months be recorded again.
    expect((await send('DELETE', `/console/indicator-results/${made.id}`)).statusCode).toBe(204);
    expect((await send('POST', FIGURES, body(service, framework))).statusCode).toBe(201);
  });

  it('refuses few cases, a month that has not finished, one too far back and the wrong indicator or outcome', async () => {
    const framework = await aFramework();
    const service = await aService(framework, several(1, 'reached', 4));
    const few = await send('POST', FIGURES, body(service, framework));
    expect(few.statusCode).toBe(409);
    expect(few.json<Problem>().detail).toBe(impactRefusals.tooFewCases);
    for (const [change, field, message] of [
      [{ to: now }, 'to', impactMessages.monthRange],
      [{ from: month(37) }, 'from', impactMessages.monthRange],
      [{ from: month(1), to: month(2) }, 'to', impactMessages.monthOrder],
      [{ indicatorId: framework.score }, 'indicatorId', impactMessages.countIndicator],
      [{ outcomeId: randomUUID() }, 'outcomeId', impactMessages.outcome],
      [{ outcomeId: null }, 'outcomeId', impactMessages.outcome],
      [{ measure: 'closed' }, 'outcomeId', impactMessages.outcome],
    ] as const) {
      const response = await send('POST', FIGURES, body(service, framework, change));
      expect(response.statusCode, JSON.stringify(change)).toBe(400);
      expect(response.json<Problem>().errors).toEqual([{ field: `body.${field}`, message }]);
    }
    const early = await send('GET', `${FIGURES}?serviceId=${service}&from=${month(37)}`);
    expect(early.json<Problem>().errors?.[0]?.field).toBe('query.from');
  });

  it('takes nothing for a service with no framework, or one that is archived', async () => {
    const framework = await aFramework();
    const none = await aService(null, []);
    expect(
      (await answer<CaseworkFigures>(send('GET', `${FIGURES}?serviceId=${none}`))).framework,
    ).toBeNull();
    const refused = await send('POST', FIGURES, body(none, framework));
    expect(refused.json<Problem>().detail).toBe(impactRefusals.noServiceFramework);

    const service = await aService(framework, several(1, 'reached', 6));
    await rowsOf(t.tenantA, 'UPDATE impact.framework SET archived_at = now() WHERE id = $1', [
      framework.id,
    ]);
    const read = await answer<CaseworkFigures>(send('GET', `${FIGURES}?serviceId=${service}`));
    expect(read).toMatchObject({ framework: null, indicators: [] });
    const archived = await send('POST', FIGURES, body(service, framework));
    expect(archived.json<Problem>().detail).toBe(impactRefusals.archived);
  });

  it('reads as missing without the right to see case figures, in another organisation and while the tool is off', async () => {
    const framework = await aFramework();
    const service = await aService(framework, several(1, 'reached', 6));
    const url = `${FIGURES}?serviceId=${service}`;
    expect((await send('GET', url, undefined, t.managerA)).statusCode).toBe(404);
    expect((await send('POST', FIGURES, body(service, framework), t.managerA)).statusCode).toBe(
      404,
    );
    const manager = await addMember(t.tenantA, 'console', 'case_manager');
    expect((await send('GET', url, undefined, manager)).statusCode).toBe(403);
    expect((await send('GET', `${FIGURES}?serviceId=${randomUUID()}`)).statusCode).toBe(404);
    const theirs = await addMember(t.tenantB, 'console', 'programme_manager');
    await rowsOf(
      t.tenantB,
      "UPDATE app.membership SET roles = '{programme_manager,case_manager}' WHERE id = $1",
      [theirs.membershipId],
    );
    expect((await send('GET', url, undefined, theirs)).statusCode).toBe(404);
    await switchModule(t.tenantA, 'cases', false);
    expect((await send('GET', url)).statusCode).toBe(404);
    await switchModule(t.tenantA, 'cases');
  });
});
