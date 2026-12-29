// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a seed scenario holds, and how it is written. Every name, address and
// number in a scenario is synthetic. The seed connects as migrator, which
// forced row-level security binds like any app role (ADR 0003), so it sets
// each tenant in turn and writes that tenant's rows, all in one transaction.
// Actor columns stay null, as for anything the system does, except where the
// schema needs a member: the administrator switches the tenant's tools
// (unless the tenant lists them, when the operator does), the programme
// manager publishes forms, moves applications on, fills reviewer pools and
// records decisions, and applicants start, check and submit their own.

import { argon2Sync, createHash, randomBytes, randomUUID } from 'node:crypto';

import { checkEligibility, parseDefinition } from '@pixel-scientists/domain/forms';
import {
  permissionsFor,
  readyModuleIds,
  type Preset,
  type Role,
  type ReadyModuleId,
} from '@pixel-scientists/domain/platform';
import type pg from 'pg';

import { switchOnAsOperator } from './operator-switch.ts';

/** Given name, family name and role. The address is given.family@<slug>.example. */
export type StaffMember = readonly [givenName: string, familyName: string, role: Role];

export interface Criterion {
  readonly label: string;
  readonly guidance: string;
  readonly weight: number;
  /** What each score means, from 1 to 5, where the funder has said. */
  readonly levels?: readonly [string, string, string, string, string];
}

export interface Round {
  readonly title: string;
  /** Wall-clock times in `timezone`, to the minute, as the round contract takes them. */
  readonly opensAt: string;
  readonly closesAt: string;
  readonly timezone: string;
  readonly budgetMinor: number;
  readonly awardMinMinor: number;
  readonly awardMaxMinor: number;
  readonly latePolicy: 'refuse' | 'accept_and_flag';
  /** In order. Criteria are scored on the default scale, 1 to 5. */
  readonly stages: readonly {
    readonly name: string;
    readonly criteria?: readonly Criterion[];
    /** Questions reviewers answer in words at this stage (issue 92). */
    readonly questions?: readonly ReviewQuestion[];
    /** The panel also sees scores that allow for how harsh or generous each reviewer is. */
    readonly adjustScores?: boolean;
  }[];
  /** Version 1 of the application form, published the day before the round opens. */
  readonly form?: unknown;
  /** Staff in the round's reviewer pool, by given and family name, added when it closes. */
  readonly reviewers?: readonly (readonly [givenName: string, familyName: string])[];
  /** People apply for themselves; each application's organisation is where they would be hosted. */
  readonly individuals?: boolean;
  readonly applications?: readonly Application[];
}

/**
 * A pool reviewer's assignment to an application at the stage it reached,
 * made a day after it got there, with the scores saved so far, in the order
 * of the stage's criteria. A submitted review scores every criterion, and
 * the database gives it the time the seed runs as its submission time.
 */
export interface Review {
  readonly reviewer: readonly [givenName: string, familyName: string];
  readonly scores: readonly (readonly [score: number, comment: string])[];
  readonly submitted?: boolean;
  /** An earlier stage the review was for, by name; without one, the stage the application reached. */
  readonly stage?: string;
  /** Answers to the stage's questions in words, in order. */
  readonly answers?: readonly string[];
}

export interface ReviewQuestion {
  readonly label: string;
  readonly guidance?: string;
  readonly required?: boolean;
}

export interface Organisation {
  readonly name: string;
  readonly legalForm: string;
  readonly addressLine1: string;
  readonly town: string;
  readonly postcode: string;
  /** The ISO 3166-1 code of the address's country, where it is not GB. */
  readonly countryCode?: string;
}

/** A recorded decision, never released by the seed: an award has its amount in pence. */
export type Decision = (
  | { readonly outcome: 'accepted'; readonly amountMinor: number }
  | { readonly outcome: 'waitlisted' | 'declined' }
) & {
  /** Released a day after it was recorded, with its email sent to the applicant. */
  readonly released?: boolean;
};

