// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Builds each demo application's answers to form.ts from what hollinsea.ts
// says about it, so that every application reads like one a real group would
// send. The parts every form fills the same way are made here: contact
// details from the applicant, the board from invented names, the amount
// asked for from the budget's total, and the project's total cost from that
// plus what other funders give. All of it is invented: phone numbers are in
// Ofcom's ranges for drama (0191 498 0xxx), websites end in .example.

import { parseDefinition } from '@pixel-scientists/domain/forms';

import type { CostType, Group, Policy, Town } from './form.ts';

const DAY = 86_400_000;

/** The date `days` from the day the seed runs. */
export const dateFromSeeding = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

const money = (pounds: number) => ({ amountMinor: Math.round(pounds * 100), currency: 'GBP' });

type Likelihood = 'low' | 'medium' | 'high';

/** Digital Inclusion's own questions. */
export interface Online {
  readonly barriers: readonly string[];
  /** How many devices, whether people keep or borrow them, and whether they are wiped. */
  readonly devices?: readonly [count: number, model: 'keep' | 'borrow' | 'both', wiped: boolean];
  readonly framework: boolean;
  readonly aftercare: string;
}

/** Skills for Tomorrow's own questions. */
export interface Skills {
  readonly skills: readonly string[];
  readonly level: 'first' | 'building' | 'advanced';
  readonly qualification?: string;
  readonly pathway: string;
  readonly employers?: string;
}

/** What one application says, beyond who sent it and what it is called. */
export interface Detail {
  /** The applicant's role, given as the contact's and the declaration's. */
  readonly role: string;
  /** Set only where it differs from the organisation's legal form. */
  readonly orgType?: string;
  /** The year it was set up. */
  readonly founded: number;
  readonly staff: number;
  readonly volunteers: number;
  /** In pounds, like every amount here. */
  readonly income: number;
  readonly reserves?: number;
  readonly purpose: string;
  readonly policies: readonly Policy[];
  readonly website?: boolean;
  readonly contactBy?: 'email' | 'phone' | 'either';
  readonly access?: string;
  /** What earlier work achieved, where the group has done this before. */
  readonly sofar?: string;
  readonly need: string;
  readonly activities: string;
  readonly towns: readonly Town[];
  /** Days from seeding to the start, and the project's length in months. */
  readonly starts: number;
  readonly months: number;
  readonly partners?: readonly (readonly [name: string, role: string, agreed: boolean])[];
  readonly people: number;
  readonly groups: readonly Group[];
  readonly reach: string;
  readonly together: string;
  readonly voice: string;
  readonly focus: Online | Skills;
  readonly outcomes: readonly (readonly [change: string, measure: string, people: number])[];
  readonly lasting: string;
  readonly learning?: string;
  /** What the grant pays for: its total is the amount asked for. */
  readonly budget: readonly (readonly [item: string, type: CostType, pounds: number])[];
  readonly others?: readonly (readonly [
    funder: string,
    pounds: number,
    status: 'confirmed' | 'applied' | 'planned',
  ])[];
  readonly inKind?: string;
  readonly vat?: boolean;
  /** How the group keeps people safe, where it works with children or adults at risk. */
  readonly safeguarding?: string;
  readonly risks?: readonly (readonly [risk: string, likely: Likelihood, plan: string])[];
  readonly heard?: string;
}

/** Who sends it, for which group, and what it is called. */
export interface Sender {
  readonly applicant: readonly [givenName: string, familyName: string];
  readonly email: string;
  readonly organisation: {
    readonly name: string;
    readonly legalForm: string;
    readonly addressLine1: string;
    readonly town: string;
    readonly postcode: string;
    /** ISO 3166-1 alpha-2; the UK when not given. */
    readonly countryCode?: string;
  };
  readonly title: string;
  readonly summary: string;
}

const given = [
  'Alison',
  'Brian',
  'Carol',
  'Derek',
  'Elaine',
  'Frank',
  'Gillian',
  'Harry',
  'Irene',
  'Joe',
  'Kath',
  'Lewis',
  'Maureen',
  'Neil',
  'Olive',
  'Paul',
  'Rachel',
  'Stuart',
  'Tracey',
  'Usman',
  'Val',
  'Wendy',
  'Yusuf',
  'Zara',
] as const;

const family = [
  'Atkinson',
  'Bell',
  'Common',
  'Dixon',
  'Elliott',
  'Fenwick',
  'Gibson',
  'Hall',
  'Iley',
  'Jobling',
  'Kell',
  'Lister',
  'Moffat',
  'Nesbitt',
  'Ord',
  'Potts',
  'Reay',
  'Scott',
  'Turnbull',
  'Usher',
  'Waugh',
  'Younger',
] as const;

const boardRoles = ['chair', 'treasurer', 'secretary', 'vicechair', 'member', 'member'] as const;

const strengths = [
  'Finance and accounts',
  'Lives locally and knows everyone',
  'Youth work',
  'Teaching',
  'Law',
  'Volunteering and HR',
  'Fundraising',
  'Has used our services',
  'IT and digital',
  'Health and social care',
  'Runs a local business',
  'Community organising',
] as const;

let boardSeed = 0;

/** An invented board of `size`, no two people sharing a name, with what each brings. */
function board(size: number) {
  boardSeed += 1;
  return Array.from({ length: size }, (_, index) => {
    const n = boardSeed * 7 + index * 5;
    return {
      c_name: `${given[n % given.length] ?? 'Alex'} ${family[(n * 3 + boardSeed) % family.length] ?? 'Hall'}`,
      c_role: boardRoles[index] ?? 'member',
      c_brings: strengths[(boardSeed * 5 + index * 7) % strengths.length] ?? 'Local knowledge',
    };
  });
}

