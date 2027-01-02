// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading submissions as the staff contracts answer them (ADR 0004). A
// submission is a submitted or withdrawn application: drafts are left out
// of every query here, so no filter or id reaches one. Row-level security
// keeps every query inside the caller's tenant. Answers are projected for
// staff from the pinned form version, so aggregate-only answers never leave
// this file. The filters name fields of the application and its round, and
// never an answer.

import { canSee, questionsOf, type FormDefinition } from '@pixel-scientists/domain/forms';
import { searchPattern } from '@pixel-scientists/domain/platform';
import type { ExpressionBuilder } from '@pixel-scientists/db';
import {
  isOutside,
  NAME_WITHHELD,
  projectedAnswers,
  withholdsNames,
  type OutsideCaller,
} from '@pixel-scientists/domain/api';
import type { PersonName } from '@pixel-scientists/party/contracts';
import {
  applicantNameRows,
  applicantsMatching,
  contactDetails,
  organisationDetails,
  organisationNames,
  organisationSummaries,
  peopleByIds,
  peopleByUserIds,
  readOrganisationSnapshot,
} from '@pixel-scientists/party/server';

import {
  applicantKind,
  applicantNames,
  applicantParty,
  individualAsApplicant,
} from '../applicants.ts';
import {
  asksEligibility,
  submissionStatuses,
  type ApplicationStatus,
  type Outcome,
  type Submission,
  type SubmissionEvent,
  type SubmissionPage,
  type SubmissionQuery,
  type SubmissionRoute,
  type SubmissionSort,
  type SubmissionSummary,
} from '../../contracts/index.ts';
import { submittedAnswers, unsentAnswers } from '../applications/kept.ts';
import { stillLate } from '../applications/late.ts';
import { newestApplicationForm } from '../forms/application-form.ts';
import { definitionOf } from '../forms/read.ts';
import type { Tx } from '../programme/tables.ts';
import type { SubmissionContext } from './context.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { alsoSentBy, sameNumbers } from './connected.ts';
import { submissionsDb, type SubmissionTables } from './tables.ts';

const PAGE_SIZE = 50;

/** Who a submission is read for. */
type Reader = Pick<SubmissionContext['membership'], 'permissions'>;

const STATUSES = Object.keys(submissionStatuses) as [
  keyof typeof submissionStatuses,
  ...(keyof typeof submissionStatuses)[],
];

