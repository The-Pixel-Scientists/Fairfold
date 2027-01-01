// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts of a programme's set-up file that name other things (#405),
// through the routes against the test database: the flow, labels, fields,
// views, reminders, reviewers and report form. In the organisation it came
// from a file brings all of them. In another it brings what fits, says what
// it left out, and never gives a flow that is looser than the one it had.

import { randomUUID } from 'node:crypto';

import type { ProgrammeFile, ProgrammeImport } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { asMigratorIn, insertRow, type TestTenant } from '../../../packages/db/test/tenants.ts';
import { form, formsApi, question, title, type FormsApi } from './forms-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, rowsOf, startProgrammeApi, type ProgrammeApi } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: ProgrammeApi;
let f: FormsApi;
/** Runs programmes and changes the settings, in each organisation. */
let leadA: Member;
let leadB: Member;

const SETTINGS = '/console/settings/custom-fields';

async function aLead(tenant: TestTenant): Promise<Member> {
  const member = await addMember(tenant, 'console', 'programme_manager');
  await asMigratorIn(tenant.id, (client) =>
    client.query('UPDATE app.membership SET roles = $1 WHERE id = $2', [
      ['programme_manager', 'tenant_admin'],
      member.membershipId,
    ]),
  );
  return member;
}

beforeAll(async () => {
  t = await startProgrammeApi('41145');
  f = formsApi(t);
  await switchModule(t.tenantA, 'impact');
  await switchModule(t.tenantB, 'impact');
  leadA = await aLead(t.tenantA);
  leadB = await aLead(t.tenantB);
}, 60_000);

afterAll(async () => {
  await t.close();
});

const field = (key: string, label: string, change: object = {}) => ({
  key,
  label,
  help: '',
  type: 'text',
  records: ['grant'],
  classification: 'internal',
  options: [],
  ...change,
});
const theme = field('theme', 'Theme', {
  type: 'choice',
  options: [
    { key: 'play', label: 'Play' },
    { key: 'arts', label: 'Arts' },
  ],
});
const region = field('region', 'Region', { records: ['organisation'] });
/** On an organisation alone and nothing in the programme uses it, so it never travels. */
const unused = field('unused', 'Unused', { records: ['organisation'] });

const setFields = (member: Member, ...fields: object[]) =>
  answer(t.send(member, 'PUT', SETTINGS, { fields }));
const fieldKeys = async (member: Member) =>
  (await answer<{ fields: { key: string }[] }>(t.send(member, 'GET', SETTINGS))).fields.map(
    ({ key }) => key,
  );

const exportOf = (programmeId: string, member: Member = leadA, query = '') =>
  answer<ProgrammeFile>(t.send(member, 'GET', `/console/programmes/${programmeId}/file${query}`));
const importAs = (member: Member, file: unknown, key: string = randomUUID()) =>
  answer<ProgrammeImport>(
    t.send(member, 'POST', '/console/programme-files', file, 'console', null, key),
    201,
  );

/** What the new programme's only round has, by name. */
async function flowOf(tenant: TestTenant, programmeId: string) {
  const [row] = await rowsOf<{ flow: Record<string, Record<string, unknown>[]> }>(
    tenant,
    'SELECT flow FROM grants.round WHERE programme_id = $1',
    [programmeId],
  );
  return row?.flow ?? {};
}

const aTeam = (tenant: TestTenant, by: Member, name: string) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.team', {
      tenant_id: tenant.id,
      name,
      created_by: by.membershipId,
      updated_by: by.membershipId,
    }),
  );

