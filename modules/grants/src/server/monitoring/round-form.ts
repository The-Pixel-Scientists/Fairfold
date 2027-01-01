// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which published form version a round uses for equality monitoring (ADR
// 0032), apart from its application form. The choice is round configuration
// (rule 10): each change writes a configuration version and an audit event
// naming the version ids only. Only a published version of this round that
// passes the monitoring rules may be chosen; a version in another tenant is
// invisible here and refused like any other that is not the round's.

import type { RoundMonitoringForm, RoundMonitoringFormInput } from '../../contracts/index.ts';
import { configDiff, monitoringDefinitionProblems } from '../../contracts/index.ts';
import { recordConfig } from '../programme/change.ts';
import type { Args, GrantsDependencies, RoundParams } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { recheck } from '../forms/checks.ts';
import { monitoringDb } from './tables.ts';

const refusals = {
  notPublished: "Choose a published version of this round's forms.",
} as const;

export function roundFormHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse' | 'recordConfig'>,
) {
  async function readRound(tx: Tx, roundId: string, lock = false) {
    const query = monitoringDb(tx)
      .selectFrom('grants.round')
      .select(['monitoring_form_version_id', 'updated_at'])
      .where('id', '=', roundId);
    return (lock ? query.forUpdate() : query).executeTakeFirst();
  }

  async function getRoundMonitoringForm({
    tx,
    input,
  }: Args<RoundParams>): Promise<RoundMonitoringForm> {
    const round = await readRound(tx, input.params.roundId);
    if (round === undefined) throw deps.notFound();
    return {
      formVersionId: round.monitoring_form_version_id,
      updatedAt: round.updated_at.toISOString(),
    };
  }

  /** The reasons a version cannot be the round's monitoring form: refused with a 400. */
  async function checkVersion(tx: Tx, roundId: string, formVersionId: string): Promise<void> {
    const version = await monitoringDb(tx)
      .selectFrom('grants.form_version')
      .select(['status', 'definition'])
      .where('id', '=', formVersionId)
      .where('round_id', '=', roundId)
      .executeTakeFirst();
    if (version?.status !== 'published') {
      throw deps.refuse(400, refusals.notPublished, [
        { field: 'body.formVersionId', message: refusals.notPublished },
      ]);
    }
    const checked = recheck(version.definition, 'definition');
    if ('problems' in checked) throw deps.refuse(400, refusals.notPublished, checked.problems);
    const problems = monitoringDefinitionProblems(checked.definition);
    if (problems.length > 0) {
      throw deps.refuse(
        400,
        problems[0]?.message ?? refusals.notPublished,
        problems.map(({ path, message }) => ({ field: `definition.${path.join('.')}`, message })),
      );
    }
  }

  async function setRoundMonitoringForm({
    tx,
    context,
    input,
  }: Args<RoundParams & { body: RoundMonitoringFormInput }>): Promise<RoundMonitoringForm> {
    const { roundId } = input.params;
    const { formVersionId } = input.body;
    const round = await readRound(tx, roundId, true);
    if (round === undefined) throw deps.notFound();
    const before = round.monitoring_form_version_id;
    const diff = configDiff(
      { monitoringFormVersionId: before },
      { monitoringFormVersionId: formVersionId },
    );
    if (diff.length === 0) return { formVersionId, updatedAt: round.updated_at.toISOString() };

    if (formVersionId !== null) await checkVersion(tx, roundId, formVersionId);
    const { updated_at } = await monitoringDb(tx)
      .updateTable('grants.round')
      .set({ monitoring_form_version_id: formVersionId, updated_by: context.membership.id })
      .where('id', '=', roundId)
      .returning('updated_at')
      .executeTakeFirstOrThrow();
    await recordConfig(deps, tx, context, 'grants.round', roundId, diff);
    await context.audit.record({
      action: 'grants.round.updated',
      entityId: roundId,
      changes: { 'grants.round.monitoring_form_version_id': { before, after: formVersionId } },
    });
    return { formVersionId, updatedAt: updated_at.toISOString() };
  }

  return { getRoundMonitoringForm, setRoundMonitoringForm };
}