type Filters = Omit<SubmissionQuery, 'cursor' | 'q' | 'sort' | 'dir'> & {
  /** A search: its words, and the applicants whose names or identifiers match them. */
  readonly named?: {
    readonly words: string;
    readonly applicants: readonly string[];
    readonly organisationsOnly: boolean;
  };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The filters with a search's words looked up: in applicants' names, identifiers and import references. */
async function lookedUp(
  tx: Tx,
  caller: OutsideCaller,
  { q, ...filters }: Omit<SubmissionQuery, 'cursor' | 'sort' | 'dir'>,
): Promise<Filters> {
  const words = q?.trim() ?? '';
  if (words === '') return filters;
  return {
    ...filters,
    named: {
      words,
      applicants: await applicantsMatching(tx, words),
      // Finding a person by name would say the name that the list leaves out.
      organisationsOnly: withholdsNames(caller),
    },
  };
}

/** The tables `matching` joins, by the names its queries use. */
type ListTables = SubmissionTables & {
  a: SubmissionTables['grants.application'];
  r: SubmissionTables['grants.round'];
  p: SubmissionTables['grants.programme'];
  s: SubmissionTables['grants.stage'];
};

/** Submissions with their round, programme and stage, narrowed by the filters. */
function matching(tx: Tx, filters: Filters) {
  let query = submissionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .where('a.status', 'in', STATUSES);
  if (filters.programmeId !== undefined) query = query.where('p.id', '=', filters.programmeId);
  if (filters.roundId !== undefined) query = query.where('r.id', '=', filters.roundId);
  if (filters.stageId !== undefined) query = query.where('s.id', '=', filters.stageId);
  if (filters.status !== undefined) query = query.where('a.status', '=', filters.status);
  if (filters.late !== undefined)
    query = query.where((eb) => eb(stillLate(eb), '=', filters.late ?? false));
  if (filters.organisationId !== undefined) {
    query = query.where('a.organisation_id', '=', filters.organisationId);
  }
  if (filters.applicantPersonId !== undefined) {
    query = query.where('a.applicant_person_id', '=', filters.applicantPersonId);
  }
  if (filters.eligibility !== undefined) {
    const outcome = filters.eligibility;
    query = query.where((eb) => eb(latestEligibility(eb), '=', outcome));
  }
  const sent = filters.outcome;
  if (sent === 'none') {
    query = query.where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.decision as d')
            .select('d.id')
            .whereRef('d.application_id', '=', 'a.id')
            .where('d.released_at', 'is not', null),
        ),
      ),
    );
  } else if (sent !== undefined) {
    query = query.where((eb) =>
      eb.and([
        eb(latestDecision(eb).select('d.outcome'), '=', sent),
        eb(latestDecision(eb).select('d.released_at'), 'is not', null),
      ]),
    );
  }
  const named = filters.named;
  if (named !== undefined) {
    query = query.where((eb) =>
      eb.or([
        ...(named.applicants.length > 0
          ? [
              eb(
                named.organisationsOnly
                  ? eb.ref('a.organisation_id')
                  : eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'),
                'in',
                named.applicants,
              ),
            ]
          : []),
        eb('a.external_reference', '~*', searchPattern(named.words)),
        ...(UUID.test(named.words) ? [eb('a.id', '=', named.words.toLowerCase())] : []),
      ]),
    );
  }
  return query;
}

/** The outcome of an application's most recent eligibility check, null if it has none. */
function latestEligibility(
  eb: ExpressionBuilder<SubmissionTables & { a: SubmissionTables['grants.application'] }, 'a'>,
) {
  return eb
    .selectFrom('grants.eligibility_result as e')
    .select('e.outcome')
    .whereRef('e.application_id', '=', 'a.id')
    .orderBy('e.checked_at', 'desc')
    .orderBy('e.id', 'desc')
    .limit(1);
}

/** The latest decision recorded on an application, as outcome and release time. */
function latestDecision(
  eb: ExpressionBuilder<SubmissionTables & { a: SubmissionTables['grants.application'] }, 'a'>,
) {
  return eb
    .selectFrom('grants.decision as d')
    .whereRef('d.application_id', '=', 'a.id')
    .orderBy('d.recorded_at', 'desc')
    .orderBy('d.id', 'desc')
    .limit(1);
}

const summaryColumns = [
  'a.id',
  'a.status',
  'a.submitted_at',
  'a.organisation_id',
  'a.applicant_person_id',
  'a.submission_route',
  'r.id as round_id',
  'r.title as round_title',
  'p.id as programme_id',
  'p.title as programme_title',
  's.id as stage_id',
  's.name as stage_name',
  'a.form_version_id',
] as const;

interface SummaryRow {
  readonly id: string;
  readonly status: ApplicationStatus;
  readonly submitted_at: Date;
  readonly submitted_late: boolean;
  readonly organisation_id: string | null;
  readonly applicant_person_id: string;
  readonly submission_route: SubmissionRoute;
  readonly round_id: string;
  readonly round_title: string;
  readonly programme_id: string;
  readonly programme_title: string;
  readonly stage_id: string;
  readonly stage_name: string;
  readonly form_version_id: string;
  readonly eligibility: SubmissionSummary['eligibility'];
  readonly decision_outcome: Outcome | null;
  readonly decision_released_at: Date | null;
}

/** The applications among `ids` that are with their applicant for changes now (migration 0300). */
async function withApplicant(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await submissionsDb(tx)
    .selectFrom('grants.application_revision')
    .select('application_id')
    .where('application_id', 'in', ids)
    .where('closing', 'is', null)
    .execute();
  return new Set(rows.map((row) => row.application_id));
}