/** A framework of one outcome and one indicator. */
async function aFramework() {
  const [outcome, indicator] = [randomUUID(), randomUUID()];
  const { id } = await answer<{ id: string }>(
    t.send(leadA, 'POST', '/console/outcome-frameworks', {
      name: `Play outcomes ${randomUUID()}`,
      description: '',
      outcomes: { [outcome]: { name: 'More play', description: '' } },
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
  return { id, indicator };
}

const VOTE = {
  title: 'Which play space next?',
  introduction: 'Three play spaces are ready to build, and the money covers one.',
  eligibility: 'I live in Hollinsea and I am 11 or older.',
  kind: 'ranked',
  maxChoices: 3,
  budgetMinor: null,
  opensAt: '2027-05-01T09:00',
  closesAt: '2027-05-14T17:00',
  signUp: true,
  postcodeAreas: ['EX4', 'EX5'],
  keepVotersDays: 90,
};

/** A programme in tenant A whose round uses one of everything. */
async function setUpInA() {
  const tag = randomUUID().slice(0, 8);
  await setFields(leadA, theme, region, unused);
  const programme = await t.aProgramme({ title: `Play ${tag}`, kind: 'prize' });
  const round = await t.aRound(programme.id, { title: 'Spring 2027' });
  await answer(
    t.send(leadA, 'PUT', `/console/rounds/${round.id}/stages`, {
      stages: [{ name: 'Intake' }, { name: 'Panel' }, { name: 'Decision' }],
    }),
  );
  const stages = await t.stagesOf(round.id);
  const stage = (name: string) => stages.find((each) => each.name === name)?.id ?? '';
  await f.aPublished(
    round,
    title,
    question('f_theme', 'single_choice', 'Theme', {
      options: [
        { value: 'play', label: 'Play' },
        { value: 'arts', label: 'Arts' },
      ],
      savesTo: { record: 'grant', key: 'theme' },
    }),
  );
  const team = await aTeam(t.tenantA, leadA, `Assessors ${tag}`);
  const label = await answer<{ id: string }>(
    t.send(leadA, 'POST', '/console/labels', { name: `Check budget ${tag}`, colour: null }),
    201,
  );
  const onTheme = { source: 'grant_field', ref: 'theme', test: 'is', value: 'play' };
  const inNorth = { source: 'organisation_field', ref: 'region', test: 'is', value: 'North' };
  const overAMillion = { source: 'amount', ref: '', test: 'at_least', value: 100_000_000 };
  const path = (from: string, to: string, change: object = {}) => ({
    id: `p_${from}_${to}`.toLowerCase(),
    from: from === 'any' ? 'any' : stage(from),
    to: stage(to),
    label: '',
    when: [],
    signOff: 'never',
    signOffWhen: [],
    ...change,
  });
  await answer(
    t.send(leadA, 'PUT', `/console/rounds/${round.id}/flow`, {
      flow: {
        open: false,
        arrival: [{ id: 'r_play', when: [onTheme], to: stage('Panel') }],
        paths: [
          path('Intake', 'Panel', { when: [overAMillion], label: 'Send to panel' }),
          path('Panel', 'Decision', { signOff: 'when', signOffWhen: [inNorth] }),
          path('any', 'Intake', { when: [onTheme] }),
        ],
        actions: [
          { id: 'a_owner', stage: stage('Panel'), do: 'owner', member: leadA.membershipId },
          { id: 'a_team', stage: stage('Panel'), do: 'team', team },
          { id: 'a_label', stage: stage('Intake'), do: 'label', label: label.id },
          { id: 'a_field', stage: stage('Decision'), do: 'field', key: 'theme', value: 'arts' },
        ],
        layout: { [stage('Intake')]: { x: 10, y: 20 } },
      },
    }),
  );
  await answer(
    t.send(leadA, 'PUT', `/console/rounds/${round.id}/reminder-setting`, {
      draft: {
        enabled: true,
        daysBefore: [14, 3],
        templateId: null,
        email: {
          subject: 'Your draft is waiting',
          body: 'Dear {{given_name}}, finish your application at {{portal_link}}.',
        },
      },
      review: { enabled: false, overdueAfterDays: 21, repeatEveryDays: 5, templateId: null },
    }),
  );
  await answer(
    t.send(leadA, 'POST', `/console/rounds/${round.id}/reviewers`, {
      membershipIds: [t.reviewerA.membershipId],
    }),
  );
  const framework = await aFramework();
  await answer(
    t.send(leadA, 'PUT', `/console/rounds/${round.id}/report-form`, {
      definition: form(
        question('f_people', 'number', 'People taking part', {
          measures: { frameworkId: framework.id, indicatorId: framework.indicator },
        }),
      ),
    }),
  );
  await answer(t.send(leadA, 'POST', `/console/rounds/${round.id}/votes`, VOTE), 201);
  const view = (name: string, filter: object) =>
    answer(
      t.send(leadA, 'POST', '/console/saved-views', {
        name: `${name} ${tag}`,
        filter,
        sort: { by: 'submittedAt', direction: 'asc' },
        columns: [
          { kind: 'column', id: 'stage' },
          { kind: 'answer', fieldId: 'f_theme' },
        ],
      }),
      201,
    );
  await view('Panel mine', {
    programmeId: programme.id,
    roundId: round.id,
    stageId: stage('Panel'),
    ownerId: leadA.membershipId,
  });
  await view('To check', { roundId: round.id, labelId: label.id });
  await view('Nobody has it', { programmeId: programme.id, ownerId: null });
  // About one organisation, or a search for somebody: neither leaves the building.
  await view('One applicant', { programmeId: programme.id, organisationId: randomUUID() });
  await view('A search', { programmeId: programme.id, q: 'Ada Lovelace' });
  return { tag, programme, round, team, label, framework };
}

beforeEach(async () => {
  await setFields(leadB);
});

describe('the parts of a set-up file that name other things', () => {
  it('hold names and keys, and nothing about any applicant', async () => {
    const { tag, programme, round, team, label } = await setUpInA();
    const file = await exportOf(programme.id);

    expect(file.programme.kind).toBe('prize');
    expect(file.labels).toEqual([{ name: `Check budget ${tag}`, colour: null }]);
    expect(file.fields?.map(({ key }) => key)).toEqual(['theme', 'region']);
    const [entry] = file.rounds;
    expect(entry?.flow?.paths.map(({ from, to }) => [from, to])).toEqual([
      ['Intake', 'Panel'],
      ['Panel', 'Decision'],
      [null, 'Intake'],
    ]);
    expect(entry?.flow?.actions).toContainEqual({
      stage: 'Panel',
      do: 'team',
      team: `Assessors ${tag}`,
    });
    expect(entry?.flow?.layout).toEqual([{ stage: 'Intake', x: 10, y: 20 }]);
    expect(entry?.reminders?.draft).toMatchObject({ daysBefore: [14, 3], templateId: null });
    expect(entry?.reviewers).toEqual([t.reviewerA.membershipId]);
    expect(file.views?.map(({ name, filter }) => [name, filter])).toEqual([
      [`Nobody has it ${tag}`, { owner: null }],
      [`Panel mine ${tag}`, { round: 0, stage: 'Panel', owner: leadA.membershipId }],
      [`To check ${tag}`, { round: 0, label: `Check budget ${tag}` }],
    ]);
    const text = JSON.stringify(file);
    for (const id of [programme.id, round.id, team, label.id, 'Lovelace']) {
      expect(text).not.toContain(id);
    }
  });

  it('all come back in the organisation the file came from', async () => {
    const { tag, programme, framework } = await setUpInA();
    const file = await exportOf(programme.id);
    const made = await importAs(leadA, file);

    expect(made.leftOut).toEqual([]);
    const { views, ...again } = await exportOf(made.id);
    expect({ ...again, views: file.views }).toEqual(file);
    expect(JSON.stringify(again.rounds[0]?.reportForm)).toContain(framework.id);
    // Its views have the programme's title after their names, because the names were taken.
    expect(views?.map(({ name }) => name)).toEqual([
      `Nobody has it ${tag} (Play ${tag})`,
      `Panel mine ${tag} (Play ${tag})`,
      `To check ${tag} (Play ${tag})`,
    ]);
    expect(views?.map(({ filter, columns }) => ({ filter, columns }))).toEqual(
      file.views?.map(({ filter, columns }) => ({ filter, columns })),
    );
    expect(
      await rowsOf(t.tenantA, 'SELECT id FROM grants.label WHERE name = $1', [
        `Check budget ${tag}`,
      ]),
    ).toHaveLength(1);
  });

  it('bring labels and fields to another funder, and say what they left out', async () => {
    const { tag, programme } = await setUpInA();
    const made = await importAs(leadB, await exportOf(programme.id));

    expect(await fieldKeys(leadB)).toEqual(['theme', 'region']);
    const [label] = await rowsOf<{ id: string }>(
      t.tenantB,
      'SELECT id FROM grants.label WHERE name = $1',
      [`Check budget ${tag}`],
    );
    const flow = await flowOf(t.tenantB, made.id);
    expect(flow['open']).toBe(false);
    expect(flow['arrival']).toHaveLength(1);
    expect(flow['paths']).toHaveLength(3);
    expect(flow['actions']).toEqual([
      expect.objectContaining({ do: 'label', label: label?.id }),
      expect.objectContaining({ do: 'field', key: 'theme', value: 'arts' }),
    ]);
    expect(made.leftOut).toEqual([
      '“Spring 2027”: the indicator each of these report questions measures: “People taking part”.',
      'The flow of “Spring 2027”: giving an owner who is not a member here, on arrival in “Panel”.',
      `The flow of “Spring 2027”: sharing out among the team “Assessors ${tag}”, on arrival in “Panel”.`,
      '“Spring 2027”: 1 reviewer who cannot review here.',
      `Saved views that look for a label or a person you do not have: “Panel mine ${tag}”.`,
    ]);
    const again = await exportOf(made.id, leadB);
    expect(again.views?.map(({ name }) => name)).toEqual([
      `Nobody has it ${tag}`,
      `To check ${tag}`,
    ]);
    expect(JSON.stringify(again.rounds[0]?.reportForm)).not.toContain('measures');
  });

  it('never leave a looser flow behind when a field cannot come', async () => {
    const { programme } = await setUpInA();
    const file = await exportOf(programme.id);
    // Only somebody who may change the settings can add a field.
    const made = await importAs(t.managerB, file);

    expect(await fieldKeys(leadB)).toEqual([]);
    expect(made.leftOut).toEqual(
      expect.arrayContaining([
        'Fields that only someone who can change your organisation’s settings can add: “Theme” and “Region”.',
        '“Spring 2027”: the field each of these questions saves its answer to: “Theme”.',
        'The flow of “Spring 2027”: the rule that starts some submissions in “Panel”, which tests something you do not have.',
        'The flow of “Spring 2027”: when the path from “Panel” to “Decision” needs sign-off, so it now always does.',
        'The flow of “Spring 2027”: the path from any stage to “Intake”, which tests something you do not have.',
        'The flow of “Spring 2027”: setting a field you do not have, on arrival in “Decision”.',
      ]),
    );
    const flow = await flowOf(t.tenantB, made.id);
    expect(flow['arrival']).toEqual([]);
    expect(flow['paths']).toEqual([
      expect.objectContaining({ label: 'Send to panel', signOff: 'never' }),
      expect.objectContaining({ signOff: 'always', signOffWhen: [] }),
    ]);
    const { rounds } = await exportOf(made.id, leadB);
    expect(JSON.stringify(rounds[0]?.applicationForm)).not.toContain('savesTo');
  });

  it('leave the funder’s own field as it is where it means something else', async () => {
    const { programme } = await setUpInA();
    await setFields(leadB, { ...theme, type: 'text', options: [] });
    const made = await importAs(leadB, await exportOf(programme.id));

    expect(made.leftOut).toContain('Fields you have already, set up in another way: “Theme”.');
    expect(await fieldKeys(leadB)).toEqual(['theme', 'region']);
    expect((await flowOf(t.tenantB, made.id))['arrival']).toEqual([]);
  });

  it('do not bring back a label the funder has archived', async () => {
    const { tag, programme } = await setUpInA();
    const own = await answer<{ id: string }>(
      t.send(leadB, 'POST', '/console/labels', { name: `check BUDGET ${tag}`, colour: null }),
      201,
    );
    await answer(t.send(leadB, 'POST', `/console/labels/${own.id}/archive`));
    const made = await importAs(leadB, await exportOf(programme.id));

    expect(made.leftOut).toContain(`Labels you have archived: “Check budget ${tag}”.`);
    expect(
      await rowsOf(t.tenantB, 'SELECT archived FROM grants.label WHERE lower(name) = lower($1)', [
        `Check budget ${tag}`,
      ]),
    ).toEqual([{ archived: true }]);
  });

  it('tell whoever retries an import to check what was left out', async () => {
    const { programme } = await setUpInA();
    const file = await exportOf(programme.id);
    const key = randomUUID();
    const first = await importAs(leadB, file, key);
    const second = await importAs(leadB, file, key);

    expect(second.id).toBe(first.id);
    expect(second.leftOut).toEqual([
      'This file had been imported a moment before. Check the business case, who is invited, flow, reviewers, labels, fields and saved views, because any that did not fit were left out.',
    ]);
  });

  it('are refused where the file names a stage it does not have, or two paths clash', async () => {
    const { programme } = await setUpInA();
    const file = await exportOf(programme.id);
    const [entry] = file.rounds;
    const paths = entry?.flow?.paths ?? [];
    const bad = [
      { ...entry, flow: { ...entry?.flow, paths: [{ ...paths[0], to: 'Nowhere' }] } },
      { ...entry, flow: { ...entry?.flow, paths: [paths[0], paths[0]] } },
      { ...entry, flow: { ...entry?.flow, paths: [{ ...paths[1], signOffWhen: [] }] } },
    ];
    for (const round of bad) {
      const refused = await t.send(leadB, 'POST', '/console/programme-files', {
        ...file,
        rounds: [round],
      });
      expect(refused.statusCode, refused.body).toBe(400);
    }
  });

  it('come from a file made before there were any', async () => {
    const { programme } = await setUpInA();
    const file = await exportOf(programme.id);
    const old = {
      format: file.format,
      formatVersion: file.formatVersion,
      programme: { ...file.programme, kind: undefined },
      emailTemplates: file.emailTemplates,
      rounds: file.rounds.map(({ round, stages, applicationForm, monitoringForm }) => ({
        round,
        stages,
        applicationForm,
        monitoringForm,
      })),
    };
    const made = await importAs(leadB, old);
    // Its form saves to a field this funder does not have.
    expect(made.leftOut).toEqual([
      '“Spring 2027”: the field each of these questions saves its answer to: “Theme”.',
    ]);
    const [round] = await rowsOf(
      t.tenantB,
      'SELECT flow, report_form FROM grants.round WHERE programme_id = $1',
      [made.id],
    );
    expect(round).toEqual({ flow: null, report_form: null });
  });

  it('hold a vote as it was set up, but not one that was cancelled', async () => {
    const { programme, round } = await setUpInA();
    const dropped = await answer<{ id: string }>(
      t.send(leadA, 'POST', `/console/rounds/${round.id}/votes`, { ...VOTE, title: 'Dropped' }),
      201,
    );
    await answer(t.send(leadA, 'POST', `/console/votes/${dropped.id}/move`, { to: 'cancelled' }));
    const file = await exportOf(programme.id);
    expect(file.rounds[0]?.votes).toEqual([VOTE]);

    const made = await importAs(leadB, file);
    expect(
      await rowsOf(
        t.tenantB,
        `SELECT v.title, v.status, v.created_by FROM grants.vote v
           JOIN grants.round r ON r.id = v.round_id WHERE r.programme_id = $1`,
        [made.id],
      ),
    ).toEqual([{ title: VOTE.title, status: 'draft', created_by: leadB.membershipId }]);
    expect((await exportOf(made.id, leadB)).rounds[0]?.votes).toEqual([VOTE]);
  });

  it('hold the business case only when asked, and bring it back as a draft', async () => {
    const { programme } = await setUpInA();
    // Asked for where none is written, there is still none.
    expect((await exportOf(programme.id, leadA, '?case=true')).case).toBeUndefined();
    const written = {
      activity: 'direct_charitable',
      need: 'Few places to play.',
      strategicFit: 'Our aim for families.',
      outcomes: 'More play.',
      indicators: '',
      risks: 'Rain.',
      budgetMinor: 5_000_000,
      sponsorId: leadA.membershipId,
      budgetHolderId: null,
    };
    await answer(
      t.send(leadA, 'PUT', `/console/programmes/${programme.id}/case`, {
        ...written,
        boardDecisionId: null,
      }),
    );
    expect((await exportOf(programme.id)).case).toBeUndefined();
    const file = await exportOf(programme.id, leadA, '?case=true');
    expect(file.case).toEqual(written);

    const again = await importAs(leadA, file);
    expect(again.leftOut).toEqual([]);
    expect(
      await answer(t.send(leadA, 'GET', `/console/programmes/${again.id}/case`)),
    ).toMatchObject({ status: 'draft', need: written.need, budgetMinor: 5_000_000 });

    const elsewhere = await importAs(leadB, file);
    expect(elsewhere.leftOut).toContain(
      'The business case’s sponsor, who cannot manage programmes here.',
    );
    expect((await exportOf(elsewhere.id, leadB, '?case=true')).case).toEqual({
      ...written,
      sponsorId: null,
    });
  });

  it('hold the answers in the funder’s own fields only when asked, and nothing that reaches a person', async () => {
    const cost = field('cost', 'Cost', { type: 'money', records: ['programme'] });
    const kind = { ...theme, records: ['grant', 'programme'] };
    await setFields(
      leadA,
      kind,
      cost,
      field('contact', 'Contact', { type: 'email', records: ['programme'] }),
    );
    const programme = await t.aProgramme();
    const url = (id: string) => `/console/programmes/${id}/fields`;
    const values = { theme: 'play', cost: 250_000 };
    await answer(
      t.send(leadA, 'PUT', url(programme.id), {
        values: { ...values, contact: 'someone@example.org' },
      }),
    );
    expect((await exportOf(programme.id)).fieldValues).toBeUndefined();
    const file = await exportOf(programme.id, leadA, '?values=true');
    expect(file.fieldValues).toEqual({ currency: 'GBP', values });

    const held = async (member: Member, id: string) =>
      (await answer<{ values: object }>(t.send(member, 'GET', url(id)))).values;
    const again = await importAs(leadA, file);
    expect(again.leftOut).toEqual([]);
    expect(await held(leadA, again.id)).toEqual(values);

    // One the other funder has set up in another way, and one in another currency, stay behind.
    await setFields(
      leadB,
      { ...kind, options: ['arts', 'sport'].map((key) => ({ key, label: key })) },
      cost,
    );
    const elsewhere = await importAs(leadB, {
      ...file,
      fieldValues: { ...file.fieldValues, currency: 'EUR' },
    });
    expect(elsewhere.leftOut).toContain(
      'What the programme had in these fields, which do not take it here: “Theme” and “Cost”.',
    );
    expect(await held(leadB, elsewhere.id)).toEqual({});
  });
});
