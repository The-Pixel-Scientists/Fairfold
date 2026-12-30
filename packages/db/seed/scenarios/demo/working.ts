// SPDX-License-Identifier: AGPL-3.0-or-later
//
// More of the demo funder's working life, for pages depth.ts leaves empty:
//
// - who came to each board and committee meeting that was held (0308), so a
//   meeting shows its attendance and a trustee their record;
// - three stories, two published with the grantee's consent and one in
//   draft (engage stories), and the public page of what the funder funds
//   (0436), published, with one award kept off it. The seed stores no files,
//   so no story has a picture; the people in two of them agreed to one, so a
//   visitor can add it;
// - a grantee's waiting request to change its organisation's details (0284);
// - a business case for the Digital Inclusion Fund and one for the Young
//   Makers Fund (0286), which approvals.ts puts forward for approval;
// - due diligence risk settings, and a rating on four organisations (0306);
// - a register number for each incorporated group that applied in a current
//   programme, so its Identifiers panel is not empty, and the register
//   lookup behind each one marked as checked.
//
// Like depth.ts, it hangs off records the seed already made, found by name,
// and skips what is missing rather than failing the seed.

import { inventedIdentifier } from '../../synthetic.ts';
import type { InventedScheme } from '../../synthetic.ts';
import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';
import { STANDARD_TERMS } from './lifecycle.ts';

/** `days` from today as an ISO date: negative is in the past. */
function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function writeAttendance(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  const secretary = writer.member('tenant_admin');
  const meetings = await client.query<{ id: string; board_id: string; held_on: string }>(
    `SELECT id, board_id, held_on::text FROM governance.meeting
      WHERE tenant_id = $1 AND status = 'held' ORDER BY held_on, id`,
    [tenantId],
  );
  const members = await client.query<{
    board_id: string;
    person_id: string;
    started_on: string | null;
    ended_on: string | null;
  }>(
    `SELECT board_id, person_id, started_on::text, ended_on::text
       FROM governance.board_member WHERE tenant_id = $1 ORDER BY created_at, id`,
    [tenantId],
  );
  for (const meeting of meetings.rows) {
    const sitting = members.rows.filter(
      (member) =>
        member.board_id === meeting.board_id &&
        (member.started_on === null || member.started_on <= meeting.held_on) &&
        (member.ended_on === null || member.ended_on >= meeting.held_on),
    );
    for (const member of sitting) {
      await insert('governance.meeting_attendance', {
        tenant_id: tenantId,
        meeting_id: meeting.id,
        person_id: member.person_id,
        // Every seeded meeting's minutes say all its members came.
        status: 'present',
        recorded_by: secretary,
      });
    }
  }
}

const STORIES = [
  {
    title: 'Fixing laptops, and friendships, at the Men’s Shed',
    body: 'Every Tuesday a dozen men meet in the Ropewalk Yard workshop to bring old laptops back to life. Since the Digital Inclusion Fund grant, 140 refurbished machines have gone to families on the Brantmoor estate.\n\n“I came for the soldering and stayed for the company,” says one volunteer, who now runs the Thursday session.',
    person: 'Derek Pattinson',
    state: 'published',
    pictures: false,
    daysAgo: 40,
  },
  {
    title: 'A digital den for Brantmoor’s teenagers',
    body: 'The Den opened in the old library annexe in the spring. Young people drop in after school for coding clubs, homework help and a quiet place to be.\n\nThe group reports that two thirds of regulars had no laptop at home before they came.',
    person: 'Jordan Heslop',
    state: 'published',
    pictures: true,
    daysAgo: 12,
  },
  {
    title: 'Young carers online over the summer',
    body: 'How Low Fellgate Young Carers kept sessions going in the school holidays, and what they learnt about safeguarding online.',
    person: 'Claire Dobson',
    state: 'draft',
    pictures: true,
    daysAgo: 3,
  },
] as const;

async function writeStories(writer: PartWriter, people: ReadonlyMap<string, string>) {
  const { insert, tenantId } = writer;
  const author = writer.member('programme_manager');
  for (const story of STORIES) {
    const person = people.get(story.person);
    const at = new Date(Date.now() - story.daysAgo * 86_400_000);
    const published = story.state === 'published';
    const id = await insert('engage.story', {
      tenant_id: tenantId,
      title: story.title,
      body: story.body,
      state: story.state,
      published_at: published ? at : null,
      published_by: published ? author : null,
      created_at: at,
      created_by: author,
      updated_at: at,
      updated_by: author,
    });
    if (person === undefined) continue;
    await insert('engage.story_consent', {
      tenant_id: tenantId,
      story_id: id,
      person_id: person,
      given_on: day(-story.daysAgo - 7),
      given_how: published ? 'in_writing' : 'by_email',
      covers_pictures: story.pictures,
      created_by: author,
      updated_by: author,
    });
  }
}

