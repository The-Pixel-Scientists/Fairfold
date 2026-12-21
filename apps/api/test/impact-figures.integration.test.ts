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

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { switchModule } from './modules-on.ts';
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

const period = { periodStart: '2027-04-01', periodEnd: '2027-09-30' };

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
      periodStart: '2027-04-01',
      periodEnd: '2028-03-31',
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
        targets: [{ periodStart: '2027-04-01', periodEnd: '2028-03-31', value: 400 }],
      },
    ]);
    expect(offered).toMatchObject({ figures: [], closed: false });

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
