// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The board pack route (issue #121, ADR 0040): governance builds the pack
// from its own records, this adds the funding figures grants holds for the
// organisations the meeting's decisions are about, and the platform's
// renderer sets it as an accessible PDF. Made on request from live data and
// never stored, so nothing outlives the response. The figures appear only
// for a member who may read applications. Since #347 the pack also opens the
// funding figures with where the financial year's grant-making stands, by
// programme, and counts what Payments paid. Each download is recorded as a
// read of the meeting.

import { funderFormats } from '@pixel-scientists/db';
import { formatMoney, formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';
import {
  organisationFigures,
  type GrantMakingYear,
  type GrantsPayments,
} from '@pixel-scientists/grants/server';
import type { governanceRoutes } from '@pixel-scientists/governance/contracts';
import type { MeetingPack, PackSection } from '@pixel-scientists/governance/server';
import { organisationNames } from '@pixel-scientists/party/server';

import type { DocumentBlock, DocumentModel } from '../platform/documents/generate/model.ts';
import { renderPdfBytes } from '../platform/documents/generate/pdf.ts';
import type { Handler } from '../routes/register.ts';

type PackRoute = typeof governanceRoutes.downloadMeetingPack;

type Tx = Parameters<Handler<PackRoute>>[0]['tx'];

/** What grants lends the pack: where sent instalments stand, and the year's grant-making. */
export interface PackGrants {
  readonly states?: GrantsPayments['states'] | undefined;
  readonly year?: ((tx: Tx) => Promise<GrantMakingYear | null>) | undefined;
}

/**
 * Where the financial year's grant-making stands, by programme with a total
 * (#347): what was awarded, what has been paid, and what is still to pay
 * before and after the year end. Null when there is nothing to show.
 */
export function grantMakingSection(
  year: GrantMakingYear | null,
  country?: FormatCountry,
): PackSection | null {
  if (year === null || year.programmes.length === 0) return null;
  const money = (amountMinor: number) =>
    formatMoney({ amountMinor, currency: year.currency }, country);
  const day = (date: string) => formatDay(date, undefined, country);
  const total = (
    key:
      | 'awarded'
      | 'awardedMinor'
      | 'paidMinor'
      | 'dueThisYearMinor'
      | 'afterYearMinor'
      | 'contingentMinor',
  ) => year.programmes.reduce((sum, line) => sum + line[key], 0);
  const contingent = total('contingentMinor');
  const owed = total('dueThisYearMinor') + total('afterYearMinor');
  const notes = [
    `The financial year from ${day(year.from)} to ${day(year.to)}, as it stood on ${day(year.today)}. Amounts are in ${year.currency}.`,
    owed === 0
      ? 'Nothing is still to pay on the grants made.'
      : contingent === 0
        ? `All ${money(owed)} still to pay is committed: none of it waits on a condition.`
        : `Of the ${money(owed)} still to pay, ${money(contingent)} waits on a condition the grantee has still to meet.`,
    ...(year.missingRates.length === 0
      ? []
      : [
          `Grants in ${year.missingRates.join(', ')} are left out: no exchange rate is recorded for them yet.`,
        ]),
  ];
  return {
    heading: 'Grant-making this financial year',
    blocks: [
      ...notes.map((text) => ({ type: 'paragraph' as const, text })),
      {
        type: 'table',
        header: [
          'Programme',
          'Grants made',
          'Awarded',
          'Paid',
          'To pay by year end',
          'To pay after year end',
        ],
        rows: [
          ...year.programmes.map((line) => [
            line.name,
            String(line.awarded),
            money(line.awardedMinor),
            money(line.paidMinor),
            money(line.dueThisYearMinor),
            money(line.afterYearMinor),
          ]),
          [
            'Total',
            String(total('awarded')),
            money(total('awardedMinor')),
            money(total('paidMinor')),
            money(total('dueThisYearMinor')),
            money(total('afterYearMinor')),
          ],
        ],
      },
    ],
  };
}

/** The funding figures behind the decisions, where grants holds any. */
async function figuresSection(
  tx: Tx,
  organisationIds: readonly string[],
  states: PackGrants['states'],
  country: FormatCountry,
): Promise<PackSection | null> {
  const figures = await organisationFigures(tx, organisationIds, states);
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
          formatMoney({ amountMinor: row.awardedMinor, currency: row.currency }, country),
          formatMoney({ amountMinor: row.paidMinor, currency: row.currency }, country),
        ]),
      },
    ],
  };
}

const MAX_TITLE = 200;
const MAX_TEXT = 20_000;

/**
 * Text as the document model takes it: a control or format character becomes a
 * space, and text too long for its place is cut with an ellipsis. Names come
 * from other tools and from imports, which may hold a character the model refuses.
 */
function plain(value: string, max = MAX_TEXT): string {
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (text.length <= max) return text;
  // Cut on a whole character, never between the two halves of one.
  const cut = text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, '');
  return `${cut.trimEnd()}…`;
}

/** The pack as the renderer takes it, whatever its names and titles hold. */
export function packModel(title: string, sections: readonly PackSection[]): DocumentModel {
  return {
    title: plain(title, MAX_TITLE) || 'Board pack',
    sections: sections.map((section) => ({
      heading: plain(section.heading, MAX_TITLE),
      blocks: section.blocks.map((block): DocumentBlock => {
        switch (block.type) {
          case 'heading':
            return { ...block, text: plain(block.text) || 'Untitled' };
          case 'paragraph':
            return { ...block, text: plain(block.text) };
          case 'list':
            return { ...block, items: block.items.map((item) => plain(item)) };
          case 'table':
            return {
              ...block,
              header: block.header.map((cell) => plain(cell)),
              rows: block.rows.map((row) => row.map((cell) => plain(cell))),
            };
        }
      }),
    })),
  };
}

/** The download name: fixed words and the meeting's date, nothing about anyone. */
export const meetingPackFileName = (heldOn: string) => `board-pack-${heldOn}.pdf`;

export function meetingPackHandler(
  meetingPack: (args: Parameters<Handler<PackRoute>>[0]) => Promise<MeetingPack>,
  grants: PackGrants = {},
  now: () => Date = () => new Date(),
): Handler<PackRoute> {
  return async (args) => {
    const { tx, context, input } = args;
    const pack = await meetingPack(args);
    const sections = [...pack.sections];
    if ((context.membership.permissions as ReadonlySet<string>).has('grants.applications.read')) {
      const formats = await funderFormats(tx);
      const year = grantMakingSection((await grants.year?.(tx)) ?? null, formats);
      if (year !== null) sections.push(year);
      if (pack.organisationIds.length > 0) {
        const figures = await figuresSection(tx, pack.organisationIds, grants.states, formats);
        if (figures !== null) sections.push(figures);
      }
    }
    const model = packModel(pack.title, sections);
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
