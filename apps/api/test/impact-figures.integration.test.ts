// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures a grantee reports against its indicators (v0.5.0), through the
// whole API against the test database, as app_api: the grantee sees the
// indicators its programme has targets for once its award is released,
// reports a figure, answers staff's question by changing it, and staff
// accept it as a result from the grantee's report, which shows in the
// framework's progress. Nobody else's grant answers, and an accepted figure
// never changes. Evidence uploads go through the file service, which
// attachments.integration.test.ts covers; the database tests cover the
// evidence link.

import { randomUUID } from 'node:crypto';

import { impactMessages, impactRefusals } from '@pixel-scientists/impact/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, savingFrom } from './opened-at.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41171');
  await switchModule(t.tenantA, 'impact');
  await switchModule(t.tenantB, 'impact');
}, 60_000);

afterAll(async () => {
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

interface Figures {
  indicators: { frameworkId: string; id: string; name: string; targets: { value: number }[] }[];
  figures: Figure[];
  closed: boolean;
}

interface Figure {
  id: string;
  indicatorId: string;
  value: number;
  note: string;
  state: string;
  question: string;
  resultId: string | null;
}

const mine = (id: string, tail = '') => `/portal/applications/${id}/figures${tail}`;
const REPORTED = '/console/reported-figures';

/** A refusal that reads exactly as a record that is not there. */
const expectLooksMissing = async (response: ReturnType<MessagesApi['send']>) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(404);
};

const period = { periodStart: '2025-04-01', periodEnd: '2025-09-30' };

/** A funded grant whose programme has a framework with a target on one of its two indicators. */
async function funded() {
  const made = await t.submitted();
  await t.recorded(made.id, accepted(25_000));
  const [outcome, people, hours] = [randomUUID(), randomUUID(), randomUUID()];
  const framework = await answer<{ id: string }>(
    t.send(t.managerA, 'POST', '/console/outcome-frameworks', {
      name: `Grantee outcomes ${randomUUID()}`,
      description: '',
      outcomes: { [outcome]: { name: 'Better wellbeing', description: '' } },
      indicators: {
        [people]: {
          outcomeId: outcome,
          name: 'People taking part',
          unit: 'people',
          direction: 'increase',
          aggregation: 'sum',
        },
        [hours]: {
          outcomeId: outcome,
          name: 'Volunteer hours',
          unit: 'hours',
          direction: 'increase',
          aggregation: 'sum',
        },
      },
    }),
    201,
  );
  await answer(
    t.send(t.managerA, 'POST', '/console/indicator-targets', {
      frameworkId: framework.id,
      indicatorId: people,
      programmeId: made.round.open.programmeId,
      periodStart: '2025-04-01',
      periodEnd: '2026-03-31',
      baseline: null,
      target: 400,
    }),
    201,
  );
  return { ...made, frameworkId: framework.id, people, hours };
}

describe("a grantee's figures", () => {
  it('are reported, queried, changed and accepted as a result that shows in progress', async () => {
    const grant = await funded();

    // Nothing to report against until the grantee is told of the award.
    await expectLooksMissing(t.send(t.ann, 'GET', mine(grant.id), undefined, 'portal'));
    await answer(t.release(grant.round.open.round.id));

    const offered = await answer<Figures>(
      t.send(t.ann, 'GET', mine(grant.id), undefined, 'portal'),
    );
    expect(offered.indicators.map(({ id, targets }) => ({ id, targets }))).toEqual([
      {
        id: grant.people,
        targets: [{ periodStart: '2025-04-01', periodEnd: '2026-03-31', value: 400 }],
      },
    ]);
    expect(offered).toMatchObject({ figures: [], closed: false });

    // A period that is not over has no figure yet.
    const early = await t.send(
      t.ann,
      'POST',
      mine(grant.id),
      {
        frameworkId: grant.frameworkId,
        indicatorId: grant.people,
        periodStart: '2025-10-01',
        periodEnd: '2099-03-31',
        value: 10,
        note: '',
      },
      'portal',
    );
    expect(early.statusCode).toBe(400);
    expect(early.json<Problem>().errors).toEqual([
      { field: 'body.periodEnd', message: impactMessages.periodOver },
    ]);

    // Only an indicator with a target for the grant's programme takes a figure.
    const other = await t.send(
      t.ann,
      'POST',
      mine(grant.id),
      { frameworkId: grant.frameworkId, indicatorId: grant.hours, ...period, value: 10, note: '' },
      'portal',
    );
    expect(other.statusCode).toBe(400);
    expect(other.json<Problem>().detail).toBe(impactMessages.reportedIndicator);
    const fraction = await t.send(
      t.ann,
      'POST',
      mine(grant.id),
      {
        frameworkId: grant.frameworkId,
        indicatorId: grant.people,
        ...period,
        value: 2.5,
        note: '',
      },
      'portal',
    );
    expect(fraction.statusCode).toBe(409);

    const reported = await answer<Figure>(
      t.send(
        t.ann,
        'POST',
        mine(grant.id),
        {
          frameworkId: grant.frameworkId,
          indicatorId: grant.people,
          ...period,
          value: 180,
          note: 'Counted at each session.',
        },
        'portal',
      ),
      201,
    );
    expect(reported).toMatchObject({ state: 'submitted', value: 180, resultId: null });

    // Staff see it with the grant's name, and send it back with a question.
    const listed = await answer<{ figures: (Figure & { grant: string })[] }>(
      t.send(t.managerA, 'GET', `${REPORTED}?frameworkId=${grant.frameworkId}`),
    );
    expect(listed.figures).toHaveLength(1);
    expect(listed.figures[0]?.grant).toMatch(/, /);
    // And on the grant's own page, named by framework and indicator (#275).
    const onGrant = await answer<{
      figures: (Figure & {
        evidenceCount: number;
        framework: { id: string; name: string };
        indicator: { name: string; unit: string; unitLabel: string };
      })[];
    }>(t.send(t.managerA, 'GET', `/console/grant-figures?applicationId=${grant.id}`));
    expect(onGrant.figures).toHaveLength(1);
    expect(onGrant.figures[0]).toMatchObject({
      id: reported.id,
      value: 180,
      evidenceCount: 0,
      framework: { id: grant.frameworkId },
      indicator: { name: 'People taking part', unit: 'people' },
    });
    expect(onGrant.figures[0]?.framework.name).toMatch(/^Grantee outcomes /);
    const blank = await t.send(t.managerA, 'POST', `${REPORTED}/${reported.id}/query`, {
      question: ' ',
    });
    expect(blank.statusCode).toBe(400);
    const queried = await answer<Figure>(
      t.send(t.managerA, 'POST', `${REPORTED}/${reported.id}/query`, {
        question: 'Does this count anyone twice?',
      }),
    );
    expect(queried).toMatchObject({ state: 'queried', question: 'Does this count anyone twice?' });

    const changed = await answer<Figure>(
      t.send(
        t.ann,
        'PUT',
        mine(grant.id, `/${reported.id}`),
        { value: 165, note: 'Counted once each.' },
        'portal',
      ),
    );
    expect(changed).toMatchObject({ state: 'submitted', value: 165 });
    await expectChecksItsCopy<{ figures: { updatedAt: string }[] }>({
      read: () => answer(t.send(t.ann, 'GET', mine(grant.id), undefined, 'portal')),
      at: ({ figures }) => figures[0]?.updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          t.ann,
          mine(grant.id, `/${reported.id}`),
        )({ value: 165, note: `Counted ${String(turn)}` }, openedAt),
    });
    expect(
      await asMigratorIn(t.tenantA.id, async (client) => {
        const { rows } = await client.query<{ value: string }>(
          'SELECT value FROM app.earlier_value WHERE entity_id = $1 ORDER BY value',
          [reported.id],
        );
        return rows.map(({ value }) => value);
      }),
    ).toEqual(expect.arrayContaining(['Counted 1', 'Counted once each.']));

    const accepted = await answer<Figure>(
      t.send(t.managerA, 'POST', `${REPORTED}/${reported.id}/accept`),
    );
    expect(accepted.state).toBe('accepted');
    const result = await answer<{ value: number; source: string; applicationId: string }>(
      t.send(t.managerA, 'GET', `/console/indicator-results/${String(accepted.resultId)}`),
    );
    expect(result).toMatchObject({
      value: 165,
      source: 'monitoring_report',
      applicationId: grant.id,
    });
    const summary = await answer<{ indicators: { indicatorId: string; value: number | null }[] }>(
      t.send(t.managerA, 'GET', `/console/outcome-frameworks/${grant.frameworkId}/summary`),
    );
    expect(summary.indicators.find(({ indicatorId }) => indicatorId === grant.people)?.value).toBe(
      165,
    );

    // Accepted, it leaves those waiting on someone, and counts among those accepted (#291).
    type Listed = {
      figures: { id: string }[];
      counts: { submitted: number; queried: number; accepted: number };
      nextCursor: string | null;
    };
    const open = await answer<Listed>(
      t.send(t.managerA, 'GET', `${REPORTED}?frameworkId=${grant.frameworkId}&state=open`),
    );
    expect(open).toEqual({
      figures: [],
      counts: { submitted: 0, queried: 0, accepted: 1 },
      nextCursor: null,
    });
    const done = await answer<Listed>(
      t.send(t.managerA, 'GET', `${REPORTED}?frameworkId=${grant.frameworkId}&state=accepted`),
    );
    expect(done.figures.map(({ id }) => id)).toEqual([reported.id]);
    const stale = await t.send(
      t.managerA,
      'GET',
      `${REPORTED}?frameworkId=${grant.frameworkId}&cursor=bm9uc2Vuc2U`,
    );
    expect(stale.statusCode).toBe(400);
    expect(stale.json<Problem>().detail).toBe(impactRefusals.page);

    // An accepted figure never changes, from either side.
    for (const attempt of [
      t.send(t.ann, 'PUT', mine(grant.id, `/${reported.id}`), { value: 1, note: '' }, 'portal'),
      t.send(t.ann, 'DELETE', mine(grant.id, `/${reported.id}`), undefined, 'portal'),
      t.send(t.managerA, 'POST', `${REPORTED}/${reported.id}/accept`),
    ]) {
      const refused = await attempt;
      expect(refused.statusCode).toBe(409);
      expect(refused.json<Problem>().detail).toBe(impactRefusals.figureAccepted);
    }

    const events = await t.rows<{ action: string }>(
      `SELECT action FROM app.audit_event WHERE entity_id = $1 ORDER BY occurred_at, id`,
      [reported.id],
    );
    expect(events.map(({ action }) => action)).toEqual([
      'impact.figure.reported',
      'impact.figure.queried',
      'impact.figure.changed',
      // Two more from the copies that were up to date; the refused one wrote nothing.
      'impact.figure.changed',
      'impact.figure.changed',
      'impact.figure.accepted',
    ]);
  });

  it('can be withdrawn before it is accepted', async () => {
    const grant = await funded();
    await answer(t.release(grant.round.open.round.id));
    const reported = await answer<Figure>(
      t.send(
        t.ann,
        'POST',
        mine(grant.id),
        {
          frameworkId: grant.frameworkId,
          indicatorId: grant.people,
          ...period,
          value: 9,
          note: '',
        },
        'portal',
      ),
      201,
    );
    const gone = await t.send(
      t.ann,
      'DELETE',
      mine(grant.id, `/${reported.id}`),
      undefined,
      'portal',
    );
    expect(gone.statusCode).toBe(204);
    const after = await answer<Figures>(t.send(t.ann, 'GET', mine(grant.id), undefined, 'portal'));
    expect(after.figures).toEqual([]);
  });

  it("answer as missing to anyone but the grantee, and to another funder's staff", async () => {
    const grant = await funded();
    await answer(t.release(grant.round.open.round.id));
    const reported = await answer<Figure>(
      t.send(
        t.ann,
        'POST',
        mine(grant.id),
        {
          frameworkId: grant.frameworkId,
          indicatorId: grant.people,
          ...period,
          value: 9,
          note: '',
        },
        'portal',
      ),
      201,
    );
    const stranger = await addMember(t.tenantA, 'portal', 'applicant');
    await expectLooksMissing(t.send(stranger, 'GET', mine(grant.id), undefined, 'portal'));
    await expectLooksMissing(
      t.send(stranger, 'PUT', mine(grant.id, `/${reported.id}`), { value: 1, note: '' }, 'portal'),
    );
    await expectLooksMissing(t.send(t.managerB, 'POST', `${REPORTED}/${reported.id}/accept`));
    // Another funder's staff see none of the grant's figures.
    expect(
      await answer<{ figures: unknown[] }>(
        t.send(t.managerB, 'GET', `/console/grant-figures?applicationId=${grant.id}`),
      ),
    ).toEqual({ figures: [] });
    await expectLooksMissing(
      t.send(t.managerB, 'POST', `${REPORTED}/${reported.id}/query`, { question: 'Why?' }),
    );
  });
});

