// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The other side of the demo (#364, ADR 0084): Brantmoor Digital Den, the
// charity Jordan Heslop applies for, with a Fairfold workspace of its own.
// Priya Ramsden keeps its Organisation Profile there: what it is, its
// trustees, three years of figures, and its documents, one of them past its
// date, one running out and one never filed. Its bids are in bids.ts, and its
// volunteers, members and contacts in denPeople.ts.
//
// Hollinsea Community Foundation asks for profiles. The Den's went with
// Jordan's Digital Inclusion application, before the safeguarding policy was
// renewed, so the funder's copy shows the older one. A second request, for
// the yearly check on grant holders, is open in the Den's workspace and
// waits for Priya to approve it. Jordan's half-written Skills for Tomorrow
// application has no request yet, so a visitor can get a code there and
// open it as Priya.
//
// No file is stored: the demo's seed has no storage to write to. Each has the
// size and hash of an example page, which the file service makes again when
// somebody opens the document (ADR 0094).

import { createHash, randomBytes } from 'node:crypto';

import { exampleDocument } from '@pixel-scientists/domain/files';
import type pg from 'pg';

import { dramaPhone, inventedIdentifier } from '../../synthetic.ts';
import { addPerson, type PartWriter, type Wave1Tenant } from '../wave1/write.ts';
import { writeBids } from './bids.ts';
import { writeDenPeople } from './denPeople.ts';
import { writeCharityMap } from './openGrants.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
const dateOn = (days: number) => at(days).toISOString().slice(0, 10);

const PRIYA = ['Priya', 'Ramsden', 'tenant_admin'] as const;
const CONNOR = ['Connor', 'Brough', 'bid_manager'] as const;
const NAME = 'Brantmoor Digital Den';
const FUNDER = 'Hollinsea Community Foundation';

export const digitalDen: Wave1Tenant = {
  slug: 'digitalden',
  name: NAME,
  theme: { brandColour: '#0f6b5c', preset: 'standard' },
  tools: ['passport', 'finder', 'atlas', 'crm', 'volunteers', 'membership'],
  staff: [PRIYA, CONNOR],
};

/** The kinds a new profile starts with (modules/passport/src/contracts/documents.ts). */
export const kinds: readonly (readonly [
  code: string,
  name: string,
  needed: boolean,
  lastsMonths: number | null,
])[] = [
  ['governing_document', 'Governing document', true, null],
  ['annual_accounts', 'Annual accounts', true, null],
  ['budget', 'Budget', false, 12],
  ['safeguarding_policy', 'Safeguarding policy', true, 12],
  ['equality_policy', 'Equality and diversity policy', true, 36],
  ['data_protection_policy', 'Data protection policy', false, 24],
  ['health_and_safety_policy', 'Health and safety policy', false, 24],
  ['complaints_policy', 'Complaints policy', false, 36],
  ['conflicts_policy', 'Conflicts of interest policy', false, 36],
  ['reserves_policy', 'Reserves policy', false, 12],
  ['risk_register', 'Risk register', false, 12],
  ['insurance_certificate', 'Insurance certificate', true, 12],
  ['bank_statement', 'Bank statement', true, 6],
];

interface Version {
  readonly file: string;
  /** Days from seeding. */
  readonly added: number;
  readonly approved?: number;
  readonly expires?: number;
  readonly note?: string;
}

/** What the Den has filed. No bank statement, which a profile needs. */
const documents: readonly (readonly [code: string, title: string, versions: readonly Version[]])[] =
  [
    [
      'governing_document',
      'Constitution',
      [{ file: 'Constitution, adopted 2020.pdf', added: -210, approved: -2_290 }],
    ],
    [
      'annual_accounts',
      'Accounts and trustees’ report, last year',
      [{ file: 'Accounts, independently examined.pdf', added: -150, approved: -160 }],
    ],
    [
      'safeguarding_policy',
      'Safeguarding children and adults policy',
      [
        { file: 'Safeguarding policy.pdf', added: -205, approved: -380, expires: -15 },
        {
          file: 'Safeguarding policy, reviewed.pdf',
          added: -18,
          approved: -20,
          expires: 345,
          note: 'Adds how we check volunteers under 18, after the trustees’ review.',
        },
      ],
    ],
    [
      'equality_policy',
      'Equality and diversity policy',
      [
        {
          file: 'Equality policy.pdf',
          added: -205,
          approved: -1_075,
          expires: 21,
          note: 'On the agenda for the next trustees’ meeting.',
        },
      ],
    ],
    [
      'insurance_certificate',
      'Public liability insurance',
      [{ file: 'Insurance certificate.pdf', added: -204, approved: -377, expires: -12 }],
    ],
    [
      'data_protection_policy',
      'Data protection and device wiping policy',
      [{ file: 'Data protection policy.pdf', added: -203, approved: -260, expires: 470 }],
    ],
    [
      'risk_register',
      'Risk register',
      [{ file: 'Risk register.pdf', added: -61, approved: -64, expires: 301 }],
    ],
  ];