/**
 * A submitted application, from an applicant with an account who is a
 * contact for their organisation. Its eligibility is checked when it
 * starts. Submitting puts it in the first stage, and the programme manager
 * moves it on a stage a day after the round closes, up to `stage`.
 */
export interface Application {
  /** Given and family name. The address is given.family@applicants.<slug>.example. */
  readonly applicant: readonly [givenName: string, familyName: string];
  readonly organisation: Organisation;
  readonly answers: Readonly<Record<string, unknown>>;
  /** Wall-clock times in the round's time zone. Late when submitted after the round closes. */
  readonly startedAt: string;
  /** Left out for a draft: started, not sent, in no stage, with no review or decision. */
  readonly submittedAt?: string;
  readonly withdrawnAt?: string;
  readonly stage: string;
  readonly reviews?: readonly Review[];
  /** Recorded by the programme manager a day after the application reached its stage. */
  readonly decision?: Decision;
}

export interface Template {
  readonly subject: string;
  readonly body: string;
}

export interface Programme {
  /** A grant programme when left out. */
  readonly kind?: 'grant' | 'prize' | 'challenge' | 'fellowship';
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly status: 'draft' | 'open' | 'closed';
  readonly rounds: readonly Round[];
  /** Version 1 of each outcome's email. */
  readonly templates: Readonly<Record<'accepted' | 'waitlisted' | 'declined', Template>>;
}

export interface Tenant {
  readonly slug: string;
  readonly name: string;
  readonly staff: readonly StaffMember[];
  /**
   * Set by the first member who manages the tenant's settings. Without one,
   * the tenant has the default look.
   */
  readonly theme?: { readonly brandColour: string; readonly preset: Preset };
  readonly programmes?: readonly Programme[];
  /**
   * The tools the operator switches on when it makes the tenant, each with
   * its version and event; every other tool has no row, so it is off. With
   * no list, the administrator has grants on and every other tool off, as
   * development data with neither (S11-59).
   */
  readonly tools?: readonly ReadyModuleId[];
  /**
   * Its rounds and applications get the same id each time the seed runs, so
   * a link to one from outside, such as from a website, survives a reset.
   */
  readonly steadyLinks?: boolean;
}

export type Scenario = readonly Tenant[];

/** A tenant as written: its id, and the ids of the rows written for it, by table. */
export interface SeededTenant {
  readonly id: string;
  readonly slug: string;
  readonly rows: Readonly<Record<string, readonly string[]>>;
}

export const emailOf = (tenant: Tenant, [givenName, familyName]: StaffMember): string =>
  `${givenName}.${familyName}@${tenant.slug}.example`.toLowerCase();

export const applicantEmailOf = (
  tenant: Tenant,
  [givenName, familyName]: Application['applicant'],
): string => `${givenName}.${familyName}@applicants.${tenant.slug}.example`.toLowerCase();

/** Every application in the tenant's rounds. */
export const applicationsOf = (tenant: Tenant): Application[] =>
  (tenant.programmes ?? []).flatMap((programme) =>
    programme.rounds.flatMap((round) => round.applications ?? []),
  );

const unpadded = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

/** An Argon2id hash in PHC form, with a new salt and the API's parameters (ADR 0010). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = argon2Sync('argon2id', {
    message: password,
    nonce: salt,
    memory: 19 * 1024,
    passes: 2,
    parallelism: 1,
    tagLength: 32,
  });
  return `$argon2id$v=19$m=19456,t=2,p=1$${unpadded(salt)}$${unpadded(hash)}`;
}

/**
 * Write `scenario` through `client`, connected as migrator, in one
 * transaction. Every account's password is `password`.
 */