let phoneSeed = 100;

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Every answer the application gives, before any section a draft has not reached is taken out. */
export function answersFor(sender: Sender, detail: Detail): Record<string, unknown> {
  const { applicant, organisation } = sender;
  const name = `${applicant[0]} ${applicant[1]}`;
  phoneSeed += 13;
  const asked = detail.budget.reduce((sum, [, , pounds]) => sum + pounds, 0);
  const others = detail.others ?? [];
  const total = others.reduce((sum, [, pounds]) => sum + pounds, asked);
  const { focus } = detail;
  const focusAnswers =
    'barriers' in focus
      ? {
          f_barriers: focus.barriers,
          f_givesdevices: focus.devices !== undefined,
          ...(focus.devices && {
            f_devices: focus.devices[0],
            f_devicemodel: focus.devices[1],
            f_wipe: focus.devices[2],
          }),
          f_framework: focus.framework,
          f_aftercare: focus.aftercare,
        }
      : {
          f_skills: focus.skills,
          f_level: focus.level,
          f_qualification: focus.qualification !== undefined,
          ...(focus.qualification !== undefined && { f_qualname: focus.qualification }),
          f_pathway: focus.pathway,
          f_employers: focus.employers !== undefined,
          ...(focus.employers !== undefined && { f_employerhow: focus.employers }),
        };
  return {
    f_area: true,
    f_orgtype: detail.orgType ?? organisation.legalForm,
    f_bank: true,
    f_governing: true,
    f_started: false,

    f_orgname: organisation.name,
    f_address: {
      line1: organisation.addressLine1,
      town: organisation.town,
      postcode: organisation.postcode,
      country: organisation.countryCode ?? 'GB',
    },
    ...(detail.website !== false && { f_site: `https://www.${slug(organisation.name)}.example` }),
    f_founded: `${String(detail.founded)}-${String((detail.founded % 12) + 1).padStart(2, '0')}-01`,
    f_purpose: detail.purpose,
    f_staff: detail.staff,
    f_volunteers: detail.volunteers,
    f_income: money(detail.income),
    ...(detail.reserves !== undefined && { f_reserves: money(detail.reserves) }),
    f_policies: detail.policies,
    f_board: board(detail.staff > 5 ? 6 : detail.volunteers > 20 ? 5 : 4),

    f_contactname: name,
    f_contactrole: detail.role,
    f_email: sender.email,
    f_phone: `0191 498 0${String(phoneSeed % 1000).padStart(3, '0')}`,
    f_contactby: detail.contactBy ?? 'email',
    ...(detail.access !== undefined && { f_access: detail.access }),

    f_title: sender.title,
    f_summary: sender.summary,
    f_existing: detail.sofar !== undefined,
    ...(detail.sofar !== undefined && { f_sofar: detail.sofar }),
    f_need: detail.need,
    f_activities: detail.activities,
    f_towns: detail.towns,
    f_start: dateFromSeeding(detail.starts),
    f_end: dateFromSeeding(detail.starts + Math.round(detail.months * 30.4)),
    ...(detail.partners && {
      f_partners: detail.partners.map(([partner, role, agreed]) => ({
        c_name: partner,
        c_role: role,
        c_agreed: agreed ? 'agreed' : 'talking',
      })),
    }),

    f_people: detail.people,
    f_groups: detail.groups,
    f_reach: detail.reach,
    f_together: detail.together,
    f_voice: detail.voice,

    ...focusAnswers,

    f_outcomes: detail.outcomes.map(([change, measure, people]) => ({
      c_change: change,
      c_measure: measure,
      c_target: people,
    })),
    f_lasting: detail.lasting,
    ...(detail.learning !== undefined && { f_learning: detail.learning }),

    f_budget: detail.budget.map(([item, type, pounds]) => ({
      c_item: item,
      c_type: type,
      c_cost: money(pounds),
    })),
    f_amount: money(asked),
    f_total: money(total),
    f_otherfunding: others.length > 0,
    ...(others.length > 0 && {
      f_funders: others.map(([funder, pounds, status]) => ({
        c_funder: funder,
        c_amount: money(pounds),
        c_status: status,
      })),
    }),
    ...(detail.inKind !== undefined && { f_inkind: detail.inKind }),
    f_vat: detail.vat ?? false,

    f_vulnerable: detail.safeguarding !== undefined,
    ...(detail.safeguarding !== undefined && {
      f_safeguarding: detail.safeguarding,
      f_dbs: true,
    }),
    ...(detail.risks && {
      f_risks: detail.risks.map(([risk, likely, plan]) => ({
        c_risk: risk,
        c_likely: likely,
        c_plan: plan,
      })),
    }),

    f_confirm: ['true', 'authority', 'report', 'repay'],
    f_declname: name,
    f_declrole: detail.role,
    ...(detail.heard !== undefined && { f_heard: detail.heard }),
  };
}

/** Only the answers in the first `sections` sections of `form`: how far a draft has got. */
export function upToSection(
  form: unknown,
  answers: Readonly<Record<string, unknown>>,
  sections: number,
): Record<string, unknown> {
  const parsed = parseDefinition(form);
  if (!parsed.success) throw new Error('A demo round’s form is not a valid form.');
  const reached = new Set(
    parsed.data.sections.slice(0, sections).flatMap((section) => section.fields.map((f) => f.id)),
  );
  return Object.fromEntries(Object.entries(answers).filter(([id]) => reached.has(id)));
}
