// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Random audit samples (#210), matched with their contracts in
// apps/api/src/modules.ts. The pool is every grant the funder has made (an
// accepted decision with an amount, released to the applicant) that the rules keep, less each whose
// offer was withdrawn before anything was paid on it. Each is ranked by
// the SHA-256 of `<seed>:<application id>` and the first `size` are taken.
// The sample keeps the seed, the rules, the method and the size of the
// pool, so the draw can be repeated and shown to be fair. Outcomes are
// audited with keys only, never the note: what it said before is kept for
// the grant's own history (ADR 0141).

import { drawSample, funderDays, randomSeed } from '@pixel-scientists/db';
import { currencyOf, LANGUAGE } from '@pixel-scientists/domain/platform';
import { applicantNames } from '../applicants.ts';
import { AUDIT_METHOD, auditMessages, auditRulesSchema } from '../../contracts/index.ts';
import type {
  AuditOutcome,
  AuditPool,
  AuditResultInput,
  AuditRules,
  AuditSample,
  AuditSampleSummary,
  DrawInput,
  GrantAudits,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { withdrawnOffers } from '../award/status.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { submittedApplication } from '../notes/application.ts';
import { baseConverter, type BaseConverter } from '../currency.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type AuditTables = {
  'grants.audit_sample': {
    id: Generated<string>;
    tenant_id: string;
    title: string;
    rules: unknown;
    method: string;
    seed: string;
    requested: number;
    population: number;
    drawn_by: string;
    created_at: Generated<Date>;
  };
  'grants.audit_sample_grant': {
    id: Generated<string>;
    tenant_id: string;
    sample_id: string;
    application_id: string;
    position: number;
    outcome: Generated<string>;
    note: Generated<string>;
    recorded_by: string | null;
    recorded_at: Date | null;
  };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    recorded_at: Date;
    released_at: Date | null;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    paid_on: Date | null;
    requested_at: Date | null;
  };
  'grants.history_payment': { application_id: string };
  'grants.round': { id: string; title: string; currency: string; programme_id: string };
  'grants.programme': { id: string; title: string };
};

const auditDb = (tx: Tx) => tx.$extendTables<AuditTables>();

/** When the audit of a grant in a sample was last recorded, or the sample drawn (ADR 0089). */
export async function auditResultChange(
  tx: Tx,
  { sampleId = '', submissionId = '' }: Readonly<Record<string, string>>,
): Promise<Date | null> {
  const db = auditDb(tx);
  const pick = await db
    .selectFrom('grants.audit_sample_grant')
    .select('recorded_at')
    .where('sample_id', '=', sampleId)
    .where('application_id', '=', submissionId)
    .forUpdate()
    .executeTakeFirst();
  if (pick === undefined || pick.recorded_at !== null) return pick?.recorded_at ?? null;
  const sample = await db
    .selectFrom('grants.audit_sample')
    .select('created_at')
    .where('id', '=', sampleId)
    .executeTakeFirstOrThrow();
  return sample.created_at;
}

const OUTCOME = 'grants.audit_sample_grant.outcome';
const SAMPLE = 'grants.audit_sample_grant.sample_id';
const NOTE = 'grants.audit_sample_grant.note';

interface PoolRow {
  id: string;
  organisation_id: string;
  amount_minor: string | null;
  currency: string;
  recorded_at: Date;
  round_id: string;
  round_title: string;
  programme_id: string;
  programme_title: string;
}

const isDone = (outcome: string) => outcome !== 'to_do' && outcome !== 'in_progress';