describe("a figure's dates", () => {
  it('are refused where the grantee has reported them, or before the grant starts', async () => {
    const grant = await funded();
    await answer(t.release(grant.round.open.round.id));
    const report = (periodStart: string, periodEnd: string) =>
      t.send(
        t.ann,
        'POST',
        mine(grant.id),
        {
          frameworkId: grant.frameworkId,
          indicatorId: grant.people,
          periodStart,
          periodEnd,
          value: 42,
          note: '',
        },
        'portal',
      );
    const refusedFor = async (periodStart: string, periodEnd: string) => {
      const refused = await report(periodStart, periodEnd);
      expect(refused.statusCode).toBe(400);
      return refused.json<Problem>().errors;
    };
    const twice = [{ field: 'body.periodStart', message: impactMessages.reportedAlready }];

    const first = await answer<Figure>(report('2025-04-01', '2025-09-30'), 201);
    expect(await refusedFor('2025-04-01', '2025-09-30')).toEqual(twice);
    expect(await refusedFor('2025-09-30', '2025-10-31')).toEqual(twice);
    await answer(report('2025-10-01', '2025-10-31'), 201);

    // Accepted it still counts. Once staff remove its result, its dates are free again.
    const { resultId } = await answer<Figure>(
      t.send(t.managerA, 'POST', `${REPORTED}/${first.id}/accept`),
    );
    expect(await refusedFor('2025-04-01', '2025-09-30')).toEqual(twice);
    const removed = await t.send(
      t.managerA,
      'DELETE',
      `/console/indicator-results/${String(resultId)}`,
    );
    expect(removed.statusCode).toBe(204);
    await answer(report('2025-04-01', '2025-09-30'), 201);

    // Once the grant has dates of its own, nothing is achieved before them.
    await answer(
      t.send(t.managerA, 'PUT', `/console/submissions/${grant.id}/dates`, {
        startsOn: '2025-11-15',
        endsOn: '2026-11-14',
        startedOn: null,
        endedOn: null,
      }),
    );
    expect(await refusedFor('2025-11-01', '2025-11-30')).toEqual([
      { field: 'body.periodStart', message: impactMessages.beforeGrant },
    ]);
    await answer(report('2025-11-15', '2025-11-30'), 201);
  });
});

