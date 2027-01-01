// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The 360Giving export route's handler (D14, D15), matched with its contract
// in apps/api/src/modules.ts. The platform has already checked the session,
// the permission and the scope rule. The file holds the accepted decisions
// that are released, in the tenant, for the chosen programme or round, and
// nothing else: no unreleased, waitlisted or declined decision, no award whose
// offer was taken back, no contact, answer or score. Each download is audited.

import { funderToday } from '@pixel-scientists/db';
import { organisationSummaries } from '@pixel-scientists/party/server';
import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  MAX_EXPORT_GRANTS,
  type ThreeSixtyGivingExport,
  type ThreeSixtyGivingQuery,
} from '../../contracts/index.ts';
import type { Args } from '../programme/context.ts';
import { programmeExists, readRound } from '../programme/read.ts';
import { releasedAwards, variedAwards, withVariations } from './awards.ts';
import { buildExport } from './build.ts';
import { publisherHandlers, readPublisher, type ExportDependencies } from './publisher.ts';

const refusals = {
  noPublisher:
    "Save the funder's 360Giving details before you export. They are printed in every file.",
  tooMany: `This export has more than ${formatNumber(MAX_EXPORT_GRANTS)} grants. Choose one round to export fewer.`,
} as const;

export function exportHandlers(deps: ExportDependencies) {
  async function get360GivingExport({
    tx,
    context,
    input,
  }: Args<{ query: ThreeSixtyGivingQuery }>): Promise<ThreeSixtyGivingExport> {
    const { programmeId, roundId } = input.query;
    const scopeId = programmeId ?? roundId;
    const found =
      programmeId === undefined
        ? roundId !== undefined && (await readRound(tx, roundId)) !== undefined
        : await programmeExists(tx, programmeId);
    if (!found || scopeId === undefined) throw deps.notFound();

    const publisher = await readPublisher(tx);
    if (publisher === null) throw deps.refuse(409, refusals.noPublisher);

    const released = await releasedAwards(tx, { standingOn: await funderToday(tx) })
      .where(programmeId === undefined ? 'r.id' : 'p.id', '=', scopeId)
      .limit(MAX_EXPORT_GRANTS + 1)
      .execute();
    if (released.length > MAX_EXPORT_GRANTS) throw deps.refuse(400, refusals.tooMany);
    // The amount is the award as the grants register shows it, after any change to it.
    const rows = withVariations(
      released,
      await variedAwards(
        tx,
        released.map((row) => row.application_id),
      ),
    );

    const organisations = new Map(
      (
        await organisationSummaries(tx, [
          ...new Set(
            rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
          ),
        ])
      ).map((organisation) => [organisation.id, organisation]),
    );
    const timeZone = await deps.tenantTimeZone(tx, context.session.tenant);
    const built = buildExport(rows, publisher, organisations, timeZone);

    await context.audit.record({
      action: 'grants.export.downloaded',
      entityId: scopeId,
      changes: { 'grants.decision.id': { before: null, after: built.summary.grants } },
    });
    return built;
  }

  return { get360GivingExport, ...publisherHandlers(deps) };
}