async function writePublicPage({ client, insert, tenantId, member }: PartWriter): Promise<void> {
  const author = member('programme_manager');
  await insert('engage.public_page', {
    tenant_id: tenantId,
    heading: 'What we fund',
    introduction:
      'We back people who make things better close to home: a workshop, a library, a lift to the doctor. These are the grants we have made and some of what came of them.',
    show_stories: true,
    show_awards: true,
    show_amounts: true,
    include_individuals: false,
    published: true,
    updated_by: author,
  });
  const { rows } = await client.query<{ id: string }>(
    `SELECT a.id FROM grants.decision d
       JOIN grants.application a ON a.id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND d.released_at IS NOT NULL
        AND a.organisation_id IS NOT NULL
      ORDER BY d.released_at DESC, d.id OFFSET 2 LIMIT 1`,
    [tenantId],
  );
  const [award] = rows;
  if (award === undefined) return;
  await insert('engage.unlisted_award', {
    tenant_id: tenantId,
    application_id: award.id,
    reason: 'They have asked us to wait until they have announced it themselves.',
    created_by: author,
  });
}

async function writeChangeRequest(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  // Jordan Heslop, the Digital Den's contact, has moved the group and asks
  // the funder to update its address and website.
  const { rows } = await client.query<{
    organisation: string;
    membership: string;
    name: string;
    legal_form: string;
    address_line2: string | null;
    address_country_code: string;
  }>(
    `SELECT o.id AS organisation, m.id AS membership, o.name, o.legal_form,
            o.address_line2, o.address_country_code
       FROM party.organisation o
       JOIN party.person pe ON pe.tenant_id = o.tenant_id
       JOIN app.membership m ON m.user_id = pe.user_id AND m.tenant_id = o.tenant_id
      WHERE o.tenant_id = $1 AND o.name = 'Brantmoor Digital Den'
        AND pe.given_name = 'Jordan' AND pe.family_name = 'Heslop'
        AND 'applicant' = ANY (m.roles)
      LIMIT 1`,
    [tenantId],
  );
  const found = rows[0];
  if (found === undefined) return;
  await insert('party.organisation_change_request', {
    tenant_id: tenantId,
    organisation_id: found.organisation,
    proposed: JSON.stringify({
      name: found.name,
      legalForm: found.legal_form,
      registeredAddress: {
        line1: 'Unit 4, Brantmoor Enterprise Centre',
        line2: found.address_line2 ?? '',
        town: 'Brantmoor',
        postcode: 'NF3 2LT',
        countryCode: found.address_country_code,
      },
      website: 'https://brantmoordigitalden.example',
    }),
    changed_fields: [
      'organisation.address_line1',
      'organisation.address_postcode',
      'organisation.website',
    ],
    requested_by: found.membership,
    created_at: new Date(Date.now() - 2 * 86_400_000),
  });
}

/** Why the funder runs a programme, and what it will put into it. */
const CASES = [
  {
    programme: 'Digital Inclusion Fund',
    need: 'One household in six on the coast has no way online but a phone, and three libraries have closed since 2021. Benefits, GP appointments and school homework now all start on a website.',
    strategic_fit:
      'Our strategy puts getting people online first among its aims for the coastal villages, and small local groups reach the people our own services miss.',
    outcomes:
      'People who were offline use the internet for something that matters to them; groups lend and repair devices without us; carers and older people have somewhere to ask for help.',
    indicators:
      'People helped to get online, by age; devices lent, given or repaired; people who came back for a second session.',
    risks:
      'Devices are lost, sold or out of date within the year. We will pay for repairs and support, and not for devices alone.',
    budget_minor: 18_000_000,
  },
  {
    programme: 'Young Makers Fund',
    need: 'Fewer than one in five secondary schools on the coast run a design and technology club, and the nearest makerspace is forty minutes away by bus.',
    strategic_fit:
      'Our strategy commits us to young people’s skills and to the coastal villages. This fund does both, and builds on what the Skills for Tomorrow Fund has learnt.',
    outcomes:
      'Young people make and finish things they are proud of; clubs keep going after the grant; more girls take part.',
    indicators:
      'Clubs still running a year on; young people taking part, by gender; projects shown at the summer showcase.',
    risks: 'Clubs depend on one keen teacher. We will ask each to name a second adult.',
    budget_minor: 6_000_000,
  },
] as const;