/** The form versions among `ids` that ask an eligibility question. */
async function askingEligibility(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await submissionsDb(tx)
    .selectFrom('grants.form_version')
    .select(['id', 'definition'])
    .where('id', 'in', [...new Set(ids)])
    .execute();
  return new Set(
    rows.flatMap((row) => {
      const definition = definitionOf(row.definition);
      return definition !== null && asksEligibility(definition) ? [row.id] : [];
    }),
  );
}

/** A submission's decision as an API client or an agent is told it: nothing until it is released (rule 8). */
export const untilReleased = ({
  decision,
}: Pick<SubmissionSummary, 'decision'>): SubmissionSummary['decision'] =>
  decision?.released === true ? decision : null;

function toSummary(
  row: SummaryRow,
  organisationName: string,
  eligibilityAsked: boolean,
  open: ReadonlySet<string> = new Set(),
): SubmissionSummary {
  return {
    id: row.id,
    programme: { id: row.programme_id, title: row.programme_title },
    round: { id: row.round_id, title: row.round_title },
    stage: { id: row.stage_id, name: row.stage_name },
    organisation: { id: applicantParty(row), name: organisationName },
    applicantKind: applicantKind(row),
    // The query admits only submitted and withdrawn applications.
    status: row.status as SubmissionSummary['status'],
    submittedAt: row.submitted_at.toISOString(),
    late: row.submitted_late,
    eligibility: row.eligibility,
    eligibilityAsked,
    submissionRoute: row.submission_route,
    decision:
      row.decision_outcome === null
        ? null
        : { outcome: row.decision_outcome, released: row.decision_released_at !== null },
    withApplicant: open.has(row.id),
  };
}

/**
 * What a submission sorts by. Names sort without regard to case, and an
 * individual by the name the list shows for them.
 */
function sortValue(
  tx: Tx,
  eb: ExpressionBuilder<ListTables, 'a' | 'r' | 'p' | 's'>,
  sort: SubmissionSort,
) {
  switch (sort) {
    case 'submitted':
      // Only ever compared in the database, so its type here does not matter.
      return eb.ref('a.submitted_at').$castTo<string>();
    case 'round':
      return eb.fn<string>('lower', ['r.title']);
    case 'stage':
      return eb.fn<string>('lower', ['s.name']);
    case 'organisation': {
      const { organisations, people } = applicantNameRows(tx);
      return eb.fn<string>('lower', [
        eb.fn.coalesce(
          eb
            .selectFrom(organisations.as('o'))
            .select('o.name')
            .whereRef('o.id', '=', 'a.organisation_id'),
          eb
            .selectFrom(people.as('n'))
            .select('n.name')
            .whereRef('n.id', '=', 'a.applicant_person_id'),
          eb.val(''),
        ),
      ]);
    }
  }
}

/**
 * A page of submissions in the order asked for, the latest submitted first
 * unless told otherwise. Rows that sort alike keep one order, by id. Returns
 * null if the cursor does not name a submission in this tenant.
 */
