// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The board pack route (issue #121, ADR 0040): governance builds the pack
// from its own records, this adds the funding figures grants holds for the
// organisations the meeting's decisions are about, and the platform's
// renderer sets it as an accessible PDF. Made on request from live data and
// never stored, so nothing outlives the response. The figures appear only
// for a member who may read applications. Each download is recorded as a
// read of the meeting.

import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';
import { organisationFigures } from '@pixel-scientists/grants/server';
import type { governanceRoutes } from '@pixel-scientists/governance/contracts';
import type { MeetingPack, PackSection } from '@pixel-scientists/governance/server';
import { organisationNames } from '@pixel-scientists/party/server';

import type { DocumentModel } from '../platform/documents/generate/model.ts';
import { renderPdfBytes } from '../platform/documents/generate/pdf.ts';
import type { Handler } from '../routes/register.ts';

type PackRoute = typeof governanceRoutes.downloadMeetingPack;

const pounds = (amountMinor: number, currency: Currency) => formatMoney({ amountMinor, currency });

/** The funding figures behind the decisions, where grants holds any. */
async function figuresSection(
  tx: Parameters<Handler<PackRoute>>[0]['tx'],
  organisationIds: readonly string[],
): Promise<PackSection | null> {
  const figures = await organisationFigures(tx, organisationIds);
  if (figures.length === 0) return null;
  const names = await organisationNames(tx, organisationIds);
  return {
    heading: 'Funding figures',
    blocks: [
      {
        type: 'paragraph',
        text: 'Applications each organisation has sent, and the funding released to it so far.',
      },
      {
        type: 'table',
        header: ['Organisation', 'Applications', 'Funded', 'Awarded', 'Paid'],
        rows: figures.map((row) => [
          names.get(row.organisationId) ?? 'Organisation not on record',
          String(row.applications),
          String(row.funded),
          pounds(row.awardedMinor, row.currency),
          pounds(row.paidMinor, row.currency),
        ]),
      },
    ],
  };
}

/** The download name: fixed words and the meeting's date, nothing about anyone. */
export const meetingPackFileName = (heldOn: string) => `board-pack-${heldOn}.pdf`;

export function meetingPackHandler(
  meetingPack: (args: Parameters<Handler<PackRoute>>[0]) => Promise<MeetingPack>,
  now: () => Date = () => new Date(),
): Handler<PackRoute> {
  return async (args) => {
    const { tx, context, input } = args;
    const pack = await meetingPack(args);
    const sections = [...pack.sections];
    if (
      pack.organisationIds.length > 0 &&
      (context.membership.permissions as ReadonlySet<string>).has('grants.applications.read')
    ) {
      const figures = await figuresSection(tx, pack.organisationIds);
      if (figures !== null) sections.push(figures);
    }
    const model: DocumentModel = {
      title: pack.title,
      sections: sections.map((section) => ({
        heading: section.heading,
        blocks: section.blocks.map((block) =>
          block.type === 'list' ? { ...block, items: [...block.items] } : { ...block },
        ),
      })) as DocumentModel['sections'],
    };
    const body = await renderPdfBytes(model, now());
    await context.audit.read({
      action: 'governance.meeting.pack_downloaded',
      entityId: input.params.meetingId,
    });
    return {
      type: 'application/pdf',
      body,
      headers: {
        'Content-Disposition': `attachment; filename="${meetingPackFileName(pack.heldOn)}"`,
      },
    };
  };
}