/** The cases for two programmes. approvals.ts has the first approved long ago and the second waiting. */
async function writeProgrammeCases(writer: PartWriter, programmes: ReadonlyMap<string, string>) {
  const manager = writer.member('programme_manager');
  const admin = writer.member('tenant_admin');
  for (const { programme, ...words } of CASES) {
    const id = programmes.get(programme);
    if (id === undefined) continue;
    await writer.insert('grants.programme_case', {
      tenant_id: writer.tenantId,
      programme_id: id,
      activity: 'grant_making',
      ...words,
      sponsor_id: admin,
      budget_holder_id: manager,
      created_by: manager,
      updated_by: manager,
    });
  }
}

/** Where the funder's programmes fund, for the check in the portal. ZZ is every invented organisation's. */
const AREAS = [
  {
    programme: 'Digital Inclusion Fund',
    words: 'The North East coast, from Berwick to Whitby',
    postcodes: ['NE', 'SR', 'TS', 'YO21', 'YO22', 'ZZ'],
  },
  {
    programme: 'Young Makers Fund',
    words: 'Northumberland, Tyne and Wear and County Durham',
    postcodes: ['NE', 'SR', 'DH', 'DL', 'ZZ'],
  },
  {
    programme: 'Neighbourhood Fund',
    words: 'Hollinsea, and the villages within ten miles of it',
    postcodes: ['NE', 'SR', 'ZZ'],
  },
  {
    programme: 'Harbour Community Pot',
    words: 'Streets within a mile of Hollinsea harbour',
    postcodes: ['ZZ'],
  },
  {
    programme: 'Skills for Tomorrow Fund',
    words: 'The North East of England',
    postcodes: ['NE', 'SR', 'DH', 'DL', 'TS', 'ZZ'],
  },
  {
    programme: 'Green Corners Fund',
    words: 'Hollinsea and the five villages around it',
    postcodes: ['ZZ'],
  },
] as const;

async function writeProgrammeAreas(writer: PartWriter, programmes: ReadonlyMap<string, string>) {
  const manager = writer.member('programme_manager');
  for (const { programme, words, postcodes } of AREAS) {
    const id = programmes.get(programme);
    if (id === undefined) continue;
    await writer.insert('grants.programme_area', {
      tenant_id: writer.tenantId,
      programme_id: id,
      words,
      postcodes,
      created_by: manager,
      updated_by: manager,
    });
  }
}

/** Each programme's standard terms, which its seeded agreements already use (#736). */
async function writeProgrammeTerms(writer: PartWriter, programmes: ReadonlyMap<string, string>) {
  const manager = writer.member('programme_manager');
  for (const id of programmes.values()) {
    await writer.insert('grants.programme_terms', {
      tenant_id: writer.tenantId,
      programme_id: id,
      terms: STANDARD_TERMS,
      created_by: manager,
      updated_by: manager,
    });
  }
}

const RATINGS = [
  { name: 'Staithes Tidal Energy Club', rating: 'high', signals: ['size'] },
  { name: 'Coldwell Staithes Mission Hall Trust', rating: 'medium', signals: ['reports'] },
  { name: 'Low Fellgate Young Carers', rating: 'low', signals: [] },
  { name: 'Hollinsea Men’s Shed', rating: 'low', signals: [] },
] as const;

async function writeRiskRatings(writer: PartWriter, organisations: ReadonlyMap<string, string>) {
  const { insert, tenantId } = writer;
  const officer = writer.member('due_diligence_officer');
  await insert('assure.risk_setting', {
    tenant_id: tenantId,
    country_threshold: 60,
    country_action: 'Ask for a second reference and a call with the trustees before an award.',
    country_source: 'Basel AML Index',
    size_percent: 50,
    size_action: 'Check the latest accounts and ask how the group will manage the money.',
    reports_shown: true,
    check_valid_months: 12,
    check_warning_days: 30,
    updated_by: officer,
  });
  for (const { name, rating, signals } of RATINGS) {
    const organisation = organisations.get(name);
    if (organisation === undefined) continue;
    await insert('assure.organisation_rating', {
      tenant_id: tenantId,
      organisation_id: organisation,
      rating,
      signals: [...signals],
      rated_by: officer,
    });
  }
}