export async function readSubmissions(
  tx: Tx,
  caller: OutsideCaller,
  { cursor, sort: given, dir, ...asked }: SubmissionQuery,
): Promise<SubmissionPage | null> {
  const filters = await lookedUp(tx, caller, asked);
  const sort = given ?? 'submitted';
  const direction = dir ?? (given === undefined ? 'desc' : 'asc');
  let query = matching(tx, filters)
    .select(summaryColumns)
    .select((eb) => stillLate(eb).as('submitted_late'))
    .select((eb) => latestEligibility(eb).as('eligibility'))
    .select((eb) => latestDecision(eb).select('d.outcome').as('decision_outcome'))
    .select((eb) => latestDecision(eb).select('d.released_at').as('decision_released_at'))
    .orderBy((eb) => sortValue(tx, eb, sort), direction)
    .orderBy('a.id', direction)
    .limit(PAGE_SIZE + 1);

  if (cursor !== undefined) {
    const after = decodeCursor(cursor);
    const found =
      after === null
        ? undefined
        : await submissionsDb(tx)
            .selectFrom('grants.application')
            .select('id')
            .where('id', '=', after)
            .where('status', 'in', STATUSES)
            .executeTakeFirst();
    if (found === undefined) return null;
    // The value is worked out in the database, where a time keeps its microseconds.
    const last = matching(tx, {})
      .select((eb) => sortValue(tx, eb, sort).as('value'))
      .where('a.id', '=', found.id);
    const past = direction === 'asc' ? '>' : '<';
    query = query.where((eb) =>
      eb.or([
        eb(sortValue(tx, eb, sort), past, last),
        eb.and([eb(sortValue(tx, eb, sort), '=', last), eb('a.id', past, found.id)]),
      ]),
    );
  }

  const rows = await query.execute();
  const { total } = await matching(tx, filters)
    .select((eb) => eb.fn.countAll<string>().as('total'))
    .executeTakeFirstOrThrow();
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const names = await applicantNames(tx, page.map(applicantParty));
  const open = await withApplicant(
    tx,
    page.map((row) => row.id),
  );
  const asking = await askingEligibility(
    tx,
    page.map((row) => row.form_version_id),
  );
  return {
    submissions: page.map((row) => {
      const name =
        row.organisation_id === null && withholdsNames(caller)
          ? NAME_WITHHELD
          : (names.get(applicantParty(row)) ?? '');
      const summary = toSummary(row, name, asking.has(row.form_version_id), open);
      return isOutside(caller) ? { ...summary, decision: untilReleased(summary) } : summary;
    }),
    total: Number(total),
    nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last.id) : null,
  };
}

export const fullName = (
  person: { givenName: string | null; familyName: string | null } | undefined,
) => {
  const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
  return name === '' ? null : name;
};

/** Each membership's holder by name, when their account has a person record. */
export async function peopleByMembership(
  tx: Tx,
  membershipIds: readonly string[],
): Promise<ReadonlyMap<string, PersonName | undefined>> {
  const ids = [...new Set(membershipIds)];
  if (ids.length === 0) return new Map();
  const members = await submissionsDb(tx)
    .selectFrom('app.membership')
    .select(['id', 'user_id'])
    .where('id', 'in', ids)
    .execute();
  const people = await peopleByUserIds(
    tx,
    members.map((member) => member.user_id),
  );
  return new Map(members.map((member) => [member.id, people.get(member.user_id)] as const));
}

/** Where the reader opens an organisation's record: the crm tool's page, or none while crm is off or closed to them. */
async function organisationHref(
  tx: Tx,
  reader: Reader,
  organisationId: string,
): Promise<string | null> {
  if (!reader.permissions.has('crm.records.read')) return null;
  const crm = await submissionsDb(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'crm')
    .executeTakeFirst();
  return crm?.enabled === true ? `/crm/organisations/${organisationId}` : null;
}

/** The questions staff may see on the round's newest published form that this version does not have, by label. */
async function neverAsked(
  tx: Tx,
  roundId: string,
  version: number,
  definition: FormDefinition,
): Promise<string[]> {
  const newest = newestApplicationForm(
    await submissionsDb(tx)
      .selectFrom('grants.form_version')
      .select('definition')
      .where('round_id', '=', roundId)
      .where('status', '=', 'published')
      .where('version', '>', version)
      .orderBy('version', 'desc')
      .execute(),
  );
  const now = definitionOf(newest?.definition ?? null);
  if (now === null) return [];
  const asked = new Set(definition.sections.flatMap(({ fields }) => fields.map(({ id }) => id)));
  return questionsOf(now)
    .filter((field) => !asked.has(field.id) && canSee(field, 'staff'))
    .map(({ label }) => label);
}

