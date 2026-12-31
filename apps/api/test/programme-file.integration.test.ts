// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file, through the routes against the test
// database: exporting one funder's programme and importing it at another
// gives the same set-up as a new draft, with every configuration version
// written; a refusal at any step leaves nothing behind; a retried import
// answers the programme it made; and only programme managers in the
// programme's own tenant may read or import one.

import { randomUUID } from 'node:crypto';

import {
  MAX_FILE_ROUNDS,
  monitoringTemplate,
  type ProgrammeFile,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { budget, form, formsApi, notes, title, type FormsApi } from './forms-api.ts';
import {
  answer,
  criterionBody,
  rowsOf,
  startProgrammeApi,
  type ProgrammeApi,
} from './programme-api.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: ProgrammeApi;
let f: FormsApi;

beforeAll(async () => {
  t = await startProgrammeApi('41141');
  f = formsApi(t);
}, 60_000);

afterAll(async () => {
  await t.close();
});

interface Imported {
  id: string;
  title: string;
  rounds: number;
  leftOut: string[];
}

/** A programme in tenant A with a round of three stages, a rubric, both forms and changed emails. */
async function setUpInA() {
  const programme = await t.aProgramme({ title: `Spaces ${randomUUID().slice(0, 8)}` });
  const round = await t.aRound(programme.id, { title: 'Spring 2027' });
  await t.aRound(programme.id, {
    title: 'Autumn 2027',
    opensAt: '2027-09-01T09:00',
    closesAt: '2027-10-01T17:00',
  });
  const { stages } = await answer<{ stages: { id: string; name: string }[] }>(
    t.send(t.managerA, 'PUT', `/console/rounds/${round.id}/stages`, {
      stages: [{ name: 'Eligibility' }, { name: 'Panel review' }, { name: 'Decision' }],
    }),
  );
  await answer(
    t.send(t.managerA, 'PUT', `/console/stages/${stages[1]?.id ?? ''}/rubric`, {
      reviewKind: 'peer_review',
      reviewsDueOn: '2027-04-30',
      criteria: [criterionBody('Need'), criterionBody('Reach', { weight: 3, scaleMax: 10 })],
    }),
  );
  const templates = await answer<Record<string, { subject: string; body: string }>>(
    t.send(t.managerA, 'GET', `/console/programmes/${programme.id}/email-templates`),
  );
  await answer(
    t.send(t.managerA, 'PUT', `/console/programmes/${programme.id}/email-templates`, {
      accepted: { subject: 'Good news about {{programme_title}}', body: templates.accepted?.body },
      waitlisted: { subject: templates.waitlisted?.subject, body: templates.waitlisted?.body },
      declined: { subject: templates.declined?.subject, body: templates.declined?.body },
    }),
  );
  const monitoring = await f.start(round);
  await answer(f.save(t.managerA, monitoring.id, monitoringTemplate()));
  await f.publish(t.managerA, monitoring.id);
  await answer(
    t.send(t.managerA, 'PUT', `/console/rounds/${round.id}/monitoring-form`, {
      formVersionId: monitoring.id,
    }),
  );
  await f.aPublished(round, title, budget);
  const draft = await f.start(round);
  await answer(f.save(t.managerA, draft.id, form(title, budget, notes)));
  return { programme, round };
}

const exportOf = (programmeId: string, member = t.managerA) =>
  t.send(member, 'GET', `/console/programmes/${programmeId}/file`);

const importAs = (member: typeof t.managerA, file: unknown, key: string = randomUUID()) =>
  t.send(member, 'POST', '/console/programme-files', file, 'console', null, key);

const programmesOf = (tenant: typeof t.tenantA, title: string) =>
  rowsOf<{ id: string; status: string }>(
    tenant,
    'SELECT id, status FROM grants.programme WHERE title = $1',
    [title],
  );

describe('the programme file', () => {
  it('exports a programme and imports it at another funder as the same set-up, in draft', async () => {
    const { programme } = await setUpInA();
    const file = await answer<ProgrammeFile>(exportOf(programme.id));

    expect(file).toMatchObject({
      format: 'programme-configuration',
      formatVersion: 1,
      programme: { title: programme.title, summary: programme.summary },
      emailTemplates: { accepted: { subject: 'Good news about {{programme_title}}' } },
    });
    expect(file.rounds.map((entry) => entry.round.title)).toEqual(['Spring 2027', 'Autumn 2027']);
    const [spring, autumn] = file.rounds;
    expect(spring?.stages.map((stage) => stage.name)).toEqual([
      'Eligibility',
      'Panel review',
      'Decision',
    ]);
    expect(spring?.stages[1]?.criteria.map((criterion) => criterion.label)).toEqual([
      'Need',
      'Reach',
    ]);
    expect(JSON.stringify(spring?.stages)).not.toMatch(/"id"/);
    // A stage's kind of review and the day its reviews are due travel with it.
    expect(spring?.stages.map((stage) => stage.reviewKind)).toEqual([
      'assessment',
      'peer_review',
      'assessment',
    ]);
    expect(spring?.stages[1]?.reviewsDueOn).toBe('2027-04-30');
    // The published application form, not the newer draft, and never the monitoring form.
    expect(spring?.applicationForm?.sections[0]?.fields.map((field) => field.id)).toEqual([
      'f_title',
      'f_budget',
    ]);
    expect(spring?.monitoringForm).not.toBeNull();
    expect(autumn?.applicationForm).toBeNull();
    expect(autumn?.monitoringForm).toBeNull();

    const imported = await answer<Imported>(importAs(t.managerB, file), 201);
    expect(imported).toMatchObject({ title: programme.title, rounds: 2 });
    const [made] = await programmesOf(t.tenantB, programme.title);
    expect(made).toEqual({ id: imported.id, status: 'draft' });

    const again = await answer<ProgrammeFile>(exportOf(imported.id, t.managerB));
    expect(again).toEqual(file);

    const forms = await rowsOf<{ status: string; monitoring: boolean }>(
      t.tenantB,
      `SELECT f.status, f.id = r.monitoring_form_version_id AS monitoring
         FROM grants.form_version f JOIN grants.round r ON r.id = f.round_id
        WHERE r.programme_id = $1 ORDER BY f.version`,
      [imported.id],
    );
    expect(forms).toEqual([
      { status: 'published', monitoring: true },
      { status: 'draft', monitoring: false },
    ]);
    const versions = await rowsOf<{ entity_type: string }>(
      t.tenantB,
      `SELECT entity_type FROM app.config_version
        WHERE entity_id = $1 OR entity_id IN (SELECT id FROM grants.round WHERE programme_id = $1)`,
      [imported.id],
    );
    expect(versions.length).toBeGreaterThanOrEqual(6);
  });

  it('carries who can apply, and says who is invited is left out (#1170)', async () => {
    const programme = await t.aProgramme({ title: `Entry ${randomUUID().slice(0, 8)}` });
    const interest = await t.aRound(programme.id, {
      title: 'Expressions of interest',
      opensAt: '2027-01-04T09:00',
      closesAt: '2027-03-01T17:00',
    });
    const full = await t.aRound(programme.id, {
      title: 'Full applications',
      opensAt: '2027-04-05T09:00',
      closesAt: '2027-06-01T17:00',
    });
    const people = await t.aRound(programme.id, {
      title: 'Fellowships',
      opensAt: '2027-07-05T09:00',
      closesAt: '2027-09-01T17:00',
    });
    const enter = (roundId: string, body: object) =>
      answer(t.send(t.managerA, 'PUT', `/console/rounds/${roundId}/entry`, body));
    await enter(full.id, {
      access: 'invited',
      interestRoundId: interest.id,
      reapplyAfterMonths: 12,
      refereesWanted: 2,
    });
    await enter(people.id, {
      access: 'open',
      interestRoundId: null,
      reapplyAfterMonths: null,
      applicants: 'individuals',
      host: 'required',
    });

    const file = await answer<ProgrammeFile>(exportOf(programme.id));
    const imported = await answer<Imported>(importAs(t.managerB, file), 201);
    expect(imported.leftOut).toEqual([
      '“Full applications”: the organisations invited to apply. The round is still for invited organisations only, so invite them again.',
    ]);
    const entries = await rowsOf(
      t.tenantB,
      `SELECT r.title, e.access, i.title AS fed_by, e.reapply_after_months AS wait,
              e.applicants, e.host, e.referees_wanted AS referees
         FROM grants.round r JOIN grants.round_entry e ON e.round_id = r.id
         LEFT JOIN grants.round i ON i.id = e.interest_round_id
        WHERE r.programme_id = $1 AND r.title <> 'Expressions of interest' ORDER BY r.title`,
      [imported.id],
    );
    expect(entries).toEqual([
      {
        title: 'Fellowships',
        access: 'open',
        fed_by: null,
        wait: null,
        applicants: 'individuals',
        host: 'required',
        referees: 0,
      },
      {
        title: 'Full applications',
        access: 'invited',
        fed_by: 'Expressions of interest',
        wait: 12,
        applicants: 'organisations',
        host: 'none',
        referees: 2,
      },
    ]);
    expect(await answer<ProgrammeFile>(exportOf(imported.id, t.managerB))).toEqual(file);
  });

  it('holds the newest rounds of a programme with more than a file takes (#440)', async () => {
    const programme = await t.aProgramme({ title: `Long ${randomUUID().slice(0, 8)}` });
    const years = Array.from({ length: MAX_FILE_ROUNDS + 2 }, (_, index) => 2027 + index);
    for (const year of years) {
      await t.aRound(programme.id, {
        title: `Round ${String(year)}`,
        opensAt: `${String(year)}-02-01T09:00`,
        closesAt: `${String(year)}-03-01T17:00`,
      });
    }

    const file = await answer<ProgrammeFile>(exportOf(programme.id));
    expect(file.rounds.map((entry) => entry.round.title)).toEqual(
      years.slice(2).map((year) => `Round ${String(year)}`),
    );
    expect(await answer<Imported>(importAs(t.managerB, file), 201)).toMatchObject({
      rounds: MAX_FILE_ROUNDS,
    });
  });

  it('answers the programme it made when an import is retried, and makes no second one', async () => {
    const { programme } = await setUpInA();
    const file = await answer<ProgrammeFile>(exportOf(programme.id));
    const key = randomUUID();
    const first = await answer<Imported>(importAs(t.managerB, file, key), 201);
    const second = await answer<Imported>(importAs(t.managerB, file, key), 201);

    expect(second).toEqual(first);
    expect(await programmesOf(t.tenantB, programme.title)).toHaveLength(1);
  });

  it('undoes the whole import when a step is refused', async () => {
    const { programme } = await setUpInA();
    const file = await answer<ProgrammeFile>(exportOf(programme.id));
    // 01:30 on the last Sunday of March is a time the UK clock never shows.
    const broken = {
      ...file,
      rounds: [
        ...file.rounds,
        {
          ...file.rounds[0],
          round: { ...file.rounds[0]?.round, opensAt: '2027-03-28T01:30' },
        },
      ],
    };

    const refused = await importAs(t.managerB, broken);
    expect(refused.statusCode, refused.body).toBe(400);
    expect(await programmesOf(t.tenantB, programme.title)).toEqual([]);
  });

  it('refuses a file that is not a programme file, or repeats a stage name', async () => {
    const { programme } = await setUpInA();
    const file = await answer<ProgrammeFile>(exportOf(programme.id));
    const repeated = {
      ...file,
      rounds: [
        {
          ...file.rounds[0],
          stages: [
            { name: 'Review', criteria: [] },
            { name: 'review', criteria: [] },
          ],
        },
      ],
    };

    for (const bad of [{ ...file, format: 'form-definition' }, repeated]) {
      const refused = await importAs(t.managerB, bad);
      expect(refused.statusCode, refused.body).toBe(400);
    }
    expect(await programmesOf(t.tenantB, programme.title)).toEqual([]);
  });

  it('lets only programme managers read or import a file, and only in their own tenant', async () => {
    const { programme } = await setUpInA();
    const file = await answer<ProgrammeFile>(exportOf(programme.id));

    expect((await exportOf(programme.id, t.reviewerA)).statusCode).toBe(403);
    expect((await importAs(t.reviewerA, file)).statusCode).toBe(403);
    expect((await exportOf(programme.id, t.managerB)).statusCode).toBe(404);
    expect((await exportOf(randomUUID())).statusCode).toBe(404);
  });
});