export function auditHandlers(
  deps: Pick<MessageDependencies, 'notFound' | 'refuse'> & Pick<GrantsDependencies, 'payments'>,
) {
  /** Every grant made, with what the rules and the picks need. */
  async function grantsMade(tx: Tx, ids?: readonly string[]): Promise<PoolRow[]> {
    let query = auditDb(tx)
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select((eb) => [
        'a.id',
        // The grantee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
        'd.amount_minor',
        'd.recorded_at',
        'r.id as round_id',
        'r.title as round_title',
        'r.currency',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.amount_minor', 'is not', null)
      .where('d.released_at', 'is not', null);
    if (ids !== undefined) {
      if (ids.length === 0) return [];
      query = query.where('a.id', 'in', [...ids]);
    }
    return query.execute();
  }

  /** Those of these grants that anything was ever paid on, whatever has come back since. */
  async function paidOn(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const db = auditDb(tx);
    const instalments = await db
      .selectFrom('grants.payment')
      .select(['id', 'application_id', 'paid_on', 'requested_at'])
      .where('application_id', 'in', [...ids])
      .execute();
    const earlier = await db
      .selectFrom('grants.history_payment')
      .select('application_id')
      .where('application_id', 'in', [...ids])
      .execute();
    // One sent to Payments is paid once Payments says so.
    const sent = instalments.filter((row) => row.requested_at !== null).map((row) => row.id);
    const states = sent.length === 0 ? undefined : await deps.payments?.states(tx, sent);
    const paid = instalments.filter(
      (row) => row.paid_on !== null || states?.get(row.id)?.status === 'paid',
    );
    return new Set([...paid, ...earlier].map((row) => row.application_id));
  }

  /**
   * The grants a sample is drawn from. An offer withdrawn with nothing paid on it is no grant, but
   * money that was paid stays open to audit (#1207). A sample drawn before keeps every grant it has.
   */
  async function grantsToAudit(tx: Tx): Promise<PoolRow[]> {
    const takenBack = await withdrawnOffers(tx);
    const paid = await paidOn(tx, [...takenBack]);
    return (await grantsMade(tx)).filter((row) => !takenBack.has(row.id) || paid.has(row.id));
  }

  /** The award in the base currency, or null where its own has no rate recorded. */
  const inBase = (converter: BaseConverter, row: PoolRow): number | null =>
    converter.toBase({ amountMinor: Number(row.amount_minor), currency: currencyOf(row.currency) })
      ?.amountMinor ?? null;

  /** Whether the rules keep a grant. One whose award cannot be compared fits no band. */
  function keeps(rules: AuditRules, converter: BaseConverter) {
    return (row: PoolRow) => {
      const amount = inBase(converter, row);
      return (
        (rules.programmeId === null || row.programme_id === rules.programmeId) &&
        (rules.decidedYear === null || row.recorded_at.getUTCFullYear() === rules.decidedYear) &&
        (rules.minAwardMinor === null || (amount !== null && amount >= rules.minAwardMinor)) &&
        (rules.maxAwardMinor === null || (amount !== null && amount <= rules.maxAwardMinor))
      );
    };
  }

  function checkBand(rules: AuditRules) {
    if (
      rules.minAwardMinor !== null &&
      rules.maxAwardMinor !== null &&
      rules.minAwardMinor > rules.maxAwardMinor
    ) {
      throw deps.refuse(400, auditMessages.band, [
        { field: 'body.rules.minAwardMinor', message: auditMessages.band },
      ]);
    }
  }

  async function summaries(tx: Tx, sampleIds?: readonly string[]): Promise<AuditSampleSummary[]> {
    const db = auditDb(tx);
    let query = db
      .selectFrom('grants.audit_sample')
      .select(['id', 'title', 'rules', 'seed', 'requested', 'population', 'drawn_by', 'created_at'])
      .orderBy('created_at', 'desc')
      .orderBy('id');
    if (sampleIds !== undefined) query = query.where('id', 'in', [...sampleIds]);
    const samples = await query.execute();
    if (samples.length === 0) return [];
    const picks = await db
      .selectFrom('grants.audit_sample_grant')
      .select(['sample_id', 'outcome'])
      .where(
        'sample_id',
        'in',
        samples.map((each) => each.id),
      )
      .execute();
    const names = await namesOf(
      tx,
      samples.map((each) => each.drawn_by),
    );
    const rules = new Map(samples.map((each) => [each.id, auditRulesSchema.parse(each.rules)]));
    const programmeIds = [
      ...new Set(
        [...rules.values()].flatMap((rule) =>
          rule.programmeId === null ? [] : [rule.programmeId],
        ),
      ),
    ];
    const titles = new Map(
      programmeIds.length === 0
        ? []
        : (
            await db
              .selectFrom('grants.programme')
              .select(['id', 'title'])
              .where('id', 'in', programmeIds)
              .execute()
          ).map((programme) => [programme.id, programme.title]),
    );
    return samples.map((each) => {
      const own = picks.filter((pick) => pick.sample_id === each.id);
      const rule = rules.get(each.id) ?? auditRulesSchema.parse({});
      return {
        id: each.id,
        title: each.title,
        rules: rule,
        programmeTitle: rule.programmeId === null ? null : (titles.get(rule.programmeId) ?? null),
        method: AUDIT_METHOD,
        seed: each.seed,
        requested: each.requested,
        population: each.population,
        drawnBy: { membershipId: each.drawn_by, name: names.get(each.drawn_by) ?? null },
        drawnAt: each.created_at.toISOString(),
        picked: own.length,
        done: own.filter((pick) => isDone(pick.outcome)).length,
        issues: own.filter((pick) => pick.outcome === 'issues_found' || pick.outcome === 'referred')
          .length,
      };
    });
  }

  async function view(tx: Tx, sampleId: string): Promise<AuditSample> {
    const [summary] = await summaries(tx, [sampleId]);
    if (summary === undefined) throw deps.notFound();
    const picks = await auditDb(tx)
      .selectFrom('grants.audit_sample_grant')
      .select(['id', 'application_id', 'position', 'outcome', 'note', 'recorded_by', 'recorded_at'])
      .where('sample_id', '=', sampleId)
      .orderBy('position')
      .execute();
    const rows = new Map(
      (
        await grantsMade(
          tx,
          picks.map((pick) => pick.application_id),
        )
      ).map((row) => [row.id, row]),
    );
    const [organisations, names] = await Promise.all([
      applicantNames(
        tx,
        [...rows.values()].map((row) => row.organisation_id),
      ),
      namesOf(
        tx,
        picks.flatMap((pick) => (pick.recorded_by === null ? [] : [pick.recorded_by])),
      ),
    ]);
    const orgNames = organisations;
    const dayOf = await funderDays(tx);
    return {
      ...summary,
      grants: picks.flatMap((pick) => {
        const row = rows.get(pick.application_id);
        if (row === undefined) return [];
        return [
          {
            id: pick.id,
            position: pick.position,
            outcome: pick.outcome as AuditOutcome,
            note: pick.note,
            updatedAt: pick.recorded_at?.toISOString() ?? summary.drawnAt,
            recordedBy:
              pick.recorded_by === null
                ? null
                : { membershipId: pick.recorded_by, name: names.get(pick.recorded_by) ?? null },
            recordedAt: pick.recorded_at?.toISOString() ?? null,
            submission: {
              id: row.id,
              organisation: {
                id: row.organisation_id,
                name: orgNames.get(row.organisation_id) ?? '',
              },
              programme: { id: row.programme_id, title: row.programme_title },
              round: { id: row.round_id, title: row.round_title },
              awardMinor: Number(row.amount_minor),
              currency: currencyOf(row.currency),
              decidedOn: dayOf(row.recorded_at),
            },
          },
        ];
      }),
    };
  }

  async function listAuditSamples({ tx }: NoteArgs<unknown>) {
    return { samples: await summaries(tx) };
  }

  async function previewAuditPool({
    tx,
    input,
  }: NoteArgs<{ body: AuditRules }>): Promise<AuditPool> {
    checkBand(input.body);
    const made = await grantsToAudit(tx);
    const converter = await baseConverter(tx);
    const pool = made.filter(keeps(input.body, converter));
    const programmes = new Map<string, { id: string; title: string; grants: number }>();
    for (const row of made) {
      const held = programmes.get(row.programme_id);
      programmes.set(row.programme_id, {
        id: row.programme_id,
        title: row.programme_title,
        grants: (held?.grants ?? 0) + 1,
      });
    }
    return {
      population: pool.length,
      awardedMinor: pool.reduce((sum, row) => sum + (inBase(converter, row) ?? 0), 0),
      currency: converter.base,
      missingRates: [...converter.missing],
      programmes: [...programmes.values()].sort((a, b) => a.title.localeCompare(b.title, LANGUAGE)),
      years: [...new Set(made.map((row) => row.recorded_at.getUTCFullYear()))].sort(
        (a, b) => b - a,
      ),
    };
  }

  async function drawAuditSample({
    tx,
    context,
    input,
  }: NoteArgs<{ body: DrawInput }>): Promise<AuditSample> {
    const rules = auditRulesSchema.parse(input.body.rules);
    checkBand(rules);
    const pool = (await grantsToAudit(tx)).filter(keeps(rules, await baseConverter(tx)));
    if (pool.length === 0) throw deps.refuse(409, auditMessages.emptyPool);
    const seed = input.body.seed ?? randomSeed();
    const picked = await drawSample(
      seed,
      pool.map((row) => row.id),
      input.body.size,
    );
    const db = auditDb(tx);
    const sample = await db
      .insertInto('grants.audit_sample')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        title: input.body.title,
        rules: JSON.stringify(rules),
        method: AUDIT_METHOD,
        seed,
        requested: input.body.size,
        population: pool.length,
        drawn_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const { tenant } = await db
      .selectNoFrom((eb) => eb.fn<string>('app.current_tenant_id', []).as('tenant'))
      .executeTakeFirstOrThrow();
    await db
      .insertInto('grants.audit_sample_grant')
      .values(
        picked.map((applicationId, index) => ({
          tenant_id: tenant,
          sample_id: sample.id,
          application_id: applicationId,
          position: index + 1,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'grants.audit_sample.drawn',
      entityId: sample.id,
      changes: {
        'grants.audit_sample.population': { after: pool.length },
        'grants.audit_sample.requested': { after: input.body.size },
      },
    });
    return view(tx, sample.id);
  }

  async function getAuditSample({
    tx,
    input,
  }: NoteArgs<{ params: { sampleId: string } }>): Promise<AuditSample> {
    return view(tx, input.params.sampleId);
  }

  async function recordAuditResult({
    tx,
    context,
    input,
  }: NoteArgs<{
    params: { sampleId: string; submissionId: string };
    body: AuditResultInput;
  }>): Promise<AuditSample> {
    const { sampleId, submissionId } = input.params;
    const db = auditDb(tx);
    const pick = await db
      .selectFrom('grants.audit_sample_grant')
      .select(['id', 'outcome', 'note'])
      .where('sample_id', '=', sampleId)
      .where('application_id', '=', submissionId)
      .forUpdate()
      .executeTakeFirst();
    if (pick === undefined) throw deps.notFound();
    await db
      .updateTable('grants.audit_sample_grant')
      .set((eb) => ({
        outcome: input.body.outcome,
        note: input.body.note ?? '',
        recorded_by: context.membership.id,
        recorded_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', pick.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.audit_recorded',
      entityId: submissionId,
      changes: {
        [SAMPLE]: { before: sampleId, after: sampleId },
        [OUTCOME]: { before: pick.outcome, after: input.body.outcome },
      },
      ...(pick.note !== (input.body.note ?? '') && { earlier: { [NOTE]: pick.note } }),
    });
    return view(tx, sampleId);
  }

  async function listGrantAudits({
    tx,
    input,
  }: NoteArgs<{ params: { submissionId: string } }>): Promise<GrantAudits> {
    if ((await submittedApplication(tx, input.params.submissionId)) === undefined) {
      throw deps.notFound();
    }
    const rows = await auditDb(tx)
      .selectFrom('grants.audit_sample_grant as g')
      .innerJoin('grants.audit_sample as s', 's.id', 'g.sample_id')
      .select(['s.id', 's.title', 's.created_at', 'g.outcome', 'g.note', 'g.recorded_at'])
      .where('g.application_id', '=', input.params.submissionId)
      .orderBy('s.created_at', 'desc')
      .execute();
    return {
      audits: rows.map((row) => ({
        sampleId: row.id,
        title: row.title,
        drawnAt: row.created_at.toISOString(),
        outcome: row.outcome as AuditOutcome,
        note: row.note,
        recordedAt: row.recorded_at?.toISOString() ?? null,
      })),
    };
  }

  return {
    listAuditSamples,
    previewAuditPool,
    drawAuditSample,
    getAuditSample,
    recordAuditResult,
    listGrantAudits,
  };
}