/** The register that numbers each legal form, as volume.ts has it for the archive. */
const registerOf: Readonly<Record<string, InventedScheme>> = {
  registered_charity: 'GB-CHC',
  charitable_incorporated_organisation: 'GB-CHC',
  company_limited_by_guarantee: 'GB-COH',
  community_interest_company: 'GB-COH',
  community_benefit_society: 'GB-MPR',
};

/** Size of each invented range, so numbers can be taken from its top, clear of the archive's. */
const TOP: Readonly<Record<InventedScheme, number>> = {
  'GB-CHC': 99_999,
  'GB-SC': 9_999,
  'GB-NIC': 9_999,
  'GB-COH': 999_999,
  'GB-MPR': 9_999,
};

/** The register each number is looked up on. The mutuals register has no lookup, so its numbers wait. */
const LOOKED_UP_ON: Partial<
  Record<InventedScheme, { registry: string; status: string; overdue: boolean | null }>
> = {
  'GB-CHC': { registry: 'charity_commission', status: 'registered', overdue: null },
  'GB-COH': { registry: 'companies_house', status: 'active', overdue: false },
};

async function writeIdentifiers(writer: PartWriter): Promise<void> {
  const { client, insert, tenantId } = writer;
  // The archive's groups have their own numbers, counted up from the bottom of each range.
  const groups = await client.query<{ id: string; legal_form: string; name: string }>(
    `SELECT DISTINCT o.id, o.legal_form, o.name
       FROM party.organisation o
       JOIN grants.application a ON a.organisation_id = o.id
       JOIN grants.round r ON r.id = a.round_id
       JOIN grants.programme p ON p.id = r.programme_id
      WHERE o.tenant_id = $1 AND p.title <> 'Neighbourhood Fund'
        AND NOT EXISTS (SELECT FROM party.organisation_identifier i WHERE i.organisation_id = o.id)
      ORDER BY o.name`,
    [tenantId],
  );
  const officer = writer.member('due_diligence_officer');
  const taken = new Map<InventedScheme, number>();
  let nth = 0;
  await backdated(client, [['assure.lookup_snapshot', 'stamp_now']], async () => {
    for (const group of groups.rows) {
      const scheme = registerOf[group.legal_form];
      if (scheme === undefined) continue;
      const k = taken.get(scheme) ?? 0;
      taken.set(scheme, k + 1);
      nth += 1;
      const identifier = inventedIdentifier(scheme, TOP[scheme] - k);
      // The due diligence officer has checked most against the register; a few wait.
      const lookup = nth % 4 === 0 ? undefined : LOOKED_UP_ON[scheme];
      const checked = lookup === undefined ? null : new Date(Date.now() - (20 + nth) * 86_400_000);
      await insert('party.organisation_identifier', {
        tenant_id: tenantId,
        organisation_id: group.id,
        scheme,
        identifier,
        verified_at: checked,
        verified_by: checked === null ? null : officer,
      });
      if (lookup === undefined || checked === null) continue;
      // What the register said, which is why the number is marked as checked.
      await insert('assure.lookup_snapshot', {
        tenant_id: tenantId,
        organisation_id: group.id,
        registry: lookup.registry,
        scheme,
        identifier,
        outcome: 'found',
        registry_status: lookup.status,
        registered_name: group.name,
        registered_on: `${String(2006 + (nth % 15))}-0${String(1 + (nth % 9))}-14`,
        accounts_overdue: lookup.overdue,
        fetched_at: checked,
      });
    }
  });
}

export async function writeWorking(
  writer: PartWriter,
  ids: {
    readonly organisation: ReadonlyMap<string, string>;
    readonly person: ReadonlyMap<string, string>;
    readonly programme: ReadonlyMap<string, string>;
  },
): Promise<void> {
  await writeAttendance(writer);
  await writeStories(writer, ids.person);
  await writePublicPage(writer);
  await writeChangeRequest(writer);
  await writeProgrammeCases(writer, ids.programme);
  await writeProgrammeAreas(writer, ids.programme);
  await writeProgrammeTerms(writer, ids.programme);
  await writeRiskRatings(writer, ids.organisation);
  await writeIdentifiers(writer);
}