const details = {
  otherName: 'The Den',
  legalForm: 'Charitable incorporated organisation',
  // The number Hollinsea has on record for the Den (writeIdentifiers in working.ts), or its
  // copy of this profile would say that it may be from a different organisation.
  charityNumber: inventedIdentifier('GB-CHC', 99_999),
  companyNumber: null,
  foundedOn: '2020-09-14',
  purpose:
    'To give people in Brantmoor and the villages around it the devices, skills and confidence to get online.',
  activities:
    'We collect, wipe and refurbish donated computers and get them to people who need them, and we teach basic digital skills from our shopfront on Pit Row. Most of our refurbishing is done by young volunteers, alongside retired IT workers.',
  beneficiaries:
    'Families without a computer at home, older people, job seekers and young people who want a start in IT.',
  worksIn: 'Brantmoor, Low Fellgate and Edderby Colliery',
};

const contact = {
  email: 'hello@digitalden.example',
  phone: dramaPhone(641),
  website: 'https://digitalden.example',
  addressLine1: '3 Pit Row',
  addressLine2: null,
  town: 'Brantmoor',
  postcode: 'NF3 2LT',
  country: 'GB',
};

/** Newest first, in pounds. A year ends on 31 March. */
const years = [
  { back: 0, income: 54_000, spending: 51_200, reserves: 8_000, employees: 2, volunteers: 18 },
  { back: 1, income: 46_500, spending: 47_900, reserves: 5_200, employees: 2, volunteers: 14 },
  { back: 2, income: 31_800, spending: 27_400, reserves: 6_600, employees: 1, volunteers: 11 },
] as const;