/** One submission, or undefined where there is none, a draft's id included. */
export async function readSubmission(
  tx: Tx,
  reader: Reader,
  id: string,
): Promise<Submission | undefined> {
  const db = submissionsDb(tx);
  const row = await matching(tx, {})
    .innerJoin('grants.form_version as f', 'f.id', 'a.form_version_id')
    .select([
      ...summaryColumns,
      'a.answers',
      'a.host_organisation_id',
      'a.created_by',
      'a.updated_by',
      'a.submitted_by',
      'a.withdrawn_at',
      'a.organisation_snapshot_id',
      'f.id as form_id',
      'f.version as form_version',
      'f.status as form_status',
      'f.definition',
    ])
    .select((eb) => stillLate(eb).as('submitted_late'))
    .select((eb) => latestEligibility(eb).as('eligibility'))
    .select((eb) => latestDecision(eb).select('d.outcome').as('decision_outcome'))
    .select((eb) => latestDecision(eb).select('d.released_at').as('decision_released_at'))
    .select((eb) =>
      latestDecision(eb)
        .innerJoin('grants.decision_feedback as w', 'w.decision_id', 'd.id')
        .where('d.released_at', 'is not', null)
        .select('w.feedback')
        .as('feedback_given'),
    )
    .where('a.id', '=', id)
    .executeTakeFirst();
  const definition = definitionOf(row?.definition ?? null);
  if (row === undefined || definition === null) return undefined;

  const organisation =
    row.organisation_id === null
      ? await individualAsApplicant(tx, row.applicant_person_id)
      : (await organisationSummaries(tx, [row.organisation_id]))[0];
  if (organisation === undefined) return undefined;

  const checks = await db
    .selectFrom('grants.eligibility_result')
    .select(['outcome', 'stopping_field_id', 'checked_at'])
    .where('application_id', '=', id)
    .orderBy('checked_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const moves = await db
    .selectFrom('grants.stage_transition as x')
    .leftJoin('grants.stage as f', 'f.id', 'x.from_stage_id')
    .innerJoin('grants.stage as t', 't.id', 'x.to_stage_id')
    .select([
      'x.moved_at',
      'x.moved_by',
      'f.id as from_id',
      'f.name as from_name',
      't.id as to_id',
      't.name as to_name',
    ])
    .where('x.application_id', '=', id)
    .orderBy('x.moved_at')
    .orderBy('x.id')
    .execute();

  const returns = await db
    .selectFrom('grants.application_revision')
    .select([
      'id',
      'requested_at',
      'requested_by',
      'closing',
      'closed_at',
      'closed_by',
      'changed_fields',
    ])
    .where('application_id', '=', id)
    .orderBy('requested_at')
    .orderBy('id')
    .execute();
  // Taken back before v1.2.4, the application kept whatever had been changed by then.
  const unsent = await unsentAnswers(tx, id);
  const changedAt = returns.findLast(
    (row) =>
      row.closed_at !== null &&
      (row.closing === 'resubmitted' || (row.changed_fields.length > 0 && !unsent.has(row.id))),
  )?.closed_at;

  // The applicant made the application and submitted it, and only they can withdraw it.
  const people = await peopleByMembership(tx, [
    ...(row.created_by === null ? [] : [row.created_by]),
    ...(row.updated_by === null ? [] : [row.updated_by]),
    ...(row.submitted_by === null ? [] : [row.submitted_by]),
    ...moves.map((move) => move.moved_by),
    ...returns.flatMap((row) => [
      row.requested_by,
      ...(row.closed_by === null ? [] : [row.closed_by]),
    ]),
  ]);
  const nameOf = (membershipId: string | null) =>
    fullName(membershipId === null ? undefined : people.get(membershipId));
  const applicant = row.created_by === null ? undefined : people.get(row.created_by);
  const details = await contactDetails(tx, row.applicant_person_id);
  if (details === null) return undefined;
  // An erased record keeps an address made up to stay unique, which is nobody's.
  const contactable =
    (await peopleByIds(tx, [row.applicant_person_id])).get(row.applicant_person_id)?.current ===
    true;
  const current =
    row.organisation_id === null ? null : await organisationDetails(tx, row.organisation_id);
  if (row.organisation_id !== null && current === null) return undefined;
  const host =
    row.host_organisation_id === null
      ? null
      : {
          id: row.host_organisation_id,
          name:
            (await organisationNames(tx, [row.host_organisation_id])).get(
              row.host_organisation_id,
            ) ?? '',
          href: await organisationHref(tx, reader, row.host_organisation_id),
        };
  // A snapshot is evidence: it is shown as it was taken, never merged with the record.
  const snapshot =
    row.organisation_snapshot_id === null
      ? null
      : await readOrganisationSnapshot({ tx }, row.organisation_snapshot_id);

  // One brought in from another system was on a form of its own, not an earlier version of this one.
  const notAsked =
    row.form_status === 'published'
      ? await neverAsked(tx, row.round_id, row.form_version, definition)
      : [];

  const sentAlso = await alsoSentBy(tx, row.round_id, row.applicant_person_id, id);
  const sameNumber =
    row.organisation_id === null
      ? undefined
      : (await sameNumbers(tx, row.round_id, [row.organisation_id])).get(row.organisation_id);

  // Order is the order things happened: a withdrawn application never moves again.
  const between: SubmissionEvent[] = [
    ...moves.map((move) => ({
      event: 'stage_changed' as const,
      at: move.moved_at.toISOString(),
      by: nameOf(move.moved_by),
      from: move.from_id === null ? null : { id: move.from_id, name: move.from_name ?? '' },
      to: { id: move.to_id, name: move.to_name },
    })),
    ...returns.flatMap((sent): SubmissionEvent[] => [
      { event: 'sent_back', at: sent.requested_at.toISOString(), by: nameOf(sent.requested_by) },
      ...(sent.closed_at === null
        ? []
        : [
            {
              event:
                sent.closing === 'resubmitted' ? ('sent_again' as const) : ('taken_back' as const),
              at: sent.closed_at.toISOString(),
              by: nameOf(sent.closed_by),
            },
          ]),
    ]),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const history: SubmissionEvent[] = [
    { event: 'submitted', at: row.submitted_at.toISOString(), by: nameOf(row.created_by) },
    ...between,
    ...(row.withdrawn_at === null
      ? []
      : [
          {
            event: 'withdrawn' as const,
            at: row.withdrawn_at.toISOString(),
            by: nameOf(row.updated_by),
          },
        ]),
  ];

  return {
    ...toSummary(
      row,
      organisation.name,
      asksEligibility(definition),
      await withApplicant(tx, [row.id]),
    ),
    form: { id: row.form_id, version: row.form_version, definition },
    ...(notAsked.length === 0 ? {} : { notAsked }),
    answers: projectedAnswers(definition, await submittedAnswers(tx, id, row.answers), 'staff'),
    ...(changedAt === null || changedAt === undefined
      ? {}
      : { answersChangedAt: changedAt.toISOString() }),
    organisation,
    organisationSnapshot: snapshot,
    ...(current === null || row.organisation_id === null
      ? {}
      : {
          currentOrganisation: {
            ...current,
            href: await organisationHref(tx, reader, row.organisation_id),
          },
        }),
    host,
    contact: {
      personId: row.applicant_person_id,
      givenName: details.givenName,
      // Party's contact details have no family name, so it is read from the applicant's own account.
      familyName:
        applicant?.personId === row.applicant_person_id ? (applicant.familyName ?? null) : null,
      email: contactable ? details.email : null,
    },
    ...(sentAlso.length === 0 ? {} : { sentAlso }),
    ...(sameNumber === undefined ? {} : { sameNumber }),
    submittedBy:
      row.submitted_by === null
        ? null
        : { membershipId: row.submitted_by, name: nameOf(row.submitted_by) },
    ...(row.feedback_given ? { feedbackGiven: row.feedback_given } : {}),
    withdrawnAt: row.withdrawn_at?.toISOString() ?? null,
    eligibilityChecks: checks.map((check) => ({
      outcome: check.outcome,
      fieldId: check.stopping_field_id,
      checkedAt: check.checked_at.toISOString(),
    })),
    history,
  };
}
