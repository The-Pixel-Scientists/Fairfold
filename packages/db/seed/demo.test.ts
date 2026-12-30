// SPDX-License-Identifier: AGPL-3.0-or-later

import { demoPersonas } from '@pixel-scientists/domain/auth';
import {
  checkEligibility,
  parseDefinition,
  tableTotals,
  validateAnswers,
} from '@pixel-scientists/domain/forms';
import { roles } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { reportForm } from './scenarios/demo/awards.ts';
import { hollinsea } from './scenarios/demo/hollinsea.ts';
import { grantsTo } from './scenarios/demo/fundedElsewhere.ts';
import { openGrants, recipientKey, stages, themes } from './scenarios/demo/openGrants.ts';
import { digitalDen, kinds, sharedContent } from './scenarios/demo/workspace.ts';
import { TRUSTEE } from './scenarios/demo/registers.ts';
import { dueOneMonthAfter } from './scenarios/demo/privacy.ts';
import { officerAnswers, officerForm } from './scenarios/demo/recruitment.ts';
import { denContacts, denVolunteers } from './scenarios/demo/denPeople.ts';
import { alike, normalised } from './scenarios/demo/screening.ts';
import { buddyForm, namedVolunteers } from './scenarios/demo/volunteers.ts';
import { syntheticEntries } from './scenarios/wave1/sanctions.ts';
import { personEmail } from './scenarios/wave1/write.ts';
import { applicantEmailOf, applicationsOf, emailOf, steadyId } from './scenario.ts';

/** Every account the demo seed writes, with the app its role belongs to, by address. */
const accounts = new Map<string, { tenant: string; app: string }>(
  [hollinsea, digitalDen].flatMap((tenant) => [
    ...tenant.staff.map(
      (member) =>
        [emailOf(tenant, member), { tenant: tenant.slug, app: roles[member[2]].app }] as const,
    ),
    ...applicationsOf(tenant).map(
      ({ applicant }) =>
        [applicantEmailOf(tenant, applicant), { tenant: tenant.slug, app: 'portal' }] as const,
    ),
    [personEmail(tenant, 'board', TRUSTEE), { tenant: tenant.slug, app: 'portal' }] as const,
  ]),
);

describe('the demo personas', () => {
  it.each(demoPersonas)('$id is an account the demo seed writes, in its tenant and app', (p) => {
    expect(accounts.get(p.email)).toEqual({ tenant: p.tenant, app: p.app });
  });

  it('are all at a .example address, which no one can receive mail at', () => {
    for (const { email } of demoPersonas) expect(email).toMatch(/@[a-z.]+\.example$/);
  });

  it('have different ids', () => {
    expect(new Set(demoPersonas.map(({ id }) => id)).size).toBe(demoPersonas.length);
  });
});

/** Every demo application with the form its round publishes, named by applicant and round. */
const applications = (hollinsea.programmes ?? []).flatMap((programme) =>
  programme.rounds.flatMap((round) => {
    const form = parseDefinition(round.form);
    return form.success
      ? (round.applications ?? []).map((application) => ({
          name: `${application.applicant.join(' ')}, ${round.title}`,
          form: form.data,
          application,
        }))
      : [];
  }),
);

describe('steadyId', () => {
  it('gives the same words the same id, and other words another', () => {
    const id = steadyId('hollinsea', 'Green Corners Fund', 'Winter 2026');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(steadyId('hollinsea', 'Green Corners Fund', 'Winter 2026')).toBe(id);
    expect(steadyId('hollinsea', 'Green Corners Fund', 'Winter 2027')).not.toBe(id);
  });
});

describe('the demo applications', () => {
  it('answer forms that publish', () => {
    for (const programme of hollinsea.programmes ?? []) {
      for (const round of programme.rounds) {
        if (round.form !== undefined) expect(parseDefinition(round.form).success).toBe(true);
      }
    }
    expect(applications.length).toBeGreaterThan(20);
  });

  it('include a prize and a staged challenge, each with one winner', () => {
    const kinds = (hollinsea.programmes ?? []).filter(
      ({ kind }) => kind === 'prize' || kind === 'challenge',
    );
    expect(kinds.map(({ kind }) => kind)).toEqual(['prize', 'challenge']);
    for (const programme of kinds) {
      const winners = programme.rounds
        .flatMap((round) => round.applications ?? [])
        .filter(({ decision }) => decision?.outcome === 'accepted');
      expect(winners).toHaveLength(1);
    }
  });

  it.each(applications)('$name answers its form as the API would take it', (each) => {
    const mode = each.application.submittedAt === undefined ? 'draft' : 'submit';
    expect(validateAnswers(each.form, each.application.answers, mode)).toEqual([]);
  });

  it.each(applications.filter(({ application }) => application.submittedAt !== undefined))(
    '$name was eligible when sent, with a budget that adds up to what it asks for',
    ({ form, application }) => {
      expect(checkEligibility(form, application.answers).status).toBe('eligible');
      // A prize or challenge entry asks for no amount: the prize is the round's.
      if (application.answers.f_amount === undefined) return;
      const asked = application.answers.f_amount as { amountMinor: number };
      const budget = form.sections
        .flatMap((section) => section.fields)
        .find((field) => field.id === 'f_budget');
      if (budget?.type !== 'table') throw new Error('The demo form has no budget table.');
      const rows = application.answers.f_budget as Record<string, unknown>[];
      expect(tableTotals(budget, rows)).toEqual({
        c_cost: { amountMinor: asked.amountMinor, currency: 'GBP' },
      });
      const { decision } = application;
      if (decision?.outcome === 'accepted') {
        expect(decision.amountMinor).toBeLessThanOrEqual(asked.amountMinor);
      }
    },
  );

  it('include a draft the eligibility questions stopped, and no other', () => {
    const stopped = applications.filter(
      ({ form, application }) => checkEligibility(form, application.answers).status === 'stopped',
    );
    expect(stopped.map(({ name }) => name)).toEqual(['Craig Middleton, Winter 2026']);
    expect(stopped[0]?.application.submittedAt).toBeUndefined();
  });
});