export async function writeScenario(
  client: pg.ClientBase,
  scenario: Scenario,
  password: string,
): Promise<SeededTenant[]> {
  await client.query('BEGIN');
  try {
    const seeded: SeededTenant[] = [];
    for (const tenant of scenario) seeded.push(await writeTenant(client, tenant, password));
    await client.query('COMMIT');
    return seeded;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export type Insert = (table: string, values: Readonly<Record<string, unknown>>) => Promise<string>;

/** Inserts through `client`, keeping each new row's id in `rows` under its table. */
function inserter(client: pg.ClientBase, rows: Record<string, string[]>): Insert {
  return async (table, values) => {
    const name = table
      .split('.')
      .map((part) => client.escapeIdentifier(part))
      .join('.');
    const columns = Object.keys(values).map((column) => client.escapeIdentifier(column));
    const parameters = columns.map((_, index) => `$${String(index + 1)}`);
    const { rows: added } = await client.query<{ id: string }>(
      `INSERT INTO ${name} (${columns.join(', ')}) VALUES (${parameters.join(', ')}) RETURNING id`,
      Object.values(values),
    );
    const row = added[0];
    if (!row) throw new Error(`The insert into ${table} returned no row.`);
    (rows[table] ??= []).push(row.id);
    return row.id;
  };
}

/** An id worked out from words, so the same words always give the same one. */
export function steadyId(...words: readonly string[]): string {
  const hex = createHash('sha256').update(words.join('\n')).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    // Version 8 and its variant, which RFC 9562 keeps for ids made another way.
    `8${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** What the member who publishes forms and moves applications on may do. */
export const MANAGER = ['grants.programmes.manage', 'grants.applications.triage'] as const;

/** What writing a tenant's rows needs. */
interface Writer {
  readonly client: pg.ClientBase;
  readonly insert: Insert;
  readonly tenant: Tenant;
  readonly tenantId: string;
  readonly password: string;
  /** The first membership that may set up forms and move applications on. */
  readonly manager: string | undefined;
  /** Staff memberships by given and family name. */
  readonly staff: ReadonlyMap<string, string>;
  /** Applicants' accounts by address, so one person can apply more than once. */
  readonly applicants: Map<string, { membership: string; person: string }>;
  /** Applicants' organisations by applicant address and name, so one group can apply again. */
  readonly organisations: Map<string, string>;
  /** How often one applicant has applied for one group to one round. */
  readonly applied: Map<string, number>;
}

/** An account with a password, a membership with `role` and a person: their ids. */
async function addAccount(
  writer: Omit<Writer, 'manager' | 'staff' | 'applicants' | 'organisations' | 'applied'>,
  [givenName, familyName]: readonly [string, string, ...unknown[]],
  email: string,
  role: Role,
): Promise<{ membership: string; person: string }> {
  const { insert, tenantId, password } = writer;
  const userId = await insert('auth.user', {
    name: `${givenName} ${familyName}`,
    email,
    email_verified: true,
  });
  await insert('auth.account', {
    user_id: userId,
    account_id: userId,
    provider_id: 'credential',
    password: hashPassword(password),
  });
  const membership = await insert('app.membership', {
    tenant_id: tenantId,
    user_id: userId,
    roles: [role],
  });
  const person = await insert('party.party', { tenant_id: tenantId, kind: 'person' });
  await insert('party.person', {
    tenant_id: tenantId,
    id: person,
    given_name: givenName,
    family_name: familyName,
    email,
    user_id: userId,
  });
  return { membership, person };
}

/** Write one tenant's rows inside the caller's transaction, setting it as the tenant. */
export async function writeTenant(
  client: pg.ClientBase,
  tenant: Tenant,
  password: string,
): Promise<SeededTenant> {
  const tenantId = randomUUID();
  const rows: Record<string, string[]> = {};
  const insert = inserter(client, rows);

  // nosemgrep: tps-tenant-setting-only-in-tenant-context -- the seed runs as migrator against a checked local development database, setting each new tenant transaction-locally (ADR 0003)
  await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenantId]);
  await insert('app.tenant', { id: tenantId, slug: tenant.slug, name: tenant.name });
  const writer = { client, insert, tenant, tenantId, password };
  let settingsManager: string | undefined;
  let manager: string | undefined;
  const staff = new Map<string, string>();
  for (const member of tenant.staff) {
    const role = member[2];
    const { membership } = await addAccount(writer, member, emailOf(tenant, member), role);
    staff.set(`${member[0]} ${member[1]}`, membership);
    const granted = permissionsFor([role], 'console');
    if (granted.includes('platform.settings.manage')) settingsManager ??= membership;
    if (MANAGER.every((permission) => granted.includes(permission))) manager ??= membership;
  }
  // No tool is on without its row (ADR 0024).
  if (settingsManager === undefined) {
    throw new Error(`${tenant.slug} needs a member who manages settings to switch its tools.`);
  }
  if (tenant.tools) {
    await switchOnAsOperator(client, insert, tenantId, tenant.tools);
  } else {
    for (const module of readyModuleIds) {
      await insert('app.tenant_module', {
        tenant_id: tenantId,
        module,
        enabled: module === 'grants',
        updated_by: settingsManager,
      });
    }
  }
  if (tenant.theme) {
    await insert('app.tenant_theme', {
      tenant_id: tenantId,
      brand_colour: tenant.theme.brandColour,
      preset: tenant.theme.preset,
      updated_by: settingsManager,
    });
  }
  const applicants = new Map<string, { membership: string; person: string }>();
  const organisations = new Map<string, string>();
  const applied = new Map<string, number>();
  for (const programme of tenant.programmes ?? []) {
    await writeProgramme(
      { ...writer, manager, staff, applicants, organisations, applied },
      programme,
    );
  }
  return { id: tenantId, slug: tenant.slug, rows };
}

/** The instant that a wall-clock time names in a time zone, as PostgreSQL reads it. */
async function instant(client: pg.ClientBase, local: string, zone: string): Promise<Date> {
  const { rows } = await client.query<{ at: Date }>('SELECT $1::timestamp AT TIME ZONE $2 AS at', [
    local,
    zone,
  ]);
  const at = rows[0]?.at;
  if (!at) throw new Error(`${local} in ${zone} is not a time.`);
  return at;
}

async function writeProgramme(writer: Writer, programme: Programme): Promise<void> {
  const { client, insert, tenantId } = writer;
  const { title, summary, description, status, kind = 'grant' } = programme;
  const programmeId = await insert('grants.programme', {
    tenant_id: tenantId,
    title,
    summary,
    description,
    status,
    kind,
  });
  const templates = new Map<string, string>();
  for (const [outcome, { subject, body }] of Object.entries(programme.templates)) {
    const templateId = await insert('grants.email_template_version', {
      tenant_id: tenantId,
      programme_id: programmeId,
      outcome,
      version: 1,
      subject,
      body,
      purpose: 'transactional',
    });
    templates.set(outcome, templateId);
  }
  for (const round of programme.rounds) {
    const roundId = await insert('grants.round', {
      ...(writer.tenant.steadyLinks === true
        ? { id: steadyId(writer.tenant.slug, programme.title, round.title) }
        : {}),
      tenant_id: tenantId,
      programme_id: programmeId,
      title: round.title,
      opens_at: await instant(client, round.opensAt, round.timezone),
      closes_at: await instant(client, round.closesAt, round.timezone),
      timezone: round.timezone,
      budget_minor: round.budgetMinor,
      award_min_minor: round.awardMinMinor,
      award_max_minor: round.awardMaxMinor,
      late_policy: round.latePolicy,
    });
    const stages: string[] = [];
    const criteria: string[][] = [];
    const questions: string[][] = [];
    for (const [stageIndex, stage] of round.stages.entries()) {
      const stageId = await insert('grants.stage', {
        ...(writer.tenant.steadyLinks === true ? { id: steadyId(roundId, stage.name) } : {}),
        tenant_id: tenantId,
        round_id: roundId,
        name: stage.name,
        position: stageIndex + 1,
        adjust_scores: stage.adjustScores ?? false,
      });
      stages.push(stageId);
      const stageCriteria: string[] = [];
      criteria.push(stageCriteria);
      for (const [index, { label, guidance, weight, levels }] of (stage.criteria ?? []).entries()) {
        const criterionId = await insert('grants.rubric_criterion', {
          tenant_id: tenantId,
          stage_id: stageId,
          label,
          guidance,
          weight,
          score_words: levels ?? [],
          position: index + 1,
        });
        stageCriteria.push(criterionId);
      }
      const stageQuestions: string[] = [];
      questions.push(stageQuestions);
      for (const [index, question] of (stage.questions ?? []).entries()) {
        if (writer.manager === undefined)
          throw new Error(`${writer.tenant.name} needs a programme manager.`);
        stageQuestions.push(
          await insert('grants.review_question', {
            tenant_id: tenantId,
            stage_id: stageId,
            label: question.label,
            guidance: question.guidance ?? '',
            required: question.required ?? false,
            position: index + 1,
            created_by: writer.manager,
            updated_by: writer.manager,
          }),
        );
      }
    }
    if (round.form !== undefined) {
      await writeApplications(writer, round, {
        id: roundId,
        stages,
        criteria,
        questions,
        templates,
      });
    }
  }
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** What writing a round's applications needs of the round as written. */
interface WrittenRound {
  readonly id: string;
  readonly stages: readonly string[];
  /** Each stage's criteria, in order. */
  readonly criteria: readonly (readonly string[])[];
  /** Each stage's questions in words, in order. */
  readonly questions: readonly (readonly string[])[];
  /** The programme's email template versions, by outcome. */
  readonly templates: ReadonlyMap<string, string>;
}

/** Publish `round`'s form, fill its reviewer pool, then write its applications. */
async function writeApplications(
  writer: Writer,
  round: Round,
  written: WrittenRound,
): Promise<void> {
  const { client, insert, tenant, tenantId, manager } = writer;
  const parsed = parseDefinition(round.form);
  if (!parsed.success) throw new Error(`The form for ${round.title} is not a valid form.`);
  if (manager === undefined) throw new Error(`${tenant.name} needs a programme manager.`);
  const at = (local: string) => instant(client, local, round.timezone);
  const individuals = round.individuals ?? false;
  if (individuals) {
    await insert('grants.round_entry', {
      tenant_id: tenantId,
      round_id: written.id,
      applicants: 'individuals',
      host: 'required',
      created_by: manager,
      updated_by: manager,
    });
  }
  const opens = await at(round.opensAt);
  const closes = await at(round.closesAt);
  const formVersion = await insert('grants.form_version', {
    tenant_id: tenantId,
    round_id: written.id,
    version: 1,
    status: 'published',
    definition: parsed.data,
    published_at: new Date(opens.getTime() - DAY),
    published_by: manager,
    // Written the week before and last saved when published, not on the day the seed ran (#244).
    created_at: new Date(opens.getTime() - 8 * DAY),
    updated_at: new Date(opens.getTime() - DAY),
  });
  for (const name of round.reviewers ?? []) {
    await insert('grants.reviewer', {
      tenant_id: tenantId,
      round_id: written.id,
      membership_id: staffMember(writer, name),
      added_at: closes,
      added_by: manager,
    });
  }

  for (const application of round.applications ?? []) {
    const { applicant, organisation, answers } = application;
    const reached = round.stages.findIndex(({ name }) => name === application.stage);
    const stageId = written.stages[reached];
    if (stageId === undefined) throw new Error(`${round.title} has no stage ${application.stage}.`);
    const eligibility = checkEligibility(parsed.data, answers);
    if (eligibility.status === 'incomplete') {
      throw new Error(
        `An application to ${round.title} leaves an eligibility question unanswered.`,
      );
    }
    const email = applicantEmailOf(tenant, applicant);
    const own =
      writer.applicants.get(email) ?? (await addAccount(writer, applicant, email, 'applicant'));
    writer.applicants.set(email, own);
    // The same applicant applying again for the same group reuses it.
    const group = individuals ? organisation.name : `${email} ${organisation.name}`;
    let organisationId = writer.organisations.get(group);
    if (organisationId === undefined) {
      organisationId = await insert('party.party', {
        tenant_id: tenantId,
        kind: 'organisation',
      });
      await insert('party.organisation', {
        tenant_id: tenantId,
        id: organisationId,
        name: organisation.name,
        legal_form: organisation.legalForm,
        address_line1: organisation.addressLine1,
        address_town: organisation.town,
        address_postcode: organisation.postcode,
        ...(organisation.countryCode === undefined
          ? {}
          : { address_country_code: organisation.countryCode }),
      });
      if (!individuals) {
        await insert('party.relationship', {
          tenant_id: tenantId,
          type: 'contact_for',
          subject_id: own.person,
          subject_kind: 'person',
          object_id: organisationId,
          object_kind: 'organisation',
        });
      }
      writer.organisations.set(group, organisationId);
    }
    const from = individuals
      ? { applicant_kind: 'individual', host_organisation_id: organisationId }
      : { organisation_id: organisationId };

    // One applicant can apply for one group more than once in a round.
    const same = [tenant.slug, round.title, email, organisation.name].join('\n');
    const times = (writer.applied.get(same) ?? 0) + 1;
    writer.applied.set(same, times);
    const steady =
      tenant.steadyLinks === true ? { id: steadyId(written.id, same, String(times)) } : {};

    const startedAt = await at(application.startedAt);
    if (application.submittedAt === undefined) {
      const draftId = await insert('grants.application', {
        ...steady,
        tenant_id: tenantId,
        round_id: written.id,
        form_version_id: formVersion,
        applicant_person_id: own.person,
        ...from,
        status: 'draft',
        answers,
        created_at: startedAt,
        created_by: own.membership,
        updated_by: own.membership,
      });
      await insert('grants.eligibility_result', {
        tenant_id: tenantId,
        application_id: draftId,
        form_version_id: formVersion,
        outcome: eligibility.status,
        stopping_field_id: eligibility.status === 'stopped' ? eligibility.fieldId : null,
        checked_at: startedAt,
        checked_by: own.membership,
      });
      continue;
    }
    const submittedAt = await at(application.submittedAt);
    const { withdrawnAt } = application;
    const applicationId = await insert('grants.application', {
      ...steady,
      tenant_id: tenantId,
      round_id: written.id,
      form_version_id: formVersion,
      applicant_person_id: own.person,
      ...from,
      status: withdrawnAt === undefined ? 'submitted' : 'withdrawn',
      answers,
      stage_id: stageId,
      submitted_at: submittedAt,
      submitted_late: submittedAt > closes,
      withdrawn_at: withdrawnAt === undefined ? null : await at(withdrawnAt),
      created_at: startedAt,
      created_by: own.membership,
      updated_by: own.membership,
    });
    await insert('grants.eligibility_result', {
      tenant_id: tenantId,
      application_id: applicationId,
      form_version_id: formVersion,
      outcome: eligibility.status,
      stopping_field_id: eligibility.status === 'stopped' ? eligibility.fieldId : null,
      checked_at: startedAt,
      checked_by: own.membership,
    });
    for (let stage = 0; stage <= reached; stage += 1) {
      await insert('grants.stage_transition', {
        tenant_id: tenantId,
        round_id: written.id,
        application_id: applicationId,
        from_stage_id: stage === 0 ? null : written.stages[stage - 1],
        to_stage_id: written.stages[stage],
        moved_at: stage === 0 ? submittedAt : new Date(closes.getTime() + stage * DAY),
        moved_by: stage === 0 ? own.membership : manager,
      });
    }
    const dayAfter = new Date(closes.getTime() + (reached + 1) * DAY);
    for (const review of application.reviews ?? []) {
      const at =
        review.stage === undefined
          ? reached
          : round.stages.findIndex(({ name }) => name === review.stage);
      const reviewStage = written.stages[at];
      if (reviewStage === undefined || at > reached) {
        throw new Error(`A review in ${round.title} is for a stage the application never reached.`);
      }
      await writeReview(writer, review, {
        round: written.id,
        application: applicationId,
        stage: reviewStage,
        criteria: written.criteria[at] ?? [],
        questions: written.questions[at] ?? [],
        assignedAt: new Date(closes.getTime() + (at + 1) * DAY),
      });
    }
    const { decision } = application;
    if (decision) {
      const amount = decision.outcome === 'accepted' ? decision.amountMinor : null;
      const releasedAt = decision.released ? new Date(dayAfter.getTime() + DAY) : null;
      const decisionId = await insert('grants.decision', {
        tenant_id: tenantId,
        application_id: applicationId,
        outcome: decision.outcome,
        amount_minor: amount,
        currency: amount === null ? null : 'GBP',
        recorded_at: dayAfter,
        recorded_by: manager,
        released_at: releasedAt,
        released_by: releasedAt === null ? null : manager,
      });
      if (releasedAt !== null) {
        await insert('grants.decision_email', {
          tenant_id: tenantId,
          decision_id: decisionId,
          recipient_person_id: own.person,
          template_version_id: written.templates.get(decision.outcome),
          status: 'sent',
          attempts: 1,
          last_attempt_at: releasedAt,
          sent_at: releasedAt,
          created_by: manager,
          updated_by: manager,
        });
      }
    }
  }
}

function staffMember(
  { staff, tenant }: Writer,
  [givenName, familyName]: readonly string[],
): string {
  const membership = staff.get(`${givenName} ${familyName}`);
  if (membership === undefined) {
    throw new Error(`${tenant.name} has no staff member ${givenName} ${familyName}.`);
  }
  return membership;
}

/** Assign the reviewer, save their scores, and submit them if the review is submitted. */
async function writeReview(
  writer: Writer,
  review: Review,
  at: {
    readonly round: string;
    readonly application: string;
    readonly stage: string;
    readonly criteria: readonly string[];
    readonly questions: readonly string[];
    readonly assignedAt: Date;
  },
): Promise<void> {
  const { client, insert, tenantId } = writer;
  const complete = review.scores.length === at.criteria.length;
  if (review.scores.length > at.criteria.length || (review.submitted && !complete)) {
    throw new Error('A review scores at most every criterion, and a submitted one all of them.');
  }
  const reviewer = staffMember(writer, review.reviewer);
  const assignmentId = await insert('grants.assignment', {
    ...(writer.tenant.steadyLinks === true
      ? { id: steadyId(at.application, at.stage, ...review.reviewer) }
      : {}),
    tenant_id: tenantId,
    round_id: at.round,
    application_id: at.application,
    reviewer_membership_id: reviewer,
    stage_id: at.stage,
    created_at: at.assignedAt,
  });
  for (const [index, [score, comment]] of review.scores.entries()) {
    await insert('grants.score', {
      tenant_id: tenantId,
      assignment_id: assignmentId,
      stage_id: at.stage,
      criterion_id: at.criteria[index],
      score,
      comment,
    });
  }
  for (const [index, answer] of (review.answers ?? []).entries()) {
    const questionId = at.questions[index];
    if (questionId === undefined) throw new Error('A review answers at most every question.');
    await insert('grants.review_answer', {
      tenant_id: tenantId,
      assignment_id: assignmentId,
      stage_id: at.stage,
      question_id: questionId,
      answer,
      created_by: reviewer,
      updated_by: reviewer,
    });
  }
  if (review.submitted) {
    await client.query("UPDATE grants.assignment SET status = 'submitted' WHERE id = $1", [
      assignmentId,
    ]);
    // The database stamps a submitted review with the time of the seed run.
    // Give it the afternoon of the day it was assigned instead, never later
    // than an hour ago, with the change guard and the updated-at stamp off.
    const submittedAt = new Date(Math.min(at.assignedAt.getTime() + 5 * HOUR, Date.now() - HOUR));
    await client.query(
      'ALTER TABLE grants.assignment DISABLE TRIGGER check_assignment_change, DISABLE TRIGGER set_updated_at',
    );
    await client.query(
      'UPDATE grants.assignment SET submitted_at = $2, updated_at = $2 WHERE id = $1',
      [assignmentId, submittedAt],
    );
    await client.query(
      'ALTER TABLE grants.assignment ENABLE TRIGGER check_assignment_change, ENABLE TRIGGER set_updated_at',
    );
  }
}