describe('a progress report that asks for an indicator', () => {
  interface Report {
    id: string;
    state: string;
    covers: { from: string; to: string } | null;
  }
  const reports = (id: string, tail = '') => `/console/submissions/${id}/progress-reports${tail}`;
  const own = (id: string, tail = '') => `/portal/applications/${id}/progress-reports${tail}`;
  const fromToday = (days: number) =>
    new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  /** A funded grant whose round's report form asks for both indicators, with a plain question. */
  async function reporting() {
    const grant = await funded();
    await answer(t.release(grant.round.open.round.id));
    const ask = (id: string, label: string, indicatorId: string) => ({
      id,
      type: 'number',
      label,
      measures: { frameworkId: grant.frameworkId, indicatorId },
    });
    await answer(
      t.send(t.managerA, 'PUT', `/console/rounds/${grant.round.open.round.id}/report-form`, {
        definition: {
          sections: [
            {
              id: 's_reach',
              title: 'Reach',
              fields: [
                ask('f_people', 'People taking part', grant.people),
                ask('f_hours', 'Volunteer hours', grant.hours),
                { id: 'f_story', type: 'short_text', label: 'One story' },
              ],
            },
          ],
        },
      }),
    );
    return grant;
  }

  const schedule = (id: string, title: string, dueOn: string, covers?: object) =>
    answer<Report>(
      t.send(
        t.managerA,
        'POST',
        reports(id),
        { title, dueOn, ...(covers === undefined ? {} : { covers }) },
        'console',
        null,
        randomUUID(),
      ),
      201,
    );

  const send = (id: string, reportId: string, answers: object) =>
    answer<Report>(
      t.send(
        t.ann,
        'POST',
        own(id, `/${reportId}/submission`),
        { answers },
        'portal',
        null,
        randomUUID(),
      ),
    );

  const figuresOf = async (id: string) =>
    (
      await answer<{ figures: (Figure & Record<string, unknown>)[] }>(
        t.send(t.managerA, 'GET', `/console/grant-figures?applicationId=${id}`),
      )
    ).figures;

  it('brings each answer to Impact for a person to accept, as a result that names the report', async () => {
    const grant = await reporting();
    const covers = { from: '2025-04-01', to: '2025-09-30' };
    const report = await schedule(grant.id, 'Year 1 report', fromToday(5), covers);
    expect(report.covers).toEqual(covers);

    await send(grant.id, report.id, { f_people: 180, f_hours: 41.256, f_story: 'A good year' });
    const arrived = await figuresOf(grant.id);
    expect(
      arrived.map(({ indicatorId, value, state, ...rest }) => [
        indicatorId,
        value,
        state,
        rest.report,
        rest.periodStart,
        rest.periodEnd,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [grant.people, 180, 'submitted', 'Year 1 report', covers.from, covers.to],
        [grant.hours, 41.26, 'submitted', 'Year 1 report', covers.from, covers.to],
      ]),
    );
    expect(arrived).toHaveLength(2);
    // The grantee sees both, and the one with no target takes a figure from a report alone.
    const seen = await answer<Figures>(t.send(t.ann, 'GET', mine(grant.id), undefined, 'portal'));
    expect(seen.indicators.map(({ id, targets }) => [id, targets.length])).toEqual([
      [grant.people, 1],
      [grant.hours, 0],
    ]);

    const people = arrived.find(({ indicatorId }) => indicatorId === grant.people);
    const accept = await answer<Figure>(
      t.send(t.managerA, 'POST', `${REPORTED}/${people?.id ?? ''}/accept`),
    );
    const results = await answer<{ results: Record<string, unknown>[] }>(
      t.send(t.managerA, 'GET', `/console/indicator-results?frameworkId=${grant.frameworkId}`),
    );
    expect(results.results).toEqual([
      expect.objectContaining({
        id: accept.resultId,
        applicationId: grant.id,
        reportId: report.id,
        report: 'Year 1 report',
        source: 'monitoring_report',
      }),
    ]);

    // Sent back and sent again: the accepted figure stays, and the one no longer given goes.
    await answer(
      t.send(
        t.managerA,
        'POST',
        reports(grant.id, `/${report.id}/return`),
        { reason: 'Check the people.', sections: [] },
        'console',
        null,
        randomUUID(),
      ),
    );
    await send(grant.id, report.id, { f_people: 999 });
    const left = await figuresOf(grant.id);
    expect(left.map(({ value, state }) => [value, state])).toEqual([[180, 'accepted']]);
  });

  it('shows staff the dates another figure for the grant covers', async () => {
    const grant = await reporting();
    await answer(
      t.send(
        t.ann,
        'POST',
        mine(grant.id),
        {
          frameworkId: grant.frameworkId,
          indicatorId: grant.people,
          ...period,
          value: 42,
          note: '',
        },
        'portal',
      ),
      201,
    );
    const report = await schedule(grant.id, 'Year 1 report', fromToday(5), {
      from: '2025-09-01',
      to: '2025-12-31',
    });
    await send(grant.id, report.id, { f_people: 60, f_hours: 12 });

    const list = await answer<{ figures: (Figure & { overlaps: object[] })[] }>(
      t.send(t.managerA, 'GET', `${REPORTED}?frameworkId=${grant.frameworkId}`),
    );
    expect(
      new Map(
        list.figures.map(({ indicatorId, value, overlaps }) => [
          [indicatorId, value].join(),
          overlaps,
        ]),
      ),
    ).toEqual(
      new Map([
        [[grant.people, 60].join(), [{ ...period, value: 42, accepted: false }]],
        [
          [grant.people, 42].join(),
          [{ periodStart: '2025-09-01', periodEnd: '2025-12-31', value: 60, accepted: false }],
        ],
        [[grant.hours, 12].join(), []],
      ]),
    );
  });

  it('changes a figure nobody has accepted when the report is sent again', async () => {
    const grant = await reporting();
    const first = await schedule(grant.id, 'First report', fromToday(3));
    const second = await schedule(grant.id, 'Second report', fromToday(9));
    // With no period set, a report covers the time since the one before it.
    expect(first.covers).toEqual({ from: fromToday(0), to: fromToday(3) });
    expect(second.covers).toEqual({ from: fromToday(4), to: fromToday(9) });

    await send(grant.id, second.id, { f_people: 10 });
    const [figure] = await figuresOf(grant.id);
    await answer(
      t.send(t.managerA, 'POST', `${REPORTED}/${figure?.id ?? ''}/query`, { question: 'Sure?' }),
    );
    await answer(
      t.send(
        t.managerA,
        'POST',
        reports(grant.id, `/${second.id}/return`),
        { reason: 'Check the people.', sections: [] },
        'console',
        null,
        randomUUID(),
      ),
    );
    await send(grant.id, second.id, { f_people: 12 });
    expect((await figuresOf(grant.id)).map(({ id, value, state }) => [id, value, state])).toEqual([
      [figure?.id, 12, 'submitted'],
    ]);
    const events = await t.rows<{ action: string }>(
      'SELECT action FROM app.audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
      [figure?.id],
    );
    expect(events.map(({ action }) => action)).toEqual([
      'impact.figure.reported',
      'impact.figure.queried',
      'impact.figure.changed',
    ]);
  });

  it('is sent all the same when the framework is archived', async () => {
    const grant = await reporting();
    const report = await schedule(grant.id, 'Year 1 report', fromToday(5));
    await answer(
      t.send(t.managerA, 'POST', `/console/outcome-frameworks/${grant.frameworkId}/archive`),
    );
    await send(grant.id, report.id, { f_people: 5 });
    expect(await figuresOf(grant.id)).toEqual([]);
  });

  it("takes only a report the result's own grant has sent", async () => {
    const grant = await reporting();
    const report = await schedule(grant.id, 'Year 1 report', fromToday(5));
    const choices = () =>
      answer<{ reports: { id: string; title: string }[] }>(
        t.send(t.managerA, 'GET', `/console/outcome-reports?applicationId=${grant.id}`),
      );
    expect((await choices()).reports).toEqual([]);
    const result = (change: object) => ({
      frameworkId: grant.frameworkId,
      indicatorId: grant.people,
      programmeId: grant.round.open.programmeId,
      applicationId: grant.id,
      reportId: report.id,
      ...period,
      value: 3,
      note: '',
      evidence: [],
      ...change,
    });
    const record = (change: object = {}) =>
      t.send(
        t.managerA,
        'POST',
        '/console/indicator-results',
        result(change),
        'console',
        null,
        randomUUID(),
      );
    const early = await record();
    expect(early.statusCode).toBe(400);
    expect(early.json<Problem>().detail).toBe(impactMessages.report);
    await send(grant.id, report.id, { f_story: 'No figures yet' });
    expect((await choices()).reports).toEqual([
      { id: report.id, title: 'Year 1 report', dueOn: fromToday(5) },
    ]);
    expect((await record({ applicationId: null })).statusCode).toBe(400);
    expect(await answer(record(), 201)).toMatchObject({ reportId: report.id });
    // Another funder reads none of the grant's reports, and offers none of its indicators.
    expect(
      await answer(t.send(t.managerB, 'GET', `/console/outcome-reports?applicationId=${grant.id}`)),
    ).toEqual({ reports: [] });
    const { indicators } = await answer<{ indicators: { indicatorId: string }[] }>(
      t.send(t.managerB, 'GET', '/console/outcome-indicators'),
    );
    expect(indicators.map(({ indicatorId }) => indicatorId)).not.toContain(grant.people);
    const offered = await answer<{ indicators: { indicatorId: string; framework: string }[] }>(
      t.send(t.managerA, 'GET', '/console/outcome-indicators'),
    );
    expect(offered.indicators.map(({ indicatorId }) => indicatorId)).toContain(grant.people);
  });
});