describe('the demo progress report form', () => {
  it('is a form the engine reads, and the seeded answers are valid on it', () => {
    const parsed = parseDefinition(reportForm);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(
      validateAnswers(
        parsed.data,
        {
          f_ontrack: 'yes',
          f_people: 12,
          f_goingwell: 'Thirty-four devices handed over since the café opened.',
        },
        'submit',
      ),
    ).toEqual([]);
  });
});

describe('the demo digital buddy form', () => {
  const answered = namedVolunteers.flatMap(({ name, stays }) =>
    stays.flatMap(({ answers }) =>
      answers === undefined ? [] : [{ name: name.join(' '), answers }],
    ),
  );

  it.each(answered)('takes the answers of $name', ({ answers }) => {
    const form = parseDefinition(buddyForm);
    expect(form.success).toBe(true);
    if (form.success) expect(validateAnswers(form.data, answers, 'submit')).toEqual([]);
  });
});

describe('the demo form for a community grants officer', () => {
  it('takes the answers of every candidate the seed writes', () => {
    const form = parseDefinition(officerForm);
    expect(form.success).toBe(true);
    if (!form.success) return;
    for (let index = 0; index < 16; index += 1) {
      expect(validateAnswers(form.data, officerAnswers(index), 'submit'), String(index)).toEqual(
        [],
      );
    }
  });
});

describe('a demo rights request’s due date', () => {
  it.each([
    ['2026-12-08', '2027-01-08'],
    ['2026-12-17', '2027-01-18'],
    ['2027-01-31', '2027-03-01'],
    ['2027-03-31', '2027-04-30'],
    ['2026-11-25', '2026-12-29'],
    ['2027-02-26', '2027-03-30'],
  ])('received on %s is due on %s, as the clock counts it', (received, due) => {
    expect(dueOneMonthAfter(received)).toBe(due);
  });

  it('counts only weekends for a funder with no days off', () => {
    expect(dueOneMonthAfter('2026-11-25', new Set())).toBe('2026-12-25');
  });
});

describe('the demo’s made-up sanctions list', () => {
  it('normalises names as the assure module does', async () => {
    // packages/db cannot depend on a module, so its normaliser is loaded by path.
    const { normaliseName } = (await import(
      new URL('../../../modules/assure/src/server/screening/normalise.ts', import.meta.url).href
    )) as { normaliseName: (name: string, kind: 'person' | 'organisation') => string };

    for (const { name, entryKind } of syntheticEntries) {
      const person = entryKind === 'individual';
      expect(normalised(name, person)).toBe(
        normaliseName(name, person ? 'person' : 'organisation'),
      );
    }
    expect(normalised('The Ravensholt & Co. Ltd', false)).toBe(
      normaliseName('The Ravensholt & Co. Ltd', 'organisation'),
    );
  });

  it('compares names as pg_trgm does', () => {
    // From SELECT similarity('word', 'two words') in PostgreSQL's own documentation.
    expect(alike('word', 'two words')).toBeCloseTo(0.363_636, 5);
    expect(alike('ellis dunholt', 'ellis dunholt')).toBe(1);
  });
});