const lastMarch = (back: number): string => {
  const now = new Date();
  const year = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${String(year - back)}-03-31`;
};

const account = { accountName: NAME, bankName: 'Coastline Community Bank', lastFour: '4417' };

const extraDetails = [
  {
    label: 'How we keep donated data safe',
    answer: 'Every drive is wiped to a recognised standard before anybody opens the machine.',
  },
  { label: 'Accessibility of our premises', answer: 'Step-free, with an accessible toilet.' },
];

interface Serving {
  readonly name: readonly [string, string];
  readonly role: string;
  readonly trustee?: boolean;
  readonly contact?: boolean;
  readonly signatory?: boolean;
  readonly started: string;
  readonly ended?: string;
}

const people: readonly Serving[] = [
  {
    name: ['Maureen', 'Thirlwell'],
    role: 'Chair',
    trustee: true,
    signatory: true,
    started: '2020-09-14',
  },
  {
    name: ['Colin', 'Ashby'],
    role: 'Treasurer',
    trustee: true,
    signatory: true,
    started: '2021-04-12',
  },
  { name: ['Farida', 'Osman'], role: 'Trustee', trustee: true, started: '2022-10-03' },
  { name: ['Ryan', 'Elstob'], role: 'Trustee', trustee: true, started: '2024-05-20' },
  { name: ['Jordan', 'Heslop'], role: 'Coordinator', contact: true, started: '2020-09-14' },
  {
    name: ['Gwen', 'Lister'],
    role: 'Secretary',
    trustee: true,
    started: '2020-09-14',
    ended: '2024-05-20',
  },
];

/** What Hollinsea asks a group for when it applies. */
const asked = {
  sections: ['details', 'contact', 'people', 'figures', 'bank'],
  documents: [
    { code: 'governing_document', name: 'Governing document', needed: true },
    { code: 'annual_accounts', name: 'Annual accounts', needed: true },
    { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true },
    { code: 'equality_policy', name: 'Equality and diversity policy', needed: false },
  ],
};

/** What it asks a grant holder for each year. */
const yearly = {
  sections: ['details', 'people', 'figures'],
  documents: [
    { code: 'annual_accounts', name: 'Annual accounts', needed: true },
    { code: 'insurance_certificate', name: 'Insurance certificate', needed: true },
    { code: 'bank_statement', name: 'Bank statement', needed: false },
  ],
};

/** Everything a share of `asked` says, as the server writes it (modules/passport/src/server/content.ts). */
export const sharedContent = () => ({
  name: NAME,
  details,
  contact,
  figures: years.map((year) => ({
    endedOn: lastMarch(year.back),
    currency: 'GBP',
    incomeMinor: year.income * 100,
    spendingMinor: year.spending * 100,
    reservesMinor: year.reserves * 100,
    employees: year.employees,
    volunteers: year.volunteers,
    accountsChecked: 'examined',
  })),
  bank: [account],
  extraDetails: null,
});

/** Sets the tenant whose rows the next statements write, for the rest of the transaction. */
async function actIn(client: pg.ClientBase, tenantId: string): Promise<void> {
  // nosemgrep: tps-tenant-setting-only-in-tenant-context -- the seed runs as migrator against a checked database, setting each tenant it wrote transaction-locally (ADR 0003)
  await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenantId]);
}

/** A file already found clean: the example page of its name, which is stored nowhere (ADR 0094). */
async function addFile(
  { client, insert, tenantId }: PartWriter,
  name: string,
  by: string,
): Promise<string> {
  const page = exampleDocument(name);
  const id = await insert('app.file', {
    tenant_id: tenantId,
    name,
    content_type: 'application/pdf',
    size_bytes: page.length,
    created_by: by,
  });
  await client.query(
    `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1`,
    [id, createHash('sha256').update(page).digest(), `clean/${tenantId}/${id}`],
  );
  return id;
}

interface Filed {
  readonly document: string;
  readonly title: string;
  readonly versions: readonly (Version & { readonly id: string })[];
}

interface Kept {
  /** By the code of their kind. */
  readonly documents: ReadonlyMap<string, Filed>;
  readonly people: readonly (Serving & { readonly id: string })[];
}

/** The Den's own profile, in its own workspace. */
async function writeProfile(den: PartWriter): Promise<Kept> {
  const { client, insert, tenantId } = den;
  const priya = den.member('tenant_admin');
  const by = (days: number) => ({
    created_by: priya,
    updated_by: priya,
    created_at: at(days),
    updated_at: at(days),
  });
  const files = new Map<string, string>();
  for (const [, , versions] of documents) {
    for (const { file } of versions) files.set(file, await addFile(den, file, priya));
  }

  const filed = new Map<string, Filed>();
  const serving: (Serving & { id: string })[] = [];
  const tables = [
    'document_kind',
    'profile',
    'extra_detail',
    'profile_person',
    'document',
    'document_version',
    'profile_year',
    'bank_evidence',
  ];
  await backdated(
    client,
    tables.flatMap((table) => [
      [`passport.${table}`, 'set_created_at'] as const,
      [`passport.${table}`, 'set_updated_at'] as const,
    ]),
    async () => {
      const kindIds = new Map<string, string>();
      for (const [position, [code, name, needed, lasts]] of kinds.entries()) {
        kindIds.set(
          code,
          await insert('passport.document_kind', {
            tenant_id: tenantId,
            code,
            name,
            needed,
            lasts_months: lasts,
            position,
            ...by(-212),
          }),
        );
      }
      await insert('passport.profile', {
        tenant_id: tenantId,
        name: NAME,
        other_name: details.otherName,
        legal_form: details.legalForm,
        charity_number: details.charityNumber,
        founded_on: details.foundedOn,
        purpose: details.purpose,
        activities: details.activities,
        beneficiaries: details.beneficiaries,
        works_in: details.worksIn,
        email: contact.email,
        phone: contact.phone,
        website: contact.website,
        address_line1: contact.addressLine1,
        address_town: contact.town,
        address_postcode: contact.postcode,
        confirmed_at: at(-62),
        confirmed_by: priya,
        ...by(-212),
      });
      for (const [position, { label, answer }] of extraDetails.entries()) {
        await insert('passport.extra_detail', {
          tenant_id: tenantId,
          label,
          answer,
          position,
          ...by(-200),
        });
      }
      for (const each of people) {
        const id = await addPerson(
          den,
          each.name,
          `${each.name.join('.')}@${den.tenant.slug}.example`.toLowerCase(),
        );
        serving.push({ ...each, id });
        await insert('passport.profile_person', {
          tenant_id: tenantId,
          person_id: id,
          role: each.role,
          is_trustee: each.trustee ?? false,
          is_main_contact: each.contact ?? false,
          is_signatory: each.signatory ?? false,
          started_on: each.started,
          ended_on: each.ended ?? null,
          ...by(-210),
        });
      }
      for (const [code, title, versions] of documents) {
        const first = versions[0]?.added ?? 0;
        const document = await insert('passport.document', {
          tenant_id: tenantId,
          kind_id: kindIds.get(code),
          title,
          ...by(first),
        });
        const kept: (Version & { id: string })[] = [];
        for (const [index, version] of versions.entries()) {
          const id = await insert('passport.document_version', {
            tenant_id: tenantId,
            document_id: document,
            number: index + 1,
            file_id: files.get(version.file),
            approved_on: version.approved === undefined ? null : dateOn(version.approved),
            expires_on: version.expires === undefined ? null : dateOn(version.expires),
            note: version.note ?? null,
            ...by(version.added),
          });
          kept.push({ ...version, id });
        }
        filed.set(code, { document, title, versions: kept });
      }
      for (const year of years) {
        await insert('passport.profile_year', {
          tenant_id: tenantId,
          ended_on: lastMarch(year.back),
          currency: 'GBP',
          income_minor: year.income * 100,
          spending_minor: year.spending * 100,
          reserves_minor: year.reserves * 100,
          employees: year.employees,
          volunteers: year.volunteers,
          accounts_checked: 'examined',
          document_id: year.back === 0 ? filed.get('annual_accounts')?.document : null,
          ...by(-150),
        });
      }
      await insert('passport.bank_evidence', {
        tenant_id: tenantId,
        account_name: account.accountName,
        bank_name: account.bankName,
        last_four: account.lastFour,
        ...by(-148),
      });
    },
  );
  return { documents: filed, people: serving };
}

interface Request {
  readonly id: string;
  readonly purpose: string;
}

interface Asks {
  readonly answered: Request;
  readonly waiting: Request;
}

/** What Hollinsea asks for, of whom, and how it stands. */
async function writeRequests(funder: PartWriter): Promise<Asks | null> {
  const { client, insert, tenantId } = funder;
  const manager = funder.member('programme_manager');
  const officer = funder.member('due_diligence_officer');
  const { rows } = await client.query<{ name: string; id: string; application: string | null }>(
    `SELECT DISTINCT ON (o.name) o.name, o.id,
            (SELECT a.id FROM grants.application a JOIN grants.round r ON r.id = a.round_id
              WHERE a.organisation_id = o.id AND r.title = 'Autumn 2026'
              ORDER BY a.id LIMIT 1) AS application
       FROM party.organisation o
      WHERE o.name = ANY ($1)
      ORDER BY o.name, o.id`,
    [[NAME, 'Low Fellgate Youth Project', 'Kettlewick Library Friends', 'Hollinsea Makerspace']],
  );
  const groups = new Map(rows.map((row) => [row.name, row]));
  const den = groups.get(NAME);
  if (den === undefined) return null;

  const template = (name: string, set: typeof asked, forApplicants: boolean, days: number) =>
    insert('passport.request_template', {
      tenant_id: tenantId,
      name,
      sections: set.sections,
      documents: JSON.stringify(set.documents),
      for_applicants: forApplicants,
      created_by: manager,
      updated_by: manager,
      created_at: at(days),
      updated_at: at(days),
    });
  const request = (row: {
    organisation: string;
    application?: string | null;
    purpose: string;
    set: typeof asked;
    days: number;
    closes: number;
    by: string;
    opened?: number;
    answered?: number;
    status?: string;
  }) =>
    insert('passport.profile_request', {
      tenant_id: tenantId,
      organisation_id: row.organisation,
      application_id: row.application ?? null,
      purpose: row.purpose,
      sections: row.set.sections,
      documents: JSON.stringify(row.set.documents),
      closes_on: dateOn(row.closes),
      status: row.status ?? 'open',
      opened_at: row.opened === undefined ? null : at(row.opened),
      answered_at: row.answered === undefined ? null : at(row.answered),
      created_by: row.by,
      updated_by: row.by,
      created_at: at(row.days),
      updated_at: at(row.answered ?? row.opened ?? row.days),
      // A code nobody was ever given: a new one can be made on the request's page.
      ...(row.opened === undefined && row.status === undefined
        ? {
            token_hash: createHash('sha256').update(randomBytes(32)).digest(),
            token_expires_at: at(row.closes),
          }
        : {}),
    });

  let asks: Asks | null = null;
  await backdated(
    client,
    ['request_template', 'profile_request'].flatMap((table) => [
      [`passport.${table}`, 'set_created_at'] as const,
      [`passport.${table}`, 'set_updated_at'] as const,
    ]),
    async () => {
      await template('With an application', asked, true, -80);
      await template('Yearly check on grant holders', yearly, false, -30);
      const first = 'Digital Inclusion Fund, Autumn 2026';
      const check = 'Yearly check on grant holders';
      const answered = await request({
        organisation: den.id,
        application: den.application,
        purpose: first,
        set: asked,
        days: -48,
        opened: -47,
        answered: -46,
        closes: -18,
        status: 'received',
        by: manager,
      });
      const waiting = await request({
        organisation: den.id,
        purpose: check,
        set: yearly,
        days: -6,
        opened: -4,
        closes: 15,
        by: officer,
      });
      asks = {
        answered: { id: answered, purpose: first },
        waiting: { id: waiting, purpose: check },
      };
      const others = [
        ['Low Fellgate Youth Project', first, asked, -3, 27],
        ['Kettlewick Library Friends', check, yearly, -6, 15],
        ['Hollinsea Makerspace', check, yearly, -45, -5],
      ] as const;
      for (const [name, purpose, set, days, closes] of others) {
        const group = groups.get(name);
        if (group === undefined) continue;
        await request({
          organisation: group.id,
          application: purpose === first ? group.application : null,
          purpose,
          set,
          days,
          closes,
          by: officer,
        });
      }
    },
  );
  return asks;
}

/** The two shares as the Den keeps them: one that went, one waiting for a yes. */
async function writeShares(den: PartWriter, funderId: string, asks: Asks, kept: Kept) {
  const { client, insert, tenantId } = den;
  const priya = den.member('tenant_admin');
  const parts: { id: string; code: string; version: Version | null }[] = [];
  await backdated(
    client,
    [
      ['passport.funder_connection', 'set_created_at'],
      ['passport.funder_connection', 'set_updated_at'],
      ['passport.share', 'set_updated_at'],
      // It would date the decision today.
      ['passport.share', 'keep_share'],
    ],
    async () => {
      const connection = await insert('passport.funder_connection', {
        tenant_id: tenantId,
        funder_tenant_id: funderId,
        funder_name: FUNDER,
        created_by: priya,
        updated_by: priya,
        created_at: at(-47),
        updated_at: at(-47),
      });
      const open = (request: Request, set: typeof asked, days: number, closes: number) =>
        insert('passport.share', {
          tenant_id: tenantId,
          connection_id: connection,
          request_id: request.id,
          purpose: request.purpose,
          asked_sections: set.sections,
          asked_documents: JSON.stringify(set.documents),
          closes_on: dateOn(closes),
          sections: set.sections,
          opened_at: at(days),
          opened_by: priya,
          updated_at: at(days),
          updated_by: priya,
        });

      const gone = await open(asks.answered, asked, -47, -18);
      const serving = kept.people.filter(({ ended }) => ended === undefined);
      for (const [position, each] of serving.entries()) {
        await insert('passport.share_person', {
          tenant_id: tenantId,
          share_id: gone,
          position,
          person_id: each.id,
          name: each.name.join(' '),
          role: each.role,
          is_trustee: each.trustee ?? false,
          is_main_contact: each.contact ?? false,
          is_signatory: each.signatory ?? false,
          started_on: each.started,
        });
      }
      for (const [position, { code }] of asked.documents.entries()) {
        const filed = kept.documents.get(code);
        // The version in use that day.
        const version = filed?.versions.findLast(({ added }) => added < -46);
        if (filed === undefined || version === undefined) continue;
        const id = await insert('passport.share_document', {
          tenant_id: tenantId,
          share_id: gone,
          position,
          document_id: filed.document,
          version_id: version.id,
          title: filed.title,
          expires_on: version.expires === undefined ? null : dateOn(version.expires),
          delivered_at: at(-46),
        });
        parts.push({ id, code, version });
      }
      await client.query(
        `UPDATE passport.share
            SET status = 'approved', shared_content = $2, decided_at = $3, decided_by = $4,
                updated_at = $3
          WHERE id = $1`,
        [gone, JSON.stringify(sharedContent()), at(-46), priya],
      );

      const waiting = await open(asks.waiting, yearly, -4, 15);
      for (const [position, { code }] of yearly.documents.entries()) {
        await insert('passport.share_document', {
          tenant_id: tenantId,
          share_id: waiting,
          position,
          document_id: kept.documents.get(code)?.document ?? null,
        });
      }
    },
  );
  return parts;
}

/** The copy Hollinsea keeps of what the Den sent. */
async function writeCopy(
  funder: PartWriter,
  denId: string,
  asks: Asks,
  kept: Kept,
  parts: readonly { id: string; code: string; version: Version | null }[],
): Promise<void> {
  const { client, insert, tenantId } = funder;
  const manager = funder.member('programme_manager');
  const received = await insert('passport.received_profile', {
    tenant_id: tenantId,
    request_id: asks.answered.id,
    source_tenant_id: denId,
    sections: asked.sections,
    shared_content: JSON.stringify(sharedContent()),
    received_at: at(-46),
  });
  // Jordan is already on Hollinsea's records, and Callum has said so.
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM party.person
      WHERE given_name = 'Jordan' AND family_name = 'Heslop' ORDER BY id LIMIT 1`,
  );
  const jordan = rows[0]?.id;
  const serving = kept.people.filter(({ ended }) => ended === undefined);
  for (const [position, each] of serving.entries()) {
    const matched = each.name.join(' ') === 'Jordan Heslop' && jordan !== undefined;
    await insert('passport.received_person', {
      tenant_id: tenantId,
      received_id: received,
      position,
      name: each.name.join(' '),
      role: each.role,
      is_trustee: each.trustee ?? false,
      is_main_contact: each.contact ?? false,
      is_signatory: each.signatory ?? false,
      started_on: each.started,
      ...(matched ? { person_id: jordan, matched_by: manager } : {}),
    });
  }
  for (const [position, { id, code, version }] of parts.entries()) {
    if (version === null) continue;
    const copy = await insert('passport.received_document', {
      tenant_id: tenantId,
      received_id: received,
      position,
      title: kept.documents.get(code)?.title ?? null,
      approved_on: version.approved === undefined ? null : dateOn(version.approved),
      expires_on: version.expires === undefined ? null : dateOn(version.expires),
      not_held: false,
      source_document_id: id,
    });
    await client.query('UPDATE passport.received_document SET file_id = $2 WHERE id = $1', [
      copy,
      await addFile(funder, version.file, manager),
    ]);
  }
}

/** Writes both sides, and leaves the funder as the tenant set. */
export async function writeProfiles(funder: PartWriter, den: PartWriter): Promise<void> {
  const { client } = funder;
  await actIn(client, den.tenantId);
  const kept = await writeProfile(den);
  await writeBids(den, addFile);
  await writeCharityMap(den);
  await writeDenPeople(den);
  await actIn(client, funder.tenantId);
  const asks = await writeRequests(funder);
  if (asks === null) return;
  await actIn(client, den.tenantId);
  const parts = await writeShares(den, funder.tenantId, asks, kept);
  await actIn(client, funder.tenantId);
  await writeCopy(funder, den.tenantId, asks, kept, parts);
}
