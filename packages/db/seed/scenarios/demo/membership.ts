// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's members (#373), so Membership opens on a tool in use:
// about 180 people and organisations over four years, what each was asked
// for and paid, some late and a few whose time to renew has run out,
// applications waiting for an answer, events with places taken, a year of
// professional development, and two reviews of it.
//
// Jordan Heslop, whom a visitor to the demo can sign in as, is a member and
// looks after a charity's membership too. A few volunteers are members as
// well: one person, one record, in several tools.
//
// Nothing is drawn at random but the reviews, which keep the seed they were
// drawn with. Every date is counted from the day the seed runs, and every
// name is invented.

import { addDays, addMonths, instantAt, todayIn } from '@pixel-scientists/domain/platform';

import { drawSample } from '../../../src/sample.ts';
import { familyNames, givenNames } from '../../names.ts';
import { addPerson, personEmail, type PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const ZONE = 'Europe/London';
const JORDANS_CHARITY = 'Brantmoor Digital Den';

/** Days before a term ends that its renewal is asked for, and days allowed after. */
const RENEW = 45;
const GRACE = 30;
const PAY = 30;

const GRADES = {
  friend: {
    name: 'Friend',
    who: 'person',
    summary: 'For anyone who wants to hear what we do and come along.',
    criteria: '',
    letters: '',
    price: 2_400,
    joining: 0,
    months: 12,
    open: true,
    target: null,
  },
  practitioner: {
    name: 'Practitioner',
    who: 'person',
    summary: 'For people who work or volunteer in community organisations on this coast.',
    criteria:
      'You have worked or volunteered in a community organisation for at least a year.\n\nPractitioners keep a record of their professional development, 20 hours a year, and we look at a few of them each year.',
    letters: 'MHCF',
    price: 6_000,
    joining: 1_500,
    months: 12,
    open: true,
    target: 20,
  },
  student: {
    name: 'Student',
    who: 'person',
    summary: 'For anyone studying full time, for as long as they are.',
    criteria: 'We ask for the name of your college or university.',
    letters: '',
    price: 1_000,
    joining: 0,
    months: 12,
    open: true,
    target: null,
  },
  organisation: {
    name: 'Organisation',
    who: 'organisation',
    summary:
      'For charities, clubs and community groups of any size. Everyone in it can come to events.',
    criteria: 'You are run for the benefit of people in Hollinsea and the villages around it.',
    letters: '',
    price: 9_600,
    joining: 0,
    months: 12,
    open: true,
    target: null,
  },
  honorary: {
    name: 'Honorary member',
    who: 'person',
    summary: 'By invitation, for a lifetime of work here.',
    criteria: '',
    letters: 'Hon MHCF',
    price: 0,
    joining: 0,
    months: null,
    open: false,
    target: null,
  },
} as const;

type GradeKey = keyof typeof GRADES;

export const LISTS = {
  leaving_reason: [
    'Cost',
    'Changed job or retired',
    'Not getting enough from it',
    'Moved away',
    'Closed or merged',
    'Died',
    'Another reason',
  ],
  payment_method: ['Bank transfer', 'Standing order', 'Cheque', 'Cash', 'Card machine'],
  write_off_reason: ['Hardship', 'Goodwill', 'Asked for by mistake'],
  activity_kind: [
    'Course or training',
    'Conference or event',
    'Reading and research',
    'Learning at work',
    'Mentoring or teaching',
    'Volunteering',
  ],
  interest: [
    'Young people',
    'Older people',
    'Digital skills',
    'Fundraising',
    'Buildings and halls',
    'The coast and nature',
    'Mentoring',
    'Trustees and governance',
  ],
} as const;

/** What members logged, with its kind and hours. */
const ACTIVITIES = [
  [
    'Safeguarding refresher',
    'Course or training',
    2,
    'The reporting route has changed since I last did this. I have updated the poster in our kitchen and told the Thursday team.',
  ],
  [
    'Reading: evaluation for small charities',
    'Reading and research',
    3.5,
    'We count too much and ask too little. I am dropping two questions from our survey and adding one people can answer in their own words.',
  ],
  [
    'Shadowed the finance officer at month end',
    'Learning at work',
    4,
    'I finally understand the difference between committed and spent.',
  ],
  ['First aid at work, three days', 'Course or training', 18, ''],
  [
    'Mentoring a new volunteer coordinator',
    'Mentoring or teaching',
    6,
    'Explaining our rota made me see how much of it lives in my head. We wrote it down together.',
  ],
  [
    'Regional community transport conference',
    'Conference or event',
    7,
    'Two groups up the coast share a minibus. I have asked whether we could too.',
  ],
  ['Fire marshal training', 'Course or training', 3, ''],
  [
    'Trustee of the village hall committee',
    'Volunteering',
    8,
    'Chairing is mostly deciding what not to talk about.',
  ],
  [
    'Online course: accessible documents',
    'Course or training',
    2.5,
    'Headings are not decoration. I have redone our two busiest leaflets.',
  ],
  [
    'Peer visit to a food hall in the next county',
    'Learning at work',
    5,
    'They let people choose for themselves, and waste half of what we do.',
  ],
  ['Webinar: charity law update', 'Conference or event', 1.5, ''],
  [
    'Ran a session on lending laptops',
    'Mentoring or teaching',
    3,
    'The questions were all about what happens when one does not come back. It has never happened to us.',
  ],
] as const;

const AIMS = [
  'I want to be more confident with budgets, and to stop leaving the hard conversations until the end of the month.',
  'To learn how other groups our size measure what they do, without spending more time on it than on doing it.',
  'I am moving from running sessions to supporting the people who run them. I need to get better at listening first.',
] as const;

const GOALS = [
  ['Run a budget meeting without the finance officer', 'Shadow two month ends, then lead one.'],
  ['Finish the safeguarding lead course', 'One module a fortnight.'],
  ['Visit two groups like ours', 'Ask at the next members’ evening.'],
  ['Write up one project so someone else could run it', 'Start with the summer club.'],
] as const;

const ABOUT = [
  'I run a lunch club for older people and have done for eleven years. Ask me about volunteers, rotas and getting a kitchen past an inspection.',
  'Youth worker. I can help with detached work, and with talking to a school that will not ring you back.',
  'I look after two old buildings that leak in different places. Happy to share what we learnt about roof grants.',
  'Retired bookkeeper who now helps small groups with their first set of accounts.',
  'I set up digital skills sessions in libraries, and collect stories about what people do next.',
] as const;

const PLACES = ['Hollinsea', 'Kettlewick', 'Brantmoor', 'Coldwell Staithes', 'Low Fellgate'];

const EVENTS = [
  {
    key: 'gathering',
    title: 'Members’ annual gathering',
    kind: 'convening',
    offset: -205,
    times: ['10:00', '15:30'],
    place: 'Hollinsea Town Hall',
    description:
      'A day together once a year: what members have been doing, a long lunch, and the annual meeting at the end.',
    capacity: 90,
    price: 1_500,
    prices: { student: 500, honorary: 0 },
    taken: 58,
    every: 1,
  },
  {
    key: 'safeguarding',
    title: 'Safeguarding refresher for small groups',
    kind: 'workshop',
    offset: -96,
    times: ['18:00', '20:00'],
    place: 'Ropewalk Yard, Hollinsea',
    description:
      'Two hours on what has changed, with time for the question you do not want to ask.',
    capacity: 24,
    price: 0,
    prices: {},
    taken: 22,
    every: 3,
  },
  {
    key: 'impact',
    title: 'Writing about what changed',
    kind: 'workshop',
    offset: -26,
    times: ['13:00', '16:00'],
    place: 'Kettlewick Library, reading room',
    description:
      'Bring one story from your own work and leave with a page you could send to a funder.',
    capacity: 16,
    price: 1_000,
    prices: { student: 0 },
    taken: 14,
    every: 5,
  },
  {
    key: 'skills',
    title: 'Winter skills day',
    kind: 'workshop',
    offset: 23,
    times: ['09:30', '16:00'],
    place: 'Brantmoor Community Centre',
    description:
      'Four short sessions to choose from: books that balance, a rota that holds, a website anyone can read, and a meeting that ends on time. Lunch is included.',
    capacity: 40,
    price: 2_500,
    prices: { student: 1_000, honorary: 0 },
    taken: 21,
    every: 4,
    joining:
      'The door is on the car park side. Coffee is from nine.\n\nTell us by the Friday before if you need anything to be able to take part.',
  },
  {
    key: 'evening',
    title: 'Members’ evening: who funds what',
    kind: 'briefing',
    offset: 41,
    times: ['18:30', '20:00'],
    place: 'Online',
    description:
      'Three funders say what they are looking for this year, and what they are tired of.',
    capacity: null,
    price: 0,
    prices: {},
    taken: 17,
    every: 6,
    joining: 'We will put the link here on the morning of the event.',
  },
  {
    key: 'minibus',
    title: 'Sharing a minibus: a round table',
    kind: 'other',
    offset: 12,
    times: ['14:00', '15:30'],
    place: 'Coldwell Staithes, Miners’ Hall',
    description: 'For groups that own one, want one, or wish they had never bought one.',
    capacity: 12,
    price: 0,
    prices: {},
    taken: 12,
    every: 7,
  },
  {
    key: 'next',
    title: 'Next year’s annual gathering',
    kind: 'convening',
    offset: 160,
    times: ['10:00', '15:30'],
    place: 'Hollinsea Town Hall',
    description: 'We are still settling the speakers.',
    capacity: 100,
    price: 1_500,
    prices: { student: 500, honorary: 0 },
    taken: 0,
    every: 1,
    closed: true,
  },
] as const;

/** Applications waiting for an answer, or answered lately without a membership. */
const APPLICATIONS = [
  {
    name: ['Beatrix', 'Coulthard'],
    grade: 'practitioner',
    sent: -1,
    message:
      'I have run the Saturday club at Low Fellgate for two years, first as a volunteer and since spring as the paid worker.',
  },
  {
    name: ['Tomos', 'Ainscough'],
    grade: 'friend',
    sent: -2,
    message: '',
  },
  {
    name: ['Farida', 'Lockwood'],
    grade: 'student',
    sent: -4,
    message: 'I am in my second year of community development at Hollinsea College.',
  },
  {
    name: ['Gethin', 'Oyelaran'],
    grade: 'practitioner',
    sent: -9,
    message: 'I moved here in the summer and work for the credit union. A colleague said to join.',
  },
  {
    name: ['Philippa', 'Dunnock'],
    grade: 'practitioner',
    sent: -33,
    refused: -28,
    words:
      'Thank you for applying. Practitioners need a year in a community organisation, and you are nearly there. Until then you would be very welcome as a Friend.',
    message: 'I started at the food hall in the spring.',
  },
] as const;

/** Someone or some organisation that has been a member. */
interface Row {
  readonly partyId: string;
  readonly contacts: readonly string[];
  readonly grade: GradeKey;
  /** Days from seeding to the day they joined. */
  readonly joined: number;
  /** Whether this one always renews and pays. */
  readonly steady: boolean;
  readonly index: number;
}

interface Written extends Row {
  readonly id: string;
  readonly terms: readonly { readonly id: string; readonly startsOn: string }[];
  readonly status: 'member' | 'lapsed' | 'left';
  readonly standing: boolean;
}

/** A small number for one member and one turn, the same on every seed. */
const turnOf = (index: number, turn: number): number => (index * 31 + turn * 47 + 11) % 100;

const nameAt = (index: number): readonly [string, string] => [
  givenNames[(index * 13 + 4) % givenNames.length] ?? 'Sam',
  familyNames[(index * 19 + Math.floor(index / familyNames.length) + 9) % familyNames.length] ??
    'Marsh',
];

/** Midday on a day, for a row someone made that day, and never later than now. */
function noon(day: string): Date {
  const instant = instantAt(ZONE, `${day}T12:00`);
  if (instant === null) throw new Error(`${day} is not a day in ${ZONE}.`);
  return new Date(Math.min(instant.getTime(), Date.now()));
}

const PEOPLE = 150;
const ORGANISATIONS = 26;

export async function writeMembership(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const today = todayIn(ZONE);
  const day = (offset: number) => addDays(today, offset);
  const admin = writer.member('tenant_admin');
  const lead = writer.member('programme_manager');
  const madeOn = (on: string, by: string | null = lead) => ({
    created_at: noon(on),
    created_by: by,
    updated_at: noon(on),
    updated_by: by,
  });
  const onceOn = (on: string) => ({ created_at: noon(on), created_by: lead });

  // The programme manager looks after members too, as happens in a small team.
  await client.query(
    'UPDATE app.membership SET roles = array_append(roles, $2) WHERE id = $1 AND NOT $2 = ANY (roles)',
    [lead, 'membership_manager'],
  );

  const { rows: stamps } = await client.query<{ table_name: string; trigger: string }>(
    `SELECT DISTINCT c.relname AS table_name, t.tgname AS trigger
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'membership'::regnamespace
       AND t.tgname IN ('set_created_at', 'set_updated_at')
     ORDER BY 1, 2`,
  );
  await backdated(
    client,
    stamps.map((row) => [`membership.${row.table_name}`, row.trigger] as const),
    async () => {
      const began = day(-1_500);
      // The development year that is eight months old, whenever the seed runs.
      const yearStart = `${addMonths(today, -8).slice(0, 7)}-01`;
      const total = PEOPLE + ORGANISATIONS + 1;
      await insert('membership.setting', {
        tenant_id: tenantId,
        currency: 'GBP',
        intro:
          'Our members are the people and groups who make things happen on this coast. They meet, learn from each other and tell us what we should be funding.',
        pay_words:
          'Pay by bank transfer to Hollinsea Community Foundation, sort code 00-99-01, account 12345678.\n\nIf paying all at once is difficult, tell us. We would rather have you than the money.',
        renew_days: RENEW,
        remind_before: [14],
        remind_after: [7, 21],
        grace_days: GRACE,
        pay_days: PAY,
        number_prefix: 'H',
        next_number: 1_001 + total,
        directory: 'anyone',
        development: true,
        development_unit: 'hours',
        development_month: Number(yearStart.slice(5, 7)),
        certificates: true,
        certificate_words:
          'Our members work and volunteer in community organisations on this coast, and share what they learn with each other.',
        certificate_signer: 'Aileen Forsyth, Chair of trustees',
        ...madeOn(began, admin),
      });
      const grades = new Map<GradeKey, string>();
      for (const [position, [key, grade]] of (
        Object.entries(GRADES) as [GradeKey, (typeof GRADES)[GradeKey]][]
      ).entries()) {
        const id = await insert('membership.grade', {
          tenant_id: tenantId,
          name: grade.name,
          who: grade.who,
          summary: grade.summary,
          criteria: grade.criteria,
          post_nominals: grade.letters,
          price_minor: grade.price,
          joining_minor: grade.joining,
          months: grade.months,
          open: grade.open,
          development_target: grade.target,
          position,
          ...madeOn(began, admin),
        });
        grades.set(key, id);
      }
      const items = new Map<string, string>();
      for (const [list, names] of Object.entries(LISTS)) {
        for (const [position, name] of names.entries()) {
          const id = await insert('membership.list_item', {
            tenant_id: tenantId,
            list,
            name,
            position,
            ...madeOn(began, admin),
          });
          items.set(`${list}:${name}`, id);
        }
      }
      const known = <K>(ids: ReadonlyMap<K, string>, key: K): string => {
        const id = ids.get(key);
        if (id === undefined) throw new Error(`The demo's membership has no ${String(key)}.`);
        return id;
      };
      const itemAt = (list: keyof typeof LISTS, at: number) =>
        known(items, `${list}:${LISTS[list][at % LISTS[list].length] ?? ''}`);

      const rows = await whoBelongs(writer);
      const members: Written[] = [];
      for (const [at, row] of rows.entries()) {
        members.push(await writeMember(row, `H${String(1_001 + at)}`));
      }

      /** One member: how they joined, each term, what it cost and whether they paid. */
      async function writeMember(row: Row, number: string): Promise<Written> {
        const { index, steady } = row;
        const grade = GRADES[row.grade];
        const gradeId = known(grades, row.grade);
        const joinedOn = day(row.joined);
        const spans = [{ startsOn: joinedOn, endsOn: endOf(joinedOn, grade.months) }];
        let kept = true;
        for (;;) {
          const last = spans.at(-1);
          if (last === undefined || last.endsOn === null) break;
          const next = addDays(last.endsOn, 1);
          if (next > day(RENEW)) break;
          const turn = turnOf(index, spans.length);
          if (next > today) {
            // Asked for already. About a third have paid ahead.
            if (steady || turn % 3 === 1) {
              spans.push({ startsOn: next, endsOn: endOf(next, grade.months) });
            }
            break;
          }
          const since = daysFrom(next, today);
          const stops = since <= GRACE ? turn % 2 === 0 : since <= 75 ? turn % 3 === 0 : turn < 22;
          if (stops && !steady) {
            kept = false;
            break;
          }
          spans.push({ startsOn: next, endsOn: endOf(next, grade.months) });
        }
        const last = spans.at(-1)?.endsOn ?? null;
        const gone = last === null || last >= today ? 0 : daysFrom(last, today);
        // Nobody lapses by themselves: the latest to run out are still there for staff to see to.
        const status = kept || gone <= 75 ? 'member' : turnOf(index, 90) < 55 ? 'lapsed' : 'left';
        const endedOn =
          status === 'member' || last === null
            ? null
            : status === 'left'
              ? last
              : addDays(last, GRACE + 9);
        const id = await insert('membership.member', {
          tenant_id: tenantId,
          ...(row.grade === 'organisation'
            ? { organisation_id: row.partyId }
            : { person_id: row.partyId }),
          number,
          status,
          grade_id: gradeId,
          joined_on: joinedOn,
          ended_on: endedOn,
          leaving_reason_id: status === 'left' ? itemAt('leaving_reason', index) : null,
          ...madeOn(joinedOn),
          updated_at: noon(endedOn ?? joinedOn),
        });
        for (const personId of row.contacts) {
          await insert('membership.contact', {
            tenant_id: tenantId,
            member_id: id,
            person_id: personId,
            ...onceOn(joinedOn),
          });
        }
        if (row.grade !== 'honorary') {
          const portal = index % 3 !== 0;
          const sent = addDays(joinedOn, portal ? -5 : 0);
          await insert('membership.application', {
            tenant_id: tenantId,
            member_id: id,
            kind: 'join',
            grade_id: gradeId,
            source: portal ? 'portal' : 'staff',
            status: 'accepted',
            decided_at: noon(joinedOn),
            decided_by: lead,
            ...madeOn(sent),
            updated_at: noon(joinedOn),
          });
        }
        const terms: { id: string; startsOn: string }[] = [];
        for (const [turn, span] of spans.entries()) {
          const termId = await insert('membership.term', {
            tenant_id: tenantId,
            member_id: id,
            grade_id: gradeId,
            starts_on: span.startsOn,
            ends_on: span.endsOn,
            ...madeOn(turn === 0 ? span.startsOn : earliest(span.startsOn, today)),
          });
          terms.push({ id: termId, startsOn: span.startsOn });
          if (grade.price > 0) await askFor(id, row, span, turn, termId);
        }
        if (grade.joining > 0) {
          const paidOn = addDays(joinedOn, turnOf(index, 1) % 20);
          await charge(id, {
            kind: 'joining',
            words: `Joining fee, ${grade.name}`,
            amount: grade.joining,
            asked: joinedOn,
            by: lead,
            due: addDays(joinedOn, PAY),
            paid: paidOn <= today ? paidOn : null,
            method: index,
          });
        }
        // The next term, asked for by Fairfold itself once the time to renew came round.
        if (last !== null && status === 'member' && last <= day(RENEW) && gone <= GRACE) {
          const next = { startsOn: addDays(last, 1), endsOn: endOf(addDays(last, 1), 12) };
          await askFor(id, row, next, spans.length, null);
          await remind(id, row, terms.at(-1)?.id ?? '', last);
        }
        return {
          ...row,
          id,
          terms,
          status,
          standing: status === 'member' && gone <= GRACE,
        };
      }

      async function askFor(
        memberId: string,
        row: Row,
        span: { startsOn: string; endsOn: string | null },
        turn: number,
        termId: string | null,
      ) {
        const grade = GRADES[row.grade];
        const first = turn === 0;
        const asked = first ? span.startsOn : addDays(span.startsOn, -RENEW);
        const due = first ? addDays(span.startsOn, PAY) : span.startsOn;
        const wait = 2 + (turnOf(row.index, turn + 20) % (first ? 26 : 40));
        const paidOn = addDays(asked, wait);
        const owes = first && !row.steady && row.index % 13 === 5;
        const waived = turn === 1 && row.index % 37 === 6;
        await charge(memberId, {
          kind: 'subscription',
          words: `${grade.name} subscription`,
          amount: grade.price,
          asked,
          by: first ? lead : null,
          due,
          paid: termId === null || owes || waived || paidOn > today ? null : paidOn,
          // One who has started paying it off, on a term that has begun.
          part: owes && row.index % 2 === 1,
          waived: waived && due <= today ? due : null,
          method: row.index + turn,
          covers: { gradeId: known(grades, row.grade), ...span, termId },
        });
      }

      async function charge(
        memberId: string,
        input: {
          kind: 'subscription' | 'joining' | 'event' | 'other';
          words: string;
          amount: number;
          asked: string;
          by: string | null;
          due: string;
          paid: string | null;
          part?: boolean;
          waived?: string | null;
          method: number;
          covers?: {
            gradeId: string;
            startsOn: string;
            endsOn: string | null;
            termId: string | null;
          };
        },
      ): Promise<string> {
        const { covers, waived = null } = input;
        const settled = input.paid ?? waived;
        const asked = earliest(input.asked, today);
        const id = await insert('membership.charge', {
          tenant_id: tenantId,
          member_id: memberId,
          kind: input.kind,
          words: input.words,
          amount_minor: input.amount,
          currency: 'GBP',
          due_on: input.due,
          status: input.paid !== null ? 'paid' : waived !== null ? 'written_off' : 'open',
          settled_on: settled,
          write_off_reason_id:
            input.paid === null && waived !== null ? itemAt('write_off_reason', 0) : null,
          grade_id: covers?.gradeId ?? null,
          covers_from: covers?.startsOn ?? null,
          covers_to: covers?.endsOn ?? null,
          term_id: covers?.termId ?? null,
          ...madeOn(asked, input.by),
          updated_at: noon(settled ?? asked),
        });
        const pay = async (amount: number, on: string) => {
          await insert('membership.payment', {
            tenant_id: tenantId,
            charge_id: id,
            amount_minor: amount,
            kind: 'payment',
            paid_on: on,
            method_id: itemAt('payment_method', input.method % 7 === 0 ? 2 : input.method % 2),
            created_at: noon(on),
            created_by: lead,
            updated_at: noon(on),
          });
        };
        if (input.paid !== null) await pay(input.amount, input.paid);
        else if (input.part === true) {
          await pay(input.amount / 2, earliest(addDays(asked, 12), today));
        }
        return id;
      }

      /** The emails that have gone out about a term near its end. */
      async function remind(memberId: string, row: Row, termId: string, endsOn: string) {
        const people = row.grade === 'organisation' ? row.contacts : [row.partyId];
        for (const step of [-RENEW, -14, 7, 21]) {
          const on = addDays(endsOn, step);
          if (on > today) break;
          for (const personId of people) {
            await insert('membership.notice', {
              tenant_id: tenantId,
              member_id: memberId,
              person_id: personId,
              kind: step === -RENEW ? 'renewal' : 'reminder',
              term_id: termId,
              step,
              status: 'sent',
              created_at: noon(on),
              updated_at: noon(on),
            });
          }
        }
      }

      for (const application of APPLICATIONS) {
        const personId = await addPerson(
          writer,
          application.name,
          personEmail(tenant, 'members', application.name),
        );
        const refused = 'refused' in application ? application.refused : null;
        const memberId = await insert('membership.member', {
          tenant_id: tenantId,
          person_id: personId,
          status: refused === null ? 'applying' : 'refused',
          grade_id: known(grades, application.grade),
          ...madeOn(day(application.sent)),
        });
        await insert('membership.application', {
          tenant_id: tenantId,
          member_id: memberId,
          kind: 'join',
          grade_id: known(grades, application.grade),
          source: 'portal',
          message: application.message,
          status: refused === null ? 'waiting' : 'refused',
          decision_words: 'words' in application ? application.words : '',
          decided_at: refused === null ? null : noon(day(refused)),
          decided_by: refused === null ? null : lead,
          ...madeOn(day(application.sent)),
        });
      }
      // A friend who has asked to move up.
      const friend = members.find(
        ({ grade, standing, index }) => grade === 'friend' && standing && index > 9,
      );
      if (friend !== undefined) {
        await insert('membership.application', {
          tenant_id: tenantId,
          member_id: friend.id,
          kind: 'change',
          grade_id: known(grades, 'practitioner'),
          from_grade_id: known(grades, 'friend'),
          source: 'portal',
          message: 'I have been running our youth group’s accounts for eighteen months now.',
          status: 'waiting',
          ...madeOn(day(-3)),
        });
      }

      await writeDirectory();
      await writeEvents();
      await writeDevelopment(yearStart);

      async function writeDirectory() {
        const shown = members.filter(
          ({ standing, grade, index }) =>
            standing && grade !== 'student' && (index % 5 < 2 || grade === 'organisation'),
        );
        for (const [at, member] of shown.entries()) {
          const organisation = member.grade === 'organisation';
          await insert('membership.directory_entry', {
            tenant_id: tenantId,
            member_id: member.id,
            shown: true,
            for_anyone: true,
            about: organisation || at % 4 === 3 ? '' : (ABOUT[at % ABOUT.length] ?? ''),
            place: PLACES[(at * 3) % PLACES.length] ?? '',
            show_email: at % 3 === 0,
            interest_ids: [itemAt('interest', at), itemAt('interest', at * 5 + 3)].filter(
              (id, position, all) => all.indexOf(id) === position,
            ),
            ...madeOn(day(-20 - ((at * 17) % 300))),
          });
        }
      }

      async function writeEvents() {
        const standing = members.filter((member) => member.standing);
        for (const event of EVENTS) {
          const on = day(event.offset);
          const planned = day(Math.min(event.offset - 60, -7));
          const sharedId = await insert('engage.event', {
            tenant_id: tenantId,
            title: event.title,
            kind: event.kind,
            starts_on: on,
            place: event.place,
            description: event.description,
            capacity: event.capacity,
            created_by: lead,
            updated_by: lead,
          });
          const eventId = await insert('membership.event', {
            tenant_id: tenantId,
            event_id: sharedId,
            starts_time: event.times[0],
            ends_time: event.times[1],
            open: !('closed' in event),
            closes_on: event.offset > 0 && event.capacity !== null ? addDays(on, -3) : null,
            price_minor: event.price,
            joining_words: 'joining' in event ? event.joining : '',
            ...madeOn(planned),
          });
          const prices: Partial<Record<GradeKey, number>> = event.prices;
          for (const [key, price] of Object.entries(prices) as [GradeKey, number][]) {
            await insert('membership.event_price', {
              tenant_id: tenantId,
              event_id: eventId,
              grade_id: known(grades, key),
              price_minor: price,
              ...onceOn(planned),
            });
          }
          if (event.taken === 0) continue;
          const jordan = standing.filter(({ index }) => index === 0 && event.offset > -90);
          const others = standing.filter(
            ({ index, joined }) => index > 0 && joined < Math.min(event.offset, 0) - 20,
          );
          const start = (event.every * 7) % Math.max(others.length - event.taken, 1);
          const going = [
            ...(event.key === 'impact' || event.key === 'skills' ? jordan : []),
            ...others.slice(start),
          ].slice(0, event.taken);
          for (const [at, member] of going.entries()) {
            const personId = member.grade === 'organisation' ? member.contacts[0] : member.partyId;
            if (personId === undefined) continue;
            const over = event.offset < 0;
            const price = prices[member.grade] ?? event.price;
            const booked = addDays(over ? addDays(on, -10) : today, -((at * 5) % 30));
            const attendeeId = await insert('engage.event_attendee', {
              tenant_id: tenantId,
              event_id: sharedId,
              person_id: personId,
              organisation_id: member.grade === 'organisation' ? member.partyId : null,
              status: !over ? 'registered' : at % 9 === 7 ? 'did_not_attend' : 'attended',
              created_by: lead,
              updated_by: lead,
            });
            const paidOn = addDays(booked, 1 + ((at * 3) % 9));
            const chargeId =
              price === 0
                ? null
                : await charge(member.id, {
                    kind: 'event',
                    words: `A place at ${event.title}`,
                    amount: price,
                    asked: booked,
                    by: lead,
                    due: over ? on : addDays(booked, PAY),
                    paid: member.index === 0 && !over ? null : paidOn <= today ? paidOn : null,
                    method: at,
                  });
            await insert('membership.booking', {
              tenant_id: tenantId,
              event_id: eventId,
              member_id: member.id,
              person_id: personId,
              attendee_id: attendeeId,
              source: at % 4 === 1 ? 'staff' : 'portal',
              charge_id: chargeId,
              ...madeOn(booked),
            });
          }
        }
      }

      async function writeDevelopment(thisYear: string) {
        const years = [addMonths(thisYear, -24), addMonths(thisYear, -12), thisYear];
        const hours = new Map<string, number>();
        const practitioners = members.filter(({ grade }) => grade === 'practitioner');
        const inYear = (member: Written, startsOn: string) =>
          member.terms.some((term) => term.startsOn < addMonths(startsOn, 12)) &&
          day(member.joined) < addMonths(startsOn, 9) &&
          (member.status === 'member' || day(member.joined + 340) > startsOn);
        for (const member of practitioners) {
          for (const [turn, startsOn] of years.entries()) {
            if (!inYear(member, startsOn)) continue;
            const endsOn = addDays(addMonths(startsOn, 12), -1);
            const busy = member.index === 0 ? 4 : 2 + (turnOf(member.index, turn + 50) % 6);
            const goalIds: string[] = [];
            if (member.index === 0 || turnOf(member.index, turn) % 5 < 3) {
              const planId = await insert('membership.plan', {
                tenant_id: tenantId,
                member_id: member.id,
                starts_on: startsOn,
                ends_on: endsOn,
                aims: AIMS[(member.index + turn) % AIMS.length] ?? '',
                looking_back:
                  turn < 2
                    ? 'Busier than I meant it to be. The visits taught me more than the courses did.'
                    : '',
                ...madeOn(earliest(addDays(startsOn, 12 + (member.index % 20)), today)),
              });
              for (const at of [0, 1].slice(0, 1 + (member.index % 2))) {
                const [words, how] = GOALS[(member.index + at + turn) % GOALS.length] ?? ['', ''];
                const done = turn < 2 || at === 1;
                const doneOn = addDays(startsOn, 150 + at * 30);
                goalIds.push(
                  await insert('membership.goal', {
                    tenant_id: tenantId,
                    member_id: member.id,
                    plan_id: planId,
                    words,
                    how,
                    due_on: addDays(startsOn, 180 + at * 90),
                    done_on: done && doneOn <= today ? doneOn : null,
                    came_of_it: '',
                    ...madeOn(earliest(addDays(startsOn, 14), today)),
                  }),
                );
              }
            }
            for (let at = 0; at < busy; at += 1) {
              const entry = ACTIVITIES[(member.index * 5 + turn * 3 + at) % ACTIVITIES.length];
              if (entry === undefined) continue;
              const [title, kind, amount, learned] = entry;
              const doneOn = addDays(startsOn, 9 + ((at * 53 + member.index * 7) % 350));
              if (doneOn > today || doneOn < day(member.joined)) continue;
              const key = `${member.id}|${startsOn}`;
              hours.set(key, (hours.get(key) ?? 0) + amount);
              await insert('membership.activity', {
                tenant_id: tenantId,
                member_id: member.id,
                done_on: doneOn,
                kind_id: known(items, `activity_kind:${kind}`),
                title,
                amount,
                learned,
                goal_id: at % 3 === 0 ? (goalIds[0] ?? null) : null,
                ...madeOn(earliest(addDays(doneOn, 3), today)),
              });
            }
          }
        }
        await review(years[0] ?? '', -330, 8, true);
        await review(years[1] ?? '', -24, 12, false);

        /** One year's review: a sample anyone can draw again from its seed. */
        async function review(startsOn: string, asked: number, size: number, closed: boolean) {
          const year = startsOn.slice(0, 4);
          const pool = practitioners.filter(
            (member) => inYear(member, startsOn) && member.standing,
          );
          const ids = pool.map(({ id }) => id);
          const jordan = pool.find(({ index }) => index === 0)?.id;
          // The visitor who signs in as Jordan should have one to send, so the
          // demo keeps the first seed whose sample has them in it.
          let seed = `demo-${year}`;
          let drawn = await drawSample(seed, ids, size);
          for (
            let turn = 1;
            !closed && jordan !== undefined && !drawn.includes(jordan);
            turn += 1
          ) {
            seed = `demo-${year}-${String(turn)}`;
            drawn = await drawSample(seed, ids, size);
          }
          const reviewId = await insert('membership.review', {
            tenant_id: tenantId,
            title: `Development records, ${year}`,
            starts_on: startsOn,
            ends_on: addDays(addMonths(startsOn, 12), -1),
            grade_ids: [known(grades, 'practitioner')],
            skip_years: 0,
            method: 'sha256_rank_v1',
            seed,
            requested: size,
            population: ids.length,
            words:
              'We look at a few records each year to see how members are getting on, and to learn what training to put on. It is not a test.',
            reply_by: day(asked + 42),
            closed_at: closed ? noon(day(asked + 70)) : null,
            ...madeOn(day(asked)),
          });
          // Where Jordan falls in the sample is chance, and theirs is always still to
          // send, so an open review counts the others alone. Counted with them, one
          // demo in twelve had no record sent back.
          const others = drawn.filter((id) => id !== jordan);
          for (const [at, memberId] of drawn.entries()) {
            const logged = hours.get(`${memberId}|${startsOn}`) ?? 0;
            const place = closed ? at : others.indexOf(memberId);
            const status = statusOf(place, logged, closed, memberId === jordan);
            const decided = status === 'met' || status === 'not_met' || status === 'excused';
            const decidedOn = day(asked + (closed ? 55 + at : 15));
            await insert('membership.review_member', {
              tenant_id: tenantId,
              review_id: reviewId,
              member_id: memberId,
              rank: at + 1,
              status,
              sent_at:
                status === 'asked' || status === 'excused' ? null : noon(day(asked + 6 + (at % 8))),
              answer:
                status === 'returned'
                  ? 'Could you add a line on what you took from the conference? The hours are fine.'
                  : status === 'not_met'
                    ? `You logged ${String(logged)} hours of the 20 we ask for. Please talk to us about this year.`
                    : '',
              note: status === 'excused' ? 'On leave for most of the year.' : '',
              decided_at: decided ? noon(decidedOn) : null,
              decided_by: decided ? lead : null,
              ...madeOn(day(asked)),
            });
          }
        }
      }
    },
  );
}

/** Where each record drawn for a review has got to. None is met on a handful of hours. */
function statusOf(at: number, logged: number, closed: boolean, jordan: boolean) {
  if (closed) return at === 5 ? 'excused' : logged < 7 ? 'not_met' : 'met';
  if (jordan) return 'asked';
  const steps = ['sent', 'met', 'sent', 'asked', 'returned', 'met', 'asked', 'sent'] as const;
  const step = steps[at % steps.length] ?? 'asked';
  return step === 'met' && logged < 14 ? 'sent' : step;
}

/** Whole days from one day to a later one. */
const daysFrom = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const earliest = (one: string, other: string): string => (one < other ? one : other);

const endOf = (startsOn: string, months: number | null): string | null =>
  months === null ? null : addDays(addMonths(startsOn, months), -1);

/** Everyone who belongs or has belonged: Jordan and the charity first, then people, then organisations. */
async function whoBelongs(writer: PartWriter): Promise<Row[]> {
  const { client, tenant, tenantId } = writer;
  const { rows: jordan } = await client.query<{ id: string }>(
    'SELECT id FROM party.person WHERE tenant_id = $1 AND email = $2',
    [tenantId, personEmail(tenant, 'applicants', ['Jordan', 'Heslop'])],
  );
  const { rows: volunteers } = await client.query<{ id: string }>(
    `SELECT id FROM party.person WHERE tenant_id = $1 AND email LIKE '%@volunteers.%'
     ORDER BY email LIMIT 9`,
    [tenantId],
  );
  const { rows: names } = await client.query<{ name: string }>(
    `SELECT given_name || ' ' || family_name AS name FROM party.person WHERE tenant_id = $1`,
    [tenantId],
  );
  const { rows: organisations } = await client.query<{ id: string; contact: string; name: string }>(
    `SELECT DISTINCT ON (o.name) o.id, r.subject_id AS contact, o.name
     FROM party.organisation o
     JOIN party.relationship r
       ON r.tenant_id = o.tenant_id AND r.object_id = o.id AND r.ends_on IS NULL
     WHERE o.tenant_id = $1
     ORDER BY o.name, r.created_at, r.subject_id`,
    [tenantId],
  );
  const charity = organisations.find(({ name }) => name === JORDANS_CHARITY);
  const jordanId = jordan[0]?.id;
  if (charity === undefined || jordanId === undefined) {
    throw new Error('The demo has no Jordan Heslop to be a member.');
  }
  const rows: Row[] = [
    {
      partyId: jordanId,
      contacts: [],
      grade: 'practitioner',
      joined: -1_082,
      steady: true,
      index: 0,
    },
  ];
  const taken = new Set(names.map(({ name }) => name));
  const pattern: readonly GradeKey[] = [
    'practitioner',
    'friend',
    'practitioner',
    'friend',
    'practitioner',
    'student',
    'practitioner',
    'friend',
  ];
  let turn = 0;
  for (let index = 1; index <= PEOPLE; index += 1) {
    const volunteer = index % 11 === 3 ? volunteers.shift() : undefined;
    let partyId = volunteer?.id;
    while (partyId === undefined) {
      const name = nameAt(turn);
      turn += 1;
      const whole = name.join(' ');
      if (taken.has(whole)) continue;
      taken.add(whole);
      partyId = await addPerson(writer, name, personEmail(tenant, 'members', name));
    }
    rows.push({
      partyId,
      contacts: [],
      grade:
        index % 50 === 40 ? 'honorary' : (pattern[turnOf(index, 3) % pattern.length] ?? 'friend'),
      // More joined lately than at the start, as a scheme that is growing does.
      joined: -4 - Math.floor((1_440 * ((index * 37) % 149) ** 1.35) / 149 ** 1.35),
      steady: false,
      index,
    });
  }
  const step = Math.floor(organisations.length / ORGANISATIONS);
  const picked = Array.from({ length: ORGANISATIONS }, (_, at) => organisations[at * step + 7]);
  for (const [at, organisation] of [charity, ...picked].entries()) {
    if (organisation === undefined || (at > 0 && organisation.id === charity.id)) continue;
    rows.push({
      partyId: organisation.id,
      contacts: [organisation.contact],
      grade: 'organisation',
      // Jordan's renews next month, and is asked for now.
      joined: at === 0 ? -365 - 341 : -9 - ((at * 211) % 1_300),
      steady: false,
      index: at === 0 ? 200 : 200 + at,
    });
  }
  return rows;
}