describe('the demo charity’s people', () => {
  it('are the eighteen volunteers its profile and bids say it has', () => {
    expect(denVolunteers.filter(({ stage }) => stage === 'active')).toHaveLength(18);
  });

  it('start after they apply, and leave after they start', () => {
    for (const { applied, started, ended } of denVolunteers) {
      if (started !== undefined) expect(started).toBeGreaterThan(applied);
      if (ended !== undefined) expect(ended[0]).toBeGreaterThan(started ?? 0);
    }
  });

  it('have names nobody else there has', () => {
    const names = [
      ...denVolunteers.map(({ name }) => name.join(' ')),
      ...denContacts.map(({ person }) => person.join(' ')),
    ];
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('the demo charity’s profile', () => {
  // packages/db cannot depend on a module, so its contracts are loaded by path.
  const contracts = async () =>
    (await import(
      new URL('../../../modules/passport/src/contracts/index.ts', import.meta.url).href
    )) as {
      sharedContentSchema: { parse(value: unknown): unknown };
      defaultDocumentKinds: readonly {
        code: string;
        name: string;
        needed: boolean;
        lastsMonths: number | null;
      }[];
    };

  it('starts with the kinds of document every new profile has', async () => {
    const { defaultDocumentKinds } = await contracts();
    expect(kinds).toEqual(
      defaultDocumentKinds.map(({ code, name, needed, lastsMonths }) => [
        code,
        name,
        needed,
        lastsMonths,
      ]),
    );
  });

  it('was shared in the shape both sides keep', async () => {
    const { sharedContentSchema } = await contracts();
    expect(sharedContentSchema.parse(sharedContent())).toEqual(sharedContent());
  });
});

describe("the demo's open grants", () => {
  it('start from the themes and stages a new workspace gets', async () => {
    // packages/db cannot depend on a module, so its list is loaded by path.
    const path = new URL('../../../modules/atlas/src/server/defaults.ts', import.meta.url).href;
    const { usualThemes, usualStages } = (await import(path)) as {
      usualThemes: readonly { name: string; description: string; words: readonly string[] }[];
      usualStages: readonly { name: string; closes: boolean }[];
    };
    expect(themes).toEqual(
      usualThemes.map(({ name, description, words }) => [name, description, words]),
    );
    expect(stages).toEqual(usualStages.map(({ name, closes }) => [name, closes]));
  });

  it('are the same every time, each with its own reference, and never say who a person is', () => {
    const grants = openGrants();
    expect(openGrants()).toEqual(grants);
    expect(new Set(grants.map((grant) => grant['grant_ref'])).size).toBe(grants.length);
    const people = grants.filter((grant) => grant['recipient_kind'] === 'individual');
    expect(people.length).toBeGreaterThan(5);
    for (const { recipient_name, title, description } of people) {
      expect([recipient_name, title, description]).toEqual([null, null, null]);
    }
  });

  it('name a recipient as the loader does, and give its numbers as its register writes them', async () => {
    const path = new URL('../../../modules/atlas/src/contracts/recipients.ts', import.meta.url);
    const { nameKey, recipientNumbers } = (await import(path.href)) as {
      nameKey: (name: string) => string | null;
      recipientNumbers: (published: Record<string, string | null>) => {
        charity: string | null;
        company: string | null;
      };
    };
    for (const name of ['The Women’s Centre (North) Ltd', 'Café & Co. CIC', 'Ambleford Brass Band'])
      expect(recipientKey(name)).toBe(nameKey(name));
    const known = [
      ['Low Fellgate Youth Project', 'NF2 7XL', ['GB-CHC-1999980', 'GB-COH-90999950']],
      ['Hollinsea Sea Cadets', 'NF2 8TB', ['GB-CHC-1999986']],
      ['Ambleford Night Shelter', 'NF5 2BU', ['GB-NIC-192331']],
      ['Pennywell Baby Bank', 'NF4 4XN', ['GB-SC-SC091036']],
      ['Edderby Orchard Society', 'NF8 3LR', []],
    ] as const;
    const grants = [
      ...openGrants(),
      ...grantsTo(known.map(([name, postcode, ids]) => ({ name, postcode, ids }))),
    ];
    expect(new Set(grants.map((grant) => grant['grant_ref'])).size).toBe(grants.length);
    for (const grant of grants) {
      const name = grant['recipient_name'];
      expect(grant['recipient_key']).toBe(typeof name === 'string' ? nameKey(name) : null);
      const ref = grant['recipient_ref'];
      if (typeof ref !== 'string' || !ref.startsWith('GB-')) continue;
      const { charity, company } = recipientNumbers({
        ref,
        charityNumber: null,
        companyNumber: null,
      });
      if (charity !== null) expect(grant['recipient_charity']).toBe(charity);
      if (company !== null) expect(grant['recipient_company']).toBe(company);
    }
  });

  it('leave a whole year with nothing for the group whose application visitors open', () => {
    const days = grantsTo([
      { name: 'Low Fellgate Youth Project', postcode: 'NF2 7XL', ids: ['GB-CHC-1999980'] },
    ])
      .filter(
        (grant) =>
          grant['recipient_charity'] === 'GB-CHC-1999980' || grant['recipient_company'] !== null,
      )
      .map((grant) => Date.parse(String(grant['awarded_on'])) / 86_400_000)
      .sort((a, b) => a - b);
    expect(days).toHaveLength(14);
    // Two years and a day holds a whole financial year, whenever the demo is filled.
    expect(
      Math.max(...days.slice(1).map((day, index) => day - (days[index] ?? 0))),
    ).toBeGreaterThan(731);
  });
});
